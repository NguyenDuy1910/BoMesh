"use client";

import { Button, Input, TextField } from "@heroui/react";
import clsx from "clsx";
import { ChevronDown, ChevronUp, History, Info, LogIn, Quote, RotateCcw, Search, Send, ShieldCheck, Sparkles, UserPlus, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { Callout } from "@/components/ui/Callout";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { IconButton } from "@/components/ui/IconButton";
import { StatusChip } from "@/components/ui/StatusChip";
import { Tip } from "@/components/ui/Tip";
import { readerText } from "@/i18n/messages/reader";
import { ApiError, errorMessage, resourceId } from "@/lib/api/client";
import { fmtDate } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { useRequireMember } from "@/modules/auth/gate";
import { converse, createConversation } from "@/modules/chat/api";
import type { AnswerSource } from "@/modules/chat/turn";

import { locationLabel, type Reference } from "../../content/reference";
import { indexStatusOf, type Resource } from "../../model";
import { useDocumentOperations } from "../../operations";
import { useItemPermissions, useKnowledgeModel, useListItems, useMember, useRecordRecent } from "../../queries";
import { DemoChip } from "../../components/KnowledgeHeader";
import { ResourceMenu, SaveButton, type MenuEntry } from "../../components/ResourceActions";
import { TrustChip, useTrust } from "../../components/TrustChip";
import { citationParams, explainPassagePrompt, parseOrigin, parseReaderQuery, readerHref, revisionNumber, type ReaderTarget } from "../links";
import { useCanProcess, useConversationCitations, useProcessDocument, useReaderItem, useRevision, useRevisions, useSubmission } from "../queries";
import { AboutPane } from "./AboutPane";
import { AskPane, type AskTurn } from "./AskPane";
import { DocumentSurface, type SurfaceCitation, type SurfaceHighlight, type SurfaceMarks } from "./DocumentSurface";
import { Meta, ProcessingNote, RAIL_MIN, Rail, RailSkeleton, ReaderHead, SkeletonPage, Unavailable, Updated, useCollapsingHead, useWidth } from "./ReaderParts";
import { RelatedPane } from "./RelatedPane";
import { SelectionToolbar } from "./SelectionToolbar";
import { SubmissionView } from "./SubmissionView";
import { useOriginCrumbs } from "./useOriginCrumbs";

/**
 * The Reader (`/doc/[id]`, preview `P.docViewer`): the document's Original, its one rendering. The top row carries
 * the trail (back to where it was opened from) and Ask · Save · ⋯; the head below is the document's identity and the
 * reading bar. A citation (the address's, or those the conversation in `?from=` cites here) opens the Original of its
 * revision with its Highlights drawn — boxes over the PDF pages, cell ranges in the grid — or its quote marked in
 * text, and the reading bar steps through them; `?q=` marks a search. The side panel (Ask · About · Related) opens
 * on demand. Deep links: `?rev=&ver=&ref=&quote=&loc=&hl=&q=&page=&from=&v=&ask=1` (`../links`).
 * A visitor sees what Browse shows of it and signs in to read it ({@link VisitorDocument}).
 */
export function ReaderPage({ itemId }: { itemId: string }) {
  const { visitor } = useWorkspace();
  return visitor ? <VisitorDocument itemId={itemId} /> : <MemberReader itemId={itemId} />;
}

/**
 * A document address a visitor opened (preview `visitorView`): what Browse shows of it — title, collection, when it
 * changed, its summary — over one action. Reading it is a member's step: Sign in (signed in without membership, Join and
 * read) asks first, and once they're a member this page is the Reader. Anything Browse wouldn't list for them (ListItems
 * `name = …` finds nothing) answers like an absent document.
 */
function VisitorDocument({ itemId }: { itemId: string }) {
  const { id: ws } = useWorkspace();
  const t = useMessages(readerText);
  const { toResource } = useKnowledgeModel();
  const list = useListItems({ filter: `name = ${JSON.stringify(`workspaces/${ws}/items/${itemId}`)}`, pageSize: 1 });
  const found = list.data?.items?.[0];
  const r = useMemo(() => (found ? toResource(found) : null), [found, toResource]);

  if (list.isPending || list.isPlaceholderData) return <ReaderSkeleton />;
  if (list.isError) {
    return (
      <div className="rdr-msg">
        <ErrorState error={list.error} title={t.page.loadFailed} onRetry={() => void list.refetch()} />
      </div>
    );
  }
  if (!r || r.item.itemKind !== "DOCUMENT" || r.deleted || r.isPersonal) return <Unavailable />;
  return <VisitorDocumentView resource={r} />;
}

function VisitorDocumentView({ resource: r }: { resource: Resource }) {
  const { workspace } = useWorkspace();
  const m = useMessages();
  const t = useMessages(readerText);
  const session = useSession();
  const requireMember = useRequireMember();
  const crumbs = useOriginCrumbs("", r);
  // Once they've signed in (and joined), the workspace context makes this page the Reader: nothing more to run.
  const read = () => requireMember({ doc: r.id, title: r.title }, () => undefined);
  const signedIn = !!session;
  return (
    <div className="rdr">
      <PageChrome crumbs={crumbs} />
      <ReaderHead resource={r} chips={null} meta={[r.base?.displayName, <Updated key="u" at={r.updated} />]} />
      <div className="rdr-body">
        <div className="rdr-canvas" id="rdr-scroll">
          <div className="rdr-msg">
            <EmptyState
              icon={signedIn ? UserPlus : LogIn}
              title={signedIn ? t.page.joinToRead({ workspace: workspace.displayName ?? "" }) : t.page.signInToRead}
              description={r.summary}
              actions={
                <Button variant="primary" onPress={read}>
                  {signedIn ? t.page.joinAndRead : m.auth.signIn}
                </Button>
              }
              boxed
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function MemberReader({ itemId }: { itemId: string }) {
  const t = useMessages(readerText);
  const item = useReaderItem(itemId);
  const { toResource } = useKnowledgeModel();
  const resource = useMemo(() => (item.data ? toResource(item.data) : null), [item.data, toResource]);
  const published = item.data?.document?.publicationState !== "UNPUBLISHED";
  // A member's candidate document lives in their "My files": show it as a submission while a contribution is open.
  const submission = useSubmission(itemId, { enabled: !!resource && (!published || !resource.isPersonal) });

  if (item.isPending) return <ReaderSkeleton />;
  if (item.isError) {
    const e = item.error;
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
      // The API answers 403 alike whether or not the document exists, and names no collection to ask.
      return e.status === 403 ? <Unavailable locked description={t.page.noAccess} /> : <Unavailable />;
    }
    return (
      <div className="rdr-msg">
        <ErrorState error={e} title={t.page.loadFailed} onRetry={() => void item.refetch()} />
      </div>
    );
  }
  if (!resource || resource.item.itemKind !== "DOCUMENT" || resource.deleted) return <Unavailable />;
  if (submission.data || !published) {
    if (submission.isPending && published) return <ReaderSkeleton />;
    return <SubmissionView key={resource.id} resource={resource} contribution={submission.data ?? null} />;
  }
  return <Reader key={resource.id} resource={resource} />;
}

function ReaderSkeleton() {
  return (
    <div className="rdr">
      <header className="rdr-head">
        <div className="rdr-head__row">
          <span className="skeleton" style={{ width: 40, height: 40, borderRadius: 10 }} />
          <div className="rdr-head__main stack gap-6">
            <span className="skeleton skeleton--title" style={{ width: "40%" }} />
            <span className="skeleton skeleton--line" style={{ width: "30%" }} />
          </div>
        </div>
      </header>
      <div className="rdr-body">
        <div className="rdr-canvas">
          <SkeletonPage />
        </div>
      </div>
    </div>
  );
}

type Tab = "ask" | "about" | "related";

/** The address's query keys the Reader rewrites in place. */
type QueryKey = "q" | "page" | "from" | "v" | "ask" | "rev" | "ver" | "ref" | "quote" | "loc" | "hl";

function Reader({ resource: r }: { resource: Resource }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const query = useMemo(() => parseReaderQuery(params), [params]);
  const { id: ws } = useWorkspace();
  const ops = useDocumentOperations();
  const perms = useItemPermissions(r.name);
  const canEdit = perms.can("items.update");
  const canProcess = useCanProcess(r.id);
  const process = useProcessDocument();
  const trust = useTrust(r);
  const m = useMessages();
  const t = useMessages(readerText);
  const record = useRecordRecent();
  const doc = r.item.document;
  const readable = r.readable;
  const owner = useMember(r.owner).data?.displayName;
  const crumbs = useOriginCrumbs(query.from, r);
  const origin = parseOrigin(query.from);
  const conversationFrom = origin?.kind === "conversation" ? origin.id : "";

  // Record the view once per document (UpdateRecentItem with allowMissing).
  const recorded = useRef("");
  useEffect(() => {
    if (recorded.current === r.id) return;
    recorded.current = r.id;
    record.mutate(r.id);
  }, [r.id, record]);

  /* ── URL state: a list value replaces every value of its key ── */
  const setQuery = useCallback(
    (patch: Partial<Record<QueryKey, string | readonly string[]>>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        next.delete(k);
        for (const one of typeof v === "string" ? [v] : (v ?? [])) if (one) next.append(k, one);
      }
      const s = next.toString();
      router.replace(`${pathname}${s ? `?${s}` : ""}`, { scroll: false });
    },
    [params, pathname, router],
  );

  /* ── What's cited: the address's citation, else what the conversation it came from cited here ── */
  const [cleared, setCleared] = useState(false);
  const fromCitations = useConversationCitations(cleared ? "" : conversationFrom, r.id);
  const steps = useMemo<ReaderTarget[]>(() => {
    if (query.target) return [query.target];
    return (fromCitations.data ?? []).flatMap(({ item: _item, revision: name, ...reference }) => {
      const revision = revisionNumber(name);
      return revision ? [{ ...reference, revision }] : [];
    });
  }, [query.target, fromCitations.data]);
  const [hit, setHit] = useState(0);
  const at = steps.length ? ((hit % steps.length) + steps.length) % steps.length : 0;
  const step = steps[at];

  /* ── Which revision to read ── */
  const current = revisionNumber(doc?.revision) ?? 1;
  const older = !!query.v && query.v !== current;
  const viewing = older ? query.v! : step?.revision ?? current;
  const revisions = useRevisions(r.id);
  const listed = older ? revisions.data?.find((v) => revisionNumber(v.name) === query.v) : undefined;
  // An older version past the listed page is read on its own.
  const unlisted = useRevision(r.id, older ? query.v : undefined, { enabled: older && !!revisions.data && !listed });
  const olderVersion = listed ?? (older ? unlisted.data : undefined);
  // Ask and Save work on the current version only.
  const askable = readable && !older;

  /* ── Marks in the Original: the citation of the revision shown (the other citations of that revision lighter), and `?q=` (a processed document) ── */
  const citation = useMemo<SurfaceCitation | undefined>(
    () =>
      step && step.revision === viewing
        ? { quote: step.quote, location: step.location, highlights: step.highlights, others: steps.filter((s) => s !== step && s.revision === step.revision).flatMap((s) => s.highlights) }
        : undefined,
    [step, steps, viewing],
  );
  const highlight = useMemo<SurfaceHighlight | undefined>(() => (readable && query.q ? { q: query.q, cited: false } : undefined), [readable, query.q]);
  const [marks, setMarks] = useState<SurfaceMarks>({ total: 0, ready: false, searchable: false });
  const highlighting = readable && marks.ready && !!query.q && marks.searchable;
  const [mark, setMark] = useState(0);
  const hitKey = `${params.toString()}|${marks.total}`;
  const [lastKey, setLastKey] = useState(hitKey);
  if (lastKey !== hitKey) {
    setLastKey(hitKey);
    setMark(0);
    if (!steps.length) setHit(0);
  }
  const focusHit = marks.total ? ((mark % marks.total) + marks.total) % marks.total : -1;

  const scrollRef = useRef<HTMLDivElement>(null);

  /* ── Layout: content first, the side panel opens on demand ── */
  const rootRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLElement>(null);
  const width = useWidth(rootRef);
  const narrow = width > 0 && width < RAIL_MIN;
  const collapsed = useCollapsingHead(scrollRef, headRef, r.id);
  const [open, setOpen] = useState(query.ask && askable);
  const [tab, setTab] = useState<Tab>("ask");
  const activeTab: Tab = !askable && tab === "ask" ? "about" : tab;
  const focusComposer = () => requestAnimationFrame(() => document.getElementById("rdr-ask-q")?.focus());

  // ?ask=1 ("Ask about this document" from anywhere): opens the Ask panel once, then leaves the address.
  useEffect(() => {
    if (!query.ask) return;
    if (askable) {
      setOpen(true);
      setTab("ask");
      focusComposer();
    }
    setQuery({ ask: "" });
  }, [query.ask, askable, setQuery]);

  /* ── Ask (in place, through the conversation API) ── */
  const [thread, setThread] = useState<AskTurn[]>([]);
  const [draft, setDraft] = useState("");
  const conversation = useRef<string | null>(null);
  const seq = useRef(0);
  const railBody = useRef<HTMLDivElement>(null);
  const asking = thread.some((t) => !t.error && (!t.turn || t.turn.status === "streaming"));
  const stick = () => requestAnimationFrame(() => railBody.current && (railBody.current.scrollTop = railBody.current.scrollHeight));
  const update = (id: number, patch: Partial<AskTurn>) => setThread((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || asking || !askable) return;
    const id = ++seq.current;
    setThread((list) => [...list, { id, q: question }]);
    setDraft("");
    setOpen(true);
    setTab("ask");
    stick();
    try {
      const first = !conversation.current;
      if (!conversation.current) {
        const scope = r.base && !r.isPersonal ? { collections: [r.base.name] } : undefined;
        const conv = await createConversation(ws, { displayName: question.slice(0, 80), scope });
        conversation.current = resourceId(conv.name);
      }
      await converse(ws, conversation.current, { message: question, attachments: first ? [r.name] : undefined }, {
        onTurn: (turn) => {
          update(id, { turn });
          stick();
        },
      });
    } catch (error) {
      update(id, { error: errorMessage(error) });
    }
    stick();
  };
  const continueInChat = () => {
    const last = thread.at(-1);
    if (conversation.current) router.push(`/chat/${conversation.current}`);
    else router.push(`/chat?${new URLSearchParams({ q: last?.q ?? "", doc: r.id, ...(r.base && !r.isPersonal ? { scope: r.base.id } : {}) })}`);
  };
  // A citation in the panel: marks its passage in the Original (closes the overlay panel on narrow screens).
  const showReference = (reference: Reference) => {
    if (narrow) setOpen(false);
    setHit(0);
    setQuery({ q: "", page: "", ...citationParams(reference) });
  };
  const openSource = (s: AnswerSource) => router.push(readerHref({ item: s.item, reference: s.references[0], from: conversation.current ?? undefined }));
  const openPane = (t: Tab) => {
    setOpen(true);
    setTab(t);
    requestAnimationFrame(() => railBody.current && (railBody.current.scrollTop = t === "ask" ? railBody.current.scrollHeight : 0));
  };

  // Escape closes the overlay panel on narrow screens (the selection toolbar handles its own).
  useEffect(() => {
    if (!narrow || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".doc-sel")) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [narrow, open]);

  /* ── Header: type · by owner · updated; trust; Ask · Save · ⋯ ── */
  const status = indexStatusOf(r);
  const meta = [
    r.typeMeta.label,
    owner && <span key="o">{t.page.ownedBy({ name: owner })}</span>,
    older ? (
      <span key="v">{t.page.version({ n: query.v!, date: olderVersion ? fmtDate(olderVersion.createTime) : undefined })}</span>
    ) : (
      <Updated key="u" at={r.updated} />
    ),
  ];
  const chips = (
    <>
      {older ? (
        <StatusChip label={t.page.olderVersion} tone="default" icon={History} size="sm" tooltip={t.page.currentTip({ n: current, date: fmtDate(r.updated) })} />
      ) : (
        <TrustChip resource={r} />
      )}
      {status ? <StatusChip kind="doc" value={status} size="sm" /> : null}
      <DemoChip />
    </>
  );
  const pressed = open && activeTab === "ask";
  const panels: MenuEntry[] = [{ id: "about", label: t.page.aboutThis, icon: Info, run: () => openPane("about") }];
  const actions = (
    <>
      {askable ? (
        <Button
          variant="primary"
          className="rdr-ask-btn"
          aria-pressed={pressed}
          aria-label={t.askAbout}
          onPress={() => {
            if (pressed) return setOpen(false);
            openPane("ask");
            focusComposer();
          }}
        >
          <Sparkles className="i" aria-hidden />
          <span>{t.ask}</span>
        </Button>
      ) : null}
      {older ? null : <SaveButton resource={r} size="md" label />}
      <ResourceMenu resource={r} size="md" context="reader" extra={panels} />
    </>
  );

  const clear = () => {
    setCleared(true);
    setHit(0);
    setQuery({ q: "", page: "", ...citationParams(null) });
  };
  const where = step ? locationLabel(step) : "";
  let hits: ReactNode = null;
  if (steps.length) {
    hits = (
      <div className="rdr-hits" role="status">
        <Quote className="i i-sm" aria-hidden />
        <span className="grow truncate">
          {t.page.citedPassage}
          {where ? (
            <span className="rdr-hits__where" translate="no">
              {` · ${where}`}
            </span>
          ) : null}
        </span>
        {steps.length > 1 ? (
          <>
            <span className="rdr-hits__n num">{`${at + 1} / ${steps.length}`}</span>
            <IconButton icon={ChevronUp} tip={t.previous} size="sm" onPress={() => setHit((h) => h - 1)} />
            <IconButton icon={ChevronDown} tip={t.next} size="sm" onPress={() => setHit((h) => h + 1)} />
          </>
        ) : null}
        <IconButton icon={X} tip={t.page.clearHighlights} size="sm" onPress={clear} />
      </div>
    );
  } else if (highlighting) {
    hits = (
      <div className="rdr-hits" role="status">
        <Search className="i i-sm" aria-hidden />
        {/* Whole sentences (preview `hitLabel`), so the localizer can translate them; the query itself is the user's. */}
        <span className="grow truncate">{marks.total ? t.page.matches({ q: query.q }) : t.page.noMatches({ q: query.q })}</span>
        {marks.total > 1 ? <span className="rdr-hits__n num">{`${focusHit + 1} / ${marks.total}`}</span> : null}
        {marks.total > 1 ? (
          <>
            <IconButton icon={ChevronUp} tip={t.previous} size="sm" onPress={() => setMark((h) => h - 1)} />
            <IconButton icon={ChevronDown} tip={t.next} size="sm" onPress={() => setMark((h) => h + 1)} />
          </>
        ) : null}
        <IconButton icon={X} tip={t.page.clearHighlights} size="sm" onPress={clear} />
      </div>
    );
  }

  /* ── Banners: only when they change what the reader should do ── */
  const outdated = doc?.indexingState === "OUTDATED";
  const canVerify = perms.can("items.verify") && !r.isPersonal;
  const trustBanner =
    trust.state === "review" ? (
      <Callout
        tone="warning"
        title={outdated ? m.state.processing.outdated.label : m.state.verification.review.label}
        description={
          canEdit
            ? trust.note || m.state.verification.review.desc
            : t.page.checkWithOwner({ note: trust.note || m.state.verification.review.desc, owner: owner || t.page.theOwner })
        }
        actions={
          canEdit ? (
            <>
              {canVerify ? (
                <Button size="sm" variant="tertiary" onPress={() => void ops.verify(r)}>
                  <ShieldCheck className="i" aria-hidden />
                  {t.page.markVerified}
                </Button>
              ) : null}
              {outdated && canProcess ? (
                <Button size="sm" variant="secondary" isPending={process.isPending} onPress={() => process.mutate({ item: r.name, title: r.title })}>
                  <RotateCcw className="i" aria-hidden />
                  {r.isPersonal ? t.page.update : t.page.processUpdate}
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
    ) : null;
  const verBanner = older ? (
    <Callout
      tone="accent"
      icon={History}
      title={t.page.viewingVersion({ n: query.v!, date: olderVersion ? fmtDate(olderVersion.createTime) : undefined })}
      description={[olderVersion?.changeSummary, t.page.currentOnly].filter(Boolean).join(" · ")}
      actions={
        <Button size="sm" variant="tertiary" onPress={() => setQuery({ v: "" })}>
          {t.page.viewCurrent}
        </Button>
      }
    />
  ) : null;

  // Where processing stands: a quiet line above the Original, which is shown whatever it says.
  const procNote = older || readable ? null : (
    <ProcessingNote
      resource={r}
      error={doc?.indexingError?.message}
      canProcess={canProcess}
      processing={process.isPending}
      onProcess={() => process.mutate({ item: r.name, title: r.title })}
    />
  );

  /* ── Side panel: closed by default; Tabs Ask · About · Related ── */
  const tabs = [...(askable ? [{ id: "ask", label: t.page.tabs.ask }] : []), { id: "about", label: t.page.tabs.about }, { id: "related", label: t.page.tabs.related }];
  const pane =
    activeTab === "ask" ? (
      <AskPane
        itemName={r.name}
        thread={thread}
        onAsk={(q) => void ask(q)}
        onRetry={(t) => {
          setThread((list) => list.filter((x) => x.id !== t.id));
          void Promise.resolve().then(() => ask(t.q));
        }}
        onShowReference={showReference}
        onOpenSource={openSource}
        onContinue={continueInChat}
        onClear={() => {
          setThread([]);
          conversation.current = null;
        }}
      />
    ) : activeTab === "related" ? (
      <RelatedPane resource={r} />
    ) : perms.isPending ? (
      <RailSkeleton />
    ) : (
      <AboutPane resource={r} canEdit={canEdit} revisions={revisions.data} viewing={viewing} current={current} onView={(v) => setQuery({ v: v ? String(v) : "" })} />
    );
  const composer =
    activeTab === "ask" && askable ? (
      <form
        className="rdr-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft);
          focusComposer();
        }}
      >
        <TextField aria-label={t.askAbout} value={draft} onChange={setDraft} className="rdr-composer__field">
          <Input id="rdr-ask-q" placeholder={t.askAbout} autoComplete="off" />
        </TextField>
        <Tip content={t.ask}>
          <Button type="submit" isIconOnly variant="primary" aria-label={t.ask} isPending={asking} isDisabled={asking || !draft.trim()}>
            <Send aria-hidden />
          </Button>
        </Tip>
      </form>
    ) : null;

  return (
    <div className={clsx("rdr", collapsed && "is-collapsed")} ref={rootRef}>
      <PageChrome hero title={r.title} extra={chips} meta={<Meta parts={meta} className="row gap-6" />} actions={actions} crumbs={crumbs} />
      <ReaderHead resource={r} chips={chips} meta={meta} headRef={headRef}>
        {hits}
      </ReaderHead>
      <div className={clsx("rdr-body", open && "has-rail")}>
        <div className="rdr-canvas" id="rdr-scroll" ref={scrollRef}>
          {verBanner || trustBanner || procNote ? (
            <div className="rdr-banners">
              {verBanner}
              {trustBanner}
              {procNote}
            </div>
          ) : null}
          <DocumentSurface
            key={viewing}
            document={r}
            revision={viewing === current ? undefined : String(viewing)}
            scrollRef={scrollRef}
            highlight={highlight}
            citation={citation}
            focusHit={focusHit}
            page={query.page}
            onMarks={setMarks}
            onDownload={() => void ops.download(r)}
          />
        </div>
        {open ? (
          <Rail tabs={tabs} tab={activeTab} onTab={(t) => openPane(t as Tab)} onClose={() => setOpen(false)} bodyRef={railBody} composer={composer}>
            {pane}
          </Rail>
        ) : null}
      </div>
      {readable ? <SelectionToolbar root={rootRef} onAsk={askable ? (t) => void ask(explainPassagePrompt(t)) : undefined} /> : null}
    </div>
  );
}

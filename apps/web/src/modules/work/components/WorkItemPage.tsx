"use client";

import { Button, Drawer, Dropdown, Input, Label, Separator, TextField } from "@heroui/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useRef, useState, type Key, type MutableRefObject, type ReactNode } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { Callout, EmptyState, ErrorState, FileIcon, IconButton, List, ListItem, PageHeader, SkeletonRows, Tip, toast } from "@/components/ui";
import {
  ChevronRightIcon,
  DownloadIcon,
  FileTextIcon,
  HistoryIcon,
  LinkIcon,
  LockIcon,
  MessageIcon,
  MoreIcon,
  PencilIcon,
  SearchIcon,
  ShareIcon,
  StopIcon,
  TableIcon,
  TrashIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { ApiError, resourceId, type Schema } from "@/lib/api/client";
import { relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useOpened } from "@/lib/lazy";
import { useWorkspace } from "@/lib/workspace";
import { withoutMathMarks } from "@/modules/chat/math";
import { useMemberNames } from "@/modules/knowledge/queries";
import { useMyShare } from "@/modules/shares/queries";
import { useSpace } from "@/modules/spaces";

import { useWorkActions, type DownloadFormat, type WorkActions } from "../actions";
import { isSpaceStaff, kindMeta } from "../kinds";
import { reviewSources, sourceLine, type Artifact } from "../model";
import { useArtifactText, useDocs, useWorkItem } from "../queries";
import { useStopWork } from "../useStopWork";
import { reportUi, type ReportUi } from "../report/context";
import { isReport, parseReport, ReportError } from "../report/model";
import { ReportActions, ReportView } from "../report/ReportView";
import { DraftActions, DraftView } from "./DraftView";
import { FailedRun, FinishedRun, GeneratingRun } from "./GenerationFlow";
import { GuideActions, GuideView } from "./GuideView";
import { MathText } from "./MathText";
import { SpaceTag, WorkStatusChip, WorkTile } from "./parts";
import { QuizCanvas, type CanvasHold } from "./QuizCanvas";
import { QuizActions, QuizView } from "./QuizView";
import { EvidencePanel, ReviewActions, ReviewView } from "./ReviewView";

/* The panel is a conversation, and sharing is asked for: their code loads on first use. */
const AskPanel = dynamic(() => import("@/modules/chat/components/AskPanel").then((m) => m.AskPanel), { ssr: false });
const ShareDialog = dynamic(() => import("@/modules/shares/components/ShareDialog").then((m) => m.ShareDialog), { ssr: false });
const noop = () => {};

type Space = Schema<"Space">;

/** The one side panel a work page may have open (preview: one panel at a time); a report keeps its page state here too. */
export type WorkPanel =
  | { kind: "cell"; option: string; criterion: string }
  | { kind: "rail"; tab: "sources" | "versions" }
  /** Asking about a passage of a quiz: what is sent; `n` tells one ask from the next. */
  | { kind: "ask"; text: string; n: number }
  /** Going on in the conversation that made a quiz. */
  | { kind: "chat"; n: number }
  | ReportUi;

/** What every kind's view gets. */
export interface WorkViewProps {
  artifact: Artifact;
  /** Owner: only the owner edits, revises and shares (API rule). */
  canEdit: boolean;
  space: Space | null;
  actions: WorkActions;
  /** Saves pending edits before an action that depends on them (draft autosave). */
  flush: MutableRefObject<() => Promise<void>>;
  /** The open side panel: a review cell's evidence, the draft's citations/versions rail or a quiz's Ask the assistant. */
  panel: WorkPanel | null;
  setPanel: (panel: WorkPanel | null) => void;
}

/** The page's own scroller (`/work/[id]` is a bare route): the hero, top-row peek and kept scroll follow it. */
function WorkScroll({ children }: { children: ReactNode }) {
  return (
    <div className="work-scroll" id="work-scroll" data-keep-scroll>
      {children}
    </div>
  );
}

/** `/work/[id]` — one piece of work (preview `P.workItem`). */
export function WorkItemPage({ id }: { id: string }) {
  const msg = useMessages();
  const t = useMessages(workText).item;
  const params = useSearchParams();
  const router = useRouter();
  const query = useWorkItem(id);
  const a = query.data;
  const space = useSpace(a?.space ? resourceId(a.space) : "").data ?? null;
  const fromSpace = params.get("from") === "space" && space;
  const crumbs = fromSpace
    ? [
        { label: space.displayName ?? t.spaceFallback, href: `/space/${resourceId(space.name)}` },
        { label: msg.nav.work, href: `/space/${resourceId(space.name)}?tab=work` },
      ]
    : [{ label: msg.nav.work, href: "/work" }];

  if (query.isPending)
    return (
      <WorkScroll>
        <div className="page work-page">
          <PageChrome crumbs={[{ label: msg.nav.work, href: "/work" }]} />
          <SkeletonRows rows={6} />
        </div>
      </WorkScroll>
    );
  if (query.isError || !a || a.state === "DELETED") {
    const denied = query.error instanceof ApiError && query.error.status === 403;
    const missing = !a || a.state === "DELETED" || (query.error instanceof ApiError && query.error.isNotFound);
    return (
      <WorkScroll>
        <div className="page page--narrow">
          <PageChrome crumbs={[{ label: msg.nav.work, href: "/work" }, { label: t.unavailable }]} />
          {denied || missing ? (
            <EmptyState
              icon={denied ? LockIcon : SearchIcon}
              title={denied ? t.deniedTitle : t.missingTitle}
              description={denied ? t.deniedText : t.missingText}
              actions={
                <Button variant="primary" onPress={() => router.push("/work")}>
                  {t.backToWork}
                </Button>
              }
            />
          ) : (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          )}
        </div>
      </WorkScroll>
    );
  }
  return <WorkItem key={a.name} artifact={a} space={space} crumbs={crumbs} />;
}

function WorkItem({ artifact: a, space, crumbs }: { artifact: Artifact; space: Space | null; crumbs: { label: string; href: string }[] }) {
  const { member } = useWorkspace();
  const { item: t, quiz: q } = useMessages(workText);
  const actions = useWorkActions(a);
  const isOwner = !!a.owner && a.owner === member?.name;
  const meta = kindMeta(a.kind);
  const flush = useRef<() => Promise<void>>(async () => undefined);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [panel, setPanel] = useState<WorkPanel | null>(null);
  /** Where this page asks: one conversation while it is open, also when the panel is closed and opened again. */
  const [askedIn, setAskedIn] = useState<string | null>(null);
  const closePanel = useCallback(() => setPanel(null), []);
  /* First generation reads as a chat turn; a revision of existing work keeps its view (busy) like the preview. */
  const generating = a.state === "GENERATING" && !a.revision;
  /* A first generation watched to its end on this page: its run stays above the result, folded into one line, with
     how long it took (server times). A later visit shows the result alone. */
  const [watching, setWatching] = useState<string | null>(generating ? (a.createTime ?? "") : null);
  const [took, setTook] = useState<number | null>(null);
  // A stopped quiz gone on with here: watched from then (its last change), not from when it was first asked for.
  if (watching === null && generating) setWatching(a.updateTime ?? "");
  if (watching !== null && !generating) {
    setWatching(null);
    if (a.state === "ACTIVE") setTook(Math.max(0, Date.parse(a.updateTime ?? "") - Date.parse(watching)) || 0);
  }
  const failed = a.state === "FAILED";
  /* A quiz shows its questions as they are written, and what a stopped run left (its owner alone is sent them); a
     question open in its form, or the pen still writing, keeps that view, also when the quiz is finished meanwhile. */
  const [held, setHeld] = useState<CanvasHold>(null);
  const canvas = a.kind === "QUIZ" && (held !== null || (!!a.quizDraft && (generating || failed)));
  /* A draft whose text opens with the report header is a report (authoring contract §3): its own page, shown as soon
     as its first revision is there — also while the assistant still writes, and with whatever a stopped run saved. */
  const text = useArtifactText(a.kind === "DRAFT" ? a : undefined);
  const report = a.kind === "DRAFT" && !!a.revision && isReport(text.data);
  /* A header the page cannot read leaves the raw text to repair: Print view, the Download dialog and the Versions
     panel need the report read, so the page keeps a draft's own actions and ⋯ its plain downloads until it is. */
  const readable = useMemo(() => {
    if (!report || text.data === undefined) return false;
    try {
      parseReport(text.data);
      return true;
    } catch (error) {
      if (error instanceof ReportError) return false;
      throw error;
    }
  }, [report, text.data]);
  const layout = report ? "page--wide work-page--report" : meta.layout === "wide" ? "page--wide work-page--wide" : meta.layout === "doc" ? "page--wide work-page--doc" : "work-page";
  /* Its owner can share it with a link once it is ready (a comparison can't be). */
  const shareable = isOwner && a.state === "ACTIVE" && (a.kind === "QUIZ" || a.kind === "DRAFT" || a.kind === "STUDY_GUIDE");
  const [sharing, setSharing] = useState(false);
  const sharingOpened = useOpened(sharing);

  const view: WorkViewProps = { artifact: a, canEdit: isOwner, space, actions, flush, panel, setPanel };
  let kindActions: ReactNode = null;
  if (readable) kindActions = <ReportActions {...view} />;
  else if (report) kindActions = generating ? null : <DraftActions {...view} />;
  // A quiz being written shows itself: what its page can do meanwhile is stop it.
  else if (generating && a.kind === "QUIZ" && isOwner) kindActions = <StopWork artifact={a} />;
  else if (!generating && !failed) {
    if (a.kind === "EVIDENCE_REVIEW") kindActions = <ReviewActions {...view} />;
    else if (a.kind === "DRAFT") kindActions = <DraftActions {...view} />;
    else if (a.kind === "STUDY_GUIDE") kindActions = <GuideActions {...view} />;
    else if (a.kind === "QUIZ") kindActions = <QuizActions {...view} />;
  }
  let body: ReactNode;
  if (canvas) body = <QuizCanvas artifact={a} onHold={setHeld} />;
  else if (generating) body = <GeneratingRun artifact={a} />;
  else if (report) body = <ReportView {...view} />;
  else if (failed) body = <FailedRun artifact={a} isOwner={isOwner} actions={actions} />;
  else if (a.kind === "EVIDENCE_REVIEW") body = <ReviewView {...view} />;
  else if (a.kind === "DRAFT") body = <DraftView {...view} />;
  else if (a.kind === "STUDY_GUIDE") body = <GuideView {...view} />;
  else if (a.kind === "QUIZ") body = <QuizView {...view} fresh={took !== null} />;
  else body = <EmptyState icon={meta.icon} title={t.unknownTitle} description={t.unknownText({ kind: meta.label })} boxed />;
  if (took !== null && !generating && !failed && !report && !canvas)
    body = (
      <>
        <FinishedRun artifact={a} took={took} />
        <div className="work-run__result is-fresh">{body}</div>
      </>
    );

  /* Drafts open their own citations rail; the rest (a report too) list the documents in a drawer. */
  const openSources = () => {
    if (a.kind === "DRAFT" && !report && !generating && !failed) setPanel(panel?.kind === "rail" && panel.tab === "sources" ? null : { kind: "rail", tab: "sources" });
    else setSourcesOpen(true);
  };
  const openVersions = report
    ? readable
      ? () => setPanel({ ...reportUi(panel), view: "write", tab: "versions", drawer: "panel" })
      : undefined
    : a.kind === "DRAFT" && !generating && !failed
      ? () => setPanel({ kind: "rail", tab: "versions" })
      : undefined;

  return (
    <div className="split work-split">
      <div className="split__main">
        <WorkScroll>
          <div className={`page ${layout}`}>
            <Header
              artifact={a}
              space={space}
              isOwner={isOwner}
              actions={actions}
              kindActions={kindActions}
              crumbs={crumbs}
              onSources={openSources}
              onVersions={openVersions}
              // The link takes the saved content: what is still being typed is saved first.
              onShare={shareable ? () => void flush.current().then(() => setSharing(true)) : undefined}
              ownDownload={readable}
            />
            {body}
          </div>
        </WorkScroll>
      </div>
      {/* The review's evidence sits beside the page, non-modal, so the work stays usable while it's open. */}
      {a.kind === "EVIDENCE_REVIEW" && panel?.kind === "cell" && !generating ? <EvidencePanel {...view} at={panel} /> : null}
      {a.kind === "QUIZ" && panel?.kind === "ask" ? (
        <AskPanel ask={panel} docs={a.sourceItems ?? []} space={a.space} conversation={askedIn} onConversation={setAskedIn} onClose={closePanel} />
      ) : null}
      {a.kind === "QUIZ" && panel?.kind === "chat" && a.conversation ? (
        <AskPanel
          key="chat"
          going={{ title: q.keepChatting, hint: q.keepChattingHint }}
          ask={{ text: "", n: panel.n }}
          docs={[]}
          conversation={resourceId(a.conversation)}
          onConversation={noop}
          onClose={closePanel}
        />
      ) : null}
      <SourcesDrawer artifact={a} isOpen={sourcesOpen} onClose={() => setSourcesOpen(false)} />
      {shareable && a.name && sharingOpened ? <ShareDialog target={a.name} title={withoutMathMarks(a.displayName ?? t.workFallback)} isOpen={sharing} onClose={() => setSharing(false)} /> : null}
    </div>
  );
}

/** Stops the run that makes this work; what it wrote stays. */
function StopWork({ artifact }: { artifact: Artifact }) {
  const t = useMessages(workText).run;
  const { stop, stopping } = useStopWork(artifact);
  return (
    <Button size="sm" variant="secondary" isDisabled={!stop} isPending={stopping} onPress={() => stop?.()}>
      <StopIcon className="i" aria-hidden />
      {t.stop}
    </Button>
  );
}

/* ═══════════════ Header ═══════════════ */

function Header({
  artifact: a,
  space,
  isOwner,
  actions,
  kindActions,
  crumbs,
  onSources,
  onVersions,
  onShare,
  ownDownload,
}: {
  artifact: Artifact;
  space: Space | null;
  isOwner: boolean;
  actions: WorkActions;
  kindActions: ReactNode;
  crumbs: { label: string; href: string }[];
  onSources: () => void;
  onVersions?: () => void;
  onShare?: () => void;
  /** The kind's own actions hold its download (a report's dialog): ⋯ doesn't repeat it. */
  ownDownload?: boolean;
}) {
  const t = useMessages(workText).item;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const owners = useMemberNames([a.owner]);
  const n = (a.sourceItems?.length ?? 0) + (a.hiddenSourceCount ?? 0);
  const busy = a.state === "GENERATING";
  const save = () => {
    const title = name.trim();
    if (!title) {
      toast(t.needTitle, { tone: "danger" });
      return;
    }
    setRenaming(false);
    if (title !== a.displayName) void actions.rename(title);
  };
  const shared = a.audience === "SPACE";

  const meta: ReactNode[] = [];
  if (space)
    meta.push(
      <Link key="sp" className="work-meta__space" href={`/space/${resourceId(space.name)}`}>
        <SpaceTag space={space} />
      </Link>,
    );
  if (n)
    meta.push(
      <button key="src" type="button" className="link-button work-meta__src" onClick={onSources}>
        {sourceLine(a)}
      </button>,
    );
  meta.push(<span key="upd">{t.updated(relInline(a.updateTime))}</span>);
  if (!isOwner) meta.push(<span key="by">{t.from({ name: owners.get(a.owner ?? "") || t.someone })}</span>);
  if (isOwner && a.space)
    meta.push(
      <span key="vis" className="work-meta__vis">
        {shared ? <UsersIcon className="i i-sm" aria-hidden /> : <LockIcon className="i i-sm" aria-hidden />}
        {shared ? t.sharedWithSpace : t.onlyYou}
      </span>,
    );
  /* Made in a conversation: that is where it is changed by saying so (a conversation is its owner's alone). */
  if (isOwner && a.conversation)
    meta.push(
      <Link key="chat" className="work-meta__chat" href={`/chat/${resourceId(a.conversation)}`}>
        <MessageIcon className="i i-sm" aria-hidden />
        <span>{t.openConversation}</span>
      </Link>,
    );

  const heading = renaming ? (
    <div className="work-rename">
      <TextField aria-label={t.title} value={name} onChange={setName} autoFocus className="grow">
        <Input
          translate="no"
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setRenaming(false);
          }}
          onFocus={(e) => e.currentTarget.select()}
        />
      </TextField>
      <Button size="sm" variant="primary" onPress={save}>
        {t.save}
      </Button>
      <Button size="sm" variant="ghost" onPress={() => setRenaming(false)}>
        {t.cancel}
      </Button>
    </div>
  ) : isOwner ? (
    <Tip content={t.rename}>
      <button
        type="button"
        className="work-title__btn"
        translate="no"
        onClick={() => {
          setName(a.displayName ?? "");
          setRenaming(true);
        }}
      >
        <MathText text={a.displayName ?? ""} />
        <PencilIcon className="i work-title__pen" aria-hidden />
      </button>
    </Tip>
  ) : (
    <span translate="no">
      <MathText text={a.displayName ?? ""} />
    </span>
  );

  return (
    <PageHeader
      title={withoutMathMarks(a.displayName ?? t.workFallback)}
      heading={heading}
      peek={a.displayName?.includes("$") ? <MathText text={a.displayName} /> : undefined}
      lead={<WorkTile kind={a.kind} />}
      chips={renaming ? null : <WorkStatusChip artifact={a} staffQuiz={isSpaceStaff(space)} />}
      meta={
        <div className="work-meta">
          {meta.map((m, i) => [
            i ? (
              <span key={`d${i}`} className="work-meta__dot" aria-hidden="true">
                ·
              </span>
            ) : null,
            m,
          ])}
        </div>
      }
      actions={
        kindActions || !busy ? (
          <>
            {kindActions}
            {busy ? null : <MoreMenu artifact={a} space={space} isOwner={isOwner} actions={actions} onVersions={onVersions} onShare={onShare} ownDownload={ownDownload} />}
          </>
        ) : null
      }
      crumbs={crumbs}
    />
  );
}

/** ⋯ (preview `moreItems`): the kind's own entries, downloads, sharing, then Delete. */
function MoreMenu({
  artifact: a,
  space,
  isOwner,
  actions,
  onVersions,
  onShare,
  ownDownload,
}: {
  artifact: Artifact;
  space: Space | null;
  isOwner: boolean;
  actions: WorkActions;
  onVersions?: () => void;
  /** Opens the Share dialog; set when the caller may share it with a link. */
  onShare?: () => void;
  ownDownload?: boolean;
}) {
  const t = useMessages(workText).item;
  const failed = a.state === "FAILED";
  /* A staff quiz publishes through its own action; a draft is shared by sending it for review. */
  const ownFlow = (a.kind === "QUIZ" && isSpaceStaff(space)) || a.kind === "DRAFT";
  const canShare = isOwner && !failed && !!space && !ownFlow;
  const canDownload = !failed && a.kind !== "STUDY_GUIDE" && !ownDownload;
  const link = useMyShare(a.name ?? "", { enabled: !!onShare }).share;
  const items: { id: string; label: string; icon: typeof TrashIcon; meta?: string }[] = [];
  if (onVersions) items.push({ id: "versions", label: t.versionHistory, icon: HistoryIcon });
  if (canDownload) {
    items.push({ id: "dl:word", label: t.downloadWord, icon: FileTextIcon }, { id: "dl:pdf", label: t.downloadPdf, icon: DownloadIcon });
    if (a.kind === "EVIDENCE_REVIEW") items.push({ id: "dl:csv", label: t.downloadCsv, icon: TableIcon });
  }
  // A link that shows it to anyone, or to people invited by email; the space is asked for apart.
  if (onShare) items.push({ id: "link", label: t.shareLink, icon: LinkIcon, meta: link ? t.sharedLink : undefined });
  if (canShare) items.push(a.audience === "SPACE" ? { id: "private", label: t.makePrivate, icon: LockIcon } : { id: "share", label: t.shareTo({ space: space.displayName }), icon: ShareIcon });
  if (!items.length && !isOwner) return null;
  const onAction = (key: Key) => {
    const k = String(key);
    if (k === "versions") onVersions?.();
    else if (k.startsWith("dl:")) void actions.download(k.slice(3) as DownloadFormat);
    else if (k === "link") onShare?.();
    else if (k === "share") void actions.setAudience("SPACE", t.sharedTo({ space: space?.displayName }));
    else if (k === "private") void actions.setAudience("PRIVATE", t.nowPrivate);
    else if (k === "delete") void actions.remove();
  };
  return (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.more} showTip={false} />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.more} onAction={onAction}>
          {items.map((it) => (
            <Dropdown.Item key={it.id} id={it.id} textValue={it.label}>
              <it.icon className="i" aria-hidden />
              <Label className={it.meta ? "grow" : undefined}>{it.label}</Label>
              {it.meta ? <span className="menu-item__meta">{it.meta}</span> : null}
            </Dropdown.Item>
          ))}
          {isOwner && items.length ? <Separator /> : null}
          {isOwner ? (
            <Dropdown.Item id="delete" textValue={t.delete} variant="danger">
              <TrashIcon className="i" aria-hidden />
              <Label>{t.delete}</Label>
            </Dropdown.Item>
          ) : null}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/* ═══════════════ Sources drawer ═══════════════ */

/** Preview `DR['work-sources']`: the documents, grouped Compared · Context for a review; locked ones can't be opened. */
function SourcesDrawer({ artifact: a, isOpen, onClose }: { artifact: Artifact; isOpen: boolean; onClose: () => void }) {
  const t = useMessages(workText).sources;
  const docs = useDocs(isOpen ? (a.sourceItems ?? []) : []);
  const hidden = a.hiddenSourceCount ?? 0;
  const review = reviewSources(a);
  const groups =
    a.kind === "EVIDENCE_REVIEW"
      ? [
          { title: t.compared, ids: review.compared },
          { title: t.context, ids: review.context },
        ]
      : [{ title: "", ids: a.sourceItems ?? [] }];
  return (
    <Drawer.Backdrop isOpen={isOpen} onOpenChange={(o) => !o && onClose()}>
      <Drawer.Content placement="right">
        <Drawer.Dialog>
          <Drawer.CloseTrigger aria-label={t.close} />
          <Drawer.Header>
            <Drawer.Heading>{t.title}</Drawer.Heading>
            <p className="drawer__description">{sourceLine(a)}</p>
          </Drawer.Header>
          <Drawer.Body>
            {docs.isPending ? (
              <SkeletonRows rows={3} />
            ) : (
              groups
                .filter((g) => g.ids.length)
                .map((g) => (
                  <div key={g.title || "all"}>
                    {g.title ? <div className="t-label mt-16 mb-8">{g.title}</div> : null}
                    <List plain>
                      {g.ids.map((s) => {
                        const d = docs.byName.get(s);
                        return (
                          <ListItem
                            key={s}
                            lead={<FileIcon mime={d?.document?.mimeType} name={d?.document?.fileName} />}
                            title={<span translate={d ? "no" : undefined}>{d?.displayName ?? t.removedDoc}</span>}
                            description={d?.ancestors?.[0]?.displayName}
                            actions={d ? <ChevronRightIcon className="i muted" aria-hidden /> : <LockIcon className="i muted" aria-hidden />}
                            href={d ? `/doc/${resourceId(s)}` : undefined}
                          />
                        );
                      })}
                    </List>
                  </div>
                ))
            )}
            {hidden ? <Callout className="mt-16" title={t.hiddenTitle(hidden)} description={t.hiddenText} /> : null}
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}

"use client";

import { Button } from "@heroui/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { EmptyState, ErrorState, ItemIcon, LinkButton, List, ListItem, Page, PageHeader, Pager, SearchInput, Section, SkeletonRows, StatusChip, UserAvatar } from "@/components/ui";
import { ArrowLeftIcon, ArrowRightIcon, AskIcon, LockIcon, MessageIcon, SearchIcon } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { searchText } from "@/i18n/messages/search";
import { resourceId } from "@/lib/api/client";
import { fmtNum, plural, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import type { SearchItemsResult } from "@/modules/knowledge/api";
import { BaseMark } from "@/modules/knowledge/bases/components/BaseMark";
import { useHasDocuments } from "@/modules/knowledge/browse/useCatalog";
import { HighlightText } from "@/modules/knowledge/components/HighlightText";
import { ConceptTag } from "@/modules/knowledge/components/ConceptTag";
import { ResourceList, ResourceRow } from "@/modules/knowledge/components/ResourceRow";
import { SearchProgress } from "@/modules/knowledge/components/SearchProgress";
import { openCitation } from "@/modules/knowledge/content/open";
import {
  catalogHref,
  catalogSearchRequest,
  fold,
  parseCatalogQuery,
  plainSnippet,
  referenceOfResult,
  snippetOf,
  tokens,
  understoodTerms,
} from "@/modules/knowledge/model";
import { openDocumentPreview } from "@/modules/knowledge/preview/store";
import { useKnowledgeBases, useKnowledgeModel, useSearchItems } from "@/modules/knowledge/queries";
import { originParam } from "@/modules/knowledge/reader/links";
import { SampleEmpty } from "@/modules/samples";

import type { Conversation } from "../api";
import { usePeople, useSearchedConversations } from "../queries";

const PER_GROUP = 5;
const PER_PAGE = 20;
/** Documents shown per meaning of an ambiguous term. */
const PER_MEANING = 3;

type GroupId = "docs" | "kbs" | "convs" | "people";

interface Group {
  id: GroupId;
  label: string;
  /** Matching rows; `null` while unknown (loading or failed). */
  count: number | null;
  error: unknown;
  retry: () => unknown;
  /** Rows `start`–`end` of the group. */
  render: (start: number, end: number) => ReactNode;
  /** `count` is a lower bound (a server page with more after it and no total). */
  atLeast?: boolean;
  /** Footer of a server-paged group's full list (replaces the client-side pager). */
  pager?: ReactNode;
}

/** A group of matched rows rendered as a `.srch-list` list. */
function listGroup<T>({ rows, item, ...g }: Omit<Group, "render"> & { rows: readonly T[]; item: (row: T) => ReactNode }): Group {
  return { ...g, render: (start, end) => <List className="srch-list">{rows.slice(start, end).map(item)}</List> };
}

/** Every query word (folded) starts a word somewhere in the texts (preview search.js `matches`). */
function matches(toks: readonly string[], ...texts: (string | undefined)[]) {
  if (!toks.length) return false;
  const words = " " + texts.map((t) => fold(t ?? "").replace(/[^\p{L}\p{N}]+/gu, " ")).join(" ");
  return toks.every((t) => words.includes(" " + t));
}

/**
 * Search (`/search?q=&tab=`, preview `P.search`): a grouped overview of one query — documents (the top five; the
 * full set with filters is Browse), collections, conversations and, for people managers, people.
 * Other groups open their full list here (`?tab=`).
 */
export function SearchPage() {
  const msg = useMessages();
  const t = useMessages(searchText);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const tab = params.get("tab") ?? "";
  const [text, setText] = useState(params.get("q") ?? "");
  const [page, setPage] = useState(1);

  const setQuery = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  // The box writes the URL (debounced); the URL is the result set.
  useEffect(() => {
    if (text.trim() === q) return;
    const t = window.setTimeout(() => {
      setPage(1);
      setQuery({ q: text.trim() });
    }, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const clear = () => {
    setText("");
    setPage(1);
    setQuery({ q: "", tab: "" });
  };
  const ask = () => q && router.push(`/chat?q=${encodeURIComponent(q)}&send=1`);

  return (
    <Page width="narrow">
      <PageHeader title={msg.nav.search} />
      <div className="srch-top">
        <SearchInput value={text} onChange={setText} label={t.label} placeholder={t.placeholder} size="md" fullWidth autoFocus />
      </div>
      {q ? (
        <>
          {/* Same wording as Browse and ⌘K: "Ask AI", answered with sources. */}
          <button type="button" className="card card--action srch-ask" onClick={ask}>
            <ItemIcon icon={AskIcon} tone="accent" />
            <span className="grow stack">
              <span className="medium">{t.askAi}</span>
              <span className="t-sm muted truncate">
                <span translate="no">“{q}”</span>
                {" · "}
                {t.withSources}
              </span>
            </span>
            <ArrowRightIcon className="i muted" aria-hidden />
          </button>
          <Results
            key={q}
            q={q}
            tab={tab}
            page={page}
            setPage={setPage}
            setTab={(id) => {
              setPage(1);
              setQuery({ tab: id === "all" ? "" : id });
              document.getElementById("scroll")?.scrollTo({ top: 0 });
            }}
            onClear={clear}
          />
        </>
      ) : (
        <SearchStart />
      )}
    </Page>
  );
}

/** Nothing typed yet: what is searched — or, with no document to search, what to do meanwhile. */
function SearchStart() {
  const t = useMessages(searchText);
  const empty = useMessages(samplesText).empty.search;
  if (useHasDocuments() === false) return <SampleEmpty icon={SearchIcon} title={empty.title} description={empty.desc} kinds={["ANSWER"]} />;
  return <EmptyState icon={SearchIcon} title={t.emptyTitle} description={t.emptyDesc} />;
}

function Results({ q, tab, page, setPage, setTab, onClear }: { q: string; tab: string; page: number; setPage: (n: number) => void; setTab: (id: string) => void; onClear: () => void }) {
  const t = useMessages(searchText);
  const ws = useWorkspace();
  const model = useKnowledgeModel();
  const canPeople = ws.can("members.create");
  const toks = useMemo(() => tokens(q), [q]);

  /* Documents: the catalog search (same ranking and access as Browse); the full set is Browse. Words need membership: a
     visitor is sent to Browse by the shell, and nothing is searched for them here. */
  const request = useMemo(() => catalogSearchRequest(parseCatalogQuery({ q }), ws.id, { facets: false, pageSize: PER_GROUP }), [q, ws.id]);
  const docs = useSearchItems(request, { enabled: !ws.visitor });
  /** Search results as Browse's rows; a hit inside a passage opens there, else the document's preview. */
  const docRows = (results: readonly SearchItemsResult[] | undefined) =>
    (results ?? []).flatMap((r) => {
      if (!r.item) return [];
      const resource = model.toResource(r.item);
      const match = referenceOfResult(r);
      return [
        <ResourceRow
          key={resource.name}
          resource={resource}
          q={q}
          snippet={plainSnippet(snippetOf(r))}
          onOpen={() => {
            const from = originParam({ kind: "search" });
            if (match) openCitation({ ...match.reference, collection: resource.base?.name }, { from });
            else openDocumentPreview({ item: resource.name, listed: resource.item, q, from });
          }}
        />,
      ];
    });
  const topRows = docRows(docs.data?.results);
  const docTotal = docs.data ? (docs.data.totalSize ?? topRows.length) : null;
  // What the search understood (concepts the query names), and — for an ambiguous term — its meanings' first documents.
  const interp = docs.data?.interpretation;
  const understood = [...new Set(understoodTerms(interp).flatMap((t) => t.concepts))];
  const meanings = (interp?.groups ?? []).filter((g) => g.option);

  /* The rest: matched locally (accent-insensitive, `fold`) against one read each. */
  const bases = useKnowledgeBases({ showLocked: true });
  const convs = useSearchedConversations();
  const peopleSize = tab === "people" ? PER_PAGE : PER_GROUP;
  const people = usePeople(q, peopleSize, { enabled: canPeople });
  const roleNames = new Map((people.roles.data ?? []).map((r) => [r.name ?? "", r.displayName]));
  const memberPage = people.members;
  const memberRows = memberPage.data?.members ?? [];

  const kbRows = (bases.data ?? []).filter((b) => matches(toks, b.displayName, b.collection?.description));
  const convRows = (convs.data ?? []).filter((c) => matches(toks, c.displayName));
  const peopleGroup: Group = {
    id: "people",
    // "Members", not "People": the dictionary's "People" is the users and permissions area.
    label: t.group.people,
    count: memberPage.data ? (memberPage.total ?? (memberPage.page - 1) * peopleSize + memberRows.length) : null,
    atLeast: memberPage.total === undefined && memberPage.hasNext,
    error: memberPage.data ? null : memberPage.error,
    retry: memberPage.refetch,
    // One server page: the first PER_GROUP here, the open tab's page there.
    render: () => (
      <List className="srch-list">
        {memberRows.map((m) => (
          <ListItem
            key={m.name}
            lead={<UserAvatar name={m.displayName ?? m.email ?? ""} size="sm" />}
            title={<HighlightText text={m.displayName ?? ""} q={q} />}
            label={m.displayName}
            description={<HighlightText text={m.email ?? ""} q={q} />}
            meta={(m.roles ?? []).map((r) => roleNames.get(r) ?? "").filter(Boolean)[0]}
            href={`/people?tab=members&open=${resourceId(m.name)}`}
          />
        ))}
      </List>
    ),
    pager: <Pager page={memberPage.page} pageSize={PER_PAGE} total={memberPage.total} pageCount={memberRows.length} hasNext={memberPage.hasNext} onPageChange={memberPage.setPage} />,
  };

  const groups: Group[] = [
    {
      id: "docs",
      label: t.group.docs,
      count: docTotal,
      error: docs.data ? null : docs.error,
      retry: docs.refetch,
      render: () => (
        <>
          {understood.length ? (
            <p className="cat-interp cat-interp--compact">
              <span className="cat-interp__k">{t.understood}</span>
              {understood.map((c) => (
                <ConceptTag key={c} taxonomy={model.taxonomy} concept={c} />
              ))}
            </p>
          ) : null}
          {meanings.length ? (
            meanings.map((g) => (
              <section key={g.option} className="cat-qgroup cat-qgroup--compact" aria-label={g.option}>
                <h3 className="cat-qgroup__title" translate="no">
                  {g.option}
                </h3>
                <ResourceList>{docRows(g.results).slice(0, PER_MEANING)}</ResourceList>
              </section>
            ))
          ) : (
            <ResourceList>{topRows}</ResourceList>
          )}
        </>
      ),
    },
    listGroup({
      id: "kbs",
      label: t.group.kbs,
      count: bases.data ? kbRows.length : null,
      error: bases.data ? null : bases.error,
      retry: bases.refetch,
      rows: kbRows,
      // A collection's documents are a Browse filter; a locked one there offers Request access.
      item: (k) => {
        const locked = k.access === "LOCKED";
        return (
          <ListItem
            key={k.name}
            lead={<BaseMark base={k} size={32} />}
            title={<HighlightText text={k.displayName ?? ""} q={q} />}
            label={k.displayName}
            contentTitle
            description={k.collection?.description ? <span translate="no"><HighlightText text={k.collection.description} q={q} /></span> : undefined}
            meta={locked ? <StatusChip label={t.locked} icon={LockIcon} size="sm" /> : plural(k.collection?.documentCount ?? 0, "document")}
            href={k.itemType === "PERSONAL" ? "/knowledge/library?tab=files" : catalogHref({ filters: { kb: [resourceId(k.name)] } })}
          />
        );
      },
    }),
    listGroup({
      id: "convs",
      label: t.group.convs,
      count: convs.data ? convRows.length : null,
      error: convs.data ? null : convs.error,
      retry: convs.refetch,
      rows: convRows,
      item: (c: Conversation) => (
        <ListItem
          key={c.name}
          lead={<ItemIcon icon={MessageIcon} size="sm" />}
          title={<HighlightText text={c.displayName || t.newConversation} q={q} />}
          label={c.displayName}
          contentTitle
          meta={rel(c.lastMessageTime ?? c.updateTime)}
          href={`/chat/${resourceId(c.name)}`}
        />
      ),
    }),
    ...(canPeople ? [peopleGroup] : []),
  ];

  const loading = (g: Group) => g.count === null && !g.error;
  // Documents never paginate here: their full set (with filters and sort) is Browse.
  const open = groups.find((g) => g.id === tab && g.id !== "docs");
  // One status line above every state, so its timer keeps running while the other groups arrive.
  const withProgress = (body: ReactNode) => (
    <>
      <SearchProgress active={docs.isPending && !open} />
      {body}
    </>
  );

  const total = groups.reduce((n, g) => n + (g.count ?? 0), 0);
  if (!total && !groups.some((g) => g.error || loading(g))) {
    return withProgress(
      <EmptyState
        icon={SearchIcon}
        title={t.noResults({ q })}
        description={t.noResultsDesc}
        actions={
          <Button variant="tertiary" onPress={onClear}>
            {t.clear}
          </Button>
        }
        boxed
      />,
    );
  }

  if (open) {
    return withProgress(
      <>
        <div className="srch-back">
          <Button variant="ghost" size="sm" onPress={() => setTab("all")}>
            <ArrowLeftIcon aria-hidden />
            {t.allResults}
          </Button>
        </div>
        <Section title={`${open.label} · ${fmtNum(open.count ?? 0)}${open.atLeast ? "+" : ""}`}>
          {open.error ? (
            <ErrorState error={open.error} onRetry={open.retry} compact />
          ) : loading(open) ? (
            <SkeletonRows rows={6} />
          ) : (
            <>
              {open.render((page - 1) * PER_PAGE, page * PER_PAGE)}
              {open.pager ?? <Pager page={page} pageSize={PER_PAGE} total={open.count ?? 0} onPageChange={setPage} />}
            </>
          )}
        </Section>
      </>,
    );
  }

  const more = (g: Group) =>
    g.id === "docs" ? (
      <LinkButton href={catalogHref({ q })} icon={ArrowRightIcon}>
        {(g.count ?? 0) > PER_GROUP ? t.seeAllInKnowledge({ count: fmtNum(g.count ?? 0) }) : t.openInKnowledge}
      </LinkButton>
    ) : (g.count ?? 0) > PER_GROUP || g.atLeast ? (
      <LinkButton onPress={() => setTab(g.id)} icon={ArrowRightIcon}>
        {t.seeAll({ count: `${fmtNum(g.count ?? 0)}${g.atLeast ? "+" : ""}` })}
      </LinkButton>
    ) : null;

  return withProgress(
    groups
      // Documents come first and are the slowest: their section holds its size, the others appear once they have results.
      .filter((g) => g.error || g.count || (g.id === "docs" && loading(g)))
      .map((g) => (
        <Section key={g.id} title={g.label} actions={g.error ? null : more(g)}>
          {g.error ? <ErrorState error={g.error} onRetry={g.retry} compact /> : loading(g) ? <SkeletonRows rows={10} /> : g.render(0, PER_GROUP)}
        </Section>
      )),
  );
}

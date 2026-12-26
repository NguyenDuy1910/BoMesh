"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { ClearFilters, ErrorState, FilterButton, NoMatches, Page, PageHeader, Pager, SearchInput, Section, SkeletonCards } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { resourceId } from "@/lib/api/client";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useArtifactTemplates } from "@/modules/artifacts";
import { useMemberNames } from "@/modules/knowledge/queries";
import { useSpaces } from "@/modules/spaces";

import { kindMeta, WORK_KINDS, workflowsFor } from "../kinds";
import { groupWork } from "../list";
import type { Artifact } from "../model";
import { useWorkCount, useWorkList, WORK_PAGE } from "../queries";
import { MakeNewRow } from "./MakeNewRow";
import { FirstRun, NewWorkMenu } from "./WorkFlows";
import { WorkGrid } from "./WorkGrid";

/** List tools (search, filters) appear from this many items, or while one is in use (preview `needsTools`). */
const TOOLS_MIN = 7;

/** `/work` — my AI-made work (preview `P.work`; contract §E, §G): "Make something new" (the templates as tiles, each a
 *  link to New chat), then one grid of cards in three sections, each only when it has cards — In progress (mine, being
 *  generated: the live step and Stop), Ready (mine, failed ones included), Shared with me.
 *  A visitor has none (nothing is read): the first run, each workflow asking them to sign in first. */
export function WorkListPage() {
  const m = useMessages();
  const t = useMessages(workText).list;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { id: ws, settings, hasModule, visitor, member } = useWorkspace();
  /* Read from the first render, beside the list, so "Make something new" is usually ready when the cards are. */
  const templates = useArtifactTemplates(visitor ? "" : ws);
  const spacesQuery = useSpaces();
  const spaces = useMemo(() => spacesQuery.data ?? [], [spacesQuery.data]);
  const flows = workflowsFor(settings, null, { mySpaces: spaces.filter((s) => s.callerRole), spacesOn: hasModule("spaces") });
  // Space workflows (quiz, review) depend on my spaces: until they load, "New" would flash as the lone Draft button.
  const flowsReady = !hasModule("spaces") || !spacesQuery.isPending;

  /** Typed text lives in state (the URL only mirrors it): binding the input to the URL dropped keystrokes. */
  const [q, setQ] = useState(() => params.get("q") ?? "");
  const kind = params.get("kind") ?? "";
  const space = params.get("space") ?? "";
  const setParam = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const total = useWorkCount();
  /* Newest first: the order people come back to work in. Search matches titles on the server. */
  const list = useWorkList({ kind, space, q: useDebounced(q.trim(), SEARCH_PAUSE_MS) });
  const rows = useMemo(() => list.data?.artifacts ?? [], [list.data]);
  const groups = useMemo(() => groupWork(rows, member?.name ?? ""), [rows, member?.name]);
  const spaceOf = (a: Artifact) => (a.space ? spaces.find((s) => s.name === a.space) : undefined);
  const owners = useMemberNames(groups.shared.map((a) => a.owner));

  /* The old Mine · Shared tabs: a `?tab=shared` link lands on the Shared section, then the parameter goes. */
  const toShared = useRef(params.get("tab") === "shared");
  useEffect(() => {
    if (params.has("tab")) setParam({ tab: "" });
    // The URL is rewritten once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!toShared.current || !groups.shared.length) return;
    toShared.current = false;
    document.getElementById("work-shared")?.scrollIntoView({ block: "start" });
  }, [groups.shared.length]);

  const kindOpts = Object.keys(WORK_KINDS).map((k) => ({ value: k, label: kindMeta(k).label }));
  const spaceOpts = spaces.filter((s) => s.callerRole).map((s) => ({ value: resourceId(s.name), label: s.displayName ?? resourceId(s.name) }));
  const filtering = !!(q || kind || space);
  const tools = (total.data ?? 0) >= TOOLS_MIN || filtering;
  const search = (v: string) => {
    setQ(v);
    setParam({ q: v });
  };
  const clear = () => {
    setQ("");
    setParam({ q: "", kind: "", space: "" });
  };

  const toolbar = tools ? (
    <div className="toolbar">
      <SearchInput value={q} onChange={search} placeholder={t.search} label={t.search} />
      {kindOpts.length > 1 ? <FilterButton label={t.type} options={kindOpts} value={kind} onChange={(v) => setParam({ kind: v })} /> : null}
      {spaceOpts.length > 1 && hasModule("spaces") ? <FilterButton label={t.space} options={spaceOpts} value={space} onChange={(v) => setParam({ space: v })} /> : null}
      <ClearFilters isActive={!!(kind || space)} onClear={() => setParam({ kind: "", space: "" })} />
      {/* The grid itself shows how many there are; a count only helps while filtering. */}
      {filtering ? <span className="toolbar__end t-sm muted num">{plural(list.total ?? rows.length, "item")}</span> : null}
    </div>
  ) : null;

  let body: React.ReactNode;
  if (visitor) body = <FirstRun flows={flows} />;
  else if (list.isPending || total.isPending || (!total.data && !flowsReady)) body = <SkeletonCards cards={6} />;
  else if (list.isError) body = <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  else if (!total.data && !rows.length) body = <FirstRun flows={flows} />;
  else
    body = (
      <>
        <MakeNewRow templates={templates} />
        {toolbar}
        {rows.length ? (
          <div className="work-sections">
            {groups.active.length ? (
              <Section title={t.inProgress}>
                <WorkGrid artifacts={groups.active} spaceOf={spaceOf} />
              </Section>
            ) : null}
            {groups.ready.length ? (
              <Section title={t.ready}>
                <WorkGrid artifacts={groups.ready} spaceOf={spaceOf} />
              </Section>
            ) : null}
            {groups.shared.length ? (
              <Section title={t.shared} id="work-shared">
                <WorkGrid artifacts={groups.shared} spaceOf={spaceOf} ownerOf={(a) => owners.get(a.owner ?? "") || undefined} />
              </Section>
            ) : null}
          </div>
        ) : (
          <NoMatches what={t.noMatchesWhat} onClear={clear} />
        )}
        {list.page > 1 || list.hasNext ? <Pager page={list.page} pageSize={WORK_PAGE} total={list.total} hasNext={list.hasNext} onPageChange={list.setPage} /> : null}
      </>
    );

  return (
    <Page width="wide">
      <PageHeader title={m.nav.work} actions={flowsReady && flows.length ? <NewWorkMenu flows={flows} /> : null} />
      {body}
    </Page>
  );
}

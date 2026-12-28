"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { Plus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { startNewChat } from "@/components/shell/newChat";
import { ErrorState, NoMatches, Page, PageHeader, Pager, SearchInput, Section } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { useAppear } from "@/lib/appear";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { groupWork } from "../list";
import { useWorkCount, useWorkList, WORK_PAGE } from "../queries";
import { WorkGrid, WorkGridSkeleton } from "./WorkGrid";

/**
 * `/work` — my AI-made work (preview `P.work`; contract §E, §G): one header row — the title, then search and *Create
 * new*, which opens New chat (where work is made) — and the cards, newest first. They are grouped by state — In progress
 * (mine, being generated: the live step and Stop), Ready (mine, failed ones included), Shared with me — only when more
 * than one group has cards; otherwise one grid without a heading. Search shows once there is work and matches titles.
 * With no work yet (a visitor has none: nothing of theirs is read) one line says what is made in New chat shows up here.
 */
export function WorkListPage() {
  const m = useMessages();
  const t = useMessages(workText).list;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { visitor, member } = useWorkspace();

  /** Typed text lives in state (the URL only mirrors it): binding the input to the URL dropped keystrokes. */
  const [q, setQ] = useState(() => params.get("q") ?? "");
  const search = (v: string) => {
    setQ(v);
    const next = new URLSearchParams(params);
    if (v) next.set("q", v);
    else next.delete("q");
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const total = useWorkCount();
  /* Newest first: the order people come back to work in. Search matches titles on the server. */
  const list = useWorkList(useDebounced(q.trim(), SEARCH_PAUSE_MS));
  const rows = useMemo(() => list.data?.artifacts ?? [], [list.data]);
  const groups = useMemo(() => groupWork(rows, member?.name ?? ""), [rows, member?.name]);
  const sections = [
    { id: "work-active", title: t.inProgress, cards: groups.active },
    { id: "work-ready", title: t.ready, cards: groups.ready },
    { id: "work-shared", title: t.shared, cards: groups.shared },
  ].filter((s) => s.cards.length);

  /* The old Mine · Shared tabs: a `?tab=shared` link lands on the Shared section, then the parameter goes. */
  const toShared = useRef(params.get("tab") === "shared");
  useEffect(() => {
    if (!params.has("tab")) return;
    const next = new URLSearchParams(params);
    next.delete("tab");
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    // The URL is rewritten once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!toShared.current || !groups.shared.length) return;
    toShared.current = false;
    document.getElementById("work-shared")?.scrollIntoView({ block: "start" });
  }, [groups.shared.length]);

  // Search holds its place while the count loads (nothing in the top row moves when it lands); with no work it goes.
  const hasWork = !visitor && (total.isPending || !!total.data || !!q);
  const actions = (
    <>
      {hasWork ? <SearchInput value={q} onChange={search} placeholder={t.search} label={t.search} className="work-search" /> : null}
      <Button variant="primary" onPress={() => startNewChat((href) => router.push(href))}>
        <Plus className="i" aria-hidden />
        {t.create}
      </Button>
    </>
  );

  /** The cards read after the first paint fade in where their skeletons were. */
  const appear = useAppear(!visitor && (list.isPending || total.isPending));
  let body: React.ReactNode;
  if (visitor) body = <p className="work-first">{t.firstRun}</p>;
  else if (list.isPending || total.isPending) body = <WorkGridSkeleton />;
  else if (list.isError) body = <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  else if (!total.data && !rows.length) body = <p className={clsx("work-first", appear)}>{t.firstRun}</p>;
  else if (!rows.length) body = <NoMatches what={t.noMatchesWhat} onClear={() => search("")} />;
  else
    body = (
      <>
        {sections.length > 1 ? (
          <div className={clsx("work-sections", appear)}>
            {sections.map((s) => (
              <Section key={s.id} title={s.title} id={s.id}>
                <WorkGrid artifacts={s.cards} />
              </Section>
            ))}
          </div>
        ) : (
          <WorkGrid artifacts={rows} className={appear} />
        )}
        {list.page > 1 || list.hasNext ? <Pager page={list.page} pageSize={WORK_PAGE} total={list.total} hasNext={list.hasNext} onPageChange={list.setPage} /> : null}
      </>
    );

  return (
    <Page width="wide">
      <PageHeader title={m.nav.work} actions={actions} />
      {body}
    </Page>
  );
}

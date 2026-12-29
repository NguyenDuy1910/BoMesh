"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { startNewChat } from "@/components/shell/newChat";
import { ErrorState, NoMatches, Page, PageHeader, Pager, SearchInput, Section } from "@/components/ui";
import { PlusIcon, WorkIcon } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { workText } from "@/i18n/messages/work";
import { useAppear } from "@/lib/appear";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { MyFileButton, SampleEmpty } from "@/modules/samples";

import { groupWork } from "../list";
import { useWorkCount, useWorkList, WORK_PAGE } from "../queries";
import { useStandings } from "../standings";
import { WorkGrid, WorkGridSkeleton } from "./WorkGrid";
import { FailedWork, GoOn } from "./WorkSections";

/**
 * `/work` — my AI-made work (preview `P.work`; contract §E, §G): one header row — the title, then search and *Create
 * new*, which opens New chat (where work is made) — then what to go on with first: quizzes I am in the middle of
 * (*Keep going* on each, not while searching or on a later page). The rest are cards, newest first, by what they are: In
 * progress (being generated: the live step and Stop), Practice and mock exams, Reports, Other, Shared with me; one group
 * alone has no heading. My quizzes of one title are one card, the others in its menu. What couldn't be made is one folded
 * line at the end. Search shows once there is work and matches titles. With no work yet (a visitor has none: nothing of
 * theirs is read) a finished quiz and report stand in for them (`SampleEmpty`).
 */
export function WorkListPage() {
  const m = useMessages();
  const t = useMessages(workText).list;
  const empty = useMessages(samplesText).empty;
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
  const standings = useStandings(rows);
  const resuming = list.page === 1 && !q.trim();
  const groups = useMemo(() => {
    const taking = new Set(resuming ? [...standings].flatMap(([name, s]) => (s.standing?.taking ? [name] : [])) : []);
    return groupWork(rows, member?.name ?? "", taking);
  }, [rows, member?.name, standings, resuming]);
  const sections = [
    { id: "work-active", title: t.inProgress, cards: groups.active },
    { id: "work-quizzes", title: t.quizzes, cards: groups.quizzes, headed: true },
    { id: "work-reports", title: t.reports, cards: groups.reports, headed: true },
    { id: "work-other", title: t.other, cards: groups.other },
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
      <Button variant={hasWork ? "primary" : "secondary"} onPress={() => startNewChat((href) => router.push(href))}>
        <PlusIcon className="i" aria-hidden />
        {t.create}
      </Button>
    </>
  );

  /** The cards read after the first paint fade in where their skeletons were. */
  const appear = useAppear(!visitor && (list.isPending || total.isPending));
  let body: React.ReactNode;
  const first = visitor || (!list.isPending && !total.isPending && !list.isError && !total.data && !rows.length);
  if (first)
    body = <SampleEmpty className={appear} icon={WorkIcon} title={empty.work.title} description={empty.work.desc} kinds={["QUIZ", "REPORT"]} action={<MyFileButton label={empty.work.action} />} />;
  else if (list.isPending || total.isPending) body = <WorkGridSkeleton />;
  else if (list.isError) body = <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  else if (!rows.length) body = <NoMatches what={t.noMatchesWhat} onClear={() => search("")} />;
  else
    body = (
      <>
        <div className={clsx("work-sections", appear)}>
          {groups.going.length ? <GoOn artifacts={groups.going} standings={standings} more={groups.more} /> : null}
          {sections.length > 1 || groups.going.length
            ? sections.map((s) => (
                <Section key={s.id} title={s.title} id={s.id}>
                  <WorkGrid artifacts={s.cards} headed={s.headed} more={groups.more} />
                </Section>
              ))
            : sections.map((s) => <WorkGrid key={s.id} artifacts={s.cards} more={groups.more} />)}
          {groups.failed.length ? <FailedWork artifacts={groups.failed} /> : null}
        </div>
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

"use client";

import { ArrowDown, ArrowUp, ClipboardList, Files, MessageSquare, RefreshCw, UserPlus, Users } from "lucide-react";

import { ErrorState, Page, PageHeader, Section, SkeletonCards, SkeletonRows, Sparkline, StatCard } from "@/components/ui";
import { overviewText } from "@/i18n/messages/overview";
import { fmtNum, pct } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { LinkButton } from "@/modules/curation/components/parts";

import type { WorkspaceOverview } from "../api";
import { useOverview, useSearchable, useServiceKpi, useSources } from "../queries";
import { AttentionList, useAttention } from "./Attention";
import { Health, healthDue, useHealthMetrics } from "./Health";
import { KnowledgeGaps } from "./KnowledgeGaps";
import { SetupGuide, isFreshWorkspace, setupNext, useSetupSteps } from "./Setup";

const kpi = (o: WorkspaceOverview | undefined, key: string) => o?.kpis?.find((k) => k.key === key);

/**
 * Overview (preview `P.overview`): what needs me first (operations), then Knowledge health (Studio → Documents' views),
 * knowledge gaps and how the week went. A workspace with nothing set up gets the setup checklist as the whole page.
 */
export function OverviewPage() {
  const m = useMessages();
  const t = useMessages(overviewText);
  const { can } = useWorkspace();
  const week = useOverview("P7D");
  const steps = useSetupSteps(week.data);
  const fresh = isFreshWorkspace(steps);
  const items = useAttention(week.data, setupNext(steps));
  const health = useHealthMetrics();
  const n = items ? items.length + healthDue(health) : null;
  const meta = fresh || n === null ? undefined : n ? t.needYou(n) : t.nothingNeedsYou;

  let body;
  if (week.isError) {
    body = <ErrorState error={week.error} title={t.loadFailed} onRetry={() => void week.refetch()} />;
  } else if (fresh && steps) {
    body = (
      <>
        <SetupGuide steps={steps} />
        {can("members.create") ? (
          <div className="mt-16">
            <LinkButton href="/people?tab=members&add=1" variant="secondary" size="md" icon={UserPlus}>
              {t.addPeople}
            </LinkButton>
          </div>
        ) : null}
      </>
    );
  } else if (!week.data || !items) {
    body = (
      <>
        <SkeletonRows rows={3} />
        <div className="mt-32">
          <SkeletonCards cards={3} />
        </div>
      </>
    );
  } else {
    body = (
      <>
        <Section title={t.sections.attention}>
          <AttentionList items={items} />
        </Section>
        {health ? (
          <Section title={t.sections.health}>
            <Health metrics={health} />
          </Section>
        ) : null}
        <KnowledgeGaps />
        <Section title={t.sections.thisWeek}>
          <Kpis overview={week.data} />
        </Section>
      </>
    );
  }

  return (
    <Page>
      <PageHeader title={m.nav.overview} meta={meta} />
      {body}
    </Page>
  );
}

/** Change against last week; nothing when last week had none to compare with (a "↑0%" there would be wrong). */
function Delta({ now, prev }: { now: number; prev: number | undefined }) {
  const t = useMessages(overviewText);
  if (!prev) return null;
  const d = Math.round(((now - prev) / prev) * 100);
  const Icon = d < 0 ? ArrowDown : ArrowUp;
  return (
    <>
      <span className={d < 0 ? "ov-delta ov-delta--down" : "ov-delta"}>
        <Icon className="i i-xs" aria-hidden />
        {Math.abs(d)}%
      </span>{" "}
      {t.kpi.vsLastWeek}
    </>
  );
}

/** This week (preview `kpis()`): every card opens where its number comes from; Questions carries its own 14-day trend. */
function Kpis({ overview }: { overview: WorkspaceOverview }) {
  const t = useMessages(overviewText);
  const { hasModule } = useWorkspace();
  const month = useOverview("P30D");
  const searchable = useSearchable();
  const sources = useSources();
  const service = useServiceKpi();
  const questions = kpi(overview, "questions");
  const active = kpi(overview, "activeMembers");
  const trend = (month.data?.dailyUsage ?? []).slice(-14).map((d) => Number(d.questionCount ?? 0));
  const published = searchable.data?.published ?? 0;
  const ready = searchable.data?.ready ?? 0;

  let last;
  if (hasModule("requests")) {
    const { done = 0, onTime = 0, open = 0 } = service.data ?? {};
    const p = pct(onTime, done);
    last = (
      <StatCard
        icon={ClipboardList}
        label={t.kpi.requestsOnTime}
        value={done ? `${p}%` : "—"}
        meta={done ? t.kpi.onTime({ onTime, done, open }) : t.kpi.noneResolved(open)}
        tone={!done ? undefined : p >= 90 ? "success" : "warning"}
        href="/requests?tab=queue"
      />
    );
  } else {
    const all = sources.data?.length ?? 0;
    const bad = (sources.data ?? []).filter((s) => s.state === "FAILED" || s.state === "REAUTHORIZATION_REQUIRED" || s.lastSync?.state === "FAILED").length;
    last = (
      <StatCard
        icon={RefreshCw}
        label={t.kpi.sourcesHealthy}
        value={
          <>
            {all - bad}
            <span className="ov-of">/{all}</span>
          </>
        }
        meta={bad ? t.kpi.sourcesNeedAttention(bad) : t.kpi.allSyncing}
        tone={bad ? "danger" : "success"}
        href={sources.data ? "/studio?tab=sources" : undefined}
      />
    );
  }

  return (
    <div className="grid cols-4">
      <StatCard icon={MessageSquare} label={t.kpi.questions} value={fmtNum(questions?.value ?? 0)} meta={<Delta now={questions?.value ?? 0} prev={questions?.previousValue} />} tone="accent">
        {trend.length ? (
          <div className="ov-spark" aria-hidden>
            <Sparkline values={trend} height={28} />
          </div>
        ) : null}
      </StatCard>
      <StatCard icon={Users} label={t.kpi.activeMembers} value={fmtNum(active?.value ?? 0)} meta={<Delta now={active?.value ?? 0} prev={active?.previousValue} />} href="/people" />
      <StatCard
        icon={Files}
        label={t.kpi.searchable}
        value={`${pct(ready, published)}%`}
        meta={t.kpi.searchableMeta({ ready, published })}
        tone={ready < published ? "warning" : "success"}
        href="/studio?tab=documents&view=all"
      />
      {last}
    </div>
  );
}

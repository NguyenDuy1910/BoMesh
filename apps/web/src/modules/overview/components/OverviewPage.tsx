"use client";

import { CircleCheck, UserPlus } from "lucide-react";

import { AdminHeader, DayChart, Lines, Panel, Stats, type Line, type Stat } from "@/components/admin";
import { EmptyState, ErrorState, Page, SkeletonCards, SkeletonRows, type Tone } from "@/components/ui";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { overviewText } from "@/i18n/messages/overview";
import { fmtCompact, fmtDate, fmtNum, pct } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { usedPercent } from "@/modules/ai-usage/model";
import { useWorkspaceQuota } from "@/modules/ai-usage/queries";
import { LinkButton } from "@/modules/curation/components/parts";

import type { WorkspaceOverview } from "../api";
import { useOverview, useSearchable } from "../queries";
import { useAttention, type Attn } from "./Attention";
import { healthDue, useHealthMetrics, type HealthMetric } from "./Health";
import { KnowledgeGaps } from "./KnowledgeGaps";
import { isFreshWorkspace, setupNext, SetupGuide, useSetupSteps } from "./Setup";

const kpi = (o: WorkspaceOverview | undefined, key: string) => o?.kpis?.find((k) => k.key === key);
const MARK: Partial<Record<Tone, Line["mark"]>> = { danger: "bad", warning: "warn", accent: "warn" };

/**
 * Overview (preview `P.overview`, docs/ADMIN.md): how the week went in four figures, questions by day beside everything that
 * needs someone, then the questions the documents couldn't answer. A workspace with nothing set up gets the setup checklist as
 * the whole page.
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
  const meta = fresh ? undefined : n === null ? " " : n ? t.needYou(n) : t.nothingNeedsYou;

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
        <SkeletonCards cards={4} />
        <div className="mt-16">
          <SkeletonRows rows={6} />
        </div>
      </>
    );
  } else {
    body = (
      <>
        <Figures overview={week.data} />
        <div className="adm-row adm-row--main">
          <QuestionsByDay />
          <NeedsAttention items={items} health={health} />
        </div>
        <KnowledgeGaps />
      </>
    );
  }

  return (
    <Page width="admin">
      <AdminHeader title={m.nav.overview} meta={meta} />
      {body}
    </Page>
  );
}

/** The week in figures: each says what to compare it with, and opens where it comes from. */
function Figures({ overview }: { overview: WorkspaceOverview }) {
  const t = useMessages(overviewText).kpi;
  const ai = useMessages(aiUsageText);
  const { can } = useWorkspace();
  const searchable = useSearchable();
  const quota = useWorkspaceQuota();
  const questions = kpi(overview, "questions");
  const active = kpi(overview, "activeMembers");
  const { published = 0, ready = 0 } = searchable.data ?? {};
  const items: Stat[] = [
    { label: t.questions, value: fmtNum(questions?.value ?? 0), note: questions?.previousValue === undefined ? undefined : t.lastWeek(fmtNum(questions.previousValue)) },
    { label: t.activeMembers, value: fmtNum(active?.value ?? 0), note: t.thisWeek, href: "/people" },
    {
      label: t.searchable,
      value: searchable.data ? `${pct(ready, published)}%` : "—",
      note: searchable.data ? t.searchableMeta({ ready, published }) : undefined,
      href: "/studio?tab=documents&view=all",
    },
  ];
  if (can("workspaces.getAiQuota")) {
    const used = Number(quota.data?.usedTokenCount ?? 0);
    const percent = usedPercent(used, quota.data?.monthlyTokenLimit);
    items.push({
      label: percent === null ? ai.platform.used : t.aiLimit,
      value: !quota.data ? "—" : percent === null ? fmtCompact(used) : `${Math.round(percent)}%`,
      unit: quota.data && percent === null ? ai.tokens : undefined,
      meter: percent ?? undefined,
      note: percent === null ? ai.stats.noLimit : t.thisMonth,
      tone: percent !== null && percent >= 100 ? "bad" : percent !== null && percent >= 80 ? "warn" : undefined,
      href: "/ai-usage",
    });
  }
  return <Stats items={items} />;
}

function QuestionsByDay() {
  const t = useMessages(overviewText);
  const month = useOverview("P30D");
  const days = (month.data?.dailyUsage ?? []).map((d) => ({ label: fmtDate(`${d.date}T12:00:00`), parts: [Number(d.questionCount ?? 0)] }));
  return (
    <Panel title={t.questionsByDay} note={t.last30}>
      {month.isError ? (
        <ErrorState compact error={month.error} onRetry={() => void month.refetch()} />
      ) : month.data ? (
        <DayChart days={days} keys={[{ label: t.questionsLabel, className: "adm-c1" }]} label={t.questionsByDay} empty={t.noQuestions} />
      ) : (
        <SkeletonRows rows={4} />
      )}
    </Panel>
  );
}

/** Everything that waits for the administrator, in one list: what is broken first, then documents by count. */
function NeedsAttention({ items, health }: { items: readonly Attn[]; health: readonly HealthMetric[] | undefined }) {
  const t = useMessages(overviewText);
  const lines: Line[] = [
    ...items.map((it): Line => ({ id: it.id, mark: MARK[it.tone] ?? "warn", title: it.title, note: it.desc || undefined, href: it.href })),
    ...(health ?? []).filter((h) => h.tone && h.tone !== "share").map((h): Line => ({ id: h.href, mark: h.tone === "danger" ? "bad" : "warn", title: h.label, end: <span>{h.value}</span>, href: h.href })),
  ];
  return (
    <Panel title={t.sections.attention} flush>
      {lines.length ? <Lines items={lines} /> : <EmptyState icon={CircleCheck} tone="success" compact title={t.attention.allClear} />}
    </Panel>
  );
}

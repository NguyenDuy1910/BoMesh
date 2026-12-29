"use client";

import { CircleCheck } from "lucide-react";

import { AdminHeader, Block, Lines, Panel, Stats, type Line } from "@/components/admin";
import { EmptyState, ErrorState, LinkButton, Page, SkeletonCards, SkeletonRows } from "@/components/ui";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { platformOpsText } from "@/i18n/messages/platform-ops";
import { fmtCompact, fmtNum, fmtUsd } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { TokensByDay } from "@/modules/ai-usage/components/UsagePanels";
import { byUrgency, usedPercent } from "@/modules/ai-usage/model";
import { useAiProviders, useAiSummary } from "@/modules/ai-usage/queries";

import { componentName, unhealthyComponents } from "../model";
import { useComponents, useIndexingRows, usePlatformWorkspaces, useUsage } from "../queries";
import { useUrlState } from "./shared";
import { WorkspaceDrawer } from "./WorkspaceDrawer";
import { WorkspaceUseTable } from "./WorkspaceUseTable";

/** Workspaces shown here; the rest are on AI usage. */
const TOP = 5;

/** The console's landing (preview `P.pOverview`, docs/ADMIN.md): how much the platform is used, what it costs, and what needs someone. */
export function PlatformOverviewPage() {
  const all = useMessages(aiUsageText);
  const t = all.platform;
  const names = useMessages(platformOpsText).health.components;
  const url = useUrlState();
  const workspaces = usePlatformWorkspaces();
  const month = useUsage("P30D");
  const summary = useAiSummary();
  const providers = useAiProviders();
  const components = useComponents();
  const failedJobs = (useIndexingRows() ?? []).reduce((a, r) => a + r.failed, 0);

  const live = (workspaces.data ?? []).filter((w) => w.state === "ACTIVE");
  const reported = (providers.data ?? []).filter((p) => p.spend?.monthUsd !== undefined);
  const use = summary.data?.workspaceUsages ?? [];
  const known = Boolean(providers.data && components.data && summary.data);

  const lines: Line[] = [
    ...byUrgency(providers.data ?? []).flatMap((p): Line[] => {
      const name = p.displayName ?? "";
      const uses = [...new Set((p.models ?? []).map((m) => m.purpose))].flatMap((u) => (u ? [all.provider.use[u]] : [])).join(" · ");
      const base = { id: p.name ?? name, href: "/p/usage" };
      if (p.state === "LIMIT_REACHED") return [{ ...base, mark: "bad", title: t.exhausted(name), note: uses }];
      if (p.state === "KEY_REJECTED") return [{ ...base, mark: "bad", title: t.keyRejected(name), note: uses }];
      if (p.state === "UNREACHABLE") return [{ ...base, mark: "warn", title: t.unreachable(name), note: uses }];
      if (p.state === "NEAR_LIMIT") return [{ ...base, mark: "warn", title: t.almost(name), note: uses }];
      return [];
    }),
    ...use.flatMap((w): Line[] => {
      const percent = usedPercent(Number(w.usedTokenCount ?? 0), w.monthlyTokenLimit);
      return percent === null || percent < 80
        ? []
        : [{ id: w.workspace ?? "", mark: percent >= 100 ? "bad" : "warn", title: t.workspaceNear({ name: w.displayName ?? "", percent: Math.round(percent) }), href: "/p/usage" }];
    }),
    // A model that is down for its provider's reason is that provider's line above.
    ...unhealthyComponents((components.data ?? []).filter((c) => c.kind === "SERVICE")).map((c): Line => ({ id: c.name ?? "", mark: c.state === "DOWN" ? "bad" : "warn", title: t.component(componentName(c, names)), href: "/p/health" })),
    ...(failedJobs ? [{ id: "ingestion", mark: "warn" as const, title: t.ingestionFailed(failedJobs), href: "/p/indexing" }] : []),
  ];

  const unread = providers.isError ? providers : components.isError ? components : null;
  const failed = workspaces.isError ? workspaces : summary.isError ? summary : null;
  return (
    <Page width="admin">
      <AdminHeader title={t.overview} meta={known ? t.attentionMeta(lines.length) : " "} />
      {failed ? (
        <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
      ) : !workspaces.data || !summary.data ? (
        <>
          <SkeletonCards cards={4} />
          <div className="mt-16">
            <SkeletonRows rows={6} />
          </div>
        </>
      ) : (
        <>
          <Stats
            items={[
              { label: t.workspaces, value: fmtNum(live.length), note: t.memberCount(fmtNum(live.reduce((a, w) => a + (w.memberCount ?? 0), 0))), href: "/p/workspaces" },
              { label: t.questions, value: month.data ? fmtNum(month.data.reduce((a, u) => a + Number(u.questionCount ?? 0), 0)) : "—" },
              { label: t.used, value: fmtCompact(Number(summary.data.total?.totalTokenCount ?? 0)), unit: all.tokens, href: "/p/usage" },
              {
                label: t.spend,
                value: reported.length ? fmtUsd(reported.reduce((a, p) => a + (p.spend?.monthUsd ?? 0), 0)) : "—",
                note: !providers.data ? undefined : !reported.length ? t.spendUnknown : reported.length < providers.data.length ? t.spendOf(reported.map((p) => p.displayName).join(", ")) : t.spendNote,
                href: "/p/usage",
              },
            ]}
          />
          <div className="adm-row adm-row--main">
            <TokensByDay daily={summary.data.dailyUsages ?? []} resetTime={summary.data.resetTime} />
            <Panel title={t.attention} flush>
              {unread ? <ErrorState error={unread.error} onRetry={() => void unread.refetch()} compact /> : !known ? <SkeletonRows rows={3} /> : lines.length ? <Lines items={lines} /> : <EmptyState icon={CircleCheck} tone="success" compact title={t.nothing} />}
            </Panel>
          </div>
          <Block title={t.topWorkspaces} actions={use.length > TOP ? <LinkButton href="/p/usage">{t.seeAll}</LinkButton> : undefined}>
            <WorkspaceUseTable rows={use.slice(0, TOP)} onOpen={(id) => url.set({ open: id })} />
          </Block>
        </>
      )}
      <WorkspaceDrawer workspaceId={url.get("open") || null} onClose={() => url.set({ open: null })} />
    </Page>
  );
}

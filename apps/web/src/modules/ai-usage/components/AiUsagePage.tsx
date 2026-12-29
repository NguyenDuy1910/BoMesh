"use client";

import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, SlidersHorizontal, Users } from "lucide-react";
import { useState } from "react";

import { AdminHeader, Block, MeterCell, Stats } from "@/components/admin";
import { DataTable, EmptyState, ErrorState, Gate, IconButton, NoMatches, Page, Pager, SearchInput, SkeletonCards, SkeletonRows, UserAvatar } from "@/components/ui";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { useDebounced } from "@/lib/debounce";
import { fmtCompact, fmtDate, fmtNum } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { aipString } from "@/modules/curation/docFilter";

import { setMemberDefault, setMemberLimit, type MemberAiQuota, type WorkspaceAiQuota } from "../api";
import { projected, usedPercent } from "../model";
import { aiUsageKeys, useMemberQuotas, useWorkspaceQuota } from "../queries";
import { LimitDialog } from "./LimitDialog";
import { PurposeSplit, TokensByDay } from "./UsagePanels";

const PAGE = 20;
/** Search shows once there is more than one screen of people. */
const SEARCH_FROM = 8;

/** Workspace › AI usage (preview `P.aiUsage`, docs/ADMIN.md): what this month used against the limits, and each member's own. */
export function AiUsagePage() {
  const t = useMessages(aiUsageText);
  const { id: ws, can } = useWorkspace();
  const quota = useWorkspaceQuota();
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: aiUsageKeys.workspace(ws) });
  const q = quota.data;
  const editable = can("workspaces.updateAiQuota");

  return (
    <Page width="admin">
      <AdminHeader
        title={t.title}
        meta={q ? t.period(fmtDate(q.resetTime)) : " "}
        actions={
          editable && q ? (
            <Button variant="primary" onPress={() => setOpen(true)}>
              <SlidersHorizontal className="i" aria-hidden />
              {t.limits.set}
            </Button>
          ) : undefined
        }
      />
      {quota.isError ? (
        <ErrorState title={t.loadFailed} error={quota.error} onRetry={() => void quota.refetch()} />
      ) : q ? (
        <>
          <Figures quota={q} />
          <div className="adm-row adm-row--main">
            <TokensByDay daily={q.dailyUsages ?? []} resetTime={q.resetTime} />
            <PurposeSplit purposes={q.purposeUsages ?? []} />
          </div>
          <Members quota={q} onChanged={refresh} />
        </>
      ) : (
        <>
          <SkeletonCards cards={4} />
          <div className="mt-16">
            <SkeletonRows rows={6} />
          </div>
        </>
      )}
      {open && q ? (
        <LimitDialog
          title={t.limits.title}
          limit={q.memberMonthlyTokenLimit}
          help={t.limits.help}
          note={q.monthlyTokenLimit === undefined ? t.limits.workspaceUnlimited : t.limits.workspaceNote(fmtCompact(Number(q.monthlyTokenLimit)))}
          onSave={async (tokens) => {
            await setMemberDefault(ws, tokens);
            await refresh();
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </Page>
  );
}

function Figures({ quota: q }: { quota: WorkspaceAiQuota }) {
  const t = useMessages(aiUsageText).stats;
  const tokens = useMessages(aiUsageText).tokens;
  const used = Number(q.usedTokenCount ?? 0);
  const percent = usedPercent(used, q.monthlyTokenLimit);
  const pace = projected(used, q.startTime, q.resetTime);
  const over = pace !== null && q.monthlyTokenLimit !== undefined && pace > Number(q.monthlyTokenLimit);
  const limited = q.limitedMemberCount ?? 0;
  return (
    <Stats
      items={[
        {
          label: t.used,
          value: fmtCompact(used),
          unit: tokens,
          meter: percent ?? undefined,
          note: percent === null ? t.noLimit : t.ofLimit({ percent: Math.round(percent), limit: fmtCompact(Number(q.monthlyTokenLimit)) }),
          tone: percent === null || percent < 80 ? undefined : percent >= 100 ? "bad" : "warn",
        },
        { label: t.pace, value: pace === null ? "—" : fmtCompact(pace), unit: pace === null ? undefined : tokens, note: over ? t.paceOver : t.paceNote, tone: over ? "warn" : undefined },
        {
          label: t.perMember,
          value: q.memberMonthlyTokenLimit === undefined ? "—" : fmtCompact(Number(q.memberMonthlyTokenLimit)),
          unit: q.memberMonthlyTokenLimit === undefined ? undefined : tokens,
          note: q.memberMonthlyTokenLimit === undefined ? t.noLimit : t.perMemberNote,
        },
        { label: t.limited, value: fmtNum(limited), note: limited ? t.limitedSome : t.limitedNone, tone: limited ? "warn" : undefined },
      ]}
    />
  );
}

function Members({ quota, onChanged }: { quota: WorkspaceAiQuota; onChanged: () => Promise<unknown> }) {
  const all = useMessages(aiUsageText);
  const t = all.members;
  const { id: ws, can } = useWorkspace();
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 250);
  const members = useMemberQuotas(q ? `displayName = ${aipString(`*${q}*`)}` : "", "usedTokenCount desc", PAGE);
  const [editing, setEditing] = useState<MemberAiQuota | null>(null);
  const editable = can("members.updateAiQuota");
  const common = quota.memberMonthlyTokenLimit;

  return (
    <Block title={t.title}>
      {q || search || (members.total ?? 0) >= SEARCH_FROM ? (
        <div className="toolbar">
          <SearchInput value={search} onChange={setSearch} placeholder={t.search} />
        </div>
      ) : null}
      <Gate query={members} skeleton={<SkeletonRows rows={6} />} isEmpty={(d) => !q && !(d.memberAiQuotas ?? []).length} empty={<EmptyState icon={Users} title={t.emptyTitle} boxed />}>
        {(data) => {
          const rows = data.memberAiQuotas ?? [];
          if (!rows.length) return <NoMatches what={t.what} onClear={() => setSearch("")} />;
          return (
            <DataTable
              label={t.label}
              rows={rows}
              getRowId={(m) => m.member ?? m.name ?? ""}
              columns={[
                {
                  id: "name",
                  header: t.member,
                  primary: true,
                  cell: (m) => (
                    <span className="row gap-12">
                      <UserAvatar name={m.displayName ?? ""} />
                      <span className="stack" style={{ minWidth: 0 }}>
                        <span className="cell-title truncate" translate="no">
                          {m.displayName}
                        </span>
                        <span className="cell-sub truncate" translate="no">
                          {m.email}
                        </span>
                      </span>
                    </span>
                  ),
                },
                {
                  id: "used",
                  header: t.used,
                  width: "38%",
                  cell: (m) => {
                    const used = Number(m.usedTokenCount ?? 0);
                    return (
                      <MeterCell value={usedPercent(used, m.effectiveMonthlyTokenLimit)} label={`${m.displayName ?? ""}: ${t.used}`}>
                        {fmtCompact(used)}
                      </MeterCell>
                    );
                  },
                },
                {
                  id: "limit",
                  header: t.limit,
                  align: "end",
                  mobileLabel: t.limit,
                  cell: (m) => (
                    <span className="stack">
                      <span className="num">
                        {m.effectiveMonthlyTokenLimit === undefined ? <span className="muted">{all.stats.noLimit}</span> : Number(m.effectiveMonthlyTokenLimit) === 0 ? t.stopped : fmtCompact(Number(m.effectiveMonthlyTokenLimit))}
                      </span>
                      {m.monthlyTokenLimit === undefined ? null : <span className="cell-sub">{t.own}</span>}
                    </span>
                  ),
                },
                ...(editable
                  ? [
                      {
                        id: "edit",
                        header: <span className="sr-only">{t.change}</span>,
                        align: "end" as const,
                        width: 64,
                        cell: (m: MemberAiQuota) => <IconButton icon={Pencil} tip={t.change} size="sm" onPress={() => setEditing(m)} />,
                      },
                    ]
                  : []),
              ]}
              footer={members.page > 1 || members.hasNext ? <Pager page={members.page} pageSize={PAGE} total={members.total} pageCount={rows.length} hasNext={members.hasNext} onPageChange={members.setPage} /> : undefined}
            />
          );
        }}
      </Gate>
      {editing ? (
        <LimitDialog
          title={all.limits.memberTitle(editing.displayName ?? "")}
          limit={editing.monthlyTokenLimit}
          help={all.limits.memberHelp(common === undefined ? undefined : fmtCompact(Number(common)))}
          onSave={async (tokens) => {
            await setMemberLimit(ws, editing.member ?? "", tokens);
            await onChanged();
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Block>
  );
}

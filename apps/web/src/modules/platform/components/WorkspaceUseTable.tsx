"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { MeterCell } from "@/components/admin";
import { DataTable, IconButton, WorkspaceMark } from "@/components/ui";
import { PencilIcon } from "@/components/ui/icons";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { resourceId } from "@/lib/api/client";
import { fmtCompact, fmtNum } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { setWorkspaceLimit, type WorkspaceAiUsage } from "@/modules/ai-usage/api";
import { LimitDialog } from "@/modules/ai-usage/components/LimitDialog";
import { usedPercent } from "@/modules/ai-usage/model";
import { aiUsageKeys } from "@/modules/ai-usage/queries";

import { lastSegment } from "../model";
import { useIsPlatformAdmin, useUsage, useWorkspaceIndex } from "../queries";

/** Every workspace with its AI use this month, its limit (platform admins change it here) and how much it is asked. */
export function WorkspaceUseTable({ rows, onOpen }: { rows: readonly WorkspaceAiUsage[]; onOpen: (id: string) => void }) {
  const all = useMessages(aiUsageText);
  const t = all.platform;
  const admin = useIsPlatformAdmin();
  const workspaces = useWorkspaceIndex();
  const month = useUsage("P30D");
  const questions = new Map((month.data ?? []).map((u) => [lastSegment(u.workspace), Number(u.questionCount ?? 0)]));
  const client = useQueryClient();
  const [editing, setEditing] = useState<WorkspaceAiUsage | null>(null);
  const idOf = (r: WorkspaceAiUsage) => resourceId(r.workspace);

  return (
    <>
      <DataTable
        label={t.topWorkspaces}
        rows={rows}
        getRowId={idOf}
        onRowAction={(r) => onOpen(idOf(r))}
        columns={[
          {
            id: "name",
            header: t.workspace,
            primary: true,
            cell: (r) => (
              <span className="row gap-12">
                <WorkspaceMark name={r.displayName ?? ""} logo={workspaces.get(idOf(r))?.logoUri} size={28} />
                <span className="cell-title truncate" translate="no">
                  {r.displayName}
                </span>
              </span>
            ),
          },
          {
            id: "used",
            header: all.stats.used,
            width: "30%",
            cell: (r) => {
              const used = Number(r.usedTokenCount ?? 0);
              return (
                <MeterCell value={usedPercent(used, r.monthlyTokenLimit)} label={`${r.displayName ?? ""}: ${all.stats.used}`}>
                  {fmtCompact(used)}
                </MeterCell>
              );
            },
          },
          {
            id: "limit",
            header: all.members.limit,
            align: "end",
            mobileLabel: all.members.limit,
            cell: (r) => (r.monthlyTokenLimit === undefined ? <span className="muted">{all.stats.noLimit}</span> : <span className="num">{fmtCompact(Number(r.monthlyTokenLimit))}</span>),
          },
          { id: "questions", header: t.questions, align: "end", className: "hide-md", hideOnMobile: true, cell: (r) => <span className="num">{month.data ? fmtNum(questions.get(idOf(r)) ?? 0) : "—"}</span> },
          ...(admin
            ? [
                {
                  id: "edit",
                  header: <span className="sr-only">{t.changeLimit}</span>,
                  align: "end" as const,
                  width: 64,
                  cell: (r: WorkspaceAiUsage) => <IconButton icon={PencilIcon} tip={t.changeLimit} size="sm" onPress={() => setEditing(r)} />,
                },
              ]
            : []),
        ]}
      />
      {editing ? (
        <LimitDialog
          title={all.limits.workspaceTitle(editing.displayName ?? "")}
          limit={editing.monthlyTokenLimit}
          help={all.limits.help}
          onSave={async (tokens) => {
            await setWorkspaceLimit(idOf(editing), tokens);
            await client.invalidateQueries({ queryKey: aiUsageKeys.summary });
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

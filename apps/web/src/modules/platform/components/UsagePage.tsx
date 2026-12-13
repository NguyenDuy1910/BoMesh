"use client";

import { Button } from "@heroui/react";
import { ChartColumn, Download } from "lucide-react";
import { useState } from "react";

import { DataTable, EmptyState, Gate, Page, PageHeader, PreviewChip, ProgressBar, Segmented, SkeletonRows, Tip, toast, WorkspaceMark } from "@/components/ui";
import { LOCALES } from "@/i18n/messages";
import { platformText } from "@/i18n/messages/platform";
import { errorMessage } from "@/lib/api/client";
import { fmtNum } from "@/lib/format";
import { useLang, useMessages } from "@/lib/i18n";

import { exportUsage, type UsageWindow, type Workspace } from "../api";
import { lastSegment } from "../model";
import { useUsage, useWorkspaceIndex } from "../queries";
import { openDownload, useUrlState } from "./shared";
import { WorkspaceDrawer } from "./WorkspaceDrawer";

/** Preview `WINDOWS`, limited to the windows `workspaces:summarizeUsage` supports (labels: `platformText.periods`). */
const WINDOWS = ["7", "30"] as const;

const API_WINDOW: Record<string, UsageWindow> = { "7": "P7D", "30": "P30D" };

interface UsageRow {
  id: string;
  workspace?: Workspace;
  questions: number;
  active: number;
  processed: number;
}

/** Preview `P.pUsage`: the range with the totals it describes, then demand by workspace with share of questions. */
export function UsagePage() {
  const m = useMessages();
  const t = useMessages(platformText);
  const lang = useLang();
  const url = useUrlState();
  const win = API_WINDOW[url.get("win")] ? url.get("win") : "30";
  const usage = useUsage(API_WINDOW[win]);
  const workspaces = useWorkspaceIndex();
  const [exporting, setExporting] = useState(false);

  const exportCsv = async () => {
    setExporting(true);
    try {
      openDownload(await exportUsage(API_WINDOW[win]));
      toast(t.usage.saved(win));
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Page>
      <PageHeader
        title={m.nav.usage}
        chips={<PreviewChip tooltip={t.shared.previewTip} />}
        actions={
          <Button variant="tertiary" isPending={exporting} isDisabled={!usage.data} onPress={() => void exportCsv()}>
            <Download className="i" aria-hidden />
            {t.shared.exportCsv}
          </Button>
        }
      />
      <Gate
        query={usage}
        skeleton={<SkeletonRows rows={6} />}
        isEmpty={(data) => data.length === 0}
        empty={<EmptyState icon={ChartColumn} title={t.usage.emptyTitle} description={t.usage.emptyDescription} boxed />}
      >
        {(data) => {
          const rows: UsageRow[] = data.map((u) => {
            const id = lastSegment(u.workspace);
            return {
              id,
              workspace: workspaces.get(id),
              questions: Number(u.questionCount ?? 0),
              active: Number(u.activeMemberCount ?? 0),
              processed: Number(u.processedDocumentCount ?? 0),
            };
          });
          const total = (k: "questions" | "active" | "processed") => rows.reduce((a, r) => a + r[k], 0);
          const q = total("questions");
          const active = total("active");
          const processed = total("processed");
          return (
            <>
              {/* Totals are one sentence next to the range they describe; the table carries the detail. */}
              <div className="toolbar pf-usage-bar">
                <Segmented
                  label={t.shared.timeRange}
                  value={win}
                  options={WINDOWS.map((days) => ({ value: days, label: t.periods[days] }))}
                  onChange={(v) => url.set({ win: v === "30" ? null : v })}
                />
                <p className="pf-usage-sum">
                  <span>
                    <span className="medium num">{fmtNum(q)}</span> {t.usage.questionsNoun(q)}
                  </span>
                  <span aria-hidden>·</span>
                  <span>
                    <span className="medium num">{fmtNum(active)}</span> {t.usage.activeNoun(active)}
                  </span>
                  <span aria-hidden>·</span>
                  <span>
                    <span className="medium num">{fmtNum(processed)}</span> {t.usage.processedNoun(processed)}
                  </span>
                </p>
              </div>
              <DataTable
                label={t.usage.tableLabel}
                rows={rows}
                getRowId={(r) => r.id}
                defaultSort={{ column: "questions", direction: "descending" }}
                onRowAction={(r) => url.set({ open: r.id })}
                columns={[
                  {
                    id: "name",
                    header: t.shared.workspace,
                    primary: true,
                    sortValue: (r) => r.workspace?.displayName?.toLowerCase(),
                    cell: (r) => (
                      <div className="row gap-8">
                        <WorkspaceMark name={r.workspace?.displayName ?? "?"} logo={r.workspace?.logoUri} size={24} />
                        <span className="cell-title truncate" translate="no">
                          {r.workspace?.displayName ?? t.shared.removedWorkspace}
                        </span>
                      </div>
                    ),
                  },
                  {
                    id: "questions",
                    header: t.shared.questions,
                    align: "end",
                    sortValue: (r) => r.questions,
                    cell: (r) => {
                      const share = q ? (r.questions / q) * 100 : 0;
                      return (
                        <Tip content={t.usage.shareOfQuestions(share.toLocaleString(LOCALES[lang], { maximumFractionDigits: 1, minimumFractionDigits: 1 }))}>
                          <span className="pf-share">
                            <span className="num">{fmtNum(r.questions)}</span>
                            <ProgressBar value={share} label={t.usage.shareLabel} />
                          </span>
                        </Tip>
                      );
                    },
                  },
                  {
                    id: "active",
                    header: t.usage.activePeople,
                    align: "end",
                    mobileLabel: t.usage.activePeople,
                    sortValue: (r) => r.active,
                    cell: (r) => <span className="num">{fmtNum(r.active)}</span>,
                  },
                  {
                    id: "processed",
                    header: t.usage.processed,
                    align: "end",
                    className: "hide-md",
                    hideOnMobile: true,
                    sortValue: (r) => r.processed,
                    cell: (r) => <span className="num">{fmtNum(r.processed)}</span>,
                  },
                ]}
              />
            </>
          );
        }}
      </Gate>
      <WorkspaceDrawer workspaceId={url.get("open") || null} onClose={() => url.set({ open: null })} />
    </Page>
  );
}

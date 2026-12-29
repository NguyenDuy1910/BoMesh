"use client";

import { useMemo } from "react";

import { ClearFilters, DataTable, EmptyState, FilterButton, Gate, NoMatches, Pager, SkeletonRows, StatusChip, type DataTableColumn } from "@/components/ui";
import { HistoryIcon } from "@/components/ui/icons";
import { ingestionText } from "@/i18n/messages/ingestion";
import { resourceId } from "@/lib/api/client";
import { fmtDateTime, fmtDuration } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import type { Item } from "@/modules/knowledge/bases/model";

import { sourceOfSync, type Connection, type Source, type Sync } from "../api";
import { RUN_STATUSES, sourceName, syncDeltaText, syncDuration, syncStatus, syncTotals, triggerLabel, type RunStatus } from "../model";
import { useSyncPages } from "../queries";
import { SourceAppIcon, SyncProgress, useParamState } from "./shared";

const PAGE_SIZE = 10;

/** The ListSyncs filter for each status (`syncStatus`). */
const STATUS_FILTER: Record<RunStatus, string> = {
  running: "state = RUNNING",
  failed: "state = FAILED",
  completed: "state = SUCCEEDED AND failedCount = 0",
  partial: "state = SUCCEEDED AND failedCount > 0",
};

/** Sync history (preview `tabHistory`): every source's syncs, filtered by source and status on the server, 10 per page. */
export function HistoryTab({
  sources,
  connections,
  collections,
  onOpen,
}: {
  sources: readonly Source[];
  connections: ReadonlyMap<string, Connection>;
  collections: ReadonlyMap<string, Item>;
  onOpen: (sync: Sync) => void;
}) {
  const t = useMessages(ingestionText);
  const { params, set } = useParamState();
  const sourceFilter = params.get("source") ?? "";
  const status = params.get("status") ?? "";
  const byId = useMemo(() => new Map(sources.map((s) => [resourceId(s.name), s] as const)), [sources]);
  const syncs = useSyncPages({ source: byId.get(sourceFilter)?.name, filter: STATUS_FILTER[status as RunStatus] }, PAGE_SIZE);

  const columns = useMemo<DataTableColumn<Sync>[]>(
    () => [
      {
        id: "source",
        header: t.common.source,
        primary: true,
        cell: (sync) => {
          const source = byId.get(resourceId(sourceOfSync(sync)));
          return (
            <div className="row gap-12">
              <SourceAppIcon source={source} connections={connections} />
              <div className="stack src-min">
                <span className="cell-title truncate" translate="no">
                  {source ? sourceName(source) : t.common.removedSource}
                </span>
                <span className="cell-sub truncate" translate="no">
                  {source ? (collections.get(source.targetCollection)?.displayName ?? "") : ""}
                </span>
              </div>
            </div>
          );
        },
      },
      {
        id: "trigger",
        header: t.history.trigger,
        hideOnMobile: true,
        cell: (sync) => (sync.trigger ? triggerLabel(sync.trigger) : "—"),
      },
      { id: "started", header: t.history.started, className: "num", cell: (sync) => fmtDateTime(sync.startTime) },
      {
        id: "duration",
        header: t.history.duration,
        hideOnMobile: true,
        className: "num muted",
        cell: (sync) => {
          const ms = syncDuration(sync);
          return ms ? fmtDuration(ms) : "—";
        },
      },
      {
        id: "documents",
        header: t.history.documents,
        cell: (sync) => {
          if (sync.state === "RUNNING") {
            const totals = syncTotals(sync);
            return <SyncProgress label={t.common.soFar(totals.added + totals.updated)} />;
          }
          return <span className={sync.failedCount ? "text-warning" : undefined}>{syncDeltaText(sync)}</span>;
        },
      },
      { id: "status", header: t.common.status, cell: (sync) => <StatusChip kind="run" value={syncStatus(sync)} /> },
    ],
    [byId, connections, collections, t],
  );

  const none = <EmptyState icon={HistoryIcon} title={t.history.empty} description={t.history.emptyDesc} boxed />;

  return (
    <Gate query={syncs} skeleton={<SkeletonRows rows={6} />} isEmpty={(d) => !sourceFilter && !status && !d.syncs?.length} empty={none}>
      {(data) => {
        const sourceOptions = sources.map((s) => ({ value: resourceId(s.name), label: sourceName(s) }));
        const rows = data.syncs ?? [];
        // Filters only once there are enough syncs to need them (or one is in use).
        const tools = syncs.hasNext || syncs.page > 1 || rows.length >= 7 || !!(sourceFilter || status);
        return (
          <>
            {tools ? (
              <div className="toolbar">
                {sourceOptions.length > 1 || sourceFilter ? (
                  <FilterButton label={t.common.source} options={sourceOptions} value={sourceFilter} onChange={(v) => set({ source: v || null, page: null })} />
                ) : null}
                <FilterButton label={t.common.status} options={RUN_STATUSES.map((value) => ({ value, label: t.run[value] }))} value={status} onChange={(v) => set({ status: v || null, page: null })} />
                <ClearFilters isActive={!!(sourceFilter || status)} onClear={() => set({ source: null, status: null, page: null })} />
              </div>
            ) : null}
            {rows.length ? (
              <DataTable
                label={t.history.label}
                rows={rows}
                columns={columns}
                getRowId={(s) => s.name ?? ""}
                onRowAction={onOpen}
                footer={<Pager page={syncs.page} pageSize={PAGE_SIZE} total={syncs.total} pageCount={rows.length} hasNext={syncs.hasNext} onPageChange={syncs.setPage} />}
              />
            ) : (
              <NoMatches what={t.history.noMatches} onClear={() => set({ source: null, status: null, page: null })} />
            )}
          </>
        );
      }}
    </Gate>
  );
}

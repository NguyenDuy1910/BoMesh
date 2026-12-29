"use client";

import { Button, Card, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";

import { Callout, EmptyState, FileIcon, List, ListItem, SkeletonRows, StatusChip, toast } from "@/components/ui";
import {
  AlertIcon,
  CheckCircleIcon,
  ClockIcon,
  HistoryIcon,
  type IconComponent,
  RetryIcon,
  StopIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import { ingestionText, type IngestionText } from "@/i18n/messages/ingestion";
import { fmtDateTime, fmtDuration, fmtNum } from "@/lib/format";
import { serverText, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import type { SourceActions } from "../actions";
import { getSync, type Connection, type Source, type Sync } from "../api";
import { appName, isReviewFirst, sourceName, syncDuration, syncStatus, syncTotals, triggerLabel } from "../model";
import { openReconnect } from "../overlays";
import { ingestionKeys, useSource } from "../queries";
import { Sheet, SheetSection } from "./Sheet";
import { SourceAppIcon, useParamState } from "./shared";

type StepState = "done" | "warn" | "failed" | "pending" | "active" | "stopped";
interface Step {
  label: string;
  state: StepState;
  note: string;
  ms?: number;
}

const STEP_ICON: Record<Exclude<StepState, "active">, IconComponent> = { done: CheckCircleIcon, warn: AlertIcon, failed: XCircleIcon, pending: ClockIcon, stopped: StopIcon };

/**
 * The steps of a sync, from what the API reports: a sync finds and registers
 * changes; making them searchable is a separate processing run, so the last
 * step reflects what the source still has waiting or in review.
 */
function syncSteps(sync: Sync, source: Source | undefined, app: string, t: IngestionText): Step[] {
  const c = syncTotals(sync);
  const s = t.sync.step;
  const changed = c.added + c.updated + c.removed;
  const elapsed = syncDuration(sync);
  if (sync.state === "FAILED" && !changed && !c.failed) {
    return [
      { label: s.find, state: "failed", note: s.couldntOpen({ app }), ms: elapsed },
      { label: s.read, state: "pending", note: s.notStarted },
      { label: s.searchable, state: "pending", note: s.notStarted },
    ];
  }
  if (sync.state === "RUNNING") {
    return [
      { label: s.find, state: "active", note: s.foundSoFar(changed + c.failed) },
      { label: s.read, state: changed ? "active" : "pending", note: s.readCount(c.added + c.updated) },
      { label: s.searchable, state: "pending", note: s.waiting },
    ];
  }
  const waiting = source?.pendingDocumentCount ?? 0;
  const review = source?.inReviewCount ?? 0;
  const last = !source
    ? t.common.sourceDisconnected
    : review && isReviewFirst(source)
      ? s.inReview(review)
      : waiting
        ? t.common.waitingToProcess(waiting)
        : s.ready(c.added + c.updated);
  return [
    { label: s.find, state: "done", note: s.found(changed + c.failed) },
    { label: s.read, state: c.failed ? "warn" : "done", note: c.failed ? s.readWithFailures({ read: c.added + c.updated, failed: c.failed }) : s.readCount(c.added + c.updated), ms: elapsed },
    { label: s.searchable, state: waiting || (review && source && isReviewFirst(source)) ? "pending" : "done", note: last },
  ];
}

/** The sync drawer (preview `DR['src-run']`), opened by `?sync=<source id>.<sync id>`. */
export function SyncDrawer({ param, connections, actions }: { param: string | null; connections: ReadonlyMap<string, Connection>; actions: SourceActions }) {
  const { id, name: workspace, can } = useWorkspace();
  const t = useMessages(ingestionText);
  const { set } = useParamState();
  const [sourceId = "", syncId = ""] = (param ?? "").split(".");
  const syncName = param ? `${workspace}/sources/${sourceId}/syncs/${syncId}` : "";
  const query = useQuery({
    queryKey: [...ingestionKeys.syncs(id, sourceId), "one", syncId],
    queryFn: () => getSync(id, syncName),
    enabled: !!param,
    retry: false,
    refetchInterval: (q) => (q.state.data?.state === "RUNNING" ? 3000 : false),
  });
  const sourceQuery = useSource(param ? `${workspace}/sources/${sourceId}` : null);
  const close = () => set({ sync: null });

  if (!param) return <Sheet isOpen={false} onClose={close} title="">{null}</Sheet>;
  const sync = query.data;
  if (!sync) {
    return (
      <Sheet isOpen onClose={close} title={query.isError ? t.sync.notFound : t.sync.title}>
        {query.isError ? <EmptyState icon={HistoryIcon} title={t.sync.gone} /> : <SkeletonRows rows={5} />}
      </Sheet>
    );
  }

  const source = sourceQuery.data;
  const connection = source ? connections.get(source.connection) : undefined;
  const app = appName(connection?.connector);
  const manage = can("sources.create");
  const c = syncTotals(sync);
  const elapsed = syncDuration(sync);
  const status = syncStatus(sync);
  const who = sync.trigger ? triggerLabel(sync.trigger) : "";

  let top = null;
  if (sync.state === "FAILED")
    top = (
      <Callout
        tone="danger"
        title={t.sync.couldntReach({ app })}
        description={sync.error?.message ? serverText(sync.error.message) : t.sync.stoppedEarly}
        actions={
          connection && connection.state !== "ACTIVE" && manage ? (
            <Button size="sm" variant="primary" onPress={() => openReconnect(connection.name ?? "")}>
              {t.common.reconnect}
            </Button>
          ) : null
        }
      />
    );
  if (sync.state === "RUNNING")
    top = (
      <Card variant="secondary" className="src-live">
        <span className="medium">{t.common.documentsSoFar(c.added + c.updated)}</span>
      </Card>
    );

  const tiles: ["added" | "updated" | "failed" | "removed", string, number][] = [
    ["added", t.sync.added, c.added],
    ["updated", t.sync.updated, c.updated],
    ["failed", t.sync.failed, c.failed],
  ];
  if (c.removed) tiles.push(["removed", t.sync.removed, c.removed]);

  const failures = sync.failures ?? [];
  const syncing = source?.lastSync?.state === "RUNNING";
  const retry = async () => {
    if (!source) return;
    const next = await actions.syncNow(source);
    if (!next) return;
    toast(t.sync.retrying(failures.length), { tone: "accent" });
    set({ sync: `${sourceId}.${next.name?.split("/").pop() ?? ""}` });
  };

  return (
    <Sheet
      isOpen
      onClose={close}
      lead={<SourceAppIcon source={source} connections={connections} size="lg" />}
      title={source ? sourceName(source) : t.common.removedSource}
      description={`${fmtDateTime(sync.startTime)}${who ? ` · ${who}` : ""}`}
      footer={
        source ? (
          <>
            <Button variant="secondary" onPress={() => set({ sync: null, open: sourceId })}>
              {t.sync.openSource}
            </Button>
            {manage && failures.length ? (
              <Button variant="primary" isDisabled={syncing} onPress={() => void retry()}>
                <RetryIcon className="i" aria-hidden />
                {t.sync.retryFailed}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      <section className="drawer__section">
        <div className="row gap-8 wrap mb-16">
          <StatusChip kind="run" value={status} />
          {sync.state !== "RUNNING" && elapsed ? <span className="t-sm muted">{t.sync.took({ duration: fmtDuration(elapsed) })}</span> : null}
        </div>
        {top ? <div className="mb-16">{top}</div> : null}
        {sync.state === "RUNNING" ? null : (
          <div className="src-counts">
            {tiles.map(([key, label, n]) => (
              <div key={key} className="src-counts__tile">
                <div className={clsx("src-counts__n num", key === "failed" && n && "text-danger")}>{fmtNum(n)}</div>
                <div className="t-xs muted">{label}</div>
              </div>
            ))}
          </div>
        )}
      </section>
      <SheetSection title={t.sync.steps}>
        <ol className="src-timeline">
          {syncSteps(sync, source, app, t).map((step) => {
            const Icon = step.state === "active" ? null : STEP_ICON[step.state];
            return (
              <li key={step.label} className={`src-timeline__step src-timeline__step--${step.state}`}>
                <span className="src-timeline__icon">{Icon ? <Icon className="i i-sm" aria-hidden /> : <Spinner size="sm" />}</span>
                <div className="grow">
                  <div className="medium">{step.label}</div>
                  <div className="description">{step.note}</div>
                </div>
                {step.ms && step.ms >= 1000 ? <span className="t-xs muted num">{fmtDuration(step.ms)}</span> : null}
              </li>
            );
          })}
        </ol>
      </SheetSection>
      {failures.length ? (
        <SheetSection title={t.sync.unreadable}>
          <List>
            {failures.map((f, i) => (
              <ListItem key={`${f.resourceId}-${i}`} lead={<FileIcon name={f.displayName} size="sm" />} title={f.displayName || f.resourceId || t.sync.file} contentTitle description={f.message ? serverText(f.message) : t.sync.fileUnreadable} />
            ))}
          </List>
        </SheetSection>
      ) : null}
    </Sheet>
  );
}

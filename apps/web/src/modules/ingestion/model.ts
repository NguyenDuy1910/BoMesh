import { appOf } from "@/components/ui";
import { type IconComponent, ShieldCheckIcon, ZapIcon } from "@/components/ui/icons";
import { ingestionText, type IngestionText } from "@/i18n/messages/ingestion";
import { resourceId } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";

import type { Connection, Connector, PublishingPolicy, Source, Sync } from "./api";

/**
 * Plain-language vocabulary for ingestion resources: the preview's source,
 * account and run states (Kit `STATUS`) mapped from the API's enums.
 */

/** Kit `AppIcon` key for a connector name (`connectors/google_drive` → `gdrive`). */
export function appKey(connector: string | undefined | null): string {
  const key = resourceId(connector);
  return key === "google_drive" ? "gdrive" : key;
}

/** "Google Drive" — the Kit registry name, else the catalog's display name. */
export function appName(connector: string | undefined | null, catalog?: readonly Connector[]): string {
  const known = appOf(appKey(connector))?.name;
  if (known) return known;
  return catalog?.find((c) => c.name === connector)?.displayName ?? textOf(ingestionText).fallback.app;
}

/** Who runs the sign-in ("Google", "Atlassian"). */
export function providerOf(connector: string | undefined | null): string {
  return appOf(appKey(connector))?.provider ?? textOf(ingestionText).fallback.provider;
}

/* ═══════════════ Sources ═══════════════ */

export type SourceStatus = "healthy" | "syncing" | "failed" | "reconnect" | "paused";

export function sourceStatus(source: Source): SourceStatus {
  if (source.lastSync?.state === "RUNNING") return "syncing";
  switch (source.state) {
    case "PAUSED":
      return "paused";
    case "REAUTHORIZATION_REQUIRED":
      return "reconnect";
    case "FAILED":
      return "failed";
    default:
      return "healthy";
  }
}

export const sourceName = (source: Source) => source.displayName || source.externalResource?.displayName || textOf(ingestionText).fallback.source;
/** What the source reads ("Shared drives / Sales Enablement"). */
export const scopeText = (source: Source) => source.externalResource?.displayName || textOf(ingestionText).fallback.scope;

/** Studio → Sources with the source drawer open. */
export const sourceHref = (source: string | undefined) => `/studio?tab=sources&open=${resourceId(source)}`;

export const isReviewFirst = (source: Pick<Source, "publishingPolicy">) => source.publishingPolicy !== "AUTO_PUBLISH";

/** Pause needs an ACTIVE source, Resume a PAUSED one (a FAILED or expired one can do neither). */
export const canTogglePause = (source: Pick<Source, "state">) => source.state === "ACTIVE" || source.state === "PAUSED";

/** The source's running sync is its first one (trigger CREATION), from the sync list. */
export function isFirstSync(source: Source, syncs: ReadonlyMap<string, Sync>): boolean {
  return source.lastSync?.state === "RUNNING" && syncs.get(source.lastSync.sync ?? "")?.trigger === "CREATION";
}

/** A finished sync where some files couldn't be read (preview `srcState` "partial"). */
export const syncedWithIssues = (source: Source) => sourceStatus(source) === "healthy" && source.lastSync?.state === "SUCCEEDED" && (source.lastSync.failedCount ?? 0) > 0;

/** The one visible row action (preview `rowActKind`): the row's fix, else what it's doing, else a quiet Sync now. */
export type RowActionKind = "reconnect" | "retry" | "resume" | "process" | "sync" | "";

export function rowActionKind(source: Source, connection: Connection | undefined): RowActionKind {
  const status = sourceStatus(source);
  if (status === "syncing") return "";
  if (status === "reconnect") return "reconnect";
  if (status === "failed") return "retry";
  if (status === "paused") return "resume";
  if ((source.pendingDocumentCount ?? 0) > 0) return "process";
  if (connection?.state === "ACTIVE") return "sync";
  return "";
}

/** The last sync in a few words: "3 added · 5 updated", "4 sent to review", "Failed". */
export function lastSyncText(source: Source): string {
  const last = source.lastSync;
  if (!last) return "";
  const t = textOf(ingestionText).delta;
  if (last.state === "FAILED") return t.failed;
  const added = last.addedCount ?? 0;
  const updated = last.updatedCount ?? 0;
  const failed = last.failedCount ?? 0;
  if (isReviewFirst(source) && added + updated > 0) return [t.sentToReview(added + updated), failed && t.failedCount(failed)].filter(Boolean).join(" · ");
  return [added && t.added(added), updated && t.updated(updated), last.removedCount && t.removed(last.removedCount), failed && t.failedCount(failed)].filter(Boolean).join(" · ") || t.none;
}

/** Publishing policy for new and changed files; its words are `policy[css]` in the Sources catalog. */
export const POLICY: Readonly<Record<PublishingPolicy, { icon: IconComponent; css: "auto" | "review" }>> = {
  AUTO_PUBLISH: { icon: ZapIcon, css: "auto" },
  REVIEW_FIRST: { icon: ShieldCheckIcon, css: "review" },
};
export const policyOf = (source: Pick<Source, "publishingPolicy">): PublishingPolicy => (isReviewFirst(source) ? "REVIEW_FIRST" : "AUTO_PUBLISH");
/** The two policies as choices, in `t`'s language. */
export const policyChoices = (t: IngestionText) =>
  (["AUTO_PUBLISH", "REVIEW_FIRST"] as const).map((value) => ({ value, title: t.policy[POLICY[value].css].label, description: t.policy[POLICY[value].css].desc }));

/* ═══════════════ Accounts ═══════════════ */

export type AccountStatus = "connected" | "expired" | "error" | "authorizing";

export function accountStatus(connection: Connection): AccountStatus {
  switch (connection.state) {
    case "ACTIVE":
      return "connected";
    case "REAUTHORIZATION_REQUIRED":
      return "expired";
    case "FAILED":
      return "error";
    default:
      return "authorizing";
  }
}

/** "ana@northwind.com" — the signed-in account, else the connection's name. */
export function accountLabel(connection: Connection | undefined | null): string {
  if (!connection) return "";
  return connection.account?.displayName || connection.displayName || textOf(ingestionText).fallback.account({ app: appName(connection.connector) });
}

/** The email a token-based (Confluence) connection signs in with; not a secret. */
function tokenUser(connection: Connection | undefined | null): string | undefined {
  const user = (connection?.config as Record<string, unknown> | undefined)?.username;
  return typeof user === "string" && user ? user : undefined;
}

/** Secondary line: "Confluence · northwind.atlassian.net" or "Confluence · ana@northwind.com". */
export function accountSub(connection: Connection): string {
  const label = accountLabel(connection);
  const extra = connection.account?.resourceLabel || tokenUser(connection);
  return [appName(connection.connector), extra && extra !== label ? extra : null].filter(Boolean).join(" · ");
}

/** Who to sign in as when reconnecting. */
export const accountUser = (connection: Connection | undefined | null) =>
  connection?.account?.displayName || tokenUser(connection) || accountLabel(connection) || textOf(ingestionText).fallback.accountOwner;

/* ═══════════════ Syncs ═══════════════ */

export type RunStatus = "running" | "completed" | "partial" | "failed";

export function syncStatus(sync: Sync): RunStatus {
  if (sync.state === "RUNNING") return "running";
  if (sync.state === "FAILED") return "failed";
  return sync.failedCount ? "partial" : "completed";
}

/** Run statuses in filter order; their labels are `run[status]` in the Sources catalog. */
export const RUN_STATUSES: readonly RunStatus[] = ["running", "completed", "partial", "failed"];

/** "Manual", "Scheduled", "First sync". */
export function triggerLabel(trigger: NonNullable<Sync["trigger"]>): string {
  return textOf(ingestionText).trigger[trigger.toLowerCase() as Lowercase<typeof trigger>];
}

export function syncTotals(sync: Sync) {
  return { added: sync.addedCount ?? 0, updated: sync.updatedCount ?? 0, removed: sync.removedCount ?? 0, failed: sync.failedCount ?? 0 };
}

/** "3 added · 5 updated · 1 failed"; "12 documents so far" while running. */
export function syncDeltaText(sync: Sync): string {
  const t = syncTotals(sync);
  const m = textOf(ingestionText);
  if (sync.state === "RUNNING") return m.common.documentsSoFar(t.added + t.updated);
  if (sync.state === "FAILED" && !t.added && !t.updated && !t.removed) return m.delta.nothingSynced;
  return [t.added && m.delta.added(t.added), t.updated && m.delta.updated(t.updated), t.removed && m.delta.removed(t.removed), t.failed && m.delta.failedCount(t.failed)].filter(Boolean).join(" · ") || m.delta.none;
}

export function syncDuration(sync: Sync, now = Date.now()): number {
  const start = sync.startTime ? Date.parse(sync.startTime) : NaN;
  if (Number.isNaN(start)) return 0;
  const end = sync.endTime ? Date.parse(sync.endTime) : now;
  return Math.max(0, end - start);
}

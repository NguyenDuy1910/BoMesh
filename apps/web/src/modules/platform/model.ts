/**
 * Platform console logic that does not touch the network or React: vocabularies,
 * derived statuses, indexing statistics, policy ↔ form mapping, audit wording and CSV.
 * Imports only other pure models (by `.ts` path) so `tests/platform-model.test.mts` can load it directly.
 */

import { platformText } from "@/i18n/messages/platform";
import type { Schema } from "@/lib/api/client";
import { textOf, serverText } from "@/lib/i18n";

import { describeAction } from "../activity/model.ts";

type Workspace = Schema<"Workspace">;
type IngestionTask = Schema<"IngestionTask">;
type IngestionWorkspaceSummary = Schema<"IngestionWorkspaceSummary">;
type IngestionPolicy = Schema<"IngestionPolicy">;

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** Last segment of a resource name (`workspaces/w` → `w`). */
export function lastSegment(name: string | null | undefined): string {
  if (!name) return "";
  const i = name.lastIndexOf("/");
  return i < 0 ? name : name.slice(i + 1);
}

/** Workspace ID inside any `workspaces/{w}/…` resource name; empty when the name has none. */
export function workspaceIdOf(name: string | null | undefined): string {
  const match = /^workspaces\/([^/]+)/.exec(name ?? "");
  return match && match[1] !== "-" ? match[1] : "";
}

/* ── Workspaces ─────────────────────────────────────────────────────────── */

/** Preview `WS_STATUS` keys (`status('ws', …)`), from `Workspace.state`. */
export type WorkspaceStatus = "active" | "new" | "suspended" | "archived";

export function workspaceStatus(state: Workspace["state"]): WorkspaceStatus {
  if (state === "CREATING") return "new";
  if (state === "SUSPENDED") return "suspended";
  if (state === "ARCHIVED") return "archived";
  return "active";
}

/** Workspace statuses in filter order (labels: `platformText.workspaceStatus`). */
export const WORKSPACE_STATUSES: readonly WorkspaceStatus[] = ["active", "new", "suspended", "archived"];

export type TemplateId = NonNullable<Workspace["template"]>;

/** Preview `TEMPLATES` (label + description: `platformText.templates`), keyed by `Workspace.template`. */
export const TEMPLATE_IDS: readonly TemplateId[] = ["ENTERPRISE", "CAMPUS"];

/** Preview `slug()`: a web address suggested from the workspace name. */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // i18n-exempt: folds the Vietnamese d-stroke letter of a workspace name into its web address.
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

export const WORKSPACE_CODE_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface NewWorkspaceForm {
  name: string;
  code: string;
  email: string;
}

export type NewWorkspaceErrors = Partial<Record<keyof NewWorkspaceForm, string>>;

/** Preview `newErrors()`; `taken` is the workspace already using the address, if any. */
export function newWorkspaceErrors(form: NewWorkspaceForm, taken?: { displayName?: string } | null): NewWorkspaceErrors {
  const t = textOf(platformText).newWorkspaceErrors;
  const errors: NewWorkspaceErrors = {};
  const name = form.name.trim();
  const code = form.code.trim();
  const email = form.email.trim();
  if (!name) errors.name = t.nameMissing;
  else if (name.length < 2) errors.name = t.nameShort;
  if (!code) errors.code = t.codeMissing;
  else if (!WORKSPACE_CODE_RE.test(code)) errors.code = t.codeInvalid;
  else if (taken) errors.code = t.codeTaken(taken.displayName ?? code);
  if (!email) errors.email = t.emailMissing;
  else if (!EMAIL_RE.test(email)) errors.email = t.emailInvalid;
  return errors;
}

/* ── Users ──────────────────────────────────────────────────────────────── */

export type PlatformRole = NonNullable<Schema<"User">["platformRole"]>;

/** Platform roles in filter order (labels: `platformText.roles`). */
export const PLATFORM_ROLES: readonly PlatformRole[] = ["ADMIN", "OPERATOR", "NONE"];

export function userName(user: Pick<Schema<"User">, "displayName" | "email" | "username">): string {
  return user.displayName?.trim() || user.username || user.email || textOf(platformText).shared.unknownPerson;
}

/* ── Connectors ─────────────────────────────────────────────────────────── */

/** Preview `status('connector', …)` keys from `Connector.state`. */
export function connectorStatus(state: Schema<"Connector">["state"]): "enabled" | "disabled" | "unavailable" {
  if (state === "ACTIVE") return "enabled";
  if (state === "DISABLED") return "disabled";
  return "unavailable";
}

/** Catalog ID (`connectors/google_drive`) → Kit `AppIcon` key. */
export function connectorApp(name: string | undefined): string {
  const id = lastSegment(name);
  if (id === "google_drive") return "gdrive";
  return id;
}

/* ── Indexing ───────────────────────────────────────────────────────────── */

/** Backend `errorClass` vocabulary (provider-neutral, never raw messages), in triage order; words in `platformText.errorClasses`. */
export const ERROR_CLASSES = {
  unsupported_format: { retry: false },
  content_unavailable: { retry: false },
  provider_refused: { retry: false },
  interrupted: { retry: true },
  internal: { retry: true },
} as const satisfies Record<string, { retry: boolean }>;

export type ErrorClass = keyof typeof ERROR_CLASSES;

export function errorClassOf(value: string | null | undefined): ErrorClass {
  return value && value in ERROR_CLASSES ? (value as ErrorClass) : "internal";
}

/** Preview `JOB` keys; `held` = queued or running while the workspace's ingestion is paused. */
export type JobStatus = "queued" | "running" | "held" | "done" | "failed" | "cancelled";

/** Chip tone of each job status (labels: `platformText.jobStatus`). */
export const JOB_STATUS: Record<JobStatus, { tone: "default" | "accent" | "success" | "danger" }> = {
  queued: { tone: "default" },
  running: { tone: "accent" },
  held: { tone: "default" },
  done: { tone: "success" },
  failed: { tone: "danger" },
  cancelled: { tone: "default" },
};

export function jobStatus(task: Pick<IngestionTask, "state">, paused: boolean): JobStatus {
  switch (task.state) {
    case "QUEUED":
      return paused ? "held" : "queued";
    case "RUNNING":
      return paused ? "held" : "running";
    case "SUCCEEDED":
      return "done";
    case "FAILED":
      return "failed";
    default:
      return "cancelled";
  }
}

/** Processing time of a finished task (start, or creation when it never reported a start, to end). */
export function taskDuration(task: Pick<IngestionTask, "startTime" | "createTime" | "endTime">): number | null {
  const start = Date.parse(task.startTime ?? task.createTime ?? "");
  const end = Date.parse(task.endTime ?? "");
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}

/** A protobuf Duration ("12.5s") in milliseconds; null when absent. */
function durationMs(value: string | undefined): number | null {
  const s = value ? Number.parseFloat(value) : NaN;
  return Number.isFinite(s) ? s * 1000 : null;
}

/** A failure rate at or above this marks a workspace degraded. */
export const DEGRADED_FAILURE_RATE = 0.05;

export type IndexStatus = "healthy" | "degraded" | "paused";

/** One row of the Indexing table (job metadata only). */
export interface WorkspaceIndexing {
  workspaceId: string;
  status: IndexStatus;
  paused: boolean;
  /** Queued + running tasks now. */
  queue: number;
  /** Tasks that succeeded in the last 24 hours. */
  published24: number;
  /** Failed share of the tasks that finished in the last 24 hours. */
  failureRate: number;
  /** Median processing time of the tasks that succeeded in the last 24 hours (server summary). */
  medianMs: number | null;
  /** Failed tasks in the last 24 hours, by class, most frequent first. */
  errors: { errorClass: ErrorClass; count: number }[];
  /** Failed tasks in the last 24 hours that a retry can fix. */
  retryable: number;
  failed: number;
}

export function indexStatus(paused: boolean, failureRate: number, failed: number): IndexStatus {
  if (paused) return "paused";
  return failed > 0 && failureRate >= DEGRADED_FAILURE_RATE ? "degraded" : "healthy";
}

function mergeErrors(classes: IngestionWorkspaceSummary["errorClasses"]): { errorClass: ErrorClass; count: number }[] {
  const counts = new Map<ErrorClass, number>();
  for (const entry of classes ?? []) {
    const key = errorClassOf(entry.errorClass);
    counts.set(key, (counts.get(key) ?? 0) + (entry.taskCount ?? 0));
  }
  const order = Object.keys(ERROR_CLASSES);
  return [...counts]
    .map(([errorClass, count]) => ({ errorClass, count }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count || order.indexOf(a.errorClass) - order.indexOf(b.errorClass));
}

/**
 * Indexing rows for every workspace that can index (archived ones are read-only and left out). `now` = summary over every run (live queue);
 * `day` = summary over runs created in the last 24 hours (throughput, failure rate, error classes).
 */
export function buildIndexing(workspaces: readonly Workspace[], now: readonly IngestionWorkspaceSummary[], day: readonly IngestionWorkspaceSummary[]): WorkspaceIndexing[] {
  const byWs = (rows: readonly IngestionWorkspaceSummary[]) => new Map(rows.map((r) => [lastSegment(r.workspace), r]));
  const live = byWs(now);
  const recent = byWs(day);
  return workspaces.filter((w) => w.state !== "ARCHIVED").map((w) => {
    const id = lastSegment(w.name);
    const q = live.get(id);
    const d = recent.get(id);
    const paused = w.ingestionState === "PAUSED";
    const errors = mergeErrors(d?.errorClasses);
    const failed = errors.reduce((a, e) => a + e.count, 0);
    const failureRate = d?.failureRate ?? 0;
    return {
      workspaceId: id,
      status: indexStatus(paused, failureRate, failed),
      paused,
      queue: (q?.queuedTaskCount ?? 0) + (q?.runningTaskCount ?? 0),
      published24: Math.round((d?.throughputPerHour ?? 0) * 24),
      failureRate,
      medianMs: durationMs(d?.medianProcessingDuration),
      errors,
      failed,
      retryable: errors.filter((e) => ERROR_CLASSES[e.errorClass].retry).reduce((a, e) => a + e.count, 0),
    };
  });
}

const STATUS_ORDER: IndexStatus[] = ["paused", "degraded", "healthy"];

/** Preview order: paused, then degraded, then healthy; longest queue first inside each. */
export function sortIndexing(rows: readonly WorkspaceIndexing[]): WorkspaceIndexing[] {
  return [...rows].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || b.queue - a.queue);
}

/** Nav badge: workspaces that need attention (degraded or paused). */
export function indexingAlerts(rows: readonly WorkspaceIndexing[]): number {
  return rows.filter((r) => r.status !== "healthy").length;
}

/** Preview `fmtPct` for failure rates. */
export function fmtRate(rate: number): string {
  if (!rate) return "0%";
  return `${(rate * 100).toFixed(rate < 0.1 ? 1 : 0)}%`;
}

/* ── Ingestion policy ───────────────────────────────────────────────────── */

/** Preview `TYPES`: file-type groups and the MIME types each one allows (labels: `platformText.fileTypes`). */
export const FILE_TYPE_GROUPS = [
  { id: "pdf", mimes: ["application/pdf"] },
  { id: "word", mimes: ["application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"] },
  { id: "slides", mimes: ["application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation"] },
  { id: "sheets", mimes: ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"] },
  { id: "text", mimes: ["text/plain", "text/markdown"] },
  { id: "html", mimes: ["text/html"] },
  { id: "images", mimes: ["image/png", "image/jpeg"] },
  { id: "zip", mimes: ["application/zip"] },
] as const;

export type FileTypeGroup = (typeof FILE_TYPE_GROUPS)[number]["id"];

export const MAX_FILE_MB = 2048;
const MB = 1_048_576;

/** Retention choices in days (labels: `platformText.periods`). */
export const RETENTION_DAYS = ["7", "30", "90", "180", "365"] as const;

export interface PolicyForm {
  types: FileTypeGroup[];
  maxMb: string;
  ocr: boolean;
  sheets: boolean;
  /** Days, as a string (select value). */
  retention: string;
}

/** Protobuf Duration JSON (`"2592000s"`) → whole days. */
export function durationDays(value: string | undefined): number {
  const seconds = Number.parseFloat((value ?? "").replace(/s$/, ""));
  return Number.isFinite(seconds) ? Math.round(seconds / 86_400) : 30;
}

export function policyForm(policy: IngestionPolicy): PolicyForm {
  const allowed = new Set(policy.allowedMimeTypes ?? []);
  const bytes = Number(policy.maxFileSizeBytes ?? 0);
  return {
    types: FILE_TYPE_GROUPS.filter((g) => g.mimes.some((m) => allowed.has(m))).map((g) => g.id),
    maxMb: String(Math.round(bytes / MB)),
    ocr: policy.ocrScannedPdfs ?? false,
    sheets: policy.parseSpreadsheets ?? false,
    retention: String(durationDays(policy.rejectedRetentionDuration)),
  };
}

function normalized(form: PolicyForm): string {
  const types = FILE_TYPE_GROUPS.map((g) => g.id).filter((id) => form.types.includes(id));
  return JSON.stringify([types, Number(form.maxMb), form.ocr, form.sheets, form.retention]);
}

export function policyDirty(form: PolicyForm, saved: PolicyForm): boolean {
  return normalized(form) !== normalized(saved);
}

export function policyErrors(form: PolicyForm): Partial<Record<"types" | "maxMb", string>> {
  const t = textOf(platformText).policyErrors;
  const errors: Partial<Record<"types" | "maxMb", string>> = {};
  const mb = Number(form.maxMb);
  if (!form.types.length) errors.types = t.types;
  if (!form.maxMb.trim() || !Number.isInteger(mb) || mb < 1 || mb > MAX_FILE_MB) {
    errors.maxMb = t.maxMb(MAX_FILE_MB);
  }
  return errors;
}

/**
 * The PATCH body for a form. MIME types outside every group (set in the deployment) are kept;
 * a group's MIME types are added when it is checked and removed when it is not.
 */
export function policyPatch(form: PolicyForm, current: IngestionPolicy): IngestionPolicy {
  const grouped = new Set<string>(FILE_TYPE_GROUPS.flatMap((g) => [...g.mimes]));
  const kept = (current.allowedMimeTypes ?? []).filter((m) => !grouped.has(m));
  const chosen = FILE_TYPE_GROUPS.filter((g) => form.types.includes(g.id)).flatMap((g) => [...g.mimes]);
  return {
    allowedMimeTypes: [...kept, ...chosen],
    maxFileSizeBytes: String(Number(form.maxMb) * MB),
    ocrScannedPdfs: form.ocr,
    parseSpreadsheets: form.sheets,
    rejectedRetentionDuration: `${Number(form.retention) * 86_400}s`,
    etag: current.etag,
  };
}

export const POLICY_MASK = "allowedMimeTypes,maxFileSizeBytes,ocrScannedPdfs,parseSpreadsheets,rejectedRetentionDuration";

/* ── Audit ──────────────────────────────────────────────────────────────── */

export type AuditCategory = NonNullable<Schema<"AuditEvent">["category"]>;

/** Audit areas in filter order (labels: `platformText.auditCategories`). */
export const AUDIT_CATEGORIES: readonly AuditCategory[] = ["KNOWLEDGE", "FILES", "SOURCES", "PEOPLE", "SETTINGS", "SPACES", "REQUESTS", "SIGN_IN"];

/**
 * Workspace-scoped events the platform Audit log shows: the workspace's lifecycle and indexing state, which the
 * platform decides. Everything else inside a workspace stays in that workspace's Activity (SCREEN_INVENTORY).
 */
export const PLATFORM_WORKSPACE_ACTIONS: readonly string[] = [
  "CreateWorkspace",
  "UpdateWorkspace",
  "SuspendWorkspace",
  "ActivateWorkspace",
  "ArchiveWorkspace",
  "PauseWorkspaceIngestion",
  "ResumeWorkspaceIngestion",
];

/** Audit page cursor over both streams: events at or before `before`, minus the `seen` ones already shown at that instant. */
export interface AuditCursor {
  before: string;
  seen: string[];
}

type AuditStamp = { name?: string; createTime?: string };

/**
 * One merged audit page from a read of each stream at `cursor`: the newest `pageSize` events not already shown, and
 * the cursor after them (null on the last page). `more` = a stream has events beyond what it returned.
 */
export function mergeAuditPage<P extends AuditStamp, W extends AuditStamp>(
  platform: readonly P[],
  workspace: readonly W[],
  cursor: AuditCursor | null,
  pageSize: number,
  more: boolean,
): { platform: P[]; workspace: W[]; next: AuditCursor | null } {
  const seen = new Set(cursor?.seen ?? []);
  const tagged = [...platform.map((e) => ({ e, platform: true })), ...workspace.map((e) => ({ e, platform: false }))]
    .filter(({ e }) => !seen.has(e.name ?? ""))
    .sort((a, b) => (b.e.createTime ?? "").localeCompare(a.e.createTime ?? ""));
  const shown = tagged.slice(0, pageSize);
  const last = shown.at(-1)?.e.createTime;
  const atLast = shown.filter(({ e }) => e.createTime === last).map(({ e }) => e.name ?? "");
  return {
    platform: shown.flatMap((t) => (t.platform ? [t.e as P] : [])),
    workspace: shown.flatMap((t) => (t.platform ? [] : [t.e as W])),
    next: (more || tagged.length > pageSize) && last ? { before: last, seen: [...(cursor?.before === last ? seen : []), ...atLast] } : null,
  };
}

/** API method name (`SuspendWorkspace`) → plain sentence ("Suspended workspace"); platform wording first, else Activity's. */
export function actionLabel(action: string | undefined): string {
  const t = textOf(platformText);
  if (!action) return t.unknownAction;
  return (t.auditActions as Record<string, string>)[action] ?? describeAction(action);
}

/** Window keys (days) of the audit log (labels: `platformText.periods`). */
export const AUDIT_WINDOWS = ["1", "7", "30", "90"] as const;

/** One CSV document (RFC 4180 quoting), CRLF line ends. */
export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  const cell = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n");
}

/* ── Health ─────────────────────────────────────────────────────────────── */

export type ServiceStatus = "operational" | "degraded" | "down" | "not_configured";

/** Preview `status('service', …)` keys from `Component.state`. */
export function serviceStatus(state: Schema<"Component">["state"]): ServiceStatus {
  if (state === "HEALTHY") return "operational";
  if (state === "DEGRADED") return "degraded";
  if (state === "DOWN") return "down";
  return "not_configured";
}

/** A component's name: product words for the known ones (`platformOpsText.health.components`), the server's name otherwise. */
export function componentName(c: Pick<Schema<"Component">, "name" | "displayName">, names: Readonly<Record<string, string>>): string {
  return names[c.name ?? ""] ?? serverText(c.displayName ?? "");
}

/** Components that need attention (nav badge and banner). */
export function unhealthyComponents<T extends Pick<Schema<"Component">, "state">>(components: readonly T[]): T[] {
  return components.filter((c) => c.state === "DEGRADED" || c.state === "DOWN");
}

/** Backend `errorCategory` (`bomesh/health.py`) → plain words. */
export function errorCategoryLabel(category: string | undefined): string {
  const t = textOf(platformText);
  if (!category) return t.unknownCause;
  return (t.errorCategories as Record<string, string>)[category] ?? t.serviceError;
}

/** Preview `fmtDur` for incident durations. */
export function fmtIncidentDuration(ms: number): string {
  const t = textOf(platformText).incidentDuration;
  if (ms < HOUR) return t.minutes(Math.max(1, Math.round(ms / 60_000)));
  return t.hoursMinutes(Math.floor(ms / HOUR), Math.round((ms % HOUR) / 60_000));
}

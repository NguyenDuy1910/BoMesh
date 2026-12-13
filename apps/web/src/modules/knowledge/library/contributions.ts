import {
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Sparkles,
  Undo2,
  Upload,
  type LucideIcon,
} from "lucide-react";

import { libraryText } from "@/i18n/messages/library";
import { fmtDate, relInline } from "@/lib/format";
import { textOf } from "@/lib/i18n";

import type { Contribution, Item } from "../api";
import { lifecycleKey, type LifecycleKey } from "../model";

/** My contributions (`/contributions`), optionally opening one contribution's panel (`?open=`). */
export function contributionHref(id?: string | null): string {
  const bare = id ? id.slice(id.lastIndexOf("/") + 1) : "";
  return `/contributions${bare ? `?open=${bare}` : ""}`;
}

/**
 * How a contribution reads for its contributor (preview `features/contribute.js` `X.ctb`):
 * one lifecycle key, the latest event in one line, the progress stepper and the history timeline.
 * Pure: names and items are passed in.
 */

export type ContributionGroup = "all" | "changes" | "review" | "published" | "rejected";

/** My contributions filter (preview `CTB_GROUPS`): [id, lifecycle keys | null = all]; named by `m.knowledge.contributionGroups[id]`. */
export const CTB_GROUPS: ReadonlyArray<readonly [ContributionGroup, readonly LifecycleKey[] | null]> = [
  ["all", null],
  ["changes", ["changes"]],
  ["review", ["analyzing", "review"]],
  ["published", ["published", "publishing", "queued", "merged", "failed", "update", "stored"]],
  ["rejected", ["rejected"]],
];

export const PUBLISHED_KEYS = CTB_GROUPS[3][1]!;

/**
 * Each group as a ListContributions filter on the contribution's state: the lifecycle keys of a group follow from it
 * (an approved contribution is Published whatever its document's processing state; withdrawn ones aren't listed).
 */
export const CTB_GROUP_FILTER: Readonly<Record<ContributionGroup, string>> = {
  all: "state != WITHDRAWN",
  changes: "state = CHANGES_REQUESTED",
  review: "(state = ANALYZING OR state = IN_REVIEW)",
  published: "state = APPROVED",
  rejected: "state = REJECTED",
};

/** Lifecycle of a contribution; an approved one reads its published document's states. */
export function contributionLife(c: Contribution, published?: Item | null): LifecycleKey {
  return lifecycleKey({ item: c.state === "APPROVED" ? (published ?? null) : null, contribution: c });
}

export type EventKind = "submitted" | "resubmitted" | "changes" | "rejected" | "approved" | "withdrawn";

export interface ContributionEventView {
  kind: EventKind;
  /** Member name; empty for system events. */
  by: string;
  at: string;
  text: string;
}

const EVENT_KIND: Readonly<Record<string, EventKind>> = {
  SUBMITTED: "submitted",
  RESUBMITTED: "resubmitted",
  CHANGES_REQUESTED: "changes",
  REJECTED: "rejected",
  APPROVED: "approved",
  WITHDRAWN: "withdrawn",
};

/** The people-facing events (the system's ANALYZED step is shown as the live tail instead). */
export function eventsOf(c: Contribution): ContributionEventView[] {
  const out: ContributionEventView[] = [];
  for (const e of c.events ?? []) {
    const kind = EVENT_KIND[e.kind ?? ""];
    if (kind) out.push({ kind, by: e.actor ?? "", at: e.createTime ?? "", text: e.message ?? "" });
  }
  if (out.length) return out;
  // BASIC view: rebuild what the resource itself says.
  out.push({ kind: "submitted", by: c.contributor ?? "", at: c.createTime ?? "", text: c.note ?? "" });
  const d = c.decision;
  const decided: Partial<Record<string, EventKind>> = { CHANGES_REQUESTED: "changes", REJECTED: "rejected", APPROVED: "approved" };
  const kind = decided[c.state ?? ""];
  if (kind && d) out.push({ kind, by: d.reviewer ?? "", at: d.decideTime ?? c.updateTime ?? "", text: d.message ?? "" });
  return out;
}

const lastOf = (events: ContributionEventView[], kind?: EventKind) => (kind ? [...events].reverse().find((e) => e.kind === kind) : events.at(-1));

export interface ContributionContext {
  /** The caller's member name. */
  me: string;
  /** Member name → display name. */
  names: ReadonlyMap<string, string>;
  /** Collection display name. */
  base: string;
  /** Who will see it once published (`Contribution.audienceSummary`). */
  audience?: string;
  /** The approved document (published) or the revised one (merged), when readable. */
  published?: Item | null;
}

/** The member's name, or "" for the member themself and unknown names (the "by …" of a step). */
const nameOf = (e: ContributionEventView | undefined, ctx: Pick<ContributionContext, "me" | "names">): string =>
  (e?.by && e.by !== ctx.me && ctx.names.get(e.by)) || "";

/** "You", the member's name, or "Someone" when the name isn't known. */
export function who(by: string, ctx: Pick<ContributionContext, "me" | "names">): string {
  const t = textOf(libraryText);
  if (by && by === ctx.me) return t.who.you;
  return (by && ctx.names.get(by)) || t.who.someone;
}

/** The reviewer's last message of a kind (state block quotes). */
export function lastEvent(c: Contribution, kind: EventKind): ContributionEventView | undefined {
  return lastOf(eventsOf(c), kind);
}

/** When anything last happened to it (History summary). */
export function lastEventAt(c: Contribution): string {
  return lastOf(eventsOf(c))?.at || c.updateTime || c.createTime || "";
}

/** One line for lists: the latest thing that happened, in plain language (preview `eventLine`). */
export function eventLine(c: Contribution, ctx: ContributionContext): string {
  const t = textOf(libraryText);
  const key = contributionLife(c, ctx.published);
  const events = eventsOf(c);
  const e = lastOf(events)!;
  const approved = t.line.approved({ by: nameOf(lastOf(events, "approved"), ctx) });
  switch (key) {
    case "published":
    case "update":
    case "stored": {
      const at = Math.max(Date.parse(ctx.published?.updateTime ?? "") || 0, Date.parse(e.at) || 0);
      return t.line.published({ date: fmtDate(at || undefined) });
    }
    case "merged":
      return t.line.merged({ date: fmtDate(c.decision?.decideTime ?? e.at) });
    case "publishing":
      return `${approved} · ${t.line.beingProcessed}`;
    case "queued":
      return `${approved} · ${t.line.notProcessed}`;
    case "failed":
      return `${approved} · ${t.line.processingFailed}`;
    case "analyzing":
      return `${e.kind === "resubmitted" ? t.ownEvent.resubmitted : t.ownEvent.submitted} · ${relInline(e.at)} · ${t.line.assistantReading}`;
  }
  if (e.kind === "submitted" && (!e.by || e.by === ctx.me)) return `${t.ownEvent.submitted} · ${relInline(e.at)}`;
  if (e.by === ctx.me) return `${t.ownEvent[e.kind]} · ${relInline(e.at)}`;
  return `${t.event[e.kind]({ who: who(e.by, ctx) })} · ${relInline(e.at)}`;
}

export type StepTone = "" | "success" | "warning" | "danger" | "accent";

export interface TimelineStep {
  icon: LucideIcon;
  tone: StepTone;
  title: string;
  desc?: string;
  at?: string;
  quote?: string;
  /** What happens next (hollow dot, muted title). */
  next?: boolean;
  /** In progress (spinner). */
  live?: boolean;
}

const STEP: Readonly<Record<EventKind, readonly [LucideIcon, StepTone]>> = {
  submitted: [Upload, ""],
  resubmitted: [RefreshCw, ""],
  changes: [Pencil, "warning"],
  rejected: [CircleX, "danger"],
  approved: [Check, "success"],
  withdrawn: [Undo2, ""],
};

export type TimelineContext = ContributionContext & {
  mine: boolean;
  revisedName?: string;
  /** The contributor confirmed concepts and collection before submitting (written on the candidate item). */
  confirmed?: boolean;
};

/** What happens next (or happened last) beyond the stored events (preview `tail`). */
function tail(c: Contribution, ctx: TimelineContext): TimelineStep | null {
  const t = textOf(libraryText).tail;
  const key = contributionLife(c, ctx.published);
  const collection = ctx.base || textOf(libraryText).theCollection;
  switch (key) {
    case "analyzing":
      return { icon: Sparkles, tone: "accent", title: t.analyzing, desc: t.analyzingDesc, live: true };
    case "review":
      return { icon: Clock, tone: "", title: t.review, desc: t.reviewDesc({ collection }), next: true };
    case "changes":
      return { icon: Pencil, tone: "", title: ctx.mine ? t.changesMine : t.changes, next: true };
    case "queued":
      return { icon: Clock, tone: "", title: t.queued, desc: t.queuedDesc, next: true };
    case "publishing":
      return { icon: LoaderCircle, tone: "accent", title: t.publishing, desc: t.publishingDesc, live: true };
    case "published":
    case "update":
      return { icon: CircleCheck, tone: "success", title: t.published, desc: t.publishedDesc({ collection }), at: ctx.published?.updateTime };
    case "stored":
      return { icon: CircleCheck, tone: "success", title: t.published, desc: t.storedDesc, at: ctx.published?.updateTime };
    case "merged":
      return {
        icon: CircleCheck,
        tone: "success",
        title: t.merged,
        desc: ctx.revisedName ? t.mergedDesc({ name: ctx.revisedName }) : "",
        at: c.decision?.decideTime,
      };
    case "failed":
      return { icon: CircleAlert, tone: "danger", title: t.failed, desc: t.failedDesc };
    default:
      return null;
  }
}

/**
 * Vertical history: who did what, when, and what reviewers wrote (preview `timeline`).
 * `quoted`: the event whose message is already shown above (the state alert), so it isn't repeated.
 */
export function timelineSteps(c: Contribution, ctx: TimelineContext, quoted?: ContributionEventView): TimelineStep[] {
  const t = textOf(libraryText);
  const steps: TimelineStep[] = eventsOf(c).map((e) => {
    const [icon, tone] = STEP[e.kind] ?? [CircleDashed, ""];
    const same = !!quoted && quoted.kind === e.kind && quoted.at === e.at && quoted.by === e.by;
    return { icon, tone, title: t.event[e.kind]({ who: who(e.by, ctx) }), at: e.at, quote: same ? undefined : e.text || undefined };
  });
  const next = tail(c, ctx);
  if (next) steps.push(next);
  return steps;
}

/* ── Progress: Submitted → Analyzed → In review → Approved → Published (preview `progressSteps`) ── */

export type ProgressState = "done" | "current" | "issue" | "skipped" | "todo";

export interface ProgressStep {
  label: string;
  state: ProgressState;
  /** Working right now (spinner dot). */
  busy?: boolean;
  text: string;
  at?: string;
}

/** The Studio's document stepper told from the contributor's side. */
export function progressSteps(c: Contribution, ctx: TimelineContext): ProgressStep[] {
  const lib = textOf(libraryText);
  const t = lib.progress;
  const k = contributionLife(c, ctx.published);
  const collection = ctx.base || lib.theCollection;
  const events = eventsOf(c);
  const sent = [...events].reverse().find((e) => e.kind === "submitted" || e.kind === "resubmitted");
  const changes = lastOf(events, "changes");
  const rejected = lastOf(events, "rejected");
  const ok = lastOf(events, "approved");
  const audience = ctx.audience ?? "";
  const open = k === "analyzing" || k === "review" || k === "changes";

  const submitted: Omit<ProgressStep, "label"> = {
    state: "done",
    at: sent?.at || c.createTime,
    text: sent?.kind === "resubmitted" ? t.resent({ collection }) : t.sent({ collection }),
  };
  const analyzed: Omit<ProgressStep, "label"> =
    k === "analyzing"
      ? { state: "current", busy: true, text: t.reading }
      : {
          state: "done",
          text: ctx.confirmed ? (ctx.mine ? t.confirmedByYou : t.confirmedBy({ name: who(c.contributor ?? "", ctx) })) : t.suggested,
        };
  const review: Omit<ProgressStep, "label"> =
    k === "analyzing"
      ? { state: "todo", text: t.reviewNext({ collection }) }
      : k === "review"
        ? { state: "current", text: t.reviewWaiting({ collection }) }
        : k === "changes"
          ? { state: "issue", text: t.changesRequested({ by: nameOf(changes, ctx) }), at: changes?.at }
          : k === "rejected"
            ? { state: "issue", text: t.declined({ by: nameOf(rejected, ctx) }), at: rejected?.at }
            : { state: "done", text: t.reviewed({ collection }) };
  const approved: Omit<ProgressStep, "label"> = open
    ? { state: "todo", text: t.approveNext }
    : k === "rejected"
      ? { state: "skipped", text: t.wontPublish }
      : { state: "done", text: lib.line.approved({ by: nameOf(ok, ctx) }), at: ok?.at };
  const searchable = audience ? t.searchableBy({ audience }) : t.searchable;
  const PUB: Partial<Record<LifecycleKey, Omit<ProgressStep, "label">>> = {
    queued: { state: "current", text: t.queued },
    publishing: { state: "current", busy: true, text: t.publishing },
    published: { state: "done", text: searchable, at: ctx.published?.updateTime },
    update: { state: "done", text: searchable, at: ctx.published?.updateTime },
    stored: { state: "done", text: t.stored },
    merged: { state: "done", text: t.merged, at: c.decision?.decideTime },
    failed: { state: "issue", text: t.failed },
    unpublished: { state: "issue", text: t.unpublished },
    rejected: { state: "skipped", text: t.wontPublish },
  };
  const published = PUB[k] ?? { state: "todo", text: audience ? t.audienceWillSee({ audience }) : t.searchableOnce };
  return (
    [
      [t.steps.submitted, submitted],
      [t.steps.analyzed, analyzed],
      [t.steps.review, review],
      [t.steps.approved, approved],
      [t.steps.published, published],
    ] as const
  ).map(([label, s]) => ({ label, ...s }));
}

/** Contribution flags as the contributor reads them (preview `ai.flags`). */
export function flagText(kind: string | undefined, related?: string): string {
  const t = textOf(libraryText).flag;
  switch (kind) {
    case "DUPLICATE":
      return related ? t.duplicateOf({ name: related }) : t.duplicate;
    case "NEW_REVISION":
      return related ? t.revisionOf({ name: related }) : t.revision;
    case "PERSONAL_DATA":
      return t.personalData;
    case "UNSEARCHABLE_FORMAT":
      return t.unsearchable;
    default:
      return "";
  }
}

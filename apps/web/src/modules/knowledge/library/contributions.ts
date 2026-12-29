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
import { textOf } from "@/lib/i18n";

import type { Contribution, Item } from "../api";
import { lifecycleKey, type LifecycleKey } from "../model";

/** Where one contribution opens: the reviewer's answer over My files (`?open=`); without an ID, My files. */
export function contributionHref(id?: string | null): string {
  const bare = id ? id.slice(id.lastIndexOf("/") + 1) : "";
  return `/knowledge/library?tab=files${bare ? `&open=${bare}` : ""}`;
}

/* How a contribution reads (preview `features/contribute.js` `X.ctb`): one lifecycle key and the history timeline. Pure: names
   and items are passed in. */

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
  /** The approved document (published) or the revised one (merged), when readable. */
  published?: Item | null;
}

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

/** Vertical history: who did what, when, and what reviewers wrote (preview `timeline`). */
export function timelineSteps(c: Contribution, ctx: TimelineContext): TimelineStep[] {
  const t = textOf(libraryText);
  const steps: TimelineStep[] = eventsOf(c).map((e) => {
    const [icon, tone] = STEP[e.kind] ?? [CircleDashed, ""];
    return { icon, tone, title: t.event[e.kind]({ who: who(e.by, ctx) }), at: e.at, quote: e.text || undefined };
  });
  const next = tail(c, ctx);
  if (next) steps.push(next);
  return steps;
}

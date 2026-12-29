
import {
  AlertCircleIcon,
  BellIcon,
  CheckCircleIcon,
  ClockIcon,
  FileTextIcon,
  type IconComponent,
  MegaphoneIcon,
  MessageIcon,
  PencilIcon,
  UserPlusIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import type { Tone } from "@/components/ui/StatusChip";
import { inboxText } from "@/i18n/messages/inbox";
import { resourceId } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";

import type { Contribution, Notification, Request } from "./api";

/**
 * How the inbox shows one notification (preview `inbox.js` rows): icon and tone by
 * kind and subject, where opening it goes, and the one inline action it offers.
 * The server writes the text in English; its own sentences are said in the
 * interface language (`textIn`), a person's words (a request's title, a reviewer's note) stay as written.
 */
export type TargetType = "items" | "contributions" | "requests" | "sources" | "connections" | "spaces" | "";

export interface TargetRef {
  type: TargetType;
  /** Bare ID of the subject. */
  id: string;
}

/** `workspaces/w/requests/r` → `{ type: "requests", id: "r" }`. */
export function targetOf(n: Pick<Notification, "target">): TargetRef {
  const parts = (n.target ?? "").split("/");
  const type = (parts.length >= 4 ? parts[parts.length - 2] : "") as TargetType;
  return { type, id: resourceId(n.target) };
}

export type InlineAction =
  | { kind: "decide"; request: Request }
  | { kind: "reconnect"; href: string }
  | { kind: "cta"; label: string; href: string }
  | { kind: "open"; href: string };

export interface InboxView {
  icon: IconComponent;
  tone: Tone | "";
  href: string;
  action: InlineAction;
}

/** A notification's title or body in the interface language. */
export const textIn = (text: string | undefined): string => (text ? (textOf(inboxText).server[text] ?? text) : "");

const OPEN_REQUEST: Readonly<Record<string, true>> = { OPEN: true, NEEDS_INFO: true };

/** Where the notification's subject lives in the app ("" when it has no page of its own: opening only marks it read). */
export function hrefOf(t: TargetRef, n: Pick<Notification, "kind">): string {
  switch (t.type) {
    case "items":
      return `/doc/${t.id}`;
    case "contributions":
      return n.kind === "contribution_submitted" ? `/studio?tab=documents&view=review&sel=${t.id}` : `/knowledge/library?tab=files&open=${t.id}`;
    case "requests":
      return `/requests/${t.id}`;
    case "sources":
      return `/studio?tab=sources&open=${t.id}`;
    case "connections":
      return `/studio?tab=sources&view=accounts&reconnect=${t.id}`;
    case "spaces":
      return `/space/${t.id}`;
    default:
      return "";
  }
}

export interface Subjects {
  /** Request subjects by bare ID (loaded only for request notifications). */
  requests: ReadonlyMap<string, Request>;
  contributions: ReadonlyMap<string, Contribution>;
  /** Caller's member resource name (requester checks). */
  me: string;
  /** Workspace admin: access requests are decided in People › Requests. */
  admin: boolean;
}

/** Display + action for one notification; subjects refine it once loaded (e.g. Approve only while the request is open). */
export function viewOf(n: Notification, subjects: Subjects): InboxView {
  const t = targetOf(n);
  const href = hrefOf(t, n);
  const open: InlineAction = { kind: "open", href };
  switch (n.kind) {
    case "access_request": {
      const r = subjects.requests.get(t.id);
      const pending = r && OPEN_REQUEST[r.state ?? ""];
      // Base access: admins decide in People › Requests, owners on the base's Access tab. Space membership: the request page.
      const base = r?.kind === "COLLECTION_ACCESS" ? r.collection : undefined;
      const decideHref = base ? (subjects.admin ? "/people?tab=requests" : `/studio/collections/${resourceId(base)}?tab=access`) : href;
      return { icon: UserPlusIcon, tone: "warning", href: decideHref, action: pending ? { kind: "decide", request: r } : { kind: "open", href: decideHref } };
    }
    case "contribution_submitted":
      return { icon: ClockIcon, tone: "accent", href, action: { kind: "cta", label: textOf(inboxText).cta.review, href } };
    case "contribution_reviewed": {
      const state = subjects.contributions.get(t.id)?.state;
      if (state === "CHANGES_REQUESTED") return { icon: PencilIcon, tone: "warning", href, action: { kind: "cta", label: textOf(inboxText).cta.revise, href } };
      if (state === "REJECTED") return { icon: XCircleIcon, tone: "", href, action: open };
      if (state === "APPROVED") return { icon: CheckCircleIcon, tone: "success", href, action: open };
      return { icon: FileTextIcon, tone: "accent", href, action: open };
    }
    case "request_updated": {
      const r = subjects.requests.get(t.id);
      const mine = r?.requester === subjects.me;
      if (r?.state === "NEEDS_INFO" && mine) return { icon: MessageIcon, tone: "warning", href, action: { kind: "cta", label: textOf(inboxText).cta.reply, href } };
      if (r?.state === "APPROVED") return { icon: CheckCircleIcon, tone: "success", href, action: open };
      if (r?.state === "ANSWERED") return { icon: MessageIcon, tone: "success", href, action: open };
      if (r?.state === "DENIED") return { icon: XCircleIcon, tone: "danger", href, action: open };
      return { icon: MessageIcon, tone: "accent", href, action: open };
    }
  }
  if (t.type === "connections") return { icon: AlertCircleIcon, tone: "danger", href, action: { kind: "reconnect", href } };
  if (t.type === "sources") return { icon: AlertCircleIcon, tone: "danger", href, action: open };
  if (t.type === "spaces") return { icon: MegaphoneIcon, tone: "accent", href, action: open };
  if (t.type === "items") return { icon: FileTextIcon, tone: "accent", href, action: open };
  return { icon: BellIcon, tone: "", href, action: open };
}

/** Needs you: a decision or a person waiting on the caller (approve, reconnect, reply, review, revise) or something broken. */
export function needsYou(view: InboxView): boolean {
  return view.action.kind === "decide" || view.action.kind === "reconnect" || view.action.kind === "cta" || view.tone === "danger";
}

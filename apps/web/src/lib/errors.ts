/**
 * The error catalog (preview docs: feedback-design-system.md §7.2, product-language-guidelines.md §4.10 and §4.13):
 * what an API failure says to the person, by `google.rpc.ErrorInfo.reason`, else by status family. Never the server's
 * own message (English, technical, with resource names and IDs), a status code or an internal ID.
 *
 * The sentences live in the `lib` catalog (`errors`), in the interface language; this file adds what to offer next.
 * `client.ts` builds `describeError()` on these lookups.
 */
import { libText } from "@/i18n/messages/lib";
import { textOf } from "@/lib/i18n";

/** What to offer next: `retry` the same request, `reload` the page's data, `signIn` again, or nothing (`none`). */
export type ErrorAction = "retry" | "reload" | "signIn" | "none";

export interface DescribedError {
  /** One or two sentences: what happened and what to do. */
  message: string;
  action: ErrorAction;
}

type ErrorText = (typeof libText)["vi"]["errors"];
type Reason = keyof ErrorText["reason"];
type Status = keyof ErrorText["status"];

/** Reasons where something can be offered; every other reason offers nothing. */
const REASON_ACTION: Readonly<Partial<Record<Reason, ErrorAction>>> = {
  ETAG_MISMATCH: "reload",
  UPLOAD_INCOMPLETE: "retry",
  SEARCH_UNAVAILABLE: "retry",
  MODEL_STREAM_ERROR: "retry",
  AGENT_EXECUTION_FAILED: "retry",
  EMPTY_ANSWER: "retry",
  AI_PROVIDER_LIMIT_REACHED: "retry",
};

const STATUS_ACTION: Readonly<Partial<Record<Status, ErrorAction>>> = {
  UNAVAILABLE: "retry",
  DEADLINE_EXCEEDED: "retry",
  ABORTED: "reload",
  RESOURCE_EXHAUSTED: "retry",
  UNAUTHENTICATED: "signIn",
};

const has = <K extends string>(table: Readonly<Record<K, string>>, key: string): key is K => Object.hasOwn(table, key);

/** By `ErrorInfo.reason`. A reason the server sends that is missing here falls back to its status family. */
export function byReason(reason: string): DescribedError | undefined {
  const text = textOf(libText).errors.reason;
  return has(text, reason) ? { message: text[reason], action: REASON_ACTION[reason] ?? "none" } : undefined;
}

/** By canonical status, when the reason is unknown or absent. */
export function byStatus(code: string): DescribedError | undefined {
  const text = textOf(libText).errors.status;
  return has(text, code) ? { message: text[code], action: STATUS_ACTION[code] ?? "none" } : undefined;
}

/** By the server's own sentence, for the failures the catalog lists word for word (they carry no reason). */
export function byMessage(message: string): DescribedError | undefined {
  const text = textOf(libText).errors.message;
  const sentence = message.trim().replace(/\s+/g, " ");
  return has(text, sentence) ? { message: text[sentence], action: "none" } : undefined;
}

export function unknownError(): DescribedError {
  return { message: textOf(libText).errors.unknown, action: "retry" };
}

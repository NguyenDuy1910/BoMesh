/**
 * The thread as rows: stored messages (ListMessages, active turns only) with
 * the live turn laid over them. A live retry/edit hides the question it
 * replaces and everything after it until the server's copy arrives.
 */

import type { Message } from "./api";
import { markersFromCitations, sourcesFromCitations } from "./citations";
import { attemptsBefore, filesOfAnswer, workOfAnswer, type AnswerAttempt, type LiveShape, type LiveTurn, type SentFile } from "./runtime";
import type { AnswerMarker, AnswerSource, FlowEntry } from "./turn";

export type AnswerState = "streaming" | "COMPLETED" | "INTERRUPTED" | "FAILED";

export interface AnswerView {
  /** Row key / DOM id suffix: from the question's ID (the client's `clientMessageId`), which the live and the stored
   *  copy share, so the stored answer replacing the live one is the same row and nothing re-mounts. */
  key: string;
  /** Assistant message name, once known. */
  message?: string;
  /** The question's message name (for retry), when stored. */
  question?: string;
  questionText: string;
  text: string;
  sources: AnswerSource[];
  /** The answer's markers in text order: each opens what was cited at it. */
  markers: AnswerMarker[];
  artifacts: string[];
  /** What the turn wrote and ran, in order (its last text entry is the answer); empty for a turn not streamed here. */
  flow: FlowEntry[];
  state: AnswerState;
  error?: string;
  /** The request was refused before a turn was stored. */
  refused?: boolean;
  /** ErrorInfo reason of an answer that failed while it streamed here. */
  cause?: string;
  rating?: "HELPFUL" | "UNHELPFUL";
  reason?: string;
  startedAt?: number;
  finishedAt?: number;
  /** Earlier attempts (variants), oldest first. */
  earlier: AnswerAttempt[];
  /** Files attached to the question, when known. */
  files: SentFile[];
}

export type ThreadRow =
  | { kind: "user"; key: string; message?: string; text: string; files: SentFile[] }
  | { kind: "answer"; answer: AnswerView }
  /** The answer being written: its row reads the live turn itself, so the thread around it never re-renders per frame.
   *  `question` is the stored question a retry or edit replaces. */
  | { kind: "live"; key: string; question?: Message }
  /** A stored question with no answer (stopped before the reply began, or the tab closed). */
  | { kind: "unanswered"; key: string; question: string; text: string };

/** One question and what answers it: the unit the thread pins and lays out. */
export interface ThreadTurn {
  key: string;
  rows: ThreadRow[];
}

const idOf = (name?: string) => name?.slice(name.lastIndexOf("/") + 1) ?? "";
/** An answer row's key: its question's ID (an answer without a stored question keeps its own). */
const answerKey = (questionId: string) => `a-${questionId}`;
const NO_FILES: SentFile[] = [];
const NO_FLOW: FlowEntry[] = [];

/** What Retry → More detail / Shorter adds to the question it resends (preview `m.mod`). */
export const RETRY_MODIFIER = { detail: "\n\nMore detail, please.", shorter: "\n\nShorter, please." } as const;

/** The question as the person asked it: retry modifiers are neither shown nor stacked. */
export function questionOf(text: string): string {
  let out = text;
  for (;;) {
    const suffix = Object.values(RETRY_MODIFIER).find((s) => out.endsWith(s));
    if (!suffix) return out;
    out = out.slice(0, -suffix.length);
  }
}

/** Stored answers by message object: a refetch or feedback replaces the object, so the view is rebuilt exactly then and
 *  unchanged answers keep their identity while another one streams (their rows skip re-rendering). */
const storedViews = new WeakMap<Message, { question: Message | undefined; view: AnswerView }>();

export function storedAnswer(m: Message, question: Message | undefined): AnswerView {
  const cached = storedViews.get(m);
  if (cached && cached.question === question) return cached.view;
  const view = storedView(m, question);
  storedViews.set(m, { question, view });
  return view;
}

function storedView(m: Message, question: Message | undefined): AnswerView {
  const text = m.text ?? "";
  const work = workOfAnswer(m.name);
  return {
    key: answerKey(idOf(question?.name ?? m.name)),
    message: m.name,
    question: question?.name,
    questionText: questionOf(question?.text ?? ""),
    text,
    sources: sourcesFromCitations(text, m.citations ?? []),
    markers: markersFromCitations(text, m.citations ?? []),
    artifacts: m.artifacts ?? [],
    flow: work?.flow ?? NO_FLOW,
    state: m.state ?? "COMPLETED",
    rating: m.feedback?.rating,
    reason: m.feedback?.reason || m.feedback?.comment,
    startedAt: work?.startedAt,
    finishedAt: work?.finishedAt,
    cause: work?.cause,
    earlier: attemptsBefore(m.name),
    files: filesOfAnswer(m.name),
  };
}

export function liveAnswer(live: LiveTurn, question: Message | undefined): AnswerView {
  const t = live.turn;
  return {
    key: answerKey(live.id),
    message: t.message,
    question: question?.name,
    questionText: questionOf(live.question),
    text: t.text,
    sources: t.sources,
    markers: t.markers,
    artifacts: t.artifacts,
    flow: t.flow,
    state: t.status === "streaming" ? "streaming" : t.status === "completed" ? "COMPLETED" : t.status === "interrupted" ? "INTERRUPTED" : "FAILED",
    error: t.error,
    refused: live.refused,
    cause: t.reason,
    startedAt: t.startedAt,
    finishedAt: t.finishedAt,
    earlier: live.earlier,
    files: live.files,
  };
}

export function buildThread(messages: readonly Message[], live: LiveShape | undefined): ThreadTurn[] {
  let stored = [...messages];
  if (live?.replaceFrom) {
    const cut = stored.findIndex((m) => m.name === live.replaceFrom);
    if (cut >= 0) stored = stored.slice(0, cut);
  }
  // The live turn's own stored copy (a read while it streams, or the copy written as it settled) shows once.
  if (live) stored = stored.filter((m) => m.name !== live.questionName && m.name !== live.message);
  const turns: ThreadTurn[] = [];
  // A turn is a question and what follows it, keyed by the question's ID.
  const add = (row: ThreadRow) => {
    const open = turns.at(-1);
    if (row.kind === "user" || !open) turns.push({ key: row.kind === "answer" ? row.answer.key : row.key, rows: [row] });
    else open.rows.push(row);
  };
  stored.forEach((m, i) => {
    if (m.role === "USER") {
      const next = stored[i + 1];
      const answered = next?.role === "ASSISTANT";
      add({ kind: "user", key: idOf(m.name), message: m.name, text: questionOf(m.text ?? ""), files: answered ? filesOfAnswer(next!.name) : NO_FILES });
      if (!answered) add({ kind: "unanswered", key: `${idOf(m.name)}-open`, question: m.name ?? "", text: m.text ?? "" });
    } else {
      const prev = stored[i - 1];
      add({ kind: "answer", answer: storedAnswer(m, prev?.role === "USER" ? prev : undefined) });
    }
  });
  if (live) {
    add({ kind: "user", key: live.id, message: live.questionName, text: questionOf(live.question), files: live.files });
    add({ kind: "live", key: answerKey(live.id), question: live.replaceFrom ? messages.find((m) => m.name === live.replaceFrom) : undefined });
  }
  return turns;
}

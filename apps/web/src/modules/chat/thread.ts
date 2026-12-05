/**
 * The thread as rows: stored messages (ListMessages, active turns only) with
 * the live turn laid over them. A live retry/edit hides the question it
 * replaces and everything after it until the server's copy arrives.
 */

import type { Message } from "./api";
import { sourcesFromCitations } from "./citations";
import { attemptsBefore, filesOfAnswer, workOfAnswer, type AnswerAttempt, type LiveShape, type LiveTurn, type SentFile } from "./runtime";
import type { AnswerSource, WorkStep } from "./turn";

export type AnswerState = "streaming" | "COMPLETED" | "INTERRUPTED" | "FAILED";

export interface AnswerView {
  /** Row key / DOM id suffix: the message ID (the live answer takes it as soon as the server names it, so the stored
   *  copy replacing it is the same row and nothing re-mounts), else `live`. */
  key: string;
  /** Assistant message name, once known. */
  message?: string;
  /** The question's message name (for retry), when stored. */
  question?: string;
  questionText: string;
  text: string;
  sources: AnswerSource[];
  artifacts: string[];
  steps: WorkStep[];
  state: AnswerState;
  error?: string;
  /** The request was refused before a turn was stored. */
  refused?: boolean;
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
const NO_FILES: SentFile[] = [];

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
    key: idOf(m.name),
    message: m.name,
    question: question?.name,
    questionText: questionOf(question?.text ?? ""),
    text,
    sources: sourcesFromCitations(text, m.citations ?? []),
    artifacts: m.artifacts ?? [],
    steps: work?.steps ?? [],
    state: m.state ?? "COMPLETED",
    rating: m.feedback?.rating,
    reason: m.feedback?.reason || m.feedback?.comment,
    startedAt: work?.startedAt,
    finishedAt: work?.finishedAt,
    earlier: attemptsBefore(m.name),
    files: filesOfAnswer(m.name),
  };
}

export function liveAnswer(live: LiveTurn, question: Message | undefined): AnswerView {
  const t = live.turn;
  return {
    key: t.message ? idOf(t.message) : "live",
    message: t.message,
    question: question?.name,
    questionText: questionOf(live.question),
    text: t.text,
    sources: t.sources,
    artifacts: t.artifacts,
    steps: t.steps,
    state: t.status === "streaming" ? "streaming" : t.status === "completed" ? "COMPLETED" : t.status === "interrupted" ? "INTERRUPTED" : "FAILED",
    error: t.error,
    refused: live.refused,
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
  } else if (live) {
    // The server stores the turn as it starts; a refetch mid-stream must not show it twice.
    if (live.message && stored.at(-1)?.name === live.message) stored = stored.slice(0, -1);
    const last = stored.at(-1);
    if (last?.role === "USER" && (last.text ?? "") === live.question) stored = stored.slice(0, -1);
  }
  const turns: ThreadTurn[] = [];
  // A turn is a question and what follows it; its key is its answer's (the answer row never re-mounts), else the question's.
  const add = (row: ThreadRow) => {
    const key = row.kind === "answer" ? row.answer.key : row.key;
    const open = turns.at(-1);
    if (row.kind === "user" || !open) turns.push({ key, rows: [row] });
    else {
      open.rows.push(row);
      if (row.kind === "answer" || row.kind === "live") open.key = key;
    }
  };
  stored.forEach((m, i) => {
    if (m.role === "USER") {
      const next = stored[i + 1];
      const answered = next?.role === "ASSISTANT";
      add({ kind: "user", key: idOf(m.name), message: m.name, text: questionOf(m.text ?? ""), files: answered ? filesOfAnswer(next!.name) : NO_FILES });
      if (!answered && !(live && i === stored.length - 1)) add({ kind: "unanswered", key: `${idOf(m.name)}-open`, question: m.name ?? "", text: m.text ?? "" });
    } else {
      const prev = stored[i - 1];
      add({ kind: "answer", answer: storedAnswer(m, prev?.role === "USER" ? prev : undefined) });
    }
  });
  if (live) {
    add({ kind: "user", key: "live-q", message: live.replaceFrom, text: questionOf(live.question), files: live.files });
    add({ kind: "live", key: live.message ? idOf(live.message) : "live", question: live.replaceFrom ? messages.find((m) => m.name === live.replaceFrom) : undefined });
  }
  return turns;
}

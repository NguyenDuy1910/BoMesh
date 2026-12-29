/**
 * The live quiz: a projection of what the server already sends while a quiz is written, never a stream of its own.
 * Two sources feed it: `Artifact.quizDraft` (every question as stored, so a reload shows the same) and the run's steps
 * (WatchOperation), which say what the assistant does now and when to read the artifact again. Pure: no React, no I/O.
 */

import type { Schema } from "@/lib/api/client";

import { QUIZ_KEYS, type QuizQuestion, type QuizSource } from "./quiz";

type Draft = Schema<"QuizDraft">;
type DraftQuestion = Schema<"QuizDraftQuestion">;
type Step = Pick<Schema<"OperationStep">, "kind" | "state">;

/** What ReviseArtifact is asked to write the questions a quiz still lacks (the same line a report goes on with). */
export const WRITE_MISSING = "Write: empty";
/** ErrorInfo reasons of the live quiz's methods. */
export const DRAFT_CLOSED = "QUIZ_DRAFT_CLOSED";

export interface CanvasQuestion {
  /** Names the place while the quiz is written; its number is where it stands. */
  key: string;
  state: "waiting" | "writing" | "checking" | "done" | "failed";
  /** What the place holds; absent until it is written. */
  question?: { q: string; options: string[]; answer: number; explain: string; topic?: string; source?: QuizSource };
  /** The owner's own words: the assistant never writes over them. */
  edited: boolean;
  /** Another question was asked for; this one stays until it is written. */
  again: boolean;
  /** The other question asked for could not be written. */
  kept: boolean;
}

export interface CanvasState {
  /** The newest draft shown; an older read is dropped. */
  version: number;
  /** How many questions were asked for, once known. */
  requested?: number;
  difficulty?: "easy" | "balanced" | "hard";
  parts: string[];
  /** The questions as last read. */
  stored: CanvasQuestion[];
  /** What the page shows: those, with the one open in its form (`held`) as the person sees it. */
  questions: CanvasQuestion[];
  held: string | null;
}

export type CanvasEvent = { type: "draft"; draft: Draft | undefined } | { type: "hold"; key: string | null };

export const EMPTY_CANVAS: CanvasState = { version: -1, parts: [], stored: [], questions: [], held: null };

function questionOf(q: DraftQuestion): CanvasQuestion {
  const answer = q.correctChoice ? QUIZ_KEYS.indexOf(q.correctChoice) : -1;
  const href = q.source?.uri ?? "";
  return {
    key: q.key ?? "",
    state: (q.state ?? "WAITING").toLowerCase() as CanvasQuestion["state"],
    ...(q.text && q.options?.length
      ? {
          question: {
            q: q.text,
            options: [...q.options],
            answer,
            explain: q.explanation ?? "",
            ...(q.topic ? { topic: q.topic } : {}),
            ...(href.startsWith("/doc/") ? { source: { label: q.source?.label ?? "", href } } : {}),
          },
        }
      : {}),
    edited: !!q.edited,
    again: !!q.rewriteRequested,
    kept: !!q.rewriteFailed,
  };
}

/**
 * Folds one event. A draft read twice, or arriving after a newer one (a poll answered late, an edit that was quicker),
 * changes nothing. The question open in its form is left as the person sees it, and in its place, even when the run has
 * replaced or dropped it: saving puts their words there. Once it closes, the page shows what was read meanwhile.
 */
export function reduceCanvas(state: CanvasState, event: CanvasEvent): CanvasState {
  if (event.type === "hold") return event.key === state.held ? state : { ...state, held: event.key, questions: event.key ? state.questions : state.stored };
  const { draft } = event;
  const version = draft?.version ?? -1;
  if (!draft || version <= state.version) return state;
  const seen = new Set<string>();
  const stored = (draft.questions ?? []).map(questionOf).filter((q) => q.key && !seen.has(q.key) && !!seen.add(q.key));
  const questions = [...stored];
  const at = state.held ? state.questions.findIndex((q) => q.key === state.held) : -1;
  if (at >= 0) {
    const now = questions.findIndex((q) => q.key === state.held);
    if (now >= 0) questions[now] = state.questions[at];
    else questions.splice(Math.min(at, questions.length), 0, state.questions[at]);
  }
  return {
    ...state,
    version,
    requested: draft.requestedCount,
    difficulty: draft.difficulty?.toLowerCase() as CanvasState["difficulty"],
    parts: draft.parts?.length ? [...draft.parts] : partsOf(stored),
    stored,
    questions,
  };
}

/** The parts the written questions name, when the assistant planned none. */
function partsOf(questions: readonly CanvasQuestion[]): string[] {
  return [...new Set(questions.flatMap((q) => q.question?.topic ?? []))];
}

/** How many places hold a question. */
export const writtenCount = (state: CanvasState): number => state.questions.filter((q) => q.question).length;

/** What the assistant does now, in the terms the page says it: a real count or none, never an estimate. */
export type CanvasNow =
  | { kind: "writing"; n: number; total?: number }
  | { kind: "rewriting"; n: number }
  | { kind: "checking" }
  | { kind: "saving" }
  | { kind: "preparing" }
  /** The quiz is stored; the page is still here for a question open in its form. */
  | { kind: "finished" }
  | { kind: "stopped"; done: number; total?: number };

export function canvasNow(state: CanvasState, steps: readonly Step[], run: "generating" | "stopped" | "finished"): CanvasNow {
  const total = state.requested;
  if (run === "finished") return { kind: "finished" };
  if (run === "stopped") return { kind: "stopped", done: writtenCount(state), total };
  const n = state.questions.findIndex((q) => q.state === "writing") + 1;
  const place = state.questions[n - 1];
  // A place written before (it holds a question to replace, or the check has begun) is written again.
  const checked = steps.some((s) => s.kind === "CHECK");
  if (place) return place.again || checked ? { kind: "rewriting", n } : { kind: "writing", n, total };
  const live = [...steps].reverse().find((s) => s.state === "RUNNING")?.kind;
  if (live === "CHECK") return { kind: "checking" };
  if (live === "SAVE") return { kind: "saving" };
  return { kind: "preparing" };
}

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The finished quiz with the owner's words for a question whose form was still open when it was stored: in the place of
 * the question they were editing (found by its text: the run may have moved it), else added after the others.
 */
export function placeInQuiz(quiz: readonly QuizQuestion[], before: string | undefined, edit: Pick<QuizQuestion, "q" | "options" | "answer" | "explain">): QuizQuestion[] {
  const at = before ? quiz.findIndex((q) => same(q.q, before)) : -1;
  if (at >= 0) return quiz.map((q, i) => (i === at ? { ...q, ...edit } : q));
  return [...quiz, { id: `q${quiz.length + 1}`, topic: quiz.at(-1)?.topic, ...edit }];
}

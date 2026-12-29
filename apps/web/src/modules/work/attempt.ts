import { getSession } from "@/lib/session";

import { QUIZ_KEYS, type QuizFormat, type QuizGrade, type QuizKey } from "./quiz";

/**
 * Taking a quiz: the rules of one attempt, apart from React and storage events.
 *
 * Practice grades each answer as it is chosen, so the first answer to a question is final. A Mock exam is a paper:
 * answers change freely until it is submitted, questions can be flagged, and a time limit submits it at zero.
 * Time is measured from timestamps (`now` on every action), never by counting ticks, so a throttled tab or a
 * reload can't stretch or shrink it; leaving the page pauses the clock (self-study).
 *
 * The device never holds a key it was not graded for: the server grades a question once its answer is final
 * (GradeQuiz, asked for {@link toGrade}) and the attempt keeps what it said (`grades`); a verdict is only that.
 */
export interface Attempt {
  mode: QuizFormat;
  /** 1 for the paper, then one more for each redo of the missed questions. */
  round: number;
  /** IDs of the questions this round asks, in paper order (a redo asks only the missed ones). */
  questions: string[];
  /** Chosen option index per question ID. */
  answers: Record<string, number>;
  /** Flagged question IDs (Mock exam). */
  flags: string[];
  /** Time limit; `null` when untimed (Practice, or a paper published without one). */
  limitMs: number | null;
  /** Time on the clock before it last started. */
  spentMs: number;
  /** When the clock last started (epoch ms); `null` while paused and once submitted. */
  runningSince: number | null;
  submitted: boolean;
  /** What the server said of each graded question of this round, by question ID. */
  grades: Record<string, QuizGrade>;
}

/** What the attempt needs of a question: its ID, and its part for the result per part. */
type Asked = { id: string; topic?: string };

export type AttemptAction =
  | { type: "answer"; id: string; choice: number; now: number }
  | { type: "flag"; id: string; now: number }
  | { type: "pause"; now: number }
  | { type: "resume"; now: number }
  | { type: "submit"; now: number }
  /** The countdown reached zero (the view's timer fires it); ignored while time is left. */
  | { type: "timeUp"; now: number }
  /** GradeQuiz answered for round `round`: kept for the questions of that round whose answer is final. */
  | { type: "graded"; round: number; grades: Record<string, QuizGrade> }
  /** After grading: a Practice round (checked as you go, untimed) over the questions this one missed. */
  | { type: "redoMissed"; quiz: readonly Asked[]; now: number };

/** A new attempt over the question IDs `questions` with its clock running from `now`. Practice is never timed. */
export function startAttempt({ mode, questions, limitMs, now, round = 1 }: { mode: QuizFormat; questions: readonly string[]; limitMs: number | null; now: number; round?: number }): Attempt {
  return {
    mode,
    round,
    questions: [...questions],
    answers: {},
    flags: [],
    limitMs: mode === "exam" && limitMs && limitMs > 0 ? limitMs : null,
    spentMs: 0,
    runningSince: now,
    submitted: false,
    grades: {},
  };
}

/** Time on the clock at `now`. */
export function elapsedMs(a: Attempt, now: number): number {
  return a.spentMs + (a.runningSince === null ? 0 : Math.max(0, now - a.runningSince));
}

/** Time left at `now`; `null` when untimed. */
export function timeLeft(a: Attempt, now: number): number | null {
  return a.limitMs === null ? null : Math.max(0, a.limitMs - elapsedMs(a, now));
}

export const isPaused = (a: Attempt) => !a.submitted && a.runningSince === null;

/** Whether a submitted paper was handed in by the clock reaching zero. */
export const ranOut = (a: Attempt) => a.submitted && a.limitMs !== null && a.spentMs >= a.limitMs;

/** Whether a question's answer can no longer change: after submit, or once answered in Practice. */
export function isLocked(a: Attempt, id: string): boolean {
  return a.submitted || (a.mode === "practice" && id in a.answers);
}

const submit = (a: Attempt, now: number): Attempt => ({ ...a, spentMs: a.limitMs === null ? elapsedMs(a, now) : Math.min(a.limitMs, elapsedMs(a, now)), runningSince: null, submitted: true });

export function reduceAttempt(a: Attempt, action: AttemptAction): Attempt {
  if (action.type === "redoMissed") {
    const ids = a.submitted ? missed(a, action.quiz) : [];
    return ids.length ? startAttempt({ mode: "practice", questions: ids, limitMs: null, now: action.now, round: a.round + 1 }) : a;
  }
  if (action.type === "graded") {
    // A grade arriving for an answer that can still change (a Mock exam before submit) or for another round is dropped.
    const kept = Object.entries(action.grades).filter(([id]) => action.round === a.round && a.questions.includes(id) && isLocked(a, id) && !(id in a.grades));
    return kept.length ? { ...a, grades: { ...a.grades, ...Object.fromEntries(kept) } } : a;
  }
  if (a.submitted) return a;
  // Whatever happens at or after zero, the paper was handed in at zero.
  if (timeLeft(a, action.now) === 0) return submit(a, action.now);
  switch (action.type) {
    case "answer":
      if (isPaused(a) || !a.questions.includes(action.id) || isLocked(a, action.id)) return a;
      if (!Number.isInteger(action.choice) || action.choice < 0 || action.choice >= QUIZ_KEYS.length) return a;
      return { ...a, answers: { ...a.answers, [action.id]: action.choice } };
    case "flag":
      if (a.mode !== "exam" || !a.questions.includes(action.id)) return a;
      return { ...a, flags: a.flags.includes(action.id) ? a.flags.filter((f) => f !== action.id) : [...a.flags, action.id] };
    case "pause":
      return a.runningSince === null ? a : { ...a, spentMs: elapsedMs(a, action.now), runningSince: null };
    case "resume":
      return a.runningSince === null ? { ...a, runningSince: action.now } : a;
    case "submit":
      return submit(a, action.now);
    case "timeUp":
      return a;
  }
}

/* ═══════════════ Selectors ═══════════════ */

/** This round's questions, in paper order. */
export function roundQuestions<Q extends Asked>(a: Attempt, quiz: readonly Q[]): Q[] {
  const asked = new Set(a.questions);
  return quiz.filter((q) => asked.has(q.id));
}

/** Questions whose answer is final but not graded yet, in paper order: what GradeQuiz is asked for (a submitted paper's
 *  unanswered questions too, without a choice). */
export function toGrade(a: Attempt): string[] {
  return a.questions.filter((id) => isLocked(a, id) && !(id in a.grades));
}

/** A submitted round whose every question is graded: its results can be shown. */
export const isGraded = (a: Attempt) => a.submitted && a.questions.every((id) => id in a.grades);

/** GradeQuiz's `answers` for `ids`: each question's number on the paper and the choice made, none when left open. */
export function gradeAnswers(a: Attempt, quiz: readonly { id: string; number: number }[], ids: readonly string[]): { question: number; choice?: "A" | "B" | "C" | "D" }[] {
  const numbers = new Map(quiz.map((q) => [q.id, q.number]));
  return ids.flatMap((id) => {
    const question = numbers.get(id);
    if (!question) return [];
    const choice = a.answers[id];
    return [choice === undefined ? { question } : { question, choice: QUIZ_KEYS[choice] as "A" | "B" | "C" | "D" }];
  });
}

/** Grades what is final with a key at hand (a quiz behind a shared link carries its own) instead of asking GradeQuiz. */
export function gradeWithKey(a: Attempt, key: QuizKey): Attempt {
  const ids = toGrade(a).filter((id) => id in key);
  return ids.length ? reduceAttempt(a, { type: "graded", round: a.round, grades: Object.fromEntries(ids.map((id) => [id, { ...key[id], correct: a.answers[id] === key[id].answer }])) }) : a;
}

/** How a question stands in an attempt: unanswered, answered and waiting for its grade, or what the grade said. */
export function verdict(a: Attempt, q: { id: string }): "right" | "wrong" | "unanswered" | "pending" {
  if (!(q.id in a.answers)) return "unanswered";
  const grade = a.grades[q.id];
  return !grade ? "pending" : grade.correct ? "right" : "wrong";
}

const isRight = (a: Attempt, q: { id: string }) => verdict(a, q) === "right";

/** Questions of this round not answered right (wrong or unanswered), in paper order. */
export function missed(a: Attempt, quiz: readonly Asked[]): string[] {
  return roundQuestions(a, quiz)
    .filter((q) => !isRight(a, q))
    .map((q) => q.id);
}

export function unanswered(a: Attempt): string[] {
  return a.questions.filter((id) => !(id in a.answers));
}

/** Flagged questions in paper order. */
export function flagged(a: Attempt): string[] {
  return a.questions.filter((id) => a.flags.includes(id));
}

export interface Score {
  correct: number;
  total: number;
  /** Out of 10, to one decimal. */
  outOf10: number;
}

const scoreOf = (correct: number, total: number): Score => ({ correct, total, outOf10: total ? Math.round((correct / total) * 100) / 10 : 0 });

export function score(a: Attempt, quiz: readonly Asked[]): Score {
  const qs = roundQuestions(a, quiz);
  return scoreOf(qs.filter((q) => isRight(a, q)).length, qs.length);
}

/** Result per part (`topic`), in the order the parts appear; questions without a topic share one entry. */
export function resultByTopic(a: Attempt, quiz: readonly Asked[]): (Score & { topic?: string })[] {
  const parts = new Map<string | undefined, { correct: number; total: number }>();
  for (const q of roundQuestions(a, quiz)) {
    const part = parts.get(q.topic) ?? { correct: 0, total: 0 };
    part.total += 1;
    if (isRight(a, q)) part.correct += 1;
    parts.set(q.topic, part);
  }
  return [...parts].map(([topic, { correct, total }]) => ({ ...scoreOf(correct, total), ...(topic ? { topic } : {}) }));
}

/** Where the viewer stands on a quiz (a Work card's pill, preview `quizStanding`): the question they are on while taking
 *  it, or the round's score once submitted and graded. */
export type Standing = { taking: true; at: number; total: number } | { taking: false; correct: number; total: number };

/** The standing of an attempt; `null` while a submitted paper still waits for its grades, and for a practice only opened,
 *  with nothing answered (an exam has started: its clock runs). */
export function standingOf(a: Attempt): Standing | null {
  const total = a.questions.length;
  if (!a.submitted) {
    const answered = Object.keys(a.answers).length;
    return answered || a.mode === "exam" ? { taking: true, at: Math.min(answered + 1, total), total } : null;
  }
  return isGraded(a) ? { taking: false, correct: a.questions.filter((id) => verdict(a, { id }) === "right").length, total } : null;
}

/* ═══════════════ Storage (this device) ═══════════════ */

interface StoredAttempt {
  /** The quiz revision the attempt was taken on; another revision starts a new attempt. */
  revision: string;
  /** When it was saved: a clock still running then is stopped there (the page was left). */
  savedAt: number;
  attempt: Attempt;
}

/** Per person: a graded attempt holds answers and explanations, which the next account on a shared device must not see. */
const attemptKey = (artifact: string) => ["bomesh.work.attempt", getSession()?.user.name?.split("/").pop(), artifact.split("/").pop()].filter(Boolean).join(".");

/** The attempt saved for this artifact as stored — a stable snapshot to watch it by (`useSyncExternalStore`); `null`
 *  when there is none or storage is blocked. */
export function storedAttempt(artifact: string): string | null {
  try {
    return localStorage.getItem(attemptKey(artifact));
  } catch {
    return null;
  }
}

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isChoice = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < QUIZ_KEYS.length;

/** Whether stored JSON is a grade this code kept: the correct option, its explanation, a Reader address as source. */
function isGrade(v: unknown): v is QuizGrade {
  if (!v || typeof v !== "object") return false;
  const g = v as Record<string, unknown>;
  const s = g.source as { label?: unknown; href?: unknown } | null | undefined;
  return (
    typeof g.correct === "boolean" &&
    isChoice(g.answer) &&
    typeof g.explain === "string" &&
    (s === undefined || (!!s && typeof s === "object" && typeof s.label === "string" && typeof s.href === "string" && s.href.startsWith("/doc/")))
  );
}

/** Whether stored JSON is an attempt this code wrote; anything else (damaged, foreign) is dropped. One saved before
 *  grades were kept has none: its final answers are graded again. */
function isAttempt(v: unknown): v is Omit<Attempt, "grades"> & { grades?: Attempt["grades"] } {
  if (!v || typeof v !== "object") return false;
  const a = v as Record<string, unknown>;
  return (
    (a.mode === "practice" || a.mode === "exam") &&
    Number.isInteger(a.round) &&
    (a.round as number) >= 1 &&
    isIdList(a.questions) &&
    isIdList(a.flags) &&
    !!a.answers &&
    typeof a.answers === "object" &&
    !Array.isArray(a.answers) &&
    Object.values(a.answers).every(isChoice) &&
    (a.limitMs === null || (isTime(a.limitMs) && a.limitMs > 0)) &&
    isTime(a.spentMs) &&
    (a.runningSince === null || isTime(a.runningSince)) &&
    typeof a.submitted === "boolean" &&
    (a.grades === undefined || (!!a.grades && typeof a.grades === "object" && !Array.isArray(a.grades) && Object.values(a.grades).every(isGrade)))
  );
}

/** The attempt saved for this artifact's `revision`, paused where it was left; `null` to start a new one. */
export function loadAttempt(artifact: string, revision: string): Attempt | null {
  try {
    const raw = localStorage.getItem(attemptKey(artifact));
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<StoredAttempt> | null;
    if (!stored || stored.revision !== revision || !isTime(stored.savedAt) || !isAttempt(stored.attempt)) return null;
    const a: Attempt = { ...stored.attempt, grades: stored.attempt.grades ?? {} };
    return a.runningSince === null ? a : reduceAttempt(a, { type: "pause", now: Math.max(stored.savedAt, a.runningSince) });
  } catch {
    return null;
  }
}

export function saveAttempt(artifact: string, revision: string, attempt: Attempt, now: number) {
  try {
    localStorage.setItem(attemptKey(artifact), JSON.stringify({ revision, savedAt: now, attempt } satisfies StoredAttempt));
  } catch {
    /* storage full or blocked: the attempt lasts as long as the page */
  }
}

/** Forgets the saved attempt (taking the quiz again starts from its cover). */
export function dropAttempt(artifact: string) {
  try {
    localStorage.removeItem(attemptKey(artifact));
  } catch {
    /* storage blocked: nothing was kept */
  }
}

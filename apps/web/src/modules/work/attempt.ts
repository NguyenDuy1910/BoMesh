import { QUIZ_KEYS, type QuizFormat, type QuizQuestion } from "./quiz";

/**
 * Taking a quiz: the rules of one attempt, apart from React and storage events.
 *
 * Practice grades each answer as it is chosen, so the first answer to a question is final. A Mock exam is a paper:
 * answers change freely until it is submitted, questions can be flagged, and a time limit submits it at zero.
 * Time is measured from timestamps (`now` on every action), never by counting ticks, so a throttled tab or a
 * reload can't stretch or shrink it; leaving the page pauses the clock (self-study).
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
}

export type AttemptAction =
  | { type: "answer"; id: string; choice: number; now: number }
  | { type: "flag"; id: string; now: number }
  | { type: "pause"; now: number }
  | { type: "resume"; now: number }
  | { type: "submit"; now: number }
  /** The countdown reached zero (the view's timer fires it); ignored while time is left. */
  | { type: "timeUp"; now: number }
  /** After grading: a Practice round (checked as you go, untimed) over the questions this one missed. */
  | { type: "redoMissed"; quiz: readonly QuizQuestion[]; now: number };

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
export function roundQuestions(a: Attempt, quiz: readonly QuizQuestion[]): QuizQuestion[] {
  const asked = new Set(a.questions);
  return quiz.filter((q) => asked.has(q.id));
}

/** How a question stands in an attempt: the one place an answer is compared with the key. */
export function verdict(a: Attempt, q: QuizQuestion): "right" | "wrong" | "unanswered" {
  if (!(q.id in a.answers)) return "unanswered";
  return q.answer >= 0 && a.answers[q.id] === q.answer ? "right" : "wrong";
}

const isRight = (a: Attempt, q: QuizQuestion) => verdict(a, q) === "right";

/** Questions of this round not answered right (wrong or unanswered), in paper order. */
export function missed(a: Attempt, quiz: readonly QuizQuestion[]): string[] {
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

export function score(a: Attempt, quiz: readonly QuizQuestion[]): Score {
  const qs = roundQuestions(a, quiz);
  return scoreOf(qs.filter((q) => isRight(a, q)).length, qs.length);
}

/** Result per part (`topic`), in the order the parts appear; questions without a topic share one entry. */
export function resultByTopic(a: Attempt, quiz: readonly QuizQuestion[]): (Score & { topic?: string })[] {
  const parts = new Map<string | undefined, { correct: number; total: number }>();
  for (const q of roundQuestions(a, quiz)) {
    const part = parts.get(q.topic) ?? { correct: 0, total: 0 };
    part.total += 1;
    if (isRight(a, q)) part.correct += 1;
    parts.set(q.topic, part);
  }
  return [...parts].map(([topic, { correct, total }]) => ({ ...scoreOf(correct, total), ...(topic ? { topic } : {}) }));
}

/** A topic the person missed questions on, with how many and the documents (bare item IDs) those questions cite. */
export interface MissedTopic {
  topic: string;
  missed: number;
  docs: string[];
}

/**
 * Where a person is weakest, over graded attempts with the quiz each was taken on: the topics of the questions they
 * missed, most missed first (ties keep the order met). Questions without a topic name none; a question written from
 * general knowledge cites no document.
 */
export function weakTopics(results: readonly { attempt: Attempt; quiz: readonly QuizQuestion[] }[]): MissedTopic[] {
  const topics = new Map<string, { missed: number; docs: Set<string> }>();
  for (const { attempt, quiz } of results) {
    if (!attempt.submitted) continue;
    for (const q of roundQuestions(attempt, quiz)) {
      const topic = q.topic?.trim();
      if (!topic || isRight(attempt, q)) continue;
      const entry = topics.get(topic) ?? { missed: 0, docs: new Set<string>() };
      entry.missed += 1;
      const doc = /^\/doc\/([^/?#]+)/.exec(q.source?.href ?? "")?.[1];
      if (doc) entry.docs.add(doc);
      topics.set(topic, entry);
    }
  }
  return [...topics].map(([topic, { missed, docs }]) => ({ topic, missed, docs: [...docs] })).sort((a, b) => b.missed - a.missed);
}

/* ═══════════════ Storage (this device) ═══════════════ */

interface StoredAttempt {
  /** The quiz revision the attempt was taken on; another revision starts a new attempt. */
  revision: string;
  /** When it was saved: a clock still running then is stopped there (the page was left). */
  savedAt: number;
  attempt: Attempt;
}

const attemptKey = (artifact: string) => `bomesh.work.attempt.${artifact.split("/").pop() ?? ""}`;

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Whether stored JSON is an attempt this code wrote; anything else (damaged, older, foreign) is dropped. */
function isAttempt(v: unknown): v is Attempt {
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
    Object.values(a.answers).every((c) => typeof c === "number" && Number.isInteger(c) && c >= 0 && c < QUIZ_KEYS.length) &&
    (a.limitMs === null || (isTime(a.limitMs) && a.limitMs > 0)) &&
    isTime(a.spentMs) &&
    (a.runningSince === null || isTime(a.runningSince)) &&
    typeof a.submitted === "boolean"
  );
}

/** The attempt saved for this artifact's `revision`, paused where it was left; `null` to start a new one. */
export function loadAttempt(artifact: string, revision: string): Attempt | null {
  try {
    const raw = localStorage.getItem(attemptKey(artifact));
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<StoredAttempt> | null;
    if (!stored || stored.revision !== revision || !isTime(stored.savedAt) || !isAttempt(stored.attempt)) return null;
    const a = stored.attempt;
    return a.runningSince === null ? a : reduceAttempt(a, { type: "pause", now: Math.max(stored.savedAt, a.runningSince) });
  } catch {
    return null;
  }
}

/** A graded attempt kept on this device: the quiz (bare artifact ID) and the revision it was taken on. */
export interface KeptAttempt {
  artifact: string;
  revision: string;
  savedAt: number;
  attempt: Attempt;
}

/** Every graded attempt this device kept, newest first (what `weakTopics` reads once each quiz's text is loaded). */
export function gradedAttempts(): KeptAttempt[] {
  const prefix = attemptKey("");
  const out: KeptAttempt[] = [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch {
    /* storage blocked: nothing was kept */
  }
  for (const key of keys) {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<StoredAttempt> | null;
      if (!stored || typeof stored.revision !== "string" || !isTime(stored.savedAt) || !isAttempt(stored.attempt) || !stored.attempt.submitted) continue;
      out.push({ artifact: key.slice(prefix.length), revision: stored.revision, savedAt: stored.savedAt, attempt: stored.attempt });
    } catch {
      /* a damaged entry is not an attempt */
    }
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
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

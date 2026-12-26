"use client";

import { List } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EmptyState } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { useMessages } from "@/lib/i18n";

import { dropAttempt, loadAttempt, reduceAttempt, saveAttempt, startAttempt, timeLeft, verdict, type Attempt, type AttemptAction } from "../attempt";
import { loadRecipe, recipeDifficulty } from "../model";
import { QUIZ_KEYS, quizParts, type QuizFormat, type QuizQuestion } from "../quiz";
import { GradedPaper } from "./GradedPaper";
import { LAST_MS, scrollToTop } from "./paper";
import { QuizCover } from "./QuizCover";
import { QuizPaper } from "./QuizPaper";
import type { WorkViewProps } from "./WorkItemPage";

const MIN = 60_000;
/** A Mock exam's time limit when nothing chose one (preview `minutesOf`). */
const DEFAULT_MINUTES = 15;

/** How this person takes the quiz; `minutes` 0 is untimed. */
export interface TakeSetup {
  format: QuizFormat;
  minutes: number;
}

/**
 * Taking a quiz (preview `takeFlow`): the cover, then the paper with its answer sheet, then the graded paper. The rules
 * of the attempt live in `attempt.ts`; this keeps it on the device (by artifact and revision), pauses the clock while
 * the page is hidden or left, submits at zero and says the two moments the clock is announced.
 *
 * The owner takes it as set up in New chat (the stored recipe), else as chosen on the cover (Practice by default).
 * Everyone else — a quiz shared to a space — takes it as a Mock exam without a time limit.
 *
 * The saved attempt is the truth across tabs: another tab's save is taken over here (paused), coming back to this tab
 * reads it again before the clock resumes, and the clock runs only in the tab being used.
 */
export function QuizTake(props: WorkViewProps & { questions: QuizQuestion[]; /** The owner opens the questions with their answers, to change them. */ onEdit?: () => void }) {
  const { artifact: a, canEdit: own, questions, onEdit } = props;
  const t = useMessages(workText).quiz;
  /** Every gradable question in paper order: part by part, numbered straight through. */
  const paper = useMemo(() => quizParts(questions.filter((q) => q.answer >= 0)).flatMap((p) => p.questions), [questions]);
  const recipe = useMemo(() => (own && a.name ? loadRecipe(a.name) : null), [own, a.name]);
  const [chosen, setChosen] = useState<TakeSetup>({ format: "practice", minutes: DEFAULT_MINUTES });
  const fixed = own && recipe?.format ? recipe.format : null;
  const format: QuizFormat = !own ? "exam" : (fixed ?? chosen.format);
  const setup: TakeSetup = { format, minutes: !own || format !== "exam" ? 0 : fixed ? (recipe?.minutes ?? DEFAULT_MINUTES) : chosen.minutes };

  const store = a.name ?? "";
  const revision = a.revision ?? "";
  /** The attempt saved for this revision, if it asks questions this paper has. */
  const saved = useCallback(() => {
    const found = store ? loadAttempt(store, revision) : null;
    const ids = new Set(paper.map((q) => q.id));
    return found && found.questions.every((id) => ids.has(id)) ? found : null;
  }, [store, revision, paper]);
  const [attempt, setAttempt] = useState<Attempt | null>(saved);
  const current = useRef(attempt);
  const show = useCallback((next: Attempt | null) => {
    current.current = next;
    setAttempt(next);
  }, []);
  const commit = useCallback(
    (next: Attempt) => {
      show(next);
      if (store) saveAttempt(store, revision, next, Date.now());
    },
    [show, store, revision],
  );
  const act = useCallback(
    (action: AttemptAction) => {
      const cur = current.current;
      if (!cur) return null;
      const next = reduceAttempt(cur, action);
      if (next !== cur) commit(next);
      return next;
    },
    [commit],
  );

  /* The one live region: a Practice answer's verdict, five minutes left, time up. A new node per message, so the same
     words twice are said twice. */
  const [said, setSaid] = useState({ text: "", n: 0 });
  const say = useCallback((text: string) => setSaid((s) => ({ text, n: s.n + 1 })), []);

  /* Another tab saved this quiz: take its attempt over (it comes back paused), never write over it. */
  useEffect(() => {
    if (!store) return;
    const id = store.split("/").pop() ?? "";
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea === localStorage && (e.key === null || e.key.endsWith(`.${id}`))) show(saved());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store, saved, show]);

  /* Leaving pauses the clock (self-study): the page hidden, or this view left; coming back reads the saved attempt
     again (another tab may have moved on) and resumes it. A reload finds it paused where it was saved. */
  const taking = !!attempt && !attempt.submitted;
  useEffect(() => {
    if (!taking) return;
    const sync = () => {
      if (document.hidden) return void act({ type: "pause", now: Date.now() });
      const latest = saved();
      if (latest) show(latest);
      act({ type: "resume", now: Date.now() });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      act({ type: "pause", now: Date.now() });
    };
  }, [taking, act, saved, show]);

  /* The clock, from timestamps: one timer for five minutes left, one for zero (re-armed whenever the attempt changes). */
  const running = !!attempt && !attempt.submitted && attempt.runningSince !== null;
  useEffect(() => {
    const cur = current.current;
    if (!running || !cur || cur.limitMs === null) return;
    const left = timeLeft(cur, Date.now()) ?? 0;
    const timers: number[] = [];
    if (left > LAST_MS) timers.push(window.setTimeout(() => say(t.fiveLeft), left - LAST_MS));
    // A little past zero, so the reducer sees no time left.
    timers.push(
      window.setTimeout(() => {
        if (act({ type: "timeUp", now: Date.now() })?.submitted) {
          say(t.timeUp);
          scrollToTop({ focus: "#qr-h" });
        }
      }, left + 50),
    );
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [running, attempt, act, say, t]);

  if (!paper.length) return <EmptyState icon={List} title={t.noQuestions} boxed />;

  /** This tab is being used: its clock runs (it was paused when another tab's save was taken over). */
  const wake = () => {
    if (!document.hidden) act({ type: "resume", now: Date.now() });
  };
  const begin = () => {
    commit(startAttempt({ mode: setup.format, questions: paper.map((q) => q.id), limitMs: setup.minutes ? setup.minutes * MIN : null, now: Date.now() }));
    scrollToTop({ focus: ".pq input" });
  };
  const answer = (id: string, choice: number) => {
    wake();
    const before = current.current;
    const next = act({ type: "answer", id, choice, now: Date.now() });
    const q = paper.find((x) => x.id === id);
    if (q && next && before && next.mode === "practice" && verdict(before, q) === "unanswered" && verdict(next, q) !== "unanswered")
      say(verdict(next, q) === "right" ? t.right : t.notQuite(QUIZ_KEYS[q.answer]));
  };
  const submit = () => {
    act({ type: "submit", now: Date.now() });
    scrollToTop({ focus: "#qr-h" });
  };
  const redo = () => {
    act({ type: "redoMissed", quiz: paper, now: Date.now() });
    scrollToTop({ focus: ".pq input" });
  };
  /* Taking it again starts from the cover, with this person's format and time as there (also after a reload). */
  const again = () => {
    if (store) dropAttempt(store);
    show(null);
    scrollToTop({ focus: "#quiz-start" });
  };

  let body;
  if (!attempt)
    body = (
      <QuizCover
        artifact={a}
        quiz={paper}
        written={questions.length}
        setup={setup}
        own={own}
        choose={own && !fixed}
        onChoose={(next) => setChosen((c) => ({ ...c, ...next }))}
        difficulty={recipeDifficulty(recipe)}
        requested={recipe?.count}
        onStart={begin}
        onEdit={onEdit}
      />
    );
  else if (attempt.submitted) body = <GradedPaper {...props} attempt={attempt} quiz={paper} onRedo={redo} onRestart={again} />;
  else
    body = (
      <QuizPaper
        attempt={attempt}
        quiz={paper}
        onAnswer={answer}
        onFlag={(id) => {
          wake();
          act({ type: "flag", id, now: Date.now() });
        }}
        onSubmit={submit}
      />
    );

  return (
    <>
      {body}
      <p className="sr-only" role="status" aria-live="polite">
        {said.text ? <span key={said.n}>{said.text}</span> : null}
      </p>
    </>
  );
}

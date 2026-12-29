"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui";
import { ListIcon } from "@/components/ui/icons";
import { SelectionToolbar } from "@/components/ui/SelectionToolbar";
import { workText } from "@/i18n/messages/work";
import { ApiError, resourceId } from "@/lib/api/client";
import { clipPassage } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { gradeQuiz } from "@/modules/artifacts/api";
import { artifactKeys } from "@/modules/artifacts/queries";

import { dropAttempt, gradeAnswers, isGraded, loadAttempt, reduceAttempt, saveAttempt, startAttempt, timeLeft, toGrade, type Attempt, type AttemptAction } from "../attempt";
import { loadRecipe, recipeDifficulty } from "../model";
import { QUIZ_KEYS, quizGrades, type PaperQuestion, type QuizFormat } from "../quiz";
import { GradedActions } from "./GradedActions";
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
 * Taking a quiz (preview `takeFlow`): the cover, then the paper, one question at a time, then the graded paper. The rules
 * of the attempt live in `attempt.ts`; this keeps it on the device (by artifact and the paper's revision), pauses the
 * clock while the page is hidden or left, submits at zero and says the two moments the clock is announced.
 *
 * The paper holds no key: an answer that is final (Practice at once, a Mock exam on submit) is graded by the server
 * (GradeQuiz, pinned to the paper's revision); a quiz changed since is read again, which starts a new attempt.
 *
 * The owner takes it as set up in New chat (the stored recipe), else as chosen on the cover (Practice by default).
 * Everyone else — a quiz shared to a space — takes it as a Mock exam without a time limit.
 *
 * The saved attempt is the truth across tabs: another tab's save is taken over here (paused), coming back to this tab
 * reads it again before the clock resumes, and the clock runs only in the tab being used.
 *
 * An answered question (*Ask about this question*), or words selected in one (Ask AI), can be asked about: the answer comes in the panel beside the paper, so taking the
 * quiz goes on. A question not answered yet asks not to be told its answer; a Mock exam offers this only once submitted.
 */
export function QuizTake(
  props: WorkViewProps & {
    /** The questions without their key (ReadQuizPaper), in paper order. */
    paper: PaperQuestion[];
    /** The revision the paper is: the attempt is kept and graded by it. */
    revision: string;
    /** The owner opens the questions with their answers, to change them. */
    onEdit?: () => void;
  },
) {
  const { artifact: a, canEdit: own, paper, revision, onEdit, setPanel } = props;
  const t = useMessages(workText).quiz;
  const { id: ws } = useWorkspace();
  const queryClient = useQueryClient();
  const recipe = useMemo(() => (own && a.name ? loadRecipe(a.name) : null), [own, a.name]);
  const [chosen, setChosen] = useState<TakeSetup>({ format: "practice", minutes: DEFAULT_MINUTES });
  const fixed = own && recipe?.format ? recipe.format : null;
  const format: QuizFormat = !own ? "exam" : (fixed ?? chosen.format);
  const setup: TakeSetup = { format, minutes: !own || format !== "exam" ? 0 : fixed ? (recipe?.minutes ?? DEFAULT_MINUTES) : chosen.minutes };

  const store = a.name ?? "";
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

  /* Grading: every answer that became final is sent once; what comes back joins the attempt (a Practice verdict is
     said). A quiz changed since its paper was read is read again (a new revision starts a new attempt); any other
     failure, or an answer the server left ungraded, waits for Try again. */
  const [gradeFailure, setGradeFailure] = useState<{ error?: unknown } | null>(null);
  const asking = useRef(new Set<string>());
  useEffect(() => {
    if (!attempt || gradeFailure || !store) return;
    const ids = toGrade(attempt).filter((id) => !asking.current.has(id));
    if (!ids.length) return;
    ids.forEach((id) => asking.current.add(id));
    const round = attempt.round;
    gradeQuiz(ws, store, { revision, answers: gradeAnswers(attempt, paper, ids) })
      .then((res) => {
        const grades = quizGrades(res.grades ?? []);
        const before = current.current;
        const next = act({ type: "graded", round, grades });
        if (ids.some((id) => !(id in grades))) setGradeFailure({});
        if (!before || !next || next.mode !== "practice" || next.submitted) return;
        for (const id of ids) {
          const g = next.grades[id];
          if (g && !before.grades[id]) say(g.correct ? t.right : t.notQuite(QUIZ_KEYS[g.answer]));
        }
      })
      .catch((error: unknown) => {
        setGradeFailure({ error });
        if (error instanceof ApiError && error.code === "FAILED_PRECONDITION") void queryClient.invalidateQueries({ queryKey: artifactKeys.one(ws, resourceId(store)) });
      })
      .finally(() => ids.forEach((id) => asking.current.delete(id)));
  }, [attempt, gradeFailure, store, ws, revision, paper, act, say, t, queryClient]);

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

  if (!paper.length) return <EmptyState icon={ListIcon} title={t.noQuestions} boxed />;

  /** This tab is being used: its clock runs (it was paused when another tab's save was taken over). */
  const wake = () => {
    if (!document.hidden) act({ type: "resume", now: Date.now() });
  };
  const begin = () => {
    if (setup.format === "exam") setPanel(null);
    commit(startAttempt({ mode: setup.format, questions: paper.map((q) => q.id), limitMs: setup.minutes ? setup.minutes * MIN : null, now: Date.now() }));
    scrollToTop({ focus: ".pq__q" });
  };
  const answer = (id: string, choice: number) => {
    wake();
    act({ type: "answer", id, choice, now: Date.now() });
  };
  const submit = () => {
    act({ type: "submit", now: Date.now() });
    scrollToTop({ focus: "#qr-h" });
  };
  const redo = () => {
    act({ type: "redoMissed", quiz: paper, now: Date.now() });
    scrollToTop({ focus: ".pq__q" });
  };
  /* Taking it again starts from the cover, with this person's format and time as there (also after a reload). */
  const again = () => {
    if (store) dropAttempt(store);
    setGradeFailure(null);
    show(null);
    scrollToTop({ focus: "#quiz-start" });
  };
  /* The quiz's documents go with the conversation; saying so makes the assistant read them before searching elsewhere. */
  const ask = (q: PaperQuestion, passage?: string) => {
    const question = q.q.replace(/\s+/g, " ").trim();
    const known = !!attempt && (attempt.submitted || attempt.answers[q.id] !== undefined);
    const text = !passage || passage === question ? t.askQuestion({ question }) : t.askPassage({ passage: clipPassage(passage), question });
    setPanel({ kind: "ask", text: [text, a.sourceItems?.length && t.askFromDocuments, !known && t.askNoAnswer].filter(Boolean).join(" "), n: Date.now() });
  };
  const askAbout = (passage: string, node: Element) => {
    const id = node.closest(".pq")?.id.slice("pq-".length);
    const q = paper.find((x) => x.id === id);
    if (q) ask(q, passage);
  };
  /* The conversation is its owner's, as the quiz is. */
  const onChat = own && a.conversation ? () => setPanel({ kind: "chat", n: Date.now() }) : undefined;
  const failed = gradeFailure ? <ErrorState error={gradeFailure.error} onRetry={() => setGradeFailure(null)} /> : null;

  let body;
  if (!attempt)
    body = (
      <QuizCover
        artifact={a}
        quiz={paper}
        setup={setup}
        own={own}
        choose={own && !fixed}
        onChoose={(next) => setChosen((c) => ({ ...c, ...next }))}
        difficulty={recipeDifficulty(recipe)}
        requested={recipe?.count}
        onStart={begin}
        onEdit={onEdit}
        onChat={onChat}
      />
    );
  else if (attempt.submitted)
    body = isGraded(attempt) ? (
      <GradedPaper
        attempt={attempt}
        quiz={paper}
        onAsk={ask}
        actions={<GradedActions {...props} attempt={attempt} quiz={paper} onRedo={redo} onRestart={again} onChat={onChat} />}
      />
    ) : (
      (failed ?? <SkeletonRows rows={6} />)
    );
  else
    body = (
      <>
        {failed}
        <QuizPaper
          attempt={attempt}
          quiz={paper}
          onAnswer={answer}
          onFlag={(id) => {
            wake();
            act({ type: "flag", id, now: Date.now() });
          }}
          onSubmit={submit}
          onAsk={ask}
        />
      </>
    );

  return (
    <>
      {body}
      {attempt && (attempt.submitted || attempt.mode === "practice") ? <SelectionToolbar within=".paper .pq" onAsk={askAbout} /> : null}
      <p className="sr-only" role="status" aria-live="polite">
        {said.text ? <span key={said.n}>{said.text}</span> : null}
      </p>
    </>
  );
}

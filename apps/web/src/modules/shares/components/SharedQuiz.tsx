"use client";

import { Lock } from "lucide-react";
import { useMemo, useState } from "react";

import { sharesText } from "@/i18n/messages/shares";
import { workText } from "@/i18n/messages/work";
import { announce } from "@/lib/announce";
import type { Schema } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { gradeWithKey, missed, reduceAttempt, startAttempt, type AttemptAction } from "@/modules/work/attempt";
import { GradedPaper, RedoMissed, TakeAgain } from "@/modules/work/components/GradedPaper";
import { scrollToTop } from "@/modules/work/components/paper";
import { QuizPaper } from "@/modules/work/components/QuizPaper";
import { QUIZ_KEYS, sharedPaper, type PaperQuestion } from "@/modules/work/quiz";

const practice = (paper: readonly PaperQuestion[]) => startAttempt({ mode: "practice", questions: paper.map((q) => q.id), limitMs: null, now: Date.now() });

/**
 * A quiz behind a public or invited link (preview `X.quiz.shared`): Practice, right there. The paper, its question list and
 * the graded paper are the app's; answers are graded here with the key the link carries, and nothing is sent or kept —
 * leaving the page forgets the attempt.
 */
export function SharedQuiz({ quiz }: { quiz: Schema<"SharedQuiz"> }) {
  const t = useMessages(sharesText).page;
  const q = useMessages(workText).quiz;
  const { paper, key } = useMemo(() => sharedPaper(quiz.questions ?? []), [quiz.questions]);
  const [attempt, setAttempt] = useState(() => practice(paper));
  const withheld = quiz.withheldCount ?? 0;

  /** Every answer that becomes final is graded at once. */
  const act = (action: AttemptAction) => {
    const next = gradeWithKey(reduceAttempt(attempt, action), key);
    setAttempt(next);
    return next;
  };
  const answer = (id: string, choice: number) => {
    const grade = act({ type: "answer", id, choice, now: Date.now() }).grades[id];
    if (grade && !attempt.grades[id]) announce(grade.correct ? q.right : q.notQuite(QUIZ_KEYS[grade.answer]!));
  };
  const submit = () => {
    act({ type: "submit", now: Date.now() });
    scrollToTop({ focus: "#qr-h" });
  };
  const redo = () => {
    act({ type: "redoMissed", quiz: paper, now: Date.now() });
    scrollToTop({ focus: ".pq__q" });
  };
  const again = () => {
    setAttempt(practice(paper));
    scrollToTop({ focus: ".pq__q" });
  };

  const left = attempt.submitted ? missed(attempt, paper).length : 0;
  return (
    <>
      {withheld ? (
        <p className="sh-note">
          <Lock className="i i-sm" aria-hidden />
          <span>{t.questionsWithheld(withheld)}</span>
        </p>
      ) : null}
      {!paper.length ? null : attempt.submitted ? (
        <GradedPaper
          attempt={attempt}
          quiz={paper}
          actions={
            <>
              {left ? <RedoMissed n={left} onPress={redo} /> : null}
              <TakeAgain attempt={attempt} onPress={again} />
            </>
          }
        />
      ) : (
        // Practice has no flags (they are a mock exam's).
        <QuizPaper attempt={attempt} quiz={paper} onAnswer={answer} onSubmit={submit} />
      )}
    </>
  );
}

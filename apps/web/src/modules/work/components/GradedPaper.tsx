"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { ChevronDown, CircleCheck, CircleDashed, CircleX, Clock, RefreshCw, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Segmented } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { fmtNum, pct } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import { missed, ranOut, resultByTopic, roundQuestions, score, verdict, type Attempt } from "../attempt";
import { QUIZ_KEYS, quizParts, type PaperQuestion } from "../quiz";
import { MathText } from "./MathText";
import { goToQuestion, keepSelection, OptionMark, PaperParts, QuestionNav, QuestionSource } from "./paper";

/**
 * The graded paper (preview `gradedView`): the score out of 10, one line on how it went, the result per part, what to do
 * next (`actions`: `GradedActions` in a workspace, redo and take again behind a shared link), then the same paper with
 * every question marked from its grade. Wrong answers are open with their explanation and source; right ones open on
 * demand.
 */
export function GradedPaper({ attempt, quiz, actions }: { attempt: Attempt; quiz: readonly PaperQuestion[]; actions: ReactNode }) {
  const t = useMessages(workText).quiz;
  const [filter, setFilter] = useState<"all" | "missed">("all");
  const qs = roundQuestions(attempt, quiz);
  const result = score(attempt, quiz);
  const missedIds = new Set(missed(attempt, quiz));
  const perPart = resultByTopic(attempt, quiz);
  const p = pct(result.correct, result.total);
  const comment = p === 100 ? t.allRight : p >= 80 ? t.strong : p >= 50 ? t.good : t.weak;
  const number = new Map(qs.map((q, i) => [q.id, i + 1]));
  const parts = quizParts(qs).map((part, k) => ({ ...part, n: k + 1 }));
  const onlyMissed = filter === "missed" && missedIds.size > 0;
  const shown = onlyMissed ? parts.map((part) => ({ ...part, questions: part.questions.filter((q) => missedIds.has(q.id)) })).filter((part) => part.questions.length) : parts;
  const redoRound = attempt.round > 1;

  return (
    <>
      <section className="card card--lg quiz-score" aria-labelledby="qr-h">
        <div className="quiz-score__head">
          <p className="quiz-score__num">
            <span className="sr-only">{t.score} </span>
            {fmtNum(result.outOf10)}
            <span className="quiz-score__of">/10</span>
          </p>
          <div className="quiz-score__text">
            <h2 className="quiz-score__msg" id="qr-h" tabIndex={-1}>
              {comment}
            </h2>
            <p className="quiz-score__meta">
              <span>{t.rightOf({ right: result.correct, total: result.total })}</span>
              <span aria-hidden>·</span>
              <span>{redoRound ? t.missedTitle : t.formats[attempt.mode]}</span>
            </p>
          </div>
        </div>
        {ranOut(attempt) ? (
          <p className="quiz-score__note">
            <Clock className="i i-sm" aria-hidden />
            <span>{t.ranOut}</span>
          </p>
        ) : null}
        {perPart.length > 1 ? (
          <ul className="quiz-parts" aria-label={t.resultPerPart}>
            {perPart.map((part, k) => (
              <li key={part.topic ?? `none-${k}`} className="quiz-parts__row">
                <span className="quiz-parts__name" translate={part.topic ? "no" : undefined}>
                  {part.topic ?? t.otherQuestions}
                </span>
                <span className="quiz-parts__n num">
                  {part.correct}/{part.total}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="quiz-score__acts">{actions}</div>
      </section>
      <div className="quiz-paper quiz-paper--graded">
      <article className="paper paper--graded" aria-labelledby="paper-h">
        <header className="paper__head">
          <h2 className="paper__title" id="paper-h">
            {t.yourPaper}
          </h2>
          {missedIds.size && missedIds.size < qs.length ? (
            <Segmented
              label={t.show}
              value={onlyMissed ? "missed" : "all"}
              options={[
                { value: "all", label: t.all },
                { value: "missed", label: t.onlyMissed(missedIds.size) },
              ]}
              onChange={setFilter}
            />
          ) : null}
        </header>
        <PaperParts parts={shown} render={(q) => <GradedQuestion key={q.id} q={q} n={number.get(q.id) ?? 0} attempt={attempt} />} />
      </article>
      {qs.length > 5 ? (
        <aside className="quiz-sheet" aria-labelledby="quiz-sheet-h">
          <div className="quiz-sheet__head">
            <h2 className="quiz-sheet__title" id="quiz-sheet-h">
              {t.questions}
            </h2>
            <span className="quiz-sheet__count num">{t.rightOf({ right: result.correct, total: result.total })}</span>
          </div>
          <QuestionNav parts={shown} number={number} stateOf={(id) => { const v = verdict(attempt, { id }); return v === "right" || v === "wrong" ? v : null; }} onGo={goToQuestion} />
        </aside>
      ) : null}
      </div>
    </>
  );
}

/** *Redo the n missed questions*: the graded paper's primary when something was missed. */
export function RedoMissed({ n, onPress }: { n: number; onPress: () => void }) {
  const t = useMessages(workText).quiz;
  return (
    <Button variant="primary" onPress={onPress}>
      <RotateCcw className="i" aria-hidden />
      {t.redo(n)}
    </Button>
  );
}

/** *Take it again*, or the whole quiz after a round over the missed questions. */
export function TakeAgain({ attempt, onPress }: { attempt: Attempt; onPress: () => void }) {
  const t = useMessages(workText).quiz;
  return (
    <Button variant="secondary" onPress={onPress}>
      <RefreshCw className="i" aria-hidden />
      {attempt.round > 1 ? t.takeWhole : t.takeAgain}
    </Button>
  );
}

function GradedQuestion({ q, n, attempt }: { q: PaperQuestion; n: number; attempt: Attempt }) {
  const t = useMessages(workText).quiz;
  const ans = attempt.answers[q.id];
  const grade = attempt.grades[q.id];
  const state = verdict(attempt, q);
  const ok = state === "right";
  const [Icon, label] = ok ? [CircleCheck, t.markRight] : state === "unanswered" ? [CircleDashed, t.notAnswered] : [CircleX, t.markWrong];
  return (
    <li className={clsx("pq pq--graded", ok ? "is-right" : "is-wrong")} id={`pq-${q.id}`} onClickCapture={keepSelection}>
      <details open={!ok}>
        <summary className="pq__sum">
          <span className="pq__n">{n}</span>
          <span className="pq__q" translate="no">
            <MathText text={q.q} />
          </span>
          <span className="pq__mark">
            <Icon className="i i-sm" aria-hidden />
            <span>{label}</span>
          </span>
          <ChevronDown className="i i-sm pq__chev" aria-hidden />
        </summary>
        <div className="pq__body">
          <ol className="quiz-opts quiz-opts--static" aria-label={t.answers} translate="no">
            {q.options.map((o, j) => {
              const picked = ans === j;
              const correct = j === grade?.answer;
              return (
                <li key={j} className={clsx("quiz-opt", correct ? "is-correct" : picked ? "is-wrong" : "is-dim")}>
                  <span className="quiz-opt__key" aria-hidden>
                    {QUIZ_KEYS[j]}
                  </span>
                  <span className="quiz-opt__text">
                    <MathText text={o} />
                  </span>
                  {correct || picked ? <OptionMark right={correct} picked={picked} /> : null}
                </li>
              );
            })}
          </ol>
          {grade?.explain ? (
            <p className="pq__why" translate="no">
              <MathText text={grade.explain} />
            </p>
          ) : null}
          <div className="pq__foot">
            <QuestionSource source={grade?.source} />
          </div>
        </div>
      </details>
    </li>
  );
}

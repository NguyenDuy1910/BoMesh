"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { ChevronDown, CircleCheck, CircleDashed, CircleX, Clock, MessageSquare, Pencil, Plus, RefreshCw, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Segmented } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { resourceId } from "@/lib/api/client";
import { fmtNum, pct } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useModeHref } from "@/modules/chat/queries";

import { missed, ranOut, resultByTopic, roundQuestions, score, verdict, type Attempt } from "../attempt";
import { askDocsHref } from "../kinds";
import { practiceSetupOf, recipeOf } from "../model";
import { QUIZ_KEYS, quizParts, type PaperQuestion } from "../quiz";
import { MathText } from "./MathText";
import { OptionMark, PaperParts, QuestionSource } from "./paper";
import type { WorkViewProps } from "./WorkItemPage";

/** Missed questions the "Go over what I missed" request lists, at most. */
const MISSED_ASKED = 5;

/**
 * The graded paper (preview `gradedView`): the score out of 10, one line on how it went, the result per part, then the
 * same paper with every question marked from what GradeQuiz returned for it. Wrong answers are open with their
 * explanation and source; right ones open on demand. The owner redoes what was missed (or, when nothing was, asks for
 * a new quiz: in the conversation it was made in, else in New chat's mode that makes quizzes, with its documents, space
 * and focus), and can open the questions to change them (*View and edit*). A student who missed something goes over it
 * in New chat: Ask with the quiz's documents and space, the request waiting in the box.
 */
export function GradedPaper({
  artifact: a,
  canEdit: own,
  attempt,
  quiz,
  onRedo,
  onRestart,
  onEdit,
}: WorkViewProps & { attempt: Attempt; quiz: readonly PaperQuestion[]; onRedo: () => void; onRestart: () => void; onEdit?: () => void }) {
  const t = useMessages(workText).quiz;
  const router = useRouter();
  const modeHref = useModeHref();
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

  let actions;
  if (own) {
    const recipe = recipeOf(a);
    const newQuiz = a.conversation ? `/chat/${resourceId(a.conversation)}` : modeHref("QUIZ", { docs: recipe.sources, space: recipe.space ?? a.space, q: practiceSetupOf(recipe).focus });
    actions = (
      <>
        {missedIds.size ? (
          <Button variant="primary" onPress={onRedo}>
            <RotateCcw className="i" aria-hidden />
            {t.redo(missedIds.size)}
          </Button>
        ) : newQuiz ? (
          <Button variant="primary" onPress={() => router.push(newQuiz)}>
            <Plus className="i" aria-hidden />
            {t.newQuiz}
          </Button>
        ) : null}
        <Button variant="secondary" onPress={onRestart}>
          <RefreshCw className="i" aria-hidden />
          {redoRound ? t.takeWhole : t.takeAgain}
        </Button>
        {onEdit ? (
          <Button id="quiz-edit" variant="ghost" onPress={onEdit}>
            <Pencil className="i" aria-hidden />
            {t.viewEdit}
          </Button>
        ) : null}
      </>
    );
  } else {
    const missedQs = qs.filter((q) => missedIds.has(q.id)).slice(0, MISSED_ASKED);
    const question = [t.goOverPrompt({ title: a.displayName ?? "" }), ...missedQs.map((q) => `- ${q.q.replace(/\s+/g, " ").trim()}`)].join("\n");
    actions = (
      <>
        {missedQs.length ? (
          <Button variant="primary" onPress={() => router.push(askDocsHref(a.sourceItems, { space: a.space, question }))}>
            <MessageSquare className="i" aria-hidden />
            {t.goOver}
          </Button>
        ) : null}
        <Button variant="secondary" onPress={onRestart}>
          <RotateCcw className="i" aria-hidden />
          {t.tryAgain}
        </Button>
      </>
    );
  }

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
    </>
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
    <li className={clsx("pq pq--graded", ok ? "is-right" : "is-wrong")} id={`pq-${q.id}`}>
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

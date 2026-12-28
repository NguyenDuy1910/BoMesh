"use client";

import { Button } from "@heroui/react";
import { Check, ChevronDown, Eye, Info, MessageSquare, Pencil, Play } from "lucide-react";

import { LinkButton, Segmented } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { resourceId } from "@/lib/api/client";
import { fmtNum } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useModeHref } from "@/modules/chat/queries";

import { practiceSetupOf, recipeOf, type Artifact } from "../model";
import { QUIZ_KEYS, type PaperQuestion, type QuizFormat } from "../quiz";
import { MathText } from "./MathText";
import type { TakeSetup } from "./QuizTake";

const MINUTES = ["10", "15", "30"] as const;

/**
 * The cover (preview `coverView`): questions, time, difficulty and format; three short rules; Start. A quiz without a
 * stored recipe lets its owner choose the format here. Practice can preview its questions, never the answers; the
 * owner can open them with their answers to change them (*View and edit*), or go on in the conversation that made the
 * quiz (*Keep chatting*).
 */
export function QuizCover({
  artifact: a,
  quiz,
  setup,
  own,
  choose,
  onChoose,
  difficulty,
  requested,
  onStart,
  onEdit,
  onChat,
}: {
  artifact: Artifact;
  quiz: readonly PaperQuestion[];
  setup: TakeSetup;
  own: boolean;
  /** The owner chooses the format (no recipe on this device). */
  choose: boolean;
  onChoose: (next: Partial<TakeSetup>) => void;
  difficulty?: "easy" | "balanced" | "hard";
  /** Questions asked for (the recipe), to say when the documents held fewer. */
  requested?: number;
  onStart: () => void;
  /** The owner's way to the questions with their answers; absent for everyone else. */
  onEdit?: () => void;
  /** Goes on in the conversation that made the quiz, beside it; absent when none did, and for everyone but its owner. */
  onChat?: () => void;
}) {
  const t = useMessages(workText).quiz;
  const n = quiz.length;
  const facts: [string, string][] = [
    [t.questions, fmtNum(n)],
    [t.time, setup.minutes ? t.minutesValue(setup.minutes) : t.noTimeLimit],
  ];
  if (difficulty) facts.push([t.difficulty, t.difficulties[difficulty]]);
  if (!choose) facts.push([t.format, t.formats[setup.format]]);
  // A quiz none of whose questions cites a document (written from a topic alone) promises explanations, not pages.
  const practiceRules = quiz.some((q) => q.cited) ? t.rulesPractice : [t.rulesPractice[0], t.ruleExplained, t.rulesPractice[2]];
  const rules = setup.format === "practice" ? practiceRules : [setup.minutes ? t.ruleTimed(setup.minutes) : t.ruleUntimed, t.ruleChange, t.ruleAfter];
  // Fewer questions than asked for: the documents held no more, and none is made up to reach the number.
  const want = own && requested && requested > n && !a.hiddenSourceCount ? requested : 0;
  const recipe = recipeOf(a);
  /* More documents are asked for where the quiz is asked for: its conversation, else New chat's mode that makes quizzes. */
  const modeHref = useModeHref();
  const addDocuments = a.conversation ? `/chat/${resourceId(a.conversation)}` : modeHref("QUIZ", { docs: recipe.sources, space: recipe.space ?? a.space, q: practiceSetupOf(recipe).focus });

  return (
    <section className="card card--lg quiz-cover" aria-labelledby="quiz-cover-h">
      <h2 className="sr-only" id="quiz-cover-h">
        {t.formats[setup.format]}
      </h2>
      <dl className="quiz-cover__facts">
        {facts.map(([k, v]) => (
          <div key={k} className="quiz-cover__fact">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {choose ? (
        <div className="quiz-cover__choose">
          <div className="field">
            <span className="label">{t.format}</span>
            <Segmented<QuizFormat>
              label={t.format}
              value={setup.format}
              options={[
                { value: "practice", label: t.formats.practice },
                { value: "exam", label: t.formats.exam },
              ]}
              onChange={(format) => onChoose({ format })}
            />
          </div>
          {setup.format === "exam" ? (
            <div className="field">
              <span className="label">{t.minutes}</span>
              <Segmented
                label={t.minutes}
                value={String(setup.minutes)}
                options={MINUTES.map((m) => ({ value: m, label: m }))}
                onChange={(m) => onChoose({ minutes: Number(m) })}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {want ? (
        <div className="quiz-cover__note">
          <Info className="i i-sm" aria-hidden />
          <p>
            <span className="medium">{recipe.sources.length ? t.thin({ n, want }) : t.thinTopic({ n, want })}</span> <span>{t.thinText}</span>
          </p>
          {addDocuments ? <LinkButton href={addDocuments}>{t.addDocuments}</LinkButton> : null}
        </div>
      ) : null}
      <ul className="quiz-cover__rules">
        {rules.map((r) => (
          <li key={r}>
            <Check className="i i-sm" aria-hidden />
            <span>{r}</span>
          </li>
        ))}
      </ul>
      {setup.format === "practice" ? (
        <details className="quiz-cover__preview">
          <summary>
            <Eye className="i i-sm" aria-hidden />
            <span>{t.previewQuestions}</span>
            <ChevronDown className="i i-sm quiz-cover__chev" aria-hidden />
          </summary>
          <ol className="quiz-cover__qs" translate="no">
            {quiz.map((q) => (
              <li key={q.id}>
                <p className="quiz-cover__q">
                  <MathText text={q.q} />
                </p>
                <ol className="quiz-cover__opts">
                  {q.options.map((o, j) => (
                    <li key={j}>
                      <span className="quiz-opt__key" aria-hidden>
                        {QUIZ_KEYS[j]}
                      </span>
                      <span>
                        <MathText text={o} />
                      </span>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <div className="quiz-cover__go">
        <Button id="quiz-start" variant="primary" onPress={onStart}>
          <Play className="i" aria-hidden />
          {t.start}
        </Button>
        {onEdit ? (
          <Button id="quiz-edit" variant="secondary" onPress={onEdit}>
            <Pencil className="i" aria-hidden />
            {t.viewEdit}
          </Button>
        ) : null}
        {onChat ? (
          <Button variant="ghost" onPress={onChat}>
            <MessageSquare className="i" aria-hidden />
            {t.keepChatting}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

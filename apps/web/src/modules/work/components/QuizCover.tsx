"use client";

import { Button } from "@heroui/react";

import { LinkButton, Segmented } from "@/components/ui";
import { ChartIcon, ClockIcon, type IconComponent, InfoIcon, ListIcon, MessageIcon, PencilIcon, PlayIcon } from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { resourceId } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useModeHref } from "@/modules/chat/queries";

import { practiceSetupOf, recipeOf, type Artifact } from "../model";
import { quizParts, type PaperQuestion, type QuizFormat } from "../quiz";
import type { TakeSetup } from "./QuizTake";

const MINUTES = ["10", "15", "30"] as const;

/**
 * The cover (preview `coverView`): how it is taken, in one sentence; questions, time and difficulty on one line; the
 * parts it asks about; Start. A quiz without a stored recipe lets its owner choose the format here. The owner can open
 * the questions with their answers to change them (*View and edit*), or go on in the conversation that made the quiz
 * (*Keep chatting*).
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
  const facts: [string, string, IconComponent][] = [[t.questions, plural(n, "question"), ListIcon]];
  // The minutes picked right above aren't said again.
  if (!choose || !setup.minutes) facts.push([t.time, setup.minutes ? t.minutesValue(setup.minutes) : t.noTimeLimit, ClockIcon]);
  if (difficulty) facts.push([t.difficulty, t.difficulties[difficulty], ChartIcon]);
  // A quiz none of whose questions cites a document (written from a topic alone) promises explanations, not pages.
  const how =
    setup.format === "practice" ? (quiz.some((q) => q.cited) ? t.howPractice : t.howPracticePlain) : setup.minutes ? `${t.howClock} ${t.howExam}` : t.howExam;
  const parts = quizParts(quiz);
  // Fewer questions than asked for: the documents held no more, and none is made up to reach the number.
  const want = own && requested && requested > n && !a.hiddenSourceCount ? requested : 0;
  const recipe = recipeOf(a);
  /* More documents are asked for where the quiz is asked for: its conversation, else New chat's mode that makes quizzes. */
  const modeHref = useModeHref();
  const addDocuments = a.conversation ? `/chat/${resourceId(a.conversation)}` : modeHref("QUIZ", { docs: recipe.sources, space: recipe.space ?? a.space, q: practiceSetupOf(recipe).focus });

  return (
    <section className="card card--lg quiz-cover" aria-labelledby="quiz-cover-h">
      <div>
        {/* Chosen here, the format is the picker itself; set up elsewhere, it is the title. */}
        <h2 className={choose ? "sr-only" : "quiz-cover__title"} id="quiz-cover-h">
          {t.formats[setup.format]}
        </h2>
        {choose ? (
          <div className="quiz-cover__choose">
            <Segmented<QuizFormat>
              label={t.format}
              value={setup.format}
              options={[
                { value: "practice", label: t.formats.practice },
                { value: "exam", label: t.formats.exam },
              ]}
              onChange={(format) => onChoose({ format })}
            />
            {setup.format === "exam" ? (
              <Segmented
                label={t.minutes}
                value={String(setup.minutes)}
                options={MINUTES.map((m) => ({ value: m, label: t.minutesValue(Number(m)) }))}
                onChange={(m) => onChoose({ minutes: Number(m) })}
              />
            ) : null}
          </div>
        ) : null}
        <p className="quiz-cover__how">{how}</p>
      </div>
      <dl className="quiz-cover__facts">
        {facts.map(([k, v, Icon]) => (
          <div key={k} className="quiz-cover__fact">
            <dt className="sr-only">{k}</dt>
            <Icon className="i i-sm" aria-hidden />
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {want ? (
        <div className="quiz-cover__note">
          <InfoIcon className="i i-sm" aria-hidden />
          <p>
            <span className="medium">{recipe.sources.length ? t.thin({ n, want }) : t.thinTopic({ n, want })}</span> <span>{t.thinText}</span>
          </p>
          {addDocuments ? <LinkButton href={addDocuments}>{t.addDocuments}</LinkButton> : null}
        </div>
      ) : null}
      {parts.length > 1 ? (
        <ul className="quiz-cover__parts" aria-label={t.parts}>
          {parts.map((part, k) => (
            <li key={part.topic ?? `none-${k}`} className="quiz-cover__part">
              <span translate={part.topic ? "no" : undefined}>{part.topic ?? t.otherQuestions}</span>
              <span>{plural(part.questions.length, "question")}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="quiz-cover__go">
        <Button id="quiz-start" variant="primary" onPress={onStart}>
          <PlayIcon className="i" aria-hidden />
          {t.start}
        </Button>
        {onEdit ? (
          <Button id="quiz-edit" variant="secondary" onPress={onEdit}>
            <PencilIcon className="i" aria-hidden />
            {t.viewEdit}
          </Button>
        ) : null}
        {onChat ? (
          <Button variant="ghost" onPress={onChat}>
            <MessageIcon className="i" aria-hidden />
            {t.keepChatting}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

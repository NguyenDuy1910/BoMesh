"use client";

import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";

import { MessageIcon, PencilIcon, PlusIcon, RetryIcon } from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useModeHref } from "@/modules/chat/queries";

import { missed, roundQuestions, type Attempt } from "../attempt";
import { practiceSetupOf, recipeOf } from "../model";
import type { PaperQuestion } from "../quiz";
import { RedoMissed, TakeAgain } from "./GradedPaper";
import type { WorkViewProps } from "./WorkItemPage";

/** Missed questions the "Go over what I missed" request lists, at most. */
const MISSED_ASKED = 5;

/**
 * What to do after a graded paper in the workspace. The owner redoes what was missed (or, when nothing was, asks for a new
 * quiz: in the conversation it was made in, else in New chat's mode that makes quizzes, with its documents, space and
 * focus), can open the questions to change them (*View and edit*) and go on in the conversation that made the quiz (*Keep
 * chatting*). A student who missed something goes over it in the Ask panel beside the paper: the assistant explains the
 * missed questions from the quiz's documents.
 */
export function GradedActions({
  artifact: a,
  canEdit: own,
  attempt,
  setPanel,
  quiz,
  onRedo,
  onRestart,
  onEdit,
  onChat,
}: WorkViewProps & { attempt: Attempt; quiz: readonly PaperQuestion[]; onRedo: () => void; onRestart: () => void; onEdit?: () => void; onChat?: () => void }) {
  const t = useMessages(workText).quiz;
  const router = useRouter();
  const modeHref = useModeHref();
  const missedIds = new Set(missed(attempt, quiz));

  if (own) {
    const recipe = recipeOf(a);
    const newQuiz = a.conversation ? `/chat/${resourceId(a.conversation)}` : modeHref("QUIZ", { docs: recipe.sources, space: recipe.space ?? a.space, q: practiceSetupOf(recipe).focus });
    return (
      <>
        {missedIds.size ? (
          <RedoMissed n={missedIds.size} onPress={onRedo} />
        ) : newQuiz ? (
          <Button variant="primary" onPress={() => router.push(newQuiz)}>
            <PlusIcon className="i" aria-hidden />
            {t.newQuiz}
          </Button>
        ) : null}
        <TakeAgain attempt={attempt} onPress={onRestart} />
        {onEdit ? (
          <Button id="quiz-edit" variant="ghost" onPress={onEdit}>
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
      </>
    );
  }

  const missedQs = roundQuestions(attempt, quiz).filter((q) => missedIds.has(q.id)).slice(0, MISSED_ASKED);
  const question = [t.goOverPrompt({ title: a.displayName ?? "" }), ...missedQs.map((q) => `- ${q.q.replace(/\s+/g, " ").trim()}`)].join("\n");
  return (
    <>
      {missedQs.length ? (
        <Button variant="primary" onPress={() => setPanel({ kind: "ask", text: question, n: Date.now() })}>
          <MessageIcon className="i" aria-hidden />
          {t.goOver}
        </Button>
      ) : null}
      <Button variant="secondary" onPress={onRestart}>
        <RetryIcon className="i" aria-hidden />
        {t.tryAgain}
      </Button>
    </>
  );
}

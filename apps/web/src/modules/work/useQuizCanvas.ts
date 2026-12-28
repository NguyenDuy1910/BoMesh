"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useReducer, useState } from "react";

import { workText } from "@/i18n/messages/work";
import { ApiError, resourceId } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { cancelOperation, commitArtifact, editQuizQuestion, getArtifact, getOperation, getRevision, reviseArtifact, rewriteQuizQuestion, waitForOperation } from "@/modules/artifacts/api";
import { artifactKeys } from "@/modules/artifacts/queries";
import { useOperationRun } from "@/modules/operations";

import { DRAFT_CLOSED, EMPTY_CANVAS, placeInQuiz, reduceCanvas, WRITE_MISSING, type CanvasQuestion, type CanvasState } from "./canvas";
import { loadRecipe, saveRecipe, type Artifact } from "./model";
import { useRunOperation, workKeys } from "./queries";
import { parseQuiz, QUIZ_KEYS, serializeQuiz } from "./quiz";

/** The owner's words for one question. */
export interface QuestionWords {
  q: string;
  options: string[];
  answer: number;
  explain: string;
}

const startCanvas = (a: Artifact): CanvasState => reduceCanvas(EMPTY_CANVAS, { type: "draft", draft: a.quizDraft });

/**
 * A quiz being written: its questions as stored (`Artifact.quizDraft`) and what is done to them. The run is watched as
 * anywhere else (`useOperationRun`); every step it reports is a reason to read the artifact again, and the page's own
 * poll covers a stream that is not there. Stop is CancelOperation; going on is ReviseArtifact.
 */
export function useQuizCanvas(a: Artifact) {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  const key = resourceId(a.name);
  const name = a.name ?? "";
  const generating = a.state === "GENERATING";
  const found = useRunOperation(a, name ? loadRecipe(name)?.operation : undefined);
  /* The run started here: the lookup above still names the one before it. */
  const [started, setStarted] = useState<string | null>(null);
  const operation = started ?? found;
  const run = useOperationRun(operation);
  const [state, dispatch] = useReducer(reduceCanvas, a, startCanvas);

  useEffect(() => dispatch({ type: "draft", draft: a.quizDraft }), [a.quizDraft]);

  const reread = useCallback(() => qc.invalidateQueries({ queryKey: artifactKeys.one(id, key), exact: true }), [qc, id, key]);
  useEffect(() => {
    if (generating && run.steps.length) void reread();
  }, [generating, run.steps, reread]);

  /** The artifact a method answered with: newer than any read on its way (`version` settles which is). */
  const take = useCallback(
    (next: Artifact) => {
      dispatch({ type: "draft", draft: next.quizDraft });
      qc.setQueryData(artifactKeys.one(id, key), next);
    },
    [qc, id, key],
  );

  const stop = async () => {
    if (!operation) return;
    await cancelOperation(operation);
    await Promise.all([qc.invalidateQueries({ queryKey: workKeys.operation(id, operation) }), reread()]);
  };

  const goOn = async () => {
    const op = await reviseArtifact(id, key, { instructions: WRITE_MISSING });
    // Whatever else shows this run (its card, the page after a reload) finds the new operation, not the stopped one.
    const recipe = loadRecipe(name);
    if (recipe) saveRecipe(name, { ...recipe, operation: op.name });
    qc.setQueryData([...workKeys.operation(id, ""), "of", name], op.name);
    setStarted(op.name ?? null);
    await reread();
  };

  /** Saves the owner's words. Stored meanwhile, the quiz takes them as any edit of a finished quiz (CommitArtifact). */
  const edit = async (question: CanvasQuestion, words: QuestionWords) => {
    try {
      take(await editQuizQuestion(id, key, { question: question.key, text: words.q, options: words.options, correctChoice: QUIZ_KEYS[words.answer] as "A", explanation: words.explain }));
    } catch (error) {
      if (!(error instanceof ApiError && error.reason === DRAFT_CLOSED)) throw error;
      if (operation) await waitForOperation(await getOperation(operation));
      const now = await getArtifact(id, key);
      const quiz = parseQuiz((await getRevision(id, key, resourceId(now.revision))).snapshot?.text ?? "");
      if (!quiz) throw error;
      const placed = placeInQuiz(quiz, question.question?.q, words);
      const at = placed.findIndex((q) => q.q === words.q);
      take(await commitArtifact(id, key, { text: serializeQuiz(placed), changeSummary: textOf(workText).quiz.editedSummary(at + 1) }));
      void qc.invalidateQueries({ queryKey: artifactKeys.all(id) });
    }
  };

  const again = async (question: CanvasQuestion, note: string) => take(await rewriteQuizQuestion(id, key, { question: question.key, note, overwriteEdited: question.edited }));

  const hold = useCallback((held: string | null) => dispatch({ type: "hold", key: held }), []);

  return { state, run, generating, canStop: !!operation, stop, goOn, edit, again, hold };
}

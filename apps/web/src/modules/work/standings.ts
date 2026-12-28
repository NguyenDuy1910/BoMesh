"use client";

import { useMemo, useSyncExternalStore } from "react";

import { loadAttempt, standingOf, storedAttempt, type Standing } from "./attempt";
import type { Artifact } from "./model";
import type { QuizFormat } from "./quiz";

/** Where the viewer stands on a quiz they started on this device. */
export interface QuizStanding {
  format: QuizFormat;
  /** `null` while a submitted paper waits for its grades. */
  standing: Standing | null;
}

const watchStorage = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

/** The viewer's standing on each quiz of `artifacts` that has one, by name, from the attempts kept on this device;
 *  followed across tabs. */
export function useStandings(artifacts: readonly Artifact[]): ReadonlyMap<string, QuizStanding> {
  const quizzes = useMemo(() => artifacts.flatMap((a) => (a.kind === "QUIZ" && a.state === "ACTIVE" && a.name && a.revision ? [{ name: a.name, revision: a.revision }] : [])), [artifacts]);
  // One string holds what is stored for all of them, so a change of any attempt is seen and nothing else re-renders.
  const stored = useSyncExternalStore(watchStorage, () => quizzes.map((q) => storedAttempt(q.name) ?? "").join("\n"), () => "");
  return useMemo(() => {
    const found = new Map<string, QuizStanding>();
    if (!stored.trim()) return found;
    for (const q of quizzes) {
      const attempt = loadAttempt(q.name, q.revision);
      if (attempt) found.set(q.name, { format: attempt.mode, standing: standingOf(attempt) });
    }
    return found;
  }, [stored, quizzes]);
}

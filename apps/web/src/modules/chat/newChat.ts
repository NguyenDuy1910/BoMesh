"use client";

import { useSyncExternalStore } from "react";

import type { QuizFormat } from "@/modules/work/quiz";

import type { ConversationScope } from "./api";

/**
 * New chat's store (preview `composer('new')`, `chat-modes.js`): its scope, project, mode and Practice options survive
 * navigation like its draft; its documents are `useComposerFiles("new")`, shared by both modes. No React components here,
 * so the shell can send New chat back to Ask without loading the page.
 */

/** Ask is the conversation; Practice makes a quiz from the documents chosen in New chat. */
export type ChatMode = "ask" | "practice";

/** Practice's choices (preview `chat-modes.js` practiceSetup). */
export const QUESTION_COUNTS = [5, 10, 15] as const;
export const EXAM_MINUTES = [10, 15, 30] as const;
export const DIFFICULTIES = ["easy", "balanced", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** How the quiz is set up; it waits while the person switches to Ask and back. */
export interface PracticeOptions {
  /** `auto`: no number asked — the assistant writes as many as the documents support (at most 15). */
  count: (typeof QUESTION_COUNTS)[number] | "auto";
  mix: Difficulty;
  format: QuizFormat;
  /** Mock exam only. */
  minutes: (typeof EXAM_MINUTES)[number];
}

/** A person in a hurry only picks a document (preview `DEFAULTS.practice`). */
export const PRACTICE_DEFAULTS: PracticeOptions = { count: "auto", mix: "balanced", format: "practice", minutes: 15 };

interface NewChatStart {
  scope: ConversationScope;
  project: string | null;
  mode: ChatMode;
  practice: PracticeOptions;
  /** Documents the address asked for that the caller can no longer open (said in Practice, never named). */
  leftOut: number;
}

let newChatStart: NewChatStart = { scope: {}, project: null, mode: "ask", practice: PRACTICE_DEFAULTS, leftOut: 0 };
const listeners = new Set<() => void>();

/** Sets the new-chat composer's scope, project, mode or Practice options (URL entry on `/chat`, the mode selector). */
export function setNewChatStart(next: Partial<NewChatStart>) {
  newChatStart = { ...newChatStart, ...next };
  for (const l of listeners) l();
}

/** New chat as the sidebar, ⌘K and a plain `/chat` open it: Ask, keeping the documents and the typed text. */
export function openAsk() {
  if (newChatStart.mode !== "ask" || newChatStart.leftOut) setNewChatStart({ mode: "ask", leftOut: 0 });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNewChatStart(): NewChatStart {
  return useSyncExternalStore(subscribe, () => newChatStart, () => newChatStart);
}

const oneOf = <T extends string | number>(list: readonly T[], value: string | null, parse: (v: string) => unknown = String): T | undefined => {
  const v = value === null ? undefined : parse(value);
  return list.find((x) => x === v);
};

/** Practice options from `/chat?mode=practice&count=&mix=&format=&minutes=` (`practiceHref`); values Practice doesn't offer keep the current ones. */
export function practiceFromParams(params: URLSearchParams): PracticeOptions {
  const base = newChatStart.practice;
  return {
    count: params.get("count") === "auto" ? "auto" : (oneOf(QUESTION_COUNTS, params.get("count"), Number) ?? base.count),
    mix: oneOf(DIFFICULTIES, params.get("mix")) ?? base.mix,
    format: oneOf<QuizFormat>(["practice", "exam"], params.get("format")) ?? base.format,
    minutes: oneOf(EXAM_MINUTES, params.get("minutes"), Number) ?? base.minutes,
  };
}

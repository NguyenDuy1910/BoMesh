"use client";

/**
 * The chat runtime: live answers outlive the page that started them
 * (conversation_loop.md "An answer keeps streaming across pages"). One answer
 * streams at a time, workspace-wide, like the preview. When it settles the
 * conversation's messages are refetched and the live copy is released, so
 * the thread then shows the server's stored turn.
 *
 * Retry keeps earlier attempts as variants (‹ 1/2 ›) in this session: the
 * server supersedes them, so only the client remembers them.
 */

import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { errorMessage } from "@/lib/api/client";
import type { ComposerFile } from "@/modules/artifacts";

import { chatKeys, converse, type ConverseRequest, type Message } from "./api";
import { onNextFrame } from "./frame.ts";
import { emptyTurn, endTurn, type AnswerSource, type Turn, type WorkStep } from "./turn.ts";

/** What a composer attached, for the optimistic question bubble (a ChatFiles `ChipFile`). */
export interface SentFile {
  name: string;
  /** Item name, when the file is a knowledge document. */
  item?: string;
  mime?: string;
  kind?: "upload" | "ref";
}

/** The composer's settled files as sent chips (failed uploads are not sent). */
export function sentFiles(files: readonly ComposerFile[]): SentFile[] {
  return files.filter((f) => f.ready && f.item).map(({ name, item, mime, kind }) => ({ name, item, mime, kind }));
}

export interface LiveTurn {
  /** This send's identity: late updates of an earlier send never touch a newer one. */
  run: number;
  workspace: string;
  conversation: string;
  question: string;
  files: SentFile[];
  /** The user message this turn supersedes (retry / edit); it and later messages are hidden while live. */
  replaceFrom?: string;
  /** Earlier attempts of the answer being retried. */
  earlier: AnswerAttempt[];
  turn: Turn;
  /** The request was refused before any turn was stored: the live copy stays to show the error. */
  refused?: boolean;
}

/** The live turn as the thread lays out its rows: everything but what is being written, so it changes a few times per
 *  turn (started, named, settled), never per frame. */
export interface LiveShape {
  run: number;
  conversation: string;
  question: string;
  files: SentFile[];
  replaceFrom?: string;
  /** Assistant message name, once the server named it. */
  message?: string;
  status: Turn["status"];
  refused?: boolean;
}

/** One attempt at an answer, kept for the variant pager. */
export interface AnswerAttempt {
  message?: string;
  text: string;
  sources: AnswerSource[];
  artifacts: string[];
  state: "COMPLETED" | "INTERRUPTED" | "FAILED";
  rating?: "HELPFUL" | "UNHELPFUL";
}

/** Entries are replaced, never changed in place: a subscriber's snapshot is the entry it reads. */
const live = new Map<string, LiveTurn>();
const shapes = new Map<string, LiveShape>();
const controllers = new Map<string, AbortController>();
/** Earlier attempts by the name of the answer that replaced them. */
const variants = new Map<string, AnswerAttempt[]>();
const listeners = new Set<() => void>();
let runs = 0;

function put(entry: LiveTurn) {
  live.set(entry.conversation, entry);
  const before = shapes.get(entry.conversation);
  const { run, conversation, question, files, replaceFrom, refused, turn } = entry;
  if (before?.run === run && before.message === turn.message && before.status === turn.status && before.refused === refused) return;
  shapes.set(conversation, { run, conversation, question, files, replaceFrom, message: turn.message, status: turn.status, refused });
}

function release(conversation: string, run: number) {
  if (live.get(conversation)?.run !== run) return;
  live.delete(conversation);
  shapes.delete(conversation);
}

function emit() {
  for (const l of listeners) l();
}

/** Stream updates paint on the next frame, with everything else that paints then. */
function emitSoon() {
  onNextFrame(emit);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The live turn of `conversation`, re-rendering on every painted update: only the row that shows it reads this. */
export function useLiveTurn(conversation: string | undefined): LiveTurn | undefined {
  return useSyncExternalStore(subscribe, () => (conversation ? live.get(conversation) : undefined), () => undefined);
}

/** The live turn's shape (see {@link LiveShape}): what the thread itself reads. */
export function useLiveShape(conversation: string | undefined): LiveShape | undefined {
  return useSyncExternalStore(subscribe, () => (conversation ? shapes.get(conversation) : undefined), () => undefined);
}

/** The conversation whose answer is streaming right now, if any; re-renders only when that changes. */
export function useStreamingConversation(): string | null {
  return useSyncExternalStore(subscribe, streamingConversation, () => null);
}

export function streamingConversation(): string | null {
  for (const [id, shape] of shapes) if (shape.status === "streaming") return id;
  return null;
}

/** One shared empty list, so rows without variants or files keep their props' identity between renders. */
const NONE: never[] = [];

export function attemptsBefore(answer: string | undefined): AnswerAttempt[] {
  return (answer && variants.get(answer)) || NONE;
}

/**
 * What was attached to the question an answer replies to, by answer name.
 * `Message` carries no attachments, so this is known only for turns sent in
 * this session (retry re-sends them).
 */
const answerFiles = new Map<string, SentFile[]>();

export function filesOfAnswer(answer: string | undefined): SentFile[] {
  return (answer && answerFiles.get(answer)) || NONE;
}

/** How an answer was found (`Message` carries no steps either): known for turns streamed in this session. */
export interface AnswerWork {
  steps: WorkStep[];
  startedAt: number;
  finishedAt?: number;
}
const answerWork = new Map<string, AnswerWork>();

export function workOfAnswer(answer: string | undefined): AnswerWork | undefined {
  return answer ? answerWork.get(answer) : undefined;
}

export interface SendTurn extends ConverseRequest {
  workspace: string;
  conversation: string;
  files?: SentFile[];
  /** Attempts to keep as variants of the answer this turn replaces. */
  earlier?: AnswerAttempt[];
  /** Called once the turn ends however it ends (stored, stopped or refused), with its final state. */
  onSettled?: (turn: Turn) => void;
}

/**
 * Stream one turn. Returns false (and sends nothing) while another answer is
 * still being written.
 */
export function sendTurn(queryClient: QueryClient, input: SendTurn): boolean {
  if (streamingConversation()) return false;
  const { workspace, conversation, files = [], earlier = [], onSettled, ...request } = input;
  const controller = new AbortController();
  controllers.set(conversation, controller);
  const run = ++runs;
  const lastBefore = queryClient.getQueryData<Message[]>(chatKeys.messages(workspace, conversation))?.at(-1)?.name;
  put({ run, workspace, conversation, question: request.message, files, replaceFrom: request.replaceFromMessage, earlier, turn: emptyTurn() });
  emit();
  const current = () => {
    const entry = live.get(conversation);
    return entry?.run === run ? entry : undefined;
  };

  const update = (turn: Turn) => {
    const entry = current();
    if (!entry) return;
    // After Stop, late frames must not reopen the turn.
    if (entry.turn.status !== "streaming" && turn.status === "streaming") return;
    put({ ...entry, turn: entry.turn.status === "interrupted" && turn.status !== "completed" ? { ...turn, status: "interrupted", error: undefined } : turn });
    emitSoon();
  };

  void converse(workspace, conversation, request, { signal: controller.signal, onTurn: update })
    .then(async (turn) => {
      update(turn);
      if (turn.message && earlier.length) variants.set(turn.message, earlier);
      if (turn.message && files.length) answerFiles.set(turn.message, files);
      if (turn.message && turn.steps.length) answerWork.set(turn.message, { steps: turn.steps, startedAt: turn.startedAt, finishedAt: turn.finishedAt });
      // The turn is stored (whatever its state): show the server's copy.
      await queryClient.invalidateQueries({ queryKey: chatKeys.messages(workspace, conversation) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.conversations(workspace), refetchType: "active" });
      release(conversation, run);
    })
    .catch(async (error: unknown) => {
      if (controller.signal.aborted) {
        // Stopped before the reply began: whatever the server stored is the truth. It may store
        // the turn a moment after the abort, so the stopped question stays until it shows up.
        for (const delay of [0, 1500, 3000]) {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          await queryClient.invalidateQueries({ queryKey: chatKeys.messages(workspace, conversation) });
          const last = queryClient.getQueryData<Message[]>(chatKeys.messages(workspace, conversation))?.at(-1);
          if (last?.role === "ASSISTANT" && last.name !== lastBefore) break;
        }
        release(conversation, run);
        return;
      }
      // Refused before streaming: nothing was stored; keep the question with the error.
      const entry = current();
      if (entry) put({ ...entry, refused: true, turn: endTurn(entry.turn, "failed", errorMessage(error)) });
    })
    .finally(() => {
      if (controllers.get(conversation) === controller) controllers.delete(conversation);
      emit();
      const settled = current()?.turn;
      if (settled) onSettled?.(settled);
    });
  return true;
}

/** Stop the streaming answer; the server keeps it as INTERRUPTED. Settles at once, so another turn may start. */
export function stopTurn(conversation: string) {
  const entry = live.get(conversation);
  if (entry) put({ ...entry, turn: endTurn(entry.turn, "interrupted") });
  controllers.get(conversation)?.abort();
  emit();
}

/** Drop a refused turn's leftover (after Retry or when a new question replaces it). */
export function dismissTurn(conversation: string) {
  const entry = live.get(conversation);
  if (entry && entry.turn.status !== "streaming") {
    release(conversation, entry.run);
    emit();
  }
}

"use client";

/**
 * The chat runtime: live answers outlive the page that started them
 * (conversation_loop.md "An answer keeps streaming across pages"). One answer
 * streams at a time, workspace-wide, like the preview.
 *
 * A turn has one identity from send to stored: the question's `clientMessageId`, chosen here. When the turn ends its
 * stored copy is written into the conversation's ListMessages cache from the stream itself (`settle.ts`) and only
 * then is the live copy released, so the same rows go on showing it (conversation_loop.md "The stream is the stored
 * turn"). ListMessages is read again only after a retry or edit (`replaceFrom`) or a stop, until the server's copy
 * holds the turn.
 *
 * Retry keeps earlier attempts as variants (‹ 1/2 ›) in this session: the
 * server supersedes them, so only the client remembers them.
 */

import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { errorMessage } from "@/lib/api/client";
import type { ComposerFile } from "@/modules/artifacts";

import { chatKeys, converse, followReply, invalidateConversationLists, listMessages, type ConverseRequest, type Message } from "./api";
import { getDraft, setDraft } from "./drafts.ts";
import { onNextFrame } from "./frame.ts";
import { isAiLimit, refreshAiQuota } from "./quota.ts";
import { settledMessages, withSettled } from "./settle.ts";
import { emptyTurn, endTurn, type AnswerMarker, type AnswerSource, type FlowEntry, type Turn } from "./turn.ts";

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
  /** The question's ID (`clientMessageId`): this send's identity, and the stored question's. */
  id: string;
  /** The stored question's name (`…/messages/{id}`). */
  questionName: string;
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
  id: string;
  questionName: string;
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
  markers: AnswerMarker[];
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

function put(entry: LiveTurn) {
  live.set(entry.conversation, entry);
  const before = shapes.get(entry.conversation);
  const { id, questionName, conversation, question, files, replaceFrom, refused, turn } = entry;
  if (before?.id === id && before.message === turn.message && before.status === turn.status && before.refused === refused) return;
  shapes.set(conversation, { id, questionName, conversation, question, files, replaceFrom, message: turn.message, status: turn.status, refused });
}

function release(conversation: string, id: string) {
  if (live.get(conversation)?.id !== id) return;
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

/** The artifacts the live turn of `conversation` has named so far (a work it made, or changed: `revise_artifact`'s
 *  progress names it), joined; re-renders only when that list changes, never per frame. */
export function useLiveArtifacts(conversation: string | undefined): string {
  return useSyncExternalStore(subscribe, () => (conversation ? (live.get(conversation)?.turn.artifacts.join("\n") ?? "") : ""), () => "");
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

/** How an answer was found (`Message` carries no flow either): known for turns streamed in this session. */
export interface AnswerWork {
  flow: FlowEntry[];
  startedAt: number;
  finishedAt?: number;
  /** ErrorInfo reason of an answer that failed. */
  cause?: string;
}
const answerWork = new Map<string, AnswerWork>();

export function workOfAnswer(answer: string | undefined): AnswerWork | undefined {
  return answer ? answerWork.get(answer) : undefined;
}

export interface SendTurn extends Omit<ConverseRequest, "clientMessageId"> {
  workspace: string;
  conversation: string;
  files?: SentFile[];
  /** Attempts to keep as variants of the answer this turn replaces. */
  earlier?: AnswerAttempt[];
  /** Settles before the turn is sent (a new chat's CreateConversation); a rejection refuses the turn. */
  before?: Promise<unknown>;
  /** Called once the turn ends however it ends (stored, stopped or refused), with its final state. */
  onSettled?: (turn: Turn) => void;
}

/** When a turn cut short is read again: at once, then twice more while the server's copy hasn't shown up. */
const RECONCILE_DELAYS = [0, 1500, 3000];

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Read ListMessages again until it holds `expect` (a turn whose connection was lost for good may still be
 * being stored). A read that never shows it is not taken unless `acceptServer`: the copy written
 * from the stream stays. Nothing is written once `current()` is false: a newer turn of the conversation owns its
 * messages then, and an older read must not replace what that turn wrote.
 */
async function reconcile(queryClient: QueryClient, workspace: string, conversation: string, expect: string, acceptServer: boolean, current: () => boolean) {
  const key = chatKeys.messages(workspace, conversation);
  let last: Message[] | undefined;
  for (const delay of RECONCILE_DELAYS) {
    if (delay) await wait(delay);
    if (!current()) return;
    const fresh = await listMessages(workspace, conversation).catch(() => undefined);
    if (!current()) return;
    if (fresh?.some((m) => m.name === expect)) {
      queryClient.setQueryData(key, fresh);
      return;
    }
    last = fresh ?? last;
  }
  if (acceptServer && last) queryClient.setQueryData(key, last);
}

/** The last turn of each conversation, until its stream has ended (a stopped one: until the server stored it). The
 *  server answers one question of a conversation at a time, so the next one waits for it. */
const ending = new Map<string, Promise<unknown>>();

interface RunTurn {
  /** Streams the turn: `sendTurn` asks, `rejoinTurn` follows. */
  stream: (options: { signal: AbortSignal; onTurn: (turn: Turn) => void }) => Promise<Turn>;
  /** The request was refused, not stopped: nothing is being answered. */
  onRefused: (error: unknown, entry: LiveTurn) => Promise<Turn | undefined> | Turn | undefined;
  onSettled?: (turn: Turn) => void;
}

/** Show `entry` live while `stream` runs, then hand it to the stored messages. */
function runTurn(queryClient: QueryClient, entry: LiveTurn, { stream, onRefused, onSettled }: RunTurn) {
  const { id, questionName, workspace, conversation, question, files, earlier, replaceFrom } = entry;
  const controller = new AbortController();
  controllers.set(conversation, controller);
  /** No newer turn of this conversation has started since. */
  const newest = () => controllers.get(conversation) === controller;
  const messagesKey = chatKeys.messages(workspace, conversation);
  put(entry);
  emit();
  const current = () => {
    const now = live.get(conversation);
    return now?.id === id ? now : undefined;
  };

  const update = (turn: Turn) => {
    const now = current();
    if (!now) return;
    // After Stop, late frames must not reopen the turn.
    if (now.turn.status !== "streaming" && turn.status === "streaming") return;
    put({ ...now, turn: now.turn.status === "interrupted" && turn.status !== "completed" ? { ...turn, status: "interrupted", error: undefined } : turn });
    emitSoon();
  };

  let final: Turn | undefined;
  const streaming = stream({ signal: controller.signal, onTurn: update });
  const ended = streaming.catch(() => undefined);
  ending.set(conversation, ended);
  void ended.then(() => {
    if (ending.get(conversation) === ended) ending.delete(conversation);
  });
  void streaming
    .then(async (streamed) => {
      update(streamed);
      const now = current();
      if (!now) return; // discarded
      const turn = (final = now.turn);
      if (turn.message && earlier.length) variants.set(turn.message, earlier);
      if (turn.message && files.length) answerFiles.set(turn.message, files);
      // The stored copy keeps the flow it streamed with, so the answer row keeps its keys and nothing is re-mounted.
      if (turn.message) answerWork.set(turn.message, { flow: turn.flow, startedAt: turn.startedAt, finishedAt: turn.finishedAt, cause: turn.reason });
      // The stream is the stored turn: write it where the thread reads stored messages, then let the live copy go.
      const settled = settledMessages({ questionName, question, turn });
      queryClient.setQueryData<Message[]>(messagesKey, (stored) => withSettled(stored ?? [], settled, replaceFrom));
      release(conversation, id);
      emit();
      void invalidateConversationLists(queryClient, workspace);
      refreshAiQuota(queryClient, workspace);
      // A retry or edit superseded messages the stream never names; of a turn cut short (stopped, or lost for good)
      // the server's copy decides.
      if (replaceFrom || turn.status !== "completed") await reconcile(queryClient, workspace, conversation, turn.message ?? questionName, !turn.message, newest);
    })
    .catch(async (error: unknown) => {
      const now = current();
      if (!now) return; // discarded
      if (controller.signal.aborted) {
        // Stopped before the question was sent, or as it was refused: whatever the server stored is the truth.
        final = now.turn;
        await reconcile(queryClient, workspace, conversation, questionName, true, newest);
        release(conversation, id);
        return;
      }
      final = await onRefused(error, now);
    })
    .finally(() => {
      if (controllers.get(conversation) === controller) controllers.delete(conversation);
      emit();
      if (final) onSettled?.(final);
    });
}

/**
 * Stream one turn. Returns false (and sends nothing) while another answer is
 * still being written.
 */
export function sendTurn(queryClient: QueryClient, input: SendTurn): boolean {
  if (streamingConversation()) return false;
  const { workspace, conversation, files = [], earlier = [], before, onSettled, ...request } = input;
  const id = crypto.randomUUID();
  const questionName = `workspaces/${workspace}/conversations/${conversation}/messages/${id}`;
  const previous = ending.get(conversation);
  runTurn(
    queryClient,
    { id, questionName, workspace, conversation, question: request.message, files, replaceFrom: request.replaceFromMessage, earlier, turn: emptyTurn() },
    {
      stream: async (options) => {
        await before;
        await previous;
        options.signal.throwIfAborted();
        return converse(workspace, conversation, { ...request, clientMessageId: id }, options);
      },
      // Refused before streaming: nothing was stored; keep the question with the error — and, when no AI allowance is
      // left, the words in the composer for when there is.
      onRefused: (error, entry) => {
        if (isAiLimit(error)) {
          if (!getDraft(conversation)) setDraft(conversation, request.message);
          refreshAiQuota(queryClient, workspace);
        }
        const turn = endTurn(entry.turn, "failed", errorMessage(error));
        put({ ...entry, refused: true, turn });
        return turn;
      },
      onSettled,
    },
  );
  return true;
}

/** Questions found not being answered: they are not asked about again. */
const unanswered = new Set<string>();

/**
 * Show the answer to `question` being written, if it is: a conversation whose last question has no answer yet was
 * reloaded, or is being answered in another tab or on another device (conversation_loop.md "An answer keeps streaming
 * across pages and reloads"). When it isn't, the stored messages are read again: it may just have been stored.
 */
export function rejoinTurn(queryClient: QueryClient, { workspace, conversation, question, onSettled }: { workspace: string; conversation: string; question: Message; onSettled?: (turn: Turn) => void }) {
  const questionName = question.name;
  if (!questionName || live.has(conversation) || unanswered.has(questionName)) return;
  const id = questionName.split("/").at(-1)!;
  const asked = question.createTime ? Math.min(Date.now(), Date.parse(question.createTime)) : Date.now();
  runTurn(
    queryClient,
    { id, questionName, workspace, conversation, question: question.text ?? "", files: [], earlier: [], turn: emptyTurn(asked) },
    {
      stream: (options) => followReply({ workspace, conversation, question: id }, asked, options),
      onRefused: async () => {
        unanswered.add(questionName);
        const stored = await listMessages(workspace, conversation).catch(() => undefined);
        if (live.get(conversation)?.id !== id) return undefined;
        if (stored) queryClient.setQueryData(chatKeys.messages(workspace, conversation), stored);
        release(conversation, id);
        return undefined;
      },
      onSettled,
    },
  );
}

/** Stop the streaming answer; the server keeps it as INTERRUPTED. Settles at once here; the conversation's next turn
 *  is sent once the server stored it. */
export function stopTurn(conversation: string) {
  const entry = live.get(conversation);
  if (entry) put({ ...entry, turn: endTurn(entry.turn, "interrupted") });
  controllers.get(conversation)?.abort();
  emit();
}

/** Drop a turn that will never be shown (its new chat could not be created): stopped and forgotten at once. */
export function discardTurn(conversation: string) {
  const entry = live.get(conversation);
  controllers.get(conversation)?.abort();
  if (entry) release(conversation, entry.id);
  emit();
}

/** Drop a refused turn's leftover (after Retry or when a new question replaces it). */
export function dismissTurn(conversation: string) {
  const entry = live.get(conversation);
  if (entry && entry.turn.status !== "streaming") {
    release(conversation, entry.id);
    emit();
  }
}

/**
 * Assistant API (`openapi.yaml` tag Assistant, conversation_loop.md):
 * conversations, messages, feedback, the workspace assistant settings
 * and the `:converse` SSE stream. Path params are bare IDs; bodies carry full
 * resource names.
 */

import type { QueryClient } from "@tanstack/react-query";

import { chatText } from "@/i18n/messages/chat";
import { api, ApiError, ApiUnreachableError, call, rawFetch, requestId, type Schema } from "@/lib/api/client";
import { SseDecoder, parseFrame, type SseFrame } from "@/lib/api/sse";
import { textOf } from "@/lib/i18n";

import { emptyTurn, endTurn, isTerminalEvent, reduceTurn, type StreamEvent, type Turn } from "./turn.ts";

export type Conversation = Schema<"Conversation">;
export type Message = Schema<"Message">;
export type Assistant = Schema<"WorkspaceAssistant">;
export type ConversationScope = Schema<"ConversationScope">;
export type FeedbackRating = Schema<"SubmitMessageFeedbackRequest">["rating"];

/** Query keys; every key starts with the workspace ID (Projects' sidebar shares the `conversations` prefix). */
export const chatKeys = {
  conversations: (ws: string) => [ws, "conversations"] as const,
  conversation: (ws: string, id: string) => [ws, "conversations", "one", id] as const,
  messages: (ws: string, id: string) => [ws, "conversations", "messages", id] as const,
  assistant: (ws: string) => [ws, "assistant"] as const,
};

/** Refresh the conversation lists (sidebar, Projects, search) after a turn or a new chat, never a thread's own
 *  conversation or messages: those are written from the stream, and a read of them is not needed to show it. */
export function invalidateConversationLists(queryClient: QueryClient, ws: string) {
  return queryClient.invalidateQueries({ queryKey: chatKeys.conversations(ws), predicate: (q) => q.queryKey[2] !== "one" && q.queryKey[2] !== "messages", refetchType: "active" });
}

export function getAssistant(workspace: string): Promise<Assistant> {
  return call(api.GET("/api/v1/workspaces/{workspace}/assistant", { params: { path: { workspace } } }));
}

/* ═══════════════ Conversations ═══════════════ */

/** A conversation ID chosen by the client (`conversationId`, AIP-133), shaped like the server's own. */
export function newConversationId(): string {
  return `r${crypto.randomUUID().replaceAll("-", "")}`;
}

/** Conversations being created right now, by ID: reads of one wait for its creation (a new chat opens before it exists). */
const creating = new Map<string, Promise<unknown>>();

/** `id` is being created by `creation`; reads of it wait until it settles, either way. */
export function trackCreation(id: string, creation: Promise<unknown>) {
  const settled = creation.then(
    () => undefined,
    () => undefined,
  );
  creating.set(id, settled);
  void settled.then(() => {
    if (creating.get(id) === settled) creating.delete(id);
  });
}

/** CreateConversation; `mode` (an assistant mode's key, immutable) is omitted for the server's default. */
export function createConversation(workspace: string, body: Pick<Conversation, "displayName" | "scope" | "mode">, conversationId?: string): Promise<Conversation> {
  return call(
    api.POST("/api/v1/workspaces/{workspace}/conversations", {
      params: { path: { workspace }, query: { requestId: requestId(), ...(conversationId ? { conversationId } : {}) } },
      body,
    }),
  );
}

export async function getConversation(workspace: string, conversation: string): Promise<Conversation> {
  await creating.get(conversation);
  return call(api.GET("/api/v1/workspaces/{workspace}/conversations/{conversation}", { params: { path: { workspace, conversation } } }));
}

export function updateConversation(workspace: string, conversation: string, patch: Conversation, updateMask: readonly string[]): Promise<Conversation> {
  return call(
    api.PATCH("/api/v1/workspaces/{workspace}/conversations/{conversation}", {
      params: { path: { workspace, conversation }, query: { updateMask: updateMask.join(",") } },
      body: patch,
    }),
  );
}

/* ═══════════════ Messages ═══════════════ */

/** How many messages a thread shows: the newest page (100 turns); the thread has no control to load older ones. */
const THREAD_MESSAGES = 200;

/** The conversation's newest {@link THREAD_MESSAGES} messages (one ListMessages page), in conversation order. */
export async function listMessages(workspace: string, conversation: string): Promise<Message[]> {
  await creating.get(conversation);
  const page = await call(
    api.GET("/api/v1/workspaces/{workspace}/conversations/{conversation}/messages", {
      params: { path: { workspace, conversation }, query: { pageSize: THREAD_MESSAGES, orderBy: "createTime desc" } },
    }),
  );
  return (page.messages ?? []).reverse();
}

export function submitFeedback(
  workspace: string,
  conversation: string,
  message: string,
  body: { rating: FeedbackRating; reason?: string; comment?: string },
): Promise<Message> {
  return call(
    api.POST("/api/v1/workspaces/{workspace}/conversations/{conversation}/messages/{message}:submitFeedback", {
      params: { path: { workspace, conversation, message } },
      body,
    }),
  );
}

/* ═══════════════ Converse (SSE) ═══════════════ */

export interface ConverseRequest {
  message: string;
  /** DOCUMENT item names. */
  attachments?: string[];
  /** A user message name: it and every later message are superseded by this turn. */
  replaceFromMessage?: string;
  /** An artifact of this conversation the message asks to change: the assistant writes its next version. */
  editArtifact?: string;
  /** The question's ID, chosen here: the stored user message keeps it (and a resent turn is refused). */
  clientMessageId?: string;
}

export interface ConverseOptions {
  signal?: AbortSignal;
  /** The folded turn after every event. */
  onTurn?: (turn: Turn) => void;
}

/** The server sends a comment frame after 15 s without an event (conversation_loop.md): this long without a byte
 *  means the connection is gone even if it was never closed (a sleeping laptop, a dropped network). */
const STALL_MS = 45_000;

/** A reply whose connection broke is asked for again after these waits (about a minute in all); reading any of it
 *  starts them over. */
const RESUME_DELAYS = [0, 1000, 2000, 4000, 8000, 15_000, 30_000];

interface Reply {
  workspace: string;
  conversation: string;
  /** ID of the user message being answered. */
  question: string;
}

const messagePath = ({ workspace, conversation, question }: Reply) => `/api/v1/workspaces/${workspace}/conversations/${conversation}/messages/${question}`;

/** WatchMessage: the reply's events after `after`, then the live ones. */
function watchMessage(reply: Reply, after: number): Promise<Response> {
  return rawFetch(`${messagePath(reply)}:watch?afterSequence=${after}`, { headers: { Accept: "text/event-stream" } });
}

/** InterruptMessage: resolves once the partial answer is stored. Closing the stream stops nothing. */
async function interruptMessage(reply: Reply): Promise<void> {
  await rawFetch(`${messagePath(reply)}:interrupt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

/** Whether asking again may still reach the reply: the server didn't answer, or answered that it can't right now. */
const mayReturn = (error: unknown) => error instanceof ApiUnreachableError || (error instanceof ApiError && error.status >= 500);

/** Read one connection's events until it ends, however it ends. */
async function readEvents(response: Response, signal: AbortSignal | undefined, onEvents: (events: StreamEvent[]) => boolean): Promise<void> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new SseDecoder();
  const close = () => void reader.cancel().catch(() => undefined);
  const events = (frames: SseFrame[]) => frames.flatMap((frame) => parseFrame<StreamEvent>(frame) ?? []);
  let lastByte = Date.now();
  const watchdog = setInterval(() => {
    if (Date.now() - lastByte > STALL_MS) close();
  }, STALL_MS / 3);
  signal?.addEventListener("abort", close);
  if (signal?.aborted) close();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      lastByte = Date.now();
      if (!onEvents(events(done ? decoder.end() : decoder.push(value)))) return close();
      if (done) return;
    }
  } catch {
    // The connection broke: the caller asks for the rest.
  } finally {
    clearInterval(watchdog);
    signal?.removeEventListener("abort", close);
  }
}

/**
 * Fold a reply to its end. The turn runs on the server whatever happens here (conversation_loop.md "A turn runs on its
 * own"), so a connection that breaks is picked up where it stopped; only aborting (Stop) interrupts it. Without a
 * `first` connection the reply is looked for, and one that isn't being written throws. Resolves with the settled turn.
 */
async function readReply(reply: Reply, first: Response | null, { signal, onTurn }: ConverseOptions, startedAt?: number): Promise<Turn> {
  let turn = emptyTurn(startedAt);
  let read = 0;
  let tries = 0;
  const settle = (ended: Turn) => {
    turn = ended;
    onTurn?.(turn);
    return turn;
  };
  onTurn?.(turn);
  for (let response: Response | null = first; ; ) {
    if (response)
      await readEvents(response, signal, (events) => {
        for (const event of events) {
          turn = reduceTurn(turn, event);
          read = (event as { sequence_number?: number }).sequence_number ?? read;
          tries = 0;
          if (isTerminalEvent(event)) break;
        }
        if (events.length) onTurn?.(turn);
        return turn.status === "streaming";
      });
    if (turn.status !== "streaming") return turn;
    if (signal?.aborted) {
      await interruptMessage(reply).catch(() => undefined);
      return settle(endTurn(turn, "interrupted"));
    }
    const delay = RESUME_DELAYS[tries++];
    if (delay === undefined) return settle(endTurn(turn, "failed", textOf(chatText).ended.cutShort));
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      response = await watchMessage(reply, read);
    } catch (error) {
      if (!mayReturn(error)) {
        if (!first && !read) throw error;
        return settle(endTurn(turn, "failed", textOf(chatText).ended.cutShort));
      }
      response = null;
    }
  }
}

/**
 * Send one turn and stream the reply. Resolves with the settled turn: aborting (Stop) interrupts it on the server and
 * resolves it `interrupted` once the partial answer is stored. Throws `ApiError` when the request is refused before
 * streaming.
 */
export async function converse(workspace: string, conversation: string, request: ConverseRequest & { clientMessageId: string }, options: ConverseOptions = {}): Promise<Turn> {
  const response = await rawFetch(`/api/v1/workspaces/${workspace}/conversations/${conversation}:converse`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(request),
  });
  return readReply({ workspace, conversation, question: request.clientMessageId }, response, options);
}

/**
 * Follow a reply that is being written: the page was reloaded, or the question was asked in another tab or on another
 * device. Throws `ApiError` (`TURN_NOT_RUNNING`) when it isn't.
 */
export function followReply(reply: Reply, startedAt: number, options: ConverseOptions = {}): Promise<Turn> {
  return readReply(reply, null, options, startedAt);
}

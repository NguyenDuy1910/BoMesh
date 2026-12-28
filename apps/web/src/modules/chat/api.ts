/**
 * Assistant API (`openapi.yaml` tag Assistant, conversation_loop.md):
 * conversations, messages, feedback, the workspace assistant settings
 * and the `:converse` SSE stream. Path params are bare IDs; bodies carry full
 * resource names.
 */

import type { QueryClient } from "@tanstack/react-query";

import { chatText } from "@/i18n/messages/chat";
import { api, call, rawFetch, requestId, type Schema } from "@/lib/api/client";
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

/** Matches the share picker reads: it shows five, after leaving out you and the people already added. */
const MEMBER_CANDIDATES = 10;

/** Active members whose name or email contains `q` (ListMembers, case-insensitive), by name. */
export async function listMemberCandidates(workspace: string, q: string): Promise<Schema<"Member">[]> {
  const term = JSON.stringify(`*${q}*`);
  const page = await call(
    api.GET("/api/v1/workspaces/{workspace}/members", {
      params: { path: { workspace }, query: { filter: `state = ACTIVE AND (displayName = ${term} OR email = ${term})`, orderBy: "displayName", pageSize: MEMBER_CANDIDATES } },
    }),
  );
  return page.members ?? [];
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

/**
 * Send one turn and stream the reply. Resolves with the settled turn: aborting
 * (Stop) resolves it `interrupted` — the server stores the partial answer as
 * INTERRUPTED. Throws `ApiError` when the request is refused before streaming.
 */
export async function converse(workspace: string, conversation: string, request: ConverseRequest, options: ConverseOptions = {}): Promise<Turn> {
  const { signal, onTurn } = options;
  const response = await rawFetch(`/api/v1/workspaces/${workspace}/conversations/${conversation}:converse`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(request),
    signal,
  });
  let turn = emptyTurn();
  onTurn?.(turn);
  if (!response.body) return endTurn(turn, "failed", textOf(chatText).ended.failed);

  const reader = response.body.getReader();
  const decoder = new SseDecoder();
  const apply = (frames: SseFrame[]) => {
    for (const frame of frames) {
      const event = parseFrame<StreamEvent>(frame);
      if (!event) continue;
      turn = reduceTurn(turn, event);
      if (isTerminalEvent(event)) break;
    }
    onTurn?.(turn);
  };
  // A stalled connection is cancelled: the pending read then ends and the turn settles as cut short.
  let lastByte = Date.now();
  const watchdog = setInterval(() => {
    if (Date.now() - lastByte > STALL_MS) void reader.cancel().catch(() => undefined);
  }, STALL_MS / 3);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      lastByte = Date.now();
      if (done) {
        apply(decoder.end());
        break;
      }
      apply(decoder.push(value));
      if (turn.status !== "streaming") {
        void reader.cancel().catch(() => undefined);
        break;
      }
    }
  } catch (error) {
    turn = signal?.aborted ? endTurn(turn, "interrupted") : endTurn(turn, "failed", error instanceof Error && error.message ? error.message : textOf(chatText).ended.cutShort);
    onTurn?.(turn);
    return turn;
  } finally {
    clearInterval(watchdog);
  }
  if (turn.status === "streaming") {
    turn = endTurn(turn, signal?.aborted ? "interrupted" : "failed", signal?.aborted ? undefined : textOf(chatText).ended.cutShort);
    onTurn?.(turn);
  }
  return turn;
}

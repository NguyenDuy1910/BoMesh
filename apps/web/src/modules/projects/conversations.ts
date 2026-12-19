"use client";

import { api, call, resourceId, type Schema } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";

/** Conversation API used by the conversation lists (the sidebar's Recent, project pages, the thread's ⋯ menu). */

export type Conversation = Schema<"Conversation">;

/** One page of the caller's conversations, most recently active first; `more` says whether older ones remain. */
export interface ConversationPage {
  conversations: Conversation[];
  more: boolean;
}

/** The caller's `count` most recently active conversations (one ListConversations page), optionally filtered (AIP-160). */
export async function listRecentConversations(workspace: string, count: number, filter?: string): Promise<ConversationPage> {
  const page = await call(
    api.GET("/api/v1/workspaces/{workspace}/conversations", {
      params: { path: { workspace }, query: { pageSize: count, orderBy: "lastMessageTime desc", ...(filter ? { filter } : {}) } },
    }),
  );
  return { conversations: page.conversations ?? [], more: Boolean(page.nextPageToken) };
}

/** Names per batch read: `name = "…"` terms stay under the server's 4096-character filter limit. */
const BATCH_NAMES = 35;

/** Conversations by name, one ListConversations call per {@link BATCH_NAMES} names; ones the caller can't read are absent. */
export async function batchGetConversations(workspace: string, names: readonly string[]): Promise<Conversation[]> {
  const unique = [...new Set(names.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += BATCH_NAMES) chunks.push(unique.slice(i, i + BATCH_NAMES));
  const pages = await Promise.all(
    chunks.map((chunk) =>
      call(
        api.GET("/api/v1/workspaces/{workspace}/conversations", {
          params: { path: { workspace }, query: { filter: chunk.map((n) => `name = ${JSON.stringify(n)}`).join(" OR "), pageSize: chunk.length } },
        }),
      ),
    ),
  );
  return pages.flatMap((page) => page.conversations ?? []);
}

/** UpdateConversation with an explicit field mask. */
export function updateConversation(
  workspace: string,
  conversation: string,
  patch: Conversation,
  updateMask: readonly string[],
): Promise<Conversation> {
  return call(
    api.PATCH("/api/v1/workspaces/{workspace}/conversations/{conversation}", {
      params: {
        path: { workspace, conversation: resourceId(conversation) },
        query: { updateMask: updateMask.join(",") },
      },
      body: patch,
    }),
  );
}

/** Soft delete (DeleteConversation); `undeleteConversation` restores it within the retention window. */
export function deleteConversation(
  workspace: string,
  conversation: string,
): Promise<Conversation> {
  return call(
    api.DELETE("/api/v1/workspaces/{workspace}/conversations/{conversation}", {
      params: { path: { workspace, conversation: resourceId(conversation) } },
    }),
  );
}

export function undeleteConversation(
  workspace: string,
  conversation: string,
): Promise<Conversation> {
  return call(
    api.POST(
      "/api/v1/workspaces/{workspace}/conversations/{conversation}:undelete",
      {
        params: { path: { workspace, conversation: resourceId(conversation) } },
        body: {},
      },
    ),
  );
}

/** Title shown for a conversation (server `displayName`; untitled ones read "New chat"). */
export function conversationTitle(conversation: Conversation): string {
  return conversation.displayName?.trim() || textOf().nav.newChat;
}

/** When the conversation was last active: last message, else creation. */
export function conversationTime(conversation: Conversation): number {
  return (
    Date.parse(
      conversation.lastMessageTime ||
        conversation.createTime ||
        "",
    ) || 0
  );
}

/**
 * First readable line of an answer for list previews (preview `lastLine`), from the server's
 * `lastAnswerSnippet`: markdown and citation markers removed, a code block cut off by the
 * snippet dropped, a trailing colon dropped.
 */
export function answerFirstLine(markdown: string | undefined): string {
  if (!markdown) return "";
  const line =
    markdown
      .replace(/```[\s\S]*?(```|$)/g, "")
      .split("\n")
      .map((l) =>
        l
          .replace(/\[\d{1,3}\]/g, "")
          .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
          .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "")
          .replace(/[*_`~|]/g, "")
          .trim(),
      )
      .find((l) => l && !/^-{3,}$/.test(l)) ?? "";
  return line.replace(/:\s*$/, "");
}

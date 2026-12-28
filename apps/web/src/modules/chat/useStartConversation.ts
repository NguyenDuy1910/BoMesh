"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { toast } from "@/components/ui/Toast";
import { chatText } from "@/i18n/messages/chat";
import { errorMessage } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { attachConversationToProject } from "@/modules/projects";

import { chatKeys, createConversation, invalidateConversationLists, newConversationId, trackCreation, type Conversation, type ConversationScope } from "./api";
import { makeTitle } from "./citations";
import { setDraft } from "./components/Composer";
import { discardTurn, sendTurn, stopTurn, streamingConversation, type SentFile } from "./runtime";

export interface StartConversation {
  question: string;
  /** The assistant mode's key (Conversation.mode); omitted: the server's default. */
  mode?: string | null;
  scope?: ConversationScope;
  /** DOCUMENT item names attached to the first question. */
  attachments?: string[];
  files?: SentFile[];
  /** Project id the new conversation is filed in. */
  project?: string | null;
  /** Stop an answer still streaming elsewhere instead of refusing (URL entry, preview `chat-ask`). */
  replaceRunning?: boolean;
  /** Shows the conversation in place (a side panel) instead of going to its page; null when it couldn't be created. */
  open?: (conversation: string | null) => void;
}

/**
 * Start a conversation (preview `start()`), in any mode: the thread opens at once on a conversation ID chosen here,
 * with the question on screen, while CreateConversation (with the mode, the scope and a title from the question) and
 * filing it in a project run; the turn is sent once they settle (conversation_loop.md "One identity from send to
 * stored"). If the conversation can't be created the question goes back to New chat's composer. Resolves false when
 * nothing was started.
 */
export function useStartConversation() {
  const { id: workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const start = useCallback(
    async ({ question, mode, scope = {}, attachments = [], files = [], project, replaceRunning, open }: StartConversation): Promise<boolean> => {
      const running = streamingConversation();
      if (running) {
        if (!replaceRunning) {
          toast(textOf(chatText).thread.waitForOther, { tone: "accent" });
          return false;
        }
        stopTurn(running);
      }
      const clean: ConversationScope = {
        ...(scope.collections?.length ? { collections: scope.collections } : {}),
        ...(scope.spaces?.length ? { spaces: scope.spaces } : {}),
        ...(scope.documents?.length ? { documents: scope.documents } : {}),
      };
      const id = newConversationId();
      const displayName = makeTitle(question);
      const placeholder: Conversation = { name: `workspaces/${workspace}/conversations/${id}`, displayName, scope: clean, ...(mode ? { mode } : {}) };
      queryClient.setQueryData(chatKeys.conversation(workspace, id), placeholder);
      queryClient.setQueryData(chatKeys.messages(workspace, id), []);
      setPending(true);
      const created = (async () => {
        const conversation = await createConversation(workspace, { displayName, scope: clean, ...(mode ? { mode } : {}) }, id);
        queryClient.setQueryData(chatKeys.conversation(workspace, id), conversation);
        if (project) await attachConversationToProject(workspace, conversation.name ?? id, project).catch(() => undefined);
        void invalidateConversationLists(queryClient, workspace);
      })();
      trackCreation(id, created);
      sendTurn(queryClient, { workspace, conversation: id, message: question, attachments, files, before: created });
      if (open) open(id);
      else router.push(`/chat/${id}`);
      created
        .catch((error: unknown) => {
          discardTurn(id);
          queryClient.removeQueries({ queryKey: chatKeys.conversation(workspace, id) });
          queryClient.removeQueries({ queryKey: chatKeys.messages(workspace, id) });
          if (open) open(null);
          else {
            setDraft("new", question);
            router.replace("/chat");
          }
          toast(errorMessage(error), { tone: "danger" });
        })
        .finally(() => setPending(false));
      return true;
    },
    [workspace, queryClient, router],
  );

  return { start, pending };
}

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useLayoutEffect } from "react";

import { useWorkspace } from "@/lib/workspace";
import { invalidateArtifact } from "@/modules/artifacts";

import { chatKeys, type Message } from "./api";
import { rejoinTurn } from "./runtime";
import type { Turn } from "./turn";

/**
 * After a turn, read every work of its conversation again: the turn may have started a change of work it doesn't name
 * (`revise_artifact` on work an earlier answer made), so its cards show the change and poll until it lands.
 */
export function readWorkAgain(queryClient: QueryClient, workspace: string, conversation: string, turn: Turn) {
  const stored = queryClient.getQueryData<Message[]>(chatKeys.messages(workspace, conversation)) ?? [];
  for (const a of new Set([...turn.artifacts, ...stored.flatMap((m) => m.artifacts ?? [])])) void invalidateArtifact(queryClient, workspace, a);
}

/** Opening a conversation whose last question has no answer yet shows that answer being written, if it is. */
export function useRejoin(conversation: string | undefined, messages: readonly Message[] | undefined) {
  const { id: workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const last = messages?.at(-1);
  // Before the paint: the thread never shows the question as unanswered first.
  useLayoutEffect(() => {
    if (conversation && last?.role === "USER") rejoinTurn(queryClient, { workspace, conversation, question: last, onSettled: (turn) => readWorkAgain(queryClient, workspace, conversation, turn) });
  }, [queryClient, workspace, conversation, last]);
}

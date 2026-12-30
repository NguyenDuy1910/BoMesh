"use client";

import { useQuery } from "@tanstack/react-query";

import { useWorkspace } from "@/lib/workspace";

import { chatKeys, getConversation, listMessages } from "./api";
import { isDefaultMode, modeForKind, modeHref, type AssistantMode, type ModeLink } from "./newChat";

/** The published assistant: welcome message, starters and modes (a visitor's reduced form), read and kept with the workspace
 *  context, so New chat's heading is final at the first paint and nothing reads it twice. */
export function useAssistant() {
  const { assistant } = useWorkspace();
  return { data: assistant ?? undefined, isPending: assistant === undefined };
}

const NO_MODES: readonly AssistantMode[] = [];

/** The assistant modes the workspace offers now (`WorkspaceAssistant.modes`, in order; the same for a visitor), and
 *  whether the list is still unknown (no copy kept with the workspace context, the first read not back). */
export function useModes(): { modes: readonly AssistantMode[]; pending: boolean } {
  const assistant = useAssistant();
  return { modes: assistant.data?.modes ?? NO_MODES, pending: assistant.isPending };
}

/**
 * Links into New chat in the mode that makes work of a kind (`templateKind` QUIZ, DRAFT) or names a key: the function
 * answers null while no such mode is offered (its module or workflow off), so the caller shows no link.
 */
export function useModeHref(): (kindOrKey: string, link?: ModeLink) => string | null {
  const { modes } = useModes();
  return (kindOrKey, link) => {
    const mode = modeForKind(modes, kindOrKey) ?? modes.find((m) => m.key === kindOrKey);
    return mode ? modeHref(isDefaultMode(modes, mode.key) ? null : mode.key, link) : null;
  };
}

export function useConversation(conversation: string | undefined) {
  const { id, visitor } = useWorkspace();
  return useQuery({
    queryKey: chatKeys.conversation(id, conversation ?? ""),
    queryFn: () => getConversation(id, conversation!),
    enabled: !!conversation && !visitor,
    retry: false,
  });
}

export function useMessages(conversation: string | undefined) {
  const { id } = useWorkspace();
  return useQuery({
    queryKey: chatKeys.messages(id, conversation ?? ""),
    queryFn: () => listMessages(id, conversation!),
    enabled: !!conversation,
    retry: false,
    // Refetched only when a turn settles: a refetch mid-stream would show the stored question twice.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

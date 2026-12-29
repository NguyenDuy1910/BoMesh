"use client";

import { useQuery } from "@tanstack/react-query";

import { useWorkspace } from "@/lib/workspace";

import { chatKeys, getAssistant, getConversation, listMessages } from "./api";
import { isDefaultMode, modeForKind, modeHref, type AssistantMode, type ModeLink } from "./newChat";

/** The published assistant: welcome message and starters (readable by every member). Publishing writes it into the cache.
 *  A visitor reads its reduced form (welcome message, every-role starters, modes), kept apart from the member's. It starts from
 *  the copy kept with the workspace context (so New chat's heading is final at the first paint) and is read again at once. */
export function useAssistant() {
  const { id, visitor, assistant } = useWorkspace();
  return useQuery({
    queryKey: visitor ? [...chatKeys.assistant(id), "visitor"] : chatKeys.assistant(id),
    queryFn: () => getAssistant(id),
    staleTime: 10 * 60_000,
    initialData: assistant ?? undefined,
    initialDataUpdatedAt: 0,
  });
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

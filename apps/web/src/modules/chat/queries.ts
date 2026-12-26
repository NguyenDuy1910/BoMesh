"use client";

import { useQuery } from "@tanstack/react-query";

import { chatText } from "@/i18n/messages/chat";
import { useMessages as useCatalogMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useMemberNames } from "@/modules/knowledge/queries";

import { memberName } from "@/modules/shares/api";
import { useLiveShares } from "@/modules/shares/queries";

import { chatKeys, getAssistant, getConversation, listMemberCandidates, listMessages } from "./api";

/** The published assistant: welcome message and starters (readable by every member). Publishing writes it into the cache.
 *  A visitor reads its reduced form (welcome message, every-role starters), kept apart from the member's. It starts from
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

/** Active members matching the share people picker's search (one small ListMembers page; none until something is typed). */
export function useMemberCandidates(q: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({ queryKey: [id, "members", "shareCandidates", q], queryFn: () => listMemberCandidates(id, q), enabled: enabled && !!q, staleTime: 60_000 });
}

/** Your live share of a conversation (one at most; Share / Update sharing replaces it). */
export function useMyConversationShare(conversation: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { id, memberId } = useWorkspace();
  const shares = useLiveShares(`workspaces/${id}/conversations/${conversation}`, "SHARE", { enabled: enabled && !!memberId });
  const me = memberId ? memberName(id, memberId) : "";
  return { share: shares.data?.find((s) => s.creator === me) ?? null, isPending: enabled && !!memberId && shares.isPending };
}

/** "Shared with Lan and Minh" / "Anyone in {workspace} can open it" (preview `shareSummary`); empty when not shared. */
export function useShareSummary(conversation: string, { enabled = true }: { enabled?: boolean } = {}): string {
  const t = useCatalogMessages(chatText);
  const share = useMyConversationShare(conversation, { enabled }).share;
  const names = useMemberNames(share?.audience === "PEOPLE" ? (share.recipients ?? []) : []);
  const { workspace } = useWorkspace();
  if (!share) return "";
  if (share.audience !== "PEOPLE") return t.share.summaryAll({ name: workspace.displayName ?? t.common.workspace });
  return t.share.summaryPeople({ names: t.share.names((share.recipients ?? []).map((r) => names.get(r) || t.common.someone)) });
}

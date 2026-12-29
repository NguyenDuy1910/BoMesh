"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { listMyFiles } from "@/modules/knowledge/library/api";
import { usePinnedConversations, useRecentConversations } from "@/modules/projects";
import { useWorkCount } from "@/modules/work/queries";

/**
 * Whether the person has anything of their own here: a conversation, a piece of work or a file. New chat shows samples only
 * while they have none. Conversations are the sidebar's own read, so for almost everyone this costs nothing; work and files
 * are asked for (one row each) only when there is no conversation. "Yes" is remembered on this device, so New chat's first
 * paint is final for whoever already works here. `null`: not known yet.
 */
export function useOwnWork(): boolean | null {
  const { id, visitor, member } = useWorkspace();
  const user = useSession()?.user.name ?? "";
  const key = `bomesh.ownWork.${user}:${id}`;
  const pinned = usePinnedConversations();
  const recent = useRecentConversations();
  const conversations = (pinned.data?.conversations?.length ?? 0) + (recent.data?.conversations?.length ?? 0) > 0;
  const none = !visitor && !!pinned.data && !!recent.data && !conversations;
  const work = useWorkCount({ own: true, enabled: none });
  const personal = member?.personalCollection ?? "";
  const files = useQuery({
    queryKey: [id, "own-files"],
    queryFn: async () => ((await listMyFiles(id, personal, { search: "", pageSize: 1 })).items ?? []).length,
    enabled: none && !!personal,
    staleTime: 30_000,
  });
  const failed = pinned.isError || recent.isError || work.isError || files.isError;
  const known = conversations || (work.data ?? 0) > 0 || (files.data ?? 0) > 0 || (none && work.data === 0 && (!personal || files.data === 0) ? false : null);
  const own = visitor ? false : known;
  useEffect(() => {
    if (visitor || own === null) return;
    try {
      if (own) window.localStorage.setItem(key, "1");
      else window.localStorage.removeItem(key);
    } catch {
      // Storage unavailable: New chat asks again next time.
    }
  }, [visitor, own, key]);
  if (own !== null) return own;
  // A read that failed never turns New chat into a first visit.
  if (failed) return true;
  try {
    return window.localStorage.getItem(key) ? true : null;
  } catch {
    return null;
  }
}

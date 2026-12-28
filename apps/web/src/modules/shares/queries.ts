"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";

import { toast } from "@/components/ui";
import { sharesText } from "@/i18n/messages/shares";
import { errorMessage } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { listSharePage, memberName, shareFilter, shareKeys, workspaceShareOf, type Share } from "./api";
import { shareUrl } from "./model";

/** How many live shares of one target are read (invite links an admin made; your link to a conversation or piece of work). */
const LIVE_SHARES = 50;

/** Live shares of one target, of one kind (the invite links dialog, the Share dialog): one page, newest first. */
export function useLiveShares(target: string, kind: Share["kind"], { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  const filter = shareFilter({ target, kind, state: "ACTIVE" });
  return useQuery({ queryKey: shareKeys.list(id, filter), queryFn: () => listSharePage(id, filter, LIVE_SHARES), enabled });
}

/** Your live link to a conversation or a piece of work (`target`: its resource name; preview `X.shares.linkOf`). */
export function useMyShare(target: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { id, memberId } = useWorkspace();
  const on = enabled && !!memberId && !!target;
  const shares = useLiveShares(target, "SHARE", { enabled: on });
  const me = memberId ? memberName(id, memberId) : "";
  return { share: shares.data?.find((s) => s.creator === me) ?? null, isPending: on && shares.isPending };
}

/**
 * Copy link on a document, collection or space (preview `X.shares.copyShare`): a share of the target to the workspace,
 * made once and copied again after (`origin + uri`, never the API name). It grants nothing.
 */
export function useCopyShareLink() {
  const { id, memberId } = useWorkspace();
  return useCallback(
    async (target: string) => {
      try {
        const share = await workspaceShareOf(id, target, memberName(id, memberId ?? "me"));
        const url = shareUrl(window.location.origin, share.uri);
        if (!url) throw new Error(textOf(sharesText).copy.noAddress);
        await navigator.clipboard.writeText(url);
        toast(textOf(sharesText).copy.copied);
      } catch (error) {
        toast(error instanceof DOMException ? textOf(sharesText).copy.failed : errorMessage(error), { tone: "danger" });
      }
    },
    [id, memberId],
  );
}

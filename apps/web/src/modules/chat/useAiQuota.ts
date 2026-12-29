"use client";

import { useQuery } from "@tanstack/react-query";

import { api, call } from "@/lib/api/client";
import { useWorkspace } from "@/lib/workspace";

import { aiQuotaKey, aiQuotaOf, type AiQuota } from "./quota";

/** What the composer has to say of the caller's AI allowance; a visitor has none (no call). */
export function useAiQuota(): AiQuota | null {
  const { id, visitor } = useWorkspace();
  const query = useQuery({
    queryKey: aiQuotaKey(id),
    queryFn: () => call(api.GET("/api/v1/workspaces/{workspace}/members/{member}/aiQuota", { params: { path: { workspace: id, member: "me" } } })),
    enabled: !visitor,
    staleTime: 60_000,
    // At the limit sending is off: a raised limit or a new month turns it back on in a tab left open.
    refetchInterval: (q) => (q.state.data?.state === "LIMIT_REACHED" ? 60_000 : false),
    retry: false,
  });
  return aiQuotaOf(query.data);
}

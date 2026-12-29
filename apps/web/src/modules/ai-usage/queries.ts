"use client";

import { useQuery } from "@tanstack/react-query";

import { useTokenPages } from "@/lib/paging";
import { useWorkspace } from "@/lib/workspace";

import { browseMemberQuotas, getWorkspaceQuota, listAiProviders, summarizeAiUsage } from "./api";

export const aiUsageKeys = {
  workspace: (ws: string) => [ws, "ai-quota"] as const,
  members: (ws: string) => [ws, "ai-quota", "members"] as const,
  /** Every platform query starts with "platform". */
  summary: ["platform", "ai-usage"] as const,
  providers: ["platform", "ai-providers"] as const,
};

export function useWorkspaceQuota({ enabled = true }: { enabled?: boolean } = {}) {
  const { id, can } = useWorkspace();
  return useQuery({ queryKey: aiUsageKeys.workspace(id), queryFn: () => getWorkspaceQuota(id), enabled: enabled && can("workspaces.getAiQuota"), staleTime: 60_000 });
}

/** One server page of members, most used first. */
export function useMemberQuotas(filter: string, orderBy: string, pageSize: number) {
  const { id } = useWorkspace();
  return useTokenPages([...aiUsageKeys.members(id), filter, orderBy, pageSize], (pageToken) => browseMemberQuotas(id, { filter: filter || undefined, orderBy, pageSize, pageToken }), { staleTime: 30_000 });
}

export function useAiSummary() {
  return useQuery({ queryKey: aiUsageKeys.summary, queryFn: summarizeAiUsage, staleTime: 60_000 });
}

export function useAiProviders() {
  return useQuery({ queryKey: aiUsageKeys.providers, queryFn: listAiProviders, staleTime: 60_000 });
}

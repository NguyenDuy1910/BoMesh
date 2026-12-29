import type { QueryClient } from "@tanstack/react-query";

import { ApiError, type Schema } from "@/lib/api/client";
import { byReason } from "@/lib/errors";

/**
 * The caller's AI allowance this month (GetMemberAiQuota, database_architecture.md "AI usage and quotas"): silent until most
 * of it is used, then a line at the composer, then no sending until it starts again. Read once and again after every turn
 * (`refreshAiQuota`); a read that fails says nothing — the server still answers a turn over the limit with 429.
 */
export interface AiQuota {
  /** Whole percent of the limit nearest to being reached. */
  percent: number;
  /** Nothing left: sending is off. */
  out: boolean;
  /** Whose limit it is: their own, or the workspace's shared one. */
  shared: boolean;
  resetTime?: string;
}

const NEAR = 80;
export const aiQuotaKey = (ws: string) => [ws, "ai-quota", "me"] as const;

/** What the composer has to say, or null while there is nothing to say. */
export function aiQuotaOf(q: Schema<"MemberAiQuota"> | undefined): AiQuota | null {
  if (!q) return null;
  const out = q.state === "LIMIT_REACHED";
  const percent = q.usedPercent ?? 0;
  return out || percent >= NEAR ? { percent, out, shared: q.limitScope === "WORKSPACE", resetTime: q.resetTime } : null;
}

/** After something used the allowance, or was refused for it. */
export function refreshAiQuota(queryClient: QueryClient, ws: string) {
  void queryClient.invalidateQueries({ queryKey: aiQuotaKey(ws) });
}

/** Refused before it started because no AI allowance is left (the person's, the workspace's, or the provider's): what they
 *  typed goes back to the composer. */
export function isAiLimit(error: unknown): boolean {
  return error instanceof ApiError && !!aiLimitText(error.reason);
}

/** What such a reason says to the person; undefined for any other reason. */
export function aiLimitText(reason: string | undefined): string | undefined {
  return reason === "AI_LIMIT_REACHED" || reason === "AI_PROVIDER_LIMIT_REACHED" ? byReason(reason)?.message : undefined;
}

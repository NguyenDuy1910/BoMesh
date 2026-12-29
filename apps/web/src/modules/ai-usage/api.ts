/** AI use and limits (`api_design.md` "AI quota", "AiProvider"): tokens this month, limits, and what each provider's own API reports. */
import { api, call, resourceId, type Schema } from "@/lib/api/client";

export type WorkspaceAiQuota = Schema<"WorkspaceAiQuota">;
export type MemberAiQuota = Schema<"MemberAiQuota">;
export type AiPurposeUsage = Schema<"AiPurposeUsage">;
export type AiDailyUsage = Schema<"AiDailyUsage">;
export type AiProvider = Schema<"AiProvider">;
export type AiUsageSummary = Schema<"SummarizeAiUsageResponse">;
export type WorkspaceAiUsage = Schema<"WorkspaceAiUsage">;

export const getWorkspaceQuota = (workspace: string): Promise<WorkspaceAiQuota> =>
  call(api.GET("/api/v1/workspaces/{workspace}/aiQuota", { params: { path: { workspace } } }));

/** A limit: tokens a month, or null for none (of its own). The mask names the field, so leaving it out clears it. */
const limitOf = (tokens: number | null) => (tokens === null ? undefined : String(tokens));

export const setMemberDefault = (workspace: string, tokens: number | null): Promise<WorkspaceAiQuota> =>
  call(
    api.PATCH("/api/v1/workspaces/{workspace}/aiQuota", {
      params: { path: { workspace }, query: { updateMask: "memberMonthlyTokenLimit" } },
      body: { memberMonthlyTokenLimit: limitOf(tokens) },
    }),
  );

/** The workspace's own limit: platform admins only. */
export const setWorkspaceLimit = (workspace: string, tokens: number | null): Promise<WorkspaceAiQuota> =>
  call(
    api.PATCH("/api/v1/workspaces/{workspace}/aiQuota", {
      params: { path: { workspace }, query: { updateMask: "monthlyTokenLimit" } },
      body: { monthlyTokenLimit: limitOf(tokens) },
    }),
  );

export const setMemberLimit = (workspace: string, member: string, tokens: number | null): Promise<MemberAiQuota> =>
  call(
    api.PATCH("/api/v1/workspaces/{workspace}/members/{member}/aiQuota", {
      params: { path: { workspace, member: resourceId(member) }, query: { updateMask: "monthlyTokenLimit" } },
      body: { monthlyTokenLimit: limitOf(tokens) },
    }),
  );

export const browseMemberQuotas = (workspace: string, query: { filter?: string; orderBy?: string; pageSize: number; pageToken?: string }) =>
  call(api.GET("/api/v1/workspaces/{workspace}/members:listAiQuotas", { params: { path: { workspace }, query } }));

export const summarizeAiUsage = (): Promise<AiUsageSummary> => call(api.GET("/api/v1/workspaces:summarizeAiUsage"));

export const listAiProviders = async (): Promise<AiProvider[]> => (await call(api.GET("/api/v1/aiProviders"))).aiProviders ?? [];

export const refreshAiProvider = (name: string): Promise<AiProvider> =>
  call(api.POST("/api/v1/aiProviders/{aiProvider}:refresh", { params: { path: { aiProvider: resourceId(name) } }, body: {} }));

/**
 * The member's read model (`GetMemberHome`, api_design.md §9): starter prompts (New chat's suggestions), join time and counts
 * (Getting started, the welcome card), recent items (Ask about what you just read) and featured documents (popularity ranks).
 */

import { api, call, type Schema } from "@/lib/api/client";

export type MemberHome = Schema<"MemberHome">;

export const memberHomeKeys = {
  memberHome: (ws: string) => [ws, "memberHome"] as const,
};

export function getMemberHome(workspace: string): Promise<MemberHome> {
  return call(api.GET("/api/v1/workspaces/{workspace}/members/{member}/home", { params: { path: { workspace, member: "me" } } }));
}

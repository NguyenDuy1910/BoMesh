/**
 * Shares API (`openapi.yaml` tag Workspaces, `database_architecture.md` "Resource shares"): every URL BoMesh hands out.
 * A SHARE of a document, collection or space (`/s/{share}`) grants nothing; a SHARE of a conversation or a piece of work
 * (`/s/{token}`) shows its content by itself, to anyone or to the people invited by email; an INVITE grants a role in the
 * workspace, a space or a collection (`/s/{token}`, shown only in the CreateShare response). Path params are bare IDs.
 */

import { api, call, requestId, resourceId, type Schema } from "@/lib/api/client";

export type Share = Schema<"Share">;
export type ShareResolution = Schema<"ShareResolution">;
export type SharedContent = Schema<"SharedContent">;

/** Who can open a link that shows its content by itself. */
export type LinkAudience = "PUBLIC" | "INVITED";

/** `viewer`: whose answer it is (`users/{user}`, "" signed out) — signing in or out reads the link again. */
export const shareKeys = {
  all: (ws: string) => [ws, "shares"] as const,
  list: (ws: string, filter: string) => [ws, "shares", "list", filter] as const,
  resolve: (token: string, viewer: string) => ["shares", "resolve", token, viewer] as const,
  content: (token: string, viewer: string) => ["shares", "content", token, viewer] as const,
  file: (token: string, viewer: string, contentTime: string) => ["shares", "file", token, viewer, contentTime] as const,
};

/** AIP-160 filter: `target = "…" AND kind = SHARE AND state = ACTIVE AND creator = "…" AND audience = WORKSPACE`. */
export function shareFilter({ target, kind, state, creator, audience }: { target?: string; kind?: Share["kind"]; state?: Share["state"]; creator?: string; audience?: Share["audience"] }): string {
  return [target && `target = "${target}"`, kind && `kind = ${kind}`, state && `state = ${state}`, creator && `creator = "${creator}"`, audience && `audience = ${audience}`]
    .filter(Boolean)
    .join(" AND ");
}

/** One ListShares page: your shares, plus every share of a target whose access you manage. Newest first. */
export async function listSharePage(workspace: string, filter: string, pageSize: number): Promise<Share[]> {
  return (await call(api.GET("/api/v1/workspaces/{workspace}/shares", { params: { path: { workspace }, query: { filter, pageSize } } }))).shares ?? [];
}

export function createShare(workspace: string, body: Share): Promise<Share> {
  return call(api.POST("/api/v1/workspaces/{workspace}/shares", { params: { path: { workspace }, query: { requestId: requestId() } }, body }));
}

const shareIds = (name: string) => {
  const [, workspace, , share] = name.split("/");
  return { workspace, share };
};

/** UpdateShare: who can open a public or invited link. Its address and what it shows don't change. */
export function updateShareAudience(share: Share, audience: LinkAudience, invitedEmails: string[]): Promise<Share> {
  return call(
    api.PATCH("/api/v1/workspaces/{workspace}/shares/{share}", {
      params: { path: shareIds(share.name ?? ""), query: { updateMask: "audience,invitedEmails" } },
      body: { kind: share.kind, target: share.target, audience, ...(audience === "INVITED" ? { invitedEmails } : {}) },
    }),
  );
}

/** RefreshShare: a public or invited link shows the content as it is now; its address stays. */
export function refreshShare(name: string): Promise<Share> {
  return call(api.POST("/api/v1/workspaces/{workspace}/shares/{share}:refresh", { params: { path: shareIds(name) } }));
}

/** DeleteShare revokes (final): the URL stops working; grants made by accepted invites stay. */
export function deleteShare(name: string): Promise<Share> {
  return call(api.DELETE("/api/v1/workspaces/{workspace}/shares/{share}", { params: { path: shareIds(name) } }));
}

/** shares:resolve — what `/s/{token}` does for the caller, signed in or not; changes nothing. Unknown token → 404. */
export function resolveShare(token: string): Promise<ShareResolution> {
  return call(api.POST("/api/v1/shares:resolve", { body: { token } }));
}

/** shares:read — what a public or invited link shows, taken at `contentTime`. Works signed out. */
export function readSharedContent(token: string): Promise<SharedContent> {
  return call(api.POST("/api/v1/shares:read", { body: { token } }));
}

/** shares:readFile — the PDF of a shared report, draft or study guide. Works signed out. */
export function readSharedFile(token: string): Promise<Blob> {
  return call(api.POST("/api/v1/shares:readFile", { body: { token }, parseAs: "blob" }));
}

/** shares:accept — accept an invite; returns the resolution with the target now openable. */
export function acceptShare(token: string): Promise<ShareResolution> {
  return call(api.POST("/api/v1/shares:accept", { body: { token } }));
}

/** Your live share of a target to the whole workspace (Copy link reuses it), else a new one. */
export async function workspaceShareOf(workspace: string, target: string, creator: string): Promise<Share> {
  const [live] = await listSharePage(workspace, shareFilter({ target, kind: "SHARE", state: "ACTIVE", creator, audience: "WORKSPACE" }), 1);
  return live ?? createShare(workspace, { kind: "SHARE", target, audience: "WORKSPACE" });
}

export const workspaceTarget = (workspace: string) => `workspaces/${workspace}`;
export const memberName = (workspace: string, member: string) => `workspaces/${workspace}/members/${resourceId(member)}`;

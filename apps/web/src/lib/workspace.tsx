"use client";

import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";

import { api, call, listAll, resourceId, type Schema } from "@/lib/api/client";
import { LATER_PHASE_MODULES } from "@/lib/modules";
import { LANDING_PATH } from "@/lib/navigation";
import { getSession, useSession } from "@/lib/session";

/**
 * The active workspace (auth_contract.md "Workspace selection").
 *
 * Sessions carry no workspace: the client picks one from ListWorkspaces
 * (last used on this device, else `users/me/preferences.lastWorkspace`, else
 * the only membership) and names it in every request. Navigation is
 * presentation over TestWorkspaceIamPermissions; the API still authorizes
 * every request.
 */

/** Workspace permissions the shell and pages test once per workspace. */
export const WORKSPACE_PERMISSIONS = [
  "workspaces.getOverview",
  "workspaces.update",
  "workspaces.updateSettings",
  "workspaces.updateAssistant",
  "workspaces.archive",
  "workspaces.setIamPolicy",
  "contributions.review",
  "items.create",
  "items.update",
  "items.publish",
  "items.verify",
  "items.delete",
  "conceptSchemes.update",
  "conceptSchemes.publish",
  "concepts.create",
  "concepts.update",
  "concepts.delete",
  "conceptProposals.decide",
  "sources.list",
  "sources.create",
  "connections.list",
  "connections.create",
  "members.create",
  "members.delete",
  "roles.create",
  "groups.create",
  "auditEvents.list",
  "auditEvents.export",
  "knowledgeGaps.list",
  "spaces.create",
  "spaces.update",
  "requests.list",
  "artifacts.create",
  "contributions.create",
] as const;

export type WorkspacePermission = (typeof WORKSPACE_PERMISSIONS)[number];
export type WorkspaceModule = "spaces" | "work" | "requests";

export interface WorkspaceContextValue {
  /** The Workspace resource. */
  workspace: Schema<"Workspace">;
  /** Bare ID for path parameters: `{ workspace: id }`. */
  id: string;
  /** Resource name `workspaces/{id}`. */
  name: string;
  /** The caller's membership (`members/me`), with `personalCollection`. */
  member: Schema<"Member">;
  /** Bare member ID for `members/{member}` paths. */
  memberId: string;
  settings: Schema<"WorkspaceSettings"> | null;
  workspaces: Schema<"Workspace">[];
  can: (permission: WorkspacePermission) => boolean;
  hasModule: (module: WorkspaceModule) => boolean;
  /** Opens another workspace: discards workspace-scoped routes and caches. */
  switchTo: (workspaceId: string) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const activeKey = (user: string) => `bomesh.workspace.${resourceId(user)}`;

/**
 * The shell's last context on this device (workspace list, membership, settings, permissions; never documents), so a
 * reload draws the sidebar and header at once and only the page's own data loads. Always refetched on mount; dropped
 * when the session ends or switches account (`forgetShellContexts`), and ignored once another workspace is chosen.
 */
const CONTEXT_PREFIX = "bomesh.shellContext.";
const contextKey = (user: string) => `${CONTEXT_PREFIX}${resourceId(user)}`;

function keepShellContext(user: string, loaded: Loaded | null) {
  try {
    if (loaded) window.localStorage.setItem(contextKey(user), JSON.stringify(loaded));
    else window.localStorage.removeItem(contextKey(user));
  } catch {
    // Storage full or unavailable: the next reload just waits for the context, as before.
  }
}

function keptShellContext(user: string | undefined): Loaded | undefined {
  if (!user || typeof window === "undefined") return undefined;
  try {
    const kept = JSON.parse(window.localStorage.getItem(contextKey(user)) ?? "null") as Loaded | null;
    const remembered = window.localStorage.getItem(activeKey(user));
    return kept?.workspace?.name && resourceId(kept.workspace.name) === remembered ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** Drops every kept shell context (sign out, another account): nothing of a previous user is drawn on this device. */
export function forgetShellContexts() {
  for (const key of Object.keys(window.localStorage)) if (key.startsWith(CONTEXT_PREFIX)) window.localStorage.removeItem(key);
}

/** The workspace this device last opened for the signed-in user. */
export function rememberedWorkspace(): string | null {
  const session = getSession();
  return session ? window.localStorage.getItem(activeKey(session.user.name)) : null;
}

/** Records the choice locally and in `users/me/preferences.lastWorkspace`. */
export async function rememberWorkspace(workspaceId: string): Promise<void> {
  const session = getSession();
  if (!session) return;
  window.localStorage.setItem(activeKey(session.user.name), workspaceId);
  await call(
    api.PATCH("/api/v1/users/{user}/preferences", {
      params: { path: { user: "me" }, query: { updateMask: "lastWorkspace" } },
      body: { lastWorkspace: `workspaces/${workspaceId}` },
    }),
  ).catch(() => undefined);
}

/**
 * The caller's `users/me/preferences`: one cache entry per user, shared by workspace
 * resolution and the shell's preferences sync.
 */
export const preferencesQueryKey = ["users", "me", "preferences"] as const;

export function preferencesQuery(user: string | undefined) {
  return queryOptions({
    queryKey: [...preferencesQueryKey, user],
    queryFn: () => call(api.GET("/api/v1/users/{user}/preferences", { params: { path: { user: "me" } } })),
    staleTime: 5 * 60_000,
  });
}

export async function listMyWorkspaces(): Promise<Schema<"Workspace">[]> {
  return listAll(
    (pageToken) => call(api.GET("/api/v1/workspaces", { params: { query: { pageSize: 100, pageToken } } })),
    (page) => page.workspaces,
  );
}

/** Public workspaces the chooser offers to join: one page, by name. */
const PUBLIC_WORKSPACES = 50;

/**
 * ACTIVE public workspaces, readable by any signed-in user (ListWorkspaces `visibility = PUBLIC`): one page of
 * {@link PUBLIC_WORKSPACES} by name; with `code`, the one a join link `/w/{code}` names (none when it is private,
 * archived or unknown).
 */
export async function listPublicWorkspaces(code?: string): Promise<Schema<"Workspace">[]> {
  const filter = code === undefined ? "visibility = PUBLIC" : `visibility = PUBLIC AND code = ${JSON.stringify(code)}`;
  const page = await call(api.GET("/api/v1/workspaces", { params: { query: { filter, orderBy: "displayName", pageSize: code === undefined ? PUBLIC_WORKSPACES : 1 } } }));
  return page.workspaces ?? [];
}

/** JoinWorkspace: the caller becomes a member of a public workspace (`roles/workspaceMember`); returns their Member. */
export function joinWorkspace(workspace: string): Promise<Schema<"Member">> {
  return call(api.POST("/api/v1/workspaces/{workspace}:join", { params: { path: { workspace } }, body: {} }));
}

/** LeaveWorkspace: ends the caller's own membership; the last workspace admin can't (FAILED_PRECONDITION `LAST_ADMIN`). */
export async function leaveWorkspace(workspace: string): Promise<void> {
  await call(api.POST("/api/v1/workspaces/{workspace}:leave", { params: { path: { workspace } }, body: {} }));
}

/**
 * Resolves which workspace to open: remembered on this device, else the
 * server-side `lastWorkspace`, else the only one. `null` means "show the chooser".
 */
export async function resolveWorkspace(workspaces: Schema<"Workspace">[], queryClient: QueryClient): Promise<string | null> {
  const ids = new Set(workspaces.map((w) => resourceId(w.name)));
  const local = rememberedWorkspace();
  if (local && ids.has(local)) return local;
  const preferences = await queryClient.fetchQuery(preferencesQuery(getSession()?.user.name)).catch(() => null);
  const last = resourceId(preferences?.lastWorkspace);
  if (last && ids.has(last)) return last;
  return workspaces.length === 1 ? resourceId(workspaces[0].name) : null;
}

interface Loaded {
  workspaces: Schema<"Workspace">[];
  workspace: Schema<"Workspace">;
  member: Schema<"Member">;
  settings: Schema<"WorkspaceSettings"> | null;
  permissions: string[];
}

type Context = Pick<Loaded, "member" | "settings" | "permissions">;

/** The caller's membership, the workspace settings and the shell's permissions, in parallel. */
async function loadContext(workspace: string): Promise<Context> {
  const path = { workspace };
  const [member, settings, permissions] = await Promise.all([
    call(api.GET("/api/v1/workspaces/{workspace}/members/{member}", { params: { path: { ...path, member: "me" } } })),
    call(api.GET("/api/v1/workspaces/{workspace}/settings", { params: { path } })).catch(() => null),
    call(
      api.POST("/api/v1/workspaces/{workspace}:testIamPermissions", {
        params: { path },
        body: { permissions: [...WORKSPACE_PERMISSIONS] },
      }),
    ),
  ]);
  return { member, settings, permissions: permissions.permissions ?? [] };
}

/**
 * The workspace list and the chosen workspace's context. A workspace remembered on this
 * device is almost always still the choice, so its context loads alongside the list and is
 * used only once the list confirms the membership; otherwise (no longer a member, or none
 * remembered) the context of the resolved workspace loads after it. The API authorizes each call.
 */
async function loadWorkspace(queryClient: QueryClient): Promise<Loaded | null> {
  const user = getSession()!.user.name;
  const remembered = rememberedWorkspace();
  const listing = listMyWorkspaces();
  const early = remembered ? loadContext(remembered) : null;
  early?.catch(() => undefined);
  if (!remembered) void queryClient.prefetchQuery(preferencesQuery(user));
  const workspaces = await listing;
  const chosen = await resolveWorkspace(workspaces, queryClient);
  const workspace = workspaces.find((w) => resourceId(w.name) === chosen);
  if (!workspace || !chosen) {
    keepShellContext(user, null);
    return null;
  }
  const context = early && chosen === remembered ? await early : await loadContext(chosen);
  window.localStorage.setItem(activeKey(user), chosen);
  const loaded = { workspaces, workspace, ...context };
  keepShellContext(user, loaded);
  return loaded;
}

export const workspaceQueryKey = ["workspace-context"] as const;

/** Patches the cached workspace context in place (navigation and every page follow a change at once), then refetches it.
    `workspace` fields merge over the cached Workspace (e.g. only `logoUri` after a logo change). */
export function patchWorkspaceContext(qc: QueryClient, patch: { workspace?: Partial<Schema<"Workspace">>; settings?: Schema<"WorkspaceSettings"> }) {
  qc.setQueriesData<Loaded | null>({ queryKey: workspaceQueryKey }, (old) => {
    if (!old) return old;
    const workspace = patch.workspace ? { ...old.workspace, ...patch.workspace } : old.workspace;
    return {
      ...old,
      workspace,
      workspaces: old.workspaces.map((w) => (w.name === workspace.name ? workspace : w)),
      settings: patch.settings ?? old.settings,
    };
  });
  void qc.invalidateQueries({ queryKey: workspaceQueryKey });
}

/** Loads the active workspace; renders `fallback` states through the render props. */
export function WorkspaceProvider({
  children,
  loading,
  chooser,
  failed,
}: {
  children: ReactNode;
  loading: ReactNode;
  /** Rendered when no workspace is chosen yet (several memberships, or none). */
  chooser: ReactNode;
  failed: (error: unknown, retry: () => void) => ReactNode;
}) {
  const session = useSession();
  const router = useRouter();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...workspaceQueryKey, session?.user.name],
    queryFn: () => loadWorkspace(queryClient),
    enabled: Boolean(session),
    // A reload draws the shell from this device's last context and revalidates it at once (dated 0: always stale).
    initialData: () => keptShellContext(session?.user.name),
    initialDataUpdatedAt: 0,
    // Changes come through `patchWorkspaceContext` (settings, logo, workspace edits), so the context stays put meanwhile.
    staleTime: 10 * 60_000,
  });

  const switchTo = useCallback(
    (workspaceId: string) => {
      void rememberWorkspace(workspaceId).then(() => {
        queryClient.clear();
        router.push(LANDING_PATH);
      });
    },
    [queryClient, router],
  );

  const value = useMemo<WorkspaceContextValue | null>(() => {
    const data = query.data;
    if (!data) return null;
    const granted = new Set(data.permissions);
    const modules = data.settings?.modules ?? {};
    return {
      workspace: data.workspace,
      id: resourceId(data.workspace.name),
      name: data.workspace.name!,
      member: data.member,
      memberId: resourceId(data.member.name) || "me",
      settings: data.settings,
      workspaces: data.workspaces,
      can: (permission) => granted.has(permission),
      hasModule: (module) => !LATER_PHASE_MODULES[module] && Boolean(modules[module]),
      switchTo,
    };
  }, [query.data, switchTo]);

  if (query.isPending) return <>{loading}</>;
  if (query.isError) return <>{failed(query.error, () => void query.refetch())}</>;
  if (!value) return <>{chooser}</>;
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** The active workspace. Only valid inside the workspace shell. */
export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace() is used outside the workspace shell.");
  return value;
}

/** The active workspace when inside the shell, else null (platform console, auth pages). */
export function useOptionalWorkspace(): WorkspaceContextValue | null {
  return useContext(WorkspaceContext);
}

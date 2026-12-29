"use client";

import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";

import { api, ApiError, call, listAll, resourceId, type Schema } from "@/lib/api/client";
import { LATER_PHASE_MODULES } from "@/lib/modules";
import { LANDING_PATH } from "@/lib/navigation";
import { getSession, useSession, useSessionExpired } from "@/lib/session";

/**
 * The active workspace (auth_contract.md "Workspace selection", "Visitor preview").
 *
 * Sessions carry no workspace: the client picks one from ListWorkspaces
 * (last used on this device, else `users/me/preferences.lastWorkspace`, else
 * the only membership) and names it in every request. Signed out — or signed in
 * without membership in the workspace on screen, or in no workspace at all — the
 * caller is a *visitor* of an active public workspace (the one previewed on this
 * device, else the first of the public directory): its identity, reduced settings
 * and the predefined Member role's permissions, no membership. Navigation is
 * presentation over TestWorkspaceIamPermissions (a visitor: the Member role); the
 * API still authorizes every request.
 */

/** Workspace permissions the shell and pages test once per workspace. */
export const WORKSPACE_PERMISSIONS = [
  "workspaces.getOverview",
  "workspaces.update",
  "workspaces.updateSettings",
  "workspaces.getAiQuota",
  "workspaces.updateAiQuota",
  "members.updateAiQuota",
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

/** Whether there is anything for the caller under Requests (someone takes requests, or they have sent one) and Spaces (a
 *  space they can see). Their sidebar rows show only then. */
export interface WorkspaceOffers {
  requests: boolean;
  spaces: boolean;
}

export interface WorkspaceContextValue {
  /** The Workspace resource. */
  workspace: Schema<"Workspace">;
  /** Bare ID for path parameters: `{ workspace: id }`. */
  id: string;
  /** Resource name `workspaces/{id}`. */
  name: string;
  /** The caller's membership (`members/me`), with `personalCollection`; null for a visitor. */
  member: Schema<"Member"> | null;
  /** Bare member ID for `members/{member}` paths; null for a visitor. */
  memberId: string | null;
  settings: Schema<"WorkspaceSettings"> | null;
  /** The published assistant (welcome line, starters, capabilities; a visitor's reduced form), read and kept with the
   *  context so New chat's heading is final at the first paint. Null when it couldn't be read; undefined in a context
   *  kept before it was part of it. */
  assistant: Schema<"WorkspaceAssistant"> | null | undefined;
  /** The caller's own workspaces (none signed out). */
  workspaces: Schema<"Workspace">[];
  /** A visitor's switcher: the public workspaces they aren't in, in directory order (empty for a member). */
  publicWorkspaces: Schema<"Workspace">[];
  /** Signed out, or signed in without membership, previewing an ACTIVE PUBLIC workspace. */
  visitor: boolean;
  /** A visitor holds the predefined Member role's permissions: pages and buttons show as for a new member (display only). */
  can: (permission: WorkspacePermission) => boolean;
  /** A visitor never has Spaces. */
  hasModule: (module: WorkspaceModule) => boolean;
  offers: WorkspaceOffers;
  /** Opens another workspace (a public one not yours: previews it): discards workspace-scoped routes and caches. */
  switchTo: (workspaceId: string) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const activeKey = (user: string) => `bomesh.workspace.${resourceId(user)}`;

/**
 * The shell's last context on this device (workspace list, membership, settings, the published assistant, permissions;
 * never documents), so a reload draws the sidebar, the header and New chat's heading at once and only the page's own
 * data loads. Kept for whoever is on this device —
 * the signed-in user, or a visitor (`VISITOR`) — and for whichever workspace was on screen, their own or a previewed
 * public one. Always refetched on mount; dropped when the session ends or switches account (`forgetShellContexts`), and
 * ignored once another workspace is chosen.
 */
const CONTEXT_PREFIX = "bomesh.shellContext.";
const VISITOR = "visitor";
const contextKey = (user: string | undefined) => `${CONTEXT_PREFIX}${user ? resourceId(user) : VISITOR}`;

function keepShellContext(user: string | undefined, loaded: Loaded | null) {
  try {
    if (loaded) window.localStorage.setItem(contextKey(user), JSON.stringify(loaded));
    else window.localStorage.removeItem(contextKey(user));
  } catch {
    // Storage full or unavailable: the next reload just waits for the context, as before.
  }
}

function keptShellContext(user: string | undefined): Loaded | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    // The workspace that will open: a previewed public one, else the user's remembered one. A context kept for another
    // workspace would draw the wrong sidebar, so it is not used.
    const opening = previewedWorkspace() ?? (user ? window.localStorage.getItem(activeKey(user)) : null);
    const kept = JSON.parse(window.localStorage.getItem(contextKey(user)) ?? "null") as Loaded | null;
    return opening && kept?.workspace?.name && resourceId(kept.workspace.name) === opening ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** Drops every kept shell context and the previewed workspace (sign out, another account): nothing of a previous user is
 *  drawn on this device, and BoMesh opens where it opens for anyone signed out. */
export function forgetShellContexts() {
  for (const key of Object.keys(window.localStorage)) if (key.startsWith(CONTEXT_PREFIX)) window.localStorage.removeItem(key);
  forgetPreview();
}

/**
 * The public workspace this device previews without membership (preview `previewWorkspace`): chosen in the switcher or
 * opened by its address `/w/{code}`. Device-wide, signed in or out; dropped once the caller opens one of their own.
 */
const PREVIEW_KEY = "bomesh.previewWorkspace";

export function previewedWorkspace(): string | null {
  return typeof window === "undefined" ? null : window.localStorage.getItem(PREVIEW_KEY);
}

/** Shows a public workspace to a visitor (nothing is joined) the next time the workspace context loads. */
export function previewWorkspace(workspaceId: string): void {
  window.localStorage.setItem(PREVIEW_KEY, workspaceId);
}

function forgetPreview() {
  window.localStorage.removeItem(PREVIEW_KEY);
}

/** The workspace this device last opened for the signed-in user. */
export function rememberedWorkspace(): string | null {
  const session = getSession();
  return session ? window.localStorage.getItem(activeKey(session.user.name)) : null;
}

/** Records the choice locally and in `users/me/preferences.lastWorkspace`; a previewed workspace gives way to it. */
export async function rememberWorkspace(workspaceId: string): Promise<void> {
  forgetPreview();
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

/** The caller's own workspaces (`membership = ACTIVE`): a platform admin's role lists every workspace, none of them theirs. */
export async function listMyWorkspaces(): Promise<Schema<"Workspace">[]> {
  return listAll(
    (pageToken) => call(api.GET("/api/v1/workspaces", { params: { query: { filter: MEMBERSHIP, pageSize: 100, pageToken } } })),
    (page) => page.workspaces,
  );
}

/** ListWorkspaces filter: only workspaces the caller is an active member of. */
export const MEMBERSHIP = "membership = ACTIVE";

/** The public directory a switcher or chooser lists: one page. */
const PUBLIC_WORKSPACES = 50;

/**
 * ACTIVE public workspaces, readable by anyone, signed in or not (ListWorkspaces `visibility = PUBLIC`): one page of
 * {@link PUBLIC_WORKSPACES} in the server's default order (most members, then name; the first is where BoMesh
 * opens signed out); with `code`, the one a workspace address `/w/{code}` names (none when it is private, archived or
 * unknown).
 */
export async function listPublicWorkspaces(code?: string): Promise<Schema<"Workspace">[]> {
  const filter = code === undefined ? "visibility = PUBLIC" : `visibility = PUBLIC AND code = ${JSON.stringify(code)}`;
  const page = await call(api.GET("/api/v1/workspaces", { params: { query: { filter, pageSize: code === undefined ? PUBLIC_WORKSPACES : 1 } } }));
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
  /** Public workspaces not the caller's (a visitor's switcher); absent in contexts kept before visitors existed. */
  publicWorkspaces?: Schema<"Workspace">[];
  workspace: Schema<"Workspace">;
  member: Schema<"Member"> | null;
  settings: Schema<"WorkspaceSettings"> | null;
  /** Absent in contexts kept before the assistant was part of it. */
  assistant?: Schema<"WorkspaceAssistant"> | null;
  permissions: string[];
  /** Absent in contexts kept before it was part of them. */
  offers?: WorkspaceOffers;
  visitor?: boolean;
}

type Context = Pick<Loaded, "member" | "settings" | "assistant" | "permissions" | "offers">;

/** What isn't known is shown, as it always was. */
const ALL_OFFERS: WorkspaceOffers = { requests: true, spaces: true };
/** Spaces asked for their request types, a few at a time; with more spaces than this the workspace surely uses them. */
const OFFER_SPACES = 20;
const OFFER_BATCH = 5;

/**
 * What the workspace has under Requests and Spaces (`WorkspaceOffers`): read with the context, so the sidebar's rows are
 * final when they first show and kept with it afterwards. One ListSpaces page, then one-row ListRequestTypes reads until
 * the first space that takes requests. A module that is off has nothing; a read that fails leaves the rows where they are.
 */
async function loadOffers(workspace: string, user?: string): Promise<WorkspaceOffers> {
  const path = { workspace };
  /* A member's ID is their user ID (this filter takes no `me`). */
  const sent = async () =>
    !!user &&
    ((await call(api.GET("/api/v1/workspaces/{workspace}/requests", { params: { path, query: { filter: `requester = "workspaces/${workspace}/members/${resourceId(user)}"`, pageSize: 1 } } }))).requests?.length ?? 0) > 0;
  try {
    const spaces = (await call(api.GET("/api/v1/workspaces/{workspace}/spaces", { params: { path, query: { pageSize: OFFER_SPACES + 1 } } }))).spaces ?? [];
    if (!spaces.length) return { spaces: false, requests: await sent().catch(() => true) };
    if (spaces.length > OFFER_SPACES) return ALL_OFFERS;
    for (let i = 0; i < spaces.length; i += OFFER_BATCH) {
      const pages = await Promise.all(
        spaces.slice(i, i + OFFER_BATCH).map((s) =>
          call(api.GET("/api/v1/workspaces/{workspace}/spaces/{space}/requestTypes", { params: { path: { workspace, space: resourceId(s.name) }, query: { pageSize: 1 } } })),
        ),
      );
      if (pages.some((p) => p.requestTypes?.length)) return ALL_OFFERS;
    }
    return { spaces: true, requests: await sent() };
  } catch (error) {
    // A visitor who may not list them has nothing there until they join.
    if (!user) return { spaces: false, requests: false };
    // The rows of a module that is off are hidden by `hasModule`; anything else is not known.
    return error instanceof ApiError && error.reason === "MODULE_DISABLED" ? { spaces: true, requests: await sent().catch(() => true) } : ALL_OFFERS;
  }
}

/** The published assistant (readable by members and visitors alike); null when it can't be read. */
function loadAssistant(workspace: string): Promise<Schema<"WorkspaceAssistant"> | null> {
  return call(api.GET("/api/v1/workspaces/{workspace}/assistant", { params: { path: { workspace } } })).catch(() => null);
}

/** The caller's membership, the workspace settings, the published assistant and the shell's permissions, in parallel. */
async function loadContext(workspace: string): Promise<Context> {
  const path = { workspace };
  const [member, settings, assistant, permissions, offers] = await Promise.all([
    call(api.GET("/api/v1/workspaces/{workspace}/members/{member}", { params: { path: { ...path, member: "me" } } })),
    call(api.GET("/api/v1/workspaces/{workspace}/settings", { params: { path } })).catch(() => null),
    loadAssistant(workspace),
    call(
      api.POST("/api/v1/workspaces/{workspace}:testIamPermissions", {
        params: { path },
        body: { permissions: [...WORKSPACE_PERMISSIONS] },
      }),
    ),
    loadOffers(workspace, getSession()?.user.name),
  ]);
  return { member, settings, assistant, permissions: permissions.permissions ?? [], offers };
}

/** The predefined role a visitor is shown as (auth_contract.md "Visitor preview": GetPredefinedRole). */
const MEMBER_ROLE = "workspaceMember";

/**
 * A visitor's context (no members/me, no testIamPermissions): the public workspace `target` when it is still in the
 * directory — else, with `fallback`, the directory's first — with its identity, its settings reduced to modules and
 * branding, the assistant's reduced form and the Member role's permissions. Null when there is nothing to preview.
 */
async function loadVisitor(target: string | null, mine: Schema<"Workspace">[], fallback: boolean): Promise<Loaded | null> {
  const directory = await listPublicWorkspaces();
  const choice = directory.find((w) => resourceId(w.name) === target) ?? (fallback ? directory[0] : undefined);
  if (!choice) return null;
  const id = resourceId(choice.name);
  const path = { workspace: id };
  const [workspace, settings, assistant, role, offers] = await Promise.all([
    call(api.GET("/api/v1/workspaces/{workspace}", { params: { path } })),
    call(api.GET("/api/v1/workspaces/{workspace}/settings", { params: { path } })).catch(() => null),
    loadAssistant(id),
    call(api.GET("/api/v1/roles/{role}", { params: { path: { role: MEMBER_ROLE } } })),
    loadOffers(id),
  ]);
  previewWorkspace(id);
  const own = new Set(mine.map((w) => w.name));
  return {
    workspaces: mine,
    publicWorkspaces: directory.filter((w) => !own.has(w.name)),
    workspace,
    member: null,
    settings,
    assistant,
    permissions: role.includedPermissions ?? [],
    offers,
    visitor: true,
  };
}

/**
 * The workspace list and the chosen workspace's context. Signed out: a visitor of the previewed public workspace, else
 * the directory's first. Signed in: the previewed workspace — a member's own once they joined it, else as a visitor —;
 * otherwise their remembered workspace. A workspace remembered on this device is almost always still the choice, so its
 * context loads alongside the list and is used only once the list confirms the membership; otherwise (no longer a
 * member, or none remembered) the context of the resolved workspace loads after it. In no workspace at all: the first
 * public one, as a visitor. Null: choose (several memberships, none remembered; or nothing to preview). The API
 * authorizes each call.
 */
async function loadWorkspace(queryClient: QueryClient): Promise<Loaded | null> {
  const user = getSession()?.user.name;
  const loaded = await resolveWorkspaceContext(queryClient);
  // Whatever opened — the user's own workspace or a previewed public one — draws the next reload at once.
  keepShellContext(user, loaded);
  return loaded;
}

async function resolveWorkspaceContext(queryClient: QueryClient): Promise<Loaded | null> {
  const session = getSession();
  const preview = previewedWorkspace();
  if (!session) return loadVisitor(preview, [], true);
  const user = session.user.name;
  const remembered = rememberedWorkspace();
  const listing = listMyWorkspaces();
  const early = !preview && remembered ? loadContext(remembered) : null;
  early?.catch(() => undefined);
  if (!remembered) void queryClient.prefetchQuery(preferencesQuery(user));
  const workspaces = await listing;
  let chosen: string | null = null;
  if (preview && workspaces.some((w) => resourceId(w.name) === preview)) {
    // The previewed workspace is theirs now (joined, here or elsewhere): it opens as their own.
    chosen = preview;
    void rememberWorkspace(preview);
  } else if (preview) {
    const visitor = await loadVisitor(preview, workspaces, false);
    if (visitor) return visitor;
    forgetPreview();
  }
  chosen ??= await resolveWorkspace(workspaces, queryClient);
  const workspace = workspaces.find((w) => resourceId(w.name) === chosen);
  if (!workspace || !chosen) return workspaces.length ? null : loadVisitor(null, workspaces, true);
  const context = early && chosen === remembered ? await early : await loadContext(chosen);
  window.localStorage.setItem(activeKey(user), chosen);
  return { workspaces, workspace, ...context };
}

export const workspaceQueryKey = ["workspace-context"] as const;

/** Patches the cached workspace context in place (navigation and every page follow a change at once), then refetches it.
    `workspace` fields merge over the cached Workspace (e.g. only `logoUri` after a logo change). */
export function patchWorkspaceContext(
  qc: QueryClient,
  patch: { workspace?: Partial<Schema<"Workspace">>; settings?: Schema<"WorkspaceSettings">; assistant?: Schema<"WorkspaceAssistant"> },
) {
  qc.setQueriesData<Loaded | null>({ queryKey: workspaceQueryKey }, (old) => {
    if (!old) return old;
    const workspace = patch.workspace ? { ...old.workspace, ...patch.workspace } : old.workspace;
    return {
      ...old,
      workspace,
      workspaces: old.workspaces.map((w) => (w.name === workspace.name ? workspace : w)),
      settings: patch.settings ?? old.settings,
      assistant: patch.assistant ?? old.assistant,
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
  /** Rendered when there is no workspace to open (several memberships and none chosen; or nothing to preview). */
  chooser: ReactNode;
  failed: (error: unknown, retry: () => void) => ReactNode;
}) {
  const session = useSession();
  const expired = useSessionExpired();
  const user = session?.user.name;
  const router = useRouter();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...workspaceQueryKey, user ?? null],
    queryFn: () => loadWorkspace(queryClient),
    enabled: !expired,
    // A reload draws the shell from this device's last context and revalidates it at once (dated 0: always stale).
    initialData: () => keptShellContext(user),
    initialDataUpdatedAt: 0,
    // Signing in over a visitor's page keeps that page on screen while the signed-in context loads (not a workspace switch).
    placeholderData: (previous, previousQuery) => (previous?.visitor && previousQuery?.queryKey[1] !== (user ?? null) ? previous : undefined),
    // Changes come through `patchWorkspaceContext` (settings, logo, workspace edits), so the context stays put meanwhile.
    staleTime: 10 * 60_000,
  });
  const own = query.data?.workspaces;

  const switchTo = useCallback(
    (workspaceId: string) => {
      const mine = own?.some((w) => resourceId(w.name) === workspaceId);
      void (mine ? rememberWorkspace(workspaceId) : Promise.resolve(previewWorkspace(workspaceId))).then(() => {
        queryClient.clear();
        router.push(LANDING_PATH);
      });
    },
    [own, queryClient, router],
  );

  const value = useMemo<WorkspaceContextValue | null>(() => {
    const data = query.data;
    if (!data) return null;
    const granted = new Set(data.permissions);
    const modules = data.settings?.modules ?? {};
    const visitor = Boolean(data.visitor);
    return {
      workspace: data.workspace,
      id: resourceId(data.workspace.name),
      name: data.workspace.name!,
      member: data.member,
      memberId: data.member ? resourceId(data.member.name) || "me" : null,
      settings: data.settings,
      assistant: data.assistant,
      workspaces: data.workspaces,
      publicWorkspaces: data.publicWorkspaces ?? [],
      visitor,
      can: (permission) => granted.has(permission),
      hasModule: (module) => !(visitor && module === "spaces") && !LATER_PHASE_MODULES[module] && Boolean(modules[module]),
      offers: data.offers ?? ALL_OFFERS,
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

"use client";

import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { resourceId } from "@/lib/api/client";
import { getSession, useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import type { Item } from "@/modules/knowledge/api";
import { useItemsByName } from "@/modules/knowledge/queries";

import { projectsAdapter } from "./adapter";
import { batchGetConversations, conversationTime, listRecentConversations, type Conversation, type ConversationPage } from "./conversations";
import type { Project, ProjectScope } from "./types";

/** Query keys. Conversation keys are shared with the chat module: invalidate `conversationKeys.all` after creating one. */
export const conversationKeys = {
  all: (ws: string) => [ws, "conversations"] as const,
  list: (ws: string) => [ws, "conversations", "list"] as const,
  /** Prefix of the Recent pages (one key per page size). */
  recent: (ws: string) => [ws, "conversations", "recent"] as const,
  pinned: (ws: string) => [ws, "conversations", "pinned"] as const,
};
export const projectKeys = {
  all: (ws: string) => [ws, "projects"] as const,
  list: (ws: string, user: string) => [ws, "projects", user] as const,
};

/** The caller's project scope (workspace + user). */
export function useProjectScope(): ProjectScope {
  const { id } = useWorkspace();
  const session = useSession();
  return { workspace: id, user: session?.user.name ?? "" };
}

export function invalidateConversations(qc: QueryClient, ws: string) {
  void qc.invalidateQueries({ queryKey: conversationKeys.all(ws) });
}

/** Conversations filed in projects, by name (one ListConversations `name` batch read per 35 names). */
function useFiledConversations(names: readonly string[], enabled: boolean) {
  const { id, visitor } = useWorkspace();
  const sorted = [...new Set(names)].sort();
  return useQuery({
    queryKey: [...conversationKeys.list(id), sorted],
    queryFn: () => batchGetConversations(id, sorted),
    enabled: enabled && sorted.length > 0 && !visitor,
    staleTime: 30_000,
    // Filing or moving a conversation changes the name set: keep showing the previous set while it reloads.
    placeholderData: keepPreviousData,
  });
}

/** How many unpinned conversations the sidebar's Recent group lists at first, and how many more each Show more adds. */
export const RECENT_CONVERSATIONS = 20;
/** Pinned conversations read at most (they all show, above the rest of Recent). */
const PINNED_CONVERSATIONS = 100;

/**
 * The caller's `count` most recently active unpinned conversations: one page, for the sidebar and New chat. Pinned ones are
 * {@link usePinnedConversations}. A growing `count` keeps showing the shorter list while the longer one loads. A visitor
 * has none (no call).
 */
export function useRecentConversations(count = RECENT_CONVERSATIONS, enabled = true) {
  const { id, visitor } = useWorkspace();
  return useQuery<ConversationPage>({
    queryKey: [...conversationKeys.recent(id), count],
    queryFn: () => listRecentConversations(id, count, "pinned = false"),
    enabled: enabled && !visitor,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

/** The caller's pinned conversations, most recently active first (they head the sidebar's Recent). A visitor has none. */
export function usePinnedConversations(enabled = true) {
  const { id, visitor } = useWorkspace();
  return useQuery<ConversationPage>({
    queryKey: conversationKeys.pinned(id),
    queryFn: () => listRecentConversations(id, PINNED_CONVERSATIONS, "pinned = true"),
    enabled: enabled && !visitor,
    staleTime: 30_000,
  });
}

/** The caller's projects (empty when projects are unavailable); refreshes on every adapter change. A visitor has none (no call). */
export function useProjects() {
  const scope = useProjectScope();
  const { visitor } = useWorkspace();
  const qc = useQueryClient();
  const key = projectKeys.list(scope.workspace, scope.user);
  useEffect(() => projectsAdapter.subscribe(() => void qc.invalidateQueries({ queryKey: projectKeys.all(scope.workspace) })), [qc, scope.workspace]);
  return useQuery({
    queryKey: key,
    queryFn: () => projectsAdapter.list(scope),
    enabled: !!scope.user && !visitor,
  });
}

/** A project with its live conversations, most recent first. */
export interface ProjectView {
  project: Project;
  conversations: Conversation[];
  /** Last use: latest chat activity or creation (preview `lastAt`). */
  lastAt: number;
}

export interface ConversationModel {
  /** Projects, most recently used first. */
  projects: ProjectView[];
  /** Project holding a conversation, by conversation name. */
  projectOf: ReadonlyMap<string, Project>;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => void;
}

/**
 * Projects joined with their conversations, read by name in one batch: a conversation is in at most one project, and
 * every conversation also stays in the sidebar's Recent list. `enabled = false` skips loading conversations.
 */
export function useConversationModel(enabled = true): ConversationModel {
  const projects = useProjects();
  const filed = useMemo(() => (projects.data ?? []).flatMap((p) => p.conversations), [projects.data]);
  const conversations = useFiledConversations(filed, enabled);
  const model = useMemo(() => {
    const byName = new Map((conversations.data ?? []).map((c) => [c.name ?? "", c]));
    const projectOf = new Map<string, Project>();
    const views = (projects.data ?? []).map((project) => {
      const convs = project.conversations.map((n) => byName.get(n)).filter((c): c is Conversation => !!c && !projectOf.has(c.name ?? ""));
      convs.forEach((c) => projectOf.set(c.name ?? "", project));
      convs.sort((a, b) => conversationTime(b) - conversationTime(a));
      return { project, conversations: convs, lastAt: Math.max(Date.parse(project.createTime) || 0, ...convs.map(conversationTime)) };
    });
    views.sort((a, b) => b.lastAt - a.lastAt);
    return { projects: views, projectOf };
  }, [conversations.data, projects.data]);
  return {
    ...model,
    isPending: (conversations.isPending && conversations.fetchStatus !== "idle") || (projects.isPending && projects.fetchStatus !== "idle"),
    isError: conversations.isError || projects.isError,
    error: conversations.error ?? projects.error,
    refetch: () => {
      void conversations.refetch();
      void projects.refetch();
    },
  };
}

/** The project a conversation is filed in, or null (also null when projects are unavailable). */
export function useConversationProject(conversation: string | undefined | null): Project | null {
  const projects = useProjects();
  if (!conversation) return null;
  const name = conversation.includes("/") ? conversation : null;
  const id = resourceId(conversation);
  return projects.data?.find((p) => p.conversations.some((c) => (name ? c === name : resourceId(c) === id))) ?? null;
}

/**
 * Knowledge references of a project the caller can open now (never the others), in the
 * project's order. Unreadable or deleted items are dropped silently.
 */
export function useProjectReferences(projectId: string | undefined | null): { items: Item[]; isPending: boolean } {
  const projects = useProjects();
  const refs = projects.data?.find((p) => p.id === projectId)?.references ?? [];
  const loaded = useItemsByName(refs);
  const items = refs.map((ref) => loaded.items.get(ref)).filter((item): item is Item => !!item && item.state !== "DELETED" && item.itemKind === "DOCUMENT");
  return { items, isPending: projects.isPending || loaded.isPending };
}

/**
 * Files a newly created conversation in a project (chat module, `/chat?project=`).
 * Resolves without effect when projects are unavailable.
 */
export async function attachConversationToProject(workspace: string, conversation: string, projectId: string): Promise<void> {
  const user = getSession()?.user.name;
  if (projectsAdapter.status === "unavailable" || !user || !projectId) return;
  const name = conversation.includes("/") ? conversation : `workspaces/${workspace}/conversations/${conversation}`;
  await projectsAdapter.setConversationProject({ workspace, user }, name, projectId);
}

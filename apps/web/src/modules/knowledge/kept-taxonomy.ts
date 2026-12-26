"use client";

import { resourceId } from "@/lib/api/client";
import { getSession } from "@/lib/session";

/**
 * This device's last copy of a workspace's taxonomy: the scheme list and the classification schemes' concepts — what
 * Browse's search and facets, the Reader and every document's labels need. A reload has it at first paint, so the
 * search no longer waits on the scheme list, and a copy younger than the taxonomy's freshness (`staleTime`) is not read
 * again (each concept list is a heavy read). Each part is kept on its own key, dated when it was read, for whoever is on
 * this device (the signed-in user, or a visitor) and the workspace; Studio's edits refetch the taxonomy, which keeps
 * the new copy. Dropped on sign-out or another account ({@link forgetKeptTaxonomies}). Authority lists (thousands of
 * concepts) are never kept.
 */
const PREFIX = "bomesh.taxonomy.";
const VISITOR = "visitor";

interface Kept<T> {
  data: T;
  /** When it was read (`dataUpdatedAt`). */
  at: number;
}

/** Parsed once per key per page; `at` of the copy on disk, so a copy is never written back unchanged. */
const loaded = new Map<string, Kept<unknown> | null>();

const keyOf = (workspace: string, part: string) => {
  const user = getSession()?.user.name;
  return `${PREFIX}${user ? resourceId(user) : VISITOR}.${workspace}.${part}`;
};

/** The kept part (`schemes`, or `concepts.{scheme ID}`) of a workspace's taxonomy, when there is one. */
export function keptTaxonomy<T>(workspace: string, part: string): Kept<T> | undefined {
  if (typeof window === "undefined") return undefined;
  const key = keyOf(workspace, part);
  if (!loaded.has(key)) {
    try {
      const kept = JSON.parse(window.localStorage.getItem(key) ?? "null") as Kept<T> | null;
      loaded.set(key, kept && typeof kept.at === "number" ? kept : null);
    } catch {
      loaded.set(key, null);
    }
  }
  return (loaded.get(key) ?? undefined) as Kept<T> | undefined;
}

/** Keeps a part read at `at`; nothing is written when that copy is already kept. */
export function keepTaxonomy(workspace: string, part: string, data: unknown, at: number) {
  if (!at) return;
  const key = keyOf(workspace, part);
  if (keptTaxonomy(workspace, part)?.at === at) return;
  const kept = { data, at };
  loaded.set(key, kept);
  try {
    window.localStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // Storage full or unavailable: the next reload reads this part, as before.
  }
}

/** Drops every kept taxonomy (sign out, another account): nothing of a previous user's workspaces stays on this device. */
export function forgetKeptTaxonomies() {
  loaded.clear();
  for (const key of Object.keys(window.localStorage)) if (key.startsWith(PREFIX)) window.localStorage.removeItem(key);
}

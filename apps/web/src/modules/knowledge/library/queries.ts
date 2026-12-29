"use client";

import { useQuery } from "@tanstack/react-query";

import type { Schema } from "@/lib/api/client";
import { useTokenPages } from "@/lib/paging";
import { useWorkspace } from "@/lib/workspace";
import { listContributionsPage } from "@/modules/curation/api";
import { contributionsOf } from "@/modules/curation/docFilter";

import { quote, type Contribution } from "../api";
import { knowledgeKeys } from "../queries";
import { listMyFiles } from "./api";

/** Query key of the caller's "My files" (under `library`, so knowledge invalidation refreshes it). */
export const myFilesKey = (ws: string) => [...knowledgeKeys.library(ws), "files"] as const;

/** Rows per page of My files (one server page; its names fit one batch read). */
export const LIBRARY_PAGE = 30;

/** One page of documents in the caller's personal collection (`search`: extra filter clauses); disabled when the member has
 *  none. `refetchInterval` re-reads it while files are being prepared. */
export function useMyFiles(search: string, refetchInterval?: (page: Schema<"ListItemsResponse"> | undefined) => number | false) {
  const { id, member } = useWorkspace();
  const pc = member?.personalCollection ?? "";
  return useTokenPages([...myFilesKey(id), search], (pageToken) => listMyFiles(id, pc, { search, pageSize: LIBRARY_PAGE, pageToken }), { enabled: !!pc, refetchInterval });
}

const mine = (ws: string) => `contributor = ${quote(`workspaces/${ws}/members/me`)}`;
const OPEN = "(state = ANALYZING OR state = IN_REVIEW OR state = CHANGES_REQUESTED)";

/** The caller's open contributions about a page of documents (one ListContributions read), keyed by item name. */
export function useMyOpenContributions(items: readonly string[]) {
  const { id } = useWorkspace();
  const names = [...new Set(items.filter(Boolean))].sort();
  return useQuery({
    queryKey: knowledgeKeys.contributionList(id, `mineOpen|${names.join(",")}`),
    queryFn: async () => {
      const page = await listContributionsPage(id, { filter: `${mine(id)} AND ${OPEN} AND (${contributionsOf(names)})`, orderBy: "updateTime desc", view: "FULL", pageSize: Math.min(50, names.length * 2) });
      const out = new Map<string, Contribution>();
      for (const c of page.contributions ?? []) if (c.item && !out.has(c.item)) out.set(c.item, c);
      return out;
    },
    enabled: names.length > 0,
  });
}

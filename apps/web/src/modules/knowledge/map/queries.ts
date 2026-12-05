"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";

import { resourceId } from "@/lib/api/client";
import { useWorkspace } from "@/lib/workspace";
import { useMemberHome } from "@/modules/member-home/queries";

import { listAllItems, listItems, quote, searchItems, type Item } from "../api";
import { baseColor, isLocked, isPersonal } from "../bases/model";
import type { Resource } from "../model";
import { useKnowledgeModel } from "../queries";
import { buildCollectionTree, CLUSTER_MAX, type CollectionInput } from "./layout";

/**
 * Data for the Knowledge Atlas. One request draws the whole structure (every collection with its counts); documents load
 * per container only when its boxes come into view, and their boxes are already sized from the counts, so nothing moves.
 */
export const atlasKeys = {
  collections: (ws: string) => [ws, "atlas", "collections"] as const,
  docs: (ws: string, container: string) => [ws, "atlas", "docs", container] as const,
  search: (ws: string, q: string) => [ws, "atlas", "search", q] as const,
};

const PUBLISHED_DOCS = "itemKind = DOCUMENT AND document.publicationState = PUBLISHED";
const DAY = 86_400_000;

/** How many readable documents changed in the last 30 days (the Knowledge map's meta line): one `pageSize: 1` search read for its `totalSize`. */
export function useFreshCount({ enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  // Rounded to the hour so the query key is stable.
  const since = useMemo(() => new Date(Math.floor((Date.now() - 30 * DAY) / 3_600_000) * 3_600_000).toISOString(), []);
  const query = useQuery({
    queryKey: [id, "atlas", "fresh", since],
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () =>
      searchItems(id, {
        filter: `${PUBLISHED_DOCS} AND updateTime >= "${since}"`,
        pageSize: 1,
      }),
  });
  return query.data?.totalSize ?? 0;
}

/** Every shared collection the caller can see (locked roots included; personal ones are never drawn), as roots with their nested collections. */
export function useAtlasTree() {
  const { id, visitor } = useWorkspace();
  const query = useQuery({
    queryKey: visitor ? [...atlasKeys.collections(id), "visitor"] : atlasKeys.collections(id),
    // A visitor reads what all members read: no LOCKED collections (auth_contract.md "Visitor preview").
    queryFn: () => listAllItems(id, { filter: "itemKind = COLLECTION AND itemType = STANDARD", showLocked: !visitor, view: "BASIC" }, 5000),
    staleTime: 60_000,
  });
  const tree = useMemo(() => {
    const items = query.data ?? [];
    const input: CollectionInput[] = items.map((i) => ({
      name: i.name ?? "",
      parentItem: i.parentItem ?? "",
      displayName: i.displayName ?? "",
      description: i.collection?.description ?? "",
      documentCount: i.collection?.documentCount ?? 0,
      locked: isLocked(i),
      personal: isPersonal(i),
      tone: baseColor(i.name ?? ""),
    }));
    return {
      ...buildCollectionTree(input),
      items: new Map(items.map((i) => [i.name ?? "", i])),
    };
  }, [query.data]);
  return { ...query, ...tree };
}

const INTRO = /\b(overview|introduction|getting started|start here|read me|readme)\b|giới thiệu|tổng quan|bắt đầu|hướng dẫn chung/i;

/** The standard reading order inside a group: overview-style titles, then the most opened (popular), then by name. */
export function orderDocuments(docs: readonly Resource[], popular: ReadonlyMap<string, number>): Resource[] {
  const rank = (r: Resource) => popular.get(r.id) ?? Number.MAX_SAFE_INTEGER;
  return [...docs].sort(
    (a, b) =>
      Number(INTRO.test(b.title)) - Number(INTRO.test(a.title)) ||
      rank(a) - rank(b) ||
      a.title.localeCompare(b.title, "vi", {
        numeric: true,
        sensitivity: "base",
      }),
  );
}

/** The document model every container on the canvas shares, provided once by the atlas (not one model per box). */
export interface AtlasDocsModel {
  toResource: (item: Item) => Resource;
  /** Bare item ID → popularity rank (0 = most opened). */
  popular: ReadonlyMap<string, number>;
}
export const AtlasDocsContext = createContext<AtlasDocsModel | null>(null);

/** Bare item ID → popularity rank (0 = most read), from the member's read model (`featured`, `GetMemberHome`). */
function usePopularRanks(): ReadonlyMap<string, number> {
  const home = useMemberHome();
  return useMemo(
    () =>
      new Map(
        [...(home.data?.featured ?? [])]
          .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
          .map((f, i) => [resourceId(f.item?.item), i] as const),
      ),
    [home.data],
  );
}

/** The shared document model for the atlas provider. */
export function useAtlasDocsModel(): AtlasDocsModel {
  const { toResource } = useKnowledgeModel();
  const popular = usePopularRanks();
  return useMemo(() => ({ toResource, popular }), [toResource, popular]);
}

/**
 * A container's published documents in the standard order; `enabled` once its boxes are near the view. One page (an
 * open cluster lists at most CLUSTER_MAX), by name; the standard order applies within it.
 */
export function useContainerDocs(container: string | undefined, enabled: boolean) {
  const { id } = useWorkspace();
  const model = useContext(AtlasDocsContext);
  if (!model) throw new Error("useContainerDocs needs an AtlasDocsContext provider");
  const query = useQuery({
    queryKey: atlasKeys.docs(id, container ?? ""),
    queryFn: async () =>
      (await listItems(id, { filter: `parentItem = ${quote(container ?? "")} AND ${PUBLISHED_DOCS}`, orderBy: "displayName", view: "BASIC", pageSize: CLUSTER_MAX })).items ?? [],
    enabled: enabled && !!container,
    staleTime: 60_000,
  });
  const docs = useMemo(
    () =>
      orderDocuments(
        (query.data ?? []).map((i) => model.toResource(i)),
        model.popular,
      ),
    [query.data, model],
  );
  return { ...query, docs };
}

/**
 * Find in the map: collection names match on the client; documents come from the workspace search (titles and content,
 * permission-filtered), grouped by the collection that holds them.
 */
export function useAtlasSearch(q: string, toResource: AtlasDocsModel["toResource"]) {
  const { id } = useWorkspace();
  const query = useQuery({
    queryKey: atlasKeys.search(id, q),
    queryFn: () => searchItems(id, { query: q, filter: PUBLISHED_DOCS, pageSize: 50 }),
    enabled: q.length >= 2,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  // The maps change only with the results, so the layout (which depends on them) is not rebuilt on unrelated renders.
  const found = useMemo(() => {
    const byContainer = new Map<string, string[]>();
    const docs = new Map<string, Resource>();
    for (const r of query.data?.results ?? []) {
      const item: Item | undefined = r.item;
      if (!item?.name || !item.parentItem) continue;
      const res = toResource(item);
      if (res.isPersonal) continue;
      docs.set(item.name, res);
      const list = byContainer.get(item.parentItem);
      if (list) list.push(item.name);
      else byContainer.set(item.parentItem, [item.name]);
    }
    return { byContainer, docs };
  }, [query.data, toResource]);
  return { ...found, isFetching: query.isFetching, isError: query.isError, settled: !query.isPending || q.length < 2 };
}

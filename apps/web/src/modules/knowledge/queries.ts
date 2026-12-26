"use client";

import { keepPreviousData, queryOptions, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo } from "react";

import { ApiError, resourceId, type Schema } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { spacesListQuery } from "@/modules/spaces/queries";

import {
  batchGetItems,
  batchGetMembers,
  createSavedSearch,
  deleteSavedSearch,
  getContribution,
  getItem,
  getMember,
  getSource,
  ITEM_PERMISSIONS,
  findMaterial,
  listItems,
  testSpacePermissions,
  listRecentItems,
  listRootCollections,
  listSavedItems,
  listSavedSearches,
  listConcepts,
  listConceptSchemes,
  recordRecentItem,
  searchItems,
  testItemPermissions,
  updateSavedSearch,
  type Item,
  type ItemView,
  type ItemPermission,
  type ListItemsOptions,
  type SavedSearch,
  type SearchItemsRequest,
} from "./api";
import { keepTaxonomy, keptTaxonomy } from "./kept-taxonomy";
import { toResource, type ModelContext, type Resource } from "./model";
import { buildTaxonomy, EMPTY_TAXONOMY, isClassification, resourceKey } from "./taxonomy";
import type { Concept, ConceptScheme, Contribution } from "./api";

/** Query keys. Every key starts with the workspace ID; mutations invalidate by prefix. */
export const knowledgeKeys = {
  items: (ws: string) => [ws, "items"] as const,
  item: (ws: string, id: string) => [ws, "items", "one", id] as const,
  byName: (ws: string, view: ItemView, ids: readonly string[]) => [ws, "items", "byName", view, ids] as const,
  itemPermissions: (ws: string, id: string) => [ws, "items", "permissions", id] as const,
  list: (ws: string, options: ListItemsOptions) => [ws, "items", "list", options] as const,
  search: (ws: string, request: SearchItemsRequest) => [ws, "items", "search", request] as const,
  bases: (ws: string) => [ws, "items", "bases"] as const,
  library: (ws: string) => [ws, "library"] as const,
  saved: (ws: string) => [ws, "library", "saved"] as const,
  recent: (ws: string) => [ws, "library", "recent"] as const,
  savedSearches: (ws: string) => [ws, "library", "savedSearches"] as const,
  contributions: (ws: string) => [ws, "contributions"] as const,
  contributionList: (ws: string, scope: string) => [ws, "contributions", "list", scope] as const,
  contribution: (ws: string, id: string) => [ws, "contributions", "one", id] as const,
  /** Prefix of the taxonomy reads: the scheme list and each scheme's concepts (the working copy). Studio's edits invalidate it. */
  taxonomy: (ws: string) => [ws, "taxonomy"] as const,
  taxonomySchemes: (ws: string) => [ws, "taxonomy", "schemes"] as const,
  /** One scheme's concepts (`scheme`: its full name). */
  taxonomyConcepts: (ws: string, scheme: string) => [ws, "taxonomy", "concepts", scheme] as const,
  member: (ws: string, id: string) => [ws, "members", id] as const,
  source: (ws: string, id: string) => [ws, "sources", id] as const,
};

/** Refresh everything an item change can affect (lists, search, library, contributions). */
export function invalidateKnowledge(qc: QueryClient, ws: string) {
  void qc.invalidateQueries({ queryKey: knowledgeKeys.items(ws) });
  void qc.invalidateQueries({ queryKey: knowledgeKeys.library(ws) });
  void qc.invalidateQueries({ queryKey: knowledgeKeys.contributions(ws) });
}

/* ═══════════════ Taxonomy, bases and the model ═══════════════ */

/**
 * Which schemes' concepts a surface reads with the scheme list: `schemes` none (the list alone), `classification` the
 * classification schemes', `all` every scheme's, or the classification schemes' (`classification`) plus these schemes'
 * (full names or IDs). Authority lists can hold thousands of concepts (courses): only the surfaces that show them load them.
 */
export type TaxonomyScope = "schemes" | "classification" | "all" | { classification?: boolean; schemes: readonly (string | undefined)[] };

const inScope = (scope: TaxonomyScope, s: ConceptScheme) =>
  scope === "all" ||
  (scope === "classification" && isClassification(s)) ||
  (typeof scope === "object" && ((scope.classification && isClassification(s)) || scope.schemes.some((x) => !!x && (x === s.name || x === resourceKey(s.name)))));

const NO_SCHEMES: ConceptScheme[] = [];

/** How long a taxonomy read stays fresh, in this tab and kept on this device (`kept-taxonomy`). */
const TAXONOMY_FRESH_MS = 10 * 60_000;

/** A kept part's copy and its date, as a query's initial data (fresh while younger than `TAXONOMY_FRESH_MS`). */
function keptInitial<T>(ws: string, part: string | null) {
  return {
    initialData: () => (part ? keptTaxonomy<T>(ws, part)?.data : undefined),
    initialDataUpdatedAt: () => (part ? keptTaxonomy<T>(ws, part)?.at : undefined),
  };
}

const conceptsPart = (s: ConceptScheme) => (isClassification(s) && s.name ? `concepts.${resourceKey(s.name)}` : null);

/**
 * The workspace taxonomy: every scheme, and the concepts of the schemes in `scope` (drafts and deprecated ones included,
 * so Studio edits the same data and old assignments still resolve; reader surfaces offer published concepts only). One
 * read for the scheme list and one per scheme, each cached on its own, so surfaces share what they load. The scheme
 * list and the classification schemes' concepts start from this device's kept copy (`kept-taxonomy`) and keep each
 * new read. `data` is never undefined; `schemesPending` is true until the scheme list (all a scheme facet or a search
 * needs) is in.
 */
export function useTaxonomy(scope: TaxonomyScope) {
  const { id } = useWorkspace();
  const schemes = useQuery({
    queryKey: knowledgeKeys.taxonomySchemes(id),
    queryFn: () => listConceptSchemes(id),
    staleTime: TAXONOMY_FRESH_MS,
    ...keptInitial<ConceptScheme[]>(id, "schemes"),
  });
  const wanted = (schemes.data ?? NO_SCHEMES).filter((s) => inScope(scope, s));
  const lists = useQueries({
    queries: wanted.map((s) => ({
      queryKey: knowledgeKeys.taxonomyConcepts(id, s.name ?? ""),
      queryFn: () => listConcepts(id, s.name ?? ""),
      staleTime: TAXONOMY_FRESH_MS,
      ...keptInitial<Concept[]>(id, conceptsPart(s)),
    })),
  });
  // Rebuild only when the scheme list or a loaded concept list changes (a refetch or a remembered concept).
  const stamp = lists.map((l) => l.dataUpdatedAt).join(",");
  const data = useMemo(
    () => (schemes.data ? buildTaxonomy(schemes.data, lists.flatMap((l) => (l.data as Concept[] | undefined) ?? [])) : EMPTY_TAXONOMY),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `stamp` captures the concept lists
    [schemes.data, stamp],
  );
  // Each new read (or a concept Studio remembered) is kept for the next reload; a copy already kept is not written again.
  useEffect(() => {
    if (schemes.data) keepTaxonomy(id, "schemes", schemes.data, schemes.dataUpdatedAt);
    wanted.forEach((s, i) => {
      const part = conceptsPart(s);
      if (part && lists[i]?.data) keepTaxonomy(id, part, lists[i].data, lists[i].dataUpdatedAt);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `schemes.dataUpdatedAt` and `stamp` capture the reads
  }, [id, schemes.dataUpdatedAt, stamp]);
  const failed = schemes.isError ? schemes : lists.find((l) => l.isError);
  return {
    data,
    schemesPending: schemes.isPending,
    isPending: schemes.isPending || lists.some((l) => l.isPending),
    isError: !!failed,
    error: failed?.error ?? null,
    refetch: () => {
      void schemes.refetch();
      for (const l of lists) void l.refetch();
    },
  };
}

/** Readable roots: the shared `showLocked` list without the LOCKED ones (the same set and order ListItems returns without `showLocked`). */
const readableBases = (bases: Item[]) => bases.filter((b) => b.access !== "LOCKED");

/**
 * Root collections (access boundaries): the shared ones and the caller's "My files"; `showLocked` adds discoverable
 * ones the caller can't read (LOCKED). Both variants share one request (`showLocked=true`), so a page never lists the
 * roots twice.
 */
export function useKnowledgeBases({ showLocked = false, enabled = true }: { showLocked?: boolean; enabled?: boolean } = {}) {
  const { id, member, visitor } = useWorkspace();
  return useQuery({
    queryKey: visitor ? [...knowledgeKeys.bases(id), "visitor"] : knowledgeKeys.bases(id),
    // A visitor reads what all members read: no "My files", no LOCKED roots (auth_contract.md "Visitor preview").
    queryFn: () => listRootCollections(id, { showLocked: !visitor, personalCollection: member?.personalCollection }),
    select: showLocked ? undefined : readableBases,
    enabled,
    // Collection changes invalidate `[ws, "items"]` (invalidateKnowledge), so the roots stay put meanwhile.
    staleTime: 10 * 60_000,
  });
}

/** Bases a member may contribute to: readable STANDARD roots that accept contributions. */
export function useContributionTargets() {
  const bases = useKnowledgeBases();
  const data = useMemo(
    () => (bases.data ?? []).filter((b) => b.access !== "LOCKED" && b.itemType !== "PERSONAL" && b.collection?.acceptsContributions !== false),
    [bases.data],
  );
  return { ...bases, data };
}

/**
 * The resource model for this workspace: `toResource(item)` with the taxonomy and base names and personal collections
 * ("My files"; other members' files, which admins can read, are "Personal files") resolved. Its taxonomy has the
 * classification schemes' concepts (what documents are filed under); a surface that names authority concepts (issuer,
 * applicability) reads those schemes itself.
 */
export function useKnowledgeModel(extraCollections?: ReadonlyMap<string, string>) {
  const { id, member } = useWorkspace();
  const myFiles = useMessages().nav.myFiles;
  const personalCollection = member?.personalCollection;
  const taxonomy = useTaxonomy("classification");
  const bases = useKnowledgeBases();
  const ctx = useMemo<ModelContext>(() => {
    const collectionNames = new Map<string, string>(extraCollections ?? []);
    for (const b of bases.data ?? []) if (b.name) collectionNames.set(b.name, b.displayName ?? "");
    if (personalCollection) collectionNames.set(personalCollection, myFiles);
    return {
      workspaceId: id,
      personalCollection,
      taxonomy: taxonomy.data,
      collectionNames,
    };
  }, [id, personalCollection, taxonomy.data, bases.data, extraCollections, myFiles]);
  const map = useCallback((item: Item, extra?: { contribution?: Contribution | null; verifierName?: string }): Resource => toResource(item, ctx, extra), [ctx]);
  return { ctx, toResource: map, taxonomy: taxonomy.data, bases: bases.data ?? [] };
}

/* ═══════════════ Items ═══════════════ */

/** GetItem. `placeholder`: the item as a list already has it, shown while the full item loads (not cached).
 *  `refetchEvery`: read again after that many ms while it returns a number (a document whose cover is still being made). */
export function useItem(item: string | undefined | null, { placeholder, refetchEvery }: { placeholder?: Item; refetchEvery?: (item: Item | undefined) => number | false } = {}) {
  const { id, visitor } = useWorkspace();
  const itemId = resourceId(item);
  return useQuery({
    queryKey: knowledgeKeys.item(id, itemId),
    queryFn: () => getItem(id, itemId),
    enabled: !!itemId && !visitor,
    placeholderData: placeholder,
    refetchInterval: refetchEvery ? (query) => refetchEvery(query.state.data) : undefined,
  });
}

export interface ItemsByName {
  /** Item name → item, for the ones that loaded. */
  items: ReadonlyMap<string, Item>;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => void;
}

/**
 * Items for many names at once (saved, recent, what you just read, contribution candidates) in one
 * ListItems batch read per 35 names, never one GetItem per row. Items the caller can't read are
 * simply missing from the map. FULL reads seed the `useItem` cache so detail views open
 * instantly. `reviewerReads`: the names may be contribution candidates the caller reads only
 * through the reviewer exception, which applies to GetItem alone; those missing from the batch
 * are then read one by one. `keepPrevious`: while a changed name set loads, keep the previous set's items.
 */
export function useItemsByName(
  names: readonly (string | undefined | null)[],
  {
    view = "FULL",
    reviewerReads = false,
    enabled = true,
    keepPrevious = false,
  }: { view?: ItemView; reviewerReads?: boolean; enabled?: boolean; keepPrevious?: boolean } = {},
): ItemsByName {
  const { id, visitor } = useWorkspace();
  const qc = useQueryClient();
  const ids = [...new Set(names.map((n) => resourceId(n)).filter(Boolean))].sort();
  const query = useQuery({
    queryKey: knowledgeKeys.byName(id, view, ids),
    enabled: enabled && ids.length > 0 && !visitor,
    staleTime: 30_000,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    queryFn: async () => {
      const items = await batchGetItems(id, ids, { view });
      if (reviewerReads) {
        const found = new Set(items.map((i) => resourceId(i.name)));
        const read = await Promise.all(
          ids
            .filter((i) => !found.has(i))
            .map((i) => getItem(id, i, view).catch((e: unknown) => (e instanceof ApiError && (e.status === 403 || e.status === 404) ? null : Promise.reject(e)))),
        );
        items.push(...read.filter((i): i is Item => !!i));
      }
      if (view === "FULL") for (const item of items) qc.setQueryData(knowledgeKeys.item(id, resourceId(item.name)), item);
      return items;
    },
  });
  const items = useMemo(() => new Map((query.data ?? []).filter((i) => !!i.name).map((i) => [i.name ?? "", i])), [query.data]);
  return {
    items,
    isPending: query.isPending && query.fetchStatus !== "idle",
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}

/**
 * Display paths ("Root › Folder") of collections and folders by name, in one batch read. `useKnowledgeModel` knows
 * the roots only, while a contribution's target or a document's parent is often a folder.
 */
export function useCollectionPaths(names: readonly (string | undefined | null)[]): ReadonlyMap<string, string> {
  // Labels stay while a changed set loads, so they never flash back to a generic "Collection".
  const { items } = useItemsByName(names, { keepPrevious: true });
  return useMemo(() => {
    const out = new Map<string, string>();
    for (const [name, item] of items) out.set(name, [...(item.ancestors ?? []).map((a) => a.displayName ?? ""), item.displayName ?? ""].filter(Boolean).join(" › "));
    return out;
  }, [items]);
}

export function useListItems(options: ListItemsOptions, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({ queryKey: knowledgeKeys.list(id, options), queryFn: () => listItems(id, options), enabled, placeholderData: keepPreviousData });
}

/** SearchItems (Browse, ⌘K, /search, Related). Keeps the previous page while a new query loads; a superseded search is cancelled. */
export function useSearchItems(request: SearchItemsRequest, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({ queryKey: knowledgeKeys.search(id, request), queryFn: ({ signal }) => searchItems(id, request, { signal }), enabled, placeholderData: keepPreviousData });
}

/** `items:testIamPermissions` of one item (bare ID) for the abilities pages test. */
export function itemPermissionsQuery(ws: string, itemId: string) {
  return queryOptions({ queryKey: knowledgeKeys.itemPermissions(ws, itemId), queryFn: () => testItemPermissions(ws, itemId, ITEM_PERMISSIONS), staleTime: 60_000 });
}

/** Item-level abilities (`items:testIamPermissions`); `can(p)` is false until loaded. */
export function useItemPermissions(item: string | undefined | null, { enabled = true }: { enabled?: boolean } = {}) {
  const { id, visitor } = useWorkspace();
  const itemId = resourceId(item);
  const query = useQuery({ ...itemPermissionsQuery(id, itemId), enabled: enabled && !!itemId && !visitor });
  const granted = useMemo(() => new Set(query.data ?? []), [query.data]);
  const can = useCallback((p: ItemPermission) => granted.has(p), [granted]);
  return { ...query, can };
}

/* ═══════════════ People and sources (names shown with resources) ═══════════════ */

export function useMember(member: string | undefined | null) {
  const { id, visitor } = useWorkspace();
  const memberId = resourceId(member);
  return useQuery({ queryKey: knowledgeKeys.member(id, memberId), queryFn: () => getMember(id, memberId), enabled: !!memberId && !visitor, staleTime: 10 * 60_000, retry: false });
}

/**
 * Many members at once (`name → Member`): members already cached by {@link useMember} are read from the cache, the
 * rest come from one batched ListMembers read that seeds the per-member cache (so a later `useMember` is instant).
 */
export function useMembersByName(members: readonly (string | undefined | null)[]): ReadonlyMap<string, Schema<"Member">> {
  const { id, visitor } = useWorkspace();
  const qc = useQueryClient();
  const unique = [...new Set(members.map((m) => resourceId(m)).filter(Boolean))].sort();
  const missing = unique.filter((m) => !qc.getQueryData(knowledgeKeys.member(id, m)));
  const batch = useQuery({
    queryKey: [id, "memberNames", missing] as const,
    queryFn: async () => {
      const found = await batchGetMembers(id, missing);
      for (const m of found) qc.setQueryData(knowledgeKeys.member(id, resourceId(m.name)), m);
      return found;
    },
    enabled: missing.length > 0 && !visitor,
    staleTime: 10 * 60_000,
    retry: false,
  });
  // Once the batch seeds the cache `missing` empties, so the key changes even though the (disabled) query has no data.
  const key = `${unique.join("|")}#${missing.join("|")}#${batch.dataUpdatedAt}`;
  return useMemo(() => {
    const out = new Map<string, Schema<"Member">>();
    for (const m of unique) {
      const member = qc.getQueryData<Schema<"Member">>(knowledgeKeys.member(id, m));
      if (member?.name) out.set(member.name, member);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures the members and the batch read
  }, [key, id, qc]);
}

/** Display names for many members at once (`name → displayName`), through {@link useMembersByName}. */
export function useMemberNames(members: readonly (string | undefined | null)[]) {
  const byName = useMembersByName(members);
  return useMemo(() => new Map([...byName].map(([name, m]) => [name, m.displayName ?? ""])), [byName]);
}

export function useSource(source: string | undefined | null) {
  const { id, visitor } = useWorkspace();
  const sourceId = resourceId(source);
  return useQuery({ queryKey: knowledgeKeys.source(id, sourceId), queryFn: () => getSource(id, sourceId), enabled: !!sourceId && !visitor, staleTime: 10 * 60_000, retry: false });
}

/* ═══════════════ Library: saved, recent, saved searches ═══════════════ */

/** The caller's saved items; a visitor has none (nothing is read for them). */
export function savedItemsQuery(ws: string, visitor = false) {
  return queryOptions({
    queryKey: visitor ? [...knowledgeKeys.saved(ws), "visitor"] : knowledgeKeys.saved(ws),
    queryFn: () => (visitor ? Promise.resolve([]) : listSavedItems(ws)),
    staleTime: 60_000,
  });
}

/** The caller's saved items; a visitor has none (nothing is read for them: `data` is empty, never pending). */
export function useSavedItems() {
  const { id, visitor } = useWorkspace();
  const query = useQuery(savedItemsQuery(id, visitor));
  const ids = useMemo(() => new Set((query.data ?? []).map((s) => resourceId(s.item))), [query.data]);
  return { ...query, ids, isSaved: useCallback((item: string) => ids.has(resourceId(item)), [ids]) };
}

export function useRecentItems(pageSize = 50, { enabled = true }: { enabled?: boolean } = {}) {
  const { id, visitor } = useWorkspace();
  return useQuery({ queryKey: [...knowledgeKeys.recent(id), pageSize], queryFn: () => listRecentItems(id, pageSize), enabled: enabled && !visitor });
}

/** The Reader calls `mutate(itemId)` on open. */
export function useRecordRecent() {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (item: string) => recordRecentItem(id, item), onSuccess: () => qc.invalidateQueries({ queryKey: knowledgeKeys.recent(id) }) });
}

/** Saved views; a visitor has none (empty, no call). */
export function useSavedSearches() {
  const { id, visitor } = useWorkspace();
  return useQuery({ queryKey: visitor ? [...knowledgeKeys.savedSearches(id), "visitor"] : knowledgeKeys.savedSearches(id), queryFn: () => (visitor ? Promise.resolve([]) : listSavedSearches(id)) });
}

export function useSavedSearchMutations() {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: knowledgeKeys.savedSearches(id) });
  return {
    create: useMutation({ mutationFn: (s: SavedSearch) => createSavedSearch(id, s), onSuccess: done }),
    update: useMutation({
      mutationFn: ({ name, search, mask }: { name: string; search: SavedSearch; mask: string[] }) => updateSavedSearch(id, name, search, mask),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (name: string) => deleteSavedSearch(id, name), onSuccess: done }),
  };
}

/* ═══════════════ Contributions ═══════════════ */

export function useContribution(contribution: string | undefined | null) {
  const { id, visitor } = useWorkspace();
  const cId = resourceId(contribution);
  return useQuery({ queryKey: knowledgeKeys.contribution(id, cId), queryFn: () => getContribution(id, cId), enabled: !!cId && !visitor });
}

/* ═══════════════ Spaces (materials link documents to spaces; Spaces module only) ═══════════════ */

export interface ItemSpace {
  space: Schema<"Space">;
  /** The material pinning this item, when linked. */
  material?: string;
  /** The caller may pin/unpin materials here (`materials.create` + `.delete`). */
  manageable: boolean;
}

/**
 * Spaces related to an item: where it's pinned as a material, and every space whose materials the
 * caller manages. Spaces module only (empty otherwise).
 */
export function useItemSpaces(item: string | undefined | null, { enabled = true }: { enabled?: boolean } = {}) {
  const { id, hasModule } = useWorkspace();
  const qc = useQueryClient();
  const itemId = resourceId(item);
  return useQuery({
    queryKey: [id, "spaces", "forItem", itemId],
    enabled: enabled && !!itemId && hasModule("spaces"),
    queryFn: async (): Promise<ItemSpace[]> => {
      const spaces = (await qc.fetchQuery(spacesListQuery(id))).filter((s) => s.state !== "DELETED");
      return Promise.all(
        spaces.map(async (space) => {
          const [granted, material] = await Promise.all([
            testSpacePermissions(id, space.name ?? "", ["materials.create", "materials.delete"]),
            space.callerRole ? findMaterial(id, space.name ?? "", itemId).catch(() => null) : Promise.resolve(null),
          ]);
          return { space, material: material?.name, manageable: granted.length === 2 };
        }),
      );
    },
  });
}

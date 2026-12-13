"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo } from "react";

import { mapText } from "@/i18n/messages/map";
import { resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useMemberHome } from "@/modules/member-home/queries";

import { listAllItems, listItems, quote, searchItems, type ConceptScheme, type Item } from "../api";
import { baseColor, isLocked, isPersonal } from "../bases/model";
import type { Resource } from "../model";
import { useKnowledgeModel, useTaxonomy } from "../queries";
import {
  acceptedConcepts,
  ancestorsOf,
  classSchemes,
  conceptLabel,
  conceptLook,
  conceptsOf,
  conceptState,
  resourceKey,
  schemeByName,
  schemeOfConcept,
  type Taxonomy,
} from "../taxonomy";
import { buildCollectionTree, buildConceptTree, CLUSTER_MAX, unclassifiedName, type AtlasCollection, type CollectionInput, type ConceptInput } from "./layout";

/**
 * Data for the Knowledge Atlas. The structure is one read per lens — every collection with its counts, or the scheme's
 * concepts (the shared taxonomy) with one facet count read; documents load per container only when its boxes come into
 * view, and their boxes are already sized from the counts, so nothing moves.
 */
export const atlasKeys = {
  collections: (ws: string) => [ws, "atlas", "collections"] as const,
  /** A classification lens's counts (`scheme`: its full name; `limit`: its published concepts). */
  counts: (ws: string, scheme: string, limit: number) => [ws, "atlas", "lens", scheme, "counts", limit] as const,
  unclassified: (ws: string, scheme: string) => [ws, "atlas", "lens", scheme, "unclassified"] as const,
  docs: (ws: string, container: string, filter: string) => [ws, "atlas", "docs", container, filter] as const,
  search: (ws: string, q: string) => [ws, "atlas", "search", q] as const,
};

/** The lens that draws the collection tree; any other lens is a classification scheme's ID. */
export const COLLECTIONS_LENS = "collections";

/** The map's pool: published documents of shared collections (personal ones are never drawn, KNOWLEDGE_MAP.md › Trust). */
const PUBLISHED_DOCS = "itemKind = DOCUMENT AND document.collectionKind = STANDARD AND document.publicationState = PUBLISHED";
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
export function useAtlasTree({ enabled = true }: { enabled?: boolean } = {}) {
  const { id, visitor } = useWorkspace();
  const untitled = useMessages(mapText).kinds.untitledCollection;
  const query = useQuery({
    queryKey: visitor ? [...atlasKeys.collections(id), "visitor"] : atlasKeys.collections(id),
    // A visitor reads what all members read: no LOCKED collections (auth_contract.md "Visitor preview").
    queryFn: () => listAllItems(id, { filter: "itemKind = COLLECTION AND itemType = STANDARD", showLocked: !visitor, view: "BASIC" }, 5000),
    enabled,
    staleTime: 60_000,
  });
  const tree = useMemo(() => {
    const items = query.data ?? [];
    const input: CollectionInput[] = items.map((i) => ({
      name: i.name ?? "",
      parentItem: i.parentItem ?? "",
      displayName: i.displayName || untitled,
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
  }, [query.data, untitled]);
  return { ...query, ...tree };
}

/** A scheme's published concepts in its concept order (the taxonomy Browse uses). */
const publishedConcepts = (t: Taxonomy, scheme: string) => conceptsOf(t, scheme).filter((c) => conceptState(c) === "PUBLISHED");

/** Classification schemes a lens can draw: those with a published concept, in tab order (authority schemes never are). */
export function lensSchemes(t: Taxonomy): ConceptScheme[] {
  return classSchemes(t).filter((s) => publishedConcepts(t, s.name ?? "").length > 0);
}

/**
 * A classification lens's counts (spec "Knowledge map by classification" §3.2): two `pageSize: 1` SearchItems reads in
 * parallel — the scheme's `document.concepts` facet over published documents (values roll up: documents under a concept
 * or anything narrower, each once; `totalSize` = every published readable document) and the published documents filed
 * under no concept of the scheme (Not classified). Never `Concept.documentCount`: it is stale and counts drafts.
 */
export function useLensCounts(scheme: string) {
  const { id } = useWorkspace();
  const taxonomy = useTaxonomy("classification");
  const published = useMemo(() => (scheme ? publishedConcepts(taxonomy.data, scheme) : []), [taxonomy.data, scheme]);
  const enabled = published.length > 0;
  const facet = useQuery({
    queryKey: atlasKeys.counts(id, scheme, published.length),
    enabled,
    staleTime: 60_000,
    queryFn: () =>
      searchItems(id, {
        filter: PUBLISHED_DOCS,
        pageSize: 1,
        facetSpecs: [{ field: "document.concepts", prefixes: [scheme], limit: published.length, excludedFromFilter: false }],
      }),
  });
  const rest = useQuery({
    queryKey: atlasKeys.unclassified(id, scheme),
    enabled,
    staleTime: 60_000,
    queryFn: () => searchItems(id, { filter: `${PUBLISHED_DOCS} AND NOT document.concepts:${quote(scheme)}`, pageSize: 1 }),
  });
  /** Concept name → documents under it (values name concepts by notation within the scheme). */
  const counts = useMemo(() => {
    const byKey = new Map<string, number>();
    for (const f of facet.data?.facets ?? [])
      if (f.field === "document.concepts") for (const v of f.values ?? []) if (v.value) byKey.set(resourceKey(v.value), v.documentCount ?? 0);
    return new Map(published.map((c) => [c.name ?? "", byKey.get(resourceKey(c.name)) ?? 0]));
  }, [facet.data, published]);
  return {
    published,
    counts,
    total: facet.data?.totalSize ?? 0,
    unclassified: rest.data?.totalSize ?? 0,
    isPending: enabled && (facet.isPending || rest.isPending),
    isError: facet.isError || rest.isError,
    error: facet.error ?? rest.error,
    refetch: () => Promise.all([facet.refetch(), rest.refetch()]),
  };
}

/**
 * Where a found document is drawn in a classification lens: under each drawn concept of the scheme it is filed under,
 * except one with a narrower concept it is also filed under (it shows there); Not classified when it has none.
 */
function conceptPlaces(t: Taxonomy, scheme: string, drawn: ReadonlySet<string>, item: Item): string[] {
  const mine = acceptedConcepts(item.document?.concepts).filter((c) => schemeOfConcept(c) === scheme);
  if (!mine.length) return [unclassifiedName(scheme)];
  const here = mine.filter((c) => drawn.has(c));
  return here.filter((a) => !here.some((b) => b !== a && ancestorsOf(t, b).includes(a)));
}

export interface AtlasLensData {
  /** The classification scheme drawn; absent for the Collections lens. */
  scheme?: ConceptScheme;
  roots: AtlasCollection[];
  locked: AtlasCollection[];
  /** Collections lens: collection name → item (marks, Request access). */
  items: ReadonlyMap<string, Item>;
  /** Published readable documents on the map. */
  documents: number;
  /** Classification lens: documents filed under no concept of the scheme. */
  unclassified: number;
  /** The containers a found document is drawn under. */
  placesOf: (item: Item) => string[];
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

const parentPlaces = (item: Item) => (item.parentItem ? [item.parentItem] : []);
/** A classification lens has no locked territory (one stable list, so memoized readers keep their results). */
const NO_LOCKED: AtlasCollection[] = [];

/**
 * The structure of the atlas for a lens (`lens`: a classification scheme's ID or COLLECTIONS_LENS; "" = not chosen yet,
 * pending): the collection tree, or the scheme's concepts with documents (`buildConceptTree`) from the shared taxonomy and
 * the lens counts. `real`: container name → documents it actually holds, recorded once its documents loaded (a concept's
 * own count is an estimate until then).
 */
export function useAtlasLens(lens: string, real: Readonly<Record<string, number>>): AtlasLensData {
  const taxonomy = useTaxonomy("classification");
  const unclassifiedLabel = useMessages(mapText).kinds.unclassified;
  const t = taxonomy.data;
  const scheme = lens === COLLECTIONS_LENS ? undefined : schemeByName(t, lens);
  const schemeName = scheme?.name ?? "";
  const collections = useAtlasTree({ enabled: lens === COLLECTIONS_LENS });
  const lensCounts = useLensCounts(schemeName);
  const input = useMemo<ConceptInput[]>(
    () =>
      lensCounts.published.map((c) => {
        const name = c.name ?? "";
        const look = conceptLook(t, name);
        return { name, displayName: conceptLabel(t, name), definition: c.definition, broader: c.broader, icon: look.icon, color: look.color };
      }),
    [lensCounts.published, t],
  );
  const roots = useMemo(
    () =>
      scheme
        ? buildConceptTree(input, lensCounts.counts, { name: unclassifiedName(schemeName), count: lensCounts.unclassified, displayName: unclassifiedLabel }, real)
        : [],
    [scheme, schemeName, input, lensCounts.counts, lensCounts.unclassified, real, unclassifiedLabel],
  );
  const placesOf = useMemo(() => {
    if (!scheme) return parentPlaces;
    const drawn = new Set<string>();
    (function walk(list: readonly AtlasCollection[]) {
      for (const c of list) {
        if (c.kind === "concept") drawn.add(c.name);
        walk(c.kids);
      }
    })(roots);
    return (item: Item) => conceptPlaces(t, schemeName, drawn, item);
  }, [scheme, schemeName, roots, t]);
  if (!scheme)
    return {
      roots: collections.roots,
      locked: collections.locked,
      items: collections.items,
      documents: collections.roots.reduce((a, r) => a + r.count, 0),
      unclassified: 0,
      placesOf,
      isPending: lens !== COLLECTIONS_LENS || collections.isPending,
      isError: collections.isError,
      error: collections.error,
      refetch: collections.refetch,
    };
  return {
    scheme,
    roots,
    locked: NO_LOCKED,
    items: collections.items,
    documents: lensCounts.total,
    unclassified: lensCounts.unclassified,
    placesOf,
    isPending: lensCounts.isPending,
    isError: lensCounts.isError,
    error: lensCounts.error,
    refetch: lensCounts.refetch,
  };
}

// i18n-exempt: Vietnamese overview-style titles are matched in document titles (content), not shown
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
  /** A concept or Not classified container's documents loaded: how many it actually holds. */
  onTotal: (container: string, total: number) => void;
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
export function useAtlasDocsModel(onTotal: AtlasDocsModel["onTotal"]): AtlasDocsModel {
  const { toResource } = useKnowledgeModel();
  const popular = usePopularRanks();
  return useMemo(() => ({ toResource, popular, onTotal }), [toResource, popular, onTotal]);
}

/**
 * The documents a container draws (spec §3.3): a collection's own published documents; a concept's published documents
 * filed under it but under none of its drawn narrower concepts (`document.concepts` is hierarchical); Not classified's
 * published documents with no concept of the scheme.
 */
function containerFilter(c: AtlasCollection): string {
  if (c.kind === "collection") return `parentItem = ${quote(c.name)} AND ${PUBLISHED_DOCS}`;
  // Not classified is named `{scheme}/unclassified` (`unclassifiedName`).
  if (c.kind === "unclassified") return `${PUBLISHED_DOCS} AND NOT document.concepts:${quote(c.name.slice(0, c.name.lastIndexOf("/")))}`;
  return [PUBLISHED_DOCS, `document.concepts:${quote(c.name)}`, ...(c.narrower ?? []).map((n) => `NOT document.concepts:${quote(n)}`)].join(" AND ");
}

/**
 * A container's published documents in the standard order; `enabled` once its boxes are near the view at a zoom that
 * shows titles. One page (an open cluster lists at most CLUSTER_MAX), by name; the standard order applies within it. A
 * concept or Not classified container also reports how many documents it actually holds (`onTotal`), so the atlas can
 * correct an estimated box.
 */
export function useContainerDocs(container: AtlasCollection | undefined, enabled: boolean) {
  const { id } = useWorkspace();
  const model = useContext(AtlasDocsContext);
  if (!model) throw new Error("useContainerDocs needs an AtlasDocsContext provider");
  const filter = container ? containerFilter(container) : "";
  const byList = container?.kind === "collection";
  const query = useQuery({
    queryKey: atlasKeys.docs(id, container?.name ?? "", filter),
    queryFn: async (): Promise<{ items: Item[]; total?: number }> => {
      if (byList) return { items: (await listItems(id, { filter, orderBy: "displayName", view: "BASIC", pageSize: CLUSTER_MAX })).items ?? [] };
      const res = await searchItems(id, { filter, orderBy: "displayName", pageSize: CLUSTER_MAX });
      const items = (res.results ?? []).flatMap((r) => (r.item ? [r.item] : []));
      return { items, total: items.length < CLUSTER_MAX ? items.length : (res.totalSize ?? items.length) };
    },
    enabled: enabled && !!container,
    staleTime: 60_000,
  });
  const docs = useMemo(
    () =>
      orderDocuments(
        (query.data?.items ?? []).map((i) => model.toResource(i)),
        model.popular,
      ),
    [query.data, model],
  );
  const total = query.data?.total;
  const name = container?.name;
  const { onTotal } = model;
  useEffect(() => {
    if (name && total !== undefined) onTotal(name, total);
  }, [name, total, onTotal]);
  return { ...query, docs };
}

/**
 * Find in the map: container names (collections, concepts) match on the client; documents come from the workspace search
 * (titles and content, permission-filtered), grouped by the containers that draw them in the lens (`placesOf`: a
 * collection, or each concept of the scheme it is filed under). The search itself doesn't depend on the lens.
 */
export function useAtlasSearch(q: string, toResource: AtlasDocsModel["toResource"], placesOf: (item: Item) => string[]) {
  const { id } = useWorkspace();
  const query = useQuery({
    queryKey: atlasKeys.search(id, q),
    queryFn: () => searchItems(id, { query: q, filter: PUBLISHED_DOCS, pageSize: 50 }),
    enabled: q.length >= 2,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  // The maps change only with the results and the lens, so the layout (which depends on them) is not rebuilt on unrelated renders.
  const found = useMemo(() => {
    const byContainer = new Map<string, string[]>();
    const docs = new Map<string, Resource>();
    for (const r of query.data?.results ?? []) {
      const item: Item | undefined = r.item;
      if (!item?.name) continue;
      const res = toResource(item);
      if (res.isPersonal) continue;
      const places = placesOf(item);
      if (!places.length) continue;
      docs.set(item.name, res);
      for (const place of places) {
        const list = byContainer.get(place);
        if (list) list.push(item.name);
        else byContainer.set(place, [item.name]);
      }
    }
    return { byContainer, docs };
  }, [query.data, toResource, placesOf]);
  return { ...found, isFetching: query.isFetching, isError: query.isError, settled: !query.isPending || q.length < 2 };
}

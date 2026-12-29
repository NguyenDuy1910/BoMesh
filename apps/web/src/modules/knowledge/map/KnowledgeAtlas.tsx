"use client";

import { Button, Dropdown, Label, Separator } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { EmptyState, ErrorState, IconButton, LinkButton, SearchInput } from "@/components/ui";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronsDownUpIcon,
  ChevronsIcon,
  FileBlankIcon,
  FolderIcon,
  LibraryIcon,
  ListTreeIcon,
  LockIcon,
  MaximizeIcon,
  MinusIcon,
  NetworkIcon,
  PlusIcon,
  RetryIcon,
  SearchIcon,
  ShieldCheckIcon,
  TargetIcon,
  XIcon,
} from "@/components/ui/icons";
import { mapText } from "@/i18n/messages/map";
import { samplesText } from "@/i18n/messages/samples";
import { resourceId } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useRequireMember } from "@/modules/auth/gate";
import { taxonomyHref } from "@/modules/curation";
import { SampleEmpty } from "@/modules/samples";

import type { ConceptScheme, Item } from "../api";
import { BaseMark } from "../bases/components/BaseMark";
import { RequestAccessCta } from "../bases/components/RequestAccessDialog";
import { conceptIcon } from "../conceptIcon";
import { catalogHref, conceptHref } from "../model";
import { useTaxonomy } from "../queries";
import { resourceKey, schemeIconName, schemeLabel, type Taxonomy } from "../taxonomy";
import { MapBackdrop } from "./MapBackground";
import { ConceptMark, containerLook, DocGroup, DocRow, NearViewContext, OrgNode, SearchDoc, WorkspaceNode } from "./AtlasNodes";
import { edgePath, layoutAtlas, relatedTo, type AtlasCollection, type AtlasLayout, type AtlasNode } from "./layout";
import { narrowTree, queryWords, wordHits } from "./match";
import { AtlasDocsContext, COLLECTIONS_LENS, lensSchemes, useAtlasDocsModel, useAtlasLens, useAtlasSearch, useContainerDocs } from "./queries";
import { useAtlasView } from "./useAtlasView";

const NEW_DAYS = 14;

/** Rounded to one decimal so a resize only re-lays out when the canvas actually changes shape. */
const aspectOf = (el: HTMLElement | null) => {
  const r = el?.getBoundingClientRect();
  if (r?.width && r.height) return Math.round((r.width / r.height) * 10) / 10;
  if (typeof window === "undefined") return 1.6;
  return Math.round(((window.innerWidth - (window.innerWidth >= 1024 ? 280 : 32)) / Math.max(320, window.innerHeight - 190)) * 10) / 10;
};

/** What the Knowledge map's header says about the atlas: documents the caller can read, then what the lens draws. */
export type AtlasStats =
  | { kind: "collections"; documents: number; collections: number; levels: number }
  | { kind: "concepts"; documents: number; tops: number; unclassified: number };

const lensKey = (ws: string) => `bomesh.atlas.lens.${ws}`;

/**
 * The lens the atlas is drawn by (spec "Knowledge map by classification" §1), kept per workspace: the one chosen last
 * while it can still be drawn, else the first classification scheme with published concepts (Browse's default lens),
 * else Collections. "" while the taxonomy loads.
 */
function useLens(ws: string) {
  const taxonomy = useTaxonomy("classification");
  const schemes = useMemo(() => lensSchemes(taxonomy.data), [taxonomy.data]);
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  const wanted = picked[ws] ?? (typeof window === "undefined" ? null : window.localStorage.getItem(lensKey(ws)));
  const ids = schemes.map((s) => resourceKey(s.name));
  const lens = taxonomy.isPending ? "" : wanted && (wanted === COLLECTIONS_LENS || ids.includes(wanted)) ? wanted : (ids[0] ?? COLLECTIONS_LENS);
  const choose = useCallback(
    (next: string) => {
      window.localStorage.setItem(lensKey(ws), next);
      setPicked((p) => ({ ...p, [ws]: next }));
    },
    [ws],
  );
  return { lens, schemes, choose, taxonomy: taxonomy.data };
}

/** Browse filtered to a container: a concept's page, or its root collection's documents; Not classified has none. */
function openHref(t: Taxonomy, c: AtlasCollection, root: string): string | undefined {
  if (c.kind === "concept") return conceptHref(t, c.name);
  if (c.kind === "collection") return catalogHref({ filters: { kb: [resourceId(root)] } });
  return undefined;
}

/**
 * The Knowledge Atlas (preview `features/atlas.js`): the workspace's documents on one canvas, drawn by a lens — a
 * classification scheme (its top concepts as territories, narrower concepts inside) or the collections, folders and their
 * documents. One read draws the structure; documents load per container while their boxes are near the view. Pan and
 * zoom never re-render (useAtlasView); folding re-lays out in a few milliseconds and keeps the folded box where it was on
 * screen.
 */
export function KnowledgeAtlas({ onStats }: { onStats?: (s: AtlasStats) => void }) {
  const ws = useWorkspace();
  const m = useMessages();
  const tm = useMessages(mapText);
  const requireMember = useRequireMember();
  const { lens, schemes, choose, taxonomy } = useLens(ws.id);
  /** Container name → documents it actually holds, once loaded and different from the estimate. */
  const [real, setReal] = useState<Readonly<Record<string, number>>>({});
  const tree = useAtlasLens(lens, real);
  const scheme = tree.scheme;
  const schemeName = scheme ? schemeLabel(scheme) : "";

  /** Estimated documents per concept container, to record only the real numbers that differ. */
  const estimates = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const m = new Map<string, number>();
    (function walk(list: readonly AtlasCollection[]) {
      for (const c of list) {
        if (c.kind !== "collection") m.set(c.name, c.direct);
        walk(c.kids);
      }
    })(tree.roots);
    estimates.current = m;
  }, [tree.roots]);
  const onTotal = useCallback((name: string, total: number) => {
    const estimate = estimates.current.get(name);
    if (estimate === undefined || estimate === total) return;
    setReal((r) => (r[name] === total ? r : { ...r, [name]: total }));
  }, []);
  const docsModel = useAtlasDocsModel(onTotal);

  const viewport = useRef<HTMLDivElement | null>(null);
  /** The canvas element as state: lazy loading observes against it, and pan/zoom listeners attach once it exists. */
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const viewportRef = useCallback((el: HTMLDivElement | null) => {
    viewport.current = el;
    setCanvas(el);
  }, []);
  const world = useRef<HTMLDivElement>(null);
  const zoomLabel = useRef<HTMLButtonElement>(null);
  const view = useAtlasView(ws.id, viewport, world, zoomLabel, !!canvas);
  const far = view.band === "far";

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [clustersOpen, setClustersOpen] = useState<Record<string, boolean>>({});
  const [expandAll, setExpandAll] = useState(false);
  const [showDocs, setShowDocs] = useState(true);
  const [sel, setSel] = useState("");
  const [q, setQ] = useState("");
  const term = useDeferredValue(q.trim());
  const [debounced, setDebounced] = useState("");
  // A visitor's words wait in the field: searching documents is a member's step, run on Enter once they've signed in.
  useEffect(() => {
    if (ws.visitor && term) return;
    const t = window.setTimeout(() => setDebounced(term), 250);
    return () => window.clearTimeout(t);
  }, [term, ws.visitor]);
  const search = useAtlasSearch(debounced, docsModel.toResource, tree.placesOf);
  const words = useMemo(() => (debounced ? queryWords(debounced) : []), [debounced]);

  const [aspect, setAspect] = useState(() => aspectOf(null));
  useEffect(() => {
    if (!canvas) return;
    const ro = new ResizeObserver(() => setAspect(aspectOf(canvas)));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [canvas]);
  /** Lanes are kept per lens, canvas shape and search state, so folding never moves a territory to another lane. */
  const lanes = useRef(new Map<string, number>());

  const searching = words.length > 0;
  const matches = searching ? search.byContainer : null;
  const shown = useMemo(() => {
    if (!matches) return { roots: tree.roots, locked: tree.locked };
    const roots = tree.roots.map((r) => narrowTree(r, words, matches)).filter((r): r is AtlasCollection => !!r);
    return { roots, locked: [] };
  }, [tree.roots, tree.locked, words, matches]);

  const layout = useMemo(() => {
    const shape = aspect >= 1.3 ? "wide" : aspect >= 0.8 ? "square" : "tall";
    const key = `${lens}:${shape}:${matches ? `q${shown.roots.length}` : ""}`;
    const L = layoutAtlas(shown.roots, shown.locked, {
      collapsed,
      clustersOpen,
      expandAll,
      showDocs,
      aspect,
      matches,
      lanes: lanes.current.get(key),
    });
    // The layout also runs while the tree loads (no territories): pinning its single lane would stack the whole map.
    if (L.territories.length) lanes.current.set(key, L.lanes);
    return L;
  }, [lens, shown, collapsed, clustersOpen, expandAll, showDocs, aspect, matches]);

  const stats = useMemo<AtlasStats>(() => {
    if (scheme)
      return {
        kind: "concepts",
        documents: tree.documents,
        tops: tree.roots.filter((r) => r.kind === "concept").length,
        unclassified: tree.unclassified,
      };
    const deepest = (c: AtlasCollection): number => Math.max(c.depth, ...c.kids.map(deepest));
    return {
      kind: "collections",
      documents: tree.documents,
      collections: tree.roots.length + tree.locked.length,
      levels: tree.roots.length ? Math.max(...tree.roots.map(deepest)) + 1 : 0,
    };
  }, [scheme, tree.documents, tree.roots, tree.locked, tree.unclassified]);
  useEffect(() => onStats?.(stats), [stats, onStats]);

  const selected = sel ? layout.byId.get(sel) : undefined;
  const related = useMemo(() => relatedTo(selected), [selected]);

  /* Folding keeps the folded box where it was on screen: measure before, nudge the view after the new layout commits. */
  const keep = useRef<{ id: string; left: number; top: number } | null>(null);
  const remember = (id: string) => {
    const r = world.current?.querySelector(`[data-node="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    keep.current = r ? { id, left: r.left, top: r.top } : null;
  };
  useLayoutEffect(() => {
    const k = keep.current;
    if (!k) return;
    keep.current = null;
    const r = world.current?.querySelector(`[data-node="${CSS.escape(k.id)}"]`)?.getBoundingClientRect();
    if (r) view.nudge(k.left - r.left, k.top - r.top);
  }, [layout, view]);

  /** Latest layout for the stable callbacks below (boxes are memoized; a new callback per layout would re-render them all). */
  const current = useRef(layout);
  useLayoutEffect(() => {
    current.current = layout;
  }, [layout]);
  const onToggle = useCallback((id: string) => {
    const n = current.current.byId.get(id);
    if (!n) return;
    remember(id);
    setCollapsed((c) => ({ ...c, [id]: !!n.open }));
  }, []);
  const onSelect = useCallback((id: string) => setSel((s) => (s === id ? "" : id)), []);
  const onMore = useCallback((container: string) => {
    remember(`c:${container}`);
    setClustersOpen((c) => ({ ...c, [container]: !c[container] }));
  }, []);

  const fitAll = () => view.fit({ x: 0, y: 0, w: layout.W, h: layout.H });

  /* A new lens clears the selection and fits the atlas once its structure is drawn (folding and the search stay). */
  const fitNext = useRef(false);
  const onLens = (next: string) => {
    if (next === lens) return;
    choose(next);
    setSel("");
    fitNext.current = true;
  };
  useLayoutEffect(() => {
    if (!fitNext.current || tree.isPending) return;
    fitNext.current = false;
    if (!layout.territories.length) return;
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        const L = current.current;
        view.fit({ x: 0, y: 0, w: L.W, h: L.H });
      }),
    );
  }, [layout, tree.isPending, view]);

  /* Hovering a box lights its path back to the workspace (straight on the SVG: no re-render). */
  const onHover = useCallback((e: React.MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-node]");
    const svg = world.current?.querySelector("svg");
    if (!svg) return;
    svg.querySelectorAll(".ae.is-hot").forEach((p) => p.classList.remove("is-hot"));
    if (!el) return;
    for (const id of [...(el.dataset.anc ?? "").split(" "), el.dataset.node ?? ""])
      if (id) svg.querySelector(`[data-to="${CSS.escape(id)}"]`)?.classList.add("is-hot");
  }, []);
  const down = useRef<{ x: number; y: number } | null>(null);

  const territoryOf = (n: AtlasNode | undefined) => (n ? layout.byId.get(n.anc[1] ?? n.id) : undefined);
  /** The root collection a document opens with (Request access on a locked one); a classification lens has none. */
  const rootOf = (n: AtlasNode) => (scheme ? undefined : (n.anc[1] ?? n.coll?.name));

  // Rebuilt only with the layout or the selection, so other renders (zoom band, lazy loads) keep every box memoized.
  const edges = useMemo(
    () =>
      layout.nodes.flatMap((p) =>
        p.kids.map((c) => (
          <path
            key={c.id}
            className={clsx("ae", related && (related.has(c.id) && related.has(p.id) ? "is-related" : "is-dim"))}
            style={c.tone ? ({ "--tone": c.tone } as CSSProperties) : undefined}
            data-to={c.id}
            d={edgePath(p, c)}
          />
        )),
      ),
    [layout, related],
  );
  const containers = useMemo(() => {
    const m = new Map<string, AtlasNode[]>();
    for (const n of layout.nodes)
      if ((n.kind === "doc" || n.kind === "cluster") && n.coll && !n.docName) m.set(n.coll.name, [...(m.get(n.coll.name) ?? []), n]);
    return [...m];
  }, [layout]);

  if (tree.isPending)
    return (
      <div className="atlas atlas--skel" aria-busy="true" aria-label={m.common.loading}>
        <div className="atlas__viewport">
          {[0, 1, 2].map((i) => (
            <div key={i} className="atlas-skel" style={{ top: 40 + i * 150 }}>
              <span className="skeleton" />
              <span className="skeleton" />
              <span className="skeleton" />
            </div>
          ))}
        </div>
      </div>
    );
  if (tree.isError) return <ErrorState error={tree.error} onRetry={() => void tree.refetch()} />;
  if (!tree.roots.length && !tree.locked.length) return <EmptyAtlas />;

  const dimOf = (id: string) => !!related && !related.has(id);
  // The workspace's map background: fixed behind the viewport (never pans or zooms), under a wash in the theme's colours.
  const bg = ws.settings?.branding?.mapBackground;
  const lensName = schemeName || tm.kinds.collections;

  return (
    <AtlasDocsContext.Provider value={docsModel}>
      <div
        className={clsx("atlas", `is-${view.band}`, related && "has-sel", bg?.imageUri && "has-bg")}
        onKeyDown={(e) => e.key === "Escape" && sel && (setSel(""), viewport.current?.focus())}
      >
        {bg?.imageUri ? <MapBackdrop src={bg.imageUri} strength={bg.strength} /> : null}
        <div
          ref={viewportRef}
          className="atlas__viewport"
          tabIndex={0}
          role="region"
          aria-label={tm.atlas.label}
          onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
          onClick={(e) => {
            const d = down.current;
            if (!sel || (e.target as Element).closest(".an") || (d && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4)) return;
            setSel("");
          }}
        >
          <NearViewContext.Provider value={canvas}>
            <div ref={world} className="atlas__world" style={{ width: layout.W, height: layout.H }} onMouseOver={onHover}>
              {layout.territories.map((t) => {
                const c = t.coll;
                const item = tree.items.get(t.id);
                const href = t.locked ? undefined : openHref(taxonomy, c, t.id);
                return (
                  <section
                    key={t.id}
                    className={clsx("atlas-band", t.locked && "atlas-band--locked", c.kind === "unclassified" && "atlas-band--plain", dimOf(t.id) && "is-dim")}
                    style={{
                      left: t.x,
                      top: t.y,
                      width: t.w,
                      height: t.h,
                      ...(t.locked || !c.tone ? {} : ({ "--tone": c.tone } as CSSProperties)),
                    }}
                    aria-label={c.displayName}
                  >
                    <header className="atlas-band__head">
                      {c.kind !== "collection" ? <ConceptMark c={c} /> : item ? <BaseMark base={item} size={20} locked={t.locked} /> : null}
                      <span className="atlas-band__name" translate="no">
                        {c.displayName}
                      </span>
                      <span className="atlas-band__desc" translate="no">
                        {t.locked ? tm.atlas.restrictedAsk : c.description}
                      </span>
                      {href ? (
                        <NextLink className="atlas-band__open" href={href}>
                          {tm.atlas.openInKnowledge}
                          <ArrowRightIcon className="i i-xs" aria-hidden />
                        </NextLink>
                      ) : null}
                    </header>
                  </section>
                );
              })}
              <svg className="atlas__edges" width={layout.W} height={layout.H} aria-hidden>
                {edges}
              </svg>
              <WorkspaceNode node={layout.ws} dim={dimOf("ws")} name={ws.workspace.displayName ?? ""} logo={ws.workspace.logoUri} />
              {layout.nodes.map((n) =>
                n.kind === "root" || n.kind === "org" || n.kind === "locked" ? (
                  <OrgNode
                    key={n.id}
                    node={n}
                    dim={dimOf(n.id)}
                    scheme={schemeName}
                    selected={sel === n.id}
                    words={words}
                    onSelect={onSelect}
                    onToggle={onToggle}
                  />
                ) : n.kind === "doc" && n.docName && search.docs.get(n.docName) ? (
                  <SearchDoc key={n.id} node={n} r={search.docs.get(n.docName)!} words={words} root={rootOf(n)} dim={dimOf(n.id)} />
                ) : null,
              )}
              {containers.map(([container, nodes]) => (
                <DocGroup
                  key={container}
                  nodes={nodes}
                  container={nodes[0].coll!}
                  root={rootOf(nodes[0])}
                  tone={nodes[0].tone}
                  dim={dimOf(nodes[0].id)}
                  far={far}
                  onMore={onMore}
                />
              ))}
            </div>
          </NearViewContext.Provider>
        </div>

        <div className="atlas-toolbar" role="toolbar" aria-label={tm.atlas.tools}>
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder={tm.atlas.find}
            className="atlas-toolbar__search"
            onSubmit={() => {
              if (ws.visitor) {
                if (term) requireMember("search", () => setDebounced(term));
                return;
              }
              const hit = layout.nodes.find(
                (n) => n.kind === "doc" || ((n.kind === "org" || n.kind === "root") && wordHits(n.coll!.displayName, words)),
              );
              if (hit) view.focus(hit);
            }}
          />
          <span className="atlas-toolbar__count num" aria-live="polite">
            {searching
              ? search.settled
                ? shown.roots.length
                  ? tm.atlas.matched(
                      // A document filed under several concepts is drawn under each: count the documents found, once.
                      scheme ? search.docs.size : shown.roots.reduce((a, r) => a + r.count, 0),
                    )
                  : ""
                : tm.atlas.searching
              : plural(stats.documents, "document")}
          </span>
          {schemes.length ? (
            <Dropdown>
              <Button size="sm" variant="ghost" className="atlas-goto" aria-label={tm.atlas.viewByNamed({ name: lensName })}>
                <span translate="no">{lensName}</span>
                <ChevronDownIcon className="i i-sm" aria-hidden />
              </Button>
              <Dropdown.Popover placement="bottom start">
                <Dropdown.Menu aria-label={tm.atlas.viewBy} selectionMode="single" selectedKeys={[lens]} onAction={(k) => onLens(String(k))}>
                  {schemes.map((s) => {
                    const Icon = conceptIcon(schemeIconName(s.name));
                    const id = resourceKey(s.name);
                    return (
                      <Dropdown.Item key={id} id={id} textValue={schemeLabel(s)}>
                        <Icon className="i" aria-hidden />
                        <Label translate="no">{schemeLabel(s)}</Label>
                        <Dropdown.ItemIndicator />
                      </Dropdown.Item>
                    );
                  })}
                  <Separator />
                  <Dropdown.Item id={COLLECTIONS_LENS} textValue={tm.kinds.collections}>
                    <LibraryIcon className="i" aria-hidden />
                    <Label>{tm.kinds.collections}</Label>
                    <Dropdown.ItemIndicator />
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          ) : null}
          <span className="atlas-toolbar__sep" aria-hidden />
          <IconButton
            icon={ListTreeIcon}
            tip={showDocs ? tm.atlas.hideDocs : tm.atlas.showDocs}
            size="sm"
            onPress={() => setShowDocs((s) => !s)}
            className={clsx(!showDocs && "is-pressed")}
          />
          <IconButton
            icon={ChevronsIcon}
            tip={tm.atlas.expandAll}
            size="sm"
            onPress={() => {
              setCollapsed({});
              setExpandAll(true);
              setShowDocs(true);
            }}
          />
          <IconButton
            icon={ChevronsDownUpIcon}
            tip={tm.atlas.collapseAll}
            size="sm"
            onPress={() => {
              setExpandAll(false);
              setClustersOpen({});
              setCollapsed(Object.fromEntries(layout.nodes.filter((n) => n.kind === "org").map((n) => [n.id, true])));
              window.requestAnimationFrame(() => window.requestAnimationFrame(fitAll));
            }}
          />
          <Dropdown>
            <Button size="sm" variant="ghost" className="atlas-goto atlas-goto--places">
              {tm.atlas.goTo}
              <ChevronDownIcon className="i i-sm" aria-hidden />
            </Button>
            <Dropdown.Popover placement="bottom start">
              <Dropdown.Menu aria-label={scheme ? tm.atlas.goToTop : tm.atlas.goToCollection}>
                {layout.territories.map((t) => {
                  const Icon = t.locked ? LockIcon : containerLook(t.coll, "").Icon;
                  return (
                    <Dropdown.Item
                      key={t.id}
                      id={t.id}
                      textValue={t.coll.displayName}
                      onAction={() => {
                        setCollapsed((c) => ({ ...c, [t.id]: false }));
                        // A selected box elsewhere would leave the territory you went to dimmed.
                        setSel("");
                        view.fit({ x: t.x, y: t.y, w: t.w, h: t.h });
                      }}
                    >
                      <Icon className="i" aria-hidden />
                      <Label className="truncate" translate="no">
                        {t.coll.displayName}
                      </Label>
                    </Dropdown.Item>
                  );
                })}
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>

        <div className="atlas-zoom" role="toolbar" aria-label={tm.atlas.zoom}>
          <IconButton icon={MinusIcon} tip={tm.atlas.zoomOut} size="sm" onPress={() => view.zoomBy(0.8)} />
          <button ref={zoomLabel} type="button" className="atlas-zoom__level num" title={tm.atlas.zoom100} onClick={view.zoomTo100}>
            100%
          </button>
          <IconButton icon={PlusIcon} tip={tm.atlas.zoomIn} size="sm" onPress={() => view.zoomBy(1.25)} />
          <span className="atlas-toolbar__sep" aria-hidden />
          <IconButton icon={MaximizeIcon} tip={tm.atlas.fit} size="sm" onPress={fitAll} />
          <IconButton
            icon={RetryIcon}
            tip={tm.atlas.reset}
            size="sm"
            onPress={() => {
              setCollapsed({});
              setClustersOpen({});
              setExpandAll(false);
              setShowDocs(true);
              setSel("");
              setQ("");
              lanes.current.clear();
              view.reset();
            }}
          />
        </div>

        <Legend scheme={scheme} />
        {selected ? (
          <Inspector
            node={selected}
            scheme={scheme}
            layout={layout}
            items={tree.items}
            taxonomy={taxonomy}
            far={far}
            onClose={() => setSel("")}
            onToggle={onToggle}
            onFocus={() => view.focus(selected)}
            territory={territoryOf(selected)}
          />
        ) : null}
        {searching && search.settled && !shown.roots.length ? (
          <div className="atlas-nomatch">
            <EmptyState
              icon={SearchIcon}
              title={tm.atlas.noMatch({ q: debounced })}
              description={
                scheme ? tm.atlas.noMatchConcepts : tm.atlas.noMatchCollections
              }
              compact
              actions={
                <LinkButton href={catalogHref({ q: debounced })} size="sm">
                  {tm.atlas.searchInKnowledge}
                </LinkButton>
              }
            />
          </div>
        ) : null}
      </div>
    </AtlasDocsContext.Provider>
  );
}

/**
 * What the map shows and what the marks mean. A classification lens: each territory is a top concept of the scheme, and
 * (when the scheme takes several labels) a document appears under each of its concepts. Collections: Collection ›
 * Folder › Document (the contract has no level vocabulary).
 */
function Legend({ scheme }: { scheme?: ConceptScheme }) {
  const m = useMessages();
  const tm = useMessages(mapText);
  const marks = (
    <span className="atlas-legend__marks">
      <span>
        <ShieldCheckIcon className="i i-xs an-ok" aria-hidden />
        {m.state.verification.verified.label}
      </span>
      <span>
        <span className="an-new">{tm.nodes.new}</span>
        {tm.legend.changedRecently(NEW_DAYS)}
      </span>
    </span>
  );
  if (scheme) {
    const Icon = conceptIcon(schemeIconName(scheme.name));
    const max = scheme.cardinality?.max;
    return (
      <div className="atlas-legend">
        <span className="atlas-legend__lens">
          <Icon className="i i-xs" aria-hidden />
          <span>{tm.legend.eachTerritory({ scheme: schemeLabel(scheme) })}</span>
        </span>
        {max === undefined || max > 1 ? <span className="atlas-legend__also">{tm.legend.severalConcepts}</span> : null}
        {marks}
      </div>
    );
  }
  return (
    <div className="atlas-legend">
      <ol className="atlas-levels" aria-label={tm.legend.levels}>
        <li className="atlas-level">
          <LibraryIcon className="i i-xs" aria-hidden />
          <span>{tm.kinds.collection}</span>
        </li>
        <li className="atlas-level">
          <FolderIcon className="i i-xs" aria-hidden />
          <span>{tm.kinds.folder}</span>
        </li>
        <li className="atlas-level atlas-level--leaf">
          <FileBlankIcon className="i i-xs" aria-hidden />
          <span>{tm.kinds.document}</span>
        </li>
      </ol>
      {marks}
    </div>
  );
}

/** The selected box: what it is, its path, counts and description, the first documents in it, and what to do next. */
function Inspector({
  node,
  scheme,
  layout,
  items,
  taxonomy,
  far,
  onClose,
  onToggle,
  onFocus,
  territory,
}: {
  node: AtlasNode;
  scheme: ConceptScheme | undefined;
  layout: AtlasLayout;
  items: ReadonlyMap<string, Item>;
  taxonomy: Taxonomy;
  /** Far zoom: the first documents wait for a closer look, like the boxes on the canvas. */
  far: boolean;
  onClose: () => void;
  onToggle: (id: string) => void;
  onFocus: () => void;
  territory: AtlasNode | undefined;
}) {
  const { can } = useWorkspace();
  const tm = useMessages(mapText);
  const c = node.coll;
  const docs = useContainerDocs(c, !!c && node.kind !== "locked" && c.direct > 0 && !far);
  if (!c) return null;
  const close = <IconButton icon={XIcon} tip={tm.inspector.close} size="sm" onPress={onClose} />;
  if (node.kind === "locked") {
    const item = items.get(node.id);
    return (
      <aside className="atlas-inspector" aria-label={tm.inspector.label}>
        <div className="atlas-inspector__head">
          <span className="an__icon">
            <LockIcon className="i" aria-hidden />
          </span>
          <div className="grow">
            <div className="an__type">{tm.kinds.restricted}</div>
            <h2 className="atlas-inspector__title" translate="no">
              {c.displayName}
            </h2>
          </div>
          {close}
        </div>
        <p className="atlas-inspector__desc">{tm.inspector.membersOnly}</p>
        {item ? (
          <div className="atlas-inspector__actions">
            <RequestAccessCta base={item} variant="primary" />
          </div>
        ) : null}
      </aside>
    );
  }
  const schemeName = scheme ? schemeLabel(scheme) : "";
  const { Icon, type: collectionType } = containerLook(c, schemeName);
  const type = c.kind === "collection" ? collectionType : schemeName;
  const path = node.anc
    .filter((id) => id !== "ws")
    .map((id) => layout.byId.get(id)?.coll?.displayName)
    .filter(Boolean);
  const first = docs.docs.slice(0, 5);
  const href = openHref(taxonomy, c, territory?.id ?? c.name);
  const edit = c.kind === "concept" && scheme && can("concepts.update") ? taxonomyHref(resourceKey(scheme.name), { node: resourceKey(c.name) }) : "";
  return (
    <aside className="atlas-inspector" style={c.tone ? ({ "--tone": c.tone } as CSSProperties) : undefined} aria-label={tm.inspector.label}>
      <div className="atlas-inspector__head">
        <span className="an__icon">
          <Icon className="i" aria-hidden />
        </span>
        <div className="grow">
          {type ? (
            <div className="an__type" translate="no">
              {type}
            </div>
          ) : null}
          <h2 className="atlas-inspector__title" translate="no">
            {c.displayName}
          </h2>
        </div>
        {close}
      </div>
      {path.length ? (
        <p className="atlas-inspector__path" translate="no">
          {path.join(" › ")}
        </p>
      ) : null}
      <p className="atlas-inspector__stats num">
        {plural(c.count, "document")}
        {c.kids.length ? ` · ${plural(c.kids.length, c.kind === "collection" ? "folder" : "narrower concept")}` : ""}
      </p>
      {c.description ? (
        <p className="atlas-inspector__desc" translate="no">
          {c.description}
        </p>
      ) : null}
      {c.alsoUnder?.length ? (
        <p className="atlas-inspector__path">
          {tm.inspector.alsoUnder}
          {": "}
          <span translate="no">{c.alsoUnder.join(", ")}</span>
        </p>
      ) : null}
      {c.direct > 0 ? (
        <div className="atlas-inspector__sec">
          <div className="atlas-inspector__label">{c.direct > first.length ? tm.inspector.hereCount(c.direct) : tm.inspector.here}</div>
          {first.length
            ? first.map((r) => <DocRow key={r.id} r={r} root={scheme ? undefined : territory?.id} />)
            : far
              ? null
              : Array.from({ length: Math.min(c.direct, 5) }, (_, i) => (
                  <span key={i} className="an-row an-row--skel" aria-hidden>
                    <span className="skeleton" />
                  </span>
                ))}
        </div>
      ) : null}
      <div className="atlas-inspector__actions">
        {node.hasKids ? (
          <Button size="sm" variant="tertiary" onPress={() => onToggle(node.id)}>
            {node.open ? <ChevronsDownUpIcon className="i" aria-hidden /> : <ChevronsIcon className="i" aria-hidden />}
            {node.open ? tm.nodes.collapse : tm.nodes.expand}
          </Button>
        ) : null}
        <Button size="sm" variant="tertiary" onPress={onFocus}>
          <TargetIcon className="i" aria-hidden />
          {tm.inspector.focus}
        </Button>
        {href ? (
          <LinkButton href={href} size="sm" icon={ArrowRightIcon}>
            {tm.atlas.openInKnowledge}
          </LinkButton>
        ) : null}
        {edit ? (
          <LinkButton href={edit} size="sm">
            {tm.inspector.editInStudio}
          </LinkButton>
        ) : null}
      </div>
    </aside>
  );
}

/** No published document yet (preview `emptyBody`): what the map will draw, and a finished answer meanwhile. */
function EmptyAtlas() {
  const t = useMessages(samplesText).empty.map;
  return <SampleEmpty icon={NetworkIcon} title={t.title} description={t.desc} kinds={["ANSWER"]} />;
}

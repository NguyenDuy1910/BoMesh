"use client";

import { Button, Dropdown, Header, Label, SearchField, Tooltip } from "@heroui/react";
import { usePrefetchQuery } from "@tanstack/react-query";
import clsx from "clsx";
import NextLink from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { startNewChat } from "@/components/shell/newChat";
import { Arriving } from "@/components/ui/Arriving";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { IconButton } from "@/components/ui/IconButton";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  AskIcon,
  BookIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GridIcon,
  ListIcon,
  NetworkIcon,
  PlusIcon,
  RetryIcon,
  SearchIcon,
  SortIcon,
  XIcon,
} from "@/components/ui/icons";
import { LinkButton } from "@/components/ui/LinkButton";
import { Page } from "@/components/ui/Page";
import { Pager } from "@/components/ui/Pager";
import { SectionTabs } from "@/components/ui/SectionTabs";
import { Segmented } from "@/components/ui/Segmented";
import { browseText } from "@/i18n/messages/browse";
import { samplesText } from "@/i18n/messages/samples";
import { resourceId } from "@/lib/api/client";
import { useAppear } from "@/lib/appear";
import { fmtNum, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { consumeVisitorWords, useRequireMember } from "@/modules/auth/gate";
import { MyFileButton, SampleEmpty } from "@/modules/samples";

import type { Concept, SearchItemsResult } from "../api";
import { CreateCollectionDialog } from "../bases/components/CreateCollectionDialog";
import { conceptToneProps } from "../components/ConceptTag";
import { ContributeButton, KnowledgeHeader } from "../components/KnowledgeHeader";
import { ResourceCard } from "../components/ResourceCard";
import { ResourceList, ResourceRow } from "../components/ResourceRow";
import { SearchProgress } from "../components/SearchProgress";
import { conceptIcon } from "../conceptIcon";
import { openCitation } from "../content/open";
import {
  conceptOrder,
  optionPicked,
  pickOption,
  plainSnippet,
  queryWithout,
  referenceOfResult,
  snippetOf,
  SORTS_CATALOG,
  understoodTerms,
  unpickOption,
  type AmbiguityOption,
  type CatalogSort,
  type QueryAmbiguity,
  type Resource,
  type UnderstoodTerm,
} from "../model";
import { openDocumentPreview } from "../preview/store";
import { savedItemsQuery, useKnowledgeBases, useKnowledgeModel, useSavedSearches } from "../queries";
import {
  conceptLabel,
  conceptState,
  narrowerOf,
  normLabel,
  resourceKey,
  schemeByName,
  schemeIconName,
  schemeLabel,
  schemeOfConcept,
  topConcepts,
  type Taxonomy,
} from "../taxonomy";
import {
  activeCount,
  anchorConcept,
  browseFacets,
  browseHref,
  browseQueryOf,
  defaultSort,
  describeParams,
  filterLabels,
  parseBrowseQuery,
  pageScheme,
  PER_PAGE,
  withConcept,
  type BrowseFacetDef,
  type BrowseFacetId,
  type BrowseParams,
} from "./catalog";
import { FilterBar, useFacetName } from "./FilterBar";
import { useFacetLabel } from "./labels";
import { LockedCollection, LockedNote } from "./LockedCollections";
import { useCatalog } from "./useCatalog";
import { ViewsMenu } from "./ViewsMenu";

/** Documents per meaning while an ambiguous term's results are grouped. */
const GROUP_TOP = 6;
/** Topics a lens lists before Show all; narrower concepts a topic names. */
const TILE_TOP = 10;
const TILE_KIDS = 3;
/** A scheme facet's options as concept notation → document count (counts roll up from narrower concepts). */
type Counts = (concept: string | undefined) => number;
const countsOf = (options: readonly { value: string; count: number | null }[] | undefined): Counts => {
  const map = new Map((options ?? []).map((o) => [o.value, o.count ?? 0]));
  return (concept) => map.get(resourceKey(concept)) ?? 0;
};
/** Narrower concepts holding documents, the busiest first. */
const withDocs = (t: Taxonomy, name: string, count: Counts) =>
  narrowerOf(t, name)
    .filter((k) => count(k.name))
    .sort((a, b) => count(b.name) - count(a.name));

/* ═══════════════ Landing: explore by each scheme ═══════════════ */

/**
 * A top concept as one row of a topic index (preview `tile`; GOV.UK's browse lists — rows, not boxes): its icon in its
 * family's tone, its name and one quiet line — its busiest narrower concepts ("A · B · C · +n more"), or what it means when
 * it has none — and a chevron. The whole row is the link; no count. The narrower names only say what's inside.
 */
function Topic({ concept: c, count, taxonomy: t, href }: { concept: Concept; count: Counts; taxonomy: Taxonomy; href: string }) {
  const bt = useMessages(browseText);
  const name = c.name ?? "";
  const { style, Icon } = conceptToneProps(t, name);
  const kids = withDocs(t, name, count);
  const named = kids.slice(0, TILE_KIDS);
  const rest = kids.slice(TILE_KIDS);
  const sep = (
    <span className="cat-topic__sep" aria-hidden>
      ·
    </span>
  );
  return (
    // Dozens of tiles, all to this same page with another filter: prefetching each only competes with the page's own requests.
    <NextLink className="cat-topic" href={href} prefetch={false} style={style}>
      <span className="cat-topic__ic" aria-hidden>
        <Icon className="i" />
      </span>
      <span className="cat-topic__main">
        <span className="cat-topic__name" translate="no">
          {conceptLabel(t, name)}
        </span>
        {c.definition && !named.length ? (
          <span className="cat-topic__def" translate="no">
            {c.definition}
          </span>
        ) : null}
        {named.length ? (
          <span className="cat-topic__kids">
            {named.map((k, i) => (
              <Fragment key={k.name}>
                {i ? sep : null}
                <span translate="no">{conceptLabel(t, k.name)}</span>
              </Fragment>
            ))}
            {rest.length ? (
              <>
                {sep}
                <span className="cat-topic__more" title={rest.map((k) => conceptLabel(t, k.name)).join(", ")}>
                  {bt.explore.moreKids(rest.length)}
                </span>
              </>
            ) : null}
          </span>
        ) : null}
      </span>
      <span className="cat-topic__chev" aria-hidden>
        <ChevronRightIcon className="i i-sm" />
      </span>
    </NextLink>
  );
}

/**
 * Explore by (preview `explorer`): one lens per classification scheme (compact tabs flush left; "Explore by" stays the
 * section's accessible name; with one scheme its name is the visible heading), then the lens's top concepts that hold
 * documents as a topic index (the first ten, then Show all). Until the catalog's counts arrive (`loading`) the tabs are
 * there and the index is skeleton rows of its size: one per top concept up to ten, and Show all's line when there are
 * more; the rows fade in (`appear`).
 */
function Explorer({
  schemes,
  lens,
  count,
  taxonomy: t,
  hrefOf,
  onLens,
  loading,
  appear,
}: {
  schemes: readonly BrowseFacetDef[];
  lens: BrowseFacetDef;
  count: Counts;
  taxonomy: Taxonomy;
  hrefOf: (concept: string) => string;
  onLens: (id: string) => void;
  loading: boolean;
  appear?: string;
}) {
  const bt = useMessages(browseText);
  const [allOf, setAllOf] = useState<Record<string, boolean>>({});
  const every = topConcepts(t, lens.scheme!);
  const tops = every.filter((c) => count(c.name));
  const all = !!allOf[lens.id];
  const shown = all ? tops : tops.slice(0, TILE_TOP);
  return (
    <section className="cat-explore" aria-labelledby="cat-explore-h">
      <div className="cat-explore__head">
        {schemes.length > 1 ? (
          <>
            <h2 id="cat-explore-h" className="sr-only">
              {bt.explore.label}
            </h2>
            <SectionTabs
              variant="primary"
              label={bt.explore.label}
              active={lens.id}
              onChange={onLens}
              items={schemes.map((s) => ({ id: s.id, label: s.label ?? "", icon: conceptIcon(schemeIconName(s.scheme)) }))}
            />
          </>
        ) : (
          <h2 id="cat-explore-h" className="cat-explore__title" translate="no">
            {lens.label}
          </h2>
        )}
      </div>
      {loading ? (
        // No counts yet: a row per top concept (ten at most) and Show all past ten; before the lens's concepts are in, a
        // full index's (ten rows and Show all), the usual shape.
        <TopicSkeletons rows={every.length ? Math.min(every.length, TILE_TOP) : TILE_TOP} more={!every.length || every.length > TILE_TOP} />
      ) : tops.length ? (
        <>
          <ul className={clsx("cat-topics", appear)}>
            {shown.map((c) => (
              <li key={c.name}>
                <Topic concept={c} count={count} taxonomy={t} href={hrefOf(c.name ?? "")} />
              </li>
            ))}
          </ul>
          {tops.length > TILE_TOP ? (
            <button type="button" className={clsx("cat-more cat-explore__more", appear)} onClick={() => setAllOf({ ...allOf, [lens.id]: !all })}>
              {all ? bt.showLess : bt.showAll(tops.length)}
            </button>
          ) : null}
        </>
      ) : (
        <p className={clsx("cat-none", appear)}>{bt.explore.nothingFiled}</p>
      )}
    </section>
  );
}

/** Topic rows while the counts load, laid out like {@link Topic} (icon, name, definition, narrower line) so nothing moves
 *  when the topics arrive; `more`: Show all's line under them. */
function TopicSkeletons({ rows, more }: { rows: number; more: boolean }) {
  return (
    <>
      <ul className="cat-topics" aria-hidden>
        {Array.from({ length: rows }, (_, i) => (
          <li key={i}>
            <div className="cat-topic cat-topic--skel">
              <span className="cat-topic__ic">
                <span className="skeleton cat-skel-ic" />
              </span>
              <span className="cat-topic__main">
                <span className="cat-topic__name">
                  <span className="skeleton skeleton--text" style={{ width: "40%" }} />
                </span>
                <span className="cat-topic__def">
                  <span className="skeleton skeleton--text" style={{ width: "85%" }} />
                </span>
                <span className="cat-topic__kids">
                  <span className="skeleton skeleton--text" style={{ width: "60%" }} />
                </span>
              </span>
            </div>
          </li>
        ))}
      </ul>
      {more ? (
        <span className="cat-more cat-explore__more" aria-hidden>
          <span className="skeleton skeleton--text" style={{ width: 72 }} />
        </span>
      ) : null}
    </>
  );
}

/* ═══════════════ A concept's page ═══════════════ */

/** A concept to go to (preview `conceptLink`): an outlined chip with its icon, name and count; `pressed` marks the one chosen
 *  and `to` is where pressing goes. */
function ConceptLink({
  concept,
  taxonomy: t,
  onPress,
  count,
  pressed,
  to = concept,
}: {
  concept: string;
  taxonomy: Taxonomy;
  onPress: (concept: string) => void;
  count?: number;
  pressed?: boolean;
  to?: string;
}) {
  const { style, Icon } = conceptToneProps(t, concept);
  return (
    <button type="button" className="cat-cl" style={style} aria-pressed={pressed} onClick={() => onPress(to)}>
      <Icon className="i i-xs" aria-hidden />
      <span className="truncate" translate="no">
        {conceptLabel(t, concept)}
      </span>
      {count ? <span className="cat-cl__n">{fmtNum(count)}</span> : null}
    </button>
  );
}

/**
 * The page of one concept (preview `conceptHeader`), laid out so moving within its family never moves the page. The header
 * belongs to the family's top concept — its scheme (back to the lens), icon, name and what it means — and ends in underline
 * tabs: All plus each narrower concept of the top concept that holds documents in the whole catalog (`order`), in that
 * order. Choosing a tab only marks it; filters change the counts (`count`), never the tabs. A chosen tab with narrower
 * concepts of its own shows them as chips under the tabs (pressing the chosen chip again goes back to the tab), then what
 * the chosen concept means and its related concepts. Other names and other parents stay in Classification: search already
 * says when a query matched another name.
 */
function ConceptHeader({
  concept: id,
  count,
  order,
  taxonomy: t,
  onConcept,
  onScheme,
}: {
  concept: string;
  count: Counts;
  order: Counts;
  taxonomy: Taxonomy;
  onConcept: (concept: string) => void;
  onScheme: (scheme: string) => void;
}) {
  const m = useMessages();
  const bt = useMessages(browseText).concept;
  const c = t.byName.get(id);
  if (!c) return null;
  // The line from the top concept down to this one, through first parents.
  const line: string[] = [id];
  for (let up = c.broader?.[0]; up && t.byName.has(up) && !line.includes(up); up = t.byName.get(up)?.broader?.[0]) line.unshift(up);
  const [top, branch = "", leaf = ""] = line;
  const tc = t.byName.get(top);
  const scheme = schemeByName(t, schemeOfConcept(id));
  const SchemeIcon = conceptIcon(schemeIconName(scheme?.name));
  const { style, Icon } = conceptToneProps(t, top);
  const kids = withDocs(t, top, order);
  const subs = branch ? withDocs(t, branch, order) : [];
  const related = (c.related ?? []).filter((x) => t.byName.has(x) && conceptState(t.byName.get(x)) === "PUBLISHED");
  const about = id !== top && c.definition;
  return (
    <header className="cat-concept" style={style}>
      <nav className="cat-crumbs" aria-label={bt.crumbs}>
        <button type="button" className="cat-crumb" onClick={() => onScheme(resourceKey(scheme?.name))}>
          <SchemeIcon className="i i-xs" aria-hidden />
          <span translate="no">{schemeLabel(scheme)}</span>
        </button>
      </nav>
      <div className="cat-concept__title">
        <span className="cat-concept__ic" aria-hidden>
          <Icon className="i" />
        </span>
        <h2 translate="no">{conceptLabel(t, top)}</h2>
      </div>
      {tc?.definition ? (
        <p className="cat-concept__def" translate="no">
          {tc.definition}
        </p>
      ) : null}
      {kids.length ? (
        <SectionTabs
          className="cat-sub"
          label={bt.narrower}
          active={branch || top}
          onChange={onConcept}
          items={[{ id: top, label: m.common.all, count: count(top) || null }, ...kids.map((k) => ({ id: k.name ?? "", label: conceptLabel(t, k.name), count: count(k.name) || null }))]}
        />
      ) : null}
      {subs.length ? (
        <div className="cat-concept__subs" role="group" aria-label={bt.narrowerOf({ name: conceptLabel(t, branch) })}>
          {subs.map((k) => (
            <ConceptLink key={k.name} concept={k.name ?? ""} taxonomy={t} onPress={onConcept} count={count(k.name)} pressed={k.name === leaf} to={k.name === leaf ? branch : k.name} />
          ))}
        </div>
      ) : null}
      {about || related.length ? (
        <div className="cat-concept__about">
          {about ? (
            <p className="cat-concept__def" translate="no">
              {c.definition}
            </p>
          ) : null}
          {related.length ? (
            <div className="cat-concept__facts">
              <span className="cat-concept__fact">
                <span className="cat-concept__k">{bt.related}</span>
                {related.map((x) => (
                  <ConceptLink key={x} concept={x} taxonomy={t} onPress={onConcept} />
                ))}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

/* ═══════════════ Search's reading ═══════════════ */

/**
 * What the search understood, right above the results (preview `interpLine`): each reading a removable chip in its
 * concept's color (× searches without it), with the words that named it when they are another of its names; a picked
 * meaning a chip too (× goes back to the choice); a term with several meanings offers one button per meaning — picking
 * one filters to it.
 */
function Interpretation({
  terms,
  picked,
  open,
  taxonomy: t,
  onDrop,
  onUnpick,
  onPick,
}: {
  terms: readonly UnderstoodTerm[];
  picked: readonly AmbiguityOption[];
  open: QueryAmbiguity | undefined;
  taxonomy: Taxonomy;
  onDrop: (term: UnderstoodTerm) => void;
  onUnpick: (option: AmbiguityOption) => void;
  onPick: (option: AmbiguityOption) => void;
}) {
  const bt = useMessages(browseText).interpretation;
  const chip = (key: string, scheme: string, concepts: readonly string[], via: string, onPress: () => void) => {
    const s = schemeLabel(schemeByName(t, scheme));
    const names = concepts.map((c) => conceptLabel(t, c)).join(", ");
    return (
      <button
        key={key}
        type="button"
        className="cat-chip cat-chip--concept"
        style={conceptToneProps(t, concepts[0]).style}
        aria-label={bt.searchWithout({ scheme: s, names })}
        onClick={onPress}
      >
        <span className="cat-chip__k" translate="no">{`${s}:`}</span>
        <span className="truncate" translate="no">
          {names}
        </span>
        {via ? <span className="cat-chip__via" translate="no">{`“${via}”`}</span> : null}
        <XIcon className="i i-xs" aria-hidden />
      </button>
    );
  };
  /** The words named a concept by another of its names ("cbvc"): worth showing, because it is the taxonomy doing the work. */
  const viaOtherName = (term: UnderstoodTerm) => {
    const c = term.concepts.length === 1 ? t.byName.get(term.concepts[0]) : undefined;
    return c && !(c.prefLabels ?? []).some((l) => normLabel(l.text) === normLabel(term.text)) ? term.text : "";
  };
  const chips = [
    ...terms.map((term) => chip(term.key, term.scheme, term.concepts, viaOtherName(term), () => onDrop(term))),
    ...picked.map((o) => chip(`pick:${o.scheme}:${o.displayName}`, o.scheme ?? "", o.concepts ?? [], "", () => onUnpick(o))),
  ];
  const options = (open?.options ?? []).filter((o) => o.concepts?.length);
  if (!chips.length && !options.length) return null;
  return (
    <div className="cat-interp" role="group" aria-label={bt.label}>
      {chips.length ? (
        <div className="cat-interp__row">
          <span className="cat-interp__k">{bt.understoodAs}</span>
          {chips}
        </div>
      ) : null}
      {open && options.length ? (
        <div className="cat-interp__row">
          <span className="cat-interp__k">{bt.canMean({ text: open.text ?? "" })}</span>
          {options.map((o) => {
            const tone = conceptToneProps(t, o.concepts![0]);
            const label = o.displayName || `${o.concepts!.map((c) => conceptLabel(t, c)).join(", ")} · ${schemeLabel(schemeByName(t, o.scheme))}`;
            return (
              <button key={`${o.scheme}:${label}`} type="button" className="cat-qopt" style={tone.style} onClick={() => onPick(o)}>
                <tone.Icon className="i i-xs" aria-hidden />
                <span className="truncate" translate="no">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/* ═══════════════ Loading and empty ═══════════════ */

/** A page of results while they load, each card laid out like `ResourceCard` (cover, a two-line title, its concept tag). */
const CardSkeletons = () => (
  <div className="cat-results" aria-busy="true">
    <div className="cat-cards">
      {Array.from({ length: PER_PAGE }, (_, i) => (
        <div key={i} className="doc-card" aria-hidden>
          <span className="skeleton cat-skel-media" />
          <div className="doc-card__body">
            {/* The title clamps as a box: its two lines are line boxes of one inline run. */}
            <span className="doc-card__title">
              <span>
                <span className="skeleton skeleton--text" style={{ width: "92%" }} />
                <span className="skeleton skeleton--text" style={{ width: "55%" }} />
              </span>
            </span>
            <span className="doc-card__tags">
              <span className="skeleton cat-skel-tag" />
            </span>
          </div>
        </div>
      ))}
    </div>
  </div>
);

/** Explore by before the scheme list is in (none kept on this device yet): the tabs' place and a full index (ten rows and
 *  Show all), the usual shape. */
function ExplorerSkeleton() {
  const m = useMessages();
  return (
    <section className="cat-explore" aria-busy="true" aria-label={m.common.loading}>
      <div className="cat-explore__head" aria-hidden>
        <span className="skeleton cat-skel-tabs" />
      </div>
      <TopicSkeletons rows={TILE_TOP} more />
    </section>
  );
}

/** Empty Browse: nothing readable yet (preview `emptyKnowledge`): what will be here, and a finished answer meanwhile. */
function EmptyKnowledge() {
  const bt = useMessages(browseText).empty;
  const t = useMessages(samplesText).empty;
  const { can } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const canCreate = can("items.create");
  return (
    <>
      <SampleEmpty
        icon={BookIcon}
        title={t.browse.title}
        description={t.browse.desc}
        kinds={["ANSWER", "ANSWER"]}
        action={
          <>
            <MyFileButton />
            {canCreate ? (
              <Button variant="tertiary" onPress={() => setCreating(true)}>
                <PlusIcon aria-hidden />
                {bt.newCollection}
              </Button>
            ) : null}
          </>
        }
      />
      {canCreate ? <CreateCollectionDialog isOpen={creating} onClose={() => setCreating(false)} /> : null}
    </>
  );
}

/* ═══════════════ Top row: Search and Ask AI ═══════════════ */

/**
 * The top row's centred tools (preview `headTools`): Search, then Ask AI with its label (an answer with sources: about the
 * words, the filtered set, or — with neither — anything in the workspace). Typing searches documents, debounced into the
 * URL; the field shows the words as typed, spaces included. On phones Search is an icon that opens into a field taking the
 * whole top row: it stays open while it holds words and folds back when left empty or on Escape. Rendered by the shell's
 * top row, so it keeps its own text: typing never waits for the page to re-declare its header.
 * A visitor types freely; Enter asks them to sign in, then the words run (`onSubmit`). Words a search address left for them
 * (`consumeVisitorWords`) wait in the field.
 */
function BrowseTools({
  q,
  onSearch,
  onSubmit,
  onAsk,
  askTip,
}: {
  q: string;
  onSearch: (q: string) => void;
  /** A visitor's search: typing never searches, Enter does (through the sign-in gate). */
  onSubmit?: (q: string) => void;
  onAsk: () => void;
  askTip: string;
}) {
  const bt = useMessages(browseText).tools;
  const [text, setText] = useState(q);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastQ = useRef(q);
  // The words changed elsewhere (a reading's ×, Clear search, a saved view): show them.
  useEffect(() => {
    if (q !== lastQ.current) {
      lastQ.current = q;
      setText(q);
    }
  }, [q]);
  useEffect(() => {
    if (!onSubmit) return;
    const words = consumeVisitorWords();
    if (!words) return;
    setText(words);
    setSearching(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the visitor's words are read once, on mount
  }, []);
  useEffect(() => {
    if (onSubmit || text.trim() === q) return;
    const t = setTimeout(() => {
      lastQ.current = text.trim();
      onSearch(text.trim());
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- debounce on text only
  }, [text]);
  /** Escape on an empty field: fold it back to the icon, which takes focus on phones. */
  const close = () => {
    setSearching(false);
    requestAnimationFrame(() => {
      const button = document.querySelector<HTMLElement>(".cat-searchbtn");
      if (button?.offsetParent) button.focus();
      else inputRef.current?.blur();
    });
  };
  return (
    <div className="cat-tools">
      <SearchField
        aria-label={bt.search}
        value={text}
        onChange={(value) => {
          setSearching(true);
          setText(value);
        }}
        onClear={() => {
          setSearching(true);
          lastQ.current = "";
          if (!onSubmit) onSearch("");
          inputRef.current?.focus();
        }}
        onSubmit={(value) => {
          if (onSubmit && value.trim()) onSubmit(value.trim());
        }}
        onBlur={() => {
          if (!text.trim()) setSearching(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !text) close();
        }}
        className={clsx("search-input search-input--sm cat-topsearch", (!!q || searching) && "is-open")}
      >
        <SearchField.Group>
          <SearchField.SearchIcon>
            <SearchIcon className="i" aria-hidden />
          </SearchField.SearchIcon>
          <SearchField.Input ref={inputRef} placeholder={bt.placeholder} autoComplete="off" enterKeyHint="search" />
          {text ? <SearchField.ClearButton aria-label={bt.clearSearch} /> : null}
        </SearchField.Group>
      </SearchField>
      <IconButton
        icon={SearchIcon}
        tip={bt.search}
        size="sm"
        className="cat-searchbtn"
        onPress={() => {
          setSearching(true);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      />
      <Tooltip>
        <Button variant="tertiary" size="sm" className="cat-askbtn" aria-label={bt.askAi} onPress={onAsk}>
          <AskIcon className="i" aria-hidden />
          <span>{bt.askAi}</span>
        </Button>
        <Tooltip.Content>{askTip}</Tooltip.Content>
      </Tooltip>
    </div>
  );
}

/* ═══════════════ Page ═══════════════ */

/**
 * Knowledge › Browse (preview `P.catalog`, features/hub.js): the organization's knowledge, found the way people think about
 * it. The top row holds Search and Ask AI centred over the page, then the map and Contribute. Landing: Explore by — a lens
 * per classification scheme, its top concepts as a topic index — then the newest documents. One concept chosen (and no
 * words): that concept's page (where it sits, what it means, its family), then filters and documents. A search is read for
 * the concepts it names (SearchItems `interpretation`): removable chips above the results; a term with several meanings
 * offers one button per meaning and splits the results into one group per meaning until one is picked (`pick=all` lists
 * every result without choosing). The URL holds the set (`by` = the landing's lens).
 */
export function BrowsePage() {
  const router = useRouter();
  const m = useMessages();
  const bt = useMessages(browseText);
  const rt = bt.results;
  const search = useSearchParams();
  const { id: ws, hasModule, visitor } = useWorkspace();
  // Every card's Save reads the saved list: it starts with the search, so the cards arrive with their Save state.
  usePrefetchQuery(savedItemsQuery(ws, visitor));
  const requireMember = useRequireMember();
  const { toResource, taxonomy } = useKnowledgeModel();
  const allFacets = useMemo(() => browseFacets(hasModule("spaces"), taxonomy), [hasModule, taxonomy]);
  const schemes = allFacets.filter((f) => f.scheme);
  const p = useMemo(() => parseBrowseQuery(search, allFacets), [search, allFacets]);
  const cat = useCatalog(p, allFacets);
  const views = useSavedSearches();
  const allBases = useKnowledgeBases({ showLocked: true });
  // Owner chips are labelled by the catalog's facets (the search names owners), so no owner is looked up here.
  const label = useFacetLabel({ sources: (p.filters.src ?? []).filter((s) => s !== "upload") });
  const facetName = useFacetName();
  /** Every result in one list without choosing a meaning (preview `pick=all`); new words start over. */
  const all = search.get("pick") === "all";
  /** The landing's lens and a concept page's scheme: the scheme `by` names, else the first classification scheme. */
  const by = search.get("by") ?? "";
  const lens = pageScheme(allFacets, by);

  /** The address of params (`by` = the lens or page scheme, omitted for the first). */
  const addressOf = (next: BrowseParams, nextLens = by) => {
    const qs = new URLSearchParams(browseQueryOf(next));
    if (all && next.q === p.q) qs.set("pick", "all");
    if (nextLens && nextLens !== schemes[0]?.id) qs.set("by", nextLens);
    const query = qs.toString();
    return `/knowledge${query ? `?${query}` : ""}`;
  };
  /** Ticks, sort, layout and words replace the address; opening a concept (`push`) is a history entry Back returns from. */
  const apply = (next: BrowseParams, { lens: nextLens = by, push = false }: { lens?: string; push?: boolean } = {}) =>
    router[push ? "push" : "replace"](addressOf(next, nextLens), { scroll: false });
  const clearQ = () => apply({ ...p, q: "" });

  const n = activeCount(p);
  const landing = !p.q && !n;
  const anchor = anchorConcept(p, allFacets, by);
  const anchorFacet = anchor ? resourceKey(schemeOfConcept(anchor)) : "";
  const optLabel = (f: BrowseFacetId, v: string) => cat.facets[f]?.find((o) => o.value === v)?.label ?? label(f, v);
  const labels = filterLabels(p, optLabel, allFacets);

  /* What the search understood (SearchItems `interpretation`). A meaning is picked when its concepts are this search's
     filter; the first ambiguity not picked yet stays open and, unless `pick=all`, groups the results. */
  const interp = p.q ? cat.interpretation : undefined;
  const terms = understoodTerms(interp);
  const ambiguities = interp?.ambiguities ?? [];
  const picked = ambiguities.flatMap((a) => (a.options ?? []).filter((o) => optionPicked(o, p)));
  const pickedValues = new Set(picked.flatMap((o) => (o.concepts ?? []).map((c) => `${resourceKey(o.scheme)}:${resourceKey(c)}`)));
  const open = ambiguities.find((a) => !(a.options ?? []).some((o) => optionPicked(o, p)));
  const groups = open && !all ? (interp?.groups ?? []).filter((g) => g.results?.length && (open.options ?? []).some((o) => o.displayName === g.option)) : [];
  /** × on an understood reading: search without its words (SearchItems can't set a reading aside). */
  const dropTerm = (term: UnderstoodTerm) => apply({ ...p, q: queryWithout(p.q, term.text) });

  /** A concept from a tab, a chip or a related link: that concept's page, as a history entry. Within the page's scheme the
   *  other schemes' filters stay. */
  const goConcept = (concept: string) => apply(withConcept(p, allFacets, concept, anchor), { lens: resourceKey(schemeOfConcept(concept)), push: true });
  /** The scheme at the top of a concept's page: back to that scheme's lens on the landing (a history entry). */
  const goScheme = (id: string) => apply({ ...p, filters: {} }, { lens: id, push: true });
  /** Clear all: every filter the chips show — on a concept page its concept stays (the search words have their own ×). */
  const clearFilters = () => apply({ ...p, filters: anchor ? { [anchorFacet]: [resourceKey(anchor)] } : {} });
  const unfilter = (f: BrowseFacetId, v: string) => apply({ ...p, filters: { ...p.filters, [f]: (p.filters[f] ?? []).filter((x) => x !== v) } });

  /** Ask AI: the query (or the filtered set) becomes a cited conversation grounded in these documents; with neither, a new
   *  conversation over everything the caller can read. */
  const ask = () =>
    requireMember("ask", () => {
      if (!p.q && !n) {
        startNewChat((href) => router.push(href));
        return;
      }
      const docs = cat.rows.filter((r) => ["SUCCEEDED", "OUTDATED"].includes(r.item?.document?.indexingState ?? "")).slice(0, 8);
      const scope = labels.length ? ` (${labels.join(", ")})` : "";
      const q = p.q
        ? /\?\s*$/.test(p.q)
          ? p.q + scope
          : bt.ask.about({ q: p.q, scope })
        : bt.ask.overview({ scope });
      const qs = new URLSearchParams({ q, send: "1" });
      for (const d of docs) qs.append("doc", resourceId(d.item?.name));
      router.push(`/chat?${qs}`);
    });
  const askTip = p.q ? bt.tools.askTipQuery : n ? bt.tools.askTipFiltered : bt.tools.askTipAll;

  /** Click, Enter or Space: the shared document preview (a near-full-screen sheet on phones), at the matching blocks when the
   *  search returned a reference. Opening a document is a member's step: a visitor signs in first, then it opens. */
  const select = (r: Resource, result: SearchItemsResult) =>
    requireMember({ doc: r.id, title: r.title }, () => {
      const match = referenceOfResult(result);
      if (match) openCitation({ ...match.reference, collection: r.base?.name });
      else openDocumentPreview({ item: r.item?.name ?? r.id, listed: r.item, q: p.q });
    });

  const sort = (p.sort || defaultSort(p)) as CatalogSort;
  const def = defaultSort(p);
  const toRows = (results: readonly SearchItemsResult[]) => results.map((x) => ({ x, r: toResource(x.item ?? {}) }));
  const rows = toRows(cat.rows);
  /** A set's documents as the layout draws them; cards leave out a concept every card shares first (the page says it). */
  const resultSet = (set: { x: SearchItemsResult; r: Resource }[]): ReactNode => {
    if (p.view === "list")
      return (
        <ResourceList>
          {set.map(({ x, r }) => (
            <ResourceRow key={r.id} resource={r} q={p.q} snippet={plainSnippet(snippetOf(x))} onOpen={() => select(r, x)} />
          ))}
        </ResourceList>
      );
    const shared = set.length > 1 && new Set(set.map(({ r }) => conceptOrder(taxonomy, r.assignments)[0] ?? "")).size === 1;
    return (
      <div className="cat-cards">
        {set.map(({ x, r }) => {
          const match = referenceOfResult(x);
          return <ResourceCard key={r.id} resource={r} q={p.q} match={match && { text: match.reference.quote, where: match.where }} hideConcept={shared} onOpen={() => select(r, x)} />;
        })}
      </div>
    );
  };
  const lockedBases = (allBases.data ?? []).filter((b) => b.access === "LOCKED");
  const lockedFilter = (p.filters.kb ?? []).map((id) => lockedBases.find((b) => resourceId(b.name) === id)).find((b) => !!b);
  /** The first results (and the landing's topics, counted by them) fade in once they arrive after the first paint. */
  const appear = useAppear(cat.isPending);
  const emptyCatalog = cat.poolSize === 0 && landing;

  const title = landing ? rt.recent : p.q ? rt.results : rt.documents;
  const suggestion = (() => {
    const name = (labels.join(" · ") || p.q || rt.myView).slice(0, 60);
    return p.q && labels.length ? `${p.q} · ${name}`.slice(0, 60) : name;
  })();

  // Each filter a removable chip; the page's own concept (its header shows it) and picked meanings (their chips) excepted.
  const chips = allFacets.flatMap((f) =>
    (p.filters[f.id] ?? [])
      .filter((v) => !(f.id === anchorFacet && v === resourceKey(anchor)) && !pickedValues.has(`${f.id}:${v}`))
      .map((v) => (
        <button
          key={`${f.id}:${v}`}
          type="button"
          className="cat-chip"
          aria-label={rt.removeFilter({ facet: facetName(f), value: optLabel(f.id, v) })}
          onClick={() => unfilter(f.id, v)}
        >
          <span className="cat-chip__k" translate={f.scheme ? "no" : undefined}>
            {facetName(f)}
          </span>
          <span className="truncate" translate={(cat.facets[f.id]?.find((o) => o.value === v)?.ui ?? label.ui(f.id, v)) ? undefined : "no"}>
            {optLabel(f.id, v)}
          </span>
          <XIcon className="i i-xs" aria-hidden />
        </button>
      )),
  );

  /** A term with several meanings, none picked (preview `groupedResults`): one section per meaning (its first documents; See
   *  all picks it), then Other matches (See all lists every result without choosing). */
  const grouped = () => {
    const inGroups = new Set(groups.flatMap((g) => (g.results ?? []).map((x) => x.item?.name)));
    const others = rows.filter(({ r }) => !inGroups.has(r.name)).slice(0, GROUP_TOP);
    return (
      <div className={clsx("cat-results cat-qgroups", appear)}>
        {groups.map((g) => {
          const option = open?.options?.find((o) => o.displayName === g.option);
          const set = toRows((g.results ?? []).filter((x) => x.item));
          return (
            <section key={g.option} className="cat-qgroup" aria-label={g.option}>
              <div className="cat-qgroup__head">
                <h3 className="cat-qgroup__title" translate="no">
                  {g.option}
                </h3>
                <span className="cat-count">{fmtNum(set.length)}</span>
                <span className="grow" />
                {option ? (
                  <LinkButton icon={ArrowRightIcon} onPress={() => apply(pickOption(p, option))}>
                    {rt.seeAll}
                  </LinkButton>
                ) : null}
              </div>
              {resultSet(set)}
            </section>
          );
        })}
        {others.length ? (
          <section className="cat-qgroup" aria-label={rt.otherMatches}>
            <div className="cat-qgroup__head">
              <h3 className="cat-qgroup__title">{rt.otherMatches}</h3>
              <span className="grow" />
              <LinkButton icon={ArrowRightIcon} href={`${browseHref(p)}${browseHref(p).includes("?") ? "&" : "?"}pick=all`}>
                {rt.seeAllCount(cat.total)}
              </LinkButton>
            </div>
            {resultSet(others)}
          </section>
        ) : null}
      </div>
    );
  };

  const results = cat.isError && !cat.rows.length ? (
    p.q ? (
      <EmptyState
        icon={AlertCircleIcon}
        tone="danger"
        boxed
        compact
        title={rt.loadFailed}
        description={rt.searchFailed}
        actions={
          <>
            <Button variant="tertiary" onPress={() => void cat.refetch()}>
              <RetryIcon aria-hidden />
              {rt.retry}
            </Button>
            <Button variant="tertiary" onPress={clearQ}>
              {rt.clearSearch}
            </Button>
          </>
        }
      />
    ) : (
      <ErrorState error={cat.error} onRetry={cat.refetch} compact />
    )
  ) : cat.total && groups.length && cat.page === 1 ? (
    grouped()
  ) : cat.total ? (
    <>
      <div className={clsx("cat-results", appear)}>{resultSet(rows)}</div>
      {cat.total > PER_PAGE ? (
        <Pager
          page={cat.page}
          pageSize={PER_PAGE}
          total={cat.total}
          onPageChange={(n2) => {
            cat.setPage(n2);
            document.getElementById("scroll")?.scrollTo({ top: 0 });
          }}
        />
      ) : null}
    </>
  ) : lockedFilter ? (
    // Filtered to a collection the caller can't read: say so and offer Request access, never an empty result.
    <LockedCollection base={lockedFilter} />
  ) : (
    <EmptyState
      icon={SearchIcon}
      boxed
      compact
      title={p.q ? rt.noMatchQuery({ q: p.q }) : rt.noMatchFilters}
      description={p.q ? rt.noMatchQueryHint : rt.noMatchFiltersHint}
      actions={
        <>
          {n ? (
            <Button variant="tertiary" onPress={clearFilters}>
              {rt.clearFilters}
            </Button>
          ) : null}
          {p.q ? (
            <>
              <Button variant="tertiary" onPress={clearQ}>
                {rt.clearSearch}
              </Button>
              <Button variant="primary" onPress={ask}>
                <AskIcon aria-hidden />
                {rt.askAi}
              </Button>
            </>
          ) : null}
        </>
      }
    />
  );

  const resultsHead = (
    <div className="cat-head">
      <h2 className="cat-head__title">{title}</h2>
      {!cat.isError && !cat.isPending ? (
        <span className="cat-count" role="status">
          <span aria-hidden>{fmtNum(cat.total)}</span>
          <span className="sr-only">{plural(cat.total, "document")}</span>
        </span>
      ) : null}
      {chips.length ? (
        <div className="cat-chips">
          {chips}
          <LinkButton onPress={clearFilters}>{rt.clearAll}</LinkButton>
        </div>
      ) : null}
      {/* A slow search's status sits in this row (never a line of its own that would push the results down). */}
      <SearchProgress active={cat.isSearching} />
      <span className="grow" />
      {/* Saved views, sort and layout: how the results are listed (Ask AI sits in the top row). */}
      <div className="cat-head__end">
        <ViewsMenu p={p} views={views.data ?? []} onApply={apply} suggestion={suggestion} summary={describeParams(p, optLabel, allFacets)} />
        <Dropdown>
          <Button variant="ghost" size="sm" className="cat-sort" aria-label={rt.sortedBy({ sort: SORTS_CATALOG[sort] })}>
            <SortIcon aria-hidden className="i" />
            <span>{SORTS_CATALOG[sort]}</span>
            <ChevronDownIcon aria-hidden className="i" />
          </Button>
          <Dropdown.Popover placement="bottom end">
            <Dropdown.Menu aria-label={rt.sortBy} selectionMode="single" selectedKeys={[sort]} onAction={(k) => apply({ ...p, sort: String(k) === def ? "" : (String(k) as CatalogSort) })}>
              <Dropdown.Section>
                <Header>{rt.sortBy}</Header>
                {(Object.keys(SORTS_CATALOG) as CatalogSort[])
                  .filter((k) => k !== "relevance" || p.q)
                  .map((k) => (
                    <Dropdown.Item key={k} id={k} textValue={SORTS_CATALOG[k]}>
                      <Label>{SORTS_CATALOG[k]}</Label>
                      <Dropdown.ItemIndicator />
                    </Dropdown.Item>
                  ))}
              </Dropdown.Section>
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
        <span className="cat-layoutsw">
          <Segmented
            label={rt.layout}
            value={p.view}
            onChange={(v) => apply({ ...p, view: v })}
            options={[
              { value: "grid", label: rt.grid, icon: GridIcon, iconOnly: true },
              { value: "list", label: rt.list, icon: ListIcon, iconOnly: true },
            ]}
          />
        </span>
      </div>
    </div>
  );

  return (
    <Page width="wide" className="cat">
      <KnowledgeHeader
        center={
          <BrowseTools
            q={p.q}
            onSearch={(q) => apply({ ...p, q })}
            onSubmit={visitor ? (q) => requireMember("search", () => apply({ ...p, q })) : undefined}
            onAsk={ask}
            askTip={askTip}
          />
        }
        actions={
          <>
            <IconButton icon={NetworkIcon} tip={m.nav.knowledgeMap} href="/knowledge/map" size="sm" className="cat-mapbtn" />
            <ContributeButton />
          </>
        }
      />
      {emptyCatalog ? (
        <EmptyKnowledge />
      ) : (
        <>
          {landing && lens ? (
            <Explorer
              schemes={schemes}
              lens={lens}
              count={countsOf(cat.facets[lens.id])}
              taxonomy={taxonomy}
              hrefOf={(concept) => addressOf(withConcept(p, allFacets, concept), lens.id)}
              onLens={(id) => apply(p, { lens: id })}
              loading={cat.isPending}
              appear={appear}
            />
          ) : landing && cat.isPending ? (
            // The scheme list isn't in yet (the search waits for it): Explore by's place.
            <ExplorerSkeleton />
          ) : anchor ? (
            <ConceptHeader concept={anchor} count={countsOf(cat.facets[anchorFacet])} order={countsOf(cat.catalogCounts[anchorFacet])} taxonomy={taxonomy} onConcept={goConcept} onScheme={goScheme} />
          ) : null}
          <section className="cat-main" aria-label={rt.documents}>
            {landing ? null : (
              <>
                <FilterBar p={p} options={cat.facets} onApply={apply} facets={allFacets} total={cat.total} own={anchor ? anchorFacet : undefined} />
                <Interpretation
                  terms={terms}
                  picked={picked}
                  open={open}
                  taxonomy={taxonomy}
                  onDrop={dropTerm}
                  onUnpick={(o) => apply(unpickOption(p, o))}
                  onPick={(o) => apply(pickOption(p, o))}
                />
              </>
            )}
            {resultsHead}
            <Arriving pending={cat.isPending && !cat.isError && !cat.rows.length} placeholder={<CardSkeletons />}>
              {results}
            </Arriving>
          </section>
          {lockedBases.length && !lockedFilter ? <LockedNote bases={lockedBases} /> : null}
        </>
      )}
    </Page>
  );
}

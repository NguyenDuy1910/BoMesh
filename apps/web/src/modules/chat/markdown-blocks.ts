"use client";

/**
 * Markdown blocks of an answer: one parsed document (`MarkdownBlock`), or an answer cut into the pieces it is written
 * in (`Segments`, `streaming-markdown.ts`). A piece is parsed when it changes and never again once finished: a block,
 * one item of a list, one cell of a table. The rendered pieces are the same DOM the whole text renders to in one
 * parse (`tests/streaming-markdown.test.mts` holds them to it).
 *
 * Parsing is react-markdown's pipeline (remark → rehype → React elements, its URL policy, raw HTML as text) on frozen
 * processors built once per plugin set: react-markdown builds a new one on every render, which costs more than
 * parsing a list item or a table cell. Elements are made with `createElement` (no JSX) so the renderer runs under
 * `node --test`.
 */

import { createContext, createElement as h, Fragment, isValidElement, memo, startTransition, useContext, useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { fromHtmlIsomorphic } from "hast-util-from-html-isomorphic";
import { urlAttributes } from "html-url-attributes";
import katex from "katex";
import Link from "next/link";
import { Check, Copy, Info, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react";
import { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remend, { type RemendOptions } from "remend";
import { unified, type PluggableList, type Processor } from "unified";

import { chatText } from "@/i18n/messages/chat";
import { useMessages } from "@/lib/i18n";

import { locationLabel } from "../knowledge/content/reference.ts";
import { CITATION_MARKER_PROP, CITATION_NUMBER_PROP, rehypeCitationMarkers } from "./citations.ts";
import { policyOf } from "./reveal/kinds.ts";
import { LOCKED_MARK, NOTE_MARK, openMathAsCode, rehypeCaret, tableCells, withCrossReferences, type CrossReferences, type Segment } from "./streaming-markdown.ts";
import type { AnswerMarker, AnswerSource } from "./turn.ts";

/* ═══════════════ Citations ═══════════════ */

export interface CitationRendering {
  lookup: ReadonlyMap<number, AnswerSource>;
  /** The answer's markers (`markedText`): each chip opens the references cited at it. Empty for answers stored before
   *  markers were kept, whose `[n]` open their document. */
  markers?: readonly AnswerMarker[];
  activeN?: number | null;
  onCite?: (n: number, marker?: AnswerMarker) => void;
}

export const CitationContext = createContext<CitationRendering>({ lookup: new Map() });

/** An inline evidence marker (preview `.cite`): opens the shared preview at the passage cited there; `pressed` marks
 *  the source shown there. A marker standing for its own citations reads and opens those; a `[n]` no citation stands
 *  behind stays the reader's text; a source the reader can't open renders nothing. */
function MarkdownCitation({ children, ...properties }: HTMLAttributes<HTMLElement>) {
  const { lookup, markers = [], activeN, onCite } = useContext(CitationContext);
  const t = useMessages(chatText);
  const props = properties as Record<string, unknown>;
  const index = typeof props[CITATION_MARKER_PROP] === "string" ? Number(props[CITATION_MARKER_PROP]) : Number.NaN;
  const marker = Number.isFinite(index) ? markers[index] : undefined;
  const raw = props[CITATION_NUMBER_PROP];
  const n = marker?.n ?? (typeof raw === "string" && !markers.length ? Number(raw) : Number.NaN);
  const source = Number.isFinite(n) ? lookup.get(n) : undefined;
  // Never a citation of this answer: keep the reader's text.
  if (!source) return h(Fragment, null, children);
  if (!source.available || (marker && !marker.available)) return null;
  const where = locationLabel(marker?.references[0] ?? source.references[0]);
  const label = t.markdown.citation({ n, title: `${source.title || t.common.document}${where ? `, ${where}` : ""}` });
  return h("button", { type: "button", className: "cite", "aria-pressed": activeN === source.n, "aria-label": label, onClick: () => onCite?.(n, marker) }, n);
}

/* ═══════════════ Math ═══════════════ */

export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** Rendered formulas by `(display, TeX)`, oldest first: a formula re-parsed in the piece being written, or the same
 *  formula in another answer, is copied instead of typeset again. Bounded so a long session never grows it. */
const formulas = new Map<string, HastNode[]>();
const MAX_FORMULAS = 500;

function textOf(node: HastNode): string {
  return node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(textOf).join("");
}

// i18n-exempt: the letters and words quoted below are examples of answer content, not interface text.
/**
 * A formula as KaTeX markup; one KaTeX cannot read stays its TeX, in a quiet code span (`.math-error`). KaTeX's own
 * error rendering is not used: it is red, and it prints "undefined" for any expression containing î, ï, í or ì
 * (KaTeX 0.17 `SymbolNode` maps the whole expression through its single-letter `iCombinations` table), which every
 * Vietnamese sentence swallowed by a broken formula ("trình", "tính") does.
 */
function typeset(tex: string, displayMode: boolean): HastNode[] {
  const key = `${displayMode ? "D" : "I"}\u0000${tex}`;
  let nodes = formulas.get(key);
  if (!nodes) {
    try {
      const html = katex.renderToString(tex, { displayMode, throwOnError: true, strict: "ignore" });
      nodes = fromHtmlIsomorphic(html, { fragment: true }).children as HastNode[];
    } catch {
      const className = displayMode ? ["math-error", "math-error--display"] : ["math-error"];
      nodes = [{ type: "element", tagName: "code", properties: { className }, children: [{ type: "text", value: tex }] }];
    }
    formulas.set(key, nodes);
    if (formulas.size > MAX_FORMULAS) formulas.delete(formulas.keys().next().value!);
  }
  // Later plugins change the tree and React reads it: every use gets its own copy.
  return structuredClone(nodes);
}

function classes(node: HastNode): readonly unknown[] {
  const value = node.properties?.className;
  return Array.isArray(value) ? value : [];
}

function typesetMath(parent: HastNode): void {
  const children = parent.children;
  if (!children) return;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    if (child.type !== "element") continue;
    // A ` ```math ` fence: the whole `<pre>` is display math.
    const fenced = child.tagName === "pre" && child.children?.length === 1 && classes(child.children[0]!).includes("language-math");
    const own = classes(child);
    if (fenced || own.includes("math-inline") || own.includes("math-display") || own.includes("language-math")) {
      const tex = textOf(child).trim();
      // An empty formula (`$$ $$`, a fence with nothing in it) shows nothing.
      const nodes = tex ? typeset(tex, fenced || own.includes("math-display")) : [];
      children.splice(index, 1, ...nodes);
      index += nodes.length - 1;
      continue;
    }
    typesetMath(child);
  }
}

/** remark-math's `math-inline`/`math-display` (and ` ```math ` fences) as KaTeX markup, like rehype-katex, cached. */
function rehypeKatexCached() {
  return (tree: HastNode) => typesetMath(tree);
}

/* ═══════════════ Elements ═══════════════ */

/** Two heading levels read in an answer (preview `.chat-answer h3/h4`): sections (`#`, `##`) and sub-sections. */
function Section({ children }: HTMLAttributes<HTMLHeadingElement>) {
  return h("h3", null, children);
}
function Heading({ children }: HTMLAttributes<HTMLHeadingElement>) {
  return h("h4", null, children);
}

/**
 * A table's column widths (%), fixed when its header appears and decided by the header alone, so rows that arrive
 * later never move a column and a stored table has the same widths: the label column by its header, the value columns
 * share the rest (preview `columnWidths`).
 */
export function columnWidths(header: readonly string[]): number[] {
  if (header.length < 2) return [100];
  const first = Math.min(35, Math.max(18, Math.round(header[0]!.trim().length * 2.2)));
  return [first, ...Array<number>(header.length - 1).fill(+((100 - first) / (header.length - 1)).toFixed(2))];
}

/** A table scrolls on its own line (`.chat-table`), its columns fixed by its header. */
function TableFrame({ header, children }: { header: readonly string[]; children?: ReactNode }) {
  const widths = columnWidths(header);
  return h("div", { className: "chat-table is-fixed" }, h("table", null, h("colgroup", null, widths.map((w, i) => h("col", { key: i, style: { width: `${w}%` } }))), children));
}

/* react-markdown passes its `node`; keep it off the DOM. A table inside a list item or a quote. */
function Table({ children, node }: HTMLAttributes<HTMLTableElement> & { node?: HastNode }) {
  const head = node?.children?.find((c) => c.tagName === "thead");
  const header = (head?.children?.find((c) => c.tagName === "tr")?.children ?? []).filter((c) => c.tagName === "th").map(textOf);
  return h(TableFrame, { header }, children);
}

/** Links inside the app stay in the app; external ones open a new tab; sandbox paths keep only their label. */
function Anchor({ children, href }: AnchorHTMLAttributes<HTMLAnchorElement> & { children?: ReactNode }) {
  if (!href || /^(sandbox|file|attachment):/i.test(href)) return h(Fragment, null, children);
  if (href.startsWith("/")) return h(Link, { className: "chat-link", href }, children);
  return h("a", { className: "chat-link", href, target: "_blank", rel: "noopener noreferrer" }, children);
}

/** The piece holding an element is being written with a code fence still open (its code is not whole yet). */
export const OpenFence = createContext(false);
/** Copy acts on the whole block: kept disabled while it is written, as the KINDS policy of code says. */
const LOCK_UNTIL_CLOSED = policyOf("code").lock;

/** A code block (preview `.chat-code`): its language and Copy above the code. */
function Pre({ children, node: _node, ...props }: HTMLAttributes<HTMLPreElement> & { node?: unknown }) {
  const open = useContext(OpenFence);
  const t = useMessages(chatText);
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const className = isValidElement<{ className?: string }>(children) ? children.props.className : undefined;
  const language = /(?:^|\s)language-(\S+)/.exec(className ?? "")?.[1];
  const locked = LOCK_UNTIL_CLOSED && open;
  const copy = () => {
    const code = pre.current?.textContent?.replace(/\n$/, "") ?? "";
    void navigator.clipboard?.writeText(code).then(() => setCopied(true));
  };
  return h(
    "div",
    { className: "chat-code" },
    h(
      "div",
      { className: "chat-code__head" },
      h("span", { className: "chat-code__lang" }, language ?? t.markdown.code),
      h("button", { type: "button", className: "chat-code__copy", disabled: locked, "aria-disabled": locked || undefined, onClick: copy }, h(copied ? Check : Copy, { className: "i i-sm", "aria-hidden": true }), copied ? t.common.copied : t.common.copy),
    ),
    h("pre", { ref: pre, ...props }, children),
  );
}

/** A GitHub alert (`> [!WARNING]`): a callout with its kind's title (preview `.chat-callout`). */
const CALLOUT_ICONS = { note: Info, tip: Sparkles, important: Info, warning: TriangleAlert, caution: TriangleAlert } satisfies Record<string, LucideIcon>;
type CalloutKind = keyof typeof CALLOUT_ICONS;
function Callout({ children, ...props }: HTMLAttributes<HTMLElement> & { node?: unknown }) {
  const t = useMessages(chatText);
  const named = String((props as Record<string, unknown>)["data-type"] ?? "note");
  const type: CalloutKind = Object.hasOwn(CALLOUT_ICONS, named) ? (named as CalloutKind) : "note";
  const Icon = CALLOUT_ICONS[type];
  return h("div", { className: `chat-callout chat-callout--${named}`, role: "note" }, h("div", { className: "chat-callout__title" }, h(Icon, { className: "i i-sm", "aria-hidden": true }), t.markdown.callout[type]), children);
}

const COMPONENTS: Components = { h1: Section, h2: Section, h3: Heading, h4: Heading, h5: Heading, h6: Heading, table: Table, a: Anchor, pre: Pre, cite: MarkdownCitation, callout: Callout } as Components;

/* ═══════════════ Parsing ═══════════════ */

const elements = (node: HastNode | undefined, tag: string) => (node?.children ?? []).filter((c) => c.type === "element" && c.tagName === tag);

/**
 * Rehype plugins that keep the part a piece contributes to its list or table: an item's `<li>` (dropping the sentinel
 * item a loose item is parsed with), a cell's content.
 */
function rehypeListItem(options: { sentinel: boolean }) {
  return (tree: HastNode) => {
    const list = (tree.children ?? []).find((c) => c.type === "element" && (c.tagName === "ul" || c.tagName === "ol"));
    const items = elements(list, "li");
    tree.children = options.sentinel ? items.slice(0, -1) : items;
  };
}
function rehypeTableCell(options: { tag: "th" | "td" }) {
  return (tree: HastNode) => {
    const table = elements(tree, "table")[0];
    const row = elements(elements(table, options.tag === "th" ? "thead" : "tbody")[0], "tr")[0];
    tree.children = elements(row, options.tag)[0]?.children ?? [];
  };
}

/**
 * The chat dialect: what is on screen never changes meaning as more text arrives, so constructs that depend on later
 * text are not part of it — setext headings (a `---` under text is a rule) and GFM footnotes (numbered superscripts
 * instead: `withCrossReferences`).
 */
function remarkChatDialect(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({ disable: { null: ["setextUnderline", "gfmFootnoteDefinition", "gfmFootnoteCall", "gfmPotentialFootnoteCall"] } });
}

const MARKS = new RegExp(`${NOTE_MARK[0]}([^${NOTE_MARK[1]}]*)${NOTE_MARK[1]}|${LOCKED_MARK[0]}([^${LOCKED_MARK[1]}]*)${LOCKED_MARK[1]}|[${NOTE_MARK.join("")}${LOCKED_MARK.join("")}]`, "g");
const ANY_MARK = new RegExp(`[${NOTE_MARK.join("")}${LOCKED_MARK.join("")}]`);

/** `withCrossReferences`' marks as elements: a footnote number (`sup.chat-fn`), a reference not defined yet (the link
 *  text, locked). A mark split by other markup only drops its marks. */
function rehypeCrossReferences() {
  const visit = (node: HastNode) => {
    const children = node.children;
    if (!children || node.tagName === "code" || node.tagName === "pre") return;
    node.children = children.flatMap((child): HastNode[] => {
      if (child.type !== "text" || !ANY_MARK.test(child.value ?? "")) {
        visit(child);
        return [child];
      }
      const out: HastNode[] = [];
      let at = 0;
      const value = child.value!;
      for (const m of value.matchAll(MARKS)) {
        if (m.index! > at) out.push({ type: "text", value: value.slice(at, m.index) });
        if (m[1] !== undefined) out.push({ type: "element", tagName: "sup", properties: { className: ["chat-fn"] }, children: [{ type: "text", value: m[1] }] });
        else if (m[2] !== undefined) out.push({ type: "element", tagName: "span", properties: { className: ["chat-link", "is-locked"], ariaDisabled: "true" }, children: [{ type: "text", value: m[2] }] });
        at = m.index! + m[0].length;
      }
      if (at < value.length) out.push({ type: "text", value: value.slice(at) });
      return out;
    });
  };
  return (tree: HastNode) => visit(tree);
}

const CALLOUT = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;

/** A quote that opens with `[!NOTE]` (or tip, important, warning, caution) is a callout of that kind. */
function rehypeCallouts() {
  const visit = (node: HastNode) => {
    for (const child of node.children ?? []) {
      if (child.type !== "element") continue;
      if (child.tagName === "blockquote") {
        const first = child.children?.find((c) => c.type === "element");
        const text = first?.tagName === "p" ? first.children?.[0] : undefined;
        const m = text?.type === "text" ? CALLOUT.exec(text.value ?? "") : null;
        if (m) {
          text!.value = text!.value!.slice(m[0].length);
          if (!text!.value) first!.children!.shift();
          if (!first!.children!.length) child.children = child.children!.filter((c) => c !== first);
          child.tagName = "callout";
          child.properties = { dataType: m[1]!.toLowerCase() };
        }
      }
      visit(child);
    }
  };
  return (tree: HastNode) => visit(tree);
}

const REMARK: PluggableList = [remarkGfm, remarkMath, remarkChatDialect];
const REHYPE: PluggableList = [rehypeKatexCached, rehypeCallouts, rehypeCrossReferences, rehypeCitationMarkers];
const CARET: PluggableList = [...REHYPE, rehypeCaret];
/** Every plugin set a piece is parsed with; one frozen processor each. */
const PLUGINS = {
  block: REHYPE,
  blockCaret: CARET,
  item: [[rehypeListItem, { sentinel: false }], ...REHYPE],
  itemCaret: [[rehypeListItem, { sentinel: false }], ...CARET],
  looseItem: [[rehypeListItem, { sentinel: true }], ...REHYPE],
  looseItemCaret: [[rehypeListItem, { sentinel: true }], ...CARET],
  th: [[rehypeTableCell, { tag: "th" }], ...REHYPE],
  td: [[rehypeTableCell, { tag: "td" }], ...REHYPE],
  tdCaret: [[rehypeTableCell, { tag: "td" }], ...CARET],
} satisfies Record<string, PluggableList>;
export type PluginSet = keyof typeof PLUGINS;

const processors = new Map<PluginSet, ReturnType<typeof processorOf>>();
function processorOf(set: PluginSet) {
  // As react-markdown: HTML passes through remark-rehype as `raw` nodes, shown below as text.
  return unified().use(remarkParse).use(REMARK).use(remarkRehype, { allowDangerousHtml: true }).use(PLUGINS[set]).freeze();
}

/** react-markdown's post-processing: raw HTML becomes text (a line break `<br>` stays one), URLs go through its
 *  safe transform. */
function sanitize(node: HastNode) {
  const children = node.children;
  if (!children) return;
  children.forEach((child, index) => {
    if (child.type === "raw") children[index] = /^<br\s*\/?>$/i.test(child.value ?? "") ? { type: "element", tagName: "br", properties: {}, children: [] } : { type: "text", value: child.value };
    else if (child.type === "element") {
      for (const key of Object.keys(urlAttributes)) {
        const tags = urlAttributes[key];
        if (child.properties && Object.hasOwn(child.properties, key) && (tags === null || tags!.includes(child.tagName!))) {
          child.properties[key] = defaultUrlTransform(String(child.properties[key] || ""));
        }
      }
      sanitize(child);
    }
  });
}

/** `source` parsed with one of the plugin sets, as hast. */
export function parseTree(source: string, set: PluginSet): HastNode {
  let processor = processors.get(set);
  if (!processor) processors.set(set, (processor = processorOf(set)));
  const tree = processor.runSync(processor.parse(source)) as unknown as HastNode;
  sanitize(tree);
  return tree;
}

function toReact(tree: HastNode): ReactNode {
  return toJsxRuntime(tree as never, { Fragment, components: COMPONENTS, ignoreInvalidStyle: true, jsx, jsxs, passKeys: true, passNode: true });
}

/* ═══════════════ Reveal units ═══════════════
   While an answer streams in units (`reveal/commit.ts`), the text each unit added to a piece is wrapped in a
   `span.rv-u` that fades in once when it mounts. A piece only ever grows at its end and what it already shows never
   changes, so its units are the lengths of its visible text each time it grew: the wrappers before the new one keep
   their place (and their React key), and nothing fades twice. Once the answer settled the wrappers go and the piece is
   exactly its stored DOM. */

/** Elements that hold a unit's text rather than sit inside one: never wrapped, their content is. Emphasis is one: a
 *  long wait may show a bold run before it closes, and it grows. */
const CONTAINERS = new Set(["p", "ul", "ol", "li", "blockquote", "callout", "pre", "table", "thead", "tbody", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "div", "section", "strong", "em", "del"]);

function textLength(node: HastNode): number {
  return node.type === "text" ? (node.value?.length ?? 0) : (node.children ?? []).reduce((n, c) => n + textLength(c), 0);
}

/** `tree` with each unit's content in a `span.rv-u`; `ends`: where each unit ends, in visible characters. */
export function wrapUnits(tree: HastNode, ends: readonly number[]): HastNode {
  let v = 0;
  const unitAt = (at: number) => {
    const i = ends.findIndex((end) => end > at);
    return i < 0 ? ends.length - 1 : i;
  };
  const visit = (parent: HastNode): HastNode => {
    const out: HastNode[] = [];
    let group: { unit: number; nodes: HastNode[] } | null = null;
    const flush = () => {
      if (group) out.push({ type: "element", tagName: "span", properties: { className: ["rv-u"] }, children: group.nodes });
      group = null;
    };
    const add = (node: HastNode, unit: number) => {
      if (group?.unit !== unit) {
        flush();
        group = { unit, nodes: [] };
      }
      group!.nodes.push(node);
    };
    for (const child of parent.children ?? []) {
      if (child.type === "text") {
        const value = child.value ?? "";
        const start = v;
        v += value.length;
        // Whitespace between blocks or runs shows nothing: it is left where it is.
        if (!value.trim()) {
          flush();
          out.push(child);
          continue;
        }
        for (let at = start; at < v; ) {
          const unit = unitAt(at);
          const until = Math.min(v, ends[unit]! > at ? ends[unit]! : v);
          add({ type: "text", value: value.slice(at - start, until - start) }, unit);
          at = until;
        }
        continue;
      }
      if (child.type !== "element") {
        flush();
        out.push(child);
        continue;
      }
      const length = textLength(child);
      // A code block's `code` grows line by line, like a container.
      const container = CONTAINERS.has(child.tagName ?? "") || (parent.tagName === "pre" && child.tagName === "code");
      if (container || (length > 0 && unitAt(v) !== unitAt(v + length - 1))) {
        flush();
        out.push(visit(child));
        continue;
      }
      add(child, unitAt(v));
      v += length;
    }
    flush();
    return { ...parent, children: out };
  };
  return visit(tree);
}

/**
 * `tree` as the reveal shows it: with `reveal`, the text it gained since its last render is one more unit (a piece
 * re-renders only when its source changed). Without, as stored.
 */
function useUnits(tree: HastNode, reveal: boolean): HastNode {
  const ends = useRef<number[]>([]);
  return useMemo(() => {
    if (!reveal) {
      ends.current = [];
      return tree;
    }
    const length = textLength(tree);
    if (length > (ends.current.at(-1) ?? 0)) ends.current = [...ends.current, length];
    return ends.current.length ? wrapUnits(tree, ends.current) : tree;
  }, [tree, reveal]);
}
// Only the piece being written can hold half-written syntax; `text-only` keeps a partial link as text.
const TAIL_REMEND: RemendOptions = { linkMode: "text-only" };

/** `\[…\]` / `\(…\)` → `$$…$$` / `$…$`, and a line that is one `$$…$$` formula → a display block, outside code fences. */
export function normalizeMarkdownMath(content: string): string {
  if (!content || (content.match(/^```/gm)?.length ?? 0) % 2 === 1) return content;
  const fence = /(^|\n)(```+|~~~+)[^\n]*\n[\s\S]*?\n\2[^\n]*(?=\n|$)/g;
  let out = "";
  let at = 0;
  for (const match of content.matchAll(fence)) {
    const index = match.index ?? 0;
    out += mathText(content.slice(at, index)) + match[0];
    at = index + match[0].length;
  }
  return out + mathText(content.slice(at));
}

/** A line holding only `$$…$$` (indented or not): remark-math reads it as inline math, so it becomes a block. */
const DISPLAY_LINE = /^([ \t]*)\$\$((?:(?!\$\$)[^\n])+)\$\$[ \t]*$/gm;

function mathText(content: string): string {
  return (
    content
      .replace(/\\\[/g, () => "$$")
      .replace(/\\\]/g, () => "$$")
      .replace(/\\\(/g, () => "$")
      .replace(/\\\)/g, () => "$")
      // Every line keeps the formula's indentation: inside a list item the block stays in the item; at column 0 it
      // would end the list and leave its closing `$$` to open a block that swallows the next item.
      .replace(DISPLAY_LINE, (line, indent: string, expression: string) => (expression.trim() ? `${indent}$$\n${indent}${expression.trim()}\n${indent}$$` : line))
  );
}

/** What a piece is parsed from: finished, its math normalized; being written, also its open math shown as TeX code
 *  and the rest of its unfinished syntax closed. */
export function prepared(content: string, partial: boolean): string {
  const source = normalizeMarkdownMath(content);
  return partial ? remend(openMathAsCode(source), TAIL_REMEND) : source;
}

/** A piece being written that is this long is parsed at most this often (ms); shorter ones on every new word. */
const LONG_PIECE = 1500;
const LONG_PIECE_EVERY = 100;

/** `source`, but for a long piece being written at most every {@link LONG_PIECE_EVERY} ms, as a transition. */
function useParsedSource(source: string, partial: boolean): string {
  const throttle = partial && source.length > LONG_PIECE;
  const [shown, setShown] = useState(source);
  const last = useRef(0);
  useEffect(() => {
    if (!throttle) return;
    const commit = () => {
      last.current = performance.now();
      startTransition(() => setShown(source));
    };
    const wait = LONG_PIECE_EVERY - (performance.now() - last.current);
    if (wait <= 0) {
      commit();
      return;
    }
    const timer = setTimeout(commit, wait);
    return () => clearTimeout(timer);
  }, [source, throttle]);
  return throttle ? shown : source;
}

interface PieceProps {
  /** Still being written: unfinished syntax is closed before it is parsed. */
  partial?: boolean;
  /** The writing caret goes at its end. */
  caret?: boolean;
  /** Reference definitions from elsewhere in the answer, parsed after the piece (`withCrossReferences`). */
  definitions?: string;
  /** The answer reveals in units: what the piece gained since its last render fades in (`useUnits`). */
  reveal?: boolean;
}

/** One markdown document or block. */
export const MarkdownBlock = memo(function MarkdownBlock({ content, partial = false, caret = false, definitions = "", reveal = false }: PieceProps & { content: string }) {
  const source = useMemo(() => prepared(content, partial) + definitions, [content, partial, definitions]);
  // A long piece being written re-parses as a transition, at most every LONG_PIECE_EVERY ms (its units then merge).
  const parsed = useParsedSource(source, partial);
  const tree = useMemo(() => (parsed || caret ? parseTree(parsed, caret ? "blockCaret" : "block") : null), [parsed, caret]);
  return useRendered(tree, reveal, partial && fenceOpen(content));
});

/** A piece's hast as React elements, in units while the answer reveals; `open`: a code fence in it is still open. */
function useRendered(tree: HastNode | null, reveal: boolean, open = false): ReactNode {
  const shown = useUnits(tree ?? EMPTY, reveal);
  return useMemo(() => (tree ? h(OpenFence.Provider, { value: open }, toReact(shown)) : null), [tree, shown, open]);
}
const EMPTY: HastNode = { type: "root", children: [] };

/** `source` ends inside a fenced code block. */
function fenceOpen(source: string): boolean {
  let fence: string | null = null;
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    const marks = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (!marks) continue;
    if (!fence) fence = marks;
    else if (marks[0] === fence[0] && marks.length >= fence.length && line === marks) fence = null;
  }
  return fence !== null;
}

/** A marker line's own kind, for the sentinel item that keeps a loose item's text in paragraphs. */
function sentinelOf(item: string): string {
  const marker = /^ {0,3}(?:([-*+])|\d{1,9}([.)]))/.exec(item);
  return marker?.[1] ? `${marker[1]} \u2060` : `1${marker?.[2] ?? "."} \u2060`;
}

/** One item of a list: its `<li>`, parsed alone (with a sentinel sibling when the item is loose). */
const ListItem = memo(function ListItem({ source, loose, partial = false, caret = false, definitions = "", reveal = false }: PieceProps & { source: string; loose: boolean }) {
  const tree = useMemo(() => {
    const own = prepared(source, partial);
    const text = loose ? `${own.replace(/\s*$/, "")}\n\n${sentinelOf(source)}` : own;
    return parseTree(text + definitions, loose ? (caret ? "looseItemCaret" : "looseItem") : caret ? "itemCaret" : "item");
  }, [source, loose, partial, caret, definitions]);
  return useRendered(tree, reveal, partial && fenceOpen(source));
});

type Align = "left" | "right" | "center" | null;

/** One cell of a table, parsed alone as the only cell of a table (so its text means what it means in a cell). */
const TableCell = memo(function TableCell({ tag, text, align, partial = false, caret = false, definitions = "", reveal = false }: PieceProps & { tag: "th" | "td"; text: string; align: Align }) {
  const tree = useMemo(() => {
    const cell = prepared(text, partial).replace(/\n/g, " ");
    return parseTree((tag === "th" ? `|${cell}|\n|-|` : `|x|\n|-|\n|${cell}|`) + definitions, tag === "th" ? "th" : caret ? "tdCaret" : "td");
  }, [tag, text, partial, caret, definitions]);
  return h(tag, align ? { style: { textAlign: align } } : null, useRendered(tree, reveal));
});

/** A table row as its cells, as many as the header has: only a cell that changed re-parses (in the row being
 *  written, its last one). */
const TableRow = memo(function TableRow({ tag, row, aligns, partial = false, caret = false, definitions = "", reveal = false }: PieceProps & { tag: "th" | "td"; row: string; aligns: readonly Align[] }) {
  const cells = tableCells(row, aligns.length);
  const writing = partial ? Math.max(0, tableCells(row).length - 1) : -1;
  return h("tr", null, cells.map((text, k) => h(TableCell, { key: k, tag, text, align: aligns[k] ?? null, partial: k === writing, caret: caret && k === writing, definitions, reveal })));
});

/** Each column's alignment, from the delimiter row (`:--` left, `--:` right, `:-:` center). */
function alignsOf(delimiter: string): Align[] {
  return tableCells(delimiter).map((cell) => {
    const c = cell.trim();
    return c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null;
  });
}

type Crossed = { text: string; definitions: string };

/**
 * An answer as the pieces it is written in, streamed or stored (the same DOM either way). Every piece is keyed by its
 * place, so a piece that grows or finishes is the same element: only the piece being written (`open`: the last one,
 * and of a list its last item, of a table the last cell of its last row) re-parses. A table shows from its first
 * complete header and delimiter rows, never as raw `|` text. `refs`: the whole answer's footnotes and reference
 * definitions (`crossReferencesOf`). `reveal`: the answer reveals in units (its text fades in by unit, no caret).
 */
export function Segments({ segments, open, refs, reveal = false }: { segments: readonly Segment[]; open: boolean; refs?: CrossReferences; reveal?: boolean }) {
  const cross = (source: string): Crossed => (refs ? withCrossReferences(source, refs) : { text: source, definitions: "" });
  return segments.map((segment, i) => {
    const writing = open && i === segments.length - 1;
    if (segment.kind === "md") {
      const { text, definitions } = cross(segment.source);
      return h(MarkdownBlock, { key: i, content: text, definitions, partial: writing, caret: writing && !reveal, reveal });
    }
    if (segment.kind === "list") {
      const items = segment.items.map((item, j) => {
        const last = writing && j === segment.items.length - 1;
        const { text, definitions } = cross(item);
        return h(ListItem, { key: j, source: text, definitions, loose: segment.loose[j]!, partial: last, caret: last && !reveal, reveal });
      });
      const className = segment.task ? "contains-task-list" : undefined;
      return segment.ordered ? h("ol", { key: i, start: segment.start !== 1 ? segment.start : undefined, className }, items) : h("ul", { key: i, className }, items);
    }
    if (!segment.delimiter) return null;
    return h(TableSegment, { key: i, header: cross(segment.header), delimiter: segment.delimiter, rows: segment.rows.map(cross), writing, reveal });
  });
}

function TableSegment({ header, delimiter, rows, writing, reveal }: { header: Crossed; delimiter: string; rows: readonly Crossed[]; writing: boolean; reveal: boolean }) {
  const aligns = useMemo(() => alignsOf(delimiter), [delimiter]);
  const body = rows.map((row, j) => {
    const last = writing && j === rows.length - 1;
    return h(TableRow, { key: j, tag: "td", row: row.text, definitions: row.definitions, aligns, partial: last, caret: last && !reveal, reveal });
  });
  const columns = useMemo(() => tableCells(header.text), [header.text]);
  return h(TableFrame, { header: columns }, h("thead", null, h(TableRow, { tag: "th", row: header.text, definitions: header.definitions, aligns, reveal })), body.length ? h("tbody", null, body) : null);
}

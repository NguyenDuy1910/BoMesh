import { Fragment, type Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { closeHistory } from "prosemirror-history";

import { compareBlocks, compareInline, type Comparison } from "./diff.ts";
import { blocksMarkdown, inlineMarkdown, parseBlocksOf, type WriteOptions } from "./markdown.ts";
import { isBlank } from "./numbers.ts";
import { schema } from "./schema.ts";

/**
 * What the assistant proposes for one place of the document. Until the person takes it the text is untouched: the
 * proposal lives beside the document as decorations. Taking it is one step to undo. Changing the text it is about, by
 * hand or from elsewhere, drops it; the rest of the document stays free to edit.
 */

export type TargetKind =
  /** Part of one paragraph. */
  | "text"
  /** Whole blocks next to each other. */
  | "blocks"
  /** An empty paragraph: new text comes here. */
  | "place";

export interface Target {
  kind: TargetKind;
  from: number;
  to: number;
}

export interface Suggestion extends Target {
  /** What is proposed; null while asking or writing. */
  nodes: readonly PMNode[] | null;
  comparison: Comparison | null;
  /** `changes`: what goes and what comes, in the text. `new`: the proposed text in place of the old. `old`: the text as it is. */
  show: "changes" | "new" | "old";
  /** The assistant is writing: the text it is about steps back. */
  writing: boolean;
}

type Meta = { type: "open"; target: Target } | { type: "writing" } | { type: "ready"; nodes: readonly PMNode[] } | { type: "show"; show: Suggestion["show"] } | { type: "ask" } | { type: "close" };

export const suggestionKey = new PluginKey<Suggestion | null>("suggestion");
export const suggestionIn = (state: EditorState): Suggestion | null => suggestionKey.getState(state) ?? null;
const send = (view: EditorView, meta: Meta, tr = view.state.tr) => view.dispatch(tr.setMeta(suggestionKey, meta).setMeta("addToHistory", false));

/** More of the text changed than stayed: word marks would be confetti, the new text is read instead. */
const MOSTLY_NEW = 0.55;

export const openSuggestion = (view: EditorView, target: Target) => send(view, { type: "open", target });
export const askAgain = (view: EditorView) => send(view, { type: "ask" });
export const startWriting = (view: EditorView) => send(view, { type: "writing" });
export const showSuggestion = (view: EditorView, show: Suggestion["show"]) => send(view, { type: "show", show });
export const closeSuggestion = (view: EditorView) => suggestionIn(view.state) && send(view, { type: "close" });

/** The blocks a range covers, whole. */
export function blocksIn(doc: PMNode, from: number, to: number): PMNode[] {
  const out: PMNode[] = [];
  doc.forEach((node, pos) => {
    if (pos >= from && pos + node.nodeSize <= to) out.push(node);
  });
  return out;
}

const inlineOf = (nodes: readonly PMNode[]): PMNode[] =>
  nodes.flatMap((node, i) => {
    const own: PMNode[] = [];
    if (node.isTextblock) node.forEach((child) => void own.push(child));
    else own.push(schema.text(node.textContent || " "));
    return i ? [schema.text(" "), ...own] : own;
  });

const nodesFrom = (target: Target, markdown: string): PMNode[] => {
  const blocks = parseBlocksOf(markdown);
  return target.kind === "text" ? inlineOf(blocks) : blocks;
};

/** The assistant's finished text, set against what is there. */
export function finishSuggestion(view: EditorView, markdown: string): boolean {
  const now = suggestionIn(view.state);
  if (!now) return false;
  const nodes = nodesFrom(now, markdown);
  if (!nodes.length) return false;
  send(view, { type: "ready", nodes });
  return true;
}

/** Puts the proposal into the document: one step to undo, the caret after what was written. */
export function acceptSuggestion(view: EditorView): boolean {
  const now = suggestionIn(view.state);
  if (!now?.nodes) return false;
  let tr: Transaction = closeHistory(view.state.tr);
  if (now.kind === "text") tr.replaceWith(now.from, now.to, Fragment.fromArray(now.nodes as PMNode[]));
  else {
    // A block the assistant left as it was stays the same block, so it is stored as it was.
    const old = blocksIn(view.state.doc, now.from, now.to);
    tr.replaceWith(now.from, now.to, now.nodes.map((node) => old.find((o) => o.eq(node)) ?? node));
  }
  const end = tr.mapping.map(now.to);
  tr = tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), -1)).setMeta(suggestionKey, { type: "close" } satisfies Meta);
  view.dispatch(tr.scrollIntoView());
  view.dispatch(closeHistory(view.state.tr));
  view.focus();
  return true;
}

/* ═══════════════ What is asked about ═══════════════ */

const BEFORE = 6000;
const AFTER = 3000;

export interface Passage {
  text: string;
  before: string;
  after: string;
  inline: boolean;
}

/** The target as the assistant reads it: its Markdown and what stands around it. */
export function passageOf(doc: PMNode, target: Target, options: WriteOptions): Passage {
  const top = doc.resolve(target.from);
  const all: PMNode[] = [];
  doc.forEach((node) => void all.push(node));
  if (target.kind === "text") {
    const parent = top.parent;
    const at = top.index(0);
    const start = top.start();
    const head = inlineMarkdown(parent.content.cut(0, target.from - start));
    const tail = inlineMarkdown(parent.content.cut(target.to - start));
    return {
      text: inlineMarkdown(parent.content.cut(target.from - start, target.to - start)),
      before: [blocksMarkdown(all.slice(0, at), options), head].filter(Boolean).join("\n\n").slice(-BEFORE),
      after: [tail, blocksMarkdown(all.slice(at + 1), options)].filter(Boolean).join("\n\n").slice(0, AFTER),
      inline: true,
    };
  }
  const first = top.index(0);
  const last = doc.resolve(target.to).index(0);
  return {
    text: target.kind === "place" ? "" : blocksMarkdown(all.slice(first, last), options),
    before: blocksMarkdown(all.slice(0, first), options).slice(-BEFORE),
    after: blocksMarkdown(all.slice(last), options).slice(0, AFTER),
    inline: false,
  };
}

/** What the assistant works on for the selection as it is: the words selected, the blocks it spans, or the caret's block. */
export function targetOf(state: EditorState): Target {
  const { $from, $to, from, to, empty } = state.selection;
  if (!empty && $from.sameParent($to) && $from.parent.type === schema.nodes.paragraph && $from.depth === 1 && (from > $from.start() || to < $to.end())) return { kind: "text", from, to };
  const depth0 = $from.depth === 0;
  const start = depth0 ? from : $from.before(1);
  const end = $to.depth === 0 ? to : $to.after(1);
  const only = state.doc.nodeAt(start);
  return { kind: only && start + only.nodeSize === end && isBlank(only) ? "place" : "blocks", from: start, to: end };
}

/** A section: its text up to the next heading of its level or above; its own empty paragraph when it has none. */
export function sectionTarget(doc: PMNode, headingPos: number): Target {
  const heading = doc.nodeAt(headingPos)!;
  const from = headingPos + heading.nodeSize;
  let to = from;
  let blank = true;
  let done = false;
  doc.forEach((node, pos) => {
    if (done || pos < from) return;
    if (node.type === schema.nodes.heading && (node.attrs.level as number) <= (heading.attrs.level as number)) return void (done = true);
    to = pos + node.nodeSize;
    blank &&= isBlank(node);
  });
  return { kind: blank ? "place" : "blocks", from, to };
}

/* ═══════════════ On the page ═══════════════ */

export interface SuggestionHost {
  /** The assistant box, drawn by the page; it stands in the text right under what it is about. */
  box: HTMLElement;
  /** Where the text being written is shown. */
  live: HTMLElement;
  /** Proposed nodes as elements, with their numbers and formulas. */
  render: (nodes: readonly PMNode[], block: boolean) => HTMLElement;
  /** The proposal was dropped because its text changed. */
  onDrop: () => void;
}

export function suggestionPlugin(host: SuggestionHost): Plugin<Suggestion | null> {
  return new Plugin<Suggestion | null>({
    key: suggestionKey,
    state: {
      init: () => null,
      apply(tr, value) {
        const meta = tr.getMeta(suggestionKey) as Meta | undefined;
        if (meta?.type === "close") return null;
        if (meta?.type === "open") return { ...meta.target, nodes: null, comparison: null, show: "old", writing: false };
        let now = value;
        if (now && tr.docChanged) {
          let touched = false;
          tr.mapping.maps.forEach((map, i) => {
            const back = tr.mapping.slice(0, i).invert();
            map.forEach((start, end) => {
              const [a, b] = [back.map(start, 1), back.map(end, -1)];
              if (a < now!.to && b > now!.from) touched = true;
            });
          });
          if (touched) {
            queueMicrotask(host.onDrop);
            return null;
          }
          const shift = tr.mapping.map(now.from, 1) - now.from;
          now = { ...now, from: now.from + shift, to: now.to + shift };
          if (now.nodes) now = { ...now, comparison: compare(tr.doc, now, now.nodes) };
        }
        if (!now || !meta) return now;
        if (meta.type === "writing") return { ...now, nodes: null, comparison: null, show: "old", writing: true };
        if (meta.type === "ask") return { ...now, nodes: null, comparison: null, show: "old", writing: false };
        if (meta.type === "show") return { ...now, show: meta.show };
        const comparison = compare(tr.doc, now, meta.nodes);
        return { ...now, nodes: meta.nodes, comparison, writing: false, show: comparison.ratio > MOSTLY_NEW ? "new" : "changes" };
      },
    },
    props: {
      decorations(state) {
        const now = suggestionKey.getState(state);
        if (!now) return null;
        return DecorationSet.create(state.doc, decorationsOf(state, now, host));
      },
    },
  });
}

function compare(doc: PMNode, target: Target, nodes: readonly PMNode[]): Comparison {
  if (target.kind === "place") return { changes: [{ kind: "remove", from: target.from, to: target.to, block: true }, { kind: "insert", at: target.to, nodes, block: true }], ratio: 1 };
  if (target.kind === "blocks") return compareBlocks(blocksIn(doc, target.from, target.to), nodes, target.from);
  const before: PMNode[] = [];
  doc.slice(target.from, target.to).content.forEach((node) => void before.push(node));
  return compareInline(before, nodes, target.from);
}

const WIDGET = { stopEvent: () => true, ignoreSelection: true };

function decorationsOf(state: EditorState, now: Suggestion, host: SuggestionHost): Decoration[] {
  const out: Decoration[] = [];
  const { doc } = state;
  const after = now.kind === "text" ? doc.resolve(now.to).after(1) : now.to;
  const old = (className: string) => {
    if (now.kind === "text") out.push(Decoration.inline(now.from, now.to, { class: className }));
    else doc.forEach((node, pos) => pos >= now.from && pos + node.nodeSize <= now.to && out.push(Decoration.node(pos, pos + node.nodeSize, { class: className })));
  };
  if (!now.nodes) {
    old(now.writing ? "ed-old" : "ed-target");
    if (now.writing) out.push(Decoration.widget(after, host.live, { side: 1, key: "ed-live", ...WIDGET }));
  } else if (now.show === "old") old("ed-target");
  else if (now.show === "new") {
    old("ed-gone");
    out.push(Decoration.widget(now.kind === "text" ? now.to : after, () => host.render(now.nodes!, now.kind !== "text"), { side: 1, key: `ed-new:${id(now.nodes)}`, ...WIDGET }));
  } else
    now.comparison!.changes.forEach((change, i) => {
      if (change.kind === "remove") out.push(change.block ? Decoration.node(change.from, change.to, { class: "ed-del ed-del--block" }) : Decoration.inline(change.from, change.to, { class: "ed-del" }));
      else out.push(Decoration.widget(change.at, () => host.render(change.nodes, change.block), { side: 1, key: `ed-ins:${id(now.nodes!)}:${i}`, ...WIDGET }));
    });
  out.push(Decoration.widget(after, host.box, { side: 2, key: "ed-box", ...WIDGET }));
  return out;
}

/** A name for a proposal's nodes, so its elements are drawn once. */
const ids = new WeakMap<object, number>();
let counted = 0;
function id(nodes: object): number {
  let known = ids.get(nodes);
  if (!known) ids.set(nodes, (known = ++counted));
  return known;
}

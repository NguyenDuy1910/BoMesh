import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

import { captionCounter, headingCounter, isAppendixTitle } from "./grammar.ts";
import { schema } from "./schema.ts";

/**
 * Everything a document counts — chapters and sections, figures and tables, citations — computed from the live tree and
 * put on the elements as `data-label`: nobody types a number, and none is ever stored. What is counted and how it is
 * called comes from the document type (`NumberContext`).
 */

export interface NumberContext {
  words: { chapter: string; figure: string; table: string };
  /** Keys of the document's reference list, as the header holds them; null: the document has none (citations are not numbered). */
  references: readonly string[] | null;
  /** The element id of a section's heading (1-based index), so a page can go to it. */
  sectionId?: (index: number) => string;
}

export interface OutlineEntry {
  /** 1-based position among all headings. */
  index: number;
  level: number;
  number: string;
  /** Position of the heading in the tree. */
  pos: number;
  /** No text of its own and no deeper heading under it. */
  empty: boolean;
}

export interface CaptionEntry {
  kind: "figure" | "table";
  pos: number;
  name: string | null;
  label: string;
  text: string;
}

export interface Numbers {
  context: NumberContext;
  outline: readonly OutlineEntry[];
  captions: readonly CaptionEntry[];
  /** Printed number of every reference: the cited ones in the order they are first cited, then the others. */
  citations: ReadonlyMap<string, number>;
  /** Everything a label shows, as one string: the same string, the same labels. */
  signature: string;
  set: DecorationSet;
}

const n = schema.nodes;

/** The atoms of a block that carry a label, by place in it; read once per block. */
const marked = new WeakMap<PMNode, readonly { at: number; kind: "cite" | "xref"; value: string }[]>();
function atomsOf(block: PMNode) {
  let found = marked.get(block);
  if (!found) {
    const list: { at: number; kind: "cite" | "xref"; value: string }[] = [];
    block.descendants((node, pos) => {
      if (node.type === n.cite) list.push({ at: pos, kind: "cite", value: node.attrs.key as string });
      else if (node.type === n.xref) list.push({ at: pos, kind: "xref", value: node.attrs.name as string });
    });
    marked.set(block, (found = list));
  }
  return found;
}

const titleOf = (heading: PMNode) => heading.textBetween(0, heading.content.size);
/** A block that holds nothing to store: a place to type. */
export const isBlank = (node: PMNode) => node.type === n.paragraph && !node.content.size;

export function numbersOf(doc: PMNode, context: NumberContext, last?: Numbers): Numbers {
  const count = headingCounter();
  const counted = captionCounter();
  const outline: OutlineEntry[] = [];
  const captions: CaptionEntry[] = [];
  const cited: string[] = [];
  const known = context.references && new Set(context.references);
  const places: { pos: number; kind: "cite" | "xref"; value: string }[] = [];
  let open: OutlineEntry | null = null;
  doc.forEach((node, pos) => {
    if (node.type === n.heading) {
      const level = node.attrs.level as 1 | 2 | 3;
      const appendix = level === 1 && isAppendixTitle(titleOf(node));
      const heading = { level, appendix, numbered: (node.attrs.numbered as boolean) && !appendix };
      const { number } = count(heading);
      counted.heading(heading);
      if (open && level > open.level) open.empty = false;
      outline.push((open = { index: outline.length + 1, level, number, pos, empty: true }));
    } else {
      if (open && !isBlank(node)) open.empty = false;
      const kind = node.type === n.figure ? "figure" : node.type === n.table_block ? "table" : null;
      const caption = kind && node.firstChild!;
      if (kind && caption && (kind === "figure" || caption.content.size || node.attrs.name)) captions.push({ kind, pos, name: node.attrs.name as string | null, label: `${context.words[kind]} ${counted.next(kind)}`, text: caption.textContent });
    }
    for (const atom of atomsOf(node)) {
      places.push({ pos: pos + 1 + atom.at, kind: atom.kind, value: atom.value });
      if (atom.kind === "cite" && known?.has(atom.value) && !cited.includes(atom.value)) cited.push(atom.value);
    }
  });
  const citations = new Map([...cited, ...(context.references ?? []).filter((key) => !cited.includes(key))].map((key, i) => [key, i + 1]));
  const names = new Map<string, string>();
  for (const caption of captions) if (caption.name && !names.has(caption.name)) names.set(caption.name, caption.label);

  const labels: { pos: number; size: number; attrs: Record<string, string> }[] = [];
  for (const entry of outline) {
    const label = entry.number ? (entry.level === 1 ? `${context.words.chapter} ${entry.number}.` : `${entry.number}.`) : "";
    labels.push({ pos: entry.pos, size: doc.nodeAt(entry.pos)!.nodeSize, attrs: { ...(context.sectionId ? { id: context.sectionId(entry.index) } : {}), ...(label ? { "data-label": label } : {}) } });
  }
  for (const caption of captions) labels.push({ pos: caption.pos + 1, size: doc.nodeAt(caption.pos)!.firstChild!.nodeSize, attrs: { "data-label": `${caption.label}.` } });
  for (const place of places) {
    const label = place.kind === "cite" ? citations.get(place.value) : names.get(place.value);
    labels.push({ pos: place.pos, size: 1, attrs: label === undefined ? { class: "is-unknown", "data-label": place.kind === "cite" ? "[?]" : `[#${place.value}]` } : { "data-label": place.kind === "cite" ? `[${label}]` : String(label) } });
  }
  // What an element is told; where it stands is followed by mapping, so typing changes none of it.
  const signature = labels.map(({ attrs }) => Object.values(attrs).join("\u0001")).join("\u0002");
  const kept = last && last.signature === signature && last.set.find().length === labels.length ? last.set : null;
  const set = kept ?? DecorationSet.create(doc, labels.map(({ pos, size, attrs }) => Decoration.node(pos, pos + size, attrs)));
  return { context, outline, captions, citations, signature, set };
}

export const numbersKey = new PluginKey<Numbers>("numbers");

export function numbersPlugin(context: NumberContext): Plugin<Numbers> {
  return new Plugin<Numbers>({
    key: numbersKey,
    state: {
      init: (_, state) => numbersOf(state.doc, context),
      apply(tr, value) {
        const next = tr.getMeta(numbersKey) as NumberContext | undefined;
        if (!tr.docChanged && !next) return value;
        return numbersOf(tr.doc, next ?? value.context, next ? undefined : { ...value, set: value.set.map(tr.mapping, tr.doc) });
      },
    },
    props: { decorations: (state) => numbersKey.getState(state)?.set },
  });
}

export const numbersIn = (state: EditorState): Numbers => numbersKey.getState(state)!;

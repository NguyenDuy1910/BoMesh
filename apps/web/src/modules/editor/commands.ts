import { baseKeymap, chainCommands, exitCode, setBlockType, toggleMark } from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from "prosemirror-inputrules";
import type { MarkType, Node as PMNode } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { NodeSelection, Plugin, Selection, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import { goToNextCell, isInTable, selectionCell } from "prosemirror-tables";

import { captionName } from "./grammar.ts";
import { schema } from "./schema.ts";

/** What a person does to the text: commands shared by the toolbar, the menus and the keyboard. No DOM, no React. */

const n = schema.nodes;
const m = schema.marks;

/* ═══════════════ Where the caret is ═══════════════ */

/** The document's own child the selection starts in, and where it stands. */
export function blockAt(state: EditorState, pos = state.selection.from): { node: PMNode; pos: number; index: number } | null {
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
  const index = $pos.index(0);
  if (index >= state.doc.childCount) return null;
  return { node: state.doc.child(index), pos: $pos.depth ? $pos.before(1) : $pos.pos, index };
}

export type Style = "paragraph" | "h1" | "h2" | "h3" | "other";

export interface Caret {
  style: Style;
  strong: boolean;
  em: boolean;
  list: "bullet" | "ordered" | null;
  table: boolean;
  /** The kind of block, for the block menu. */
  block: string;
  canUndo: boolean;
  canRedo: boolean;
}

const markOn = (state: EditorState, type: MarkType) => {
  const { from, to, empty, $from } = state.selection;
  return empty ? !!type.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, type);
};

export function caretIn(state: EditorState): Caret {
  const { $from } = state.selection;
  const parent = $from.parent;
  let list: Caret["list"] = null;
  for (let d = $from.depth; d > 0; d--) {
    const type = $from.node(d).type;
    if (type === n.bullet_list || type === n.ordered_list) {
      list = type === n.bullet_list ? "bullet" : "ordered";
      break;
    }
  }
  return {
    style: parent.type === n.heading ? (`h${parent.attrs.level}` as Style) : parent.type === n.paragraph && $from.depth === 1 ? "paragraph" : "other",
    strong: markOn(state, m.strong),
    em: markOn(state, m.em),
    list,
    table: isInTable(state),
    block: blockAt(state)?.node.type.name ?? "paragraph",
    canUndo: undo(state),
    canRedo: redo(state),
  };
}

/* ═══════════════ Formatting ═══════════════ */

export const toggleStrong = toggleMark(m.strong);
export const toggleEm = toggleMark(m.em);

export const setStyle = (style: Exclude<Style, "other">): Command =>
  style === "paragraph" ? setBlockType(n.paragraph) : setBlockType(n.heading, { level: Number(style[1]), numbered: true });

export const toggleList = (kind: "bullet" | "ordered"): Command => {
  const type = kind === "bullet" ? n.bullet_list : n.ordered_list;
  return (state, dispatch) => {
    const { $from, $to } = state.selection;
    const range = $from.blockRange($to, (node) => node.type === n.bullet_list || node.type === n.ordered_list);
    const list = range?.parent;
    if (!range || !list || !range.depth) return wrapInList(type)(state, dispatch);
    if (list.type === type) return liftListItem(n.list_item)(state, dispatch);
    dispatch?.(state.tr.setNodeMarkup(range.start - 1, type));
    return true;
  };
};

/* ═══════════════ Putting things in ═══════════════ */

/** Puts blocks after the caret's block (in its place when it is empty) and the caret where typing goes on. */
function putBlocks(state: EditorState, nodes: readonly PMNode[], caret: (tr: Transaction, at: number) => Selection): Transaction {
  const here = blockAt(state);
  if (!here) return state.tr;
  const blank = here.node.type === n.paragraph && !here.node.textContent && here.node.content.size === 0;
  const at = blank ? here.pos : here.pos + here.node.nodeSize;
  const tr = blank ? state.tr.replaceWith(here.pos, here.pos + here.node.nodeSize, nodes) : state.tr.insert(at, nodes);
  return tr.setSelection(caret(tr, at)).scrollIntoView();
}

export type NewBlock = "h1" | "h2" | "h3" | "bullet" | "ordered" | "table" | "figure" | "code";

export const insertBlock = (kind: NewBlock): Command => (state, dispatch) => {
  const p = () => n.paragraph.create();
  const cells = (type: PMNode["type"]) => [type.create(null, p()), type.create(null, p()), type.create(null, p())];
  const node = {
    h1: () => n.heading.create({ level: 1 }),
    h2: () => n.heading.create({ level: 2 }),
    h3: () => n.heading.create({ level: 3 }),
    bullet: () => n.bullet_list.create(null, n.list_item.create(null, p())),
    ordered: () => n.ordered_list.create(null, n.list_item.create(null, p())),
    code: () => n.code_block.create(),
    figure: () => n.figure.create(null, n.caption.create()),
    table: () => n.table_block.create(null, [n.caption.create(), n.table!.create(null, [n.table_row!.create(null, cells(n.table_header!)), n.table_row!.create(null, cells(n.table_cell!)), n.table_row!.create(null, cells(n.table_cell!))])]),
  }[kind]();
  dispatch?.(putBlocks(state, [node], (tr, at) => (kind === "figure" ? NodeSelection.create(tr.doc, at) : Selection.near(tr.doc.resolve(at + (kind === "table" ? 3 : 1))))));
  return true;
};

/** Puts one inline node at the caret; `select`: selected, so what comes next is about it. */
const put = (node: PMNode, select = false): Command => (state, dispatch) => {
  const { $from, from } = state.selection;
  if (!$from.parent.inlineContent || !$from.parent.type.contentMatch.matchType(node.type)) return false;
  const tr = state.tr.replaceSelectionWith(node, false);
  dispatch?.((select ? tr.setSelection(NodeSelection.create(tr.doc, from)) : tr).scrollIntoView());
  return true;
};

export const insertCitation = (key: string) => put(n.cite.create({ key }));
export const insertFormula: Command = put(n.math.create({ tex: "", display: false }), true);
/** The marker selected whole, so what is missing is typed over it. */
export const insertGap = (word: string): Command => put(n.gap.create({ text: `[${word}]` }), true);

/** Points a sentence to a figure or a table; one without a name gets one from its caption. */
export const insertCrossReference = (pos: number): Command => (state, dispatch) => {
  const target = state.doc.nodeAt(pos);
  if (!target || !state.selection.$from.parent.inlineContent) return false;
  let name = target.attrs.name as string | null;
  const tr = state.tr;
  if (!name) {
    const taken: string[] = [];
    state.doc.forEach((node) => node.attrs.name && taken.push(node.attrs.name as string));
    name = captionName(target.firstChild!.textContent, taken);
    tr.setNodeAttribute(pos, "name", name);
  }
  tr.replaceSelectionWith(n.xref.create({ name }), false);
  dispatch?.(tr.scrollIntoView());
  return true;
};

/* ═══════════════ A block as a whole ═══════════════ */

/** What moves with a block: a heading takes its whole section, anything else goes alone. */
function reach(doc: PMNode, index: number): number {
  const node = doc.child(index);
  if (node.type !== n.heading) return index + 1;
  let end = index + 1;
  while (end < doc.childCount && !(doc.child(end).type === n.heading && (doc.child(end).attrs.level as number) <= (node.attrs.level as number))) end++;
  return end;
}

const placeOf = (doc: PMNode, index: number) => {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
};

/** Where a block would go one step up or down: past its neighbour, a section past its sibling. Null: it stays. */
function neighbour(doc: PMNode, index: number, by: -1 | 1): { from: number; to: number } | null {
  const node = doc.child(index);
  const end = reach(doc, index);
  if (node.type !== n.heading) {
    const other = by < 0 ? index - 1 : end;
    return other < 0 || other >= doc.childCount ? null : { from: other, to: other + 1 };
  }
  const level = node.attrs.level as number;
  if (by > 0) return end < doc.childCount && (doc.child(end).attrs.level as number) === level ? { from: end, to: reach(doc, end) } : null;
  for (let i = index - 1; i >= 0; i--) {
    const other = doc.child(i);
    if (other.type !== n.heading) continue;
    if ((other.attrs.level as number) < level) return null;
    if ((other.attrs.level as number) === level) return { from: i, to: index };
  }
  return null;
}

export const moveBlock = (by: -1 | 1, pos?: number): Command => (state, dispatch) => {
  const here = blockAt(state, pos);
  const other = here && neighbour(state.doc, here.index, by);
  if (!here || !other) return false;
  if (dispatch) {
    const end = reach(state.doc, here.index);
    const [start, stop] = [here.pos, placeOf(state.doc, end)];
    const moved = state.doc.slice(start, stop).content;
    const to = by < 0 ? placeOf(state.doc, other.from) : placeOf(state.doc, other.to) - (stop - start);
    const tr = state.tr.delete(start, stop).insert(to, moved);
    const offset = pos === undefined ? state.selection.from - start : 1;
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(to + Math.min(offset, stop - start - 1)))).scrollIntoView());
  }
  return true;
};

export const duplicateBlock = (pos: number): Command => (state, dispatch) => {
  const here = blockAt(state, pos);
  if (!here) return false;
  // A copy is another figure or table: two of one name would leave the sentences that point to it in doubt.
  const copy = here.node.attrs.name ? here.node.type.create({ ...here.node.attrs, name: null }, here.node.content) : here.node.copy(here.node.content);
  dispatch?.(state.tr.insert(here.pos + here.node.nodeSize, copy).scrollIntoView());
  return true;
};

/** Removes a block; a heading goes with its section. */
export const deleteBlock = (pos: number): Command => (state, dispatch) => {
  const here = blockAt(state, pos);
  if (!here) return false;
  if (dispatch) {
    const stop = placeOf(state.doc, reach(state.doc, here.index));
    const tr = here.pos === 0 && stop === state.doc.content.size ? state.tr.replaceWith(0, stop, n.paragraph.create()) : state.tr.delete(here.pos, stop);
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(Math.min(here.pos, tr.doc.content.size)))));
  }
  return true;
};

export const toggleNumbered = (pos: number): Command => (state, dispatch) => {
  const node = state.doc.nodeAt(pos);
  if (node?.type !== n.heading) return false;
  dispatch?.(state.tr.setNodeAttribute(pos, "numbered", !node.attrs.numbered));
  return true;
};

/** Adds a section after the one at `pos`: a sibling, or a deeper one right under it. */
export const addSection = (pos: number, deeper: boolean): Command => (state, dispatch) => {
  const here = blockAt(state, pos);
  if (here?.node.type !== n.heading) return false;
  const level = here.node.attrs.level as number;
  const at = placeOf(state.doc, reach(state.doc, here.index));
  const tr = state.tr.insert(at, [n.heading.create({ level: Math.min(3, level + (deeper ? 1 : 0)) }), n.paragraph.create()]);
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
};

/** A new chapter at the end of the document. */
export const appendChapter: Command = (state, dispatch) => {
  const at = state.doc.content.size;
  const tr = state.tr.insert(at, [n.heading.create({ level: 1 }), n.paragraph.create()]);
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
};

/* ═══════════════ Keyboard ═══════════════ */

/** At the start of a heading, Backspace makes it a paragraph before it joins anything. */
const headingToText: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor || $cursor.parentOffset || $cursor.parent.type !== n.heading) return false;
  return setBlockType(n.paragraph)(state, dispatch);
};

/** Enter in a caption goes on under the figure or table. */
const leaveCaption: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type !== n.caption) return false;
  const at = $from.after(1);
  const next = state.doc.nodeAt(at);
  const tr = next?.type === n.paragraph && !next.content.size ? state.tr : state.tr.insert(at, n.paragraph.create());
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
};

/** Enter in a table goes to the cell below; from the last row, under the table. */
const cellBelow: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const $cell = selectionCell(state);
  const row = $cell.index(-1);
  const table = $cell.node(-1);
  const column = $cell.index();
  if (row + 1 < table.childCount) {
    let pos = $cell.start(-1);
    for (let i = 0; i <= row; i++) pos += table.child(i).nodeSize;
    const next = table.child(row + 1);
    pos += 1;
    for (let i = 0; i < Math.min(column, next.childCount - 1); i++) pos += next.child(i).nodeSize;
    dispatch?.(state.tr.setSelection(Selection.near(state.doc.resolve(pos + 1))).scrollIntoView());
    return true;
  }
  const at = $cell.after(1);
  const after = state.doc.nodeAt(at);
  const tr = after?.type === n.paragraph && !after.content.size ? state.tr : state.tr.insert(at, n.paragraph.create());
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
};

const lineBreak: Command = chainCommands(exitCode, (state, dispatch) => {
  if (isInTable(state)) return false;
  return put(n.hard_break.create())(state, dispatch);
});

export const editorKeys: Record<string, Command> = {
  "Mod-b": toggleStrong,
  "Mod-i": toggleEm,
  "Mod-z": undo,
  "Shift-Mod-z": redo,
  "Mod-y": redo,
  "Alt-Mod-0": setStyle("paragraph"),
  "Alt-Mod-1": setStyle("h1"),
  "Alt-Mod-2": setStyle("h2"),
  "Alt-Mod-3": setStyle("h3"),
  "Shift-Mod-7": toggleList("ordered"),
  "Shift-Mod-8": toggleList("bullet"),
  "Alt-ArrowUp": moveBlock(-1),
  "Alt-ArrowDown": moveBlock(1),
  "Shift-Enter": lineBreak,
  Enter: chainCommands(leaveCaption, cellBelow, splitListItem(n.list_item)),
  Tab: chainCommands(goToNextCell(1), sinkListItem(n.list_item)),
  "Shift-Tab": chainCommands(goToNextCell(-1), liftListItem(n.list_item)),
  Backspace: chainCommands(undoInputRule, headingToText),
};
export { baseKeymap };

/* ═══════════════ What typing turns into ═══════════════ */

/** `**bold**` typed becomes bold as its last sign is typed. */
const markRule = (pattern: RegExp, type: MarkType) =>
  new InputRule(pattern, (state, match, start, end) => {
    const [whole, lead = "", text] = match as unknown as [string, string, string];
    const from = start + lead.length;
    if (!text || state.doc.rangeHasMark(from, end, m.code)) return null;
    return state.tr.replaceWith(from, end, schema.text(text, [...(state.storedMarks ?? state.doc.resolve(from).marks()), type.create()])).removeStoredMark(type).setMeta("typed", whole);
  });

export const typingRules = (): Plugin =>
  inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,3})\s$/, n.heading, (match) => ({ level: match[1]!.length, numbered: true })),
      wrappingInputRule(/^\s*[-*]\s$/, n.bullet_list),
      wrappingInputRule(/^(\d{1,3})[.)]\s$/, n.ordered_list, (match) => ({ start: Number(match[1]) }), (match, node) => node.childCount + (node.attrs.start as number) === Number(match[1])),
      textblockTypeInputRule(/^```(\w*)\s$/, n.code_block, (match) => ({ info: match[1] ?? "" })),
      markRule(/(^|[\s(])\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/, m.strong),
      markRule(/(^|[\s(])\*([^\s*](?:[^*]*[^\s*])?)\*$/, m.em),
      markRule(/(^|[\s(])`([^`]+)`$/, m.code),
      new InputRule(/(^|[\s(])\$([^\s$](?:[^$]*[^\s$])?)\$$/, (state, match, start, end) => state.tr.replaceWith(start + match[1]!.length, end, n.math.create({ tex: match[2]! }))),
      // i18n-exempt: the marker as the text format reads it.
      new InputRule(/\[(?:CẦN BỔ SUNG|TO ADD)(?:: ?[^\]]*)?\]$/, (state, match, start, end) => state.tr.replaceWith(start, end, n.gap.create({ text: match[0] }))),
    ],
  });

/** The document always ends where a person can go on typing. */
export const lastLine = (): Plugin =>
  new Plugin({
    appendTransaction: (_, __, state) => {
      const last = state.doc.lastChild!;
      return last.isTextblock && !last.type.spec.code ? null : state.tr.insert(state.doc.content.size, n.paragraph.create()).setMeta("addToHistory", false);
    },
  });

/**
 * The syntax the reveal needs: an answer's blocks and lines, what each line is to its block, and where a line may be
 * cut so that what is on screen is exactly what the Markdown means — no half-written syntax, nothing that changes
 * meaning when the rest arrives (conversation_loop.md "Answer reveal").
 *
 * The chat dialect: no setext headings (a `---` under text is a rule), a list's looseness is each item's own,
 * footnotes and reference links are cross references (`streaming-markdown.ts`). A line whose kind is not known yet
 * (`1`, `-`, `$$` alone and unfinished) does not exist yet: nothing of it is committed.
 *
 * Pure, so it runs under `node --test`.
 */

import remend from "remend";

import { openMathAsCode } from "../streaming-markdown.ts";
import { FENCE_KINDS, T } from "./kinds.ts";

export interface Line {
  start: number;
  /** Before its newline. */
  end: number;
  /** Its newline arrived (or the text ended). */
  complete: boolean;
  /** The line closing its block's fence. */
  closer?: boolean;
}

export interface Block {
  kind: string;
  lines: Line[];
  /** Nothing can join it any more. */
  closed: boolean;
  /** The fence a fenced block (code, math, a diagram) closes with. */
  fence?: string;
  ordered?: boolean;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)\s*$/;

function kindOfLine(line: string, fenceKinds: Readonly<Record<string, string>>): Omit<Block, "lines" | "closed"> {
  const t = line.trimStart();
  let m: RegExpExecArray | null;
  if ((m = FENCE.exec(line))) {
    const lang = m[2]!.toLowerCase();
    return { kind: (Object.hasOwn(fenceKinds, lang) && fenceKinds[lang]) || "code", fence: m[1]! };
  }
  if (/^\$\$\s*$/.test(t)) return { kind: "math", fence: "$$" };
  if (/^\\\[\s*$/.test(t)) return { kind: "math", fence: "\\]" };
  if (/^#{1,6}\s/.test(t)) return { kind: "heading" };
  if (/^>\s?\[!(note|tip|important|warning|caution)\]\s*$/i.test(t)) return { kind: "alert" };
  if (t.startsWith(">")) return { kind: "quote" };
  if (t.startsWith("|")) return { kind: "table" };
  if ((m = /^([-*+]|\d{1,9}[.)])\s/.exec(t))) return { kind: "list", ordered: /\d/.test(m[1]!) };
  if (/^([-*_])(\s*\1){2,}\s*$/.test(t)) return { kind: "rule" };
  return { kind: "paragraph" };
}

/** A line is known once it is complete, or long enough that more text cannot change its kind. */
const known = (line: string, complete: boolean) => complete || (line.trimStart().length >= 4 && !/^([-*_$`~\\[\]])\1*$/.test(line.trim()));
const isDelimiter = (line: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);

function closes(b: Block, line: string): boolean {
  if (b.fence === "$$" || b.fence === "\\]") return line.trim() === b.fence;
  return /^\s{0,3}(`+|~+)\s*$/.test(line) && line.trim().startsWith(b.fence!);
}

function continues(b: Block, k: Omit<Block, "lines" | "closed">, line: string): boolean {
  if (b.kind === "paragraph") return k.kind === "paragraph";
  if (b.kind === "list") return (k.kind === "list" && k.ordered === b.ordered) || /^\s+\S/.test(line);
  if (b.kind === "quote" || b.kind === "alert") return k.kind === "quote";
  if (b.kind === "table") return k.kind === "table";
  return false;
}

/** The text as blocks. With `done` the text is final: its last line is complete and every block closed. */
export function blocksOf(text: string, done: boolean, fenceKinds: Readonly<Record<string, string>> = FENCE_KINDS): Block[] {
  const blocks: Block[] = [];
  let cur: Block | null = null;
  let at = 0;
  const end = () => {
    if (cur) {
      cur.closed = true;
      blocks.push(cur);
      cur = null;
    }
  };
  while (at < text.length) {
    let nl = text.indexOf("\n", at);
    const complete = nl >= 0 || done;
    if (nl < 0) nl = text.length;
    const line = text.slice(at, nl);
    const L: Line = { start: at, end: nl, complete };
    const open = cur as Block | null;
    if (open?.fence) {
      open.lines.push(L);
      if (complete && closes(open, line)) {
        L.closer = true;
        end();
      }
      at = nl + 1;
      continue;
    }
    if (!line.trim()) {
      if (complete) end();
      at = nl + 1;
      continue;
    }
    if (!known(line, complete)) break;
    const k = kindOfLine(line, fenceKinds);
    if (open && continues(open, k, line)) open.lines.push(L);
    else {
      end();
      cur = { ...k, lines: [L], closed: false };
    }
    if ((cur!.kind === "heading" || cur!.kind === "rule") && complete) end();
    at = nl + 1;
  }
  const last = cur as Block | null;
  if (last) {
    if (done) last.closed = true;
    blocks.push(last);
  }
  // A table needs its delimiter row: until it arrives it is not one; if another row comes instead, it is text.
  for (const b of blocks) if (b.kind === "table" && b.lines[1]?.complete && !isDelimiter(text.slice(b.lines[1].start, b.lines[1].end))) b.kind = "paragraph";
  return blocks;
}

/**
 * What a line is to its block: `head` (structure that appears whole: a fence's opening line, a table's header and
 * delimiter rows, a callout's title line), `end` (a closing fence), `item` (a new list item), `row` (a table row),
 * `verbatim` (code) or `text`.
 */
export type Role = "head" | "end" | "item" | "row" | "verbatim" | "text";

export function roleOf(b: Block, li: number, text: string): Role {
  const L = b.lines[li]!;
  if (b.fence) return li === 0 ? "head" : L.closer ? "end" : "verbatim";
  if (b.kind === "table") return li < 2 ? "head" : "row";
  if (b.kind === "alert") return li === 0 ? "head" : "text";
  if (b.kind === "list") return /^\s*([-*+]|\d{1,9}[.)])\s/.test(text.slice(L.start, L.end)) ? "item" : "text";
  return "text";
}

/** How many lines a block's head is. */
export const headLines = (b: Block) => (b.kind === "table" ? 2 : 1);

const TEXT_START: Record<string, RegExp> = { heading: /^\s*#{1,6}\s+/, quote: /^\s*>\s?/, alert: /^\s*>\s?/, item: /^\s*([-*+]|\d{1,9}[.)])\s+/ };

/** Where a line's text starts, after its marker. */
export function textStart(b: Block, role: Role, line: string): number {
  if (role === "verbatim" || role === "row") return 0;
  const m = (TEXT_START[role] ?? TEXT_START[b.kind] ?? /^\s*/).exec(line);
  return m ? m[0].length : 0;
}

export interface Cut {
  at: number;
  /** Index in GRAINS of the unit it ends. */
  g: number;
}

/** Where `seg` (the text of one line from what is committed) may be cut, with the grain of each cut, in order. */
export function candidates(seg: string, role: Role, lineEnds: boolean): Cut[] {
  const out = new Map<number, number>();
  const add = (at: number, g: number) => {
    if (at > 0 && at <= seg.length && !((out.get(at) ?? 9) <= g)) out.set(at, g);
  };
  if (role === "row") {
    // A row grows by whole cells, never half a cell.
    for (let i = seg.indexOf("|", 1); i > 0; i = seg.indexOf("|", i + 1)) if (seg[i - 1] !== "\\") add(i + 1, 2);
  } else {
    if (role !== "verbatim") {
      for (const m of seg.matchAll(/[.!?…:]+(?=\s)\s*/g)) add(m.index + m[0].length, 1);
      for (const m of seg.matchAll(/[,;]+(?=\s)\s*/g)) add(m.index + m[0].length, 2);
    }
    for (const m of seg.matchAll(/\s+/g)) add(m.index + m[0].length, 3);
  }
  if (lineEnds) add(seg.length, 0);
  return [...out].map(([at, g]) => ({ at, g })).sort((a, b) => a.at - b.at);
}

const REMEND = { linkMode: "text-only" } as const;

/**
 * `s` (a line's text up to a cut) shows exactly what it means: no inline construct is left open — bold, italics,
 * code, a bracket or a link target, inline or display math — and closing it would change nothing (`remend`, the same
 * repair the renderer runs on the piece being written, has nothing to do). With `openEmphasis` (a long wait), an
 * emphasis run may be open: closing it only adds its closing marks, and its text keeps its look as it grows.
 */
export function safe(s: string, openEmphasis = false): boolean {
  if (!openEmphasis) {
    const bold = (s.match(/\*\*/g) ?? []).length;
    if (bold % 2 || (s.replace(/\*\*/g, "").match(/\*(?=\S)|(?<=\S)\*/g) ?? []).length % 2) return false;
  }
  if ((s.match(/`/g) ?? []).length % 2 || (s.match(/\$\$/g) ?? []).length % 2) return false;
  if ((s.match(/\\\(/g) ?? []).length !== (s.match(/\\\)/g) ?? []).length || (s.match(/\\\[/g) ?? []).length !== (s.match(/\\\]/g) ?? []).length) return false;
  let depth = 0;
  for (const ch of s) depth += ch === "[" ? 1 : ch === "]" ? -1 : 0;
  if (depth !== 0 || /\]\([^)]*$/.test(s)) return false;
  // `[text]` right at the end could still become a link (`[text](…)`).
  if (/\]$/.test(s)) return false;
  // remend drops trailing spaces, which change nothing.
  const bare = s.replace(/[ \t]+$/, "");
  const repaired = remend(s, REMEND);
  const unchanged = repaired === bare || (openEmphasis && repaired.startsWith(bare) && /^[*_~]+$/.test(repaired.slice(bare.length)));
  return unchanged && openMathAsCode(s) === s;
}

/** A link written as an address: never shown in part, its target would change as it grows. */
const ADDRESS = /(?:^|\s)(?:https?:\/\/|www\.)\S*$/i;

const graphemes = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("vi", { granularity: "grapheme" }) : null;

/** A cut inside one token longer than `T.token`: before its last grapheme cluster (which may still grow). */
export function graphemeCut(seg: string): number {
  const token = /\S+$/.exec(seg)?.[0] ?? "";
  if (token.length <= T.token || !graphemes || ADDRESS.test(seg)) return 0;
  let last = 0;
  for (const g of graphemes.segment(seg)) if (g.index > 0) last = g.index;
  return last;
}

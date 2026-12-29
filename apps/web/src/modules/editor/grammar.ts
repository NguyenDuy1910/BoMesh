/**
 * The text format every document of the editor is written in: Markdown read as blocks (headings, paragraphs, lists,
 * code, tables with a caption line, figures), with citations `[@key]`, cross-references `[#name]` and gap markers in its
 * prose. A document type (a student report, `work/report/model.ts`) adds its header on top; nothing here knows one.
 * Mirrors the server's `bomesh.services.artifacts.report` (`body.py`, `inline.py`, `outline.py`), rule for rule, against
 * the same fixtures. Whitespace is the space, the tab and the carriage return only; lines end at a line feed. Offsets
 * index the body as a JavaScript string. Pure: no React, no I/O, no DOM.
 *
 * i18n-exempt-file: the Vietnamese here is the words the grammar reads (the gap marker, the caption and appendix words),
 * never interface text.
 */

/* ═══════════════ Types ═══════════════ */

export type BlockKind = "heading" | "paragraph" | "list" | "code" | "table" | "figure";

export interface Block {
  kind: BlockKind;
  start: number;
  /** Exclusive, before the line feed: `body.slice(start, end)` is the block as written. */
  end: number;
  text: string;
  /** Heading: 1 to 3 (deeper levels read as 3). */
  level?: 1 | 2 | 3;
  /** Heading: the title without its `#` marks and `{-}`. */
  title?: string;
  /** Heading: carries a number when its place allows one (no `{-}`, not an appendix chapter). */
  numbered?: boolean;
  /** Heading: a level-1 heading that opens an appendix. */
  appendix?: boolean;
  /** Figure: its caption. Table: its caption, null when it has no caption line. */
  caption?: string | null;
  /** Figure or table: the name `[#name]` points to. */
  name?: string | null;
  /** Figure: the picture's address; empty when the picture is still to add. */
  src?: string;
}

export interface Section {
  /** 1-based position of the heading among all headings of the body. */
  index: number;
  level: 1 | 2 | 3;
  title: string;
  numbered: boolean;
  /** The section is an appendix chapter or lies in one. */
  appendix: boolean;
  /** "", "1", "1.2" or "1.2.3"; empty when unnumbered or under an unnumbered heading. */
  number: string;
  heading: Block;
  /** Its own text: the blocks up to the next heading of any level. */
  blocks: readonly Block[];
  /** No own block and no deeper heading directly under it. */
  empty: boolean;
  /** A gap marker in the heading or in the own text. */
  hasGap: boolean;
}

/* ═══════════════ Marks in prose (inline.py) ═══════════════ */

const KEY = "[^ \\t\\r\\n\\[\\]{}]{1,80}";
/** A place the author still has to fill in. */
export const GAP = /\[(?:CẦN BỔ SUNG|TO ADD)(?:[ \t]*:[^\]\n]*)?\]/;
const GAP_ALL = new RegExp(GAP.source, "g");
const CITE = new RegExp(`\\[@(${KEY})\\]`, "g");
const CROSS = new RegExp(`\\[#(${KEY})\\]`, "g");
/** `{#name}` closing a caption. */
const NAMED = new RegExp(`[ \\t]*\\{#(${KEY})\\}[ \\t\\r]*$`);
/** A name as `[#name]` and `{#name}` take it. */
export const NAME = new RegExp(`^${KEY}$`);
const BLANKS = " \t\r\n";

export interface Mark {
  kind: "gap" | "citation" | "crossref";
  start: number;
  /** The gap marker as written, the cited key or the name pointed to. */
  value: string;
}

const runLength = (text: string, at: number) => {
  let end = at;
  while (text[end] === "`") end++;
  return end - at;
};

/** Start of the next run of exactly `run` backticks, or −1: a code span closes with what opened it. */
function closingBackticks(text: string, from: number, run: number): number {
  for (let at = text.indexOf("`", from); at >= 0; at = text.indexOf("`", at)) {
    const length = runLength(text, at);
    if (length === run) return at;
    at += length;
  }
  return -1;
}

/** The end of the formula opening at `at` (exclusive), or −1 when the `$` is a plain dollar sign. */
function formulaEnd(text: string, at: number): number {
  if (text.startsWith("$$", at)) {
    const closing = text.indexOf("$$", at + 2);
    return closing >= 0 ? closing + 2 : -1;
  }
  if (at + 1 >= text.length || BLANKS.includes(text[at + 1]!)) return -1;
  for (let i = at + 1; i < text.length && text[i] !== "\n"; i++) {
    if (text[i] === "\\") {
      i++;
      continue;
    }
    // "$5 and $6" is money: a closing "$" follows the formula directly and no digit follows it.
    if (text[i] === "$" && !BLANKS.includes(text[i - 1]!) && !/[0-9]/.test(text[i + 1] ?? "")) return i + 1;
  }
  return -1;
}

/** `text` with inline code and formulas blanked, character for character: a mark is only a mark in prose. */
export function prose(text: string): string {
  const out = text.split("");
  const blank = (start: number, end: number) => {
    for (let i = start; i < end; i++) if (out[i] !== "\n") out[i] = " ";
  };
  for (let at = 0; at < text.length; ) {
    const char = text[at];
    let end = at + 1;
    if (char === "\\") end = at + 2;
    else if (char === "`") {
      const run = runLength(text, at);
      const closing = closingBackticks(text, at + run, run);
      end = closing < 0 ? at + run : closing + run;
      if (closing >= 0) blank(at, end);
    } else if (char === "$") {
      const closing = formulaEnd(text, at);
      if (closing >= 0) {
        end = closing;
        blank(at, end);
      }
    }
    at = end;
  }
  return out.join("");
}

/** Every mark in `text`, in the order written. Nothing inside a gap marker is a citation. */
export function marksOf(text: string): Mark[] {
  let readable = prose(text);
  const found: Mark[] = [...readable.matchAll(GAP_ALL)].map((m) => ({ kind: "gap", start: m.index, value: m[0] }));
  readable = readable.replace(GAP_ALL, (m) => " ".repeat(m.length));
  for (const m of readable.matchAll(CITE)) found.push({ kind: "citation", start: m.index, value: m[1]! });
  for (const m of readable.matchAll(CROSS)) found.push({ kind: "crossref", start: m.index, value: m[1]! });
  return found.sort((a, b) => a.start - b.start);
}

/* ═══════════════ Blocks (body.py) ═══════════════ */

const MAX_LEVEL = 3;
export const APPENDIX_WORDS = ["phụ lục", "appendix"] as const;
export const CAPTION_WORDS = ["Bảng", "Table"] as const;
export const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+([^\n]*))?$/;
export const UNNUMBERED = /[ \t]*\{-\}$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|[0-9]{1,9}[.)])[ \t]+[^ \t\r]/;
const FIGURE = /^!\[([^\n]*)\]\(([^() \t\r\n]*)\)$/;
const CAPTION = new RegExp(`^[ \\t]*(?:${CAPTION_WORDS.join("|")}):[ \\t]*([^\\n]*)$`);
export const DELIMITER_CELL = /^[ \t]*:?-+:?[ \t]*$/;
const CELL_BREAK = /(?<!\\)\|/;

export const strip = (text: string) => text.replace(/^[ \t\r]+|[ \t\r]+$/g, "");
export const rstrip = (text: string) => text.replace(/[ \t\r]+$/, "");

interface Row {
  start: number;
  end: number;
  text: string;
}

function rowsOf(body: string): Row[] {
  const rows: Row[] = [];
  for (let start = 0; start <= body.length; ) {
    let end = body.indexOf("\n", start);
    if (end < 0) end = body.length;
    rows.push({ start, end, text: body.slice(start, end) });
    start = end + 1;
  }
  return rows;
}

/** The fence a line opens, or null. ``` `x` ``` on one line is inline code, not a fence. */
function fenceOf(text: string): string | null {
  const m = FENCE.exec(text);
  return !m || (m[1]![0] === "`" && m[2]!.includes("`")) ? null : m[1]!;
}

export function isAppendixTitle(title: string): boolean {
  // A title typed with combining marks is the same title.
  const lower = title.normalize("NFC").toLowerCase();
  return APPENDIX_WORDS.some((word) => lower.startsWith(word));
}

function headingOf(row: Row): Block | null {
  const m = HEADING.exec(rstrip(row.text));
  if (!m) return null;
  const level = Math.min(m[1]!.length, MAX_LEVEL) as 1 | 2 | 3;
  const written = strip(m[2] ?? "");
  const title = written.replace(UNNUMBERED, "");
  const appendix = level === 1 && isAppendixTitle(title);
  return { kind: "heading", start: row.start, end: row.end, text: row.text, level, title, numbered: title === written && !appendix, appendix };
}

/** A caption's text and the name written at its end. */
export function named(caption: string): { caption: string; name: string | null } {
  const m = NAMED.exec(caption);
  return { caption: strip(m ? caption.slice(0, m.index) : caption), name: m ? m[1]! : null };
}

export function cellsOf(row: string): string[] {
  let inner = strip(row);
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|") && !inner.endsWith("\\|")) inner = inner.slice(0, -1);
  return inner.split(CELL_BREAK);
}

/** A GFM table starts where a row is followed by a delimiter row with as many cells; both hold a `|`. */
export function opensTable(header: string, delimiter: string): boolean {
  if (!header.includes("|") || !delimiter.includes("|")) return false;
  const cells = cellsOf(delimiter);
  return cells.every((cell) => DELIMITER_CELL.test(cell)) && cellsOf(header).length === cells.length;
}

/** What follows `Bảng:` / `Table:` on a caption line; null for any other line. */
const captionLine = (text: string) => CAPTION.exec(text)?.[1] ?? null;

/**
 * The bodies read last with their blocks. A page asks for the same body many times in a row (the layout, the numbers,
 * the reference list, the checks), and a change to the header leaves the body as it was: the blocks are read once.
 */
const READ_KEPT = 4;
const read: { body: string; blocks: readonly Block[] }[] = [];

/** Every block of a body, in order. The result is shared between callers and never changed in place. */
export function parseBlocks(body: string): readonly Block[] {
  const at = read.findIndex((entry) => entry.body === body);
  const entry = at < 0 ? { body, blocks: readBlocks(body) } : read.splice(at, 1)[0]!;
  read.unshift(entry);
  if (read.length > READ_KEPT) read.length = READ_KEPT;
  return entry.blocks;
}

function readBlocks(body: string): Block[] {
  const rows = rowsOf(body);
  const found: Block[] = [];
  const isBlank = (row: Row) => !strip(row.text);
  const block = (kind: BlockKind, first: Row, last: Row, extra: Partial<Block> = {}): Block => ({ kind, start: first.start, end: last.end, text: body.slice(first.start, last.end), ...extra });
  /** Adds the block or blocks of a run of lines that holds no blank line, heading or fence. */
  const readRun = (run: readonly Row[]) => {
    const first = run[0]!;
    const last = run[run.length - 1]!;
    const figure = run.length === 1 ? FIGURE.exec(strip(first.text)) : null;
    if (figure) {
      found.push(block("figure", first, last, { ...named(figure[1]!), src: figure[2]! }));
      return;
    }
    if (LIST_ITEM.test(first.text)) {
      found.push(block("list", first, last));
      return;
    }
    const header = run.findIndex((row, i) => i < run.length - 1 && opensTable(row.text, run[i + 1]!.text));
    if (header < 0) {
      found.push(block("paragraph", first, last));
      return;
    }
    let written = header ? captionLine(run[header - 1]!.text) : null;
    const top = written === null ? header : header - 1;
    if (top) found.push(block("paragraph", first, run[top - 1]!));
    let start = run[top]!;
    const above = found[found.length - 1];
    if (written === null && !top && above?.kind === "paragraph" && !above.text.includes("\n")) {
      // A caption set apart by blank lines: only blank lines lie between two blocks that follow each other.
      written = captionLine(above.text);
      if (written !== null) {
        found.pop();
        start = above;
      }
    }
    found.push(block("table", start, last, written === null ? { caption: null, name: null } : named(written)));
  };
  for (let at = 0; at < rows.length; ) {
    const row = rows[at]!;
    const fence = isBlank(row) ? null : fenceOf(row.text);
    if (isBlank(row)) at++;
    else if (fence) {
      const closing = new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t\\r]*$`);
      let end = rows.findIndex((r, i) => i > at && closing.test(r.text)) + 1;
      if (!end) {
        // An unclosed block takes the rest, without its trailing blank lines.
        end = rows.length;
        while (isBlank(rows[end - 1]!)) end--;
      }
      found.push(block("code", row, rows[end - 1]!));
      at = end;
    } else {
      const heading = headingOf(row);
      if (heading) {
        found.push(heading);
        at++;
        continue;
      }
      let end = at + 1;
      while (end < rows.length && !isBlank(rows[end]!) && !fenceOf(rows[end]!.text) && !HEADING.test(rstrip(rows[end]!.text))) end++;
      readRun(rows.slice(at, end));
      at = end;
    }
  }
  return found;
}

/** The line a heading is written as. */
export const headingLine = (level: number, title: string, numbered: boolean) => `${"#".repeat(level)} ${title}${numbered ? "" : " {-}"}`;

/* ═══════════════ Sections and numbers (outline.py) ═══════════════ */

/** The marks of a block, read once per block (sections, numbers and checks all ask). */
const marksRead = new WeakMap<Block, readonly Mark[]>();
export function blockMarks(block: Block): readonly Mark[] {
  let found = marksRead.get(block);
  if (!found) marksRead.set(block, (found = block.kind === "code" ? [] : marksOf(block.text)));
  return found;
}

const hasGapMark = (block: Block) => blockMarks(block).some((m) => m.kind === "gap");

const sectionsRead = new WeakMap<readonly Block[], readonly Section[]>();
/** The sections of a body's blocks, one per heading, in order. */
export function sectionsFrom(blocks: readonly Block[]): readonly Section[] {
  let found = sectionsRead.get(blocks);
  if (!found) sectionsRead.set(blocks, (found = readSections(blocks)));
  return found;
}

/** What a heading's number is counted from. */
export type HeadingLike = Pick<Block, "level" | "numbered" | "appendix">;

/** Counts headings in document order: moves to a heading and gives its number ("", "1", "1.2") and whether it lies in an appendix. */
export function headingCounter(): (heading: HeadingLike) => { number: string; appendix: boolean } {
  let chapter = 0;
  /** Counters of the numbered level-2 and level-3 headings under the current parents; null: no numbered parent. */
  let below: [number | null, number | null] = [null, null];
  let inAppendix = false;
  /** Moves to `heading` and gives its number. */
  const enter = (heading: HeadingLike): string => {
    const level = heading.level!;
    if (level === 1) {
      inAppendix = !!heading.appendix;
      if (heading.numbered) chapter++;
      below = [heading.numbered ? 0 : null, null];
      return heading.numbered ? String(chapter) : "";
    }
    const count = below[level - 2]!;
    if (level === 2) below[1] = null;
    if (!heading.numbered || count === null) return "";
    below[level - 2] = count + 1;
    if (level === 2) below[1] = 0;
    return [chapter, ...below.slice(0, level - 1)].join(".");
  };
  return (heading) => {
    const number = enter(heading);
    return { number, appendix: inAppendix };
  };
}

/** Counts figures and captioned tables within the last numbered chapter: "2.1", or "1" before the first one. */
export function captionCounter(): { heading: (heading: HeadingLike) => void; next: (kind: "figure" | "table") => string } {
  let chapter = 0;
  let counts = { figure: 0, table: 0 };
  return {
    heading: (h) => {
      if (h.level !== 1 || !h.numbered) return;
      chapter++;
      counts = { figure: 0, table: 0 };
    },
    next: (kind) => {
      const n = ++counts[kind];
      return chapter ? `${chapter}.${n}` : String(n);
    },
  };
}

function readSections(blocks: readonly Block[]): Section[] {
  const found: Section[] = [];
  const count = headingCounter();
  blocks.forEach((heading, at) => {
    if (heading.kind !== "heading") return;
    let following = at + 1;
    while (following < blocks.length && blocks[following]!.kind !== "heading") following++;
    const own = blocks.slice(at + 1, following);
    const next = blocks[following];
    const { number, appendix } = count(heading);
    found.push({
      index: found.length + 1,
      level: heading.level!,
      title: heading.title ?? "",
      numbered: !!heading.numbered,
      appendix,
      number,
      heading,
      blocks: own,
      empty: !own.length && !(next && next.level! > heading.level!),
      hasGap: [heading, ...own].some(hasGapMark),
    });
  });
  return found;
}

export const unaccented = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");

/* ═══════════════ Tables and figures as blocks ═══════════════ */

export interface TableData {
  /** Null: the table has no caption line. */
  caption: string | null;
  name: string | null;
  /** The header row first; every row as wide as the header. */
  rows: string[][];
}

/** A name for a caption from its words ("so-do-erd"), unique among `taken`. */
export function captionName(caption: string, taken: readonly string[]): string {
  const base =
    unaccented(caption)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .split("-")
      .slice(0, 4)
      .join("-") || "muc";
  let name = base;
  for (let i = 2; taken.includes(name); i++) name = `${base}-${i}`;
  return name;
}

/** What a typed name becomes: the characters a name takes, at most 80. */
export function cleanName(name: string): string {
  return unaccented(name)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

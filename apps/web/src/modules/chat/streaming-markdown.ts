/**
 * Streaming markdown geometry: where accumulated assistant text may be cut, and
 * how fast to put it on screen.
 *
 * The renderer parses every finished piece once and re-parses only the piece
 * being written: a block, one item of a list, or one row of a table
 * ({@link segmentMarkdown}). Both decisions live here as pure code.
 */

/** One paint at 60 Hz (ms). */
const FRAME_MS = 1000 / 60;
/** How far the screen trails the received text while streaming (ms of backlog): the time constant of the reveal. */
const TARGET_LAG_MS = 220;
/** Once the stream ended, what is left shows within this. */
const DONE_DRAIN_MS = 300;
/** Never fewer characters than this per frame while text waits. */
const MIN_STEP = 1;
/** A token longer than this shows grapheme by grapheme rather than stall the reveal. */
const MAX_WORD = 24;
/** A link or a `[n]` marker shorter than this appears whole; a longer link text may show as it is written. */
const MAX_BRACKET = 120;

/**
 * Paces the reveal to the backlog: each frame shows `max(MIN_STEP, ceil(backlog / (TARGET_LAG_MS / FRAME_MS)))`
 * characters, so the screen trails the received text by about `TARGET_LAG_MS` whatever the bursts of the network,
 * and catches up faster the further behind it is. Once the stream ended, the rest drains at a steady pace that ends
 * within `DONE_DRAIN_MS`. The client paces paints, it never holds text.
 */
export class RevealPacer {
  private position: number;
  /** Characters per frame once the stream ended (fixed when the drain starts, so it ends on time). */
  private drain = 0;

  constructor(start = 0) {
    this.position = start;
  }

  /** Where the reveal of `received` characters stands after `elapsed` ms; `done` once no more text is coming. */
  advance(received: number, elapsed: number, done: boolean): number {
    const backlog = received - this.position;
    if (backlog <= 0) {
      this.drain = 0;
      return (this.position = received);
    }
    let step: number;
    if (done) {
      this.drain ||= Math.max(MIN_STEP, Math.ceil(backlog / (DONE_DRAIN_MS / FRAME_MS)));
      step = this.drain;
    } else {
      this.drain = 0;
      step = Math.max(MIN_STEP, Math.ceil(backlog / (TARGET_LAG_MS / FRAME_MS)));
    }
    this.position = Math.min(received, this.position + step * (elapsed / FRAME_MS));
    return this.position;
  }
}

const words = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("vi", { granularity: "word" }) : null;
const graphemes = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("vi", { granularity: "grapheme" }) : null;

/** The last boundary of `segmenter` at or before `position`, looking back no further than `from`. The text is
 *  segmented a little past `position`, so a grapheme cluster (an emoji sequence, a letter and its marks) that
 *  `position` falls inside is seen whole. */
function lastBoundary(segmenter: Intl.Segmenter, text: string, from: number, position: number): number {
  let boundary = from;
  for (const { index } of segmenter.segment(text.slice(from, Math.min(text.length, position + 2 * MAX_WORD)))) {
    if (from + index > position) break;
    boundary = from + index;
  }
  return boundary;
}

/** Markdown punctuation that only means something in runs (`**`, `__`, `~~`, backticks). */
const RUN = "*_~`";

/**
 * How much of `text` to show for a reveal at `position`, never less than `shown`: whole words (Intl.Segmenter, so a
 * Vietnamese letter written as several code points or an emoji sequence never shows in part), grapheme by grapheme
 * only inside a token longer than `MAX_WORD`; never inside a run of markdown punctuation, and never inside a short link
 * or `[n]` citation marker, which appears whole.
 */
export function snapToBoundary(text: string, position: number, shown: number): number {
  const at = Math.min(text.length, Math.floor(position));
  if (at >= text.length) return text.length;
  if (at <= shown) return shown;
  const from = Math.max(shown, at - 4 * MAX_WORD);
  let cut: number;
  if (words && graphemes) {
    cut = lastBoundary(words, text, from, at);
    if (cut <= shown && at - shown > MAX_WORD) cut = lastBoundary(graphemes, text, from, at);
  } else {
    cut = at;
    while (cut > from && !/\s/.test(text[cut - 1]!)) cut -= 1;
    if (cut <= shown && at - shown > MAX_WORD) cut = at;
  }
  // Not inside a run of markdown punctuation (`**`, `~~`, backticks), and not right after one that opens (nothing
  // written after it yet): before the whole run.
  while (cut > shown && RUN.includes(text[cut - 1]!) && text[cut] === text[cut - 1]) cut -= 1;
  let run = cut;
  while (run > shown && RUN.includes(text[run - 1]!)) run -= 1;
  if (run < cut && (run === 0 || /\s/.test(text[run - 1]!))) cut = run;
  // Not inside a bracket that is not closed yet, nor inside a link's `](url)`: before its `[`.
  const line = text.lastIndexOf("\n", cut - 1) + 1;
  const open = text.lastIndexOf("[", cut - 1);
  if (open >= line && open > text.lastIndexOf("]", cut - 1) && cut - open <= MAX_BRACKET) cut = open;
  else {
    const target = text.lastIndexOf("](", cut - 1);
    if (target >= line && target > text.lastIndexOf(")", cut - 1)) {
      const label = text.lastIndexOf("[", target);
      if (label >= line) cut = label;
    }
  }
  return Math.max(cut, shown);
}

/** Hast as the caret plugin sees it. */
export interface CaretNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: CaretNode[];
}

/** Blocks the caret enters to reach the end of the text. Anything else that ends the text — an inline run (bold, a
 *  link, a citation), code, math, or a void element (`hr`, `br`, `img`, a task checkbox) — keeps the caret after it. */
const CARET_DESCEND = new Set(["p", "li", "blockquote", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "thead", "tbody", "tfoot", "tr", "section"]);
/** Containers a `<span>` may not be a child of: the caret is left out instead of nesting invalid markup. */
const CARET_NO_SPAN = new Set(["ul", "ol", "table", "thead", "tbody", "tfoot", "tr"]);

/** Rehype plugin: the writing caret at the very end of the text (preview `.chat-caret`). */
export function rehypeCaret() {
  return (tree: CaretNode) => {
    let host = tree;
    for (;;) {
      const last = lastContent(host);
      if (last?.type !== "element" || !CARET_DESCEND.has(last.tagName ?? "")) break;
      host = last;
    }
    if (CARET_NO_SPAN.has(host.tagName ?? "")) return;
    host.children = [...(host.children ?? []), { type: "element", tagName: "span", properties: { className: ["chat-caret"], ariaHidden: "true" }, children: [] }];
  };
}

/** The last child that shows something (the whitespace between block elements is not content). */
function lastContent(node: CaretNode): CaretNode | undefined {
  const children = node.children ?? [];
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = children[index]!;
    if (child.type === "comment" || (child.type === "text" && !child.value?.trim())) continue;
    return child;
  }
  return undefined;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
/** A list item's first line: indent, marker (bullet, or number and delimiter), then the space before its content. */
const LIST_ITEM = /^( {0,3})(?:([-*+])|(\d{1,9})([.)]))([ \t]+|$)/;
const LIST_MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const TASK_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\](?:[ \t]|$)/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
/** Starts a block that ends a paragraph, a list or a table it follows without a blank line. */
const BLOCK_START = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|`{3,}|~{3,}|\$\$)/;
const TABLE_LINE = /^ {0,3}\|/;
const TABLE_DELIMITER = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/**
 * One top-level piece of an answer, parsed on its own: a block of Markdown, or a list or a table whose items and rows
 * are parsed one by one inside the one list or table they belong to.
 */
export type Segment =
  | { kind: "md"; source: string }
  /** `items`: each item's own source, from its marker. `loose`: per item, whether its text is paragraphs — an item's
   *  own blank line decides it, never a later item's, so an item already shown never changes. */
  | { kind: "list"; ordered: boolean; start: number; loose: boolean[]; task: boolean; items: string[] }
  /** `delimiter` empty: the header is written but not yet known to be a table (it shows nothing yet). */
  | { kind: "table"; header: string; delimiter: string; rows: string[] };

/**
 * Split accumulated markdown into the pieces it is rendered from. Each may be parsed once it is finished; only the
 * last (and in a list or table only its last item or row) is still being written. Stored answers render from the
 * same pieces, so a streamed answer ends as exactly the stored one.
 *
 * A cut may only fall where a markdown block actually ends: cutting inside a block changes what the text means — a
 * fenced code block loses its terminator and swallows the following prose, an indented list continuation becomes a
 * code block. So blocks are cut at a blank line followed by a new top-level block, or where a list or a table starts
 * right after a paragraph or a heading (both interrupt a paragraph), and lists and tables are cut between items and
 * rows. What one piece needs from another (a reference definition, a footnote's number) comes from
 * `withCrossReferences`.
 */
export function segmentMarkdown(content: string, open = false): Segment[] {
  if (!content) return [];
  const blocks = blocksOf(content);
  return blocks.flatMap((block, i) => segmentsOf(block, open && i === blocks.length - 1));
}

/** Top-level blocks: cut at a blank line followed by a new top-level block, never inside a fence, math or a list. */
function blocksOf(content: string): string[] {
  const cuts = [0];
  let offset = 0;
  let openFence: string | null = null;
  let openMath = false;
  let openList = false;
  let previousLineIsBlank = false;

  for (const line of content.split("\n")) {
    const isBlank = !line.trim();
    const isIndented = /^[ \t]/.test(line);
    const isListItem = LIST_MARKER.test(line);
    if (
      previousLineIsBlank
      && !isBlank
      && !openFence
      && !openMath
      // Indented text continues the item or code block above the blank line.
      && !isIndented
      // A list item after a blank line continues a loose list; splitting it off
      // would render one list as several.
      && !(isListItem && openList)
    ) {
      cuts.push(offset);
    }

    if (openFence) {
      if (closesFence(line, openFence)) openFence = null;
    } else {
      const fence = FENCE_OPEN.exec(line);
      if (fence) openFence = fence[1];
      else if (countDisplayMathMarkers(line) % 2 === 1) openMath = !openMath;
    }
    if (!openFence && !isBlank) {
      // A list stays open across its own blank lines and indented continuations.
      openList = isListItem || (openList && isIndented);
    }

    // A blank line inside a fence or a display-math block separates nothing.
    previousLineIsBlank = isBlank && !openFence && !openMath;
    offset += line.length + 1;
  }
  return cuts.map((at, i) => content.slice(at, cuts[i + 1] ?? content.length));
}

type Piece = { kind: "md" | "list" | "table"; lines: string[] };

const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

/** A line a list or a table may follow without a blank line: paragraph text, or a heading (it ends at its line). */
function leadsIn(line: string, interruptible: boolean, first: boolean): boolean {
  if (!line.trim()) return false;
  if (HEADING.test(line)) return true;
  return (first || interruptible) && !BLOCK_START.test(line) && !THEMATIC_BREAK.test(line);
}

/** One block's segments: where a list or a table starts after a paragraph or a heading, or a block starts after a
 *  list or a table, the block is several; a list is cut between its items, a table between its rows. In the block
 *  being written (`open`), a header line whose delimiter row has not arrived yet is held as a table that shows
 *  nothing. */
function segmentsOf(block: string, open: boolean): Segment[] {
  const lines = block.split("\n");
  const pieces: Piece[] = [];
  let piece: Piece | null = null;
  // The md piece so far is paragraph text or a heading: what a list or a table may interrupt.
  let interruptible = false;
  let openFence: string | null = null;
  let listIndent = 0;
  // The content column of the list item being written: after a blank line, text left of it is not the item's.
  let contentColumn = 0;
  let afterBlank = false;

  const start = (kind: Piece["kind"], line: string, item?: RegExpExecArray | null) => {
    piece = { kind, lines: [line] };
    pieces.push(piece);
    if (kind === "list") {
      listIndent = item![1]!.length;
      contentColumn = columnOf(item!);
    }
    if (kind === "md") {
      interruptible = leadsIn(line, false, true);
      const fence = FENCE_OPEN.exec(line);
      if (fence) openFence = fence[1]!;
    }
  };
  lines.forEach((line, i) => {
    const current = piece as Piece | null;
    if (openFence) {
      current!.lines.push(line);
      if (closesFence(line.trimStart(), openFence)) openFence = null;
      return;
    }
    const blank = !line.trim();
    const wasBlank = afterBlank;
    afterBlank = blank;
    const item = LIST_ITEM.exec(line);
    const isItem = !!item && !THEMATIC_BREAK.test(line);
    const next = lines[i + 1];
    // The text ends at this line (or at the start of the next one, not written yet).
    const atEnd = i + 1 === lines.length || (i + 2 === lines.length && next === "");
    const header = TABLE_LINE.test(line) && (next?.trim() ? isDelimiterOf(line, next) || (open && i + 2 === lines.length && isDelimiterPrefix(next)) : open && atEnd);
    if (!current) {
      start(isItem ? "list" : header ? "table" : "md", line, item);
      return;
    }
    if (current.kind === "md") {
      // After a blank line any list or table starts; without one, a bullet list with content, a list numbered from 1,
      // or a table interrupts a paragraph or follows a heading.
      const list = isItem && (wasBlank || (/\S/.test(line.slice(item![0].length)) && (!item![3] || item![3] === "1")));
      if ((interruptible || wasBlank) && (list || header)) {
        start(list ? "list" : "table", line, item);
        return;
      }
      current.lines.push(line);
      interruptible = leadsIn(line, interruptible, false);
      const fence = FENCE_OPEN.exec(line);
      if (fence) openFence = fence[1]!;
      return;
    }
    if (current.kind === "list") {
      const indent = line.length - line.trimStart().length;
      if (isItem && indent < contentColumn) contentColumn = columnOf(item!);
      // After a blank line, text left of the item's content column is not the item's; a block start at the list's
      // own indent (a heading, a quote, a fence, a table, a rule) ends it even without one.
      else if (!blank && ((wasBlank && indent < contentColumn) || (indent <= listIndent && (BLOCK_START.test(line) || TABLE_LINE.test(line) || THEMATIC_BREAK.test(line))))) {
        start(header ? "table" : "md", line);
        return;
      }
      current.lines.push(line);
      const fence = FENCE_OPEN.exec(line.trimStart());
      if (fence) openFence = fence[1]!;
      return;
    }
    // A table runs to the next block start; a plain line after it is one more row.
    if (!blank && (BLOCK_START.test(line) || isItem || THEMATIC_BREAK.test(line))) {
      start(isItem ? "list" : "md", line, item);
      return;
    }
    current.lines.push(line);
  });
  return (pieces as Piece[]).flatMap((p, i) => {
    // Every piece but the block's last ends where the next begins: keep the line break between them with it.
    const source = p.lines.join("\n") + (i < pieces.length - 1 ? "\n" : "");
    if (p.kind === "list") return listSegments(source);
    if (p.kind === "table") return [tableSegment(p.lines)];
    return [{ kind: "md", source }];
  });
}

/** Where a list item's content starts (CommonMark): after its marker and 1–4 spaces, else one column after it. */
function columnOf(item: RegExpExecArray): number {
  const spaces = item[5]!.length;
  const marker = item[0].length - item[1]!.length - spaces;
  return item[1]!.length + marker + (spaces >= 1 && spaces <= 4 ? spaces : 1);
}

/** A delimiter row with as many cells as the header: the two lines are a table. */
function isDelimiterOf(header: string, line: string): boolean {
  return TABLE_DELIMITER.test(line) && tableCells(line).length === tableCells(header).length;
}

/** The start of a delimiter row (`|---|:-` …): the header above it is held until it is complete. */
function isDelimiterPrefix(line: string): boolean {
  return /^ {0,3}\|?[ \t]*(?::?-*:?[ \t]*\|?[ \t]*)*$/.test(line) && /[-:|]/.test(line);
}

/**
 * A table row's cells (GFM): split at every `|` not escaped with a backslash, the outer pipes optional. With `count`
 * (the header's), missing cells are empty and extra ones dropped, as a table renders them.
 */
export function tableCells(row: string, count?: number): string[] {
  let cells = row.trim();
  if (cells.startsWith("|")) cells = cells.slice(1);
  if (cells.endsWith("|") && !cells.endsWith("\\|")) cells = cells.slice(0, -1);
  const split = cells.split(/(?<!\\)\|/);
  return count === undefined ? split : Array.from({ length: count }, (_, i) => split[i] ?? "");
}

function tableSegment(lines: string[]): Segment {
  const [header = "", delimiter = "", ...rows] = lines;
  const complete = !!delimiter && isDelimiterOf(header, delimiter);
  return { kind: "table", header, delimiter: complete ? delimiter : "", rows: complete ? rows.filter((r) => r.trim()) : [] };
}

/**
 * A list's segments: one per run of items of one kind (a new bullet character or delimiter starts a new list), each
 * cut into its items. An item is its marker line and everything up to the next sibling marker (a marker left of the
 * item's content column). An item is loose (its text is paragraphs) when a blank line (outside code) separates two
 * blocks of it; a blank line between items changes nothing, so a later item never re-renders an earlier one.
 */
function listSegments(source: string): Segment[] {
  type Item = { lines: string[]; blankThenText: boolean };
  const lists: Array<{ family: string; ordered: boolean; start: number; items: Item[] }> = [];
  let contentColumn = 0;
  let openFence: string | null = null;
  let pendingBlank = false;
  for (const line of source.split("\n")) {
    const item = openFence ? null : LIST_ITEM.exec(line);
    const list = lists.at(-1);
    if (item && (!list || item[1]!.length < contentColumn)) {
      const family = item[2] ?? item[4]!;
      contentColumn = columnOf(item);
      const fresh: Item = { lines: [line], blankThenText: false };
      if (list && list.family === family) list.items.push(fresh);
      else lists.push({ family, ordered: !item[2], start: item[2] ? 1 : Number(item[3]), items: [fresh] });
      pendingBlank = false;
      continue;
    }
    const current = list!.items.at(-1)!;
    current.lines.push(line);
    if (openFence) {
      if (closesFence(line.trimStart(), openFence)) openFence = null;
      continue;
    }
    const fence = FENCE_OPEN.exec(line.trimStart());
    if (fence) openFence = fence[1]!;
    if (!line.trim()) {
      pendingBlank = true;
    } else if (pendingBlank) {
      current.blankThenText = true;
      pendingBlank = false;
    }
  }
  return lists.map((list, l) => {
    const last = list.items.length - 1;
    const items = list.items.map((item, i) => item.lines.join("\n") + (i < last || l < lists.length - 1 ? "\n" : ""));
    return { kind: "list", ordered: list.ordered, start: list.start, loose: list.items.map((item) => item.blankThenText), task: items.some((item) => TASK_ITEM.test(item)), items } satisfies Segment;
  });
}

function closesFence(line: string, openFence: string): boolean {
  const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return Boolean(
    closing
    && closing[1][0] === openFence[0]
    && closing[1].length >= openFence.length,
  );
}

function countDisplayMathMarkers(line: string): number {
  return line.split("$$").length - 1;
}

/**
 * The piece being written, ready to parse: math that is not closed yet shows as its TeX in code type (never a
 * half-rendered formula), then the rest of the unfinished syntax is closed by the caller (`remend`).
 */
export function openMathAsCode(source: string): string {
  let inFence: string | null = null;
  let offset = 0;
  let displayOpen = -1;
  for (const line of source.split("\n")) {
    if (inFence) {
      if (closesFence(line, inFence)) inFence = null;
    } else {
      const fence = FENCE_OPEN.exec(line);
      if (fence) inFence = fence[1]!;
      else {
        let at = line.indexOf("$$");
        while (at >= 0) {
          displayOpen = displayOpen < 0 ? offset + at : -1;
          at = line.indexOf("$$", at + 2);
        }
      }
    }
    offset += line.length + 1;
  }
  if (inFence) return source;
  if (displayOpen >= 0) {
    const tex = source.slice(displayOpen + 2).replace(/^\n/, "");
    return `${source.slice(0, displayOpen)}\n\`\`\`tex\n${tex}\n\`\`\``;
  }
  // Inline math: a `$` that opens (a word follows it) with no `$` after it in its paragraph.
  const paragraph = source.lastIndexOf("\n\n") + 1;
  const tail = source.slice(paragraph);
  const singles = [...tail.matchAll(/(?<![\\$])\$(?!\$)/g)].map((m) => m.index!);
  const code = [...tail.matchAll(/`/g)].length % 2 === 1;
  if (code || singles.length % 2 === 0) return source;
  const open = singles.at(-1)!;
  if (!/\S/.test(tail[open + 1] ?? "")) return source;
  return `${source.slice(0, paragraph + open)}\`${tail.slice(open).replaceAll("`", "")}\``;
}

/* ═══════════════ Cross references ═══════════════
   Pieces are parsed apart, and what one needs from another must never change what is already on screen. A footnote
   call (`[^id]`) is a superscript number, by first appearance, from the moment it is written (GFM footnotes are not
   part of the chat dialect); its definition (`[^id]: text`) reads as that number and its text, where it is written. A
   full or collapsed reference (`[text][label]`) is a link once its definition is complete and, until then, the same
   text, locked; a shortcut reference (`[label]`) stays text, since a later definition would turn it into a link. */

/** Marks the renderer turns into elements (`rehypeCrossReferences`): a footnote number, a locked reference. Every
 *  private-use mark of the answer's text is listed here, so no two mean the same characters. */
export const NOTE_MARK = ["\uE000", "\uE001"] as const;
export const LOCKED_MARK = ["\uE002", "\uE003"] as const;
/** A citation marker standing for its own citations (`citations.ts` `markedText`, `rehypeCitationMarkers`). */
export const CITATION_MARK = ["\uE004", "\uE005"] as const;

export interface CrossReferences {
  /** Footnote ids by first appearance. */
  notes: ReadonlyMap<string, number>;
  /** Complete reference definitions (their source line), by normalized label. */
  definitions: ReadonlyMap<string, string>;
}

const NO_REFERENCES: CrossReferences = { notes: new Map(), definitions: new Map() };
const NOTE_CALL = /\[\^([^\]\s]+)\]/g;
const NOTE_DEFINITION = /^( {0,3})\[\^([^\]\s]+)\]:[ \t]*/;
const DEFINITION = /^ {0,3}\[((?:[^\]\\^]|\\.)(?:[^\]\\]|\\.)*)\]:[ \t]*\S/;
const FULL_REFERENCE = /\[((?:[^\]\\]|\\.)+)\]\[((?:[^\]\\]|\\.)*)\]/g;
// Not the label half of a full reference (`[text][label]`), not escaped, not a link or a definition.
const SHORTCUT_REFERENCE = /(?<![\]\\])\[((?:[^\]\\[]|\\.)+)\](?![[(:])/g;
const label = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** `text` outside code: each prose run of each line goes through `map` (`start`: the run begins its line). */
function mapProse(text: string, map: (run: string, start: boolean) => string): string {
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      if (fence) {
        if (closesFence(line.trimStart(), fence)) fence = null;
        return line;
      }
      const open = FENCE_OPEN.exec(line.trimStart());
      if (open) {
        fence = open[1]!;
        return line;
      }
      return line
        .split(/(`+[^`]*`+)/)
        .map((run, i) => (i % 2 ? run : map(run, i === 0)))
        .join("");
    })
    .join("\n");
}

/** The footnote numbers and complete reference definitions of a whole answer. */
export function crossReferencesOf(text: string): CrossReferences {
  if (!text.includes("[^") && !text.includes("]:")) return NO_REFERENCES;
  const notes = new Map<string, number>();
  const definitions = new Map<string, string>();
  // Only a line that ended defines anything: the last one may still grow.
  const complete = text.slice(0, text.lastIndexOf("\n") + 1);
  mapProse(text, (run) => {
    for (const m of run.matchAll(NOTE_CALL)) if (!notes.has(m[1]!)) notes.set(m[1]!, notes.size + 1);
    return run;
  });
  mapProse(complete, (run, start) => {
    const m = start ? DEFINITION.exec(run) : null;
    if (m && !definitions.has(label(m[1]!))) definitions.set(label(m[1]!), run.trim());
    return run;
  });
  return { notes, definitions };
}

/** A piece ready for its own parse: footnotes and references marked, and the definitions its references need (to be
 *  parsed after it). */
export function withCrossReferences(source: string, refs: CrossReferences): { text: string; definitions: string } {
  if (!source.includes("[^") && !source.includes("][") && !refs.definitions.size) return { text: source, definitions: "" };
  const used = new Set<string>();
  const note = (id: string) => `${NOTE_MARK[0]}${refs.notes.get(id) ?? ""}${NOTE_MARK[1]}`;
  const text = mapProse(source, (run, start) =>
    run
      .replace(NOTE_DEFINITION, (all, indent: string, id: string) => (start ? `${indent}${note(id)} ` : all))
      .replace(NOTE_CALL, (_, id: string) => note(id))
      .replace(FULL_REFERENCE, (all, text: string, ref: string) => {
        const key = label(ref || text);
        if (!refs.definitions.has(key)) return `${LOCKED_MARK[0]}${text}${LOCKED_MARK[1]}`;
        used.add(key);
        return all;
      })
      // As character references: a backslash escape `\[` would read as display math (`normalizeMarkdownMath`).
      .replace(SHORTCUT_REFERENCE, (all, text: string) => (refs.definitions.has(label(text)) ? `&#91;${text}&#93;` : all)),
  );
  return { text, definitions: used.size ? `\n\n${[...used].map((key) => refs.definitions.get(key)).join("\n")}\n` : "" };
}

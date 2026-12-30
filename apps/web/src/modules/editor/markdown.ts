import type { BlockContent, DefinitionContent, List, Paragraph, PhrasingContent, Root, RootContent } from "mdast";
import { Fragment, type Mark as PMMark, type Node as PMNode } from "prosemirror-model";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { escapeLoneDollars } from "../chat/math.ts";
import { DELIMITER_CELL, cellsOf, headingLine, marksOf, parseBlocks, strip, type Block } from "./grammar.ts";
import { schema } from "./schema.ts";

/**
 * A document's Markdown as the editor's tree and back. One rule: text the person did not touch comes back byte for byte.
 * The tree shares its untouched blocks between versions, so each parsed block remembers the text it was read from
 * (`origins`); only a changed block is written anew, in one plain form, and what was written is read again to be sure it
 * says the same. Empty paragraphs are places to type, never stored. Pure: no DOM, no React.
 */

const n = schema.nodes;
const m = schema.marks;

/* ═══════════════ Reading ═══════════════ */

const reader = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).use(remarkMath);
const tree = (text: string) => reader.parse(text) as Root;

/** Citations, cross-references and gaps become links to these addresses for the Markdown reader, then atoms. */
const ATOM = "#ed-atom:";

function readable(text: string): string {
  let out = "";
  let from = 0;
  for (const mark of marksOf(text)) {
    const written = mark.kind === "gap" ? mark.value : `[${mark.kind === "citation" ? "@" : "#"}${mark.value}]`;
    out += `${text.slice(from, mark.start)}[x](${ATOM}${encodeURIComponent(written).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})`;
    from = mark.start + written.length;
  }
  return escapeLoneDollars(out + text.slice(from));
}

const atomText = (href: string) => decodeURIComponent(href.slice(ATOM.length));
/** A slice of what the reader was given, as the document has it. */
const original = (slice: string) => slice.replace(/\[x\]\(#ed-atom:([^)]*)\)/g, (_, written: string) => decodeURIComponent(written));

function atomOf(written: string): PMNode {
  if (written.startsWith("[@")) return n.cite.create({ key: written.slice(2, -1) });
  if (written.startsWith("[#")) return n.xref.create({ name: written.slice(2, -1) });
  return n.gap.create({ text: written });
}

const textNodes = (text: string, marks: readonly PMMark[]): PMNode[] =>
  text.split(/\n/).flatMap((line, i) => [...(i ? [n.hard_break.create()] : []), ...(line ? [schema.text(line, marks)] : [])]);

function phrasing(children: readonly PhrasingContent[], source: string, marks: readonly PMMark[] = []): PMNode[] {
  return children.flatMap((child): PMNode[] => {
    const slice = () => source.slice(child.position!.start.offset, child.position!.end.offset);
    const keep = () => [n.source.create({ text: original(slice()) }, null, marks)];
    switch (child.type) {
      case "text":
        return textNodes(child.value, marks);
      case "strong":
        return phrasing(child.children, source, m.strong.create().addToSet(marks));
      case "emphasis":
        return phrasing(child.children, source, m.em.create().addToSet(marks));
      case "delete":
        return phrasing(child.children, source, m.strike.create().addToSet(marks));
      case "inlineCode":
        return child.value ? [schema.text(child.value.replace(/\n/g, " "), [m.code.create()])] : [];
      case "break":
        return [n.hard_break.create()];
      case "link": {
        if (child.url.startsWith(ATOM)) return [atomOf(atomText(child.url)).mark(marks.filter((mark) => mark.type !== m.code))];
        // An address typed as plain text is text: the reader made the link, not the author.
        if (!child.position || !/^[[<]/.test(slice())) return phrasing(child.children, source, marks);
        return phrasing(child.children, source, m.link.create({ href: child.url, title: child.title ?? null }).addToSet(marks));
      }
      default:
        if ((child.type as string) === "inlineMath") return [n.math.create({ tex: (child as unknown as { value: string }).value, display: slice().startsWith("$$") }, null, marks)];
        return keep();
    }
  });
}

/** One line of inline Markdown (a caption, a cell, a sentence). The leading mark keeps it from opening a list or a heading. */
export function parseInline(text: string): Fragment {
  if (!text.trim()) return Fragment.empty;
  const source = readable(`.${text.trim().replace(/\s*\n\s*/g, "\n")}`);
  const only = tree(source).children;
  const first = only[0];
  if (only.length !== 1 || first?.type !== "paragraph") return Fragment.from(textNodes(text.trim(), []));
  const nodes = phrasing(first.children, source);
  const lead = nodes[0];
  if (!lead?.isText || !lead.text!.startsWith(".")) return Fragment.from(textNodes(text.trim(), []));
  const rest = lead.text!.slice(1);
  return Fragment.from(rest ? [schema.text(rest, lead.marks), ...nodes.slice(1)] : nodes.slice(1));
}

/** Plain text with its gap markers: a heading's title. */
export function parseTitle(title: string): Fragment {
  const nodes: PMNode[] = [];
  let from = 0;
  const put = (text: string) => text && nodes.push(schema.text(text));
  for (const mark of marksOf(title)) {
    if (mark.kind !== "gap") continue;
    put(title.slice(from, mark.start));
    nodes.push(n.gap.create({ text: mark.value }));
    from = mark.start + mark.value.length;
  }
  put(title.slice(from));
  return Fragment.from(nodes);
}

const paragraphOf = (node: Paragraph, source: string) => n.paragraph.create(null, phrasing(node.children, source));

function listOf(list: List, source: string): PMNode | null {
  const items: PMNode[] = [];
  for (const item of list.children) {
    if (item.checked != null) return null;
    const [first, ...rest] = item.children as (BlockContent | DefinitionContent)[];
    if (first && first.type !== "paragraph") return null;
    const nested: PMNode[] = [];
    for (const child of rest) {
      const inner = child.type === "list" ? listOf(child, source) : null;
      if (!inner) return null;
      nested.push(inner);
    }
    items.push(n.list_item.create(null, [first ? paragraphOf(first as Paragraph, source) : n.paragraph.create(), ...nested]));
  }
  return list.ordered ? n.ordered_list.create({ start: list.start ?? 1 }, items) : n.bullet_list.create(null, items);
}

function shapeOf(node: RootContent, source: string): PMNode | null {
  if (node.type === "paragraph") return paragraphOf(node, source);
  if (node.type === "list") return listOf(node, source);
  if (node.type === "blockquote") return node.children.every((c) => c.type === "paragraph") && node.children.length ? n.blockquote.create(null, node.children.map((c) => paragraphOf(c as Paragraph, source))) : null;
  if ((node.type as string) === "math") return n.paragraph.create(null, n.math.create({ tex: (node as unknown as { value: string }).value, display: true }));
  return null;
}

/** A paragraph or a list as the grammar cut it: the nodes it reads as, or its source when the editor has no shape for it. */
function proseOf(text: string): PMNode[] {
  const source = readable(text);
  const shapes = tree(source).children.map((child) => shapeOf(child, source));
  if (shapes.length && shapes.every((shape) => shape !== null)) return shapes as PMNode[];
  return [n.source_block.create(null, schema.text(text))];
}

function tableNode(block: Block): PMNode {
  const rows = block.text.split("\n").filter((row) => strip(row));
  const at = rows.findIndex((row) => row.includes("|") && cellsOf(row).every((cell) => DELIMITER_CELL.test(cell)));
  const aligns = cellsOf(rows[at] ?? "").map((cell) => {
    const [left, right] = [/^[ \t]*:/.test(cell), /:[ \t]*$/.test(cell)];
    return left && right ? "center" : right ? "right" : left ? "left" : null;
  });
  const grid = [rows[at - 1] ?? "", ...rows.slice(at + 1)].map((row) => cellsOf(row).map((cell) => strip(cell).replace(/\\\|/g, "|")));
  const width = Math.max(1, aligns.length);
  const row = (cells: readonly string[], head: boolean) =>
    n.table_row!.create(
      null,
      Array.from({ length: width }, (_, i) => (head ? n.table_header! : n.table_cell!).create({ align: aligns[i] ?? null }, n.paragraph.create(null, parseInline(cells[i] ?? "")))),
    );
  return n.table_block.create({ name: block.name ?? null }, [n.caption.create(null, parseInline(block.caption ?? "")), n.table!.create(null, grid.map((cells, i) => row(cells, i === 0)))]);
}

function codeNode(block: Block): PMNode {
  const lines = block.text.split("\n");
  const closed = lines.length > 1 && /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.test(lines[lines.length - 1]!);
  const text = lines.slice(1, closed ? -1 : undefined).join("\n");
  return n.code_block.create({ info: lines[0]!.replace(/^ {0,3}(`{3,}|~{3,})/, "").trim() }, text ? schema.text(text) : null);
}

function nodesOf(block: Block): PMNode[] {
  switch (block.kind) {
    case "heading":
      return [n.heading.create({ level: block.level!, numbered: block.numbered || !!block.appendix }, parseTitle(block.title ?? ""))];
    case "code":
      return [codeNode(block)];
    case "table":
      return [tableNode(block)];
    case "figure":
      return [n.figure.create({ src: block.src ?? "", name: block.name ?? null }, n.caption.create(null, parseInline(block.caption ?? "")))];
    default:
      return proseOf(block.text);
  }
}

/** Where a block of the tree came from: the text it was read from, the nodes that text reads as (one, rarely more), and
 *  what stood between it and the block that followed. */
interface Origin {
  text: string;
  nodes: readonly PMNode[];
  gap: string;
  next: PMNode | null;
}
const origins = new WeakMap<PMNode, Origin>();

/** Whether a section of its own text is empty: a heading followed by nothing, or by a heading that is not deeper. */
const opensEmpty = (heading: PMNode, next: PMNode | undefined) => !next || (next.type === n.heading && (next.attrs.level as number) <= (heading.attrs.level as number));

/** Reads a body. A section without text gets an empty paragraph: the place to type it. */
export function parseBody(body: string): PMNode {
  const blocks = parseBlocks(body);
  const read = blocks.map(nodesOf);
  read.forEach((nodes, i) => {
    const text = blocks[i]!.text;
    const next = read[i + 1]?.[0] ?? null;
    origins.set(nodes[0]!, { text, nodes, gap: next ? body.slice(blocks[i]!.end, blocks[i + 1]!.start) : "", next });
  });
  const all = read.flat();
  const children = all.flatMap((node, i) => (node.type === n.heading && opensEmpty(node, all[i + 1]) ? [node, n.paragraph.create()] : [node]));
  if (!children.length) children.push(n.paragraph.create());
  const last = blocks[blocks.length - 1];
  return n.doc.create({ lead: blocks.length ? body.slice(0, blocks[0]!.start) : "", trail: last ? body.slice(last.end) : body || "\n" }, children);
}

/** Markdown the assistant wrote, as blocks to put into a document. */
export function parseBlocksOf(markdown: string): PMNode[] {
  return parseBlocks(markdown).flatMap(nodesOf);
}

/* ═══════════════ Writing ═══════════════ */

export interface WriteOptions {
  /** The document's word that opens a table's caption line ("Bảng"). */
  tableWord: string;
}

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const isWord = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char);

/** Text with the characters that would read as Markdown escaped; `all` escapes every one of them, needed or not. */
function escapeText(text: string, all: boolean, before: string, after: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    const prev = text[i - 1] ?? before;
    const next = text[i + 1] ?? after;
    const needed =
      char === "\\"
        ? !next || PUNCTUATION.test(next)
        : char === "`"
          ? true
          : char === "*"
            ? !(prev === " " && next === " ")
            : char === "_"
              ? !(isWord(prev) && isWord(next))
              : char === "@" || char === "#"
                ? // `[@` opens a citation even after a backslash: the backslash goes between the two.
                  prev === "["
                : char === "~"
                  ? next === "~" || prev === "~"
                  : char === "<"
                    ? /[A-Za-z/!?]/.test(next ?? "")
                    : char === "&"
                      ? /^&(#\d+|#x[\da-f]+|\w+);/i.test(text.slice(i))
                      : char === "$" || char === "[" || char === "]"
                        ? all
                        : false;
    out += needed ? `\\${char}` : char;
  }
  return out;
}

/** A line that would open a block of another kind says so with a backslash. */
function escapeLine(line: string): string {
  if (/^(#{1,6})([ \t]|$)/.test(line) || /^([-+*])([ \t]|$)/.test(line) || /^>/.test(line) || /^(`{3,}|~{3,})/.test(line) || /^(=+|-+)[ \t]*$/.test(line) || line.startsWith("|")) return `\\${line}`;
  return line.replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, "$1\\$2");
}

const OPEN: Record<string, string> = { strong: "**", em: "*", strike: "~~" };
const ORDER = ["link", "strong", "em", "strike"];
const nested = (node: PMNode) => node.marks.filter((mark) => mark.type !== m.code).sort((a, b) => ORDER.indexOf(a.type.name) - ORDER.indexOf(b.type.name));

function leaf(node: PMNode, line: boolean): string {
  switch (node.type) {
    case n.cite:
      return `[@${node.attrs.key}]`;
    case n.xref:
      return `[#${node.attrs.name}]`;
    case n.gap:
    case n.source:
      return node.attrs.text as string;
    case n.math: {
      const tex = (node.attrs.tex as string).trim();
      if (!node.attrs.display) return `$${tex.replace(/\n/g, " ")}$`;
      return tex.includes("\n") && !line ? `$$\n${tex}\n$$` : `$$${tex.replace(/\n/g, " ")}$$`;
    }
    case n.hard_break:
      return line ? " " : "\\\n";
    default:
      return "";
  }
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Inline content without blanks at its ends: they are not stored, and a mark cannot close after one. */
function trimmed(content: Fragment): PMNode[] {
  const nodes: PMNode[] = [];
  content.forEach((node) => void nodes.push(node));
  const blank = (node: PMNode | undefined) => node && (node.type === n.hard_break || (node.isText && !node.text!.trim()));
  while (blank(nodes[0])) nodes.shift();
  while (blank(nodes[nodes.length - 1])) nodes.pop();
  if (nodes[0]?.isText && !nodes[0].marks.some((k) => k.type === m.code)) nodes[0] = schema.text(nodes[0].text!.trimStart(), nodes[0].marks);
  const last = nodes[nodes.length - 1];
  if (last?.isText && !last.marks.some((k) => k.type === m.code)) nodes[nodes.length - 1] = schema.text(last.text!.trimEnd(), last.marks);
  return nodes;
}

function writeInline(nodes: readonly PMNode[], line: boolean, all: boolean): string {
  let out = "";
  let open: PMMark[] = [];
  /** Blanks waiting outside the marks about to open or close. */
  const close = (to: number) => {
    let blanks = "";
    while (open.length > to) {
      const mark = open.pop()!;
      const tail = /[ \t]+$/.exec(out)?.[0] ?? "";
      out = out.slice(0, out.length - tail.length);
      blanks = tail + blanks;
      out += mark.type === m.link ? `](${linkTarget(mark)})` : OPEN[mark.type.name]!;
    }
    out += blanks;
  };
  nodes.forEach((node, i) => {
    const marks = nested(node);
    let shared = 0;
    while (shared < open.length && shared < marks.length && open[shared]!.eq(marks[shared]!)) shared++;
    close(shared);
    let text = node.isText ? node.text! : "";
    const isCode = node.marks.some((mark) => mark.type === m.code);
    if (marks.length > shared && !isCode) {
      const lead = /^[ \t]+/.exec(text)?.[0] ?? "";
      out += lead;
      text = text.slice(lead.length);
    }
    for (const mark of marks.slice(shared)) out += mark.type === m.link ? "[" : OPEN[mark.type.name]!;
    open = [...open, ...marks.slice(shared)];
    if (!node.isText) out += leaf(node, line);
    else if (isCode) out += codeSpan(text);
    else {
      const next = nodes[i + 1];
      out += escapeText(text, all, out.slice(-1), next?.isText ? next.text![0]! : "");
    }
  });
  close(0);
  return out;
}

function linkTarget(mark: PMMark): string {
  const href = (mark.attrs.href as string).replace(/[\s()<>]/g, (c) => encodeURIComponent(c).replace("(", "%28").replace(")", "%29"));
  return mark.attrs.title ? `${href} "${(mark.attrs.title as string).replace(/"/g, "\\\"")}"` : href;
}

const emphasized = (node: PMNode | undefined) => (node ? node.marks.filter((mark) => mark.type.name in OPEN) : []);
const bare = (node: PMNode) => node.marks.filter((mark) => !(mark.type.name in OPEN));

/** Blanks at the edge of an emphasis stand outside it: that is how it is stored, and nobody sees the difference. */
function settled(nodes: readonly PMNode[]): PMNode[] {
  return nodes.flatMap((node, i): PMNode[] => {
    const own = emphasized(node);
    if (!node.isText || !own.length) return [node];
    const goesOn = (other: PMNode | undefined) => own.every((mark) => emphasized(other).some((o) => o.eq(mark)));
    const text = node.text!;
    const lead = goesOn(nodes[i - 1]) ? 0 : text.length - text.trimStart().length;
    const tail = goesOn(nodes[i + 1]) ? 0 : text.slice(lead).length - text.slice(lead).trimEnd().length;
    const part = (from: number, to: number, marks: readonly PMMark[]) => (to > from ? [schema.text(text.slice(from, to), marks)] : []);
    return [...part(0, lead, bare(node)), ...part(lead, text.length - tail, node.marks), ...part(text.length - tail, text.length, bare(node))];
  });
}

/** Emphasis as Markdown can hold it: a mark cannot open or close between a letter and a sign ("**(a)**b"), so the signs at
 *  that edge step out of it. `none` takes every emphasis off. */
function loosened(nodes: readonly PMNode[], none: boolean): PMNode[] {
  return nodes.flatMap((node, i): PMNode[] => {
    if (!node.isText || !emphasized(node).length) return [none ? node.mark(bare(node)) : node];
    if (none) return [schema.text(node.text!, bare(node))];
    const text = node.text!;
    const edge = (other: PMNode | undefined, last: boolean) => (other?.isText ? isWord(last ? other.text!.slice(-1) : other.text![0]) : false);
    const lead = edge(nodes[i - 1], true) ? (/^[^\p{L}\p{N}\s]+/u.exec(text)?.[0].length ?? 0) : 0;
    const tail = lead < text.length && edge(nodes[i + 1], false) ? (/[^\p{L}\p{N}\s]+$/u.exec(text.slice(lead))?.[0].length ?? 0) : 0;
    const part = (from: number, to: number, marks: readonly PMMark[]) => (to > from ? [schema.text(text.slice(from, to), marks)] : []);
    return [...part(0, lead, bare(node)), ...part(lead, text.length - tail, node.marks), ...part(text.length - tail, text.length, bare(node))];
  });
}

/** Inline content as Markdown on one `line`, or with its line breaks. What was written is read back, and the plainest
 *  form that says the same is taken: first as it is, then with every sign escaped, then with emphasis moved off signs. */
export function inlineMarkdown(content: Fragment, line = false): string {
  const own = settled(trimmed(content));
  const nodes = line ? own.map((node) => (node.type === n.hard_break ? schema.text(" ") : node)) : own;
  if (!nodes.length) return "";
  const plain = writeInline(nodes, line, false);
  if (!/[*_~`$[\]<&\\@#]/.test(plain)) return plain;
  for (const form of [nodes, loosened(nodes, false), loosened(nodes, true)]) {
    // `fromArray` joins neighbouring texts of the same marks, as reading makes them.
    const wanted = Fragment.fromArray(form);
    for (const all of [false, true]) {
      const text = writeInline(trimmed(wanted), line, all);
      if (parseInline(text).eq(wanted)) return text;
    }
  }
  return writeInline(loosened(nodes, true), line, true);
}

const lines = (text: string) => text.split("\n").map(escapeLine).join("\n");

function listMarkdown(list: PMNode, indent: string): string[] {
  const out: string[] = [];
  let number = (list.attrs.start as number | undefined) ?? 1;
  list.forEach((item) => {
    const text = lines(inlineMarkdown(item.firstChild!.content));
    const marker = list.type === n.ordered_list ? `${number}. ` : "- ";
    const inner = indent + " ".repeat(marker.length);
    const below: string[] = [];
    item.forEach((child, _, i) => {
      if (i) below.push(...listMarkdown(child, text ? inner : indent));
    });
    // An item without text is a place to type: it is not stored.
    if (text) {
      out.push(`${indent}${marker}${text.replace(/\n/g, `\n${inner}`)}`);
      number++;
    }
    out.push(...below);
  });
  return out;
}

const cell = (node: PMNode) => inlineMarkdown(node.firstChild!.content, true).replace(/(?<!\\)\|/g, "\\|");
const withName = (caption: string, name: unknown) => `${caption}${name ? ` {#${String(name)}}` : ""}`.trim();

function tableMarkdownOf(node: PMNode, options: WriteOptions): string {
  const caption = inlineMarkdown(node.child(0).content, true);
  const rows: string[] = [];
  node.child(1).forEach((row, _, i) => {
    const cells: string[] = [];
    const rule: string[] = [];
    row.forEach((c) => {
      cells.push(cell(c));
      const align = c.attrs.align as string | null;
      rule.push(align === "center" ? ":---:" : align === "right" ? "---:" : align === "left" ? ":---" : "---");
    });
    rows.push(`| ${cells.join(" | ")} |`);
    if (!i) rows.push(`|${rule.join("|")}|`);
  });
  const head = withName(caption, node.attrs.name);
  return `${head ? `${options.tableWord}: ${head}\n\n` : ""}${rows.join("\n")}`;
}

function blockMarkdown(node: PMNode, options: WriteOptions): string {
  switch (node.type) {
    case n.paragraph:
      return lines(inlineMarkdown(node.content));
    case n.heading:
      return headingLine(node.attrs.level as number, node.textBetween(0, node.content.size, " ").replace(/\s+/g, " ").trim(), node.attrs.numbered as boolean).trimEnd();
    case n.bullet_list:
    case n.ordered_list:
      return listMarkdown(node, "").join("\n");
    case n.blockquote: {
      const parts: string[] = [];
      node.forEach((p) => {
        const text = lines(inlineMarkdown(p.content));
        if (text) parts.push(text.replace(/^/gm, "> "));
      });
      return parts.join("\n>\n");
    }
    case n.code_block: {
      const longest = Math.max(2, ...(node.textContent.match(/`+/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(longest + 1);
      return `${fence}${node.attrs.info as string}\n${node.textContent}\n${fence}`;
    }
    case n.source_block:
      return node.textContent.trim();
    case n.figure:
      return `![${withName(inlineMarkdown(node.firstChild!.content, true), node.attrs.name)}](${(node.attrs.src as string).replace(/[()\s]/g, "")})`;
    case n.table_block:
      return tableMarkdownOf(node, options);
    default:
      return node.textContent;
  }
}

/** What each changed block was written as: a key typed writes one block, not the document. */
const written = new WeakMap<PMNode, { word: string; text: string }>();

function write(node: PMNode, options: WriteOptions): string {
  const known = written.get(node);
  if (known?.word === options.tableWord) return known.text;
  const text = blockMarkdown(node, options);
  written.set(node, { word: options.tableWord, text });
  return text;
}

/** Blocks as Markdown, each untouched one as it was read. */
export function blocksMarkdown(nodes: readonly PMNode[], options: WriteOptions): string {
  let out = "";
  /** What stands before the next block written; null: nothing written yet. */
  let gap: string | null = null;
  let expected: PMNode | null = null;
  for (let i = 0; i < nodes.length; ) {
    const node = nodes[i]!;
    const origin = origins.get(node);
    const whole = origin?.nodes.every((part, k) => nodes[i + k] === part);
    const text = whole ? origin!.text : write(node, options);
    i += whole ? origin!.nodes.length : 1;
    if (!text.trim()) continue;
    if (gap !== null) out += expected === node ? gap : "\n\n";
    out += text;
    gap = whole ? origin!.gap : "\n\n";
    expected = whole ? origin!.next : null;
  }
  return out;
}

/** The body a document is stored as. */
export function bodyOf(doc: PMNode, options: WriteOptions): string {
  const nodes: PMNode[] = [];
  doc.forEach((node) => void nodes.push(node));
  const text = blocksMarkdown(nodes, options);
  return text ? `${doc.attrs.lead as string}${text}${(doc.attrs.trail as string) || "\n"}` : "\n";
}

/**
 * After a body from elsewhere (the server, a panel) was put into the document: its blocks equal the ones just read, some
 * of them older nodes. They take over what the new reading knows, so they too come back as they are now stored.
 */
export function adoptOrigins(doc: PMNode, read: PMNode): void {
  // The live document may hold one more line at its end: the place to go on typing.
  const twin = new Map<PMNode, PMNode>();
  read.forEach((node, _, i) => void (i < doc.childCount && doc.child(i).eq(node) && twin.set(node, doc.child(i))));
  read.forEach((node, _, i) => {
    const origin = origins.get(node);
    if (origin && twin.has(node)) origins.set(doc.child(i), { ...origin, nodes: origin.nodes.map((part) => twin.get(part) ?? part), next: origin.next && (twin.get(origin.next) ?? origin.next) });
  });
}

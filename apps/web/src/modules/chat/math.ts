/**
 * Formulas: LaTeX between `$…$`, typeset with KaTeX. One cache and one set of delimiter rules for every place that shows
 * them — an answer's Markdown (`markdown-blocks.ts`), a quiz's questions (`work/components/MathText.tsx`) and a piece
 * of work's Markdown (`WorkMarkdown.tsx`). Pure: no React, so it runs under `node --test`.
 */

import { fromHtmlIsomorphic } from "hast-util-from-html-isomorphic";
import katex from "katex";

export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** Rendered formulas by `(display, TeX)`, oldest first: a formula re-parsed in the piece being written, or the same
 *  formula in another answer or question, is copied instead of typeset again. Bounded so a long session never grows it. */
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
export function typeset(tex: string, displayMode: boolean): HastNode[] {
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
export function rehypeKatexCached() {
  return (tree: HastNode) => typesetMath(tree);
}

/* ═══════════════ Plain text with formulas ═══════════════ */

/** A run of plain text (`text` is the source slice: an escaped `\$` is still escaped) or one formula (`text` is its TeX;
 *  `display` when it was written between `$$`). */
export interface MathSegment {
  math: boolean;
  text: string;
  display?: true;
}

const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

/**
 * Where a formula opened at `open` closes, or −1. The rules are pandoc's, so money stays money: the opening `$` is
 * followed by a character that is not a space, the closing `$` follows one and is not followed by a digit, and a
 * formula stays on its line. `width` 2 reads `$$…$$`.
 */
function closingAt(text: string, open: number, width: 1 | 2): number {
  const start = open + width;
  if (isSpace(text[start]) || text[start] === "$") return -1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") return -1;
    if (c === "\\") {
      i++;
      continue;
    }
    if (c !== "$") continue;
    if (width === 2) {
      if (text[i + 1] === "$" && !isSpace(text[i - 1])) return i;
      continue;
    }
    if (!isSpace(text[i - 1]) && !/\d/.test(text[i + 1] ?? "")) return i;
    // A `$` that cannot close this formula ends the search: the opening one was a plain dollar sign.
    return -1;
  }
  return -1;
}

/**
 * Splits text into plain runs and `$…$` (or `$$…$$`) formulas. Text without a formula comes back as one plain run,
 * unchanged; a dollar sign that opens nothing ("5$", "$5 and $10", `\$`) stays in its plain run.
 */
export function mathSegments(text: string): MathSegment[] {
  const out: MathSegment[] = [];
  let from = 0;
  const plain = (to: number) => {
    if (to > from) out.push({ math: false, text: text.slice(from, to) });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c !== "$") continue;
    const width = text[i + 1] === "$" ? 2 : 1;
    const close = closingAt(text, i, width);
    if (close < 0) {
      i += width - 1;
      continue;
    }
    plain(i);
    out.push(width === 2 ? { math: true, text: text.slice(i + width, close), display: true } : { math: true, text: text.slice(i + width, close) });
    from = close + width;
    i = from - 1;
  }
  plain(text.length);
  return out;
}

/** A plain run as it is shown: `\$` is a dollar sign. */
export const plainOf = (segment: MathSegment) => segment.text.replace(/\\\$/g, "$");

/**
 * Text with its formulas as their plain source: the dollar signs that mark a formula go, the LaTeX stays. For places
 * that cannot typeset (a browser tab's title). A dollar sign that opens no formula stays, as in the text shown.
 */
export function withoutMathMarks(text: string): string {
  if (!text.includes("$")) return text;
  return mathSegments(text)
    .map((segment) => (segment.math ? segment.text.trim() : plainOf(segment)))
    .join("");
}

const FENCE = /^\s{0,3}(```+|~~~+)/;
const CODE_SPAN = /(`+)[^`]*?\1/g;

/** One line of Markdown outside code: its formulas kept, every other dollar sign escaped. */
function escapeLine(line: string): string {
  const escape = (run: string) =>
    mathSegments(run)
      .map((s) => (s.math ? (s.display ? `$$${s.text}$$` : `$${s.text}$`) : s.text.replace(/(?<!\\)\$/g, "\\$")))
      .join("");
  let out = "";
  let from = 0;
  for (const code of line.matchAll(CODE_SPAN)) {
    out += escape(line.slice(from, code.index)) + code[0];
    from = code.index + code[0].length;
  }
  return out + escape(line.slice(from));
}

/**
 * Markdown ready for remark-math: a dollar sign that opens no formula by the rules of `mathSegments` is escaped, so
 * "$5 and $10" stays text instead of swallowing what lies between. Code (fences, spans) and display blocks opened by a
 * line holding only `$$` are left as written. Text without `$` comes back as it is.
 */
export function escapeLoneDollars(markdown: string): string {
  if (!markdown.includes("$")) return markdown;
  let fence: string | null = null;
  let display = false;
  return markdown
    .split("\n")
    .map((line) => {
      const mark = FENCE.exec(line)?.[1];
      if (fence) {
        if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
        return line;
      }
      if (mark) {
        fence = mark;
        return line;
      }
      if (line.trim() === "$$") {
        display = !display;
        return line;
      }
      return display ? line : escapeLine(line);
    })
    .join("\n");
}

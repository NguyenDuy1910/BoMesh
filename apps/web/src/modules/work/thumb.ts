import { parseQuiz } from "./quiz";

/**
 * What a work card's thumbnail says of the document (contract §G), read from its Markdown: under the title and date,
 * a draft shows its first heading and the first two lines under it; a quiz its first question. Pure text rules — the
 * card reads the text lazily (`useArtifactPreview`) and hands it here.
 */
export interface ThumbText {
  /** The first heading that has text under it (`{-}` and closing hashes dropped); null when the text starts without one. */
  heading: string | null;
  /** Up to two lines of body text, Markdown marks dropped. */
  lines: string[];
}

export const EMPTY_THUMB: ThumbText = { heading: null, lines: [] };

/** How many lines of body text the sheet shows. */
const LINES = 2;
/** A line is cut here: the sheet clamps to two visual lines anyway, and a 3 000-character paragraph has no place in a card. */
const LINE_MAX = 200;

const FENCE_LINE = /^---[ \t]*$/;
const CODE_FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
const HEADING = /^#{1,6}[ \t]+(.*?)[ \t]*(?:\{-\})?[ \t]*#*[ \t]*$/;
const IMAGE = /^!\[[^\]]*\]\([^)]*\)[ \t]*$/;
const TABLE_RULE = /^\|?[ \t:-]+\|[ \t|:-]*$/;
/** A whole line in brackets: an editorial placeholder ("[TO ADD: …]"), not the document's text. */
const PLACEHOLDER = /^\[[^\]]*\][ \t]*$/;

/** The text after a YAML header (`---` … `---`) when it opens with one; the text as it is otherwise. */
export function skipHeader(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (!FENCE_LINE.test(lines[0] ?? "")) return lines.join("\n");
  const close = lines.findIndex((l, i) => i > 0 && FENCE_LINE.test(l));
  return close < 0 ? lines.join("\n") : lines.slice(close + 1).join("\n");
}

/** One line as plain text: emphasis, code, links and list marks dropped; images and HTML tags removed. */
export function plainLine(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+/, "")
    .replace(/^[ \t]*>+[ \t]*/, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*\\])[*_]([^*_\n\\](?:[^*_\n]*[^*_\n\\])?)[*_]/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, LINE_MAX);
}

/**
 * A draft's (or study guide's) first heading with text under it, and up to two lines of that text. The YAML header
 * is skipped, so is a title line (an `#` heading at the top that says the work's `title`); code, images, table rules
 * and bracketed placeholders are not text. A heading with nothing under it before the next gives way to that one.
 */
export function draftThumb(text: string, title = ""): ThumbText {
  const lines = skipHeader(text).split("\n");
  let heading: string | null = null;
  const out: string[] = [];
  let inCode = false;
  let first = true;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (CODE_FENCE.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const h = HEADING.exec(line);
    if (h) {
      const head = plainLine(h[1]);
      const titleLine = first && line.startsWith("# ") && title && head.toLocaleLowerCase() === title.trim().toLocaleLowerCase();
      first = false;
      if (titleLine) continue;
      if (out.length) break;
      heading = head || heading;
      continue;
    }
    first = false;
    if (IMAGE.test(line) || TABLE_RULE.test(line) || PLACEHOLDER.test(line.trim())) continue;
    const plain = plainLine(line);
    if (!plain) continue;
    out.push(plain);
    if (out.length >= LINES) break;
  }
  return { heading, lines: out };
}

/** A quiz's first question, numbered; text that doesn't read as a quiz is shown as a draft. */
export function quizThumb(text: string): ThumbText {
  const qs = parseQuiz(text);
  const first = qs?.[0];
  return first ? { heading: null, lines: [`1. ${first.q}`.slice(0, LINE_MAX)] } : draftThumb(text);
}

/** The thumbnail text for a kind. An evidence review has no Markdown: the sheet shows title and date only. */
export function thumbOf(kind: string | undefined, text: string, title = ""): ThumbText {
  if (!text.trim()) return EMPTY_THUMB;
  return kind === "QUIZ" ? quizThumb(text) : draftThumb(text, title);
}

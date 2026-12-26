/**
 * The restricted YAML a report's header is written in (authoring contract §3): block maps and lists, one-line flow
 * maps and lists, plain and quoted one-line scalars, literal and folded block scalars. The web has no YAML dependency,
 * so this reads exactly what the server's `serialize` writes and what the shared fixtures hold; anything else
 * (anchors, tags, multi-line flow or quoted values, plain values YAML would read as a date or a base-60 number) is
 * refused with a message naming the line, never guessed. Pure: no React, no I/O.
 */

export type YamlValue = string | number | boolean | null | YamlValue[] | YamlMap;
/** A map keeps the order written (a plain object would move integer-like keys to the front). */
export type YamlMap = Map<string, YamlValue>;

/**
 * Why the reader stops, by code, in English (the error's message). `detail` is the piece of the header the reason
 * names. The page says the same in the reader's language from the code (`reportText.raw.reasons`).
 */
export const YAML_REASONS = {
  quoteAmbiguous: (detail: string) => `"${detail}" must be quoted.`,
  unexpectedText: (detail: string) => `Unexpected text "${detail}".`,
  quoteColon: () => 'A value holding ": " must be quoted.',
  anchors: () => "Anchors and aliases are not read.",
  tags: () => "Tags are not read.",
  blockScalarHere: () => "A block scalar is not allowed here.",
  badStart: (detail: string) => `A value cannot start with "${detail}".`,
  quoteOpen: () => "A quoted value must end on its line.",
  badEscape: (detail: string) => `Bad escape "\\${detail}".`,
  unknownEscape: (detail: string) => `Unknown escape "\\${detail}".`,
  quoteBracket: (detail: string) => `"${detail}" inside a plain value must be quoted.`,
  flowComment: () => "A comment inside a flow value is not read.",
  flowMapOpen: () => "A flow map must end on its line.",
  keyNotText: () => "A key must be text.",
  expectedColon: (detail: string) => `Expected ":" after "${detail}".`,
  twice: (detail: string) => `"${detail}" is written twice.`,
  expectedMapEnd: () => 'Expected "," or "}".',
  flowListOpen: () => "A flow list must end on its line.",
  expectedListEnd: () => 'Expected "," or "]".',
  tabs: () => "Indent with spaces, not tabs.",
  onePlainDocument: () => "Only one plain document is read.",
  oneDocument: () => "Only one document is read.",
  indentation: () => "Unexpected indentation.",
  complexKeys: () => "Complex keys are not read.",
  expectedEntry: (detail: string) => `Expected "key: value", found "${detail}".`,
  oneLineValue: () => "A value must fit on one line (quote it, or use a block scalar).",
  badBlockScalar: (detail: string) => `Bad block scalar "${detail}".`,
} as const satisfies Record<string, (detail: string) => string>;
export type YamlReason = keyof typeof YAML_REASONS;

export class YamlError extends Error {
  /** 1-based line of the header the reader stopped at. */
  readonly line: number;
  readonly code: YamlReason;
  /** The piece of the header the reason names (a key, a value); empty when it names none. */
  readonly detail: string;
  /** What is wrong, in English, without the line. */
  readonly reason: string;
  constructor(code: YamlReason, line: number, detail = "") {
    const reason = YAML_REASONS[code](detail);
    super(`line ${line}: ${reason}`);
    this.name = "YamlError";
    this.line = line;
    this.code = code;
    this.detail = detail;
    this.reason = reason;
  }
}

interface Line {
  /** 1-based. */
  n: number;
  indent: number;
  /** Without its indentation; a comment-only or blank line is "". */
  text: string;
  raw: string;
}

const NULLS = new Set(["", "~", "null", "Null", "NULL"]);
const TRUES = new Set(["true", "True", "TRUE", "yes", "Yes", "YES", "on", "On", "ON"]);
const FALSES = new Set(["false", "False", "FALSE", "no", "No", "NO", "off", "Off", "OFF"]);
const INT = /^[-+]?(?:0|[1-9][0-9]*)$/;
const FLOAT = /^[-+]?(?:[0-9]+\.[0-9]*|\.[0-9]+)(?:[eE][-+][0-9]+)?$/;
/** Plain values YAML 1.1 reads as something other than text or a decimal number: refused rather than read differently from the server. */
const AMBIGUOUS = /^(?:[-+]?0[0-9_]+|[-+]?0[box][0-9a-fA-F_]+|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?|[-+]?[0-9][0-9_,]*_[0-9_]*(?:\.[0-9_]*)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt ].*)?|=|<<|[-+]?[0-9]+(?:\.[0-9]*)?[eE][0-9]+)$/;

const DOUBLE_ESCAPES: Readonly<Record<string, string>> = {
  "0": "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\u0085",
  _: "\u00a0",
  L: "\u2028",
  P: "\u2029",
};

/** A plain scalar as YAML types it. */
function plain(text: string, line: number): YamlValue {
  if (NULLS.has(text)) return null;
  if (TRUES.has(text)) return true;
  if (FALSES.has(text)) return false;
  if (INT.test(text)) return Number(text);
  if (FLOAT.test(text)) return Number(text);
  if (AMBIGUOUS.test(text)) throw new YamlError("quoteAmbiguous", line, text);
  return text;
}

/** Reads one line's worth of values: scalars and flow collections. */
class Inline {
  private readonly s: string;
  private readonly line: number;
  private i = 0;

  /** Where the reader stands in its text. */
  get position(): number {
    return this.i;
  }

  constructor(source: string, line: number) {
    this.s = source;
    this.line = line;
  }

  private fail(code: YamlReason, detail = ""): never {
    throw new YamlError(code, this.line, detail);
  }

  private space() {
    while (this.s[this.i] === " " || this.s[this.i] === "\t") this.i++;
  }

  /** Nothing but an optional comment may follow. */
  private end() {
    this.space();
    if (this.i < this.s.length && this.s[this.i] !== "#") this.fail("unexpectedText", this.s.slice(this.i));
  }

  /** The whole text as one value (a block-context value). */
  value(): YamlValue {
    this.space();
    const c = this.s[this.i];
    if (c === "{" || c === "[" || c === '"' || c === "'") {
      const v = c === "{" ? this.map() : c === "[" ? this.list() : this.quoted();
      this.end();
      return v;
    }
    this.refuseIndicator(c);
    // Block context: a plain scalar runs to the end of the line or a comment.
    const rest = this.s.slice(this.i);
    const comment = /(?:^|[ \t])#/.exec(rest);
    const text = (comment ? rest.slice(0, comment.index) : rest).trim();
    if (/:(?:[ \t]|$)/.test(text)) this.fail("quoteColon");
    return plain(text, this.line);
  }

  private refuseIndicator(c: string | undefined) {
    if (c === "&" || c === "*") this.fail("anchors");
    if (c === "!") this.fail("tags");
    if (c === "|" || c === ">") this.fail("blockScalarHere");
    if (c === "@" || c === "`" || c === "%") this.fail("badStart", c);
  }

  quoted(): string {
    const quote = this.s[this.i++];
    let out = "";
    for (;;) {
      if (this.i >= this.s.length) this.fail("quoteOpen");
      const c = this.s[this.i++]!;
      if (quote === "'") {
        if (c !== "'") out += c;
        else if (this.s[this.i] === "'") {
          out += "'";
          this.i++;
        } else return out;
        continue;
      }
      if (c === '"') return out;
      if (c !== "\\") {
        out += c;
        continue;
      }
      const e = this.s[this.i++];
      if (e === undefined) this.fail("quoteOpen");
      const hex = e === "x" ? 2 : e === "u" ? 4 : e === "U" ? 8 : 0;
      if (hex) {
        const digits = this.s.slice(this.i, this.i + hex);
        if (!new RegExp(`^[0-9a-fA-F]{${hex}}$`).test(digits)) this.fail("badEscape", `${e}${digits}`);
        out += String.fromCodePoint(parseInt(digits, 16));
        this.i += hex;
      } else if (e in DOUBLE_ESCAPES) out += DOUBLE_ESCAPES[e];
      else this.fail("unknownEscape", e);
    }
  }

  /** A flow-context item: nested collection, quoted or plain (ends at `,`, a closer, or `: ` for a key). */
  private item(key: boolean): YamlValue {
    this.space();
    const c = this.s[this.i];
    if (c === "{") return this.map();
    if (c === "[") return this.list();
    if (c === '"' || c === "'") return this.quoted();
    this.refuseIndicator(c);
    const start = this.i;
    while (this.i < this.s.length) {
      const d = this.s[this.i]!;
      if (d === "," || d === "}" || d === "]") break;
      if (d === "{" || d === "[") this.fail("quoteBracket", d);
      if (d === ":" && /^[ \t,}\]]?$/.test(this.s[this.i + 1] ?? "")) {
        if (key) break;
        this.fail("quoteColon");
      }
      if (d === "#" && /[ \t]/.test(this.s[this.i - 1] ?? "")) this.fail("flowComment");
      this.i++;
    }
    const text = this.s.slice(start, this.i).trim();
    return key ? text : plain(text, this.line);
  }

  private map(): YamlMap {
    const out: YamlMap = new Map();
    this.i++;
    for (;;) {
      this.space();
      if (this.i >= this.s.length) this.fail("flowMapOpen");
      if (this.s[this.i] === "}") {
        this.i++;
        return out;
      }
      const k = this.item(true);
      if (typeof k !== "string" || !k) this.fail("keyNotText");
      this.space();
      if (this.s[this.i] !== ":") this.fail("expectedColon", k);
      this.i++;
      if (out.has(k)) this.fail("twice", k);
      this.space();
      out.set(k, this.s[this.i] === "," || this.s[this.i] === "}" ? null : this.item(false));
      this.space();
      if (this.s[this.i] === ",") this.i++;
      else if (this.s[this.i] !== "}") this.fail(this.i >= this.s.length ? "flowMapOpen" : "expectedMapEnd");
    }
  }

  private list(): YamlValue[] {
    const out: YamlValue[] = [];
    this.i++;
    for (;;) {
      this.space();
      if (this.i >= this.s.length) this.fail("flowListOpen");
      if (this.s[this.i] === "]") {
        this.i++;
        return out;
      }
      out.push(this.item(false));
      this.space();
      if (this.s[this.i] === ",") this.i++;
      else if (this.s[this.i] !== "]") this.fail(this.i >= this.s.length ? "flowListOpen" : "expectedListEnd");
    }
  }
}

/** `key: value` of a block map line; the key plain or quoted. Null when the line is not one. */
function entry(text: string, line: number): { key: string; rest: string } | null {
  if (text[0] === '"' || text[0] === "'") {
    const reader = new Inline(text, line);
    const key = reader.quoted();
    const after = text.slice(reader.position);
    const m = /^[ \t]*:(?:[ \t]+(.*))?$/.exec(after);
    return m ? { key, rest: m[1] ?? "" } : null;
  }
  const m = /^([^\s#&*!|>'"%@`{}[\],-][^#]*?|-[^\s#][^#]*?)[ \t]*:(?:[ \t]+(.*))?$/.exec(text);
  if (!m) return null;
  // The first ": " ends the key (`a: b: c` is key `a`).
  const cut = text.search(/:(?:[ \t]|$)/);
  return { key: text.slice(0, cut).trimEnd(), rest: text.slice(cut + 1).trim() };
}

class Reader {
  private readonly lines: Line[];
  private at = 0;

  constructor(source: string) {
    this.lines = source.split("\n").map((raw, i) => {
      const body = raw.replace(/\r$/, "");
      if (/^\t/.test(body)) throw new YamlError("tabs", i + 1);
      const indent = body.length - body.trimStart().length;
      const text = body.trim();
      return { n: i + 1, indent, text: text.startsWith("#") ? "" : text, raw: body };
    });
  }

  private peek(): Line | undefined {
    while (this.at < this.lines.length && !this.lines[this.at]!.text) this.at++;
    return this.lines[this.at];
  }

  document(): YamlValue {
    const first = this.peek();
    if (!first) return null;
    if (first.text === "---" || first.text.startsWith("--- ") || first.text.startsWith("%")) throw new YamlError("onePlainDocument", first.n);
    const value = this.block(first.indent);
    const rest = this.peek();
    if (rest) throw new YamlError(rest.text === "---" || rest.text === "..." ? "oneDocument" : "indentation", rest.n);
    return value;
  }

  private block(indent: number): YamlValue {
    const line = this.peek()!;
    if (line.indent !== indent) throw new YamlError("indentation", line.n);
    if (line.text === "-" || line.text.startsWith("- ")) return this.sequence(indent);
    if (line.text.startsWith("? ") || line.text === "?") throw new YamlError("complexKeys", line.n);
    if (entry(line.text, line.n)) return this.mapping(indent);
    // A lone scalar document.
    this.at++;
    return new Inline(line.text, line.n).value();
  }

  private mapping(indent: number): YamlMap {
    const out: YamlMap = new Map();
    for (let line = this.peek(); line && line.indent === indent; line = this.peek()) {
      if (line.text === "?" || line.text.startsWith("? ")) throw new YamlError("complexKeys", line.n);
      const e = entry(line.text, line.n);
      if (!e) throw new YamlError("expectedEntry", line.n, line.text);
      if (out.has(e.key)) throw new YamlError("twice", line.n, e.key);
      this.at++;
      out.set(e.key, this.after(e.rest, indent, line.n, true));
    }
    const next = this.peek();
    if (next && next.indent > indent) throw new YamlError("indentation", next.n);
    return out;
  }

  private sequence(indent: number): YamlValue[] {
    const out: YamlValue[] = [];
    for (let line = this.peek(); line && line.indent === indent && (line.text === "-" || line.text.startsWith("- ")); line = this.peek()) {
      const rest = line.text.slice(1).trim();
      if (rest && rest[0] !== "{" && rest[0] !== "[" && rest[0] !== '"' && rest[0] !== "'" && entry(rest, line.n)) {
        // `- key: value` opens a map whose keys sit two columns in: read it as one by re-indenting this line.
        const inner = indent + (line.raw.length - line.raw.trimStart().length === indent ? line.raw.slice(indent).indexOf(rest) : 2);
        this.lines[this.at] = { ...line, indent: inner, text: rest };
        out.push(this.mapping(inner));
        continue;
      }
      this.at++;
      out.push(this.after(rest, indent, line.n, false));
    }
    const next = this.peek();
    if (next && next.indent > indent) throw new YamlError("indentation", next.n);
    return out;
  }

  /** The value after `key:` or `-`: on the line, a block scalar, or a nested block on the lines below. */
  private after(rest: string, indent: number, n: number, inMap: boolean): YamlValue {
    if (/^[|>]/.test(rest)) return this.blockScalar(rest, indent, n);
    if (rest && !rest.startsWith("#")) {
      const value = new Inline(rest, n).value();
      const next = this.peek();
      if (next && next.indent > indent) throw new YamlError("oneLineValue", next.n);
      return value;
    }
    const next = this.peek();
    if (!next) return null;
    if (next.indent > indent) return this.block(next.indent);
    // PyYAML's own style: a list under a key at the key's indentation.
    if (inMap && next.indent === indent && (next.text === "-" || next.text.startsWith("- "))) return this.sequence(indent);
    return null;
  }

  /** `|` keeps line breaks, `>` folds them; `-` strips the final break, `+` keeps every trailing one. */
  private blockScalar(header: string, indent: number, n: number): string {
    const m = /^([|>])([-+]?)([1-9]?)([-+]?)[ \t]*(?:#.*)?$/.exec(header);
    if (!m) throw new YamlError("badBlockScalar", n, header);
    const folded = m[1] === ">";
    const chomp = m[2] || m[4];
    let width = m[3] ? indent + Number(m[3]) : -1;
    const rows: string[] = [];
    for (; this.at < this.lines.length; this.at++) {
      const line = this.lines[this.at]!;
      const blank = !line.raw.trim();
      if (width < 0 && !blank) {
        if (line.indent <= indent) break;
        width = line.indent;
      }
      if (!blank && line.indent < width) break;
      rows.push(blank ? "" : line.raw.slice(width));
    }
    let trailing = 0;
    while (rows.length && rows[rows.length - 1] === "") {
      rows.pop();
      trailing++;
    }
    let text = "";
    if (folded) {
      // One break between two unindented lines is a space; each blank line is one break; indented lines keep theirs.
      const indented = (row: string) => /^[ \t]/.test(row);
      rows.forEach((row, i) => {
        const prev = rows[i - 1];
        if (prev === undefined) text = row;
        else if (row === "") text += "\n";
        else if (prev === "") text += (indented(row) ? "\n" : "") + row;
        else text += (indented(row) || indented(prev) ? "\n" : " ") + row;
      });
    } else text = rows.join("\n");
    if (!rows.length) return chomp === "+" ? "\n".repeat(trailing) : "";
    if (chomp === "-") return text;
    return text + (chomp === "+" ? "\n".repeat(trailing + 1) : "\n");
  }
}

/** Reads a header. Throws `YamlError` for anything outside the subset. */
export function readYaml(source: string): YamlValue {
  return new Reader(source).document();
}

/* ═══════════════ Writing (the server's `dump_header` rules) ═══════════════ */

/** `?` too: PyYAML ends a plain scalar at it inside `{…}`, so `/doc/x?rev=3` must be quoted to load on the server. */
const PLAIN_BREAKERS = /[:#,?[\]{}\t\n]/;
/** Words YAML reads as a boolean or null, any case. */
const RESERVED_WORDS: readonly string[] = ["y", "n", "yes", "no", "on", "off", "true", "false", "null"];

/** Text in double quotes, with the escapes `\\`, `\"`, `\n` and `\t` only. */
export function quoted(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t")}"`;
}

/**
 * A text on one line: plain only when it starts with a letter or `/`, has no blank at either end, none of
 * `: # , ? [ ] { }`, no tab or line break, and is not a word YAML reads as a boolean or null; double-quoted otherwise.
 */
export function scalar(text: string): string {
  const plainText = /^[\p{L}/]/u.test(text) && text === text.trim() && !PLAIN_BREAKERS.test(text) && !RESERVED_WORDS.includes(text.toLowerCase());
  return plainText ? text : quoted(text);
}

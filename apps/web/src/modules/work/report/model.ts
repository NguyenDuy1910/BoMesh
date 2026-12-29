import type { PageNumber, ReportFont, ReportHeader, ReportLayout } from "../docx-layout.ts";
import { YamlError, readYaml, scalar, type YamlMap, type YamlReason, type YamlValue } from "./yaml.ts";

/**
 * A report's text (authoring contract §3): the TypeScript mirror of the server's
 * `bomesh.services.artifacts.report`, checked against the same fixtures (`tests/fixtures/report`). A report is a
 * `DRAFT` whose Markdown opens with a YAML header holding `report: 1`; everything a person sees — numbers, labels,
 * checks — is computed from that text and never stored. Every edit here changes only the bytes it names, so a
 * citation, a caption name or a paragraph the person did not touch survives any number of edits. Pure: no React, no
 * I/O.
 *
 * The grammar is the server's, rule for rule (its modules are named beside each part). Whitespace is the space, the
 * tab and the carriage return only; lines end at a line feed. Offsets (`Block.start`/`end`) index the body as a
 * JavaScript string (UTF-16 code units; the server counts code points).
 *
 * i18n-exempt-file: the Vietnamese here is the report's own text — the words its grammar reads (the gap marker, the
 * caption and appendix words) and the fixed words a report prints in its own language — never interface text.
 */

/* ═══════════════ Types (header.py) ═══════════════ */

export const FRONT_PARTS = ["declaration", "acknowledgements", "summary", "contents", "figures", "tables", "abbreviations", "assignments", "supervisor_comments"] as const;
export type FrontPart = (typeof FRONT_PARTS)[number];
/** Front parts whose text the author writes in the header (the others are built from the report). */
export const FRONT_TEXTS = ["declaration", "acknowledgements", "summary"] as const;
export type FrontText = (typeof FRONT_TEXTS)[number];

/** Header keys printed on the cover, in cover order; an absent one is not on the cover, a present empty one is a gap. */
export const COVER_KEYS = ["school", "faculty", "kind_label", "course", "title", "supervisor", "class_code", "students", "place_date", "logo"] as const;
export type CoverKey = (typeof COVER_KEYS)[number];
/** The cover's one-line texts (every cover key but the students and the logo, which is a picture's address). */
export const COVER_TEXTS = ["school", "faculty", "kind_label", "course", "title", "supervisor", "class_code", "place_date"] as const;
export type CoverText = (typeof COVER_TEXTS)[number];

export type Layout = ReportLayout;
export const STANDARD: Readonly<Layout> = { font: "Times New Roman", size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3, right: 2, page_number: "bottom-center", header: "chapter" };
const FONTS: readonly ReportFont[] = ["Times New Roman", "Arial"];
const PAGE_NUMBERS: readonly PageNumber[] = ["bottom-center", "bottom-right", "top-center", "top-right"];
const HEADERS: readonly ReportHeader[] = ["chapter", "title", "none"];

export interface Student {
  name: string;
  student_id: string;
  work: string;
  share: string;
}

export interface Reference {
  key: string;
  text: string;
  /** A `/doc/…` address: the cited document in the reader. */
  source?: string;
}

export interface Abbreviation {
  short: string;
  meaning: string;
}

export type Language = "vi" | "en";

/** The header's keys in the order they are written. An absent optional key is `undefined`. */
export interface Header {
  report: 1;
  type: string;
  language: Language;
  school?: string;
  faculty?: string;
  kind_label?: string;
  course?: string;
  title?: string;
  supervisor?: string;
  class_code?: string;
  students: readonly Student[];
  place_date?: string;
  /** A picture's `/doc/…` address; present and empty is a logo still to add. */
  logo?: string;
  /** The author's own unfinished file the report was continued from (written by the server; never on the cover). */
  draft?: string;
  layout: Layout;
  front: readonly FrontPart[];
  declaration?: string;
  acknowledgements?: string;
  summary?: string;
  /** In the order written (a plain object would move number-like keys first). */
  abbreviations: readonly Abbreviation[];
  references: readonly Reference[];
  ai_statement?: string;
}

/** A report read from its text: `headerSource` is the header exactly as written, its two `---` lines included; `body` everything after. */
export interface ReportText {
  header: Header;
  headerSource: string;
  body: string;
}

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

export interface Numbering {
  /** Label of every named figure and table ("Hình 2.1"); the first holder of a name keeps it. */
  captions: ReadonlyMap<string, string>;
  /** Keys of `references` in the order they are first cited: the n-th prints as `[n]`. */
  citations: readonly string[];
  /** (block start, label) of every figure and every captioned table, named or not. */
  captionLabels: readonly (readonly [number, string])[];
}

export type CheckCode =
  | "cover_gap"
  | "front_gap"
  | "section_empty"
  | "section_gap"
  | "reference_incomplete"
  | "citation_unknown"
  | "crossref_unknown"
  | "caption_unmentioned"
  | "figure_missing_file"
  | "name_duplicate";

export interface Check {
  code: CheckCode;
  /** 1-based section; null for the header and for text before the first heading. */
  section: number | null;
  /** 1-based own block of that section; null for the heading itself. */
  block: number | null;
  /** The header key, the reference key, the cited key or the figure's or table's name the check is about. */
  key: string | null;
  /** The gap marker, or the caption's label ("Hình 2.1"); empty otherwise. */
  detail: string;
}

/**
 * Why a header value is refused, by code, in English (what follows the key in the error's message, as the server
 * words it). `detail` is the value, the limit or the choices the reason names. The page says the same in the reader's
 * language from the code (`reportText.raw.reasons`).
 */
export const HEADER_RULES = {
  text: () => "must be text (put the value in quotes)",
  tooLong: (detail: string) => `must have at most ${detail} characters`,
  oneLine: () => "must be one line",
  controlCharacter: () => "holds a control character",
  number: () => "must be a number",
  atLeast: (detail: string) => `must be greater than or equal to ${detail}`,
  atMost: (detail: string) => `must be less than or equal to ${detail}`,
  oneOf: (detail: string) => `must be ${detail}`,
  unknownKey: () => "unknown key",
  map: () => "must be a map of keys",
  list: () => "must be a list",
  tooMany: (detail: string) => `must have at most ${detail} items`,
  referenceKey: (detail: string) => `the key "${detail}" must be 1 to 40 letters, digits, - or _`,
  docAddress: () => "must be a /doc/… address",
  emptyKey: () => 'the key "" must have at least 1 character',
  listedTwice: (detail: string) => `lists ${detail} twice`,
  reportOne: () => "must be 1",
  required: () => "is required",
  typeKey: () => "must be a lowercase key such as course or thesis",
  tooLarge: (detail: string) => `is larger than ${detail} KiB`,
  notReport: () => "the text does not open with a header holding report: 1",
} as const satisfies Record<string, (detail: string) => string>;
export type HeaderRule = keyof typeof HEADER_RULES;

/** Why a report's text is refused, in parts: the page words it in the reader's language. */
export interface Refusal {
  code: HeaderRule | YamlReason;
  /** The header key the reason is about ("layout.size"); "header" for the header as a whole. */
  path: string;
  /** The line of the text the reader stopped at; null when the reason is about a value, not how it is written. */
  line: number | null;
  detail: string;
}

/** A report text or header that cannot be read; the message is English and names the key. */
export class ReportError extends Error {
  /** The same reason in parts; null for an error that is not about reading a report's text (an edit that no longer applies). */
  readonly refusal: Refusal | null;
  constructor(message: string, refusal: Refusal | null = null) {
    super(message);
    this.name = "ReportError";
    this.refusal = refusal;
  }
}

function refuse(path: string, code: HeaderRule, detail: string | number = ""): never {
  throw new ReportError(`${path}: ${HEADER_RULES[code](String(detail))}`, { code, path, line: null, detail: String(detail) });
}

/** The words a refusal is said with, in the reader's language (the interface's catalog). */
export interface RefusalWords {
  /** The header as a whole ("The header"). */
  header: string;
  line: (n: number) => string;
  reasons: Readonly<Record<Refusal["code"], (detail: string) => string>>;
}

/**
 * A refusal in words: where it is — the line of the text the reader stopped at, else the key, else the header as a
 * whole — then why. A text that is no report at all is the reason alone.
 */
export function refusalWords(refusal: Refusal, words: RefusalWords): string {
  const where = refusal.code === "notReport" ? "" : refusal.line !== null ? words.line(refusal.line) : refusal.path === "header" ? words.header : refusal.path;
  const why = words.reasons[refusal.code](refusal.detail);
  return where ? `${where}: ${why}` : why;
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

/** The first gap marker of a header text (plain text: nothing is blanked). */
const firstGap = (text: string) => GAP.exec(text)?.[0] ?? null;
const incomplete = (text: string) => !text.trim() || firstGap(text) !== null;

/** How many gap markers a text holds. */
export function gapCount(text: string): number {
  return text.match(GAP_ALL)?.length ?? 0;
}

/* ═══════════════ Header (header.py) ═══════════════ */

const LIMITS = { headerBytes: 64 * 1024, oneLine: 500, longText: 20_000, students: 10, references: 300, abbreviations: 300 } as const;
const LAYOUT_RANGE = { size: [12, 14], line: [1, 2], margin: [1, 5] } as const;
const TYPE_KEY = /^[a-z][a-z0-9_-]{0,31}$/;
const REFERENCE_KEY = /^[A-Za-z0-9_-]{1,40}$/;
/** A reader address, as the quiz and the web write them. */
const DOC_ADDRESS = /^\/doc\/[^\s()]+$/;
/** Characters a header never stores: controls other than tab and line feed, line separators, lone surrogates, the byte-order mark. */
const UNSTORABLE = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\ud800-\udfff\ufeff\ufffe\uffff]/u;
const HEADER_KEYS = [
  "report",
  "type",
  "language",
  "school",
  "faculty",
  "kind_label",
  "course",
  "title",
  "supervisor",
  "class_code",
  "students",
  "place_date",
  "logo",
  "draft",
  "layout",
  "front",
  "declaration",
  "acknowledgements",
  "summary",
  "abbreviations",
  "references",
  "ai_statement",
] as const;
const COLLECTION_KEYS: readonly string[] = ["students", "front", "abbreviations", "references"];
const LAYOUT_KEYS = ["font", "size", "line", "top", "bottom", "left", "right", "page_number", "header"] as const;
const STUDENT_KEYS = ["name", "student_id", "work", "share"] as const;

export function isDocAddress(value: string): boolean {
  return DOC_ADDRESS.test(value);
}

function isMap(value: YamlValue | undefined): value is YamlMap {
  return value instanceof Map;
}

/** A text of at most `limit` characters without a character the header never stores; `oneLine` also refuses a line break. */
function textOf(value: YamlValue | undefined, path: string, limit: number, oneLine: boolean): string {
  if (typeof value !== "string") refuse(path, "text");
  if ([...value].length > limit) refuse(path, "tooLong", limit);
  if (oneLine && value.includes("\n")) refuse(path, "oneLine");
  if (UNSTORABLE.test(value)) refuse(path, "controlCharacter");
  return value;
}

const line = (value: YamlValue | undefined, path: string) => textOf(value, path, LIMITS.oneLine, true);

function numberIn(value: YamlValue | undefined, path: string, [min, max]: readonly [number, number]): number {
  if (typeof value !== "number" || !Number.isFinite(value)) refuse(path, "number");
  if (value < min) refuse(path, "atLeast", min);
  if (value > max) refuse(path, "atMost", max);
  return value;
}

function oneOf<T extends string>(value: YamlValue | undefined, path: string, allowed: readonly T[]): T {
  const found = allowed.find((a) => a === value);
  if (found === undefined) refuse(path, "oneOf", allowed.map((a) => `'${a}'`).join(", "));
  return found;
}

function knownKeys(map: YamlMap, path: string, allowed: readonly string[]) {
  for (const key of map.keys()) if (!allowed.includes(key)) refuse(`${path ? `${path}.` : ""}${key}`, "unknownKey");
}

/** An entry of a map whose missing or empty values read as empty text (`name:` is a present, empty name). */
const filled = (map: YamlMap, key: string): YamlValue => map.get(key) ?? "";

function layoutOf(value: YamlValue | undefined): Layout {
  if (value === undefined) return { ...STANDARD };
  if (!isMap(value)) refuse("layout", "map");
  knownKeys(value, "layout", LAYOUT_KEYS);
  const number = (key: "size" | "line" | "top" | "bottom" | "left" | "right", range: readonly [number, number]) =>
    value.has(key) ? numberIn(value.get(key), `layout.${key}`, range) : STANDARD[key];
  return {
    font: value.has("font") ? oneOf(value.get("font"), "layout.font", FONTS) : STANDARD.font,
    size: number("size", LAYOUT_RANGE.size),
    line: number("line", LAYOUT_RANGE.line),
    top: number("top", LAYOUT_RANGE.margin),
    bottom: number("bottom", LAYOUT_RANGE.margin),
    left: number("left", LAYOUT_RANGE.margin),
    right: number("right", LAYOUT_RANGE.margin),
    page_number: value.has("page_number") ? oneOf(value.get("page_number"), "layout.page_number", PAGE_NUMBERS) : STANDARD.page_number,
    header: value.has("header") ? oneOf(value.get("header"), "layout.header", HEADERS) : STANDARD.header,
  };
}

function studentsOf(value: YamlValue | undefined): Student[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) refuse("students", "list");
  if (value.length > LIMITS.students) refuse("students", "tooMany", LIMITS.students);
  return value.map((entry, i) => {
    if (!isMap(entry)) refuse(`students[${i}]`, "map");
    knownKeys(entry, `students[${i}]`, STUDENT_KEYS);
    const field = (key: (typeof STUDENT_KEYS)[number]) => line(filled(entry, key), `students[${i}].${key}`);
    return { name: field("name"), student_id: field("student_id"), work: field("work"), share: field("share") };
  });
}

function referencesOf(value: YamlValue | undefined): Reference[] {
  if (value === undefined) return [];
  if (!isMap(value)) refuse("references", "map");
  if (value.size > LIMITS.references) refuse("references", "tooMany", LIMITS.references);
  return [...value].map(([key, entry]) => {
    if (!REFERENCE_KEY.test(key)) refuse("references", "referenceKey", key);
    if (!isMap(entry)) refuse(`references.${key}`, "map");
    knownKeys(entry, `references.${key}`, ["text", "source"]);
    const text = line(filled(entry, "text"), `references.${key}.text`);
    const source = filled(entry, "source");
    if (source === "") return { key, text };
    if (!DOC_ADDRESS.test(line(source, `references.${key}.source`))) refuse(`references.${key}.source`, "docAddress");
    return { key, text, source: String(source) };
  });
}

function abbreviationsOf(value: YamlValue | undefined): Abbreviation[] {
  if (value === undefined) return [];
  if (!isMap(value)) refuse("abbreviations", "map");
  if (value.size > LIMITS.abbreviations) refuse("abbreviations", "tooMany", LIMITS.abbreviations);
  return [...value].map(([short, meaning]) => {
    if (!short) refuse("abbreviations", "emptyKey");
    return { short: line(short, "abbreviations"), meaning: line(meaning ?? "", `abbreviations.${short}`) };
  });
}

function frontOf(value: YamlValue | undefined): FrontPart[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) refuse("front", "list");
  const out: FrontPart[] = [];
  value.forEach((part, i) => {
    const known = oneOf(part, `front[${i}]`, FRONT_PARTS);
    if (out.includes(known)) refuse("front", "listedTwice", known);
    out.push(known);
  });
  return out;
}

/** The typed header of what the YAML reader returned: unknown keys, values out of range and texts too long are refused. */
function headerOf(raw: YamlValue): Header {
  if (!isMap(raw)) refuse("header", "map");
  knownKeys(raw, "", HEADER_KEYS);
  // A key written without a value (`course:`) is present and empty; an empty collection is simply not there.
  const data: YamlMap = new Map();
  for (const [key, value] of raw) {
    if (value === null && COLLECTION_KEYS.includes(key)) continue;
    data.set(key, value === null ? "" : value);
  }
  if (data.get("report") !== 1) refuse("report", "reportOne");
  if (!data.has("type")) refuse("type", "required");
  const type = data.get("type");
  if (typeof type !== "string") refuse("type", "text");
  if (!TYPE_KEY.test(type)) refuse("type", "typeKey");
  const header: Header = {
    report: 1,
    type,
    language: data.has("language") ? oneOf(data.get("language"), "language", ["vi", "en"] as const) : "vi",
    students: studentsOf(data.get("students")),
    layout: layoutOf(data.get("layout")),
    front: frontOf(data.get("front")),
    abbreviations: abbreviationsOf(data.get("abbreviations")),
    references: referencesOf(data.get("references")),
  };
  for (const key of COVER_TEXTS) if (data.has(key)) header[key] = line(data.get(key), key);
  if (data.has("logo")) {
    const logo = line(data.get("logo"), "logo");
    if (logo && !DOC_ADDRESS.test(logo)) refuse("logo", "docAddress");
    header.logo = logo;
  }
  // Written empty, the draft's address is absent.
  if (data.has("draft") && data.get("draft") !== "") {
    const draft = line(data.get("draft"), "draft");
    if (!DOC_ADDRESS.test(draft)) refuse("draft", "docAddress");
    header.draft = draft;
  }
  for (const key of [...FRONT_TEXTS, "ai_statement"] as const) if (data.has(key)) header[key] = textOf(data.get(key), key, LIMITS.longText, false);
  return header;
}

/* ═══════════════ Text (text.py) ═══════════════ */

const FENCE_LINE = /^---[ \t\r]*$/;
/** The line that makes a draft a report. */
const REPORT_LINE = /^report:[ \t]+1[ \t\r]*(?:#[^\n]*)?$/;

/** Where the header's YAML starts and ends and where the body starts; null when the text is not a report. */
function headerSpan(text: string): { yamlStart: number; yamlEnd: number; end: number } | null {
  const first = text.indexOf("\n");
  if (first < 0 || !FENCE_LINE.test(text.slice(0, first))) return null;
  let reportLine = false;
  for (let start = first + 1; start <= text.length; ) {
    let end = text.indexOf("\n", start);
    const last = end < 0;
    if (last) end = text.length;
    const row = text.slice(start, end);
    if (FENCE_LINE.test(row)) return reportLine ? { yamlStart: first + 1, yamlEnd: start, end: last ? end : end + 1 } : null;
    if (REPORT_LINE.test(row)) reportLine = true;
    start = end + 1;
  }
  return null;
}

/** Whether a draft's text is a report. Cheap, never throws: any other draft is an ordinary draft everywhere. */
export function isReport(text: string | null | undefined): boolean {
  return typeof text === "string" && headerSpan(text) !== null;
}

function withinLimit(source: string) {
  if (new TextEncoder().encode(source).length > LIMITS.headerBytes) refuse("header", "tooLarge", LIMITS.headerBytes / 1024);
}

/** The report `text` holds. Throws `ReportError` when it is not a report or its header cannot be read here. */
export function parseReport(text: string): ReportText {
  const span = headerSpan(text);
  if (!span) refuse("not a report", "notReport");
  const headerSource = text.slice(0, span.end);
  withinLimit(headerSource);
  let raw: YamlValue;
  try {
    raw = readYaml(text.slice(span.yamlStart, span.yamlEnd));
  } catch (error) {
    // The YAML starts on the text's second line: messages count lines as the author sees them.
    if (error instanceof YamlError) throw new ReportError(`header: line ${error.line + 1}: ${error.reason}`, { code: error.code, path: "header", line: error.line + 1, detail: error.detail });
    throw error;
  }
  return { header: headerOf(raw), headerSource, body: text.slice(span.end) };
}

/** The report as text: what `parseReport` read, byte for byte, unless a part was replaced. */
export function serializeReport(report: ReportText): string {
  return report.headerSource + report.body;
}

/** A layout number as the server writes it: a size without a needless ".0", a spacing or a margin always with a decimal. */
const measure = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));
const flowMap = (entries: readonly (readonly [string, string])[]) => `{${entries.map(([key, value]) => `${key}: ${value}`).join(", ")}}`;

/** The header as YAML lines in the fixed key order, in the subset `yaml.ts` reads (header.py `dump_header`). */
function dumpHeader(h: Header): string {
  const out: string[] = ["report: 1", `type: ${scalar(h.type)}`, `language: ${h.language}`];
  const put = (key: CoverText | "logo" | "draft" | FrontText | "ai_statement") => {
    const value = h[key];
    if (value !== undefined) out.push(`${key}: ${scalar(value)}`);
  };
  (["school", "faculty", "kind_label", "course", "title", "supervisor", "class_code"] as const).forEach(put);
  if (h.students.length) {
    out.push("students:");
    for (const s of h.students) out.push(`  - ${flowMap(STUDENT_KEYS.map((key) => [key, scalar(s[key])]))}`);
  }
  (["place_date", "logo", "draft"] as const).forEach(put);
  const l = h.layout;
  out.push(
    `layout: ${flowMap([
      ["font", scalar(l.font)],
      ["size", String(l.size)],
      ["line", measure(l.line)],
      ["top", measure(l.top)],
      ["bottom", measure(l.bottom)],
      ["left", measure(l.left)],
      ["right", measure(l.right)],
      ["page_number", scalar(l.page_number)],
      ["header", scalar(l.header)],
    ])}`,
  );
  out.push(`front: [${h.front.join(", ")}]`);
  FRONT_TEXTS.forEach(put);
  if (h.abbreviations.length) {
    out.push("abbreviations:");
    for (const a of h.abbreviations) out.push(`  ${scalar(a.short)}: ${scalar(a.meaning)}`);
  }
  if (h.references.length) {
    out.push("references:");
    for (const r of h.references) out.push(`  ${scalar(r.key)}: ${flowMap([["text", scalar(r.text)], ...(r.source ? [["source", scalar(r.source)] as const] : [])])}`);
  }
  put("ai_statement");
  return out.map((row) => `${row}\n`).join("");
}

/** `report` with another header, written in the fixed key order; the body is untouched. */
export function withHeader(report: ReportText, header: Header): ReportText {
  const headerSource = `---\n${dumpHeader(header)}---\n`;
  // Read back what was written: a value the header cannot carry is refused here, never stored.
  return { header: parseReport(headerSource).header, headerSource, body: report.body };
}

/** `report` with another body; the header keeps every byte. */
export function withBody(report: ReportText, body: string): ReportText {
  return { ...report, body };
}

/* ═══════════════ Blocks (body.py) ═══════════════ */

const MAX_LEVEL = 3;
const APPENDIX_WORDS = ["phụ lục", "appendix"] as const;
const CAPTION_WORDS = ["Bảng", "Table"] as const;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+([^\n]*))?$/;
const UNNUMBERED = /[ \t]*\{-\}$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|[0-9]{1,9}[.)])[ \t]+[^ \t\r]/;
const FIGURE = /^!\[([^\n]*)\]\(([^() \t\r\n]*)\)$/;
const CAPTION = new RegExp(`^[ \\t]*(?:${CAPTION_WORDS.join("|")}):[ \\t]*([^\\n]*)$`);
const DELIMITER_CELL = /^[ \t]*:?-+:?[ \t]*$/;
const CELL_BREAK = /(?<!\\)\|/;

const strip = (text: string) => text.replace(/^[ \t\r]+|[ \t\r]+$/g, "");
const rstrip = (text: string) => text.replace(/[ \t\r]+$/, "");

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

function isAppendixTitle(title: string): boolean {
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
function named(caption: string): { caption: string; name: string | null } {
  const m = NAMED.exec(caption);
  return { caption: strip(m ? caption.slice(0, m.index) : caption), name: m ? m[1]! : null };
}

function cellsOf(row: string): string[] {
  let inner = strip(row);
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|") && !inner.endsWith("\\|")) inner = inner.slice(0, -1);
  return inner.split(CELL_BREAK);
}

/** A GFM table starts where a row is followed by a delimiter row with as many cells; both hold a `|`. */
function opensTable(header: string, delimiter: string): boolean {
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

export function blocksOf(report: ReportText): readonly Block[] {
  return parseBlocks(report.body);
}

/** Whether two blocks are the same text at the same place (what a block is shown from; everything else is read from it). */
export function sameBlock(a: Block, b: Block): boolean {
  return a === b || (a.kind === b.kind && a.start === b.start && a.end === b.end && a.text === b.text);
}

/** Whether two sections show the same: the same heading with the same number, the same own text at the same place. */
export function sameSection(a: Section, b: Section): boolean {
  if (a === b) return true;
  if (a.index !== b.index || a.number !== b.number || a.appendix !== b.appendix || a.empty !== b.empty || a.blocks.length !== b.blocks.length) return false;
  return sameBlock(a.heading, b.heading) && a.blocks.every((block, i) => sameBlock(block, b.blocks[i]!));
}

/** The line a heading is written as. */
const headingLine = (level: number, title: string, numbered: boolean) => `${"#".repeat(level)} ${title}${numbered ? "" : " {-}"}`;

/* ═══════════════ Sections and numbers (outline.py) ═══════════════ */

/** The marks of a block, read once per block (sections, numbers and checks all ask). */
const marksRead = new WeakMap<Block, readonly Mark[]>();
function blockMarks(block: Block): readonly Mark[] {
  let found = marksRead.get(block);
  if (!found) marksRead.set(block, (found = block.kind === "code" ? [] : marksOf(block.text)));
  return found;
}

const hasGapMark = (block: Block) => blockMarks(block).some((m) => m.kind === "gap");

const sectionsRead = new WeakMap<readonly Block[], readonly Section[]>();
function sectionsFrom(blocks: readonly Block[]): readonly Section[] {
  let found = sectionsRead.get(blocks);
  if (!found) sectionsRead.set(blocks, (found = readSections(blocks)));
  return found;
}

function readSections(blocks: readonly Block[]): Section[] {
  const found: Section[] = [];
  let chapter = 0;
  /** Counters of the numbered level-2 and level-3 headings under the current parents; null: no numbered parent. */
  let below: [number | null, number | null] = [null, null];
  let inAppendix = false;
  /** Moves to `heading` and gives its number. */
  const enter = (heading: Block): string => {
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
  blocks.forEach((heading, at) => {
    if (heading.kind !== "heading") return;
    let following = at + 1;
    while (following < blocks.length && blocks[following]!.kind !== "heading") following++;
    const own = blocks.slice(at + 1, following);
    const next = blocks[following];
    const number = enter(heading);
    found.push({
      index: found.length + 1,
      level: heading.level!,
      title: heading.title ?? "",
      numbered: !!heading.numbered,
      appendix: inAppendix,
      number,
      heading,
      blocks: own,
      empty: !own.length && !(next && next.level! > heading.level!),
      hasGap: [heading, ...own].some(hasGapMark),
    });
  });
  return found;
}

/** The report's sections, one per heading, in order. */
export function sectionsOf(report: ReportText): readonly Section[] {
  return sectionsFrom(parseBlocks(report.body));
}

/** Blocks before the first heading: they belong to no section. */
export function unsectionedOf(report: ReportText): readonly Block[] {
  const blocks = parseBlocks(report.body);
  const first = blocks.findIndex((b) => b.kind === "heading");
  return first < 0 ? blocks : blocks.slice(0, first);
}

export interface Labels {
  chapter: string;
  figure: string;
  table: string;
  front: Readonly<Record<FrontPart, string>>;
  references: string;
  appendix: string;
  gap: string;
  cover: Readonly<Record<"supervisor" | "class_code" | "students" | "course" | "title", string>>;
  aiStatement: string;
  abbreviationColumns: readonly string[];
  assignmentColumns: readonly string[];
  /** What is read in the body whatever the language. */
  captionWords: readonly string[];
  appendixWords: readonly string[];
}

const LABELS: Readonly<Record<Language, Omit<Labels, "captionWords" | "appendixWords">>> = {
  vi: {
    chapter: "CHƯƠNG",
    figure: "Hình",
    table: "Bảng",
    front: {
      declaration: "Lời cam đoan",
      acknowledgements: "Lời cảm ơn",
      summary: "Tóm tắt",
      contents: "Mục lục",
      figures: "Danh mục hình",
      tables: "Danh mục bảng",
      abbreviations: "Danh mục chữ viết tắt",
      assignments: "Bảng phân công nhiệm vụ",
      supervisor_comments: "Nhận xét của giảng viên",
    },
    references: "Tài liệu tham khảo",
    appendix: "Phụ lục",
    gap: "CẦN BỔ SUNG",
    cover: { supervisor: "Giảng viên hướng dẫn", class_code: "Lớp học phần", students: "Sinh viên thực hiện", course: "Học phần", title: "Đề tài" },
    aiStatement: "Khai báo sử dụng AI",
    abbreviationColumns: ["Chữ viết tắt", "Ý nghĩa"],
    assignmentColumns: ["STT", "Họ và tên", "MSSV", "Nhiệm vụ", "Tỷ lệ"],
  },
  en: {
    chapter: "CHAPTER",
    figure: "Figure",
    table: "Table",
    front: {
      declaration: "Declaration",
      acknowledgements: "Acknowledgements",
      summary: "Abstract",
      contents: "Table of contents",
      figures: "List of figures",
      tables: "List of tables",
      abbreviations: "List of abbreviations",
      assignments: "Task assignment",
      supervisor_comments: "Supervisor's comments",
    },
    references: "References",
    appendix: "Appendix",
    gap: "TO ADD",
    cover: { supervisor: "Supervisor", class_code: "Class", students: "Students", course: "Course", title: "Topic" },
    aiStatement: "Statement on AI use",
    abbreviationColumns: ["Abbreviation", "Meaning"],
    assignmentColumns: ["No.", "Full name", "Student ID", "Tasks", "Share"],
  },
};

/** The fixed words of a report in its own language (not the interface's): one table for the export and the clients. */
export function labelsOf(language: Language): Labels {
  return { ...LABELS[language], captionWords: CAPTION_WORDS, appendixWords: APPENDIX_WORDS };
}

/** What a heading added in the editor is called until it is renamed, in the report's language. */
export function newHeadingTitle(language: Language, level: number): string {
  if (language === "vi") return level === 1 ? "Chương mới" : "Mục mới";
  return level === 1 ? "New chapter" : "New section";
}

/**
 * The statement on AI use a report starts from when its author turns it on, in the report's language. It says only what
 * the product does (drafting from the chosen documents); the author edits it to what they actually did.
 */
export function defaultAiStatement(language: Language): string {
  return language === "vi"
    ? "Báo cáo này có sử dụng công cụ AI (BoMesh) để hỗ trợ lập dàn ý và soạn bản nháp từ các tài liệu đã chọn. Tác giả đã đọc, kiểm tra, chỉnh sửa và chịu trách nhiệm về toàn bộ nội dung."
    : "An AI tool (BoMesh) was used to help outline and draft this report from the selected documents. The authors have read, checked and edited the text and are responsible for all of its content.";
}

/** A gap marker in the report's language, with what is missing. */
export function gapText(language: Language, what = ""): string {
  const word = LABELS[language].gap;
  return what ? `[${word}: ${what}]` : `[${word}]`;
}

/** The numbers of a body under a header, read once (the reference list and the checks ask for them again). */
const numbersRead = new WeakMap<readonly Block[], { header: Header; numbering: Numbering }>();
function numberingFrom(blocks: readonly Block[], header: Header): Numbering {
  const known = numbersRead.get(blocks);
  if (known?.header === header) return known.numbering;
  const numbering = readNumbering(blocks, header);
  numbersRead.set(blocks, { header, numbering });
  return numbering;
}

function readNumbering(blocks: readonly Block[], header: Header): Numbering {
  const words = LABELS[header.language];
  const known = new Set(header.references.map((r) => r.key));
  const captions = new Map<string, string>();
  const captionLabels: [number, string][] = [];
  const citations: string[] = [];
  let chapter = 0;
  let counts = { figure: 0, table: 0 };
  for (const b of blocks) {
    if (b.kind === "heading" && b.level === 1 && b.numbered) {
      chapter++;
      counts = { figure: 0, table: 0 };
    } else if (b.kind === "figure" || (b.kind === "table" && b.caption !== null)) {
      const n = ++counts[b.kind];
      // Before the first numbered chapter they count on their own ("Hình 1").
      const label = `${words[b.kind]} ${chapter ? `${chapter}.${n}` : n}`;
      captionLabels.push([b.start, label]);
      if (b.name != null && !captions.has(b.name)) captions.set(b.name, label);
    }
    if (b.kind === "code") continue;
    for (const mark of blockMarks(b)) if (mark.kind === "citation" && known.has(mark.value) && !citations.includes(mark.value)) citations.push(mark.value);
  }
  return { captions, citations, captionLabels };
}

/** Caption labels and the order of citations. */
export function numberingOf(report: ReportText): Numbering {
  return numberingFrom(parseBlocks(report.body), report.header);
}

/** The reference list as printed: the cited references in order of first citation, then the uncited ones. */
export function referenceList(report: ReportText): { reference: Reference; n: number; cited: boolean }[] {
  const all = report.header.references;
  const order = numberingOf(report).citations;
  const cited = order.flatMap((key) => all.find((r) => r.key === key) ?? []);
  const rest = all.filter((r) => !order.includes(r.key));
  return [...cited.map((reference) => ({ reference, cited: true })), ...rest.map((reference) => ({ reference, cited: false }))].map((entry, i) => ({ ...entry, n: i + 1 }));
}

/* ═══════════════ Checks (checklist.py) ═══════════════ */

/** Every place of the report that still needs its author: the cover, the front parts, the body as written, then the reference list. */
export function checksOf(report: ReportText): Check[] {
  const h = report.header;
  const blocks = parseBlocks(report.body);
  const outline = sectionsFrom(blocks);
  const numbers = numberingFrom(blocks, h);
  const labels = new Map(numbers.captionLabels);
  const references = new Set(h.references.map((r) => r.key));
  const marks = new Map(blocks.filter((b) => b.kind !== "code").map((b) => [b.start, blockMarks(b)]));
  const pointed = new Set([...marks.values()].flatMap((found) => found.filter((m) => m.kind === "crossref").map((m) => m.value)));
  const seen = new Set<string>();
  const found: Check[] = [];
  const add = (code: CheckCode, section: number | null, block: number | null, key: string | null, detail: string) => found.push({ code, section, block, key, detail });

  for (const key of COVER_KEYS) {
    if (key === "students") {
      // A report always names an author.
      if (h.students.every((s) => incomplete(s.name))) add("cover_gap", null, null, key, "");
      continue;
    }
    const value = h[key];
    if (value !== undefined && incomplete(value)) add("cover_gap", null, null, key, firstGap(value) ?? "");
  }
  for (const part of h.front) {
    const text = FRONT_TEXTS.includes(part as FrontText) ? (h[part as FrontText] ?? "") : null;
    if (text !== null && incomplete(text)) add("front_gap", null, null, part, firstGap(text) ?? "");
  }

  const blockChecks = (section: number | null, position: number | null, b: Block) => {
    for (const mark of marks.get(b.start) ?? []) {
      if (mark.kind === "gap") add("section_gap", section, position, null, mark.value);
      else if (mark.kind === "citation" && !references.has(mark.value)) add("citation_unknown", section, position, mark.value, "");
      else if (mark.kind === "crossref" && !numbers.captions.has(mark.value)) add("crossref_unknown", section, position, mark.value, "");
    }
    if (b.kind !== "figure" && b.kind !== "table") return;
    const label = labels.get(b.start) ?? "";
    const name = b.name ?? null;
    const duplicate = name !== null && seen.has(name);
    if (name !== null) seen.add(name);
    if (duplicate) add("name_duplicate", section, position, name, label);
    if (b.kind === "figure" && !DOC_ADDRESS.test(b.src ?? "")) add("figure_missing_file", section, position, name, label);
    // A second holder of a name is reported as such: once renamed it is checked like any other.
    if (!duplicate && !(name !== null && pointed.has(name))) add("caption_unmentioned", section, position, name, label);
  };
  const bodyStart = outline[0]?.heading.start ?? report.body.length;
  blocks.filter((b) => b.start < bodyStart).forEach((b, i) => blockChecks(null, i + 1, b));
  for (const s of outline) {
    if (s.empty) add("section_empty", s.index, null, null, "");
    blockChecks(s.index, null, s.heading);
    s.blocks.forEach((b, i) => blockChecks(s.index, i + 1, b));
  }
  for (const r of h.references) if (incomplete(r.text)) add("reference_incomplete", null, null, r.key, firstGap(r.text) ?? "");
  return found;
}

/** Checks that are a place still to fill (the download dialog counts them; they never block). */
const INPUT_CODES: readonly CheckCode[] = ["cover_gap", "front_gap", "section_empty", "section_gap", "reference_incomplete", "figure_missing_file"];
export function placesToFill(checks: readonly Check[]): number {
  return checks.filter((c) => INPUT_CODES.includes(c.code)).length;
}

/* ═══════════════ New report (text.py) ═══════════════ */

export interface OutlineEntry {
  level: 1 | 2 | 3;
  title: string;
  numbered: boolean;
}

/** The heading line of an outline entry; refused when the title would come back as something else (a line break, a trailing `{-}`). */
function outlineLine(entry: OutlineEntry, where: string): string {
  const title = entry.title.replace(/^[ \t]+|[ \t]+$/g, "");
  if (!title) throw new ReportError(`${where}: a title is required`);
  const written = headingLine(entry.level, title, entry.numbered);
  const read = parseBlocks(written);
  const heading = read.length === 1 && read[0]!.kind === "heading" ? read[0]! : null;
  if (!heading || heading.title !== title || heading.numbered !== (entry.numbered && !heading.appendix)) throw new ReportError(`${where}: the title cannot be written as a heading`);
  return written;
}

/** A report of empty sections: one heading per entry of `outline`. */
export function newReport(header: Header, outline: readonly OutlineEntry[]): ReportText {
  const body = outline.map((entry, i) => `\n${outlineLine(entry, `outline[${i}]`)}\n`).join("");
  return withHeader({ header, headerSource: "", body }, header);
}

/* ═══════════════ Changes that keep every other byte (edit.py) ═══════════════ */

function sectionAt(blocks: readonly Block[], index: number): Section {
  const found = sectionsFrom(blocks);
  const s = found[index - 1];
  if (!s) throw new ReportError(`the report has ${found.length} sections: there is no section ${index}`);
  return s;
}

/** New text without the blank lines around it, with line feeds only. */
function trimmed(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !strip(lines[0]!)) lines.shift();
  return lines.join("\n").replace(/[ \t\r\n]+$/, "");
}

/** New text never changes the outline: a heading in it, or a code block left open that would swallow the headings below, is refused. */
function withSameOutline(report: ReportText, before: readonly Block[], body: string): ReportText {
  const headings = (blocks: readonly Block[]) => blocks.filter((b) => b.kind === "heading").map((b) => b.text);
  const now = headings(parseBlocks(body));
  const then = headings(before);
  if (now.length !== then.length || now.some((text, i) => text !== then[i])) throw new ReportError("the text would change the outline: it holds a heading or a code block left open");
  return withBody(report, body);
}

/** The own text of section `index` as written, without its heading; empty for an empty section. */
export function sectionMarkdown(report: ReportText, index: number): string {
  const own = sectionAt(parseBlocks(report.body), index).blocks;
  return own.length ? report.body.slice(own[0]!.start, own[own.length - 1]!.end) : "";
}

/** `report` with the own text of section `index` replaced; its heading and deeper sections stay. */
export function replaceSectionText(report: ReportText, index: number, markdown: string): ReportText {
  const body = report.body;
  const blocks = parseBlocks(body);
  const s = sectionAt(blocks, index);
  const text = trimmed(markdown);
  let changed: string;
  if (s.blocks.length) {
    const first = s.blocks[0]!;
    const last = s.blocks[s.blocks.length - 1]!;
    // Emptied, the section keeps only the blank lines that set it apart from what follows.
    changed = body.slice(0, text ? first.start : s.heading.end) + text + body.slice(last.end);
  } else if (text) {
    const following = blocks.find((b) => b.start > s.heading.end);
    changed = `${body.slice(0, s.heading.end)}\n\n${text}${following ? `\n\n${body.slice(following.start)}` : "\n"}`;
  } else return report;
  return withSameOutline(report, blocks, changed);
}

/** The body without the block at [start, end): it goes with the blank lines after it; the last block of the body with those before it. */
function without(body: string, blocks: readonly Block[], target: Block): string {
  const following = blocks.find((b) => b.start > target.start);
  if (following) return body.slice(0, target.start) + body.slice(following.start);
  const before = Math.max(0, ...blocks.filter((b) => b.end <= target.start).map((b) => b.end));
  return body.slice(0, before) + body.slice(target.end);
}

/** `report` with block `block` (1-based) of section `index` replaced; empty text removes the block. */
export function replaceBlock(report: ReportText, index: number, block: number, markdown: string): ReportText {
  const body = report.body;
  const blocks = parseBlocks(body);
  const own = sectionAt(blocks, index).blocks;
  const target = own[block - 1];
  if (!target) throw new ReportError(`section ${index} has ${own.length} blocks: there is no block ${block}`);
  const text = trimmed(markdown);
  return withSameOutline(report, blocks, text ? body.slice(0, target.start) + text + body.slice(target.end) : without(body, blocks, target));
}

/* ═══════════════ The editor's edits (web only) ═══════════════
   Blocks and headings are addressed by where they start in the body, so an action resolved at press time still names
   the same block after the text above it changed length. */

const splice = (report: ReportText, start: number, end: number, text: string): ReportText => withBody(report, report.body.slice(0, start) + text + report.body.slice(end));

function blockAt(blocks: readonly Block[], start: number): Block {
  const b = blocks.find((x) => x.start === start);
  if (!b) throw new ReportError("that block is no longer there");
  return b;
}

/** The index (1-based) of the section whose heading starts at `start`. */
export function sectionIndexAt(report: ReportText, start: number): number {
  const found = sectionsOf(report).find((s) => s.heading.start === start);
  if (!found) throw new ReportError("that section is no longer there");
  return found.index;
}

/** Where a block is for the server (`Paragraph: N.B`): its section and its 1-based place in the section's own text. */
export function locateBlock(report: ReportText, start: number): { section: number; block: number } | null {
  for (const s of sectionsOf(report)) {
    const at = s.blocks.findIndex((b) => b.start === start);
    if (at >= 0) return { section: s.index, block: at + 1 };
  }
  return null;
}

/** The block at `start` becomes `markdown` (any blocks, but no heading goes through here unnoticed: the caller parses again). */
export function replaceBlockAt(report: ReportText, start: number, markdown: string): ReportText {
  const blocks = parseBlocks(report.body);
  const target = blockAt(blocks, start);
  const text = trimmed(markdown);
  return text ? splice(report, target.start, target.end, text) : withBody(report, without(report.body, blocks, target));
}

export function deleteBlockAt(report: ReportText, start: number): ReportText {
  const blocks = parseBlocks(report.body);
  return withBody(report, without(report.body, blocks, blockAt(blocks, start)));
}

/**
 * New text after the block that starts at `after` (a heading puts it right under the heading; null puts it at the
 * top of the body). Returns the report and where the new text starts.
 */
export function insertAfter(report: ReportText, after: number | null, markdown: string): { report: ReportText; start: number } {
  const body = report.body;
  const text = trimmed(markdown);
  if (after === null) {
    const first = parseBlocks(body)[0];
    const at = first ? first.start : body.length;
    const lead = !first && body && !body.endsWith("\n") ? "\n" : "";
    return { report: splice(report, at, at, `${lead}${text}${first ? "\n\n" : "\n"}`), start: at + lead.length };
  }
  const anchor = blockAt(parseBlocks(body), after);
  // The last block of a body without a final line feed gets one, so the new text is never glued to what follows.
  const tail = body.slice(anchor.end).trim() ? "" : "\n";
  const kept = tail ? body.slice(0, anchor.end) : body;
  return { report: withBody(report, `${kept.slice(0, anchor.end)}\n\n${text}${tail || kept.slice(anchor.end)}`), start: anchor.end + 2 };
}

/** Swaps a block with the one before (−1) or after (+1) it inside its section's own text. */
export function moveBlockAt(report: ReportText, start: number, by: -1 | 1): { report: ReportText; start: number } {
  const blocks = parseBlocks(report.body);
  const at = blocks.findIndex((b) => b.start === start);
  const a = blocks[by === 1 ? at : at - 1];
  const b = blocks[by === 1 ? at + 1 : at];
  if (at < 0 || !a || !b || a.kind === "heading" || b.kind === "heading") return { report, start };
  const between = report.body.slice(a.end, b.start);
  return { report: splice(report, a.start, b.end, b.text + between + a.text), start: by === 1 ? a.start + b.text.length + between.length : a.start };
}

/** Whether a block has a neighbour to swap with in its section's own text. */
export function canMoveBlock(blocks: readonly Block[], start: number, by: -1 | 1): boolean {
  const at = blocks.findIndex((b) => b.start === start);
  const other = blocks[at + by];
  return at >= 0 && !!other && other.kind !== "heading" && blocks[at]!.kind !== "heading";
}

/** A title as one heading line carries it: one line, no leading `#`, no trailing `{-}`. */
function cleanTitle(title: string): string {
  let clean = title.replace(/\s+/g, " ").trim();
  while (UNNUMBERED.test(clean)) clean = clean.replace(UNNUMBERED, "").trim();
  return clean;
}

function sectionOf(report: ReportText, index: number): Section {
  return sectionAt(parseBlocks(report.body), index);
}

/** The `#` marks a heading is written with, kept as written (a level deeper than 3 stays as deep). */
const marksOfHeading = (heading: Block) => /^ {0,3}#{1,6}/.exec(heading.text)![0];

/** Another title for section `index`; its numbering mark stays. An empty title changes nothing. */
export function renameHeading(report: ReportText, index: number, title: string): ReportText {
  const s = sectionOf(report, index);
  const clean = cleanTitle(title);
  if (!clean) return report;
  const unnumbered = strip(HEADING.exec(rstrip(s.heading.text))?.[2] ?? "") !== s.title;
  return splice(report, s.heading.start, s.heading.end, `${marksOfHeading(s.heading)} ${clean}${unnumbered ? " {-}" : ""}`);
}

/** Numbered on or off: the ` {-}` mark after the title (an appendix chapter is never numbered, whatever the mark). */
export function setNumbered(report: ReportText, index: number, numbered: boolean): ReportText {
  const s = sectionOf(report, index);
  return splice(report, s.heading.start, s.heading.end, `${marksOfHeading(s.heading)} ${s.title}${numbered ? "" : " {-}"}`);
}

/** Where a section ends with everything under it: the next heading of its level or above, or the end of the body. */
function subtreeEnd(sections: readonly Section[], index: number, body: string, level = sections[index - 1]!.level): number {
  const next = sections.slice(index).find((s) => s.level <= level);
  return next ? next.heading.start : body.length;
}

/**
 * A new empty section after section `after` (0: before the first heading). It goes where a heading of its level
 * belongs: one of the same level after everything under `after`, a deeper one as its last child, a shallower one
 * after the part `after` sits in. Returns the report and the new section's index.
 */
export function insertSection(report: ReportText, after: number, entry: OutlineEntry): { report: ReportText; index: number } {
  const sections = sectionsOf(report);
  const written = outlineLine({ ...entry, title: cleanTitle(entry.title) }, "heading");
  const body = report.body;
  let at = sections[0]?.heading.start ?? body.length;
  let index = 1;
  if (after > 0) {
    const anchor = sections[after - 1];
    if (!anchor) throw new ReportError(`the report has ${sections.length} sections: there is no section ${after}`);
    const stop = sections.slice(after).find((s) => s.level <= Math.min(entry.level, anchor.level));
    at = stop ? stop.heading.start : body.length;
    index = stop ? stop.index : sections.length + 1;
  }
  if (at < body.length) return { report: splice(report, at, at, `${written}\n\n`), index };
  const kept = body.replace(/[ \t\r\n]+$/, "");
  return { report: withBody(report, `${kept}${kept ? "\n\n" : "\n"}${written}\n`), index };
}

/** Removes section `index` with everything under it. */
export function deleteSection(report: ReportText, index: number): ReportText {
  const sections = sectionsOf(report);
  const s = sections[index - 1];
  if (!s) throw new ReportError(`the report has ${sections.length} sections: there is no section ${index}`);
  const body = report.body;
  const end = subtreeEnd(sections, index, body);
  if (end < body.length) return splice(report, s.heading.start, end, "");
  // The last part of the body: the blank lines before it go, one final line feed stays.
  const kept = body.slice(0, s.heading.start).replace(/[ \t\r\n]+$/, "");
  return withBody(report, kept ? `${kept}\n` : body.slice(0, s.heading.start));
}

/** The sibling a section would swap with (−1 the one before, +1 the one after), or null at the edge of its parent. */
export function siblingOf(sections: readonly Section[], index: number, by: -1 | 1): Section | null {
  const s = sections[index - 1];
  if (!s) return null;
  if (by === 1) {
    const next = sections.slice(index).find((x) => x.level <= s.level);
    return next && next.level === s.level ? next : null;
  }
  for (let i = index - 2; i >= 0; i--) {
    const prev = sections[i]!;
    if (prev.level <= s.level) return prev.level === s.level ? prev : null;
  }
  return null;
}

/** Swaps section `index`, with everything under it, with the sibling before (−1) or after (+1). Returns its new index. */
export function moveSection(report: ReportText, index: number, by: -1 | 1): { report: ReportText; index: number } {
  const sections = sectionsOf(report);
  const other = siblingOf(sections, index, by);
  if (!other) return { report, index };
  const [a, b] = by === 1 ? [sections[index - 1]!, other] : [other, sections[index - 1]!];
  const body = report.body;
  const end = subtreeEnd(sections, b.index, body);
  const first = body.slice(a.heading.start, b.heading.start);
  const second = body.slice(b.heading.start, end);
  // The blank lines after each part stay where they were: between the two, and after the pair.
  const between = /[ \t\r\n]*$/.exec(first)![0];
  const tail = /[ \t\r\n]*$/.exec(second)![0];
  const moved = second.slice(0, second.length - tail.length) + (between || "\n\n") + first.slice(0, first.length - between.length) + tail;
  const size = (from: Section) => sections.slice(from.index - 1).findIndex((s, i) => i > 0 && s.level <= from.level);
  const width = (from: Section) => (size(from) < 0 ? sections.length - from.index + 1 : size(from));
  return { report: splice(report, a.heading.start, end, moved), index: by === 1 ? index + width(b) : index - width(a) };
}

/* ═══════════════ The editor's edits to the header ═══════════════ */

const oneLine = (text: string) => [...text.replace(/\s+/g, " ").trim()].slice(0, LIMITS.oneLine).join("");
const longText = (text: string) => [...text.replace(/\r\n?/g, "\n").trim()].slice(0, LIMITS.longText).join("");

/** Cover texts: a text sets the key (empty is a gap), `undefined` takes it off the cover. */
export function setCover(report: ReportText, patch: Partial<Record<CoverText, string | undefined>>): ReportText {
  const header: Header = { ...report.header };
  for (const key of COVER_TEXTS) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === undefined) delete header[key];
    else header[key] = oneLine(value);
  }
  return withHeader(report, header);
}

export function setStudents(report: ReportText, students: readonly Student[]): ReportText {
  const clean = students.slice(0, LIMITS.students).map((s) => ({ name: oneLine(s.name), student_id: oneLine(s.student_id), work: oneLine(s.work), share: oneLine(s.share) }));
  return withHeader(report, { ...report.header, students: clean });
}

/** How many students a cover takes. */
export const MAX_STUDENTS = LIMITS.students;

const within = (n: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));

/** Layout values, kept inside what a report offers. */
export function setLayout(report: ReportText, patch: Partial<Layout>): ReportText {
  const l = { ...report.header.layout, ...patch };
  const layout: Layout = {
    font: FONTS.includes(l.font) ? l.font : STANDARD.font,
    size: within(Math.round(l.size * 2) / 2, LAYOUT_RANGE.size),
    line: within(Math.round(l.line * 100) / 100, LAYOUT_RANGE.line),
    top: within(Math.round(l.top * 10) / 10, LAYOUT_RANGE.margin),
    bottom: within(Math.round(l.bottom * 10) / 10, LAYOUT_RANGE.margin),
    left: within(Math.round(l.left * 10) / 10, LAYOUT_RANGE.margin),
    right: within(Math.round(l.right * 10) / 10, LAYOUT_RANGE.margin),
    page_number: PAGE_NUMBERS.includes(l.page_number) ? l.page_number : STANDARD.page_number,
    header: HEADERS.includes(l.header) ? l.header : STANDARD.header,
  };
  return withHeader(report, { ...report.header, layout });
}

/** A front part on or off; one turned on takes its usual place among those listed. */
export function toggleFront(report: ReportText, part: FrontPart): ReportText {
  const front = report.header.front;
  if (front.includes(part)) return withHeader(report, { ...report.header, front: front.filter((p) => p !== part) });
  const rank = FRONT_PARTS.indexOf(part);
  const at = front.findIndex((p) => FRONT_PARTS.indexOf(p) > rank);
  return withHeader(report, { ...report.header, front: at < 0 ? [...front, part] : [...front.slice(0, at), part, ...front.slice(at)] });
}

/** The text of a written front part (declaration, acknowledgements, summary) or of the statement on AI use. */
export function setHeaderText(report: ReportText, key: FrontText | "ai_statement", text: string): ReportText {
  return withHeader(report, { ...report.header, [key]: longText(text) });
}

const unaccented = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");

/** A key for a new reference: the first word and the year of its text ("codd1970"), unique among `taken`. */
export function referenceKey(text: string, taken: readonly string[]): string {
  const plain = unaccented(text);
  const word = (/[A-Za-z]{2,}/.exec(plain)?.[0] ?? "ref").toLowerCase().slice(0, 24);
  const base = `${word}${/\b(?:19|20)\d{2}\b/.exec(plain)?.[0] ?? ""}`;
  let key = base;
  for (let i = 2; taken.includes(key); i++) key = `${base}-${i}`;
  return key;
}

/** How many references a report takes. */
export const MAX_REFERENCES = LIMITS.references;

export function addReference(report: ReportText, text: string, source?: string): { report: ReportText; key: string } {
  const all = report.header.references;
  if (all.length >= LIMITS.references) throw new ReportError(`references: must have at most ${LIMITS.references} items`);
  const clean = oneLine(text);
  const key = referenceKey(clean, all.map((r) => r.key));
  return { report: withHeader(report, { ...report.header, references: [...all, source ? { key, text: clean, source } : { key, text: clean }] }), key };
}

export function editReference(report: ReportText, key: string, text: string): ReportText {
  return withHeader(report, { ...report.header, references: report.header.references.map((r) => (r.key === key ? { ...r, text: oneLine(text) } : r)) });
}

/** Takes a reference off the list. Its citations stay in the text and show under Check, so nothing is cut silently. */
export function removeReference(report: ReportText, key: string): ReportText {
  return withHeader(report, { ...report.header, references: report.header.references.filter((r) => r.key !== key) });
}

/** The abbreviations, in the order given; an entry without its short form, or repeating one, is left out. */
export function setAbbreviations(report: ReportText, list: readonly Abbreviation[]): ReportText {
  const seen = new Set<string>();
  const clean = list
    .map((a) => ({ short: oneLine(a.short), meaning: oneLine(a.meaning) }))
    .filter((a) => a.short && !seen.has(a.short) && seen.add(a.short))
    .slice(0, LIMITS.abbreviations);
  return withHeader(report, { ...report.header, abbreviations: clean });
}

/** How often a key is cited in the body. */
export function citationCount(report: ReportText, key: string): number {
  return blocksOf(report)
    .filter((b) => b.kind !== "code")
    .reduce((n, b) => n + marksOf(b.text).filter((m) => m.kind === "citation" && m.value === key).length, 0);
}

/* ═══════════════ Tables and figures as blocks ═══════════════ */

export interface TableData {
  /** Null: the table has no caption line. */
  caption: string | null;
  name: string | null;
  /** The header row first; every row as wide as the header. */
  rows: string[][];
}

/** A table block as a grid. */
export function tableOf(block: Block): TableData {
  const rows = block.text.split("\n").filter((row) => strip(row));
  const from = rows.findIndex((row, i) => i < rows.length - 1 && opensTable(row, rows[i + 1]!));
  const grid = rows.slice(Math.max(0, from)).filter((_, i) => i !== 1);
  const cells = grid.map((row) => cellsOf(row).map((c) => strip(c).replace(/\\\|/g, "|")));
  const width = Math.max(1, ...cells.map((r) => r.length));
  return { caption: block.caption ?? null, name: block.name ?? null, rows: cells.map((r) => [...r, ...Array<string>(width - r.length).fill("")]) };
}

const cellText = (text: string) => text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
/** A caption with its name: `text {#name}`. Braces and brackets in a name would end it. */
const captionWith = (caption: string, name: string | null) => `${caption.replace(/\s+/g, " ").trim()}${name ? ` {#${name}}` : ""}`.trim();

/** The Markdown of a table: its caption line (in the report's language) when it has a caption or a name, then the grid. */
export function tableMarkdown(table: TableData, language: Language): string {
  const [head = [""], ...rest] = table.rows;
  const row = (cells: readonly string[]) => `| ${cells.map(cellText).join(" | ")} |`;
  const grid = [row(head), `|${head.map(() => "---").join("|")}|`, ...rest.map(row)].join("\n");
  if (table.caption === null && !table.name) return grid;
  return `${LABELS[language].table}: ${captionWith(table.caption ?? "", table.name)}\n\n${grid}`;
}

/** The Markdown of a figure; an empty address is a figure still to add. */
export function figureMarkdown(figure: { caption: string; name: string | null; src: string }): string {
  return `![${captionWith(figure.caption.replace(/\n/g, " "), figure.name)}](${figure.src.replace(/[()\s]/g, "")})`;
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

/** Every `[#from]` in the body becomes `[#to]`: a caption renamed keeps the sentences that point to it. */
export function renameMentions(report: ReportText, from: string, to: string): ReportText {
  if (!from || !to || from === to) return report;
  let body = report.body;
  // Last block first: the offsets of the ones before stay valid.
  for (const b of [...parseBlocks(body)].reverse()) {
    if (b.kind === "code") continue;
    const found = marksOf(b.text).filter((m) => m.kind === "crossref" && m.value === from);
    for (const m of found.reverse()) body = `${body.slice(0, b.start + m.start)}[#${to}]${body.slice(b.start + m.start + from.length + 3)}`;
  }
  return withBody(report, body);
}

/* ═══════════════ Writing progress ═══════════════ */

export interface Progress {
  /** Sections with no section under them: the parts written one by one. A chapter that groups sections is not one,
   *  with or without an opening paragraph, so the total stays the same while the report is written. */
  total: number;
  written: number;
  /** The section the assistant writes next, in the order it writes: the chapters first, the introduction and the
   *  conclusion (unnumbered chapters before the first and after the last numbered one) at the end. */
  next: Section | null;
}

/** How far the writing is, read from the text itself. */
export function progressOf(sections: readonly Section[]): Progress {
  const parts = sections.filter((s, at) => !((sections[at + 1]?.level ?? 0) > s.level));
  const waiting = parts.filter((s) => s.empty);
  const chapters = sections.filter((s) => s.level === 1 && s.numbered && !s.appendix);
  const first = chapters[0]?.index ?? 0;
  const last = chapters[chapters.length - 1]?.index ?? 0;
  const inChapters = waiting.find((s) => !(chapters.length > 0 && s.level === 1 && !s.numbered && !s.appendix && (s.index < first || s.index > last)));
  return { total: parts.length, written: parts.length - waiting.length, next: inChapters ?? waiting[0] ?? null };
}

/**
 * The one place a run asked for with a request line works on (authoring contract §1): the section of `Write: N`, or
 * the section that holds the paragraph of `Paragraph: N.B`. Null for every other request (`Write: empty`, a first
 * generation): such a run goes through the report and is followed with `progressOf`.
 */
export function runTarget(instructions: string | null | undefined, sections: readonly Section[]): { what: "section" | "paragraph"; section: Section } | null {
  const asked = instructions ?? "";
  const write = /^[ \t]*write[ \t]*:[ \t]*(\d+)[ \t]*$/im.exec(asked);
  const paragraph = write ? null : /^[ \t]*paragraph[ \t]*:[ \t]*(\d+)\.\d+[ \t]*$/im.exec(asked);
  const section = sections[Number((write ?? paragraph)?.[1] ?? 0) - 1];
  return section ? { what: write ? "section" : "paragraph", section } : null;
}

/* ═══════════════ Versions ═══════════════ */

const ASSIST_ACTIONS = ["rewrite", "shorten", "expand", "cite"] as const;

/** What made a version of a report, read from its stored summary. */
export type RevisionNote =
  | { what: "outline" | "frame" | "written" | "restored" | "edits" }
  | { what: "wrote"; title: string }
  | { what: "paragraph"; action: (typeof ASSIST_ACTIONS)[number] };

/**
 * The summary the server (or this page) stored with a version, as something the Versions panel can say in the
 * interface language: the generator's own notes (`Outline`, `Wrote: <chapter>`, …), the request lines of a change to
 * one paragraph, a restore, the person's own edits (`ownEdits`: the summaries this page stores, in every language).
 * Null for any other summary: it is shown as stored.
 */
export function revisionNote(summary: string, ownEdits: readonly string[] = []): RevisionNote | null {
  const text = summary.trim();
  if (ownEdits.includes(text)) return { what: "edits" };
  if (text === "Outline") return { what: "outline" };
  if (text === "Wrote the introduction and the conclusion") return { what: "frame" };
  if (/^Restored revision \d+\.?$/.test(text)) return { what: "restored" };
  const wrote = /^Wrote: (.+)$/s.exec(text);
  if (wrote) return { what: "wrote", title: wrote[1]!.trim() };
  if (/^[ \t]*paragraph[ \t]*:/im.test(text)) {
    const asked = /^[ \t]*action[ \t]*:[ \t]*(\w+)[ \t]*$/im.exec(text)?.[1]?.toLowerCase();
    const action = ASSIST_ACTIONS.find((a) => a === asked);
    return action ? { what: "paragraph", action } : { what: "written" };
  }
  return /^[ \t]*write[ \t]*:/im.test(text) ? { what: "written" } : null;
}

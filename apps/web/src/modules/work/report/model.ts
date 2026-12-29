import { APPENDIX_WORDS, CAPTION_WORDS, GAP, blockMarks, captionCounter, marksOf, parseBlocks, sectionsFrom, unaccented, type Block, type Section } from "../../editor/grammar.ts";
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

/** The first gap marker of a header text (plain text: nothing is blanked). */
const firstGap = (text: string) => GAP.exec(text)?.[0] ?? null;
const incomplete = (text: string) => !text.trim() || firstGap(text) !== null;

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

export function blocksOf(report: ReportText): readonly Block[] {
  return parseBlocks(report.body);
}

/* ═══════════════ Sections and numbers (outline.py) ═══════════════ */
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

/**
 * The statement on AI use a report starts from when its author turns it on, in the report's language. It says only what
 * the product does (drafting from the chosen documents); the author edits it to what they actually did.
 */
export function defaultAiStatement(language: Language): string {
  return language === "vi"
    ? "Báo cáo này có sử dụng công cụ AI (BoMesh) để hỗ trợ lập dàn ý và soạn bản nháp từ các tài liệu đã chọn. Tác giả đã đọc, kiểm tra, chỉnh sửa và chịu trách nhiệm về toàn bộ nội dung."
    : "An AI tool (BoMesh) was used to help outline and draft this report from the selected documents. The authors have read, checked and edited the text and are responsible for all of its content.";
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
  const count = captionCounter();
  for (const b of blocks) {
    if (b.kind === "heading") count.heading(b);
    else if (b.kind === "figure" || (b.kind === "table" && b.caption !== null)) {
      const label = `${words[b.kind]} ${count.next(b.kind)}`;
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

/* ═══════════════ Changes that keep every other byte (edit.py) ═══════════════ */

/* ═══════════════ The editor's edits (web only) ═══════════════
   Blocks and headings are addressed by where they start in the body, so an action resolved at press time still names
   the same block after the text above it changed length. */

const splice = (report: ReportText, start: number, end: number, text: string): ReportText => withBody(report, report.body.slice(0, start) + text + report.body.slice(end));

/** Where a section ends with everything under it: the next heading of its level or above, or the end of the body. */
function subtreeEnd(sections: readonly Section[], index: number, body: string, level = sections[index - 1]!.level): number {
  const next = sections.slice(index).find((s) => s.level <= level);
  return next ? next.heading.start : body.length;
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

/** Adds the references a text brought with it, under the keys it cites them by; one already listed stays as it is. */
export function withReferences(report: ReportText, added: readonly Reference[]): ReportText {
  const fresh = added.filter((r) => !report.header.references.some((known) => known.key === r.key));
  return fresh.length ? withHeader(report, { ...report.header, references: [...report.header.references, ...fresh.map(({ key, text, source }) => ({ key, text, ...(source ? { source } : {}) }))] }) : report;
}

/** Keeps `brought` in the list exactly while the text cites them; every other reference is left as it is. */
export function followCitations(report: ReportText, brought: readonly Reference[]): ReportText {
  const cited = (r: Reference) => new RegExp(`@${r.key.replaceAll(".", "\\.")}(?![\\w-])`).test(report.body);
  const gone = brought.filter((r) => !cited(r)).map((r) => r.key);
  const kept = report.header.references.filter((r) => !gone.includes(r.key));
  const next = kept.length < report.header.references.length ? withHeader(report, { ...report.header, references: kept }) : report;
  return withReferences(next, brought.filter(cited));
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

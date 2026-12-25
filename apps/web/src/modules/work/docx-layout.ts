import { zipMembers, type ZipMember } from "@/modules/knowledge/upload-sources";

/**
 * The page layout of a department's sample Word file, read in the browser: the file is never uploaded and is not a
 * source of the report. Like `lib/xlsx.ts` it reads the XML with small regexes (no DOM), so it runs in Node tests too.
 *
 * Samples are often formatted by hand instead of through styles, so every value is the effective one — run,
 * paragraph, style chain, document defaults, theme font — and the one covering the most body text wins. Tables,
 * deleted text, text boxes and short lines (headings, captions, cover lines) are not body text. Margins, header and
 * footer come from the section with the most body text, not from the cover or an appendix. What can't be read is
 * `null`, never a guess; `layoutFromSample` then names it and the standard value used instead.
 */

export type PageNumber = "bottom-center" | "bottom-right" | "top-center" | "top-right";

export interface SampleLayout {
  font: string | null;
  /** Points. */
  size: number | null;
  /** Multiple of a single line; null for an exact or minimum height, which the report layout doesn't have. */
  line: number | null;
  /** Centimetres; `left` includes the gutter. */
  top: number | null;
  bottom: number | null;
  left: number | null;
  right: number | null;
  pageNumber: PageNumber | null;
  /** `text` is a fixed line (often the school's name) the report doesn't copy: the student chooses what goes there. */
  header: { kind: "chapter" | "none" } | { kind: "text"; text: string };
}

/**
 * Why a sample can't be read, each with its own next step: `legacy` — a .doc or a password-protected file (save it as an
 * unprotected .docx); `not-docx` — damaged or not a Word document (choose another file); `too-large` — over 20 MB, or a
 * part that would unpack past it; `no-text` — no body paragraphs to read a layout from (choose a sample with paragraphs).
 */
export type SampleError = "legacy" | "not-docx" | "too-large" | "no-text";

export class DocxLayoutError extends Error {
  readonly reason: SampleError;
  constructor(reason: SampleError) {
    super(reason);
    this.reason = reason;
  }
}

/** The largest sample accepted, and the largest part unpacked from it (its size is read before unpacking). */
export const MAX_SAMPLE_BYTES = 20 * 1024 * 1024;
/** Headings, captions and cover lines are shorter than this; body paragraphs are not. */
const BODY_LENGTH = 60;
/** The header text shown to the student is cut here. */
const MAX_HEADER_TEXT = 120;
/** Compound File Binary: a .doc, or a password-protected .docx (Office wraps the encrypted package in one). */
const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/**
 * Reads the layout of a picked file. Throws `DocxLayoutError` for anything that isn't a readable Word document with
 * body text; nothing else escapes.
 */
export async function readSampleFile(file: File): Promise<SampleLayout> {
  if (/\.doc$/i.test(file.name)) throw new DocxLayoutError("legacy");
  if (!/\.docx$/i.test(file.name)) throw new DocxLayoutError("not-docx");
  if (file.size > MAX_SAMPLE_BYTES) throw new DocxLayoutError("too-large");
  const head = new Uint8Array(await file.slice(0, CFB.length).arrayBuffer());
  if (CFB.every((b, i) => head[i] === b)) throw new DocxLayoutError("legacy");
  let members: ZipMember[];
  try {
    members = await zipMembers(file);
  } catch {
    throw new DocxLayoutError("not-docx");
  }
  if (members.some((m) => m.encrypted)) throw new DocxLayoutError("legacy");
  try {
    return await readSampleLayout(members);
  } catch (error) {
    throw error instanceof DocxLayoutError ? error : new DocxLayoutError("not-docx");
  }
}

/* ═══════════════ XML ═══════════════ */

const attr = (xml: string, name: string) => new RegExp(`\\bw:${name}="([^"]*)"`).exec(xml)?.[1];
/** The first `<w:name>` element, self-closing or not. */
const element = (xml: string, name: string) => new RegExp(`<w:${name}(?=[\\s/>])[^>]*?(?:/>|>[\\s\\S]*?</w:${name}>)`).exec(xml)?.[0];
const PARAGRAPH = /<w:p(?=[\s>])[^>]*>[\s\S]*?<\/w:p>/g;
const paragraphs = (xml: string) => [...xml.matchAll(PARAGRAPH)].map((m) => m[0]);
const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const textOf = (xml: string) => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => decode(m[1])).join("");
const fieldCode = (xml: string) => [...xml.matchAll(/<w:instrText[^>]*>([^<]*)<|<w:fldSimple[^>]*?\bw:instr="([^"]*)"/g)].map((m) => m[1] ?? m[2]).join(" ");
const PAGE = /(?:^|\s)PAGE(?=\s|$|\\)/;
/** Paragraph properties without the run properties of the paragraph mark. */
const paragraphProps = (p: string) => (element(p, "pPr") ?? "").replace(/<w:rPr>[\s\S]*?<\/w:rPr>/, "");

/** Paragraph styles and document defaults: the nearest definition wins. */
class Styles {
  private readonly byId = new Map<string, { xml: string; base?: string }>();
  private readonly defaults: string;
  private readonly normal?: string;
  private readonly theme: string;

  constructor(xml: string, theme: string) {
    this.theme = theme;
    this.defaults = element(xml, "docDefaults") ?? "";
    for (const [style] of xml.matchAll(/<w:style\s[^>]*>[\s\S]*?<\/w:style>/g)) {
      const id = attr(style, "styleId");
      if (!id || attr(style, "type") !== "paragraph") continue;
      this.byId.set(id, { xml: style, base: attr(element(style, "basedOn") ?? "", "val") });
      if (/^<w:style\s[^>]*w:default="(?:1|true)"/.test(style)) this.normal = id;
    }
  }

  /** `read` on the given properties, then up the paragraph's style chain (a loop ends it), then the defaults. */
  find<T>(own: readonly string[], paragraph: string, read: (xml: string) => T | undefined): T | undefined {
    for (const xml of own) {
      const value = read(xml);
      if (value !== undefined) return value;
    }
    const seen = new Set<string>();
    for (let id = attr(element(paragraph, "pStyle") ?? "", "val") ?? this.normal; id && !seen.has(id); ) {
      seen.add(id);
      const style = this.byId.get(id);
      if (!style) break;
      const value = read(style.xml);
      if (value !== undefined) return value;
      id = style.base;
    }
    return read(this.defaults);
  }

  /** A run's Latin font, through the theme when it names a theme font. */
  font = (xml: string): string | undefined => {
    const fonts = element(xml, "rFonts");
    if (!fonts) return undefined;
    const theme = attr(fonts, "asciiTheme") ?? attr(fonts, "hAnsiTheme");
    if (!theme) return attr(fonts, "ascii") ?? attr(fonts, "hAnsi");
    const scheme = theme.startsWith("major") ? "majorFont" : "minorFont";
    return new RegExp(`<a:${scheme}>[\\s\\S]*?<a:latin[^>]*?typeface="([^"]*)"`).exec(this.theme)?.[1] || undefined;
  };
}

const sizeOf = (xml: string) => {
  const half = Number(attr(element(xml, "sz") ?? "", "val"));
  return half ? half / 2 : undefined;
};
/** `null`: a height is set but it isn't a multiple of a line. */
const lineOf = (xml: string): number | null | undefined => {
  const spacing = element(xml, "spacing");
  const line = spacing && attr(spacing, "line");
  if (!line) return undefined;
  return (attr(spacing, "lineRule") ?? "auto") === "auto" ? Math.round((Number(line) / 240) * 100) / 100 : null;
};

/** Weighted votes: the value with the most weight (the first one on a tie). */
class Votes<T> {
  private readonly count = new Map<T, number>();
  add(value: T, weight: number) {
    this.count.set(value, (this.count.get(value) ?? 0) + weight);
  }
  top(): T | undefined {
    let best: [T, number] | undefined;
    for (const entry of this.count) if (!best || entry[1] > best[1]) best = entry;
    return best?.[0];
  }
}

/** Where a header or footer puts its PAGE field: by frame, by tabs before it (Word's header and footer styles have a
 * centre and a right tab), by a positional tab, or by the paragraph's alignment. */
function pageNumber(edge: "top" | "bottom", xml: string, styles: Styles): PageNumber | null {
  const p = paragraphs(xml).find((x) => PAGE.test(fieldCode(x)));
  if (!p) return null;
  const props = paragraphProps(p);
  const before = p.replace(element(p, "pPr") ?? "", "").split(/<w:instrText|<w:fldSimple/)[0];
  const tabs = before.match(/<w:tab\/>/g)?.length ?? 0;
  const positional = [...before.matchAll(/<w:ptab\s[^>]*>/g)].map((m) => attr(m[0], "alignment")).pop();
  const align =
    attr(element(props, "framePr") ?? "", "xAlign") ??
    positional ??
    (tabs === 1 ? "center" : tabs > 1 ? "right" : styles.find([props], p, (x) => attr(element(x, "jc") ?? "", "val")));
  if (align === "center") return `${edge}-center`;
  if (align === "right" || align === "end") return `${edge}-right`;
  return null;
}

/** Reads the layout from a .docx's members. Throws `DocxLayoutError` when it isn't a Word document or has no body text. */
export async function readSampleLayout(members: readonly Pick<ZipMember, "path" | "size" | "read">[]): Promise<SampleLayout> {
  const part = async (path: string) => {
    const member = members.find((m) => m.path === path);
    if (!member) return "";
    if (member.size > MAX_SAMPLE_BYTES) throw new DocxLayoutError("too-large");
    return (await member.read()).text();
  };
  const main = await part("word/document.xml");
  if (!main) throw new DocxLayoutError("not-docx");
  const styles = new Styles(await part("word/styles.xml"), await part("word/theme/theme1.xml"));
  const rels = new Map(
    [...(await part("word/_rels/document.xml.rels")).matchAll(/<Relationship\s[^>]*>/g)].map(([r]) => [/\bId="([^"]*)"/.exec(r)?.[1], /\bTarget="([^"]*)"/.exec(r)?.[1]]),
  );

  // Deleted text and text boxes are not body text.
  let body = main.replace(/<w:del\s[^>]*>[\s\S]*?<\/w:del>/g, "").replace(/<w:txbxContent>[\s\S]*?<\/w:txbxContent>/g, "");
  // Tables hold forms and examples, not the text whose look is described. Innermost first, for nested tables.
  for (let last = ""; last !== body; ) {
    last = body;
    body = body.replace(/<w:tbl>(?:(?!<w:tbl>)[\s\S])*?<\/w:tbl>/g, "");
  }

  interface Section {
    props: string;
    length: number;
    font: Votes<string>;
    size: Votes<number>;
    line: Votes<number | null>;
  }
  const open = (): Section => ({ props: "", length: 0, font: new Votes(), size: new Votes(), line: new Votes() });
  const sections: Section[] = [];
  let section = open();
  for (const [block] of body.matchAll(new RegExp(`${PARAGRAPH.source}|<w:sectPr(?=[\\s>])[\\s\\S]*?<\\/w:sectPr>`, "g"))) {
    const text = textOf(block).trim();
    if (!block.startsWith("<w:sectPr") && text.length >= BODY_LENGTH) {
      section.length += text.length;
      // No spacing anywhere is Word's own single line.
      const line = styles.find([paragraphProps(block)], block, lineOf);
      section.line.add(line === undefined ? 1 : line, text.length);
      for (const [run] of block.matchAll(/<w:r(?=[\s>])[^>]*>[\s\S]*?<\/w:r>/g)) {
        const weight = textOf(run).length;
        if (!weight) continue;
        const own = [element(run, "rPr") ?? ""];
        const font = styles.find(own, block, styles.font);
        const size = styles.find(own, block, sizeOf);
        if (font) section.font.add(font, weight);
        if (size) section.size.add(size, weight);
      }
    }
    const props = element(block, "sectPr");
    if (props) {
      sections.push({ ...section, props });
      section = open();
    }
  }
  const chosen = sections.reduce((best, s, i) => (s.length > sections[best].length ? i : best), 0);
  const it = sections[chosen];
  if (!it?.length) throw new DocxLayoutError("no-text");

  // A section without its own header or footer shows the one before it.
  const running = async (kind: "header" | "footer") => {
    for (let i = chosen; i >= 0; i--) {
      const ref = [...sections[i].props.matchAll(new RegExp(`<w:${kind}Reference\\s[^>]*>`, "g"))]
        .map((m) => m[0])
        .find((r) => (attr(r, "type") ?? "default") === "default");
      const target = ref && rels.get(/\br:id="([^"]*)"/.exec(ref)?.[1]);
      if (target) return part(target.startsWith("/") ? target.slice(1) : `word/${target}`);
    }
    return "";
  };
  const header = await running("header");
  const footer = await running("footer");
  // The words of the header, without the page number and its field.
  const words = paragraphs(header)
    .filter((p) => !PAGE.test(fieldCode(p)))
    .map(textOf)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const margins = element(it.props, "pgMar") ?? "";
  const cm = (side: string, extra = 0) => {
    const twips = Number(attr(margins, side));
    return Number.isFinite(twips) ? Math.round(((Math.abs(twips) + extra) / 567) * 10) / 10 : null;
  };
  return {
    font: it.font.top() ?? null,
    size: it.size.top() ?? null,
    line: it.line.top() ?? null,
    top: cm("top"),
    bottom: cm("bottom"),
    left: cm("left", Number(attr(margins, "gutter")) || 0),
    right: cm("right"),
    pageNumber: pageNumber("bottom", footer, styles) ?? pageNumber("top", header, styles),
    header: /\bSTYLEREF\b/.test(fieldCode(header)) ? { kind: "chapter" } : words ? { kind: "text", text: words.slice(0, MAX_HEADER_TEXT) } : { kind: "none" },
  };
}

/* ═══════════════ The report's layout ═══════════════ */

export const REPORT_FONTS = ["Times New Roman", "Arial"] as const;
export type ReportFont = (typeof REPORT_FONTS)[number];
/** The running header: the current chapter's name, the report's title, or nothing. */
export type ReportHeader = "chapter" | "title" | "none";

/** The `layout` of a report's header, with its keys as written there (`page_number`). */
export interface ReportLayout {
  font: ReportFont;
  size: number;
  line: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  page_number: PageNumber;
  header: ReportHeader;
}

export const STANDARD_LAYOUT: Readonly<ReportLayout> = {
  font: "Times New Roman",
  size: 13,
  line: 1.5,
  top: 2.5,
  bottom: 2.5,
  left: 3,
  right: 2,
  page_number: "bottom-center",
  header: "chapter",
};

/** What the report offers: [min, max] inclusive. */
export const LAYOUT_LIMITS = { size: [12, 14], line: [1, 2], margin: [1, 5] } as const;

export type LayoutField = "font" | "size" | "line" | "top" | "bottom" | "left" | "right" | "page_number";

/** A value the report doesn't take from the file as read: `read` null when it couldn't be read, else the file's value. */
export interface LayoutNote {
  field: LayoutField;
  read: string | number | null;
  used: string | number;
}

export interface SampleReading {
  layout: ReportLayout;
  /** In field order; empty when every value was read and is offered. */
  notes: LayoutNote[];
  /** The header's fixed text, shown so the student chooses chapter, title or none; `layout.header` starts as standard. */
  headerText: string | null;
}

const clamp = (n: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, n));

/**
 * The report layout a sample gives: what was read and is offered is taken; what wasn't read keeps the standard value;
 * a value outside what the report offers becomes the nearest one offered (a font not offered, the standard font). Every
 * value not taken as read is named in `notes` with the value used, so the page can say so.
 */
export function layoutFromSample(sample: SampleLayout): SampleReading {
  const layout: ReportLayout = { ...STANDARD_LAYOUT };
  const notes: LayoutNote[] = [];
  const take = <K extends LayoutField>(field: K, read: string | number | null, used: ReportLayout[K] | null) => {
    if (read !== null && used !== null && used === read) {
      layout[field] = used;
      return;
    }
    if (used !== null) layout[field] = used;
    notes.push({ field, read, used: layout[field] });
  };

  const font = sample.font === null ? null : (REPORT_FONTS.find((f) => f.toLowerCase() === sample.font!.trim().toLowerCase()) ?? null);
  take("font", font ?? sample.font, font);
  take("size", sample.size, sample.size === null ? null : clamp(sample.size, LAYOUT_LIMITS.size));
  take("line", sample.line, sample.line === null ? null : clamp(sample.line, LAYOUT_LIMITS.line));
  for (const side of ["top", "bottom", "left", "right"] as const) take(side, sample[side], sample[side] === null ? null : clamp(sample[side]!, LAYOUT_LIMITS.margin));
  take("page_number", sample.pageNumber, sample.pageNumber);

  if (sample.header.kind !== "text") layout.header = sample.header.kind;
  return { layout, notes, headerText: sample.header.kind === "text" ? sample.header.text : null };
}

/* ═══════════════ Picking ═══════════════ */

const STALE = { stale: true } as const;

/**
 * Wraps a read so only the latest call is delivered: picking another file while an earlier, slower one is still being
 * read resolves the earlier call `stale` (its result or error is dropped), so it can never overwrite the newer one.
 */
export function latestOnly<A, R>(read: (arg: A) => Promise<R>): (arg: A) => Promise<typeof STALE | { stale: false; result: R }> {
  let last = 0;
  return async (arg) => {
    const mine = ++last;
    try {
      const result = await read(arg);
      return mine === last ? { stale: false, result } : STALE;
    } catch (error) {
      if (mine !== last) return STALE;
      throw error;
    }
  };
}

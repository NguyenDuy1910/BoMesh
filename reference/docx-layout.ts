/**
 * The page layout of a department's sample .docx, read in the browser: nothing is uploaded.
 *
 * Samples are often formatted by hand instead of through styles, so every value is the effective one (run, paragraph,
 * style chain, document defaults) and the one covering the most body text wins. What can't be read is `null`, never a
 * guess: the page says so and keeps the standard value.
 *
 * Reference implementation. Like `lib/xlsx.ts` it reads the XML with small regexes, so it also runs in Node tests.
 */

export interface ZipMember {
  path: string;
  size: number;
  read: () => Promise<Blob>;
}

export type PageNumber = "bottom-center" | "bottom-right" | "top-center" | "top-right";

export interface SampleLayout {
  font: string | null;
  size: number | null;
  /** Multiple of a single line; null for an exact height, which the report layout doesn't have. */
  line: number | null;
  top: number | null;
  bottom: number | null;
  left: number | null;
  right: number | null;
  pageNumber: PageNumber | null;
  /** `text` is a fixed line the report can't take over by itself: the student chooses. */
  header: { kind: "chapter" | "none" } | { kind: "text"; text: string };
}

export class DocxLayoutError extends Error {
  readonly reason: "not-docx" | "too-large" | "no-text";
  constructor(reason: "not-docx" | "too-large" | "no-text") {
    super(reason);
    this.reason = reason;
  }
}

const MAX_PART = 20 * 1024 * 1024;
/** Headings, captions and cover lines are shorter than this; body paragraphs are not. */
const BODY_LENGTH = 60;

const attr = (xml: string, name: string) => new RegExp(`\\bw:${name}="([^"]*)"`).exec(xml)?.[1];
const element = (xml: string, name: string) => new RegExp(`<w:${name}(?=[\\s/>])[^>]*?(?:/>|>[\\s\\S]*?</w:${name}>)`).exec(xml)?.[0];
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const textOf = (xml: string) => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => decode(m[1])).join("");
const fieldCode = (xml: string) => [...xml.matchAll(/<w:instrText[^>]*>([^<]*)<|<w:fldSimple[^>]*?\bw:instr="([^"]*)"/g)].map((m) => m[1] ?? m[2]).join(" ");
const PAGE = /(?:^|\s)PAGE(?=\s|$|\\)/;

interface Style {
  xml: string;
  base?: string;
}

/** Style and default lookup: the nearest definition wins. */
class Styles {
  private readonly byId = new Map<string, Style>();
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

  find<T>(own: readonly string[], paragraph: string, read: (xml: string) => T | undefined): T | undefined {
    for (const xml of own) {
      const value = read(xml);
      if (value !== undefined) return value;
    }
    const seen = new Set<string>();
    let id = attr(element(paragraph, "pStyle") ?? "", "val") ?? this.normal;
    while (id && !seen.has(id)) {
      seen.add(id);
      const style = this.byId.get(id);
      if (!style) break;
      const value = read(style.xml);
      if (value !== undefined) return value;
      id = style.base;
    }
    return read(this.defaults);
  }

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
/** Paragraph properties without the run properties of the paragraph mark. */
const paragraphProps = (p: string) => (element(p, "pPr") ?? "").replace(/<w:rPr>[\s\S]*?<\/w:rPr>/, "");

class Votes<T> {
  private readonly count = new Map<T, number>();
  add(value: T, weight: number) {
    this.count.set(value, (this.count.get(value) ?? 0) + weight);
  }
  top(): T | undefined {
    return [...this.count].sort((a, b) => b[1] - a[1])[0]?.[0];
  }
}

function pageNumber(edge: "top" | "bottom", xml: string, styles: Styles): PageNumber | null {
  const p = [...xml.matchAll(/<w:p(?=[\s>])[^>]*>[\s\S]*?<\/w:p>/g)].map((m) => m[0]).find((x) => PAGE.test(fieldCode(x)));
  if (!p) return null;
  const props = paragraphProps(p);
  const frame = element(props, "framePr");
  // A number placed with tabs: Word's header and footer styles have a center tab and a right tab.
  const before = p.slice(props.length ? p.indexOf("</w:pPr>") : 0).split(/<w:instrText|<w:fldSimple/)[0];
  const tabs = [...before.matchAll(/<w:tab\/>/g)].length;
  const align =
    (frame && attr(frame, "xAlign")) ??
    (tabs === 1 ? "center" : tabs > 1 ? "right" : styles.find([props], p, (x) => attr(element(x, "jc") ?? "", "val")));
  if (align === "center") return `${edge}-center`;
  if (align === "right" || align === "end") return `${edge}-right`;
  return null;
}

/** Reads the layout. Throws `DocxLayoutError` when the file isn't a Word document or has no body text. */
export async function readSampleLayout(members: readonly ZipMember[]): Promise<SampleLayout> {
  const part = async (path: string) => {
    const member = members.find((m) => m.path === path);
    if (!member) return "";
    if (member.size > MAX_PART) throw new DocxLayoutError("too-large");
    return (await member.read()).text();
  };
  const main = await part("word/document.xml");
  if (!main) throw new DocxLayoutError("not-docx");
  const styles = new Styles(await part("word/styles.xml"), await part("word/theme/theme1.xml"));
  const rels = new Map([...(await part("word/_rels/document.xml.rels")).matchAll(/<Relationship\s[^>]*>/g)].map(([r]) => [/\bId="([^"]*)"/.exec(r)?.[1], /\bTarget="([^"]*)"/.exec(r)?.[1]]));

  let body = main.replace(/<w:del\s[^>]*>[\s\S]*?<\/w:del>/g, "");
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
  for (const [block] of body.matchAll(/<w:p(?=[\s>])[^>]*>[\s\S]*?<\/w:p>|<w:sectPr(?=[\s>])[\s\S]*?<\/w:sectPr>/g)) {
    const text = textOf(block).trim();
    if (block.startsWith("<w:p") && text.length >= BODY_LENGTH) {
      section.length += text.length;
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
      const ref = [...sections[i].props.matchAll(new RegExp(`<w:${kind}Reference\\s[^>]*>`, "g"))].map((m) => m[0]).find((r) => (attr(r, "type") ?? "default") === "default");
      const target = ref && rels.get(/\br:id="([^"]*)"/.exec(ref)?.[1]);
      if (target) return part(target.startsWith("/") ? target.slice(1) : `word/${target}`);
    }
    return "";
  };
  const header = await running("header");
  const footer = await running("footer");
  // The words of the header, without the page number and its field.
  const words = [...header.matchAll(/<w:p(?=[\s>])[^>]*>[\s\S]*?<\/w:p>/g)].map((m) => m[0]).filter((p) => !PAGE.test(fieldCode(p))).map(textOf).join(" ").trim();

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
    header: /\bSTYLEREF\b/.test(fieldCode(header)) ? { kind: "chapter" } : words ? { kind: "text", text: words.slice(0, 120) } : { kind: "none" },
  };
}

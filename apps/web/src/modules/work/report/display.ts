import { marksOf } from "./model.ts";

/**
 * A block's Markdown as the page shows it: a citation `[@key]` reads `[n]`, a cross-reference `[#name]` reads its
 * label ("Hình 2.1"), a gap keeps its words. Each becomes a Markdown link to a marker address the block renderer turns
 * into the right element, so the Markdown engine (lists, tables, emphasis, formulas) stays the product's own. Code and
 * formulas are left as written (`marksOf` reads prose only). Pure: no React, no I/O.
 */

export const CITE_HREF = "#rp-cite:";
export const CROSS_HREF = "#rp-ref:";
export const GAP_HREF = "#rp-gap";

export interface DisplayContext {
  /** The number a reference prints as, by key (`referenceList`). */
  citationNumbers: ReadonlyMap<string, number>;
  /** Caption label by name (`numberingOf`). */
  captions: ReadonlyMap<string, string>;
}

/** Link text: brackets would end it. */
const label = (text: string) => text.replace(/[\\[\]]/g, "\\$&");

export function displayMarkdown(text: string, ctx: DisplayContext): string {
  let out = "";
  let from = 0;
  for (const mark of marksOf(text)) {
    const written = mark.kind === "gap" ? mark.value : `[${mark.kind === "citation" ? "@" : "#"}${mark.value}]`;
    out += text.slice(from, mark.start);
    if (mark.kind === "gap") out += `[${label(written)}](${GAP_HREF})`;
    else if (mark.kind === "citation") {
      const n = ctx.citationNumbers.get(mark.value);
      out += `[${label(n ? `[${n}]` : "[?]")}](${CITE_HREF}${encodeURIComponent(mark.value)})`;
    } else out += `[${label(ctx.captions.get(mark.value) ?? `[#${mark.value}]`)}](${CROSS_HREF}${encodeURIComponent(mark.value)})`;
    from = mark.start + written.length;
  }
  return out + text.slice(from);
}

/** What a marker address stands for; null for an ordinary link. */
export function markerOf(href: string | undefined): { kind: "citation" | "crossref"; value: string } | { kind: "gap" } | null {
  if (!href) return null;
  if (href === GAP_HREF) return { kind: "gap" };
  const prefix = href.startsWith(CITE_HREF) ? CITE_HREF : href.startsWith(CROSS_HREF) ? CROSS_HREF : null;
  if (!prefix) return null;
  let value = href.slice(prefix.length);
  try {
    value = decodeURIComponent(value);
  } catch {
    /* a key that is not an encoded address is shown as written */
  }
  return { kind: prefix === CITE_HREF ? "citation" : "crossref", value };
}

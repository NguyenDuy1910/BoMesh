/**
 * Citation markers and the sources of a stored answer (`Message.citations`, conversation_loop.md
 * "Citations in an answer").
 *
 * The backend replaces its internal `[[cite:ref_1]]` with the reader-facing `[1]` at the exact position the model
 * placed it, so a marker arrives as ordinary text: {@link rehypeCitationMarkers} finds it after Markdown is parsed,
 * which keeps a chip inside whatever inline context it belongs to (a list item, a bold run, a heading).
 *
 * One number per document, but each marker stands for the passages cited at it: the stream's annotations and the
 * stored `Citation.markers` say where each citation's markers are, so {@link markedText} gives every such marker its
 * own token (`CITATION_MARK` around k, its index in the answer's markers) and the chip opens what was cited there. A
 * `[n]` no citation stands behind stays the reader's text.
 *
 * Answers stored before markers were kept: the server lists the cited references once each, in first-use order, and
 * the text carries one `[n]` per *document* in that same order — so grouping the references by document numbers them.
 * Answers saved before per-document numbering used one number per citation: when the text has as many distinct
 * markers as citations but fewer documents, each old number resolves to its citation's document (an alias).
 * Citations the reader can no longer open (`available: false`, nothing else set but `markers`) keep their number but
 * no document.
 *
 * Pure and dependency-free so it runs under `node --test`.
 */

import { referenceOf, samePassage, type ReferenceFields } from "../knowledge/content/reference.ts";
import { CITATION_MARK } from "./streaming-markdown.ts";
import { utf16Offsets, type AnswerMarker, type AnswerSource } from "./turn.ts";

/** openapi `Citation` (Message.citations). */
export interface StoredCitation extends ReferenceFields {
  displayName?: string;
  available: boolean;
  /** The cited document has a newer revision than the answer (computed on read). */
  outdated?: boolean;
  /** That newer revision's create time. */
  updateTime?: string;
  /** Code-point offsets in the answer text of the `[n]` markers this citation is attached to. */
  markers?: readonly number[];
}

const [OPEN, CLOSE] = CITATION_MARK;
/** A marker as written (`[3]`), or as {@link markedText} numbers it (`CITATION_MARK` around its index). */
const MARKER_PATTERN = new RegExp(`\\[(\\d{1,3})\\]|${OPEN}(\\d{1,4})${CLOSE}`, "g");
const NUMBER_PATTERN = /\[(\d{1,3})\]/g;
/** An OpenAI model's own marker, kept in the text of answers stored before the backend read it (`citation_stream.py`). */
const NATIVE_PATTERN = / ?\uE200[^\uE201\n]*\uE201/g;

/** Elements whose text is literal and must never become a citation chip. */
const OPAQUE_ELEMENTS = new Set(["code", "pre", "a", "cite"]);

/** The element a marker becomes; `components.cite` renders it. */
export const CITATION_ELEMENT = "cite";

/** The citation number's two spellings: hast camel-cases a data attribute, the JSX runtime hands a component the
 *  hyphenated DOM name. */
export const CITATION_NUMBER_PROPERTY = "dataCitationNumber";
export const CITATION_NUMBER_PROP = "data-citation-number";
/** Same, for a marker's index in the answer's markers. */
export const CITATION_MARKER_PROPERTY = "dataCitationMarker";
export const CITATION_MARKER_PROP = "data-citation-marker";

export type CitationSegment =
  | { type: "text"; value: string }
  /** `number`: a marker as written (`[3]`); `marker`: one standing for its own citations (its index). */
  | { type: "citation"; number?: number; marker?: number; value: string };

/** One text run's literal and citation parts, in order. Numbers are not validated: an answer's own sources decide
 *  which resolve, and an unresolved one falls back to its literal text. */
export function splitCitationMarkers(text: string): CitationSegment[] {
  const segments: CitationSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(MARKER_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) segments.push({ type: "text", value: text.slice(lastIndex, index) });
    segments.push(match[1] !== undefined ? { type: "citation", number: Number(match[1]), value: match[0] } : { type: "citation", marker: Number(match[2]), value: "" });
    lastIndex = index + match[0].length;
  }
  if (!segments.length) return [{ type: "text", value: text }];
  if (lastIndex < text.length) segments.push({ type: "text", value: text.slice(lastIndex) });
  return segments;
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** Rehype plugin turning `[n]` text and marker tokens into citation elements. Stateless, so the plugin list stays one
 *  constant and a piece is never re-parsed for it; which ones resolve is decided by the renderer from React context. */
export function rehypeCitationMarkers() {
  return (tree: HastNode) => markCitations(tree);
}

function markCitations(node: HastNode): void {
  const children = node.children;
  if (!children?.length || (node.tagName && OPAQUE_ELEMENTS.has(node.tagName))) return;
  let replaced: HastNode[] | undefined;
  for (const child of children) {
    if (child.type === "element") {
      markCitations(child);
      continue;
    }
    if (child.type !== "text" || typeof child.value !== "string" || !(child.value.includes("[") || child.value.includes(OPEN))) continue;
    const segments = splitCitationMarkers(child.value);
    if (segments.length === 1 && segments[0]!.type === "text") continue;
    replaced ??= children.slice();
    replaced.splice(
      replaced.indexOf(child),
      1,
      ...segments.map((segment) =>
        segment.type === "text"
          ? { type: "text", value: segment.value }
          : {
              type: "element",
              tagName: CITATION_ELEMENT,
              properties: segment.marker !== undefined ? { [CITATION_MARKER_PROPERTY]: String(segment.marker) } : { [CITATION_NUMBER_PROPERTY]: String(segment.number) },
              children: [{ type: "text", value: segment.value }],
            },
      ),
    );
  }
  if (replaced) node.children = replaced;
}

/**
 * `text` with each of `markers` (its `[n]` at `at`) replaced by its own token, so the chip it becomes knows which
 * citations stand behind it. Same length for the first ten markers; nothing else changes.
 */
export function markedText(text: string, markers: readonly AnswerMarker[]): string {
  let out = "";
  let last = 0;
  markers.forEach((marker, k) => {
    const written = `[${marker.n}]`;
    if (marker.at < last || !text.startsWith(written, marker.at)) return;
    out += `${text.slice(last, marker.at).replace(NATIVE_PATTERN, "")}${OPEN}${k}${CLOSE}`;
    last = marker.at + written.length;
  });
  return out + text.slice(last).replace(NATIVE_PATTERN, "");
}

/** Distinct `[n]` numbers in the text, in order of first appearance. */
export function markerNumbers(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(NUMBER_PATTERN)) {
    const n = Number(m[1]);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** The marker numbers each citation's markers show, read from the text itself (`[n]` at each offset). */
function markedCitations(text: string, citations: readonly StoredCitation[]): { citation: StoredCitation; at: number; n: number }[] {
  const out: { citation: StoredCitation; at: number; n: number }[] = [];
  for (const citation of citations) {
    const points = citation.markers ?? [];
    utf16Offsets(text, points).forEach((at) => {
      const n = /^\[(\d{1,3})\]/.exec(text.slice(at, at + 5))?.[1];
      if (n !== undefined) out.push({ citation, at, n: Number(n) });
    });
  }
  return out;
}

export function sourcesFromCitations(text: string, citations: readonly StoredCitation[]): AnswerSource[] {
  if (citations.some((c) => c.markers?.length)) {
    // Each citation knows its markers: a source is a number of the text, with the citations shown under it.
    const byNumber = new Map<number, AnswerSource>();
    for (const { citation: c, n } of markedCitations(text, citations)) {
      let source = byNumber.get(n);
      if (!source) byNumber.set(n, (source = { n, item: "", title: "", references: [], available: false }));
      if (!c.available) continue;
      source.available = true;
      source.item ||= c.item ?? "";
      source.title ||= c.displayName ?? "";
      if (c.outdated) Object.assign(source, { outdated: true, updateTime: c.updateTime });
      const reference = referenceOf(c);
      if (reference && !source.references.some((r) => samePassage(r, reference))) source.references.push(reference);
    }
    return [...byNumber.values()].sort((a, b) => a.n - b.n);
  }
  // One entry per citation, then one group per document (unavailable ones stay separate).
  const groups: AnswerSource[] = [];
  const groupOf: AnswerSource[] = [];
  for (const c of citations) {
    let group = c.available && c.item ? groups.find((g) => g.item === c.item) : undefined;
    if (!group) {
      group = { n: groups.length + 1, item: c.available ? c.item ?? "" : "", title: c.displayName ?? "", references: [], available: c.available };
      groups.push(group);
    }
    if (c.available && c.outdated) {
      group.outdated = true;
      group.updateTime = c.updateTime;
    }
    const reference = c.available ? referenceOf(c) : null;
    if (reference && !group.references.some((r) => samePassage(r, reference))) group.references.push(reference);
    groupOf.push(group);
  }
  const markers = markerNumbers(text);
  const perCitation = groups.length < citations.length && markers.length > groups.length && Math.max(0, ...markers) <= citations.length;
  if (perCitation) {
    // Each old number is its citation's position; a document answers to all of them.
    for (const group of groups) group.n = 0;
    citations.forEach((_, i) => {
      const group = groupOf[i]!;
      if (!group.n) group.n = i + 1;
      else group.aliases = [...(group.aliases ?? []), i + 1];
    });
  }
  return groups;
}

/** The markers of a stored answer, in text order: each `[n]` a citation names (`Citation.markers`), with the
 *  references cited at it. Empty for answers stored before markers were kept. */
export function markersFromCitations(text: string, citations: readonly StoredCitation[]): AnswerMarker[] {
  const byAt = new Map<number, AnswerMarker>();
  for (const { citation: c, at, n } of markedCitations(text, citations)) {
    let marker = byAt.get(at);
    if (!marker) byAt.set(at, (marker = { at, n, references: [], available: false }));
    if (!c.available) continue;
    marker.available = true;
    const reference = referenceOf(c);
    if (reference && !marker.references.some((r) => samePassage(r, reference))) marker.references.push(reference);
  }
  return [...byAt.values()].sort((a, b) => a.at - b.at);
}

/** Sources the reader can open that changed after the answer was written, most recent change first (preview `changedSources`). */
export function changedSources(sources: readonly AnswerSource[]): AnswerSource[] {
  return sources.filter((s) => s.available && s.outdated).sort((a, b) => (b.updateTime ?? "").localeCompare(a.updateTime ?? ""));
}

export type Freshness =
  /** The latest attempt relies on sources that changed: offer Update answer. */
  | { kind: "outdated"; changed: AnswerSource[] }
  /** An earlier attempt, written before its sources changed: offer the latest. */
  | { kind: "earlier" }
  /** The latest attempt replaced one whose sources had changed: name what it was updated from. */
  | { kind: "updated"; from: AnswerSource }
  | null;

/**
 * What to say above the shown attempt of an answer (preview `freshnessHtml`). `attempts` are oldest first, the last one is
 * the latest; only a settled latest attempt is ever offered an update.
 */
export function answerFreshness(attempts: readonly { sources: readonly AnswerSource[]; state: string }[], index: number): Freshness {
  const last = attempts.length - 1;
  const shown = attempts[index];
  if (!shown) return null;
  if (index < last) return changedSources(shown.sources).length ? { kind: "earlier" } : null;
  if (shown.state !== "COMPLETED") return null;
  const changed = changedSources(shown.sources);
  if (changed.length) return { kind: "outdated", changed };
  const before = last > 0 ? changedSources(attempts[last - 1]!.sources) : [];
  return before.length ? { kind: "updated", from: before[0]! } : null;
}

/** Number → source, aliases included. */
export function sourceLookup(sources: readonly AnswerSource[]): Map<number, AnswerSource> {
  const map = new Map<number, AnswerSource>();
  for (const s of sources) {
    map.set(s.n, s);
    for (const a of s.aliases ?? []) map.set(a, s);
  }
  return map;
}

/** A short conversation title from the first question (preview `makeTitle`). */
export function makeTitle(question: string): string {
  const words = question.replace(/\s+/g, " ").trim().split(" ");
  let title = words.slice(0, 6).join(" ").replace(/[?.!,:;]+$/, "");
  if (words.length > 6) title += "…";
  return title.charAt(0).toUpperCase() + title.slice(1);
}

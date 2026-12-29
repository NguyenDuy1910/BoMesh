
import { CircleDashedIcon, ClockIcon, type IconComponent, NoteIcon, TagIcon, UserIcon } from "@/components/ui/icons";
import { curationCoreText } from "@/i18n/messages/curation-core";
import { textOf } from "@/lib/i18n";
import type { Concept, Item } from "@/modules/knowledge/api";
import { fold, type Resource } from "@/modules/knowledge/model";
import {
  classSchemes,
  conceptLabel,
  conceptsOf,
  descendantsOf,
  normLabel,
  resourceKey,
  schemeOfConcept,
  topConcepts,
  type Taxonomy,
} from "@/modules/knowledge/taxonomy";

import { liveEntries, liveRecord } from "./liveText";
import type { ConceptChange, ConceptLabel, ConceptReclassification, ConceptSchemeViolation, ConceptSchemeWarning, SharedLabel } from "./taxonomyApi";

/**
 * Knowledge Studio → Documents → Issues and Quality (preview `features/governance.js`), and Classification's pure
 * helpers (preview `features/masterdata.js`): signals over the API. Scope = published documents in shared collections
 * the caller can edit (the server filters in `./docFilter`).
 */

const issues = (item: Item) => item.document?.qualityIssues ?? [];
const hasIssue = (item: Item, kind: string) => issues(item).some((i) => i.kind === kind);

/* ═══════════════ Re-verification due ═══════════════ */

/** A document that changed at its source is a publishing state (Documents → Issues), not a trust check. */
export type ReasonKey = "expired" | "never";

/** The label reads the active language at each access (`./liveText`). */
export const REASONS: Readonly<Record<ReasonKey, { label: string; icon: IconComponent; rank: number }>> = liveEntries(
  { expired: { icon: ClockIcon, rank: 0 }, never: { icon: CircleDashedIcon, rank: 1 } },
  ["label"],
  (k) => ({ label: textOf(curationCoreText).reasons[k] }),
);

export interface ReviewEntry {
  r: Resource;
  reason: ReasonKey;
  note: string;
  /** Next review time (ms) when known. */
  due: number | null;
}

/** Why a document needs its owner to re-verify it, else null. */
export function reviewEntry(r: Resource): ReviewEntry | null {
  const doc = r.item.document;
  if (doc?.indexingState === "OUTDATED" || hasIssue(r.item, "CHANGED_AT_SOURCE")) return null;
  const dueIso = doc?.verification?.nextReviewTime;
  const due = dueIso ? Date.parse(dueIso) : null;
  if (r.trust.state === "review" || hasIssue(r.item, "REVIEW_DUE")) return { r, reason: "expired", note: r.trust.note, due };
  if (r.trust.state === "unverified" && doc?.indexingState === "SUCCEEDED") return { r, reason: "never", note: r.trust.note, due: null };
  return null;
}

export function reviewEntries(pool: readonly Resource[]): ReviewEntry[] {
  return pool
    .map(reviewEntry)
    .filter((x): x is ReviewEntry => !!x)
    .sort((a, b) => REASONS[a.reason].rank - REASONS[b.reason].rank || (a.due ?? 9e15) - (b.due ?? 9e15) || a.r.title.localeCompare(b.r.title));
}

/* ═══════════════ Missing details ═══════════════ */

export type GapKey = "concept" | "owner" | "summary";

/** The label reads the active language at each access (`./liveText`); the empty state names what's missing. */
export const GAPS: Readonly<Record<GapKey, { label: string; icon: IconComponent }>> = liveEntries(
  { concept: { icon: TagIcon }, owner: { icon: UserIcon }, summary: { icon: NoteIcon } },
  ["label"],
  (k) => ({ label: textOf(curationCoreText).gaps[k] }),
);

export const GAP_KEYS = Object.keys(GAPS) as GapKey[];

export interface DetailEntry {
  r: Resource;
  gaps: GapKey[];
}

/** Classification schemes that require a label (`cardinality.min` > 0). */
export const requiredSchemes = (t: Taxonomy) => classSchemes(t).filter((s) => (s.cardinality?.min ?? 0) > 0);

/** The names of the schemes that require a label: Missing details' server filter (`conceptGap`). */
export const requiredSchemeNames = (t: Taxonomy): string[] => requiredSchemes(t).map((s) => s.name ?? "");

/** What a document lacks (preview `metadataGaps`): a classification (nothing accepted, or nothing accepted in a scheme
 *  that requires a label), an owner, a summary. */
export function gapsOf(r: Resource, t: Taxonomy): GapKey[] {
  const out: GapKey[] = [];
  const mine = new Set(r.concepts.map(schemeOfConcept));
  if (!mine.size || requiredSchemes(t).some((s) => !mine.has(s.name ?? ""))) out.push("concept");
  if (!r.owner) out.push("owner");
  if (!r.summary.trim()) out.push("summary");
  return out;
}

export const detailEntries = (pool: readonly Resource[], t: Taxonomy): DetailEntry[] => pool.map((r) => ({ r, gaps: gapsOf(r, t) })).filter((x) => x.gaps.length);

/** Case/diacritics-insensitive substring match over several fields. */
export function matches(q: string, ...fields: (string | undefined | null)[]): boolean {
  const needle = fold(q.trim());
  return !needle || fields.some((f) => !!f && fold(f).includes(needle));
}

/* ═══════════════ Classification (Studio › Classification) ═══════════════ */

/** Collapses whitespace in a typed name or label. */
export const cleanLabel = (s: string) => s.trim().replace(/\s+/g, " ");

/** A concept ID (`conceptId`, skos:notation): lower-case letters, digits and hyphens, starting with a letter. */
export const NOTATION_RE = /^[a-z][a-z0-9-]{0,62}$/;

/** A notation made from a name (preview `newNotation`), unique among `taken`. */
export function newNotation(name: string, taken: ReadonlySet<string>): string {
  const base = (fold(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "concept").replace(/^[^a-z]+/, "c-").slice(0, 56);
  let n = base;
  for (let i = 2; taken.has(n); i++) n = `${base}-${i}`;
  return n;
}

/** Every notation a scheme's concepts hold (retired ones included: notations are never reused). */
export const schemeNotations = (t: Taxonomy, scheme: string): Set<string> => new Set(conceptsOf(t, scheme, { deprecated: true }).map((c) => resourceKey(c.name)));

/** The concept of `scheme` (other than `except`) whose preferred label is `name`, compared as the backend does. */
export function nameClash(t: Taxonomy, scheme: string, name: string, except = ""): Concept | undefined {
  const k = normLabel(name);
  return conceptsOf(t, scheme).find((c) => c.name !== except && (c.prefLabels ?? []).some((l) => normLabel(l.text) === k));
}

/** A label's field on Concept, by kind. */
export const LABEL_FIELD = { PREF: "prefLabels", ALT: "altLabels", HIDDEN: "hiddenLabels" } as const;
export type LabelKind = keyof typeof LABEL_FIELD;
export const LABEL_KIND_TEXT: Readonly<Record<LabelKind, string>> = liveRecord(["PREF", "ALT", "HIDDEN"], (k) => textOf(curationCoreText).labelKind[k]);

/** `labels` without the one `{languageCode, text}`. */
export const withoutLabel = (labels: readonly ConceptLabel[] | undefined, languageCode: string, text: string): ConceptLabel[] =>
  (labels ?? []).filter((l) => !(l.languageCode === languageCode && normLabel(l.text) === normLabel(text)));

/** Related concepts both ways (the relation is stored once per pair). */
export function relatedOf(t: Taxonomy, c: Concept): string[] {
  const name = c.name ?? "";
  const back = conceptsOf(t, schemeOfConcept(name))
    .filter((o) => o.related?.includes(name))
    .map((o) => o.name ?? "");
  return [...new Set([...(c.related ?? []), ...back])].filter((r) => t.byName.has(r));
}

/** Levels from the top through the longest same-scheme path (a top concept is 1). */
export function depthOf(t: Taxonomy, name: string, seen: ReadonlySet<string> = new Set()): number {
  const c = t.byName.get(name);
  if (!c || seen.has(name)) return 0;
  const next = new Set(seen).add(name);
  const ps = (c.broader ?? []).filter((b) => t.byName.has(b));
  return 1 + (ps.length ? Math.max(...ps.map((p) => depthOf(t, p, next))) : 0);
}

/** Labels shared within `scheme`'s working copy (W1, a warning with fixes) and with other schemes (W2, informational). */
export function sharedLabelsOf(shared: readonly SharedLabel[], scheme: string): { within: SharedLabel[]; across: SharedLabel[] } {
  const inScheme = (l: SharedLabel) => (l.concepts ?? []).some((c) => (c.scheme || schemeOfConcept(c.concept ?? "")) === scheme);
  return { within: shared.filter((l) => !l.crossScheme && inScheme(l)), across: shared.filter((l) => l.crossScheme && inScheme(l)) };
}

/* ── Publish and Version history ── */

/** What a working-copy change is called (Publish, Version history; preview `KIND`). */
export function changeKindText(c: ConceptChange): string {
  const t = textOf(curationCoreText).changeKind;
  switch (c.kind) {
    case "ADDED":
      return t.added;
    case "RELABELED":
      return t.relabeled;
    case "REDEFINED":
      return t.redefined;
    case "MOVED":
      return t.moved;
    case "DEPRECATED":
      return (c.replacedBy?.length ?? 0) === 1 ? t.merged : (c.replacedBy?.length ?? 0) > 1 ? t.split : t.retired;
    case "THRESHOLDS":
      return t.thresholds;
    case "SETTINGS":
      return t.settings;
    default:
      return t.group;
  }
}
export const changeTone = (c: ConceptChange): "success" | "warning" | "default" => (c.kind === "ADDED" ? "success" : c.kind === "DEPRECATED" ? "warning" : "default");

/** A blocking problem, said of its concept (preview `checkScheme` errors). */
export const VIOLATION_TEXT: Readonly<Record<NonNullable<ConceptSchemeViolation["invariant"]>, string>> = liveRecord(
  ["DEFINITION_REQUIRED", "BROADER_CYCLE", "RELATED_IN_HIERARCHY", "MAX_DEPTH", "DEPRECATION", "DISJOINT_LABELS"],
  (k) => textOf(curationCoreText).violation[k],
);

/** Warnings as the Publish dialog lists them: shared labels and missing scope notes gathered into one line each. */
export function warningLines(t: Taxonomy, scheme: string, warnings: readonly ConceptSchemeWarning[]): { text: string; names?: string; conflicts?: boolean }[] {
  const shared = warnings.filter((w) => w.kind === "SHARED_LABEL").length;
  const noScope = [...new Set(warnings.filter((w) => w.kind === "MISSING_SCOPE_NOTE").flatMap((w) => w.concepts ?? []))];
  const tops = warnings.some((w) => w.kind === "TOP_CONCEPT_COUNT") ? topConcepts(t, scheme).length : 0;
  const say = textOf(curationCoreText).warnings;
  return [
    ...(shared ? [{ text: say.sharedLabels(shared), conflicts: true }] : []),
    ...(noScope.length ? [{ text: say.noScope, names: noScope.map((c) => conceptLabel(t, c)).join(", ") }] : []),
    ...(tops ? [{ text: say.topConcepts(tops) }] : []),
  ];
}

/** What publishing does to documents (`reclassification`), in words; one line when nothing is classified again. */
export function impactLines(t: Taxonomy, r: ConceptReclassification | undefined): string[] {
  const name = (c: string | undefined) => `“${conceptLabel(t, c)}”`;
  const names = (cs: readonly string[] | undefined) => (cs ?? []).map((c) => conceptLabel(t, c)).join(", ");
  const say = textOf(curationCoreText).impact;
  const lines = [
    r?.remappedCount ? say.remapped(r.remappedCount) : "",
    ...(r?.rerank ?? []).map((x) => say.rerank({ concept: name(x.concept), among: names(x.among) })),
    ...(r?.rerunParents ?? []).map((x) => say.rerunParent({ parent: name(x.parent), among: names(x.among) })),
    r?.thresholdsChanged ? say.thresholds : "",
  ].filter(Boolean);
  return lines.length ? lines : [say.none];
}

/* ── Suggestions: labels awaiting review ── */

/** One card of Labels awaiting review: documents the classifier suggested `concept` for, without those of its narrower
 *  concepts that have their own card (`except`: the facet counts a concept with everything under it). */
export interface SuggestedGroup {
  concept: string;
  scheme: string;
  /** Documents (exact without `except`; otherwise at least this many). */
  n: number;
  except: string[];
}

/**
 * Cards from the `document.suggestedConcepts` facet (concept → documents, hierarchical), most documents first (preview
 * `pendingByConcept`). A concept whose count is all its narrower cards' documents gets no card of its own.
 */
export function suggestedGroups(t: Taxonomy, counts: ReadonlyMap<string, number>): SuggestedGroup[] {
  const shown = [...counts].filter(([c, n]) => n > 0 && t.byName.has(c)).map(([c]) => c);
  const out: SuggestedGroup[] = [];
  for (const concept of shown) {
    const under = new Set(descendantsOf(t, concept));
    const inner = shown.filter((o) => under.has(o));
    // Only the closest ones: a filter on a concept already covers everything under it.
    const except = inner.filter((o) => !inner.some((p) => p !== o && descendantsOf(t, p).includes(o)));
    const n = (counts.get(concept) ?? 0) - except.reduce((a, o) => a + (counts.get(o) ?? 0), 0);
    if (n > 0) out.push({ concept, scheme: schemeOfConcept(concept), n, except });
  }
  return out.sort((a, b) => b.n - a.n || conceptLabel(t, a.concept).localeCompare(conceptLabel(t, b.concept)));
}

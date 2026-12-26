import { workText } from "@/i18n/messages/work";
import type { Schema } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { textOf } from "@/lib/i18n";

import { kindMeta, type PracticeSetup, type WorkKind, type WorkflowId } from "./kinds";
import type { QuizFormat } from "./quiz";

/**
 * Pure Work model: statuses, summaries, generation instructions, and the
 * Markdown shape the study guide renderer reads (quiz grammar is `./quiz`).
 */

export type Artifact = Schema<"Artifact">;
export type Citation = Schema<"Citation">;
export type ReviewCell = Schema<"EvidenceReviewCell">;
export type ReviewEntry = Schema<"EvidenceReviewOption">;

const tail = (name: string | undefined | null) => (name ?? "").split("/").pop() ?? "";

/* ═══════════════ Status ═══════════════ */

export interface WorkStatus {
  label: string;
  tone: "accent" | "success" | "warning" | "danger" | "default";
  variant?: "soft" | "primary" | "tertiary";
  live?: boolean;
}

/**
 * Preview `statusChip(w)` on the API's `state` and `audience`. Generated work carries no chip; a DRAFT moves
 * Draft (private) → In review (shared with its space); a QUIZ shared with its space is Published for the
 * teaching team, and a staff quiz still private is a Draft. `null` = no chip.
 */
export function workStatus(a: Artifact, { staffQuiz = false }: { staffQuiz?: boolean } = {}): WorkStatus | null {
  const t = textOf(workText).status;
  if (a.state === "GENERATING") return { label: t.generating, tone: "accent", variant: "soft", live: true };
  if (a.state === "FAILED") return { label: t.failed, tone: "danger" };
  const shared = a.audience === "SPACE";
  if (a.kind === "DRAFT") return shared ? { label: t.inReview, tone: "accent" } : { label: t.draft, tone: "default" };
  if (a.kind === "QUIZ" && staffQuiz) return shared ? { label: t.published, tone: "accent" } : { label: t.draft, tone: "default" };
  return null;
}

/** One line for lists (preview `kind.summary`). `kind: false` drops the kind label when a status chip already says it. */
export function workSummary(a: Artifact, { kind = true }: { kind?: boolean } = {}): string {
  const meta = kindMeta(a.kind);
  if (a.kind === "EVIDENCE_REVIEW") {
    const r = a.evidenceReview;
    return textOf(workText).reviewSummary({ sources: r?.options?.length ?? 0, criteria: r?.criteria?.length ?? 0, synthesized: !!r?.synthesis });
  }
  const n = a.sourceItems?.length ?? 0;
  return [kind ? meta.label : "", n ? plural(n, "source") : ""].filter(Boolean).join(" · ");
}

/** Evidence review: the source items that are compared (matrix rows) and those read only for context. */
export function reviewSources(a: Artifact): { compared: string[]; context: string[] } {
  const rows = new Set((a.evidenceReview?.options ?? []).map((o) => o.key));
  const compared: string[] = [];
  const context: string[] = [];
  for (const s of a.sourceItems ?? []) (rows.has(tail(s)) ? compared : context).push(s);
  return { compared, context };
}

/** One count per kind, said the same way in the header and the Sources panel (preview `sourceLine`). */
export function sourceLine(a: Artifact): string {
  if (a.kind === "EVIDENCE_REVIEW") {
    const n = a.evidenceReview?.options?.length ?? 0;
    return textOf(workText).reviewSourceLine(n, reviewSources(a).context.length);
  }
  return plural((a.sourceItems?.length ?? 0) + (a.hiddenSourceCount ?? 0), "source");
}

/* ═══════════════ Evidence review ═══════════════ */

/* Defaults follow the space: research groups and courses compare papers; teams and projects compare options. */
const comparesPapers = (spaceType: string | undefined) => spaceType === "research" || spaceType === "course";
/** The criteria a new review starts with in a space of this type (preview `criteriaFor`). */
export function criteriaFor(spaceType: string | undefined): string[] {
  const c = textOf(workText).criteria;
  return [...(comparesPapers(spaceType) ? c.research : c.option)];
}
/** More criteria to offer (preview `suggestionsFor`). */
export function suggestionsFor(spaceType: string | undefined): string[] {
  const c = textOf(workText).criteria;
  return [...new Set([...(comparesPapers(spaceType) ? c.option : c.research), ...c.more])];
}
/** A comparison stays readable up to this many rows; the New work flow says so before generating. */
export const MAX_REVIEW_SOURCES = 8;

/** A matrix key (1–64 letters, digits, `_` or `-`) from a label, unique among `taken`. */
export function entryKey(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base =
    label
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56) || "c";
  let key = base;
  for (let i = 2; used.has(key); i++) key = `${base}-${i}`;
  return key;
}

/** Criteria entries for labels, in order. */
export function criteriaOf(labels: readonly string[]): ReviewEntry[] {
  const out: ReviewEntry[] = [];
  for (const label of labels) out.push({ key: entryKey(label, out.map((e) => e.key)), displayName: label });
  return out;
}

/** A matrix row per document; the key is the item ID so a row links back to its document. */
export const optionOf = (doc: { name?: string; displayName?: string }): ReviewEntry => ({ key: tail(doc.name), displayName: doc.displayName || textOf(workText).untitled });

/** The document a row stands for, when its key is one of the review's source items. */
export function optionDoc(a: Artifact, key: string): string | null {
  return (a.sourceItems ?? []).find((s) => tail(s) === key) ?? null;
}

export function cellOf(a: Artifact, option: string, criterion: string): ReviewCell | undefined {
  return a.evidenceReview?.cells?.find((c) => c.option === option && c.criterion === criterion);
}

export const reviewGenerating = (a: Artifact) => (a.evidenceReview?.cells ?? []).some((c) => c.state === "GENERATING");

/* ═══════════════ Draft options ═══════════════ */

export type DraftType = "decision" | "proposal" | "litreview" | "announcement" | "email";
/** Draft types in picker order; labels and descriptions are `workText.draftTypes`. */
export const DRAFT_TYPES: readonly DraftType[] = ["decision", "proposal", "litreview", "announcement", "email"];
const isDraftType = (t: string): t is DraftType => (DRAFT_TYPES as readonly string[]).includes(t);
export const draftTypeLabel = (t: string) => textOf(workText).draftTypes[isDraftType(t) ? t : DRAFT_TYPES[0]].label;
/** The noun the generation instructions name a draft type by (`Write a {noun}:`); stable, never the display label, so saved recipes keep parsing. */
const DRAFT_NOUN: Readonly<Record<DraftType, string>> = { decision: "decision record", proposal: "proposal", litreview: "evidence summary", announcement: "announcement", email: "email" };
/** The draft type this device asked for (from the stored recipe's instructions); the API doesn't keep it. */
export function recipeDraftType(artifact: string | undefined): DraftType | undefined {
  const text = artifact ? (loadRecipe(artifact)?.instructions ?? "") : "";
  return DRAFT_TYPES.find((id) => text.startsWith(`Write a ${DRAFT_NOUN[id]}:`));
}
/** Quick "Ask for changes" chips per draft type (preview `drRender`): the person's ask, in the interface language. */
export function draftQuickAsks(type: DraftType | undefined): readonly string[] {
  const q = textOf(workText).quickAsks;
  if (type === "proposal") return [q.shorter, q.moreFormal, q.costBreakdown];
  if (type === "decision") return [q.shorter, q.longer, q.rolloutTimeline];
  if (type === "announcement" || type === "email") return [q.shorter, q.friendlier, q.moreFormal];
  return [q.shorter, q.longer, q.moreFormal];
}
/** Tones and lengths in picker order; labels are `workText.tones` / `workText.lengths`. */
export const TONES = ["formal", "neutral", "friendly"] as const;
export const LENGTHS = ["short", "medium", "long"] as const;
export type Tone = (typeof TONES)[number];
export type Length = (typeof LENGTHS)[number];

/** Default draft type for a space type (preview `defaultType`). */
export function defaultDraftType(spaceType: string | undefined, docNames: readonly string[] = []): DraftType {
  if (docNames.some((n) => /^ADR-\d+/i.test(n))) return "decision";
  if (spaceType === "course") return "announcement";
  if (spaceType === "research" || spaceType === "project") return "litreview";
  return "email";
}

/** Draft options with the preview's defaults filled in (`drOptions`): type from the space/sources, tone from the type. */
export function withDraftDefaults(o: WorkOptions, spaceType: string | undefined, docNames: readonly string[]): WorkOptions {
  const type = o.type ?? defaultDraftType(spaceType, docNames);
  return { ...o, type, tone: o.tone ?? (type === "announcement" || type === "email" ? "neutral" : "formal"), length: o.length ?? "medium" };
}

/* ═══════════════ New-work options → generation instructions ═══════════════ */

export interface WorkOptions {
  /* review */
  criteria?: string[];
  /* draft */
  type?: DraftType;
  tone?: Tone;
  length?: Length;
  /** Review this draft builds on (artifact ID). */
  fromReview?: string;
  /* study guide */
  depth?: "quick" | "full";
  check?: boolean;
  /* quiz (api_design.md, Artifact: the generator reads these as `Questions:` / `Difficulty:` / `Focus:` lines) */
  /** `auto`: no `Questions:` line — the generator writes as many as the documents support. */
  count?: number | "auto";
  mix?: "easy" | "balanced" | "hard";
  focus?: string;
}

/** Instructions the assistant receives with CreateArtifact (`generationInstructions`). */
export function generationInstructions(kind: WorkKind, o: WorkOptions, { staffQuiz = false, extra = "" }: { staffQuiz?: boolean; extra?: string } = {}): string | undefined {
  const lines: string[] = [];
  if (kind === "DRAFT") {
    const type = o.type && isDraftType(o.type) ? o.type : "email";
    lines.push(`Write a ${DRAFT_NOUN[type]}: ${textOf(workText).draftTypes[type].desc}`, `Tone: ${o.tone ?? "formal"}. Length: ${o.length ?? "medium"}.`);
  } else if (kind === "STUDY_GUIDE") {
    const sections = ["## In one paragraph", "## Key terms", ...(o.depth === "quick" ? [] : ["## Worked example"]), ...(o.check === false ? [] : ["## Check yourself"])];
    lines.push(
      o.depth === "quick" ? "A quick summary: a paragraph and the key terms." : "A full guide: summary, key terms and a worked example.",
      `Use exactly these Markdown sections, in order: ${sections.join(", ")}.`,
      o.check === false ? "" : "Under “Check yourself”, a few open questions to test understanding.",
    );
  } else if (kind === "QUIZ") {
    // The server owns the quiz's format and writing rules; it reads only these settings.
    const count = o.count === "auto" ? "" : `Questions: ${o.count ?? (staffQuiz ? 8 : 5)}`;
    lines.push(count, `Difficulty: ${o.mix ?? "balanced"}`, o.focus?.trim() ? `Focus: ${o.focus.trim().replace(/\s+/g, " ")}` : "");
  }
  if (extra) lines.push(extra);
  const text = lines.filter(Boolean).join("\n");
  return text || undefined;
}

/* ═══════════════ Default titles (preview `kind.title(ctx)`) ═══════════════ */

const stripExt = (n: string) => n.replace(/\.[a-z0-9]{1,5}$/i, "");
/** "W3 — Sorting & searching.pdf" → "Sorting & searching". */
function docSubject(name: string) {
  const base = stripExt(name);
  return /^(.{1,16}?)\s+—\s+(.+)$/.exec(base)?.[2] ?? base;
}
function subjectsLine(names: readonly string[]) {
  if (names.length === 1) return docSubject(names[0]);
  const short = names.slice(0, 2).map((n) => docSubject(n).split(" & ")[0].replace(/\s*\(.*?\)\s*/g, " ").trim());
  return short.join(" & ") + (names.length > 2 ? ` +${names.length - 2}` : "");
}

/** `format`: how a private quiz is taken (New chat's Practice): a Mock exam is titled as one. */
export function defaultTitle(
  kind: WorkKind,
  { spaceName, docNames, options, staffQuiz, format }: { spaceName?: string; docNames: readonly string[]; options: WorkOptions; staffQuiz?: boolean; format?: QuizFormat },
): string {
  const titles = textOf(workText).titles;
  if (kind === "EVIDENCE_REVIEW") return spaceName ? titles.review(spaceName) : kindMeta(kind).label;
  if (kind === "DRAFT") return `${draftTypeLabel(options.type ?? "email")}${spaceName ? ` — ${spaceName}` : ""}`;
  if (!docNames.length) return kindMeta(kind).label;
  if (kind === "STUDY_GUIDE") return titles.studyGuide(subjectsLine(docNames));
  if (staffQuiz) return titles.quiz(subjectsLine(docNames));
  return format === "exam" ? titles.mockExam(subjectsLine(docNames)) : titles.practice(subjectsLine(docNames));
}

/* ═══════════════ Retry recipe ═══════════════ */

/**
 * What a generation was started with, kept on this device so "Try again" can
 * start the same work after a failure (`generationInstructions` is input-only).
 */
export interface Recipe {
  kind: WorkKind;
  workflow: WorkflowId;
  title: string;
  /** The generation operation (its `error` explains a failure). */
  operation?: string;
  /** The request lines of the run `operation` is, when it revises existing work (a report's `Write: 3`): what it works on. */
  revise?: string;
  space?: string;
  sources: string[];
  instructions?: string;
  options?: ReviewEntry[];
  criteria?: ReviewEntry[];
  /** Quiz: how it is taken; without it (another device, a shared quiz) the cover lets the person choose. */
  format?: QuizFormat;
  /** Quiz: the Mock exam time limit. */
  minutes?: number;
  /** Quiz: the number of questions asked for, so the cover can say when fewer were written. */
  count?: number;
}

const recipeKey = (artifact: string) => `bomesh.work.recipe.${tail(artifact)}`;
export function saveRecipe(artifact: string, recipe: Recipe) {
  try {
    localStorage.setItem(recipeKey(artifact), JSON.stringify(recipe));
  } catch {
    /* storage full or blocked: Try again falls back to the artifact's own fields */
  }
}
/** The recipe this device kept; a quiz's `format`, `minutes` and `count` are kept only when they are values this code writes. */
export function loadRecipe(artifact: string): Recipe | null {
  try {
    const raw = localStorage.getItem(recipeKey(artifact));
    const recipe = raw ? (JSON.parse(raw) as Recipe | null) : null;
    if (!recipe || typeof recipe !== "object") return null;
    const count = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0;
    const { format, minutes, count: asked, ...rest } = recipe;
    return {
      ...rest,
      ...(format === "practice" || format === "exam" ? { format } : {}),
      ...(count(minutes) ? { minutes } : {}),
      ...(count(asked) ? { count: asked } : {}),
    };
  } catch {
    return null;
  }
}
export function dropRecipe(artifact: string) {
  try {
    localStorage.removeItem(recipeKey(artifact));
  } catch {
    /* ignore */
  }
}

const DIFFICULTIES = ["easy", "balanced", "hard"] as const;
/** The difficulty a quiz was asked for: the `Difficulty:` line `generationInstructions` wrote into its recipe. */
export function recipeDifficulty(recipe: Recipe | null | undefined): (typeof DIFFICULTIES)[number] | undefined {
  const value = /^Difficulty: (\w+)$/m.exec(recipe?.instructions ?? "")?.[1];
  return DIFFICULTIES.find((d) => d === value);
}

/** The recipe to start an artifact again: the stored one, else its own kind, title, space, sources and matrix. */
export function recipeOf(a: Artifact): Recipe {
  const stored = a.name ? loadRecipe(a.name) : null;
  if (stored) return stored;
  const kind = (a.kind === "FILE" || !a.kind ? "DRAFT" : a.kind) as WorkKind;
  return {
    kind,
    workflow: kind,
    title: a.displayName ?? "",
    space: a.space,
    sources: a.sourceItems ?? [],
    options: a.evidenceReview?.options,
    criteria: a.evidenceReview?.criteria,
  };
}

/**
 * A quiz's setup as this device started it, for `practiceHref`: count, format and minutes from the recipe; difficulty and
 * focus read back from its instructions (`generationInstructions` writes them as `Difficulty:` / `Focus:` lines). A quiz
 * whose instructions name no number was made with Auto.
 */
export function practiceSetupOf(recipe: Recipe): PracticeSetup {
  const text = recipe.instructions ?? "";
  const mix = /^Difficulty: (easy|balanced|hard)$/m.exec(text)?.[1] as PracticeSetup["mix"];
  const focus = /^Focus: (.+)$/m.exec(text)?.[1];
  const count = recipe.count ?? (/^Questions: /m.test(text) ? undefined : "auto");
  return { count, mix, format: recipe.format, minutes: recipe.minutes, focus };
}

/** Whether a kept request asks for a report: its instructions hold a `Report:` line (key in any case, as the server reads it). */
export function isReportRecipe(recipe: { kind?: string; instructions?: string } | null | undefined): boolean {
  return recipe?.kind === "DRAFT" && /^report:[ \t]*\S/im.test(recipe.instructions ?? "");
}

/** The questions a quiz asked for: the count this device kept, else the `Questions:` line of its instructions. */
export function askedQuestions(recipe: { count?: number; instructions?: string } | null | undefined): number | undefined {
  if (recipe?.count) return recipe.count;
  const n = Number(/^Questions: (\d+)$/m.exec(recipe?.instructions ?? "")?.[1]);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/* ═══════════════ Markdown text ═══════════════ */

export function wordCount(markdown: string | undefined | null): number {
  return String(markdown ?? "")
    .replace(/[#>*_`|-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
}

/* ── Study guide: one section per heading ── */

export interface GuideSection {
  id: string;
  title: string;
  body: string;
}

/** Splits a guide into its sections: the shallowest heading level used at least twice (a lone `#` title is not a section). */
export function guideSections(markdown: string): GuideSection[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const levels = lines.map((l) => /^(#{1,3})\s+\S/.exec(l)?.[1].length ?? 0).filter(Boolean);
  const level = [1, 2, 3].find((n) => levels.filter((x) => x === n).length > 1) ?? (levels.length ? Math.min(...levels) : 0);
  const out: GuideSection[] = [];
  let cur: GuideSection | null = null;
  for (const line of lines) {
    const m = level ? /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (m && m[1].length === level) {
      cur = { id: `s${out.length + 1}`, title: m[2].replace(/\*\*/g, ""), body: "" };
      out.push(cur);
    } else if (m && m[1].length < level) {
      continue; // the document title above the sections
    } else if (cur) cur.body += `${line}\n`;
    else if (line.trim()) {
      cur = { id: "s0", title: "", body: `${line}\n` };
      out.push(cur);
    }
  }
  return out.map((s) => ({ ...s, body: s.body.trim() })).filter((s) => s.title || s.body);
}

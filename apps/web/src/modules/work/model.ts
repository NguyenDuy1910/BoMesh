import { workText } from "@/i18n/messages/work";
import type { Schema } from "@/lib/api/client";
import { fmtNum, plural } from "@/lib/format";
import { textOf } from "@/lib/i18n";

import type { Standing } from "./attempt";
import { kindMeta, type WorkKind, type WorkflowId } from "./kinds";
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

/**
 * A Work card's one pill (preview `cardStatus`); while generating the card shows its live step instead. Failed; a quiz
 * the viewer takes: where they stand (`standing`, from the attempt kept on this device: `"new"` without one, `null`
 * while a submitted paper waits for its grades); for its space's staff, Draft / Published; a draft In review. Nothing
 * when the state only repeats the kind (a draft's Draft).
 */
export function cardStatus(a: Artifact, { staffQuiz = false, standing = "new" }: { staffQuiz?: boolean; standing?: Standing | "new" | null } = {}): WorkStatus | null {
  if (a.state === "GENERATING") return null;
  if (a.state === "ACTIVE" && a.kind === "QUIZ" && !staffQuiz) {
    const t = textOf(workText).list;
    if (standing === "new") return { label: t.notTaken, tone: "default" };
    if (!standing) return null;
    return standing.taking ? { label: t.atQuestion({ n: standing.at, total: standing.total }), tone: "accent" } : { label: `${fmtNum(standing.correct)}/${fmtNum(standing.total)}`, tone: "success" };
  }
  const s = workStatus(a, { staffQuiz });
  return s && s.label !== kindMeta(a.kind).label ? s : null;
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
/** A comparison stays readable up to this many rows; adding papers to a review says so. */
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
/** Draft types; labels and descriptions are `workText.draftTypes`. */
const DRAFT_TYPES: readonly DraftType[] = ["decision", "proposal", "litreview", "announcement", "email"];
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

/* ═══════════════ Work options → generation instructions ═══════════════ */

type Tone = "formal" | "neutral" | "friendly";
type Length = "short" | "medium" | "long";

export interface WorkOptions {
  /* draft (ReviewView's "Draft from this review") */
  type?: DraftType;
  tone?: Tone;
  length?: Length;
}

/** Instructions the assistant receives with CreateArtifact (`generationInstructions`): a draft's type, tone and length. */
export function generationInstructions(kind: WorkKind, o: WorkOptions, { extra = "" }: { extra?: string } = {}): string | undefined {
  const lines: string[] = [];
  if (kind === "DRAFT") {
    const type = o.type && isDraftType(o.type) ? o.type : "email";
    lines.push(`Write a ${DRAFT_NOUN[type]}: ${textOf(workText).draftTypes[type].desc}`, `Tone: ${o.tone ?? "formal"}. Length: ${o.length ?? "medium"}.`);
  }
  if (extra) lines.push(extra);
  const text = lines.filter(Boolean).join("\n");
  return text || undefined;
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

/** A quiz's setup as this device kept it (a quiz asked for before quizzes were made in conversations): `count`
 *  `auto` when its instructions name no number. */
export interface QuizSetup {
  count?: number | "auto";
  mix?: "easy" | "balanced" | "hard";
  format?: QuizFormat;
  minutes?: number;
  focus?: string;
}

/** A quiz's setup from its kept request: count, format and minutes from the recipe; difficulty and focus read back from
 *  its instructions (the `Difficulty:` / `Focus:` lines). */
export function practiceSetupOf(recipe: Recipe): QuizSetup {
  const text = recipe.instructions ?? "";
  const mix = /^Difficulty: (easy|balanced|hard)$/m.exec(text)?.[1] as QuizSetup["mix"];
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

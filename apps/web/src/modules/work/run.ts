/**
 * Where a generation run is, read from its operation's `progressPercent` (api_design.md, Artifact › Progress) — the
 * preview's `stageOf`. Pure: no React, no I/O.
 *
 * - QUIZ: reading its sources 0–30 (⌊30·n/m⌋ once the n-th of m is read), writing 30–85 (30 + ⌊55·k/q⌋ once k of the
 *   q questions asked are written; without a count it grows with the text), checking every question against its
 *   passage 85–95.
 * - DRAFT, STUDY_GUIDE, FILE: searching the sources until 30, writing 30–85, storing at 95.
 * - EVIDENCE_REVIEW: filling its cells (counted from the cells themselves), then writing the summary.
 *
 * A count is given only when its band gives one: n of m sources while a quiz reads, k of q while it writes (q known
 * only from the request this device kept), cells done of all.
 */

export type RunStageKey = "read" | "search" | "write" | "check" | "save" | "cells" | "summary";

export interface RunStage {
  key: RunStageKey;
  /** The one in progress, 1-based ("2" of "2/3"); set together with `of`. */
  n?: number;
  of?: number;
}

/** What a run of this kind goes through, in order. */
export function runStages(kind: string | undefined): readonly RunStageKey[] {
  if (kind === "QUIZ") return ["read", "write", "check"];
  if (kind === "EVIDENCE_REVIEW") return ["cells", "summary"];
  return ["search", "write", "save"];
}

/** The one in progress of `total`, from the share `done` of a band already passed (0–1). */
function current(done: number, total: number): Pick<RunStage, "n" | "of"> {
  if (!total) return {};
  return { n: Math.min(total, Math.round(done * total) + 1), of: total };
}

/**
 * The stage at `percent` (null: the run's operation isn't known here, so neither is its stage). `sources`: the
 * documents it reads; `questions`: the count a quiz asked for; `cells`: a review's cells done of all.
 */
export function runStage(
  kind: string | undefined,
  percent: number | null | undefined,
  { sources = 0, questions, cells }: { sources?: number; questions?: number; cells?: { done: number; total: number } } = {},
): RunStage | null {
  if (kind === "EVIDENCE_REVIEW") {
    if (cells?.total) return cells.done < cells.total ? { key: "cells", ...current(cells.done / cells.total, cells.total) } : { key: "summary" };
    if (percent == null) return null;
    return { key: percent < 90 ? "cells" : "summary" };
  }
  if (percent == null) return null;
  if (kind === "QUIZ") {
    if (percent < 30) return { key: "read", ...current(percent / 30, sources) };
    if (percent < 85) return { key: "write", ...current((percent - 30) / 55, questions ?? 0) };
    return { key: "check" };
  }
  if (percent < 30) return { key: "search" };
  return { key: percent < 95 ? "write" : "save" };
}

/** The questions a quiz asked for: the count this device kept, else the `Questions:` line of its instructions. */
export function askedQuestions(recipe: { count?: number; instructions?: string } | null | undefined): number | undefined {
  if (recipe?.count) return recipe.count;
  const n = Number(/^Questions: (\d+)$/m.exec(recipe?.instructions ?? "")?.[1]);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

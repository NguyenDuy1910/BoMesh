import { curationCoreText } from "@/i18n/messages/curation-core";
import type { Schema } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";

import type { Item } from "./api";
import type { StateTone } from "./lifecycle";
import { liveEntries, liveRecord } from "./liveText";

/**
 * A document's value assessment (preview `core/lifecycle.js` ASSESS_*, DOCUMENT_LIFECYCLE.md "Value assessment"):
 * what the analysis says it is worth (`document.assessment`). A REVIEW or REJECT verdict nobody acknowledged for the
 * current revision is published only with a reviewer's acknowledgement and note (`acknowledgeAssessment` +
 * `assessmentNote`); bulk publishing skips it. Pure (no React) so it is unit-tested.
 */

export type DocumentAssessment = Schema<"DocumentAssessment">;
export type AssessmentVerdict = NonNullable<DocumentAssessment["verdict"]>;
export type AssessmentFlag = NonNullable<DocumentAssessment["flags"]>[number];
export type AssessmentValue = NonNullable<DocumentAssessment["value"]>;

/** Display text reads the active language at each access (`./liveText`). */
export const VERDICT_META: Readonly<Record<AssessmentVerdict, { label: string; tone: StateTone; desc: string }>> = liveEntries(
  { OK: { tone: "success" as StateTone }, REVIEW: { tone: "warning" as StateTone }, REJECT: { tone: "danger" as StateTone } },
  ["label", "desc"],
  (k) => textOf(curationCoreText).assessment.verdict[k],
);

export const VALUE_LABEL: Readonly<Record<AssessmentValue, string>> = liveRecord(["HIGH", "MEDIUM", "LOW", "NONE"], (k) => textOf(curationCoreText).assessment.value[k]);

/** Flags in the order the facet lists them. */
export const ASSESSMENT_FLAGS = ["PERSONAL_DATA", "JUNK", "LOW_VALUE", "DUPLICATE", "TEST_CONTENT", "UNREADABLE"] as const satisfies readonly AssessmentFlag[];

export const FLAG_META: Readonly<Record<AssessmentFlag, { label: string; tone: "warning" | "danger"; desc: string }>> = liveEntries(
  {
    PERSONAL_DATA: { tone: "danger" as const },
    JUNK: { tone: "warning" as const },
    LOW_VALUE: { tone: "warning" as const },
    DUPLICATE: { tone: "warning" as const },
    TEST_CONTENT: { tone: "warning" as const },
    UNREADABLE: { tone: "danger" as const },
  },
  ["label", "desc"],
  (k) => textOf(curationCoreText).assessment.flags[k],
);

export const assessmentOf = (item: Item | null | undefined): DocumentAssessment | null => item?.document?.assessment ?? null;

/** Flagged (REVIEW or REJECT) and not acknowledged for its current revision: publishing it needs an acknowledgement and a note. */
export function needsAcknowledgement(item: Item | null | undefined): boolean {
  const a = assessmentOf(item);
  return !!a && (a.verdict === "REVIEW" || a.verdict === "REJECT") && !a.acknowledged;
}

/** The tone a flagged document's tag takes: danger for REJECT or personal data, else warning. */
export const assessmentTone = (a: DocumentAssessment): "warning" | "danger" => (a.verdict === "REJECT" || (a.flags ?? []).includes("PERSONAL_DATA") ? "danger" : "warning");

/** The longest acknowledgement note the API accepts. */
export const NOTE_MAX = 500;

/** PublishItem / ApproveContribution refused a flagged, unacknowledged document. */
export const isAssessmentRequired = (error: unknown): boolean => (error as { reason?: string } | null)?.reason === "ASSESSMENT_REVIEW_REQUIRED";

/* ═══════════════ Documents → All: the Assessment and Flag filters ═══════════════ */

/** All's Assessment filter (`?assess=`): Needs review is the review queue (flagged, not acknowledged). */
export const ASSESS_FILTERS = ["needs", "reject", "confirmed", "ok"] as const;
export type AssessFilter = (typeof ASSESS_FILTERS)[number];

export const ASSESS_FILTER_LABEL: Readonly<Record<AssessFilter, string>> = liveRecord(ASSESS_FILTERS, (k) => textOf(curationCoreText).assessment.filters[k]);

/** The AIP-160 clause per Assessment filter (`document.assessment.*`, api_design.md). */
export const ASSESS_CLAUSE: Readonly<Record<AssessFilter, string>> = {
  needs: "(document.assessment.verdict = REVIEW OR document.assessment.verdict = REJECT) AND NOT document.assessment.acknowledged:*",
  reject: "document.assessment.verdict = REJECT",
  confirmed: "document.assessment.acknowledged:*",
  ok: "document.assessment.verdict = OK",
};

export const flagClause = (flag: AssessmentFlag) => `document.assessment.flags:${flag}`;

export const assessFilterOf = (value: string | null | undefined): AssessFilter | "" => ASSESS_FILTERS.find((f) => f === value) ?? "";
export const assessFlagOf = (value: string | null | undefined): AssessmentFlag | "" => ASSESSMENT_FLAGS.find((f) => f === value) ?? "";

/** Bulk publishing: what may be published at once, and what is skipped because it needs an acknowledgement each. */
export function splitFlagged<T extends { item: Item | null }>(rows: readonly T[]): { ok: T[]; flagged: T[] } {
  const flagged = rows.filter((r) => needsAcknowledgement(r.item));
  return { ok: rows.filter((r) => !flagged.includes(r)), flagged };
}

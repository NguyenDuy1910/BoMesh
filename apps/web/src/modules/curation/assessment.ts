import type { Schema } from "@/lib/api/client";

import type { Item } from "./api";
import type { StateTone } from "./lifecycle";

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

export const VERDICT_META: Readonly<Record<AssessmentVerdict, { label: string; tone: StateTone; desc: string }>> = {
  OK: { label: "Đạt", tone: "success", desc: "Đáng công bố: trợ lý không thấy điều gì cần cảnh báo." },
  REVIEW: { label: "Cần duyệt", tone: "warning", desc: "Hãy kiểm tra trước khi công bố: công bố cần bạn xác nhận kèm ghi chú." },
  REJECT: { label: "Nên loại bỏ", tone: "danger", desc: "Nội dung thử nghiệm hoặc nội dung rác không có giá trị. Nên lưu trữ, trừ khi bạn có lý do khác." },
};

export const VALUE_LABEL: Readonly<Record<AssessmentValue, string>> = {
  HIGH: "Giá trị cao",
  MEDIUM: "Giá trị trung bình",
  LOW: "Giá trị thấp",
  NONE: "Không có giá trị",
};

/** Flags in the order the facet lists them. */
export const ASSESSMENT_FLAGS = ["PERSONAL_DATA", "JUNK", "LOW_VALUE", "DUPLICATE", "TEST_CONTENT", "UNREADABLE"] as const satisfies readonly AssessmentFlag[];

export const FLAG_META: Readonly<Record<AssessmentFlag, { label: string; tone: "warning" | "danger"; desc: string }>> = {
  PERSONAL_DATA: { label: "Dữ liệu cá nhân", tone: "danger", desc: "Danh sách hoặc hồ sơ về người: họ tên kèm mã số sinh viên, điểm, số điện thoại, e-mail hoặc ngày sinh." },
  JUNK: { label: "Nội dung rác", tone: "warning", desc: "Quá ít chữ đọc được, ký tự lỗi hoặc chỉ có nội dung mẫu." },
  LOW_VALUE: { label: "Giá trị thấp", tone: "warning", desc: "Khó giúp ích cho việc học, dạy, nghiên cứu hay làm theo quy trình." },
  DUPLICATE: { label: "Trùng lặp", tone: "warning", desc: "Nội dung gần như trùng với một tài liệu khác trong không gian làm việc." },
  TEST_CONTENT: { label: "Nội dung thử nghiệm", tone: "warning", desc: "Có vẻ là tệp thử nghiệm hoặc tệp mẫu." },
  UNREADABLE: { label: "Không đọc được", tone: "danger", desc: "Không đọc được nội dung." },
};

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

/** All's Assessment filter (`?assess=`): Cần duyệt is the review queue (flagged, not acknowledged). */
export const ASSESS_FILTERS = ["needs", "reject", "confirmed", "ok"] as const;
export type AssessFilter = (typeof ASSESS_FILTERS)[number];

export const ASSESS_FILTER_LABEL: Readonly<Record<AssessFilter, string>> = {
  needs: "Cần duyệt",
  reject: "Nên loại bỏ",
  confirmed: "Đã được xác nhận",
  ok: "Đạt",
};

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

import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { isAssessmentRequired, needsAcknowledgement, splitFlagged } = await import("../src/modules/curation/assessment.ts");
const { docQueryOf, documentFilter, REVIEW_READY } = await import("../src/modules/curation/docFilter.ts");
const { processingOf, readyToReview } = await import("../src/modules/curation/lifecycle.ts");

type Assessment = { verdict?: "OK" | "REVIEW" | "REJECT"; flags?: string[]; acknowledged?: { note?: string } };
const item = (indexingState: string, assessment?: Assessment, publicationState = "UNPUBLISHED") =>
  ({ name: "workspaces/w1/items/d1", document: { indexingState, publicationState, contentState: "AVAILABLE", assessment } }) as never;

test("ANALYZED and HELD are processing states of their own", () => {
  assert.equal(processingOf({ item: item("ANALYZED") }), "analyzed");
  assert.equal(processingOf({ item: item("HELD", undefined, "PUBLISHED") }), "held");
});

test("a new document's submission is ready for review once analyzed", () => {
  const c = { state: "IN_REVIEW", kind: "NEW_DOCUMENT" } as never;
  assert.equal(readyToReview(c, item("ANALYZED")), true);
  assert.equal(readyToReview(c, item("PENDING")), false);
});

test("REVIEW or REJECT not acknowledged needs an acknowledgement; OK or acknowledged doesn't", () => {
  assert.equal(needsAcknowledgement(item("ANALYZED", { verdict: "REVIEW", flags: ["PERSONAL_DATA"] })), true);
  assert.equal(needsAcknowledgement(item("ANALYZED", { verdict: "REJECT", flags: ["TEST_CONTENT"] })), true);
  assert.equal(needsAcknowledgement(item("ANALYZED", { verdict: "REVIEW", acknowledged: { note: "Công khai theo quy chế" } })), false);
  assert.equal(needsAcknowledgement(item("ANALYZED", { verdict: "OK" })), false);
  assert.equal(needsAcknowledgement(item("PENDING")), false);
});

test("bulk publishing skips flagged documents", () => {
  const ok = { item: item("ANALYZED", { verdict: "OK" }) };
  const flagged = { item: item("ANALYZED", { verdict: "REVIEW", flags: ["DUPLICATE"] }) };
  const fresh = { item: item("PENDING") };
  const split = splitFlagged([ok, flagged, fresh]);
  assert.deepEqual(split.ok, [ok, fresh]);
  assert.deepEqual(split.flagged, [flagged]);
});

test("the gate's error is recognized by its reason", () => {
  assert.equal(isAssessmentRequired({ reason: "ASSESSMENT_REVIEW_REQUIRED" }), true);
  assert.equal(isAssessmentRequired({ reason: "ETAG_MISMATCH" }), false);
  assert.equal(isAssessmentRequired(null), false);
});

test("All's Cần duyệt and Cảnh báo filters are document.assessment clauses", () => {
  const q = (qs: string) => {
    const p = new URLSearchParams(qs);
    return documentFilter(docQueryOf((k) => p.get(k)), { workspace: "w1", scope: [] });
  };
  assert.equal(q("assess=needs"), "(document.assessment.verdict = REVIEW OR document.assessment.verdict = REJECT) AND NOT document.assessment.acknowledged:*");
  assert.equal(q("assess=reject&flag=PERSONAL_DATA"), "document.assessment.verdict = REJECT AND document.assessment.flags:PERSONAL_DATA");
  assert.equal(q("assess=bogus&flag=nope"), "");
  assert.equal(q("processing=held"), "document.indexingState = HELD");
});

test("Review lists analyzed candidates", () => {
  assert.match(REVIEW_READY, /itemIndexingState = ANALYZED/);
});

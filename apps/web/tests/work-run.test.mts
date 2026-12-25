import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { askedQuestions, runStage, runStages } = await import("../src/modules/work/run.ts");

/* The values the server writes (api_design.md, Artifact › Progress). */
const reading = (n: number, m: number) => Math.floor((30 * n) / m);
const writing = (k: number, q: number) => 30 + Math.floor((55 * k) / q);

test("a quiz reads its sources one by one, saying which one it is on", () => {
  assert.deepEqual(runStage("QUIZ", 0, { sources: 3, questions: 10 }), { key: "read", n: 1, of: 3 });
  assert.deepEqual(runStage("QUIZ", reading(1, 3), { sources: 3 }), { key: "read", n: 2, of: 3 });
  assert.deepEqual(runStage("QUIZ", reading(2, 3), { sources: 3 }), { key: "read", n: 3, of: 3 });
  for (const m of [1, 2, 5, 7]) {
    for (let n = 0; n < m; n++) assert.deepEqual(runStage("QUIZ", reading(n, m), { sources: m }), { key: "read", n: n + 1, of: m }, `${n} of ${m}`);
  }
});

test("a quiz writes k of the questions asked, and checks them once all are written", () => {
  for (const q of [5, 10, 15]) {
    for (let k = 0; k < q; k++) assert.deepEqual(runStage("QUIZ", writing(k, q), { sources: 2, questions: q }), { key: "write", n: k + 1, of: q }, `${k} of ${q}`);
    assert.deepEqual(runStage("QUIZ", writing(q, q), { questions: q }), { key: "check" });
  }
  assert.deepEqual(runStage("QUIZ", 95, { questions: 10 }), { key: "check" });
});

test("a count shows only when its band gives one", () => {
  assert.deepEqual(runStage("QUIZ", 46), { key: "write" });
  assert.deepEqual(runStage("QUIZ", 10), { key: "read" });
  assert.deepEqual(runStage("DRAFT", 10, { sources: 3 }), { key: "search" });
  assert.equal(runStage("QUIZ", undefined, { sources: 3 }), null);
});

test("other text kinds search, write, then store", () => {
  assert.deepEqual(runStage("DRAFT", 0), { key: "search" });
  assert.deepEqual(runStage("STUDY_GUIDE", 30), { key: "write" });
  assert.deepEqual(runStage("DRAFT", 84), { key: "write" });
  assert.deepEqual(runStage("FILE", 95), { key: "save" });
  assert.deepEqual(runStages("DRAFT"), ["search", "write", "save"]);
  assert.deepEqual(runStages("QUIZ"), ["read", "write", "check"]);
});

test("a review counts its cells, then writes the summary", () => {
  assert.deepEqual(runStage("EVIDENCE_REVIEW", 40, { cells: { done: 3, total: 8 } }), { key: "cells", n: 4, of: 8 });
  assert.deepEqual(runStage("EVIDENCE_REVIEW", 90, { cells: { done: 8, total: 8 } }), { key: "summary" });
  assert.deepEqual(runStage("EVIDENCE_REVIEW", 95), { key: "summary" });
  assert.deepEqual(runStages("EVIDENCE_REVIEW"), ["cells", "summary"]);
});

test("the questions asked come from the kept count, else the instructions' Questions line", () => {
  assert.equal(askedQuestions({ count: 15, instructions: "Questions: 5" }), 15);
  assert.equal(askedQuestions({ instructions: "Questions: 8\nDifficulty: easy" }), 8);
  assert.equal(askedQuestions({ instructions: "Questions: none" }), undefined);
  assert.equal(askedQuestions(null), undefined);
});

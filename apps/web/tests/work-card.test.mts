import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { reduceAttempt, standingOf, startAttempt } = await import("../src/modules/work/attempt.ts");
const { cardStatus } = await import("../src/modules/work/model.ts");
const { templateTone, kindTone } = await import("../src/modules/templates/tones.ts");

const grade = (correct: boolean) => ({ correct, answer: 0, explain: "" });

test("a quiz's standing: the question being answered while taken, the round's score once graded, none while grading", () => {
  let a = startAttempt({ mode: "exam", questions: ["q1", "q2", "q3"], limitMs: null, now: 0 });
  assert.deepEqual(standingOf(a), { taking: true, at: 1, total: 3 });
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 0, now: 1 });
  a = reduceAttempt(a, { type: "answer", id: "q2", choice: 1, now: 2 });
  assert.deepEqual(standingOf(a), { taking: true, at: 3, total: 3 });
  a = reduceAttempt(a, { type: "answer", id: "q3", choice: 1, now: 3 });
  assert.deepEqual(standingOf(a), { taking: true, at: 3, total: 3 });
  a = reduceAttempt(a, { type: "submit", now: 4 });
  assert.equal(standingOf(a), null);
  a = reduceAttempt(a, { type: "graded", round: 1, grades: { q1: grade(true), q2: grade(false), q3: grade(true) } });
  assert.deepEqual(standingOf(a), { taking: false, correct: 2, total: 3 });
});

test("a card's pill: real states only — where the viewer stands on a quiz, a staff quiz's publishing, nothing that repeats the kind", () => {
  const quiz = { kind: "QUIZ" as const, state: "ACTIVE" as const };
  assert.deepEqual(cardStatus(quiz), { label: "Chưa làm", tone: "default" });
  assert.deepEqual(cardStatus(quiz, { standing: { taking: true, at: 4, total: 10 } }), { label: "Câu 4/10", tone: "accent" });
  assert.deepEqual(cardStatus(quiz, { standing: { taking: false, correct: 8, total: 10 } }), { label: "8/10", tone: "success" });
  assert.equal(cardStatus(quiz, { standing: null }), null);
  assert.deepEqual(cardStatus({ ...quiz, audience: "SPACE" }, { staffQuiz: true }), { label: "Đã công bố", tone: "accent" });
  assert.equal(cardStatus({ kind: "QUIZ", state: "GENERATING" }), null);
  assert.deepEqual(cardStatus({ kind: "QUIZ", state: "FAILED" }), { label: "Lỗi", tone: "danger" });
  assert.equal(cardStatus({ kind: "DRAFT", state: "ACTIVE", audience: "PRIVATE" }), null);
  assert.deepEqual(cardStatus({ kind: "DRAFT", state: "ACTIVE", audience: "SPACE" }), { label: "Chờ duyệt", tone: "accent" });
  assert.equal(cardStatus({ kind: "STUDY_GUIDE", state: "ACTIVE" }), null);
});

test("tones: a declared one is kept, an unknown one falls back to the palette by index; kinds have their own", () => {
  assert.equal(templateTone("purple", 0), "purple");
  assert.equal(templateTone("mauve", 1), "orange");
  assert.equal(templateTone(undefined, 9), "orange");
  assert.equal(kindTone("QUIZ"), "amber");
  assert.equal(kindTone("WHATEVER"), "purple");
});

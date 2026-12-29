import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { reduceAttempt, standingOf, startAttempt } = await import("../src/modules/work/attempt.ts");
const { cardStatus } = await import("../src/modules/work/model.ts");
const { templateTone, kindTone } = await import("../src/modules/templates/tones.ts");

const grade = (correct: boolean) => ({ correct, answer: 0, explain: "" });

const { cardFace, cardLine } = await import("../src/modules/work/card.ts");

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

test("a practice only opened has no standing; its first answer starts it", () => {
  const a = startAttempt({ mode: "practice", questions: ["q1", "q2"], limitMs: null, now: 0 });
  assert.equal(standingOf(a), null);
  assert.deepEqual(standingOf(reduceAttempt(a, { type: "answer", id: "q1", choice: 0, now: 1 })), { taking: true, at: 2, total: 2 });
});

test("under a heading a card's top line drops what the heading says, never the mock exam or the only words it has", () => {
  const quiz = (displayName: string, questionCount?: number) => cardFace({ kind: "QUIZ", displayName, outline: { questionCount } });
  assert.equal(cardLine(quiz("Luyện tập — SQL", 9), false), "Luyện tập · 9 câu hỏi");
  assert.equal(cardLine(quiz("Luyện tập — SQL", 9), true), "9 câu hỏi");
  assert.equal(cardLine(quiz("Thi thử — SQL", 15), true), "Thi thử · 15 câu hỏi");
  assert.equal(cardLine(quiz("Luyện tập — SQL"), true), "Luyện tập");
});

test("a card says a state worth saying: a staff quiz's publishing, a failure, a draft in review — nothing that repeats the kind", () => {
  const quiz = { kind: "QUIZ" as const, state: "ACTIVE" as const };
  assert.equal(cardStatus(quiz), null);
  assert.deepEqual(cardStatus({ ...quiz, audience: "SPACE" }, { staffQuiz: true }), { label: "Đã công bố", tone: "accent" });
  assert.equal(cardStatus({ kind: "QUIZ", state: "GENERATING" }), null);
  assert.deepEqual(cardStatus({ kind: "QUIZ", state: "FAILED" }), { label: "Lỗi", tone: "danger" });
  assert.equal(cardStatus({ kind: "DRAFT", state: "ACTIVE", audience: "PRIVATE" }), null);
  assert.deepEqual(cardStatus({ kind: "DRAFT", state: "ACTIVE", audience: "SPACE" }), { label: "Chờ duyệt", tone: "accent" });
  assert.equal(cardStatus({ kind: "STUDY_GUIDE", state: "ACTIVE" }), null);
});

test("a card says what is inside: a quiz's format, topics and length, a report's own title", () => {
  const quiz = { kind: "QUIZ" as const, displayName: "Luyện tập — Lesson 4 - Routing", outline: { questionCount: 9, topics: ["RIP", "OSPF"] } };
  assert.deepEqual(cardFace(quiz), { look: "practice", label: "Luyện tập", title: "Lesson 4 - Routing", detail: "RIP, OSPF", size: "9 câu hỏi" });
  assert.equal(cardFace({ ...quiz, displayName: "Mock exam — Databases" }).look, "exam");
  // A name that only starts like one keeps its words; how it is taken comes from the attempt.
  const named = cardFace({ ...quiz, displayName: "Thi thử cuối kỳ — Chương 3" }, "exam");
  assert.deepEqual([named.label, named.title], ["Thi thử", "Thi thử cuối kỳ — Chương 3"]);
  assert.equal(cardFace({ kind: "QUIZ", displayName: "Ôn tập" }).label, "Bài kiểm tra");

  const report = { kind: "DRAFT" as const, displayName: "Bai 5-1 DHCP", outline: { title: "Triển khai dịch vụ DHCP", typeLabel: "Báo cáo môn học", chapterCount: 4 } };
  assert.deepEqual(cardFace(report), { look: "report", label: "Báo cáo", title: "Bai 5-1 DHCP", detail: "Triển khai dịch vụ DHCP", size: "4 chương" });
  assert.equal(cardFace({ ...report, displayName: "TRIỂN KHAI DỊCH VỤ DHCP" }).detail, "Báo cáo môn học");
  assert.equal(cardFace({ kind: "DRAFT", displayName: "Ghi chú" }).label, "Bản nháp");
});

test("tones: a declared one is kept, an unknown one falls back to the palette by index; kinds have their own", () => {
  assert.equal(templateTone("purple", 0), "purple");
  assert.equal(templateTone("mauve", 1), "orange");
  assert.equal(templateTone(undefined, 9), "orange");
  assert.equal(kindTone("QUIZ"), "amber");
  assert.equal(kindTone("WHATEVER"), "purple");
});

import assert from "node:assert/strict";
import test from "node:test";

import type { Attempt } from "../src/modules/work/attempt.ts";
import type { QuizQuestion } from "../src/modules/work/quiz.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { paperQuestions, parseQuiz, QUIZ_KEYS, quizGrades, quizParts, replaceInstructions, serializeQuiz } = await import("../src/modules/work/quiz.ts");
const { flagged, gradeAnswers, isGraded, isLocked, isPaused, loadAttempt, missed, ranOut, reduceAttempt, resultByTopic, saveAttempt, score, startAttempt, timeLeft, toGrade, unanswered, verdict } = await import(
  "../src/modules/work/attempt.ts"
);
const { parseReaderQuery, readerHref, referenceOfReaderHref } = await import("../src/modules/knowledge/reader/links.ts");

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
}
const storage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });

const reference = {
  revision: "workspaces/w/items/item-1/revisions/3",
  structureVersion: "0123456789abcdef",
  refs: ["texts/31", "texts/32"],
  quote: "Binary search halves the snake__case range each step.",
  location: "Chapter 2 › Searching",
  highlights: [{ pageNumber: 14, boxes: [{ left: 0.1, top: 0.2, right: 0.9, bottom: 0.3 }] }],
};
const href = readerHref({ item: "workspaces/w/items/item-1", reference });

const canonical = `## Questions

### Searching

1. How much of the range does binary search keep after a step?
   A. All of it
   B. About half
   C. A quarter
   D. One element

2. What must hold before binary search?
   A. The list is sorted
   B. The list is short
   C. The list has no duplicates
   D. The list is linked

### Sorting

3. Which sort is stable?
   A. Heap sort
   B. Quick sort
   C. Merge sort
   D. Selection sort

## Answer key

1. B — Each comparison discards half of the remaining range. [Algorithms \\[2nd ed.\\], p. 14](${href})
2. A — Halving only works when order tells which side to drop. [Algorithms, p. 15](${href})
3. C — Merge sort keeps equal keys in their input order.
`;

test("a canonical quiz reads with its parts and sources, and writes back the same text", () => {
  const qs = parseQuiz(canonical);
  assert.ok(qs);
  assert.deepEqual(
    qs.map((q) => [q.id, q.topic, q.answer, q.options.length]),
    [
      ["q1", "Searching", 1, 4],
      ["q2", "Searching", 0, 4],
      ["q3", "Sorting", 2, 4],
    ],
  );
  assert.equal(qs[0].explain, "Each comparison discards half of the remaining range.");
  assert.deepEqual(qs[0].source, { label: "Algorithms [2nd ed.], p. 14", href });
  assert.equal(qs[2].source, undefined);
  assert.equal(serializeQuiz(qs), canonical);
  assert.deepEqual(parseQuiz(serializeQuiz(qs)), qs);
});

test("a source link survives `__` in its URL and opens the same citation in the Reader", () => {
  assert.ok(href.includes("snake__case"));
  const source = parseQuiz(canonical)?.[0].source;
  assert.equal(source?.href, href);
  const target = parseReaderQuery(new URL(source?.href ?? "", "https://bomesh.test").searchParams).target;
  assert.deepEqual(target, { ...reference, revision: 3 });
  assert.deepEqual(referenceOfReaderHref(source?.href ?? "", "workspaces/w"), { ...reference, item: "workspaces/w/items/item-1" });
  assert.equal(referenceOfReaderHref("/doc/item-1?rev=3", "workspaces/w"), null);
  assert.equal(referenceOfReaderHref("https://evil.example/doc/item-1", "workspaces/w"), null);
  assert.equal(referenceOfReaderHref(href.replace("/doc/item-1", "/doc/..%2Fspaces%2Fx"), "workspaces/w"), null, "a decoded id never names another resource");
});

test("a link that is not a Reader address is ignored and the question still reads", () => {
  const text = canonical.replace(`(${href})`, "(https://evil.example/doc/x)").replace(`[Algorithms, p. 15](${href})`, "[Algorithms](//evil.example/doc/y)");
  const qs = parseQuiz(text);
  assert.ok(qs);
  assert.equal(qs.length, 3);
  assert.equal(qs[0].source, undefined);
  assert.equal(qs[0].explain, "Each comparison discards half of the remaining range.");
  assert.equal(qs[1].source, undefined);
  assert.equal(qs[1].answer, 0);
});

test("a quiz stored before topics and sources still reads, and writes back without parts", () => {
  const old = `## Questions

1. **Which sort is stable?**
   A. Heap sort
   B. Merge sort
   C. Quick sort
   D. Selection sort

2. What does a hash table trade for speed?
   A. Memory
   B. Order
   C. Both
   D. Neither

## Answer key

1. B — Merge sort keeps equal keys in order.
2. C — It uses extra memory and gives up ordering.
`;
  const qs = parseQuiz(old);
  assert.ok(qs);
  assert.deepEqual(
    qs.map((q) => [q.q, q.answer, q.topic, q.source]),
    [
      ["Which sort is stable?", 1, undefined, undefined],
      ["What does a hash table trade for speed?", 2, undefined, undefined],
    ],
  );
  assert.equal(serializeQuiz(qs), old.replace("**Which sort is stable?**", "Which sort is stable?"));
});

test("a key headed `Đáp án` (in any case or spacing) is read as the answer key", () => {
  for (const heading of ["## Đáp án", "## ĐÁP  ÁN", "**Đáp án:**", "## Đa\u0301p a\u0301n"]) {
    const text = `## Câu hỏi\n\n### Tìm kiếm\n\n1. Tìm kiếm nhị phân cần gì?\n   A. Danh sách đã sắp xếp\n   B. Danh sách ngắn\n   C. Không trùng lặp\n   D. Danh sách liên kết\n\n${heading}\n\n1. A — Chỉ khi có thứ tự mới biết bỏ nửa nào. [Giáo trình, tr. 15](${href})\n`;
    const qs = parseQuiz(text);
    assert.ok(qs, heading);
    assert.equal(qs[0].answer, 0, heading);
    assert.equal(qs[0].topic, "Tìm kiếm", heading);
    assert.equal(qs[0].source?.href, href, heading);
  }
  // A question's own "Đáp án: B" line is not the key heading.
  assert.equal(parseQuiz("1. Câu hỏi?\n   A. Một\n   B. Hai\nĐáp án: B\n\n## Answer key\n\n1. B\n")?.[0].answer, 1);
});

test("serializing keeps parts together, numbers straight through, and puts questions without a part first", () => {
  const q = (id: string, topic?: string): QuizQuestion => ({ id, q: `Question ${id}?`, options: ["a", "b", "c", "d"], answer: 0, explain: "", ...(topic ? { topic } : {}) });
  const text = serializeQuiz([q("x", "One"), q("y", "Two"), q("z", "One"), q("new")]);
  const qs = parseQuiz(text);
  assert.ok(qs);
  assert.deepEqual(
    qs.map((x) => [x.id, x.q, x.topic]),
    [
      ["q1", "Question new?", undefined],
      ["q2", "Question x?", "One"],
      ["q3", "Question z?", "One"],
      ["q4", "Question y?", "Two"],
    ],
  );
  assert.equal(text.match(/^### One$/gm)?.length, 1);
});

test("the paper's parts follow the order topics first appear; questions without one form an untitled part", () => {
  const q = (id: string, topic?: string): QuizQuestion => ({ id, q: id, options: ["a", "b", "c", "d"], answer: 0, explain: "", ...(topic ? { topic } : {}) });
  assert.deepEqual(
    quizParts([q("a", "Two"), q("b"), q("c", "One"), q("d", "Two")]).map((p) => [p.topic, p.questions.map((x) => x.id)]),
    [
      ["Two", ["a", "d"]],
      [undefined, ["b"]],
      ["One", ["c"]],
    ],
  );
  assert.deepEqual(quizParts([]), []);
});

/* ═══════════════ Attempt ═══════════════ */

const quiz = parseQuiz(canonical) as QuizQuestion[];
/** The paper ReadQuizPaper gives for `canonical`: no answer, explanation or source. */
const paper = paperQuestions(quiz.map((q, i) => ({ number: i + 1, topic: q.topic, text: q.q, options: q.options, cited: !!q.source })));
const ids = paper.map((q) => q.id);
const MIN = 60_000;

/** GradeQuiz as the server answers it from the key of `canonical`, for the answers `gradeAnswers` sends. */
function serve(answers: { question: number; choice?: string }[]) {
  return answers.map(({ question, choice }) => {
    const q = quiz[question - 1];
    return {
      question,
      correct: choice === QUIZ_KEYS[q.answer],
      correctChoice: QUIZ_KEYS[q.answer],
      explanation: q.explain,
      ...(q.source ? { source: { label: q.source.label, uri: q.source.href } } : {}),
    };
  });
}

/** The attempt once what is final in it is graded, as the take view does after each change. */
function graded(a: Attempt): Attempt {
  const grades = quizGrades(serve(gradeAnswers(a, paper, toGrade(a))));
  return reduceAttempt(a, { type: "graded", round: a.round, grades });
}

test("the paper holds no key, and grades carry what the graded paper shows", () => {
  assert.deepEqual(paper[0], { id: "q1", number: 1, q: quiz[0].q, options: quiz[0].options, topic: "Searching", cited: true });
  assert.equal(paper[2].cited, false);
  for (const q of paper) assert.ok(!("answer" in q) && !("explain" in q) && !("source" in q));
  const grades = quizGrades([
    { question: 1, correct: false, correctChoice: "B", explanation: "Halves.", source: { label: "Algorithms", uri: href } },
    { question: 3, correct: true, correctChoice: "C", explanation: "", source: { label: "Elsewhere", uri: "https://example.com" } },
    { question: 2, correct: true, correctChoice: "E" },
  ]);
  assert.deepEqual(grades, {
    q1: { correct: false, answer: 1, explain: "Halves.", source: { label: "Algorithms", href } },
    q3: { correct: true, answer: 2, explain: "" },
  });
});

test("in Practice the first answer locks the question, and only a locked answer is sent to be graded", () => {
  let a = startAttempt({ mode: "practice", questions: ids, limitMs: 10 * MIN, now: 0 });
  assert.equal(a.limitMs, null);
  assert.equal(timeLeft(a, 99 * MIN), null);
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 0, now: 1 });
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: 2 });
  assert.equal(a.answers.q1, 0);
  assert.ok(isLocked(a, "q1"));
  assert.ok(!isLocked(a, "q2"));
  assert.equal(reduceAttempt(a, { type: "flag", id: "q2", now: 3 }).flags.length, 0);
  assert.deepEqual(toGrade(a), ["q1"]);
  assert.deepEqual(gradeAnswers(a, paper, toGrade(a)), [{ question: 1, choice: "A" }]);
  assert.equal(verdict(a, paper[0]), "pending");
  a = graded(a);
  assert.equal(verdict(a, paper[0]), "wrong");
  assert.deepEqual(a.grades.q1, { correct: false, answer: 1, explain: quiz[0].explain, source: quiz[0].source });
  assert.deepEqual(toGrade(a), []);
  assert.equal(a.grades.q2, undefined);
});

test("in a Mock exam answers change until submit and none are taken after it", () => {
  let a = startAttempt({ mode: "exam", questions: ids, limitMs: null, now: 0 });
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 0, now: 1 });
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: 2 });
  assert.equal(a.answers.q1, 1);
  assert.ok(!isLocked(a, "q1"));
  assert.equal(reduceAttempt(a, { type: "answer", id: "q9", choice: 1, now: 3 }), a);
  assert.equal(reduceAttempt(a, { type: "answer", id: "q2", choice: 4, now: 3 }), a);
  a = reduceAttempt(a, { type: "submit", now: 5 });
  assert.ok(a.submitted);
  assert.ok(isLocked(a, "q1"));
  assert.equal(reduceAttempt(a, { type: "answer", id: "q2", choice: 0, now: 6 }), a);
  assert.deepEqual(unanswered(a), ["q2", "q3"]);
});

test("a Mock exam asks for no grade before submit, then for every question, those left open without a choice", () => {
  let a = startAttempt({ mode: "exam", questions: ids, limitMs: null, now: 0 });
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: 1 });
  assert.deepEqual(toGrade(a), []);
  // A grade that arrives for an answer that can still change is dropped.
  assert.equal(reduceAttempt(a, { type: "graded", round: 1, grades: quizGrades(serve([{ question: 1, choice: "B" }])) }), a);
  a = reduceAttempt(a, { type: "submit", now: 2 });
  assert.ok(!isGraded(a));
  assert.deepEqual(gradeAnswers(a, paper, toGrade(a)), [{ question: 1, choice: "B" }, { question: 2 }, { question: 3 }]);
  // A grade for another round is dropped too.
  assert.equal(reduceAttempt(a, { type: "graded", round: 2, grades: quizGrades(serve([{ question: 1, choice: "B" }])) }), a);
  a = graded(a);
  assert.ok(isGraded(a));
  assert.deepEqual([verdict(a, paper[0]), verdict(a, paper[1]), verdict(a, paper[2])], ["right", "unanswered", "unanswered"]);
  assert.equal(a.grades.q2.answer, 0);
});

test("flags toggle and list in paper order", () => {
  let a = startAttempt({ mode: "exam", questions: ids, limitMs: null, now: 0 });
  for (const id of ["q3", "q1", "q2", "q2"]) a = reduceAttempt(a, { type: "flag", id, now: 1 });
  assert.deepEqual(flagged(a), ["q1", "q3"]);
});

test("pausing stops the clock, measured from timestamps", () => {
  let a = startAttempt({ mode: "exam", questions: ids, limitMs: 10 * MIN, now: 0 });
  assert.equal(timeLeft(a, 3 * MIN), 7 * MIN);
  a = reduceAttempt(a, { type: "pause", now: 3 * MIN });
  assert.ok(isPaused(a));
  assert.equal(timeLeft(a, 50 * MIN), 7 * MIN);
  assert.equal(reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: 50 * MIN }), a);
  a = reduceAttempt(a, { type: "resume", now: 50 * MIN });
  assert.equal(timeLeft(a, 52 * MIN), 5 * MIN);
  assert.equal(reduceAttempt(a, { type: "resume", now: 51 * MIN }), a);
});

test("at zero the paper submits itself, with the time capped at the limit", () => {
  let a = startAttempt({ mode: "exam", questions: ids, limitMs: 10 * MIN, now: 0 });
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: MIN });
  assert.equal(reduceAttempt(a, { type: "timeUp", now: 9 * MIN }), a);
  const late = reduceAttempt(a, { type: "answer", id: "q2", choice: 0, now: 11 * MIN });
  assert.ok(late.submitted);
  assert.equal(late.answers.q2, undefined);
  a = reduceAttempt(a, { type: "timeUp", now: 10 * MIN + 500 });
  assert.ok(a.submitted);
  assert.equal(a.spentMs, 10 * MIN);
  assert.ok(ranOut(a));
  assert.equal(timeLeft(a, 20 * MIN), 0);
});

test("score is out of 10 with a result per part, and a redo asks only the missed questions", () => {
  let a = startAttempt({ mode: "exam", questions: ids, limitMs: 15 * MIN, now: 0 });
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: 1 });
  a = reduceAttempt(a, { type: "answer", id: "q2", choice: 3, now: 2 });
  a = reduceAttempt(a, { type: "flag", id: "q3", now: 3 });
  assert.equal(reduceAttempt(a, { type: "redoMissed", quiz: paper, now: 4 }), a);
  a = graded(reduceAttempt(a, { type: "submit", now: 5 }));
  assert.deepEqual(score(a, paper), { correct: 1, total: 3, outOf10: 3.3 });
  assert.deepEqual(resultByTopic(a, paper), [
    { topic: "Searching", correct: 1, total: 2, outOf10: 5 },
    { topic: "Sorting", correct: 0, total: 1, outOf10: 0 },
  ]);
  assert.deepEqual(missed(a, paper), ["q2", "q3"]);

  let redo = reduceAttempt(a, { type: "redoMissed", quiz: paper, now: 10 });
  assert.deepEqual(redo.questions, ["q2", "q3"]);
  assert.equal(redo.round, 2);
  assert.equal(redo.mode, "practice");
  assert.equal(redo.limitMs, null);
  assert.equal(ranOut(a), false);
  assert.deepEqual([redo.answers, redo.flags, redo.submitted, redo.grades], [{}, [], false, {}]);
  redo = graded(reduceAttempt(redo, { type: "answer", id: "q2", choice: 0, now: 11 }));
  redo = graded(reduceAttempt(redo, { type: "answer", id: "q3", choice: 2, now: 12 }));
  redo = reduceAttempt(redo, { type: "submit", now: 13 });
  assert.ok(isGraded(redo));
  assert.deepEqual(score(redo, paper), { correct: 2, total: 2, outOf10: 10 });
  assert.equal(reduceAttempt(redo, { type: "redoMissed", quiz: paper, now: 14 }), redo);
});

test("a saved attempt comes back paused where it was left, with its grades, and only for the same revision", () => {
  const artifact = "workspaces/w/artifacts/quiz-1";
  let a = startAttempt({ mode: "practice", questions: ids, limitMs: null, now: 0 });
  a = graded(reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: MIN }));
  saveAttempt(artifact, "rev-1", a, 2 * MIN);
  const back = loadAttempt(artifact, "rev-1");
  assert.ok(back);
  assert.ok(isPaused(back));
  assert.equal(back.answers.q1, 1);
  assert.deepEqual(back.grades, a.grades);
  assert.equal(loadAttempt(artifact, "rev-2"), null);
});

test("damaged or foreign stored data starts a clean attempt; one saved before grades were kept is graded again", () => {
  const key = "bomesh.work.attempt.quiz-2";
  const artifact = "workspaces/w/artifacts/quiz-2";
  const good = startAttempt({ mode: "exam", questions: ids, limitMs: null, now: 0 });
  const grade = { correct: true, answer: 1, explain: "" };
  for (const raw of [
    "{not json",
    "null",
    "[]",
    JSON.stringify({ revision: "r", savedAt: 1 }),
    JSON.stringify({ revision: "r", savedAt: 1, attempt: { ...good, mode: "study" } }),
    JSON.stringify({ revision: "r", savedAt: 1, attempt: { ...good, answers: { q1: "B" } } }),
    JSON.stringify({ revision: "r", savedAt: 1, attempt: { ...good, answers: { q1: 7 } } }),
    JSON.stringify({ revision: "r", savedAt: 1, attempt: { ...good, spentMs: -5 } }),
    JSON.stringify({ revision: "r", savedAt: 1, attempt: { ...good, grades: { q1: { ...grade, answer: 4 } } } }),
    JSON.stringify({ revision: "r", savedAt: 1, attempt: { ...good, grades: { q1: { ...grade, source: { label: "x", href: "https://x" } } } } }),
    JSON.stringify({ revision: "r", savedAt: "soon", attempt: good }),
  ]) {
    storage.setItem(key, raw);
    assert.equal(loadAttempt(artifact, "r"), null, raw);
  }
  storage.setItem(key, JSON.stringify({ revision: "r", savedAt: 1, attempt: { ...good, grades: { q1: grade } } }));
  assert.deepEqual(loadAttempt(artifact, "r")?.grades, { q1: grade });
  const { grades: _, ...older } = { ...good, submitted: true, runningSince: null };
  storage.setItem(key, JSON.stringify({ revision: "r", savedAt: 1, attempt: older }));
  const back = loadAttempt(artifact, "r");
  assert.deepEqual(back?.grades, {});
  assert.deepEqual(back && toGrade(back), ids);
});

test("a stored recipe keeps a quiz's format, minutes and count only when they are values this code writes", async () => {
  const { loadRecipe } = await import("../src/modules/work/model.ts");
  const base = { kind: "QUIZ", workflow: "QUIZ", title: "Quiz", sources: ["workspaces/w/items/d1"] };
  storage.setItem("bomesh.work.recipe.quiz-3", JSON.stringify({ ...base, format: "exam", minutes: 30, count: 10 }));
  assert.deepEqual(loadRecipe("workspaces/w/artifacts/quiz-3"), { ...base, format: "exam", minutes: 30, count: 10 });
  storage.setItem("bomesh.work.recipe.quiz-3", JSON.stringify({ ...base, format: "study", minutes: -5, count: "ten" }));
  assert.deepEqual(loadRecipe("workspaces/w/artifacts/quiz-3"), base);
  storage.setItem("bomesh.work.recipe.quiz-3", "null");
  assert.equal(loadRecipe("workspaces/w/artifacts/quiz-3"), null);
});

test("a question's verdict: unanswered, waiting for its grade, right or wrong", () => {
  let a = startAttempt({ mode: "practice", questions: ids, limitMs: null, now: 0 });
  assert.equal(verdict(a, paper[0]), "unanswered");
  a = reduceAttempt(a, { type: "answer", id: "q1", choice: 1, now: 1 });
  a = reduceAttempt(a, { type: "answer", id: "q2", choice: 3, now: 2 });
  assert.deepEqual([verdict(a, paper[0]), verdict(a, paper[1])], ["pending", "pending"]);
  a = graded(a);
  assert.deepEqual([verdict(a, paper[0]), verdict(a, paper[1])], ["right", "wrong"]);
});

test("a key line without a link is a question from general knowledge: no source, and it stays so when saved", () => {
  const text = `## Questions\n\n### Đạo hàm\n\n1. Đạo hàm của $x^2$ là gì?\n   A. $2x$\n   B. $x$\n   C. $2$\n   D. $x^2$\n\n2. Trang nào nói về giới hạn?\n   A. 1\n   B. 2\n   C. 3\n   D. 4\n\n## Answer key\n\n1. A — Theo quy tắc lũy thừa $(x^n)' = nx^{n-1}$. Với $n = 2$ ta được $2x$. Vì vậy chọn A.\n2. C — Xem chương 3. [Giải tích 1, tr. 3](${href})\n`;
  const qs = parseQuiz(text)!;
  assert.equal(qs[0].source, undefined);
  assert.equal(qs[0].answer, 0);
  // Up to three sentences of explanation, formulas kept as written.
  assert.equal(qs[0].explain, "Theo quy tắc lũy thừa $(x^n)' = nx^{n-1}$. Với $n = 2$ ta được $2x$. Vì vậy chọn A.");
  assert.equal(qs[0].q, "Đạo hàm của $x^2$ là gì?");
  assert.deepEqual(qs[0].options, ["$2x$", "$x$", "$2$", "$x^2$"]);
  assert.equal(qs[1].source?.label, "Giải tích 1, tr. 3");
  assert.equal(serializeQuiz(qs), text);
});

test("a new question in place of one asks the server for that number, with how it should differ on one line", () => {
  assert.equal(replaceInstructions(3), "Replace: 3");
  assert.equal(replaceInstructions(3, "   "), "Replace: 3");
  assert.equal(replaceInstructions(12, "  khó hơn,\n hỏi theo tình huống "), "Replace: 12\nkhó hơn, hỏi theo tình huống");
});

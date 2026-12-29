import assert from "node:assert/strict";
import test from "node:test";

import type { CanvasEvent, CanvasState } from "../src/modules/work/canvas.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { canvasNow, EMPTY_CANVAS, placeInQuiz, reduceCanvas, writtenCount } = await import("../src/modules/work/canvas.ts");

const written = (key: string, text: string, state = "CHECKING", more: object = {}) => ({
  key,
  state,
  topic: "SQL",
  text,
  options: ["a", "b", "c", "d"],
  correctChoice: "B",
  explanation: "Vì thế.",
  source: { label: "Giáo trình, p. 3", uri: "/doc/x?rev=1" },
  ...more,
});
const draft = (version: number, questions: object[], more: object = {}) => ({ version, requestedCount: 3, difficulty: "EASY", parts: ["SQL"], questions, ...more }) as never;
const read = (version: number, questions: object[], more?: object): CanvasEvent => ({ type: "draft", draft: draft(version, questions, more) });
const fold = (events: readonly CanvasEvent[], from: CanvasState = EMPTY_CANVAS) => events.reduce(reduceCanvas, from);

const FRAME = read(1, [{ key: "q1", state: "WAITING" }, { key: "q2", state: "WAITING" }, { key: "q3", state: "WAITING" }]);
const FIRST = read(2, [written("q1", "Một?"), { key: "q2", state: "WRITING" }, { key: "q3", state: "WAITING" }]);
const SECOND = read(3, [written("q1", "Một?"), written("q2", "Hai?"), { key: "q3", state: "WRITING" }]);

test("the frame is there before any question, then each question as it is stored", () => {
  const frame = fold([FRAME]);
  assert.deepEqual([frame.requested, frame.difficulty, frame.parts], [3, "easy", ["SQL"]]);
  assert.equal(writtenCount(frame), 0);

  const first = fold([FRAME, FIRST]);
  assert.deepEqual(
    first.questions.map((q) => [q.key, q.state, q.question?.q]),
    [
      ["q1", "checking", "Một?"],
      ["q2", "writing", undefined],
      ["q3", "waiting", undefined],
    ],
  );
  assert.deepEqual([first.questions[0].question?.answer, first.questions[0].question?.source?.href], [1, "/doc/x?rev=1"]);
});

test("a read that comes twice, or after a newer one, changes nothing", () => {
  const state = fold([FRAME, SECOND]);
  assert.equal(reduceCanvas(state, SECOND), state);
  assert.equal(reduceCanvas(state, FIRST), state);
  assert.equal(reduceCanvas(state, { type: "draft", draft: undefined }), state);
  assert.deepEqual(fold([FRAME, SECOND, FIRST, SECOND]), fold([FRAME, FIRST, SECOND]));
});

test("a place sent twice in one read shows once", () => {
  const state = fold([read(1, [written("q1", "Một?"), written("q1", "Một nữa?"), { key: "q2", state: "WAITING" }])]);
  assert.deepEqual(state.questions.map((q) => q.key), ["q1", "q2"]);
});

test("a page opened late, or again, shows what one that watched from the start shows", () => {
  assert.deepEqual(fold([SECOND]), fold([FRAME, FIRST, SECOND]));
});

test("the question open in its form stays as it is and where it is, whatever the run does to it", () => {
  const open = fold([FRAME, SECOND, { type: "hold", key: "q2" }]);
  const replaced = reduceCanvas(open, read(4, [written("q1", "Một?", "DONE"), written("q2", "Câu khác?", "DONE"), written("q3", "Ba?")]));
  assert.equal(replaced.questions[1].question?.q, "Hai?");
  const dropped = reduceCanvas(open, read(4, [written("q1", "Một?", "DONE"), written("q4", "Dự phòng?", "DONE"), written("q3", "Ba?")]));
  assert.deepEqual(dropped.questions.map((q) => q.key), ["q1", "q2", "q4", "q3"]);

  // Closed: what was read meanwhile shows at once, without another read — the owner's own save arrives this way.
  const saved = reduceCanvas(open, read(4, [written("q1", "Một?"), written("q2", "Của tôi?", "DONE", { edited: true }), written("q3", "Ba?")]));
  const closed = reduceCanvas(saved, { type: "hold", key: null });
  assert.deepEqual([closed.questions[1].question?.q, closed.questions[1].edited], ["Của tôi?", true]);
  assert.deepEqual(closed.questions, closed.stored);
});

test("the line says what the assistant does, with a real count or none", () => {
  const running = (kind: string) => [{ kind: "READ", state: "DONE" }, { kind, state: "RUNNING" }] as never;
  assert.deepEqual(canvasNow(fold([FRAME]), running("READ"), "generating"), { kind: "preparing" });
  assert.deepEqual(canvasNow(fold([FRAME, FIRST]), running("WRITE"), "generating"), { kind: "writing", n: 2, total: 3 });
  const unknown = fold([read(1, [written("q1", "Một?"), { key: "q2", state: "WRITING" }], { requestedCount: undefined })]);
  assert.deepEqual(canvasNow(unknown, running("WRITE"), "generating"), { kind: "writing", n: 2, total: undefined });
  assert.deepEqual(canvasNow(fold([read(4, [written("q1", "Một?")])]), running("CHECK"), "generating"), { kind: "checking" });
  const again = fold([read(5, [written("q1", "Một?", "WRITING", { rewriteRequested: true }), written("q2", "Hai?", "DONE")])]);
  assert.deepEqual(canvasNow(again, running("CHECK"), "generating"), { kind: "rewriting", n: 1 });
  // Stopped: a place still marked as being written is not, and the count says what there is.
  assert.deepEqual(canvasNow(fold([FRAME, FIRST]), [], "stopped"), { kind: "stopped", done: 1, total: 3 });
  // Stored while a question was still open in its form: done, not stopped.
  assert.deepEqual(canvasNow(fold([FRAME, FIRST]), [], "finished"), { kind: "finished" });
});

test("words saved after the quiz was stored go to the question they were about, or are added", () => {
  const quiz = [
    { id: "q1", q: "Một?", options: ["a", "b", "c", "d"], answer: 0, explain: "", topic: "SQL", source: { label: "L", href: "/doc/x" } },
    { id: "q2", q: "Hai?", options: ["a", "b", "c", "d"], answer: 1, explain: "", topic: "ERD" },
  ];
  const mine = { q: "Của tôi?", options: ["1", "2", "3", "4"], answer: 2, explain: "Lý do" };
  const placed = placeInQuiz(quiz, " một? ", mine);
  assert.deepEqual([placed.length, placed[0].q, placed[0].topic, placed[0].source?.href, placed[1]], [2, "Của tôi?", "SQL", "/doc/x", quiz[1]]);
  assert.deepEqual(placeInQuiz(quiz, "Bị bỏ?", mine).map((q) => q.q), ["Một?", "Hai?", "Của tôi?"]);
});

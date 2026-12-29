import assert from "node:assert/strict";
import test from "node:test";

import type { CanvasQuestion } from "../src/modules/work/canvas.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { dried, NO_INK, PACE, paceOf, readInk, strokes } = await import("../src/modules/work/ink.ts");

const place = (key: string, q?: string, more: Partial<CanvasQuestion> = {}): CanvasQuestion => ({
  key,
  state: q ? "checking" : "waiting",
  ...(q ? { question: { q, options: ["a", "b", "c", "d"], answer: 0, explain: "" } } : {}),
  edited: false,
  again: false,
  kept: false,
  ...more,
});

test("what was there when the page opened is not written again; what arrives is, in its order", () => {
  const opened = readInk(NO_INK, [place("q1", "Một?"), place("q2")], false);
  assert.deepEqual(opened, { dry: { q1: "Một?" }, queue: [] });
  const more = readInk(opened, [place("q1", "Một?"), place("q2", "Hai?"), place("q3", "Ba?")], true);
  assert.deepEqual(more.queue, ["q2", "q3"]);
  const one = dried(more, "q2", "Hai?");
  assert.deepEqual([one.queue, one.dry.q2], [["q3"], "Hai?"]);
});

test("the same read again changes nothing, and does not restart the pen", () => {
  const qs = [place("q1", "Một?"), place("q2", "Hai?")];
  const state = readInk(NO_INK, qs, true);
  assert.equal(readInk(state, qs, true), state);
  assert.equal(readInk(state, [...qs, place("q3")], true), state);
});

test("a question is under the pen until it is done, even when one above it arrives", () => {
  const state = readInk(NO_INK, [place("q1"), place("q2", "Hai?")], true);
  assert.deepEqual(readInk(state, [place("q1", "Một?"), place("q2", "Hai?")], true).queue, ["q2", "q1"]);
});

test("a replaced question is written again; the owner's words are simply there", () => {
  const state = readInk(NO_INK, [place("q1", "Một?"), place("q2", "Hai?")], false);
  assert.deepEqual(readInk(state, [place("q1", "Khác?"), place("q2", "Hai?")], true).queue, ["q1"]);
  assert.deepEqual(readInk(state, [place("q1", "Của tôi?", { edited: true }), place("q2", "Hai?")], true).queue, []);
  // Edited while the pen was on it: it leaves the pen.
  const writing = readInk(NO_INK, [place("q1", "Một?")], true);
  assert.deepEqual(readInk(writing, [place("q1", "Của tôi?", { edited: true })], true), { dry: { q1: "Của tôi?" }, queue: [] });
});

test("stopped, or with less motion asked for, everything the server sent is there at once", () => {
  const state = readInk(NO_INK, [place("q1", "Một?"), place("q2", "Hai?"), place("q3")], true);
  assert.deepEqual(readInk(state, [place("q1", "Một?"), place("q2", "Hai?"), place("q3")], false), { dry: { q1: "Một?", q2: "Hai?" }, queue: [] });
});

test("a place that is gone leaves the queue; finishing one that left changes nothing", () => {
  const state = readInk(NO_INK, [place("q1", "Một?"), place("q2", "Hai?")], true);
  const gone = readInk(state, [place("q2", "Hai?")], true);
  assert.deepEqual(gone.queue, ["q2"]);
  assert.equal(dried(gone, "q1", "Một?"), gone);
});

test("strokes give the text back exactly, a formula whole", () => {
  for (const text of ["Vì sao PC0  liên lạc được?", "Cho $X \\rightarrow Y$, hỏi $x^2$?", "Giá 5$ và \\$6", "Một"]) {
    const parts = strokes(text);
    assert.equal(parts.map((p) => (typeof p === "string" ? p : p.text)).join(""), text);
    assert.ok(parts.every((p) => typeof p === "string" || p.size > 0));
  }
  const formulas = strokes("Cho $X \\rightarrow Y$ nhé").filter((p) => typeof p !== "string" && p.math);
  assert.deepEqual(formulas.map((p) => (typeof p === "string" ? p : p.text)), ["$X \\rightarrow Y$"]);
});

test("the pen keeps an easy pace, and never falls far behind", () => {
  assert.equal(paceOf(60, false), PACE);
  assert.equal(paceOf(900, false), 300);
  assert.equal(paceOf(900, true), 900);
});

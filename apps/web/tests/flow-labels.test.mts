import assert from "node:assert/strict";
import test from "node:test";

import type { OperationStep } from "../src/modules/flow/labels.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { flowText } = await import("../src/i18n/messages/flow.ts");
const { flowSteps, groupReads, mergeStep, stepLabel } = await import("../src/modules/flow/labels.ts");

const en = flowText.en;
const step = (n: number, s: Omit<OperationStep, "name">): OperationStep => ({ name: `operations/op1/steps/${n}`, ...s });

test("a step's words come from its kind, its subject and its count", () => {
  assert.equal(stepLabel(en, step(1, { kind: "READ", subject: "Quy chế đào tạo 2023", state: "RUNNING" })), "Reading Quy chế đào tạo 2023");
  assert.equal(stepLabel(en, step(1, { kind: "READ", state: "RUNNING" })), "Reading documents");
  assert.equal(stepLabel(en, step(2, { kind: "SEARCH", subject: "chuẩn hóa dữ liệu", state: "DONE" })), "Looking in the library for chuẩn hóa dữ liệu");
  assert.equal(stepLabel(en, step(3, { kind: "OUTLINE", state: "RUNNING" })), "Making the outline");
  assert.equal(stepLabel(en, step(4, { kind: "WRITE", subject: "Chapter 2. Design", state: "RUNNING" })), "Writing Chapter 2. Design");
  assert.equal(stepLabel(en, step(4, { kind: "WRITE", count: { done: 3, total: 12 }, state: "RUNNING" })), "Writing questions 3/12");
  assert.equal(stepLabel(en, step(4, { kind: "WRITE", state: "RUNNING" })), "Writing");
  assert.equal(stepLabel(en, step(5, { kind: "CHECK", count: { done: 7, total: 12 }, state: "RUNNING" })), "Checking each answer 7/12");
  assert.equal(stepLabel(en, step(5, { kind: "CHECK", state: "RUNNING" })), "Checking each answer");
  assert.equal(stepLabel(en, step(6, { kind: "SAVE", state: "RUNNING" })), "Saving");
  // A subject wins over a count; a count with nothing to count is none.
  assert.equal(stepLabel(en, step(4, { kind: "WRITE", subject: "Question 3", count: { done: 1, total: 1 }, state: "DONE" })), "Writing Question 3");
  assert.equal(stepLabel(en, step(4, { kind: "WRITE", count: { done: 0, total: 0 }, state: "RUNNING" })), "Writing");
  // Vietnamese says the same.
  assert.equal(stepLabel(flowText.vi, step(4, { kind: "WRITE", count: { done: 3, total: 12 }, state: "RUNNING" })), "Đang soạn câu hỏi 3/12");
});

test("the rail's steps keep the server's order, mark the live and failed ones, and carry documents as cards", () => {
  const docs = new Map([["workspaces/w/items/a", { item: "workspaces/w/items/a", title: "Giáo trình CSDL", collection: "Môn học" }]]);
  const steps = flowSteps(
    en,
    [
      step(1, { kind: "READ", subject: "Giáo trình CSDL", items: ["workspaces/w/items/a"], state: "DONE" }),
      step(2, { kind: "SEARCH", subject: "ERD", items: ["workspaces/w/items/a", "workspaces/w/items/zz"], state: "FAILED" }),
      step(3, { kind: "WRITE", count: { done: 2, total: 5 }, state: "RUNNING" }),
      step(4, { kind: "READ", subject: "Slide tuần 3", items: ["workspaces/w/items/zz"], state: "RUNNING" }),
    ],
    (item) => docs.get(item),
  );
  assert.deepEqual(
    steps.map((s) => [s.name, s.kind, s.live, s.bad ?? false]),
    [
      ["operations/op1/steps/1", "read", false, false],
      ["operations/op1/steps/2", "search", false, true],
      ["operations/op1/steps/3", "write", true, false],
      ["operations/op1/steps/4", "read", true, false],
    ],
  );
  assert.deepEqual(steps[0]!.docs, [{ item: "workspaces/w/items/a", title: "Giáo trình CSDL", collection: "Môn học" }]);
  // A search's item the page has not resolved waits for its title; a read's is a card named after the step.
  assert.deepEqual(steps[1]!.docs, [{ item: "workspaces/w/items/a", title: "Giáo trình CSDL", collection: "Môn học" }]);
  assert.deepEqual(steps[3]!.docs, [{ item: "workspaces/w/items/zz", title: "Slide tuần 3" }]);
  assert.deepEqual(steps[2]!.count, { done: 2, total: 5 });
  assert.equal(steps[2]!.docs, undefined);
});

test("reads that follow one another are one row that stays in place; a failed read and later reads stand apart", () => {
  const read = (n: number, state: OperationStep["state"], items?: string[]) => step(n, { kind: "READ", subject: `Doc ${n}`, state, ...(items ? { items } : {}) });
  const rows = (steps: OperationStep[]) => groupReads(en, flowSteps(en, steps, () => undefined));
  const brief = (steps: OperationStep[]) => rows(steps).map((s) => [s.name.split("/").at(-1), s.label, s.live, s.docs?.map((d) => d.item + (d.reading ? "*" : "")) ?? []]);

  assert.deepEqual(brief([read(1, "DONE", ["a"]), read(2, "RUNNING", ["b"])]), [["1", "Reading Doc 2", true, ["a", "b*"]]]);
  // Done: how many were read, counting one the reader can't open (no item); the same document is shown once.
  assert.deepEqual(brief([read(1, "DONE", ["a"]), read(2, "DONE"), read(3, "DONE", ["a"]), step(4, { kind: "SAVE", state: "RUNNING" })]), [
    ["1", en.step.read(3), false, ["a"]],
    ["4", "Saving", true, []],
  ]);
  assert.deepEqual(brief([read(1, "DONE", ["a"]), read(2, "FAILED", ["b"]), read(3, "DONE", ["c"])]), [
    ["1", en.step.read(1), false, ["a"]],
    ["2", "Reading Doc 2", false, ["b"]],
    ["3", en.step.read(1), false, ["c"]],
  ]);
});

test("a step sent again replaces the one of its name where it stands; a new one is appended", () => {
  let steps = mergeStep([], step(1, { kind: "READ", state: "RUNNING" }));
  steps = mergeStep(steps, step(2, { kind: "WRITE", state: "RUNNING", count: { done: 0, total: 5 } }));
  steps = mergeStep(steps, step(1, { kind: "READ", state: "DONE" }));
  steps = mergeStep(steps, step(2, { kind: "WRITE", state: "RUNNING", count: { done: 3, total: 5 } }));
  assert.deepEqual(
    steps.map((s) => [s.name, s.state, s.count?.done]),
    [
      ["operations/op1/steps/1", "DONE", undefined],
      ["operations/op1/steps/2", "RUNNING", 3],
    ],
  );
});

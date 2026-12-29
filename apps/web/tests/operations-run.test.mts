import assert from "node:assert/strict";
import test from "node:test";

import type { RunEvent, RunState } from "../src/modules/operations/run.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { SseDecoder } = await import("../src/lib/api/sse.ts");
const { MAX_FAILURES, initialRun, reduceRun } = await import("../src/modules/operations/run.ts");
const { watchEvent } = await import("../src/modules/operations/watch.ts");

const OP = "operations/7c1f0e2a";
const fold = (events: readonly RunEvent[], from: RunState = initialRun(OP)) => events.reduce(reduceRun, from);

/* A quiz run as the server streams it (api_design.md "Operations", WatchOperation): one READ per source, WRITE with
   its count rising, CHECK, SAVE, then the final operation. */
const TRANSCRIPT = [
  `id: 1\nevent: operation.step\ndata: {"name":"${OP}/steps/1","kind":"READ","state":"RUNNING","subject":"Giáo trình CSDL","items":["workspaces/w/items/a"],"startTime":"2026-12-26T08:00:00Z"}\n\n`,
  `: ping\n\n`,
  `id: 2\nevent: operation.step\ndata: {"name":"${OP}/steps/1","kind":"READ","state":"DONE","subject":"Giáo trình CSDL","items":["workspaces/w/items/a"],"startTime":"2026-12-26T08:00:00Z","endTime":"2026-12-26T08:00:04Z"}\n\n`,
  `id: 3\nevent: operation.progress\ndata: {"progressPercent":30}\n\n`,
  `id: 4\nevent: operation.step\ndata: {"name":"${OP}/steps/2","kind":"WRITE","state":"RUNNING","count":{"done":0,"total":5}}\n\n`,
  `id: 5\nevent: operation.step\ndata: {"name":"${OP}/steps/2","kind":"WRITE","state":"RUNNING","count":{"done":3,"total":5}}\n\n`,
  `id: 6\nevent: operation.progress\ndata: {"progressPercent":60}\n\n`,
  `id: 7\nevent: something.else\ndata: {"x":1}\n\n`,
  `id: 8\nevent: operation.done\ndata: {"name":"${OP}","done":true,"metadata":{"@type":"type.googleapis.com/bomesh.v1.ArtifactOperationMetadata","artifact":"workspaces/w/artifacts/q1","progressPercent":100},"response":{"name":"workspaces/w/artifacts/q1"}}\n\n`,
].join("");

test("a watch transcript decodes to steps, progress and the final operation; pings and unknown events are nothing", () => {
  const decoder = new SseDecoder();
  // In uneven chunks, as the network delivers them.
  const chunks = [TRANSCRIPT.slice(0, 70), TRANSCRIPT.slice(70, 333), TRANSCRIPT.slice(333)];
  const frames = chunks.flatMap((c) => decoder.push(c)).concat(decoder.end());
  const events = frames.map(watchEvent).filter((e) => e !== null);
  assert.deepEqual(
    events.map((e) => e.type),
    ["step", "step", "progress", "step", "step", "progress", "done"],
  );
  assert.equal(frames.length, 8);
  assert.equal(frames.at(-1)!.id, "8");
  const state = fold(events);
  assert.deepEqual(
    state.steps.map((s) => [s.name, s.kind, s.state, s.count?.done]),
    [
      [`${OP}/steps/1`, "READ", "DONE", undefined],
      [`${OP}/steps/2`, "WRITE", "RUNNING", 3],
    ],
  );
  assert.equal(state.progressPercent, 100);
  assert.equal(state.operation?.done, true);
  assert.equal(state.failures, 0);
});

test("a progress frame without a number, or a payload that is not JSON, is skipped", () => {
  assert.equal(watchEvent({ event: "operation.progress", data: '{"progressPercent":"30"}' }), null);
  assert.equal(watchEvent({ event: "operation.step", data: "{nope" }), null);
  assert.equal(watchEvent({ event: "operation.done", data: "null" }), null);
  assert.deepEqual(watchEvent({ event: "operation.progress", data: '{"progressPercent":42}' }), { type: "progress", percent: 42 });
});

test("progress only rises and is capped; a failed operation keeps the progress it had", () => {
  const up = fold([
    { type: "progress", percent: 40 },
    { type: "progress", percent: 20 },
    { type: "progress", percent: 140 },
  ]);
  assert.equal(up.progressPercent, 100);
  const failed = fold([
    { type: "progress", percent: 55 },
    { type: "done", operation: { name: OP, done: true, error: { code: 14, message: "unavailable" } } },
  ]);
  assert.equal(failed.progressPercent, 55);
  assert.equal(failed.operation?.error?.code, 14);
});

test("a dropped stream counts once; the second drop, or a refusal, means polling", () => {
  const once = fold([{ type: "lost" }]);
  assert.equal(once.failures, 1);
  assert.ok(once.failures < MAX_FAILURES);
  assert.equal(fold([{ type: "lost" }, { type: "lost" }]).failures, MAX_FAILURES);
  assert.equal(fold([{ type: "refused" }]).failures, MAX_FAILURES);
  // What was seen stays through a drop.
  const kept = fold([{ type: "step", step: { name: `${OP}/steps/1`, kind: "SAVE", state: "RUNNING" } }, { type: "lost" }]);
  assert.equal(kept.steps.length, 1);
});

test("a different operation starts over, from what this device saw of it when it did", () => {
  const seen = fold([{ type: "step", step: { name: "operations/x/steps/1", kind: "READ", state: "DONE" } }], initialRun("operations/x"));
  const fresh = fold([{ type: "reset", name: "operations/y" }], seen);
  assert.deepEqual(fresh, initialRun("operations/y"));
  const back = fold([{ type: "reset", name: "operations/x", from: seen }], fresh);
  assert.equal(back, seen);
});

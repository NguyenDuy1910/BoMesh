import assert from "node:assert/strict";
import test from "node:test";

import { batched } from "../src/lib/api/batch.ts";

/** A `send` that records what it was asked and answers each number doubled; a negative one fails alone. */
function recorder() {
  const sent: [string, number[]][] = [];
  const send = async (group: string, queries: number[]) => {
    sent.push([group, queries]);
    return queries.map((q) => (q < 0 ? new Error(`no ${q}`) : q * 2));
  };
  return { sent, send };
}

test("calls made together are one request per group, and identical ones share an answer", async () => {
  const { sent, send } = recorder();
  const ask = batched(send, 10);
  assert.deepEqual(await Promise.all([ask("a", 1), ask("b", 5), ask("a", 2), ask("a", 1)]), [2, 10, 4, 2]);
  assert.deepEqual(sent, [
    ["a", [1, 2]],
    ["b", [5]],
  ]);
  assert.equal(await ask("a", 1), 2);
  assert.equal(sent.length, 3, "a later call is asked again, never answered from an old batch");
});

test("a query that fails alone leaves the others answered", async () => {
  const ask = batched(recorder().send, 10);
  const [good, bad] = await Promise.allSettled([ask("a", 3), ask("a", -1)]);
  assert.deepEqual(good, { status: "fulfilled", value: 6 });
  assert.equal(bad.status === "rejected" && bad.reason.message, "no -1");
});

test("a request that fails, fails every call it carried and no other", async () => {
  const ask = batched(async (_: string, queries: number[]) => {
    if (queries.includes(3)) throw new Error("offline");
    return queries;
  }, 2);
  const settled = await Promise.allSettled([ask("a", 1), ask("a", 2), ask("a", 3), ask("a", 4)]);
  assert.deepEqual(
    settled.map((s) => s.status),
    ["fulfilled", "fulfilled", "rejected", "rejected"],
  );
});

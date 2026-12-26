import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { groupWork } = await import("../src/modules/work/list.ts");

const ME = "workspaces/ute/members/me";
const OTHER = "workspaces/ute/members/other";
const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 26, 12, 0 - minutesAgo)).toISOString();
const work = (name: string, owner: string, state: "GENERATING" | "ACTIVE" | "FAILED", minutesAgo: number) => ({ name: `workspaces/ute/artifacts/${name}`, owner, state, updateTime: at(minutesAgo) });
const names = (list: { name?: string }[]) => list.map((a) => a.name?.split("/").pop());

test("my work being generated is In progress; the rest of mine, failed ones included, is Ready; others' work is Shared", () => {
  const groups = groupWork(
    [work("quiz", ME, "ACTIVE", 30), work("report", ME, "GENERATING", 1), work("review", ME, "FAILED", 10), work("theirs", OTHER, "ACTIVE", 5), work("theirs-live", OTHER, "GENERATING", 0)],
    ME,
  );
  assert.deepEqual(names(groups.active), ["report"]);
  assert.deepEqual(names(groups.ready), ["review", "quiz"]);
  assert.deepEqual(names(groups.shared), ["theirs-live", "theirs"]);
});

test("each section is newest first whatever order the page came in", () => {
  const groups = groupWork([work("a", ME, "ACTIVE", 60), work("b", ME, "ACTIVE", 5), work("c", ME, "ACTIVE", 20), { name: "workspaces/ute/artifacts/d", owner: ME, state: "ACTIVE" }], ME);
  assert.deepEqual(names(groups.ready), ["b", "c", "a", "d"]);
  assert.deepEqual(groups.active, []);
  assert.deepEqual(groups.shared, []);
});

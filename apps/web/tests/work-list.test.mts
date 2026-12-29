import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { groupWork } = await import("../src/modules/work/list.ts");

const ME = "workspaces/ute/members/me";
const OTHER = "workspaces/ute/members/other";
const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 26, 12, 0 - minutesAgo)).toISOString();
const work = (name: string, owner: string, state: "GENERATING" | "ACTIVE" | "FAILED", minutesAgo: number, more: object = { kind: "QUIZ" }) => ({ name: `workspaces/ute/artifacts/${name}`, owner, state, updateTime: at(minutesAgo), ...more });
const names = (list: { name?: string }[]) => list.map((a) => a.name?.split("/").pop());

test("work is grouped by what it is; what is being made, what failed and others' work stand apart", () => {
  const groups = groupWork(
    [
      work("quiz", ME, "ACTIVE", 30),
      work("report", ME, "ACTIVE", 20, { kind: "DRAFT", outline: { chapterCount: 4 } }),
      work("note", ME, "ACTIVE", 15, { kind: "DRAFT" }),
      work("making", ME, "GENERATING", 1),
      work("broken", ME, "FAILED", 10),
      work("theirs", OTHER, "ACTIVE", 5),
      work("theirs-live", OTHER, "GENERATING", 0),
    ],
    ME,
  );
  assert.deepEqual(names(groups.quizzes), ["quiz"]);
  assert.deepEqual(names(groups.reports), ["report"]);
  assert.deepEqual(names(groups.other), ["note"]);
  assert.deepEqual(names(groups.active), ["making"]);
  assert.deepEqual(names(groups.failed), ["broken"]);
  assert.deepEqual(names(groups.shared), ["theirs-live", "theirs"]);
  assert.deepEqual(groups.going, []);
});

test("quizzes in the middle come first, two at most; every quiz is shown once, newest first", () => {
  const rows = [work("a", ME, "ACTIVE", 60), work("b", ME, "ACTIVE", 5), work("c", ME, "ACTIVE", 20), { name: "workspaces/ute/artifacts/d", owner: ME, state: "ACTIVE" as const, kind: "QUIZ" as const }];
  const taking = new Set(rows.filter((r) => !r.name.endsWith("/c")).map((r) => r.name));
  const groups = groupWork(rows, ME, taking);
  assert.deepEqual(names(groups.going), ["b", "a"]);
  assert.deepEqual(names(groups.quizzes), ["c", "d"]);
  assert.deepEqual(names(groupWork(rows, ME).quizzes), ["b", "c", "a", "d"]);
});

test("my quizzes of one title are one card — the one in the middle, else the newest — with the others beside it", () => {
  const quiz = (name: string, displayName: string, minutesAgo: number, more: object = {}) => work(name, ME, "ACTIVE", minutesAgo, { kind: "QUIZ", displayName, ...more });
  const rows = [
    quiz("new", "Luyện tập — Routing", 1),
    quiz("exam", "Thi thử — routing", 2),
    quiz("old", "Practice — Routing", 3),
    quiz("sql", "SQL", 4),
    quiz("class", "Routing", 5, { space: "workspaces/ute/spaces/k1" }),
  ];
  const id = (name: string) => `workspaces/ute/artifacts/${name}`;
  const groups = groupWork(rows, ME);
  assert.deepEqual(names(groups.quizzes), ["new", "sql", "class"]);
  assert.deepEqual([...groups.more].map(([name, list]) => [name, names(list)]), [[id("new"), ["exam", "old"]]]);

  const middle = groupWork(rows, ME, new Set([id("old")]));
  assert.deepEqual([names(middle.going), names(middle.quizzes)], [["old"], ["sql", "class"]]);
  assert.deepEqual(names(middle.more.get(id("old")) ?? []), ["new", "exam"]);
});

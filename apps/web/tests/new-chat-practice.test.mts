import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { practiceHref } = await import("../src/modules/work/kinds.ts");
const { generationInstructions, practiceSetupOf } = await import("../src/modules/work/model.ts");
const { PRACTICE_DEFAULTS, practiceFromParams } = await import("../src/modules/chat/newChat.ts");

const query = (href: string) => new URL(href, "http://x").searchParams;

test("a quiz's setup survives the trip to New chat's Practice", () => {
  const recipe = {
    kind: "QUIZ" as const,
    workflow: "QUIZ" as const,
    title: "Thi thử — Chuẩn hóa",
    sources: ["workspaces/w/items/a", "workspaces/w/items/b"],
    instructions: "Questions: 15\nDifficulty: hard\nFocus: dạng chuẩn 3NF",
    format: "exam" as const,
    minutes: 30,
    count: 15,
  };
  const href = practiceHref(recipe.sources, practiceSetupOf(recipe));
  const q = query(href);
  assert.equal(q.get("mode"), "practice");
  assert.deepEqual(q.get("doc")?.split(","), ["a", "b"]);
  assert.equal(q.get("q"), "dạng chuẩn 3NF");
  assert.deepEqual(practiceFromParams(q), { count: 15, mix: "hard", format: "exam", minutes: 30 });
});

test("values Practice doesn't offer keep the current options; documents alone keep the setup", () => {
  assert.deepEqual(practiceFromParams(query("/chat?mode=practice&count=7&mix=extreme&format=quiz&minutes=0")), PRACTICE_DEFAULTS);
  assert.equal(practiceHref(["workspaces/w/items/a"]), "/chat?mode=practice&doc=a");
});

test("Auto asks for no number, and a quiz made with it reopens on Auto", () => {
  const instructions = generationInstructions("QUIZ", { count: "auto", mix: "easy", focus: "routing" });
  assert.equal(instructions, "Difficulty: easy\nFocus: routing");
  const href = practiceHref(["workspaces/w/items/a"], practiceSetupOf({ kind: "QUIZ", workflow: "QUIZ", title: "Quiz", sources: [], instructions }));
  assert.equal(practiceFromParams(query(href)).count, "auto");
});

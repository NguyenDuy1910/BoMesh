import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { askDocsHref } = await import("../src/modules/work/kinds.ts");
const { exampleQuestions, isDefaultMode, modeForKind, modeHref, modeKeyOf, shownMode, templateRequest, templateText } = await import("../src/modules/chat/newChat.ts");

/** WorkspaceAssistant.modes as the server lists them (Ask first). */
const MODES = [
  { key: "ask", title: "Hỏi", description: "d1", placeholder: "p1" },
  { key: "practice", title: "Luyện tập", description: "d2", placeholder: "p2", templateKind: "QUIZ" },
  { key: "report", title: "Báo cáo", description: "d3", placeholder: "p3", templateKind: "DRAFT" },
] as const;

test("the address names a listed mode; anything else shows the default (the list's first)", () => {
  assert.equal(shownMode(MODES, "report")?.key, "report");
  for (const other of [null, undefined, "", "study", "REPORT"]) assert.equal(shownMode(MODES, other)?.key, "ask");
  assert.equal(shownMode([], "practice"), null);
  assert.equal(modeKeyOf("practice"), "practice");
  assert.equal(modeKeyOf("Bad Key"), null);
  assert.equal(isDefaultMode(MODES, "ask"), true);
  assert.equal(isDefaultMode(MODES, "practice"), false);
});

test("work of a kind is made in the mode whose templates are that kind", () => {
  assert.equal(modeForKind(MODES, "QUIZ")?.key, "practice");
  assert.equal(modeForKind(MODES, "DRAFT")?.key, "report");
  assert.equal(modeForKind(MODES, "STUDY_GUIDE"), null);
  assert.equal(modeForKind([MODES[0]], "QUIZ"), null);
});

test("old links keep working: mode, documents (bare IDs), space, template and text", () => {
  assert.equal(modeHref(null), "/chat");
  assert.equal(modeHref("practice", { docs: ["workspaces/w/items/a", "b"], space: "workspaces/w/spaces/cs101" }), "/chat?mode=practice&doc=a,b&space=cs101");
  assert.equal(modeHref("report", { template: "thesis" }), "/chat?mode=report&template=thesis");
  const q = new URL(modeHref("practice", { q: "  chuẩn hóa  " }), "http://x").searchParams;
  assert.equal(q.get("q"), "chuẩn hóa");
  assert.equal(askDocsHref(["workspaces/w/items/a"], { space: "s1", question: "Tóm tắt" }), "/chat?doc=a&space=s1&q=T%C3%B3m+t%E1%BA%AFt");
  assert.equal(askDocsHref(), "/chat");
});

test("a template tile fills the composer with its title and first example, the example selected", () => {
  const t = { key: "exam", title: { vi: "Thi thử", en: "Mock exam" }, examples: [{ vi: "Đề 40 câu", en: "A 40-question paper" }] };
  const vi = templateRequest(t, "vi");
  assert.equal(vi.text, "Thi thử: Đề 40 câu");
  assert.equal(vi.text.slice(...vi.pick), "Đề 40 câu");
  assert.equal(templateRequest(t, "en").text, "Mock exam: A 40-question paper");
  assert.equal(templateRequest({ key: "quick" }, "vi").text, "quick: ");
  assert.equal(templateText({ en: "x" }, "vi"), "x");
});

test("Ask offers the workspace's starters for the caller's role, else everyone's, else the mode's own examples", () => {
  const ask = { ...MODES[0], examples: [{ title: "Tóm tắt", prompt: "Tóm tắt quy chế", icon: "list", tone: "green" }] };
  const everyone = { title: "Chung", prompt: "Câu chung" };
  const lecturer = { title: "GV", prompt: "Câu cho giảng viên", roles: ["workspaces/w/roles/gv"] };
  const prompts = (...args: Parameters<typeof exampleQuestions>) => exampleQuestions(...args).map((q) => q.prompt);

  assert.deepEqual(exampleQuestions([], ["roles/workspaceMember"], ask), ask.examples);
  assert.deepEqual(prompts(undefined, undefined, null), []);
  assert.deepEqual(prompts([everyone, lecturer], ["workspaces/w/roles/gv"], ask), ["Câu cho giảng viên"]);
  assert.deepEqual(prompts([everyone, lecturer], ["roles/workspaceMember"], ask), ["Câu chung"]);
  // Starters for a role the caller doesn't hold count as none: the mode's examples, never another role's.
  assert.deepEqual(prompts([lecturer], undefined, ask), ["Tóm tắt quy chế"]);
  assert.deepEqual(prompts([everyone, everyone, { prompt: "  " }], [], ask), ["Câu chung"]);
});

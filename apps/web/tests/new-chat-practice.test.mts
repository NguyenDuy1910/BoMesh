import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { practiceHref } = await import("../src/modules/work/kinds.ts");
const { generationInstructions, practiceSetupOf } = await import("../src/modules/work/model.ts");
const { PRACTICE_DEFAULTS, TITLE_MAX, chatHref, chatModeOf, isPracticeStart, practiceFromParams, practiceRequest, practiceStartOf, practiceStarts, practiceTemplateOf, startProblem, templateExamples, templateText, topicTitle } =
  await import("../src/modules/chat/newChat.ts");

const query = (href: string) => new URL(href, "http://x").searchParams;
const DOCS = [
  { name: "21151085_NguyenDinhQuocDuy_BaoCao.docx", item: "workspaces/w/items/a" },
  { name: "Quy chế đào tạo.pdf", item: "workspaces/w/items/b" },
];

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

test("the job lives in the address; anything it doesn't name is Ask", () => {
  assert.equal(chatModeOf("practice"), "practice");
  assert.equal(chatModeOf("report"), "report");
  for (const other of [null, undefined, "", "ask", "study", "compare", "draft", "REPORT"]) assert.equal(chatModeOf(other), "ask");
  assert.equal(chatHref("ask"), "/chat");
  assert.equal(chatHref("practice"), "/chat?mode=practice");
  assert.equal(chatHref("report"), "/chat?mode=report");
});

test("a topic alone is enough: no source, the request lines and the topic, titled by the topic", () => {
  const recipe = practiceRequest("  Chuẩn hóa cơ sở dữ liệu  ", { ...PRACTICE_DEFAULTS, count: 10, mix: "hard" }, []);
  assert.deepEqual(recipe.sources, []);
  assert.equal(recipe.instructions, "Questions: 10\nDifficulty: hard\nFocus: Chuẩn hóa cơ sở dữ liệu");
  assert.equal(recipe.title, "Chuẩn hóa cơ sở dữ liệu");
  assert.equal(recipe.kind, "QUIZ");
  assert.equal(recipe.count, 10);
  assert.equal(recipe.format, "practice");
  assert.equal(recipe.minutes, undefined);
  // Auto asks for no number; a Mock exam keeps its minutes.
  const exam = practiceRequest("Đạo hàm", { count: "auto", mix: "balanced", format: "exam", minutes: 30 }, []);
  assert.equal(exam.instructions, "Difficulty: balanced\nFocus: Đạo hàm");
  assert.deepEqual([exam.count, exam.format, exam.minutes], [undefined, "exam", 30]);
});

test("a topic's title is its first line, at most 120 characters", () => {
  assert.equal(topicTitle("\n  Phụ thuộc hàm   và bao đóng \nChi tiết: chương 5"), "Phụ thuộc hàm và bao đóng");
  const long = "Đ".repeat(200);
  assert.equal([...topicTitle(long)].length, TITLE_MAX);
  assert.ok(topicTitle(long).endsWith("…"));
  assert.equal(topicTitle("x".repeat(TITLE_MAX)), "x".repeat(TITLE_MAX));
  assert.equal(topicTitle("   \n "), "");
});

test("the start needs a topic or a document, then every document ready", () => {
  assert.deepEqual(startProblem("  ", []), { kind: "empty" });
  assert.equal(startProblem("chuẩn hóa", []), null);
  assert.equal(startProblem("", [DOCS[0]]), null);
  assert.deepEqual(startProblem("x", [{ name: "a.pdf", busy: "upload" }]), { kind: "upload", name: "a.pdf" });
  assert.deepEqual(startProblem("", [DOCS[0], { name: "b.pdf", item: "workspaces/w/items/b", busy: "prep" }]), { kind: "prep", name: "b.pdf" });
  assert.deepEqual(startProblem("", [{ name: "scan.pdf", item: "workspaces/w/items/s", bad: "No readable text" }]), { kind: "bad", name: "scan.pdf", why: "No readable text" });
  // Uploading is said before preparing, preparing before what can't be used.
  assert.equal(startProblem("", [{ name: "c", bad: "x" }, { name: "b", busy: "prep" }, { name: "a", busy: "upload" }])?.kind, "upload");
});

test("the text is only what the person typed: documents never reach the focus, the title is not the focus", () => {
  // Documents chosen, nothing typed: no Focus line, and the documents' names are in the title only.
  const fromDocs = practiceRequest("", PRACTICE_DEFAULTS, DOCS);
  assert.deepEqual(fromDocs.sources, ["workspaces/w/items/a", "workspaces/w/items/b"]);
  assert.equal(fromDocs.instructions, "Difficulty: balanced");
  assert.match(fromDocs.title, /21151085_NguyenDinhQuocDuy_BaoCao/);
  // Reopening its setup (New quiz, Add documents, Change setup) carries the documents and no text for the box.
  const setup = practiceSetupOf(fromDocs);
  assert.equal(setup.focus, undefined);
  const reopened = query(practiceHref(fromDocs.sources, setup));
  assert.equal(reopened.has("q"), false);
  assert.deepEqual(reopened.get("doc")?.split(","), ["a", "b"]);
  // A quiz with no request kept on this device (made in chat, or on another device) has only its title: never the box's text.
  const bare = { kind: "QUIZ" as const, workflow: "QUIZ" as const, title: "21151085_NguyenDinhQuocDuy_BaoCao, Quy chế đào tạo", sources: fromDocs.sources };
  assert.equal(practiceSetupOf(bare).focus, undefined);
  assert.equal(query(practiceHref(bare.sources, practiceSetupOf(bare))).has("q"), false);
  // What was typed comes back as typed, with documents or without.
  const typed = practiceRequest("dạng chuẩn 3NF", PRACTICE_DEFAULTS, DOCS);
  assert.equal(query(practiceHref(typed.sources, practiceSetupOf(typed))).get("q"), "dạng chuẩn 3NF");
  const topic = practiceRequest("Đại số quan hệ", PRACTICE_DEFAULTS, []);
  const back = query(practiceHref(topic.sources, practiceSetupOf(topic)));
  assert.equal(back.get("q"), "Đại số quan hệ");
  assert.equal(back.has("doc"), false);
});

/** The server's quiz templates as ListArtifactTemplates returns them (contract §B). */
const TEMPLATES = [
  { name: "workspaces/w/artifactTemplates/quiz-exam", kind: "QUIZ", key: "exam", title: { vi: "Thi thử", en: "Mock exam" }, options: { questions: "15", difficulty: "balanced", minutes: "30" } },
  { name: "workspaces/w/artifactTemplates/quiz-quick", kind: "QUIZ", key: "quick", title: { vi: "Kiểm tra nhanh" }, options: { questions: "5", difficulty: "easy" } },
  { name: "workspaces/w/artifactTemplates/quiz-deep", kind: "QUIZ", key: "deep", title: { vi: "Đào sâu hơn", en: "Go deeper" }, options: { questions: "10", difficulty: "hard" } },
] as const;

test("quick starts are the server's quiz templates: their options as Practice sets them, in the server's order", () => {
  const plain = practiceStarts(TEMPLATES);
  assert.deepEqual(plain.map((s) => s.id), ["exam", "quick", "deep"]);
  assert.deepEqual(plain.map((s) => s.docs), [[], [], []]);
  assert.deepEqual(plain[0].options, { format: "exam", count: 15, minutes: 30, mix: "balanced" });
  assert.deepEqual(plain[1].options, { format: "practice", count: 5, mix: "easy" });
  assert.deepEqual(plain[2].options, { format: "practice", count: 10, mix: "hard" });
  assert.equal(plain[1].template, TEMPLATES[1]);
  assert.equal(plain.some((s) => s.focus), false);
  // A value Practice doesn't offer falls back: Auto count, Balanced, the default minutes; only the `exam` key is timed.
  const odd = practiceStartOf({ key: "custom", options: { questions: "40", difficulty: "brutal", minutes: "90" } });
  assert.deepEqual(odd.options, { format: "practice", count: "auto", mix: "balanced" });
  assert.deepEqual(practiceStartOf({ key: "exam", options: {} }).options, { format: "exam", count: "auto", mix: "balanced", minutes: PRACTICE_DEFAULTS.minutes });
  // A template without a key is nothing to start from.
  assert.deepEqual(practiceStarts([{ kind: "QUIZ" }]), []);
  // The card shows as chosen while Practice is set as it would set it (minutes count only for the Mock exam).
  assert.equal(isPracticeStart({ format: "exam", count: 15, mix: "balanced", minutes: 30 }, plain[0]), true);
  assert.equal(isPracticeStart({ format: "exam", count: 15, mix: "balanced", minutes: 10 }, plain[0]), false);
  assert.equal(isPracticeStart({ format: "practice", count: 5, mix: "easy", minutes: 10 }, plain[1]), true);
  assert.equal(isPracticeStart(PRACTICE_DEFAULTS, plain[1]), false);
});

test("a template's text is read in the reader's language, else Vietnamese, else whatever it has", () => {
  assert.equal(templateText(TEMPLATES[0].title, "en"), "Mock exam");
  assert.equal(templateText(TEMPLATES[1].title, "en"), "Kiểm tra nhanh");
  assert.equal(templateText({ fr: "Examen" }, "en"), "Examen");
  assert.equal(templateText(undefined, "vi"), "");
});

test("weak spots come first, only with missed topics, and a document's name is not a topic", () => {
  const weak = practiceStarts(TEMPLATES, [
    { topic: "Chuẩn hóa", docs: ["a"] },
    { topic: "Đại số quan hệ", docs: ["a", "c"] },
    { topic: "SQL", docs: ["d"] },
  ]);
  assert.deepEqual(weak.map((s) => s.id), ["weak", "exam", "quick", "deep"]);
  assert.equal(weak[0].focus, "Chuẩn hóa, Đại số quan hệ");
  assert.deepEqual(weak[0].docs, ["a", "c"]);
  assert.deepEqual(weak[0].options, { format: "practice", count: "auto", mix: "balanced" });
  assert.equal(weak[0].template, undefined);
  // A part named after its document says nothing to focus on: the document is chosen, its name stays out of the text.
  const named = practiceStarts(TEMPLATES, [{ topic: "Quy chế đào tạo", docs: ["b"] }, { topic: "21151085_NguyenDinhQuocDuy_BaoCao", docs: ["a"] }], ["Quy chế đào tạo", "21151085_NguyenDinhQuocDuy_BaoCao.docx"]);
  assert.equal(named[0].id, "weak");
  assert.equal(named[0].focus, undefined);
  assert.deepEqual(named[0].docs, ["b", "a"]);
  // Nothing missed, and a topic that is only a name with no document: no weak start.
  assert.deepEqual(practiceStarts(TEMPLATES, []).map((s) => s.id), ["exam", "quick", "deep"]);
  assert.deepEqual(practiceStarts(TEMPLATES, [{ topic: "Quy chế đào tạo", docs: [] }], ["Quy chế đào tạo"]).map((s) => s.id), ["exam", "quick", "deep"]);
});

test("a tile sets the chips; the chips say which tile is chosen, and only then are its examples offered", () => {
  const withExamples = TEMPLATES.map((t) => (t.key === "quick" ? { ...t, examples: [{ vi: "Kiểm tra nhanh chương 1", en: "Quick check of chapter 1" }] } : t));
  const quick = practiceStartOf(withExamples[1]);
  // Pressing the Quick check tile: Practice is set as its options; its examples wait under the text.
  const set = { ...PRACTICE_DEFAULTS, ...quick.options };
  assert.equal(practiceTemplateOf(withExamples, set)?.key, "quick");
  assert.deepEqual(templateExamples(practiceTemplateOf(withExamples, set), "en"), ["Quick check of chapter 1"]);
  // A chip changed by hand (another count): no tile is chosen any more, so no examples.
  assert.equal(practiceTemplateOf(withExamples, { ...set, count: 15 }), undefined);
  assert.deepEqual(templateExamples(practiceTemplateOf(withExamples, { ...set, count: 15 }), "en"), []);
  // The defaults match no template; the request carries the chips' values.
  assert.equal(practiceTemplateOf(withExamples, PRACTICE_DEFAULTS), undefined);
  assert.equal(practiceRequest("Chương 1", set, []).instructions, "Questions: 5\nDifficulty: easy\nFocus: Chương 1");
  // The Mock exam tile: its minutes count too.
  const exam = { ...PRACTICE_DEFAULTS, ...practiceStartOf(withExamples[0]).options } as typeof PRACTICE_DEFAULTS;
  assert.equal(practiceTemplateOf(withExamples, exam)?.key, "exam");
  assert.equal(practiceTemplateOf(withExamples, { ...exam, minutes: 10 }), undefined);
});

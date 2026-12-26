import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { reportHref } = await import("../src/modules/work/kinds.ts");
const { isReportRecipe } = await import("../src/modules/work/model.ts");
const { STANDARD_LAYOUT } = await import("../src/modules/work/docx-layout.ts");
const { AUTO_TYPE, layoutOf, reportFromParams, reportRequest, reportRequestOf, reportTypeLines, reportTypeTitle, templateExamples, templateOf } = await import("../src/modules/chat/newChat.ts");

const query = (href: string) => new URL(href, "http://x").searchParams;
const SAMPLE = { font: "Arial", size: 12, line: 1.15, top: 2, bottom: 2, left: 3.5, right: 2, page_number: "bottom-right", header: "none" } as const;
const DRAFT = { name: "KhoaLuan_ban-nhap.docx", item: "workspaces/w/items/11111111-2222-3333-4444-555555555555", draft: true };
const DOC = { name: "Chương 5 — Chuẩn hóa.pdf", item: "workspaces/w/items/d1" };

test("a topic alone starts a report: a draft with the Report line, then the person's words", () => {
  const recipe = reportRequest("Thiết kế cơ sở dữ liệu đăng ký học phần\nTối đa 20 trang, có sơ đồ ERD", { type: "auto", layout: null }, []);
  assert.equal(recipe.kind, "DRAFT");
  assert.equal(recipe.workflow, "DRAFT");
  assert.deepEqual(recipe.sources, []);
  assert.equal(recipe.instructions, "Report: auto\nThiết kế cơ sở dữ liệu đăng ký học phần\nTối đa 20 trang, có sơ đồ ERD");
  assert.equal(recipe.title, "Thiết kế cơ sở dữ liệu đăng ký học phần");
  assert.equal(isReportRecipe(recipe), true);
});

test("the type, the sample's layout and the unfinished file are lines the server reads, in that order", () => {
  const recipe = reportRequest("  Chuẩn hóa lược đồ quan hệ ", { type: "thesis", layout: SAMPLE }, [DOC, DRAFT]);
  assert.deepEqual(recipe.instructions?.split("\n"), [
    "Report: thesis",
    'Layout: {"font":"Arial","size":12,"line":1.15,"top":2,"bottom":2,"left":3.5,"right":2,"page_number":"bottom-right","header":"none"}',
    "Continue: 11111111-2222-3333-4444-555555555555",
    "Chuẩn hóa lược đồ quan hệ",
  ]);
  // The documents and the draft file are all sources; the draft is one of them.
  assert.deepEqual(recipe.sources, [DOC.item, DRAFT.item]);
  // The layout line holds exactly the header's keys, whatever else the object carried.
  const extra = reportRequest("x", { type: "course", layout: { ...SAMPLE, extra: 1 } as never }, []);
  assert.deepEqual(Object.keys(JSON.parse(extra.instructions!.split("\n")[1].slice("Layout: ".length))), ["font", "size", "line", "top", "bottom", "left", "right", "page_number", "header"]);
});

test("without a topic the report is titled by the draft file, else by the first document", () => {
  assert.equal(reportRequest("", { type: "auto", layout: null }, [DOC, DRAFT]).title, "KhoaLuan_ban-nhap");
  assert.equal(reportRequest("", { type: "auto", layout: null }, [DOC]).title, "Chương 5 — Chuẩn hóa");
  assert.equal(reportRequest("", { type: "auto", layout: null }, [DOC, DRAFT]).instructions, "Report: auto\nContinue: 11111111-2222-3333-4444-555555555555");
  // A file still without its item is no source yet (the start waits for it) and is never named as the draft.
  assert.equal(reportRequest("Đề tài", { type: "auto", layout: null }, [{ name: "up.docx", draft: true }]).instructions, "Report: auto\nĐề tài");
  const long = reportRequest("Đ".repeat(300), { type: "auto", layout: null }, []);
  assert.equal([...long.title].length, 120);
});

test("a request reads back as it was set up: type, layout, draft and the person's own words", () => {
  const recipe = reportRequest("Chuẩn hóa\nYêu cầu: có ví dụ", { type: "internship", layout: SAMPLE }, [DOC, DRAFT]);
  assert.deepEqual(reportRequestOf(recipe.instructions), { type: "internship", layout: SAMPLE, draft: "11111111-2222-3333-4444-555555555555", text: "Chuẩn hóa\nYêu cầu: có ví dụ" });
  assert.deepEqual(reportRequestOf("Report: auto"), { type: "auto", layout: null, draft: undefined, text: "" });
  // Keys in any case; the first occurrence wins, a later one is the person's text; a broken layout is the standard one.
  assert.deepEqual(reportRequestOf("report: Course\nLAYOUT: {oops\nNói về Report: mẫu\nReport: thesis"), { type: "course", layout: null, draft: undefined, text: "Nói về Report: mẫu\nReport: thesis" });
  // Not a report request; a type this deployment may not offer still reads back as written (the server names the types).
  assert.equal(reportRequestOf("Write a proposal: …"), null);
  assert.equal(reportRequestOf("Report: lesson-plan")?.type, "lesson-plan");
  assert.equal(reportRequestOf("Report: Not a key"), null);
  assert.equal(reportRequestOf(undefined), null);
});

test("a layout is taken only when every value is one a report offers", () => {
  assert.deepEqual(layoutOf(STANDARD_LAYOUT), STANDARD_LAYOUT);
  assert.deepEqual(layoutOf({ ...SAMPLE, extra: true }), SAMPLE);
  assert.equal(layoutOf({ ...SAMPLE, font: "Comic Sans MS" }), null);
  assert.equal(layoutOf({ ...SAMPLE, size: 11 }), null);
  assert.equal(layoutOf({ ...SAMPLE, left: 6 }), null);
  assert.equal(layoutOf({ ...SAMPLE, page_number: "middle" }), null);
  assert.equal(layoutOf({ ...SAMPLE, header: "text" }), null);
  assert.equal(layoutOf({ ...SAMPLE, line: "1.5" }), null);
  assert.equal(layoutOf(null), null);
  assert.equal(layoutOf("Arial"), null);
});

test("a report's setup survives the trip back to New chat's Report", () => {
  const recipe = reportRequest("Chuẩn hóa", { type: "project", layout: SAMPLE }, [DOC, DRAFT]);
  const request = reportRequestOf(recipe.instructions)!;
  const q = query(reportHref(recipe.sources, { type: request.type, topic: request.text, draft: request.draft, layout: request.layout }));
  assert.equal(q.get("mode"), "report");
  assert.deepEqual(q.get("doc")?.split(","), ["d1", "11111111-2222-3333-4444-555555555555"]);
  assert.equal(q.get("q"), "Chuẩn hóa");
  const start = reportFromParams(q);
  assert.equal(start.type, "project");
  assert.deepEqual(start.layout, SAMPLE);
  assert.deepEqual(start.sample, { name: null, layout: SAMPLE, notes: [], headerText: null });
  assert.equal(start.draftItem, "11111111-2222-3333-4444-555555555555");
  // An address that names nothing (or names it wrongly: not a key the server could have) keeps what is set.
  const kept = reportFromParams(query("/chat?mode=report&type=Not%20a%20key&layout=%7Bbroken"));
  assert.deepEqual([kept.type, kept.layout, kept.draftItem], ["auto", null, null]);
  assert.equal(reportFromParams(query("/chat?mode=report&type=Thesis")).type, "thesis");
  assert.equal(reportHref(), "/chat?mode=report");
});

/** A DRAFT template as ListArtifactTemplates returns it (contract §B). */
const THESIS = {
  name: "workspaces/w/artifactTemplates/draft-thesis",
  kind: "DRAFT",
  key: "thesis",
  title: { vi: "Khóa luận tốt nghiệp", en: "Graduation thesis" },
  instructions: "Report: thesis",
  examples: [{ vi: "Xây dựng hệ thống quản lý thư viện", en: "Building a library management system" }],
  outline: { cover: ["school"], front: ["declaration", "acknowledgements", "summary", "contents", "figures", "tables", "abbreviations"], chapters: { min: 4, max: 6 } },
} as const;

test("a chosen template's instructions are the request's first lines; Auto, or a type without its template, is the Report line", () => {
  assert.deepEqual(reportTypeLines({ type: AUTO_TYPE }), ["Report: auto"]);
  assert.deepEqual(reportTypeLines({ type: "thesis" }), ["Report: thesis"]);
  assert.deepEqual(reportTypeLines({ type: "thesis", instructions: THESIS.instructions }), ["Report: thesis"]);
  // Several lines, blank ones and stray spaces: each line as the server reads it.
  assert.deepEqual(reportTypeLines({ type: "thesis", instructions: "Report: thesis \n\n  Style: formal\n" }), ["Report: thesis", "Style: formal"]);
  // Empty instructions say nothing: the Report line stands in.
  assert.deepEqual(reportTypeLines({ type: "thesis", instructions: "  \n" }), ["Report: thesis"]);
  const recipe = reportRequest("Chuẩn hóa", { type: "thesis", instructions: "Report: thesis\nStyle: formal", layout: SAMPLE }, [DOC, DRAFT]);
  assert.deepEqual(recipe.instructions?.split("\n").slice(0, 4), ["Report: thesis", "Style: formal", 'Layout: {"font":"Arial","size":12,"line":1.15,"top":2,"bottom":2,"left":3.5,"right":2,"page_number":"bottom-right","header":"none"}', "Continue: 11111111-2222-3333-4444-555555555555"]);
  assert.equal(reportRequestOf(recipe.instructions)?.type, "thesis");
});

test("the type's name: Auto's own, the template's title in the reader's language, else the key as written", () => {
  const t = { autoType: "Auto type" };
  assert.equal(reportTypeTitle(t, AUTO_TYPE, undefined, "en"), "Auto type");
  assert.equal(reportTypeTitle(t, "thesis", THESIS, "en"), "Graduation thesis");
  assert.equal(reportTypeTitle(t, "thesis", THESIS, "vi"), "Khóa luận tốt nghiệp");
  assert.equal(reportTypeTitle(t, "thesis", undefined, "en"), "thesis");
  assert.equal(templateOf([THESIS], "thesis"), THESIS);
  assert.equal(templateOf([THESIS], "course"), undefined);
  assert.equal(templateOf([THESIS], AUTO_TYPE), undefined);
});

test("examples are offered only while a template is chosen: its first three, in the reader's language", () => {
  const many = { ...THESIS, examples: [{ vi: "Một", en: "One" }, { vi: "Hai" }, { en: "Three" }, { vi: "Bốn", en: "Four" }] };
  assert.deepEqual(templateExamples(templateOf([many], "thesis"), "en"), ["One", "Hai", "Three"]);
  assert.deepEqual(templateExamples(templateOf([many], "thesis"), "vi"), ["Một", "Hai", "Three"]);
  // Auto (no template) and a type the server doesn't offer: nothing to fill the box with.
  assert.deepEqual(templateExamples(templateOf([many], AUTO_TYPE), "vi"), []);
  assert.deepEqual(templateExamples(templateOf([many], "course"), "vi"), []);
  assert.deepEqual(templateExamples({ ...THESIS, examples: undefined }, "vi"), []);
});

test("the chosen tile's lines lead the request; a sample read in the browser adds the Layout line, removing it takes the line away", () => {
  // The tile chosen (its template's instructions) and the sample's layout, as the chips say them.
  const withBoth = reportRequest("Ứng dụng IoT trong nông nghiệp thông minh", { type: "project", instructions: "Report: project", layout: SAMPLE }, []);
  assert.deepEqual(withBoth.instructions?.split("\n").slice(0, 2), ["Report: project", 'Layout: {"font":"Arial","size":12,"line":1.15,"top":2,"bottom":2,"left":3.5,"right":2,"page_number":"bottom-right","header":"none"}']);
  // × on the layout chip: the standard layout, said nowhere.
  const standard = reportRequest("Ứng dụng IoT trong nông nghiệp thông minh", { type: "project", instructions: "Report: project", layout: null }, []);
  assert.deepEqual(standard.instructions?.split("\n"), ["Report: project", "Ứng dụng IoT trong nông nghiệp thông minh"]);
  // × on the type chip: back to Auto, the layout kept.
  const auto = reportRequest("Đề tài", { type: AUTO_TYPE, layout: SAMPLE }, []);
  assert.equal(auto.instructions?.split("\n")[0], "Report: auto");
  assert.equal(reportRequestOf(auto.instructions)?.layout?.font, "Arial");
});

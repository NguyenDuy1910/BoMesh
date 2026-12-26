import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { Block, Header, ReportText } from "../src/modules/work/report/model.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const m = await import("../src/modules/work/report/model.ts");
const { readYaml, scalar, YamlError } = await import("../src/modules/work/report/yaml.ts");

/* The fixtures are shared with the server's package (`tests/bomesh/services/artifacts/test_report_text.py` writes the
   JSON): both sides must read every text to the same header, blocks, sections, numbers and checks. */
const FIXTURES = new URL("../../../tests/fixtures/report/", import.meta.url);
const NAMES = ["standard", "thesis-gaps", "english", "handwritten"] as const;
const read = (name: string) => readFileSync(new URL(name, FIXTURES), "utf8");
const fixture = (name: string) => ({ text: read(`${name}.md`), expected: JSON.parse(read(`${name}.json`)) as Record<string, unknown> });
const report = (name: string) => m.parseReport(read(`${name}.md`));

/** The header as the server dumps it to JSON: absent keys left out, maps for abbreviations and references. */
function headerJson(h: Header): Record<string, unknown> {
  const { abbreviations, references, ...rest } = h;
  return {
    ...rest,
    abbreviations: Object.fromEntries(abbreviations.map((a) => [a.short, a.meaning])),
    references: Object.fromEntries(references.map(({ key, ...r }) => [key, r])),
  };
}

function blockJson(b: Block): Record<string, unknown> {
  const out: Record<string, unknown> = { kind: b.kind, start: b.start, end: b.end };
  if (b.kind === "heading") Object.assign(out, { level: b.level, title: b.title, numbered: b.numbered, appendix: b.appendix });
  if (b.kind === "table" || b.kind === "figure") Object.assign(out, { caption: b.caption, name: b.name });
  if (b.kind === "figure") out.src = b.src;
  return out;
}

for (const name of NAMES) {
  test(`fixture ${name}: the web reads what the server reads`, () => {
    const { text, expected } = fixture(name);
    assert.equal(m.isReport(text), true);
    const r = m.parseReport(text);
    assert.equal(m.serializeReport(r), text, "parse then serialize keeps every byte");
    assert.deepEqual(headerJson(r.header), expected.header);
    assert.equal(m.withHeader(r, r.header).headerSource, expected.canonicalHeader);
    const blocks = m.blocksOf(r);
    for (const b of blocks) assert.equal(b.text, r.body.slice(b.start, b.end));
    assert.deepEqual(blocks.map(blockJson), expected.blocks);
    const at = new Map(blocks.map((b, i) => [b.start, i]));
    assert.deepEqual(
      m.sectionsOf(r).map((s) => ({ index: s.index, level: s.level, title: s.title, numbered: s.numbered, appendix: s.appendix, number: s.number, empty: s.empty, hasGap: s.hasGap, blocks: s.blocks.map((b) => at.get(b.start)) })),
      expected.sections,
    );
    const n = m.numberingOf(r);
    assert.deepEqual({ captions: Object.fromEntries(n.captions), captionLabels: n.captionLabels, citations: n.citations }, expected.numbering);
    assert.deepEqual(m.checksOf(r), expected.checks);
  });

  test(`fixture ${name}: the canonical header reads back to the same header and is stable`, () => {
    const r = report(name);
    const again = m.withHeader(r, r.header);
    assert.equal(again.body, r.body);
    assert.deepEqual(m.parseReport(m.serializeReport(again)).header, r.header);
    assert.equal(m.withHeader(again, again.header).headerSource, again.headerSource);
  });
}

test("the fixed words are the server's", () => {
  assert.deepEqual({ vi: m.labelsOf("vi"), en: m.labelsOf("en") }, JSON.parse(read("labels.json")));
});

/* ── What is and is not a report ── */

test("only a header holding report: 1 makes a draft a report", () => {
  assert.equal(m.isReport("# Thông báo\n\nNội dung."), false);
  assert.equal(m.isReport("---\ntitle: x\n---\n\n# A\n"), false);
  assert.equal(m.isReport("---\nreport: 2\n---\n"), false);
  assert.equal(m.isReport("---\nreport: 1\n"), false, "the header is not closed");
  assert.equal(m.isReport("---\nreport:1\n---\n"), false, "a blank follows the colon");
  assert.equal(m.isReport("---\nreport: 1 # version\ntype: course\n---"), true);
  assert.equal(m.isReport(null), false);
  assert.equal(m.isReport(undefined), false);
  assert.throws(() => m.parseReport("# Bản nháp thường"), /not a report/);
});

/* ── The header subset ── */

const withHeaderLines = (...lines: string[]) => `---\nreport: 1\ntype: course\n${lines.join("\n")}\n---\n`;
const refuses = (pattern: RegExp, ...lines: string[]) => assert.throws(() => m.parseReport(withHeaderLines(...lines)), (e: unknown) => e instanceof m.ReportError && pattern.test(e.message), lines.join(" / "));

test("the header reader refuses what it cannot read, naming the line or the key", () => {
  refuses(/line 4: Anchors and aliases/, "title: &t Báo cáo");
  refuses(/Anchors and aliases/, "school: *t");
  refuses(/Tags are not read/, "title: !!str 5");
  refuses(/must end on its line/, 'title: "Một tiêu đề', '  dài hai dòng"');
  refuses(/must fit on one line/, "title: Một tiêu đề", "  dài hai dòng");
  refuses(/flow map must end on its line/, "layout: {font: Arial,", "  size: 13}");
  refuses(/written twice/, "title: A", "title: B");
  refuses(/must be quoted/, "place_date: 2026-12-25");
  refuses(/must be quoted/, "title: a: b");
  refuses(/Expected "key: value"/, "title: A", "...");
  refuses(/block scalar is not allowed here/, "front: [|, contents]");
  refuses(/Complex keys/, "? a", ": b");
  refuses(/Indent with spaces/, "students:", "\t- {name: A}");
});

test("the header's values are checked like the server's", () => {
  refuses(/^student_id|students\[0\]\.student_id: must be text/, "students:", "  - {name: A, student_id: 22110101}");
  refuses(/^title: must be text/, "title: 2026");
  refuses(/^title: must be text/, "title: true");
  refuses(/^colour: unknown key/, "colour: red");
  refuses(/^layout\.colour: unknown key/, "layout: {colour: red}");
  refuses(/^layout\.size: must be less than or equal to 14/, "layout: {size: 15}");
  refuses(/^layout\.top: must be greater than or equal to 1/, "layout: {top: 0.5}");
  refuses(/^layout\.font: must be/, "layout: {font: Comic Sans}");
  refuses(/^layout\.size: must be a number/, 'layout: {size: "13"}');
  refuses(/^front\[1\]: must be/, "front: [contents, cover]");
  refuses(/^front: lists contents twice/, "front: [contents, contents]");
  refuses(/^references: the key "a b"/, "references:", '  "a b": {text: x}');
  refuses(/^references\.a\.source: must be a \/doc\/… address/, "references:", "  a: {text: x, source: https://example.com}");
  refuses(/^logo: must be a \/doc\/… address/, "logo: logo.png");
  refuses(/^draft: must be a \/doc\/… address/, "draft: notes.docx");
  refuses(/^title: must have at most 500 characters/, `title: ${"a".repeat(501)}`);
  refuses(/^title: must be one line/, 'title: "a\\nb"');
  refuses(/^summary: holds a control character/, 'summary: "a\\x07b"');
  refuses(/^students: must have at most 10 items/, "students:", ...Array.from({ length: 11 }, () => "  - {name: A}"));
  assert.throws(() => m.parseReport("---\nreport: 1\n---\n"), /^ReportError: type: is required/);
  assert.throws(() => m.parseReport(`---\nreport: 1\ntype: course\nsummary: "${"a".repeat(66_000)}"\n---\n`), /larger than 64 KiB/);
});

test("an empty value is a present, empty text; an empty collection is not there; an empty draft is absent", () => {
  const h = m.parseReport(withHeaderLines("course:", "supervisor: ~", "students:", "references:", 'draft: ""', "logo:")).header;
  assert.equal(h.course, "");
  assert.equal(h.supervisor, "");
  assert.equal(h.logo, "");
  assert.equal(h.draft, undefined);
  assert.equal(h.title, undefined);
  assert.deepEqual(h.students, []);
  assert.deepEqual(h.references, []);
  assert.deepEqual(h.layout, m.STANDARD);
});

test("a scalar is written plain only when it reads back as the same text", () => {
  assert.equal(scalar("Khóa luận tốt nghiệp"), "Khóa luận tốt nghiệp");
  assert.equal(scalar("/doc/abc"), "/doc/abc");
  for (const text of ["", "22110101", "50%", "TP. Hồ Chí Minh, 2026", "a: b", "a #b", "[x]", "{x}", " a", "a ", "Yes", "null", "n", "/doc/abc?rev=3", "a\tb", "- a", '"a"'])
    assert.match(scalar(text), /^"/, `quoted: ${JSON.stringify(text)}`);
  assert.equal(scalar('a "b" \\ c\nd'), '"a \\"b\\" \\\\ c\\nd"');
  // Every text a header may hold survives writing and reading.
  for (const text of ["", "Yes", "~", "1.5", "2026-12-25", 'Trang "W3Schools": SQL', "a\nb\n\nc", "tab\there", "50%", "x, y", "[CẦN BỔ SUNG: tên]", "/doc/a?rev=3", "@key", "`code`", "a # b", "'quoted'"]) {
    assert.equal(readYaml(`k: ${scalar(text)}\n`) instanceof Map && (readYaml(`k: ${scalar(text)}\n`) as Map<string, unknown>).get("k"), text);
    assert.equal(((readYaml(`m: {a: ${scalar(text)}, b: 1}\n`) as Map<string, unknown>).get("m") as Map<string, unknown>).get("a"), text);
  }
  assert.ok(new YamlError("tabs", 3).message.startsWith("line 3: Indent with spaces"));
});

test("a draft key and a reference source are kept through a header re-dump", () => {
  const r = report("thesis-gaps");
  assert.equal(r.header.draft, "/doc/00000000-0000-0000-0000-000000000009");
  const next = m.setCover(r, { supervisor: "TS. Lê Văn Bình" });
  assert.equal(next.header.draft, r.header.draft);
  assert.equal(next.header.references.find((x) => x.key === "baigiang")?.source, "/doc/00000000-0000-0000-0000-000000000002?rev=3");
  assert.match(next.headerSource, /\ndraft: \/doc\/00000000-0000-0000-0000-000000000009\n/);
  assert.match(next.headerSource, /source: "\/doc\/00000000-0000-0000-0000-000000000002\?rev=3"\}/);
  assert.equal(next.body, r.body);
});

/* ── Edits keep every other byte ── */

/** `body` with [start, end) replaced and every other byte as it was: what an edit of one place must give. */
const spliced = (body: string, start: number, end: number, text: string) => body.slice(0, start) + text + body.slice(end);

const standard = () => report("standard");
const sectionTitled = (r: ReportText, title: string) => m.sectionsOf(r).find((s) => s.title === title)!;

test("replaceBlock and replaceSectionText change one place and refuse a change of outline", () => {
  const r = standard();
  const s = sectionTitled(r, "Mô hình quan hệ");
  const next = m.replaceBlock(r, s.index, 1, "\n\nĐoạn mới [@codd].\r\n\n");
  assert.equal(next.body, spliced(r.body, s.blocks[0]!.start, s.blocks[0]!.end, "Đoạn mới [@codd]."));
  assert.equal(next.headerSource, r.headerSource);
  assert.throws(() => m.replaceBlock(r, s.index, 1, "# Chương lạ"), /change the outline/);
  assert.throws(() => m.replaceBlock(r, s.index, 1, "```\nmã chưa đóng"), /change the outline/);
  assert.throws(() => m.replaceBlock(r, s.index, 9, "x"), /there is no block 9/);
  assert.throws(() => m.replaceSectionText(r, 99, "x"), /there is no section 99/);

  const cleared = m.replaceSectionText(r, s.index, "");
  assert.equal(m.sectionsOf(cleared)[s.index - 1]!.empty, true);
  assert.equal(m.sectionMarkdown(cleared, s.index), "");
  const filled = m.replaceSectionText(cleared, s.index, m.sectionMarkdown(r, s.index));
  assert.equal(filled.body, r.body, "clearing then writing the same text back gives the same body");
  assert.equal(m.replaceSectionText(cleared, s.index, "  \n"), cleared);

  const last = m.sectionsOf(r).at(-1)!;
  const emptied = m.replaceSectionText(r, last.index, "");
  assert.ok(emptied.body.endsWith(`${last.heading.text}\n`));
  assert.ok(m.replaceSectionText(emptied, last.index, "Hết.").body.endsWith(`${last.heading.text}\n\nHết.\n`));
});

test("removing a block takes the blank lines after it, or before it at the end of the body", () => {
  const r = standard();
  const s = sectionTitled(r, "Phụ thuộc hàm và dạng chuẩn");
  const [first, table] = s.blocks;
  const without = m.replaceBlock(r, s.index, 1, "");
  assert.equal(without.body, spliced(r.body, first!.start, table!.start, ""));
  const end = m.sectionsOf(r).at(-1)!;
  const cut = m.replaceBlock(r, end.index, end.blocks.length, "");
  assert.ok(cut.body.endsWith(`${end.blocks.length > 1 ? end.blocks.at(-2)!.text : end.heading.text}\n`));
  assert.equal(m.deleteBlockAt(r, first!.start).body, without.body);
});

test("citations, names and captions survive edits made elsewhere", () => {
  let r = standard();
  const table = m.blocksOf(r).find((b) => b.name === "dang-chuan")!;
  const figure = m.blocksOf(r).find((b) => b.kind === "figure")!;
  const before = { table: table.text, figure: figure.text, numbering: m.numberingOf(r) };
  r = m.renameHeading(r, sectionTitled(r, "Mô hình quan hệ").index, "Mô hình dữ liệu quan hệ");
  r = m.setNumbered(r, sectionTitled(r, "Kết luận").index, true);
  r = m.insertAfter(r, m.sectionsOf(r)[0]!.blocks[0]!.start, "Một đoạn mới ở phần mở đầu.").report;
  r = m.setCover(r, { class_code: "DBSY230184" });
  r = m.setLayout(r, { line: 1.2, left: 3.5 });
  r = m.toggleFront(r, "declaration");
  r = m.addReference(r, "C. J. Date, An Introduction to Database Systems, 2003.").report;
  const blocks = m.blocksOf(r);
  assert.equal(blocks.find((b) => b.name === "dang-chuan")!.text, before.table);
  assert.equal(blocks.find((b) => b.kind === "figure")!.text, before.figure);
  const now = m.numberingOf(r);
  assert.deepEqual([...now.captions], [...before.numbering.captions]);
  assert.deepEqual(now.citations, before.numbering.citations);
  assert.deepEqual(m.parseReport(m.serializeReport(r)).header, r.header);
  assert.equal(r.header.front[0], "declaration", "a part turned on takes its usual place");
  assert.equal(r.header.references.at(-1)!.key, "date2003");
});

test("each structural edit touches only its own place", () => {
  const r = standard();
  const s = sectionTitled(r, "Yêu cầu nghiệp vụ");
  const [paragraph, list] = s.blocks;

  const renamed = m.renameHeading(r, s.index, "  Yêu cầu   của nghiệp vụ {-} ");
  assert.equal(renamed.body, spliced(r.body, s.heading.start, s.heading.end, "## Yêu cầu của nghiệp vụ"));
  assert.equal(m.renameHeading(r, s.index, "   "), r);

  const off = m.setNumbered(r, s.index, false);
  assert.equal(off.body, spliced(r.body, s.heading.end, s.heading.end, " {-}"));
  assert.equal(m.setNumbered(off, s.index, true).body, r.body);
  assert.equal(m.renameHeading(off, s.index, "Yêu cầu").body.includes("## Yêu cầu {-}\n"), true, "a rename keeps the numbering mark");

  const moved = m.moveBlockAt(r, paragraph!.start, 1);
  assert.equal(moved.report.body.length, r.body.length);
  assert.equal(m.sectionsOf(moved.report)[s.index - 1]!.blocks.map((b) => b.kind).join(), "list,paragraph");
  assert.equal(moved.report.body.slice(moved.start, moved.start + paragraph!.text.length), paragraph!.text);
  assert.equal(m.moveBlockAt(moved.report, moved.start, -1).report.body, r.body);
  assert.equal(m.canMoveBlock(m.blocksOf(r), paragraph!.start, -1), false, "a heading is not a neighbour to swap with");
  assert.equal(m.canMoveBlock(m.blocksOf(r), list!.start, 1), false);
  assert.equal(m.moveBlockAt(r, list!.start, 1).report, r);

  const added = m.insertAfter(r, list!.start, "Đoạn thêm.");
  assert.equal(added.report.body, spliced(r.body, list!.end, list!.end, "\n\nĐoạn thêm."));
  assert.equal(added.report.body.slice(added.start, added.start + 10), "Đoạn thêm.");
  const under = m.insertAfter(r, s.heading.start, "Ngay dưới tiêu đề.");
  assert.equal(m.sectionsOf(under.report)[s.index - 1]!.blocks[0]!.text, "Ngay dưới tiêu đề.");
  assert.deepEqual(m.locateBlock(under.report, under.start), { section: s.index, block: 1 });
  const top = m.insertAfter(r, null, "Trước mọi tiêu đề.");
  assert.equal(m.unsectionedOf(top.report)[0]!.text, "Trước mọi tiêu đề.");
  assert.deepEqual(m.sectionsOf(top.report).map((x) => x.heading.text), m.sectionsOf(r).map((x) => x.heading.text));
});

test("a section is added where a heading of its level belongs", () => {
  const r = standard();
  const titles = (x: ReportText) => m.sectionsOf(x).map((s) => `${"#".repeat(s.level)}${s.number ? ` ${s.number}` : ""} ${s.title}`);
  const schema = sectionTitled(r, "Lược đồ quan hệ"); // 2.3, with 2.3.1 and 2.3.2 under it
  const same = m.insertSection(r, schema.index, { level: 2, title: "Mục mới", numbered: true });
  assert.equal(titles(same.report)[same.index - 1], "## 2.4 Mục mới");
  assert.equal(same.index, schema.index + 3, "after everything under it");
  const child = m.insertSection(r, schema.index, { level: 3, title: "Mục con", numbered: true });
  assert.equal(titles(child.report)[child.index - 1], "### 2.3.3 Mục con");
  const chapter = m.insertSection(r, schema.index, { level: 1, title: "Chương mới", numbered: true });
  assert.equal(titles(chapter.report)[chapter.index - 1], "# 3 Chương mới");
  assert.equal(titles(chapter.report)[chapter.index], "# 4 Cài đặt và đánh giá");
  const end = m.insertSection(r, m.sectionsOf(r).length, { level: 1, title: "Phụ lục A", numbered: true });
  assert.ok(end.report.body.endsWith("\n\n# Phụ lục A\n"));
  assert.equal(m.sectionsOf(end.report).at(-1)!.appendix, true);
  const first = m.insertSection(r, 0, { level: 1, title: "Lời nói đầu", numbered: false });
  assert.equal(first.index, 1);
  assert.ok(first.report.body.startsWith("\n# Lời nói đầu {-}\n\n# Mở đầu {-}\n"));
  for (const x of [same, child, chapter, end, first]) {
    assert.equal(m.sectionsOf(x.report).length, m.sectionsOf(r).length + 1);
    assert.equal(m.sectionsOf(x.report)[x.index - 1]!.empty, true);
    assert.equal(m.deleteSection(x.report, x.index).body, r.body, "deleting it again restores the body");
  }
  assert.throws(() => m.insertSection(r, 1, { level: 2, title: " ", numbered: true }), /a title is required/);
});

test("numbers follow a move: a chapter moves with everything under it", () => {
  const r = standard();
  const theory = sectionTitled(r, "Cơ sở lý thuyết");
  const design = sectionTitled(r, "Phân tích và thiết kế");
  assert.equal(theory.number, "1");
  const moved = m.moveSection(r, theory.index, 1);
  const after = m.sectionsOf(moved.report);
  assert.equal(sectionTitled(moved.report, "Phân tích và thiết kế").number, "1");
  assert.equal(sectionTitled(moved.report, "Cơ sở lý thuyết").number, "2");
  assert.equal(sectionTitled(moved.report, "Phụ thuộc hàm và dạng chuẩn").number, "2.2");
  assert.equal(after[moved.index - 1]!.title, "Cơ sở lý thuyết");
  const numbers = m.numberingOf(moved.report);
  assert.equal(numbers.captions.get("erd"), "Hình 1.1");
  assert.equal(numbers.captions.get("dang-chuan"), "Bảng 2.1");
  assert.equal(numbers.captions.get("luoc-do"), "Bảng 1.1");
  assert.deepEqual(numbers.citations, ["codd", "slide", "elmasri"].filter((k) => numbers.citations.includes(k)).sort((a, b) => numbers.citations.indexOf(a) - numbers.citations.indexOf(b)));
  assert.equal(moved.report.body.length, r.body.length);
  assert.deepEqual([...moved.report.body].sort().join(""), [...r.body].sort().join(""), "the same characters, in another order");
  const back = m.moveSection(moved.report, moved.index, -1);
  assert.equal(back.report.body, r.body);
  assert.equal(back.index, theory.index);
  assert.equal(design.index > theory.index, true);

  // Subsections swap inside their parent only; the edges do nothing.
  const initial = sectionTitled(r, "Lược đồ ban đầu");
  assert.equal(m.siblingOf(m.sectionsOf(r), initial.index, -1), null);
  const swapped = m.moveSection(r, initial.index, 1);
  assert.equal(sectionTitled(swapped.report, "Lược đồ ban đầu").number, "2.3.2");
  assert.equal(m.moveSection(r, initial.index, -1).report, r);
  const lastChapter = m.sectionsOf(r).at(-1)!;
  assert.equal(m.moveSection(r, lastChapter.index, 1).report, r);
  const up = m.moveSection(r, lastChapter.index, -1);
  assert.ok(up.report.body.endsWith("\n"), "the body still ends with one line feed");
  assert.equal(m.moveSection(up.report, up.index, 1).report.body, r.body);
});

test("deleting a section takes its subsections and leaves the rest as it was", () => {
  const r = standard();
  const design = sectionTitled(r, "Phân tích và thiết kế");
  const next = sectionTitled(r, "Cài đặt và đánh giá");
  const cut = m.deleteSection(r, design.index);
  assert.equal(cut.body, spliced(r.body, design.heading.start, next.heading.start, ""));
  assert.equal(sectionTitled(cut, "Cài đặt và đánh giá").number, "2");
  const last = m.sectionsOf(r).at(-1)!;
  const end = m.deleteSection(r, last.index);
  assert.ok(end.body.endsWith("\n") && !end.body.endsWith("\n\n"));
  assert.equal(m.sectionsOf(end).length, m.sectionsOf(r).length - 1);
});

/* ── Header edits ── */

test("cover, layout, front parts, references and texts are edited through the header only", () => {
  const r = standard();
  const cover = m.setCover(r, { class_code: "  DBSY  230184 ", course: undefined });
  assert.equal(cover.header.class_code, "DBSY 230184");
  assert.equal(cover.header.course, undefined, "a key taken off the cover is not written");
  assert.doesNotMatch(cover.headerSource, /\ncourse:/);
  assert.equal(cover.body, r.body);

  const layout = m.setLayout(r, { size: 20, line: 0.2, top: 2.54, font: "Comic Sans" as never }).header.layout;
  assert.deepEqual({ size: layout.size, line: layout.line, top: layout.top, font: layout.font }, { size: 14, line: 1, top: 2.5, font: "Times New Roman" });

  const students = m.setStudents(r, [...r.header.students, { name: "Lê Thu  Cúc", student_id: "22110103", work: "", share: "" }]);
  assert.equal(students.header.students.length, 3);
  assert.match(students.headerSource, /  - \{name: Lê Thu Cúc, student_id: "22110103", work: "", share: ""\}\n/);

  const off = m.toggleFront(r, "contents");
  assert.equal(off.header.front.includes("contents"), false);
  assert.deepEqual(m.toggleFront(off, "contents").header.front, ["contents", "assignments", "figures", "tables", "abbreviations"], "before the first listed part that comes after it");

  const text = m.setHeaderText(r, "summary", "Dòng một.\r\n\r\nDòng hai.  ");
  assert.equal(text.header.summary, "Dòng một.\n\nDòng hai.");
  assert.match(text.headerSource, /\nsummary: "Dòng một\.\\n\\nDòng hai\."\n/);

  const added = m.addReference(r, "E. F. Codd, The Relational Model, 1990.");
  assert.equal(added.key, "codd1990");
  assert.equal(m.addReference(added.report, "E. F. Codd, The Relational Model, 1990.").key, "codd1990-2");
  assert.equal(m.addReference(r, "Đặng Văn Đức, Hệ quản trị cơ sở dữ liệu.").key, "dang");
  const edited = m.editReference(r, "slide", "Nguyễn Văn A,\n “Chuẩn hóa,” 2026.");
  assert.equal(edited.header.references.find((x) => x.key === "slide")!.text, "Nguyễn Văn A, “Chuẩn hóa,” 2026.");
  assert.equal(m.checksOf(edited).some((c) => c.code === "reference_incomplete"), false);
  assert.equal(m.citationCount(r, "slide"), 2);
  const removed = m.removeReference(r, "slide");
  assert.equal(removed.body, r.body, "the citations stay in the text");
  assert.equal(m.checksOf(removed).filter((c) => c.code === "citation_unknown" && c.key === "slide").length, 2);
  assert.deepEqual(m.referenceList(r).map((x) => [x.n, x.reference.key, x.cited]), [[1, "codd", true], [2, "slide", true], [3, "elmasri", true]]);
  assert.deepEqual(m.referenceList(added.report).at(-1), { reference: { key: "codd1990", text: "E. F. Codd, The Relational Model, 1990." }, cited: false, n: 4 });
});

/* ── Checks ── */

test("every check says where it is", () => {
  const body = [
    "",
    "Trước tiêu đề [@la].",
    "",
    "# Mở đầu {-}",
    "",
    "# Chương một [CẦN BỔ SUNG: tên chương]",
    "",
    "Xem [#hinh-a], [#khong-co] và [@codd]. `[@ma]` và $x_{[#cong-thuc]}$ không phải dấu.",
    "",
    "![Hình thứ nhất {#hinh-a}](/doc/11111111-1111-1111-1111-111111111111)",
    "",
    "![Hình thứ hai {#hinh-a}](anh.png)",
    "",
    "![Chưa có tên]()",
    "",
    "| A | B |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "```",
    "[CẦN BỔ SUNG: trong mã thì không tính] [@x]",
    "```",
    "",
    "## Mục trống",
    "",
  ].join("\n");
  const r = m.parseReport(`---\nreport: 1\ntype: course\ntitle: ""\nstudents:\n  - {name: "[CẦN BỔ SUNG]"}\nlogo: ""\nfront: [summary, contents, declaration]\nsummary: "  "\nreferences:\n  codd: {text: "Codd, 1970."}\n  trong: {text: ""}\n---\n${body}`);
  const found = m.checksOf(r).map((c) => `${c.code}|${c.section ?? "-"}.${c.block ?? "-"}|${c.key ?? "-"}|${c.detail}`);
  assert.deepEqual(found, [
    "cover_gap|-.-|title|",
    "cover_gap|-.-|students|",
    "cover_gap|-.-|logo|",
    "front_gap|-.-|summary|",
    "front_gap|-.-|declaration|",
    "citation_unknown|-.1|la|",
    "section_empty|1.-|-|",
    "section_gap|2.-|-|[CẦN BỔ SUNG: tên chương]",
    "crossref_unknown|2.1|khong-co|",
    "name_duplicate|2.3|hinh-a|Hình 1.2",
    "figure_missing_file|2.3|hinh-a|Hình 1.2",
    "figure_missing_file|2.4|-|Hình 1.3",
    "caption_unmentioned|2.4|-|Hình 1.3",
    "caption_unmentioned|2.5|-|",
    "section_empty|3.-|-|",
    "reference_incomplete|-.-|trong|",
  ]);
  assert.equal(m.placesToFill(m.checksOf(r)), 11);
  assert.equal(m.gapCount("a [CẦN BỔ SUNG] b [TO ADD: x] [CẦN BỔ SUNG : y]"), 3);
  // The parts written one by one are the sections with no section under them (the chapter's own lines are its
  // opening); the empty section inside the chapter comes before the introduction, as the assistant writes.
  assert.deepEqual(m.progressOf(m.sectionsOf(r)), { total: 2, written: 0, next: m.sectionsOf(r)[2] });
});

/* ── Following a run ── */

/** A report with the standard fixture's header and the given body. */
function withBody(body: string): ReportText {
  const text = read("standard.md");
  return m.parseReport(text.slice(0, text.indexOf("\n---\n", 3) + 5) + body);
}

test("the writing is followed in the order the assistant writes: chapters first, introduction and conclusion last", () => {
  const outline = "# Mở đầu {-}\n\n# Một\n\n## Một một\n\n## Một hai\n\n# Hai\n\n## Hai một\n\n# Kết luận {-}\n";
  const empty = m.sectionsOf(withBody(outline));
  const start = m.progressOf(empty);
  assert.deepEqual([start.total, start.written, start.next?.title], [5, 0, "Một một"]);

  // Chapter one written, with an opening paragraph under its heading: the total does not move.
  const one = m.progressOf(m.sectionsOf(withBody(outline.replace("# Một\n", "# Một\n\nMở chương.\n").replace("## Một một\n", "## Một một\n\nA.\n").replace("## Một hai\n", "## Một hai\n\nB.\n"))));
  assert.deepEqual([one.total, one.written, one.next?.title], [5, 2, "Hai một"]);

  // Every chapter written: the introduction, then the conclusion.
  const chapters = outline.replace("## Một một\n", "## Một một\n\nA.\n").replace("## Một hai\n", "## Một hai\n\nB.\n").replace("## Hai một\n", "## Hai một\n\nC.\n");
  const frame = m.progressOf(m.sectionsOf(withBody(chapters)));
  assert.deepEqual([frame.total, frame.written, frame.next?.title], [5, 3, "Mở đầu"]);
  const last = m.progressOf(m.sectionsOf(withBody(chapters.replace("# Mở đầu {-}\n", "# Mở đầu {-}\n\nI.\n"))));
  assert.deepEqual([last.written, last.next?.title], [4, "Kết luận"]);
  const done = m.progressOf(m.sectionsOf(withBody(chapters.replace("# Mở đầu {-}\n", "# Mở đầu {-}\n\nI.\n") + "\nK.\n")));
  assert.deepEqual([done.total, done.written, done.next], [5, 5, null]);

  // Without a numbered chapter there is no introduction to keep for last: the first empty section is next.
  assert.equal(m.progressOf(m.sectionsOf(withBody("# Mở đầu {-}\n\n# Phần hai {-}\n"))).next?.title, "Mở đầu");
});

test("a run asked for one place names that place", () => {
  const sections = m.sectionsOf(withBody("# Một\n\n## Một một\n\nA.\n\n## Một hai\n\n# Hai\n"));
  assert.deepEqual([m.runTarget("Write: 3", sections)?.what, m.runTarget("Write: 3", sections)?.section.title], ["section", "Một hai"]);
  assert.deepEqual([m.runTarget("paragraph: 2.1\nAction: shorten", sections)?.what, m.runTarget("paragraph: 2.1\nAction: shorten", sections)?.section.title], ["paragraph", "Một một"]);
  // A request for the whole report, a section that is not there, no request at all: followed through the text instead.
  for (const asked of ["Write: empty", "Write: 9", "Write: 0", "Paragraph: 2", "Viết lại Write: 2 nhé", "", null, undefined]) assert.equal(m.runTarget(asked, sections), null, String(asked));
});

test("a version's stored summary is read into what made it", () => {
  const own = ["Bạn chỉnh sửa", "Your edits"];
  assert.deepEqual(m.revisionNote("Outline", own), { what: "outline" });
  assert.deepEqual(m.revisionNote("Wrote: Cơ sở lý thuyết: phần 1", own), { what: "wrote", title: "Cơ sở lý thuyết: phần 1" });
  assert.deepEqual(m.revisionNote("Wrote the introduction and the conclusion", own), { what: "frame" });
  assert.deepEqual(m.revisionNote("Paragraph: 4.7\nAction: cite", own), { what: "paragraph", action: "cite" });
  assert.deepEqual(m.revisionNote("paragraph: 1.2\naction: Shorten", own), { what: "paragraph", action: "shorten" });
  assert.deepEqual(m.revisionNote("Paragraph: 1.2\nAction: translate", own), { what: "written" });
  assert.deepEqual(m.revisionNote("Write: empty", own), { what: "written" });
  assert.deepEqual(m.revisionNote("Restored revision 59.", own), { what: "restored" });
  assert.deepEqual(m.revisionNote(" Your edits ", own), { what: "edits" });
  // Anything else is the person's own words: shown as stored.
  assert.equal(m.revisionNote("Viết lại phần mở đầu cho gọn", own), null);
  assert.equal(m.revisionNote("Your edits"), null);
});

/* ── Tables, figures and names ── */

test("a table is edited as a grid and written back as the same kind of block", () => {
  const r = standard();
  const block = m.blocksOf(r).find((b) => b.name === "dang-chuan")!;
  const table = m.tableOf(block);
  assert.equal(table.caption, "Điều kiện của các dạng chuẩn dùng trong báo cáo");
  assert.equal(table.name, "dang-chuan");
  assert.deepEqual(table.rows[0], ["Dạng chuẩn", "Điều kiện", "Loại bỏ"]);
  assert.equal(table.rows.length, 5);
  const written = m.tableMarkdown({ ...table, rows: [...table.rows, ["4NF", "Không có phụ thuộc đa trị | không tầm thường", ""]] }, "vi");
  const next = m.replaceBlockAt(r, block.start, written);
  const again = m.blocksOf(next).find((b) => b.name === "dang-chuan")!;
  assert.equal(again.kind, "table");
  assert.deepEqual(m.tableOf(again).rows.at(-1), ["4NF", "Không có phụ thuộc đa trị | không tầm thường", ""]);
  assert.deepEqual(m.tableOf(again).rows.slice(0, 5), table.rows);
  assert.equal(m.numberingOf(next).captions.get("dang-chuan"), "Bảng 1.1");
  assert.equal(m.tableMarkdown({ caption: null, name: null, rows: [["A", "B"], ["1", "2"]] }, "vi"), "| A | B |\n|---|---|\n| 1 | 2 |");
  assert.equal(m.tableMarkdown({ caption: "Notation", name: null, rows: [["A"]] }, "en"), "Table: Notation\n\n| A |\n|---|");
  const plain = m.parseBlocks("| A | B |\n|---|---|\n| 1 | 2 |")[0]!;
  assert.deepEqual(m.tableOf(plain), { caption: null, name: null, rows: [["A", "B"], ["1", "2"]] });
});

test("a figure, its name and the sentences that point to it", () => {
  const r = standard();
  const figure = m.blocksOf(r).find((b) => b.kind === "figure")!;
  assert.equal(m.figureMarkdown({ caption: figure.caption!, name: figure.name!, src: figure.src! }), figure.text);
  assert.equal(m.figureMarkdown({ caption: "Sơ đồ", name: null, src: "" }), "![Sơ đồ]()");
  assert.equal(m.parseBlocks("![]()")[0]!.kind, "figure");
  assert.equal(m.captionName("Sơ đồ ERD của nghiệp vụ đăng ký học phần", []), "so-do-erd-cua");
  assert.equal(m.captionName("Sơ đồ ERD", ["so-do-erd"]), "so-do-erd-2");
  assert.equal(m.cleanName(" Lược Đồ_1 !"), "luoc-do_1");
  const renamed = m.renameMentions(r, "erd", "so-do");
  assert.equal(renamed.body, r.body.replace("[#erd]", "[#so-do]"));
  assert.equal(m.renameMentions(r, "erd", "erd"), r);
  const twice = m.parseReport("---\nreport: 1\ntype: course\n---\n\n# A\n\nXem [#a] và `[#a]`, rồi [#a].\n");
  assert.equal(m.renameMentions(twice, "a", "hinh-mot").body, "\n# A\n\nXem [#hinh-mot] và `[#a]`, rồi [#hinh-mot].\n");
});

test("a new report is its header and empty sections", () => {
  const r = m.newReport({ ...standard().header, references: [], abbreviations: [] }, [
    { level: 1, title: "Mở đầu", numbered: false },
    { level: 1, title: "Tổng quan", numbered: true },
    { level: 2, title: "Bối cảnh", numbered: true },
  ]);
  assert.equal(r.body, "\n# Mở đầu {-}\n\n# Tổng quan\n\n## Bối cảnh\n");
  assert.deepEqual(m.sectionsOf(r).map((s) => [s.number, s.empty]), [["", true], ["1", false], ["1.1", true]]);
  assert.equal(m.isReport(m.serializeReport(r)), true);
  assert.throws(() => m.newReport(r.header, [{ level: 1, title: "A {-}", numbered: true }]), /cannot be written as a heading/);
  assert.equal(m.gapText("vi", "tên giảng viên"), "[CẦN BỔ SUNG: tên giảng viên]");
  assert.equal(m.gapText("en"), "[TO ADD]");
  assert.equal(m.newHeadingTitle("vi", 1), "Chương mới");
});

/* ── What keeps typing on a long report fluent: nothing read twice, nothing drawn again that did not change ── */

test("a body is read once: the same body gives the same blocks, whatever the header", () => {
  const r = standard();
  const blocks = m.blocksOf(r);
  assert.equal(m.blocksOf(r), blocks);
  assert.equal(m.sectionsOf(r), m.sectionsOf(r));
  assert.equal(m.numberingOf(r), m.numberingOf(r));
  // A header edit (the cover, the layout) leaves the body alone: its blocks and sections are the very same objects.
  const retitled = m.setCover(r, { title: "Một tên khác" });
  assert.equal(m.blocksOf(retitled), blocks);
  assert.equal(m.sectionsOf(retitled), m.sectionsOf(r));
  // …while numbers follow the header they were read with (a reference taken off is no longer numbered).
  const cited = m.numberingOf(r).citations;
  assert.ok(cited.length > 0);
  assert.deepEqual(m.numberingOf(m.removeReference(r, cited[0]!)).citations, cited.slice(1));
  assert.deepEqual(m.numberingOf(r).citations, cited);
  // Reading other bodies in between does not change what a body reads as.
  for (const name of NAMES) m.blocksOf(report(name));
  for (let i = 0; i < 8; i++) m.parseBlocks(`Đoạn ${i}.`);
  assert.deepEqual(m.blocksOf(r), blocks);
  // The shared result is never changed by an edit that reads it (renaming walks the blocks backwards).
  const before = blocks.map((b) => b.start);
  m.renameMentions(r, "khong-co", "van-khong-co");
  m.renameMentions(r, [...m.numberingOf(r).captions.keys()][0] ?? "x", "ten-moi");
  assert.deepEqual(m.blocksOf(r).map((b) => b.start), before);
});

test("a block or a section is the same when its own text is at the same place", () => {
  const r = standard();
  const again = m.parseReport(m.serializeReport(r) + " ");
  const [a, b] = [m.sectionsOf(r), m.sectionsOf(again)];
  assert.notEqual(a, b);
  assert.ok(a.length > 1);
  // Every section but the last one (whose text now ends in a blank) is the same, block for block.
  a.slice(0, -1).forEach((s, i) => assert.equal(m.sameSection(s, b[i]!), true, s.title));
  a.forEach((s, i) => s.blocks.slice(0, -1).forEach((block, j) => assert.equal(m.sameBlock(block, b[i]!.blocks[j]!), true)));
  // Text put in above moves what follows: the same words at another place are not the same block.
  const first = m.blocksOf(r).find((x) => x.kind === "paragraph")!;
  const grown = m.replaceBlockAt(r, first.start, `${first.text} Thêm một câu.`);
  const moved = m.sectionsOf(grown);
  const at = a.findIndex((s) => s.blocks.includes(first));
  assert.equal(m.sameSection(a[at]!, moved[at]!), false);
  assert.equal(m.sameBlock(first, m.blocksOf(grown).find((x) => x.start === first.start)!), false);
  if (a[at + 1]) assert.equal(m.sameSection(a[at + 1]!, moved[at + 1]!), false);
  for (let i = 0; i < at; i++) assert.equal(m.sameSection(a[i]!, moved[i]!), true);
  // A heading renumbered is another section even with the same words.
  const unnumbered = m.sectionsOf(m.setNumbered(r, a.find((s) => s.level === 1 && s.numbered)!.index, false));
  assert.equal(a.some((s, i) => s.number !== unnumbered[i]!.number && !m.sameSection(s, unnumbered[i]!)), true);
});

/* ── A refused header says why in the reader's language ── */

const { reportText } = await import("../src/i18n/messages/report.ts");
const { YAML_REASONS } = await import("../src/modules/work/report/yaml.ts");
const refusalOf = (...lines: string[]) => {
  try {
    m.parseReport(withHeaderLines(...lines));
  } catch (e) {
    if (e instanceof m.ReportError && e.refusal) return e.refusal;
    throw e;
  }
  throw new Error(`read: ${lines.join(" / ")}`);
};

test("a refusal carries its code, its place and what it names; the line of the text is kept", () => {
  // The header's own lines start at the text's second line: `title` is on line 4, the value runs out on line 5.
  assert.deepEqual(refusalOf('title: "Một tiêu đề', '  dài hai dòng"'), { code: "quoteOpen", path: "header", line: 4, detail: "" });
  assert.deepEqual(refusalOf("title: A", "title: B"), { code: "twice", path: "header", line: 5, detail: "title" });
  assert.deepEqual(refusalOf("place_date: 2026-12-25"), { code: "quoteAmbiguous", path: "header", line: 4, detail: "2026-12-25" });
  assert.deepEqual(refusalOf("layout: {size: 15}"), { code: "atMost", path: "layout.size", line: null, detail: "14" });
  assert.deepEqual(refusalOf("colour: red"), { code: "unknownKey", path: "colour", line: null, detail: "" });
  assert.deepEqual(refusalOf("front: [contents, contents]"), { code: "listedTwice", path: "front", line: null, detail: "contents" });
  assert.throws(() => m.parseReport("Không phải báo cáo."), (e: unknown) => e instanceof m.ReportError && e.refusal?.code === "notReport" && /^not a report: /.test(e.message));
  // An edit that no longer applies is not a refusal of the text.
  assert.throws(() => m.deleteBlockAt(standard(), 999_999), (e: unknown) => e instanceof m.ReportError && e.refusal === null);
});

test("every refusal is worded in Vietnamese and in English, with its line or its key", () => {
  const codes = [...Object.keys(YAML_REASONS), ...Object.keys(m.HEADER_RULES)];
  for (const lang of ["vi", "en"] as const) {
    const words = reportText[lang].raw;
    assert.deepEqual(Object.keys(words.reasons).sort(), [...codes].sort(), lang);
    for (const code of codes) assert.ok(words.reasons[code as keyof typeof words.reasons]("5").trim(), `${lang} ${code}`);
  }
  const vi = reportText.vi.raw;
  const en = reportText.en.raw;
  const unclosed = refusalOf("supervisor: TS. A", "class_code: 22DTH", "course: CSDL", "place_date: TP. HCM", 'title: "Chưa đóng ngoặc');
  assert.equal(unclosed.line, 8);
  assert.equal(m.refusalWords(unclosed, vi), "dòng 8: Giá trị trong dấu ngoặc kép phải kết thúc trên cùng một dòng.");
  assert.equal(m.refusalWords(unclosed, en), "line 8: A quoted value must end on its line.");
  assert.equal(m.refusalWords(refusalOf("layout: {size: 15}"), vi), "layout.size: không được lớn hơn 14");
  assert.equal(m.refusalWords(refusalOf("layout: {size: 15}"), en), "layout.size: must be 14 or less");
  assert.equal(m.refusalWords(refusalOf("title: A", "title: B"), vi), "dòng 5: “title” được viết hai lần.");
  assert.equal(m.refusalWords({ code: "tooLarge", path: "header", line: null, detail: "64" }, vi), "Phần thông tin đầu: lớn hơn 64 KiB");
  assert.equal(m.refusalWords({ code: "notReport", path: "not a report", line: null, detail: "" }, en), "The text does not open with a header holding the line report: 1.");
  // The Vietnamese never falls back to the reader's English.
  for (const code of codes) assert.notEqual(vi.reasons[code as keyof typeof vi.reasons]("5"), en.reasons[code as keyof typeof en.reasons]("5"), code);
});

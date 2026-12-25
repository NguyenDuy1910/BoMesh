import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import type { SampleLayout } from "../src/modules/work/docx-layout.ts";
import { makeZip } from "./support/zip.mts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { DocxLayoutError, STANDARD_LAYOUT, latestOnly, layoutFromSample, readSampleFile, readSampleLayout } = await import("../src/modules/work/docx-layout.ts");

/* ── Building samples ── */

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
/** Long enough to count as body text (≥ 60 characters). */
const BODY = "Đăng ký học phần là nghiệp vụ lặp lại mỗi học kỳ và liên quan tới sinh viên, giảng viên.";
/** Top 3 cm, right 2 cm, bottom 3,5 cm, left 3,5 cm. */
const MARGINS = '<w:pgMar w:top="1701" w:right="1134" w:bottom="1985" w:left="1985" w:header="709" w:footer="709" w:gutter="0"/>';

const p = (text: string, { pPr = "", rPr = "" } = {}) => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t>${text}</w:t></w:r></w:p>`;
const tnr = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="26"/>';
const arial = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/>';
const sect = (inner = MARGINS) => `<w:sectPr>${inner}</w:sectPr>`;
/** A paragraph that ends a section (its properties carry the section's). */
const endOfSection = (inner: string) => `<w:p><w:pPr>${sect(inner)}</w:pPr></w:p>`;
const pageField = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>';
const running = (kind: "hdr" | "ftr", body: string) => `<w:${kind} ${NS}>${body}</w:${kind}>`;

interface Parts {
  body: string;
  styles?: string;
  theme?: string;
  header?: string;
  footer?: string;
  extra?: Record<string, string>;
}
/** The parts of a .docx; the header and footer are `rIdH` and `rIdF`. */
function parts({ body, styles = "", theme = "", header, footer, extra = {} }: Parts): Record<string, string> {
  const rels = [header && '<Relationship Id="rIdH" Target="header1.xml"/>', footer && '<Relationship Id="rIdF" Target="footer1.xml"/>'].filter(Boolean).join("");
  return {
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<w:document ${NS}><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": `<w:styles ${NS}>${styles}</w:styles>`,
    ...(theme ? { "word/theme/theme1.xml": theme } : {}),
    "word/_rels/document.xml.rels": `<Relationships>${rels}</Relationships>`,
    ...(header ? { "word/header1.xml": header } : {}),
    ...(footer ? { "word/footer1.xml": footer } : {}),
    ...extra,
  };
}
const members = (files: Record<string, string>) =>
  Object.entries(files).map(([path, xml]) => ({ path, size: new Blob([xml]).size, read: async () => new Blob([xml]) }));
const read = (p: Parts) => readSampleLayout(members(parts(p)));
const docxFile = async (p: Parts, name = "Mẫu báo cáo.docx") =>
  new File([await makeZip(Object.entries(parts(p)).map(([path, body]) => ({ path, body, deflate: true })))], name);
const reason = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof DocxLayoutError, `expected DocxLayoutError, got ${String(error)}`);
    return error.reason;
  }
  assert.fail("expected the read to fail");
};

/* ── The samples ── */

test("every sample file reads with all its values", async () => {
  const expected: Record<string, SampleLayout> = {
    // Rendered from reference/report.md: every look lives in a style.
    "bao-cao-mau.docx": { font: "Times New Roman", size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3, right: 2, pageNumber: "bottom-center", header: { kind: "chapter" } },
    // Formatted by hand over the theme's font, with an Arial cover section and a Courier table.
    "mau-bao-cao-mon-hoc.docx": { font: "Times New Roman", size: 13, line: 1.2, top: 3, bottom: 3.5, left: 3.5, right: 2, pageNumber: "bottom-right", header: { kind: "none" } },
    // Exact line height, a fixed school name in the header and no page number.
    "mau-khoa-dien.docx": {
      font: "Calibri",
      size: 11,
      line: null,
      top: 2,
      bottom: 2,
      left: 2.5,
      right: 1.5,
      pageNumber: null,
      header: { kind: "text", text: "TRƯỜNG ĐẠI HỌC CÔNG NGHỆ KỸ THUẬT TP.HCM" },
    },
  };
  for (const [name, layout] of Object.entries(expected)) {
    const bytes = await readFile(new URL(`./fixtures/docx-samples/${name}`, import.meta.url));
    assert.deepEqual(await readSampleFile(new File([bytes], name)), layout, name);
  }
});

/* ── Effective values ── */

test("a theme font is read through the theme, minor for body text and major where a run asks for it", async () => {
  const theme = '<a:theme><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Times New Roman"/></a:minorFont></a:theme>';
  const styles = '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:sz w:val="26"/></w:rPr></w:rPrDefault></w:docDefaults>';
  assert.equal((await read({ body: p(BODY) + sect(), styles, theme })).font, "Times New Roman");
  const major = p(BODY + BODY, { rPr: '<w:rFonts w:asciiTheme="majorHAnsi"/>' });
  assert.equal((await read({ body: p(BODY) + major + sect(), styles, theme })).font, "Arial");
});

test("values come from the run, then the paragraph's style chain, then the defaults; a style based on itself ends the chain", async () => {
  const styles = `<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="28"/></w:rPr></w:rPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="26"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Body"><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:style>
    <w:style w:type="paragraph" w:styleId="Loop"><w:basedOn w:val="Loop"/><w:rPr><w:rFonts w:ascii="Arial"/></w:rPr></w:style>`;
  const inherited = await read({ body: p(BODY, { pPr: '<w:pStyle w:val="Body"/>' }) + sect(), styles });
  assert.deepEqual([inherited.font, inherited.size, inherited.line], ["Times New Roman", 13, 1.5]);
  // A run's own size wins over the style's.
  assert.equal((await read({ body: p(BODY, { pPr: '<w:pStyle w:val="Body"/>', rPr: '<w:sz w:val="24"/>' }) + sect(), styles })).size, 12);
  // Loop has no size and points to itself: the defaults give 14 pt and the read ends.
  const loop = await read({ body: p(BODY, { pPr: '<w:pStyle w:val="Loop"/>' }) + sect(), styles });
  assert.deepEqual([loop.font, loop.size, loop.line], ["Arial", 14, 1]);
});

test("an exact or minimum line height is not a line multiple, so it is not read", async () => {
  for (const rule of ["exact", "atLeast"]) {
    const body = p(BODY, { pPr: `<w:spacing w:line="360" w:lineRule="${rule}"/>`, rPr: tnr }) + sect();
    assert.equal((await read({ body })).line, null, rule);
  }
  assert.equal((await read({ body: p(BODY, { pPr: '<w:spacing w:line="276"/>', rPr: tnr }) + sect() })).line, 1.15);
});

test("the value covering the most body text wins; tables, nested tables, deleted text, text boxes and short lines don't count", async () => {
  const cell = (inner: string) => `<w:tc>${inner}</w:tc>`;
  const nested = `<w:tbl><w:tr>${cell(`<w:tbl><w:tr>${cell(p(BODY.repeat(4), { rPr: arial }))}</w:tr></w:tbl>${p(BODY.repeat(4), { rPr: arial })}`)}</w:tr></w:tbl>`;
  const deleted = `<w:p><w:del w:id="1" w:author="a"><w:r><w:rPr>${arial}</w:rPr><w:delText>${BODY.repeat(4)}</w:delText></w:r></w:del><w:r><w:rPr>${tnr}</w:rPr><w:t>${BODY}</w:t></w:r></w:p>`;
  const textBox = `<w:p><w:r><w:pict><w:txbxContent>${p(BODY.repeat(4), { rPr: arial })}</w:txbxContent></w:pict></w:r></w:p>`;
  const headings = Array.from({ length: 20 }, (_, i) => p(`Chương ${i + 1}`, { rPr: arial })).join("");
  const body = headings + nested + deleted + textBox + p(BODY, { rPr: tnr }) + sect();
  const layout = await read({ body });
  assert.deepEqual([layout.font, layout.size], ["Times New Roman", 13]);
  // One Arial paragraph longer than the Times New Roman text outvotes it: votes are weighted by characters.
  assert.equal((await read({ body: p(BODY, { rPr: tnr }) + p(BODY + BODY, { rPr: arial }) + sect() })).font, "Arial");
});

/* ── Page number and header ── */

test("the page number is placed by alignment, by tabs, by a positional tab or by a frame, in the footer or the header", async () => {
  const at = async (footer?: string, header?: string) => {
    const refs = `${header ? '<w:headerReference w:type="default" r:id="rIdH"/>' : ""}${footer ? '<w:footerReference w:type="default" r:id="rIdF"/>' : ""}`;
    return (await read({ body: p(BODY, { rPr: tnr }) + sect(refs + MARGINS), footer, header })).pageNumber;
  };
  const ftr = (pPr: string, before = "") => running("ftr", `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${before}${pageField}</w:p>`);
  assert.equal(await at(ftr('<w:jc w:val="right"/>')), "bottom-right");
  assert.equal(await at(ftr('<w:jc w:val="center"/>')), "bottom-center");
  assert.equal(await at(ftr("", "<w:r><w:tab/></w:r>")), "bottom-center");
  assert.equal(await at(ftr("", "<w:r><w:tab/><w:tab/></w:r>")), "bottom-right");
  assert.equal(await at(ftr("", '<w:r><w:ptab w:relativeTo="margin" w:alignment="right" w:leader="none"/></w:r>')), "bottom-right");
  assert.equal(await at(ftr('<w:framePr w:wrap="around" w:hAnchor="margin" w:xAlign="center"/>')), "bottom-center");
  // Empty paragraph properties and tabs: the tabs still place it. Left-aligned: no position the report offers.
  assert.equal(await at(running("ftr", `<w:p><w:pPr/><w:r><w:tab/></w:r>${pageField}</w:p>`)), "bottom-center");
  assert.equal(await at(ftr('<w:jc w:val="left"/>')), null);
  assert.equal(await at(undefined, running("hdr", `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${pageField}</w:p>`)), "top-center");
  assert.equal(await at(running("ftr", p("Trang"))), null);
});

test("the body section's header is read even when it is inherited from an earlier section; a STYLEREF is the chapter", async () => {
  const cover = endOfSection('<w:headerReference w:type="default" r:id="rIdH"/><w:pgMar w:top="567" w:right="567" w:bottom="567" w:left="567"/>');
  const school = running("hdr", `${p("TRƯỜNG ĐẠI HỌC &amp; KHOA CNTT")}<w:p><w:pPr><w:jc w:val="right"/></w:pPr>${pageField}</w:p>`);
  const inherited = await read({ body: p("Bìa") + cover + p(BODY, { rPr: tnr }) + sect(), header: school });
  assert.deepEqual(inherited.header, { kind: "text", text: "TRƯỜNG ĐẠI HỌC & KHOA CNTT" });
  assert.equal(inherited.pageNumber, "top-right");
  const chapter = running("hdr", '<w:p><w:r><w:instrText> STYLEREF "Heading 1" </w:instrText></w:r></w:p>');
  assert.deepEqual((await read({ body: p(BODY) + sect('<w:headerReference w:type="default" r:id="rIdH"/>' + MARGINS), header: chapter })).header, { kind: "chapter" });
  assert.deepEqual((await read({ body: p(BODY) + sect() })).header, { kind: "none" });
});

test("with several sections, margins come from the one with the most body text, the gutter added to the left", async () => {
  const cover = endOfSection('<w:pgMar w:top="567" w:right="567" w:bottom="567" w:left="567"/>');
  const appendix = endOfSection('<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/>');
  const main = '<w:pgMar w:top="1701" w:right="1134" w:bottom="1985" w:left="1701" w:gutter="284"/>';
  const body = p("TRƯỜNG ĐẠI HỌC", { rPr: arial }) + cover + p(BODY.repeat(3), { rPr: tnr }) + endOfSection(main) + p(BODY, { rPr: arial }) + appendix + sect('<w:pgMar w:top="0"/>');
  const layout = await read({ body });
  assert.deepEqual([layout.top, layout.right, layout.bottom, layout.left, layout.font], [3, 2, 3.5, 3.5, "Times New Roman"]);
  // A section without margins reads none: nothing is assumed.
  assert.deepEqual(Object.values(await read({ body: p(BODY) + sect("") })).slice(3, 7), [null, null, null, null]);
});

/* ── Files that can't be read ── */

test("files that aren't readable Word documents fail with the reason that says what to do", async () => {
  assert.equal(await reason(readSampleFile(new File(["not a zip"], "mau.docx"))), "not-docx");
  const xlsx = await makeZip([{ path: "xl/workbook.xml", body: "<workbook/>" }]);
  assert.equal(await reason(readSampleFile(new File([xlsx], "mau.docx"))), "not-docx");
  assert.equal(await reason(readSampleFile(new File(["x"], "mau.pdf"))), "not-docx");
  assert.equal(await reason(readSampleFile(new File(["x"], "Mẫu cũ.DOC"))), "legacy");
  // A password-protected .docx is an encrypted package inside a compound file, not a ZIP.
  const cfb = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
  assert.equal(await reason(readSampleFile(new File([cfb], "mau.docx"))), "legacy");
  const locked = await makeZip([{ path: "word/document.xml", body: "x", encrypted: true }]);
  assert.equal(await reason(readSampleFile(new File([locked], "mau.docx"))), "legacy");
  assert.equal(await reason(readSampleFile(await docxFile({ body: p("Tiêu đề") + p("Một dòng ngắn") + sect() }))), "no-text");
  assert.equal(await reason(readSampleFile(new File([new Uint8Array(20 * 1024 * 1024 + 1)], "mau.docx"))), "too-large");
});

test("an oversized part is refused by its declared size, before it is unpacked", async () => {
  const files = members(parts({ body: p(BODY) + sect() }));
  const huge = { path: "word/styles.xml", size: 21 * 1024 * 1024, read: async () => assert.fail("an oversized part must not be unpacked") };
  assert.equal(await reason(readSampleLayout([...files.filter((m) => m.path !== "word/styles.xml"), huge])), "too-large");
});

test("a real .docx built in memory reads through the ZIP", async () => {
  const layout = await readSampleFile(await docxFile({ body: p(BODY, { rPr: tnr, pPr: '<w:spacing w:line="312"/>' }) + sect() }));
  assert.deepEqual(layout, { font: "Times New Roman", size: 13, line: 1.3, top: 3, bottom: 3.5, left: 3.5, right: 2, pageNumber: null, header: { kind: "none" } });
});

/* ── Into the report's layout ── */

const full: SampleLayout = { font: "Times New Roman", size: 13, line: 1.2, top: 3, bottom: 3.5, left: 3.5, right: 2, pageNumber: "bottom-right", header: { kind: "none" } };

test("a fully read sample is taken as it is, with nothing to say", () => {
  assert.deepEqual(layoutFromSample(full), {
    layout: { font: "Times New Roman", size: 13, line: 1.2, top: 3, bottom: 3.5, left: 3.5, right: 2, page_number: "bottom-right", header: "none" },
    notes: [],
    headerText: null,
  });
  assert.equal(layoutFromSample({ ...full, font: "arial" }).layout.font, "Arial");
});

test("what wasn't read keeps the standard value and is named", () => {
  const { layout, notes } = layoutFromSample({ ...full, line: null, pageNumber: null, left: null });
  assert.deepEqual(notes, [
    { field: "line", read: null, used: 1.5 },
    { field: "left", read: null, used: 3 },
    { field: "page_number", read: null, used: "bottom-center" },
  ]);
  assert.deepEqual([layout.line, layout.left, layout.page_number, layout.top], [1.5, 3, "bottom-center", 3]);
});

test("a value outside what the report offers becomes the nearest offered, and both are named", () => {
  const { layout, notes } = layoutFromSample({ ...full, font: "Calibri", size: 11, line: 2.5, top: 0.5, right: 6 });
  assert.deepEqual(notes, [
    { field: "font", read: "Calibri", used: "Times New Roman" },
    { field: "size", read: 11, used: 12 },
    { field: "line", read: 2.5, used: 2 },
    { field: "top", read: 0.5, used: 1 },
    { field: "right", read: 6, used: 5 },
  ]);
  assert.deepEqual([layout.font, layout.size, layout.line, layout.top, layout.right, layout.bottom], ["Times New Roman", 12, 2, 1, 5, 3.5]);
});

test("a fixed header text is not copied: it is handed back for the student to choose, and the header stays standard", () => {
  const reading = layoutFromSample({ ...full, header: { kind: "text", text: "TRƯỜNG ĐẠI HỌC UTE" } });
  assert.equal(reading.headerText, "TRƯỜNG ĐẠI HỌC UTE");
  assert.equal(reading.layout.header, STANDARD_LAYOUT.header);
  assert.equal(layoutFromSample({ ...full, header: { kind: "chapter" } }).layout.header, "chapter");
});

/* ── Picking ── */

test("of two files picked quickly, the last one wins even when the first finishes later", async () => {
  const done: Record<string, (v: string) => void> = {};
  const fail: Record<string, (e: Error) => void> = {};
  const pick = latestOnly((name: string) => new Promise<string>((resolve, reject) => ((done[name] = resolve), (fail[name] = reject))));
  const first = pick("a.docx");
  const second = pick("b.docx");
  done["b.docx"]("B");
  done["a.docx"]("A");
  assert.deepEqual(await second, { stale: false, result: "B" });
  assert.deepEqual(await first, { stale: true });
  // An earlier read that fails after a newer pick is dropped too; the latest one's error is not.
  const third = pick("c.docx");
  const fourth = pick("d.docx");
  fail["c.docx"](new Error("damaged"));
  fail["d.docx"](new Error("no text"));
  assert.deepEqual(await third, { stale: true });
  await assert.rejects(fourth, /no text/);
});

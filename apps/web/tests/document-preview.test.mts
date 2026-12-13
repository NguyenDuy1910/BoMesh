import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { archiveRows, parseArchivePayload } = await import("../src/modules/knowledge/reader/archive.ts");
const { pagedTextMarks, pageText, searchNeedles, textMarks } = await import("../src/modules/knowledge/reader/marks.ts");
const { coverFormat, surfaceView, viewerFormat } = await import("../src/modules/knowledge/reader/preview.ts");
const { boxStyle, pageBoxes } = await import("../src/modules/knowledge/reader/highlights.ts");
const { cellKey, cellRect, columnIndex, columnLetter, heldRect, parseTablePayload, rowGroups, sheetNotice, sheetRects, tableMarks, TablePayloadError } = await import(
  "../src/modules/knowledge/reader/table.ts"
);
const { readerText } = await import("../src/i18n/messages/reader.ts");

const representation = (kind: string, extra: Record<string, unknown> = {}) => ({ kind, uri: `https://storage.test/${kind}`, mimeType: "x/y", sizeBytes: "10", ...extra });

/* ═══════════════ state + kind → viewer ═══════════════ */

test("a READY preview is drawn by the viewer of its representation's kind, and nothing else", () => {
  const kinds = { PDF: "pdf", IMAGE: "image", TABLE: "table", TEXT: "text", MEDIA: "media", ARCHIVE: "archive" } as const;
  for (const [kind, viewer] of Object.entries(kinds)) {
    const view = surfaceView({ state: "READY", representation: representation(kind) as never, original: { uri: "https://storage.test/original" } });
    assert.equal(view.state, "READY");
    assert.equal(view.state === "READY" && view.viewer, viewer);
    assert.equal(view.state === "READY" && view.representation.uri, `https://storage.test/${kind}`);
  }
});

test("PREPARING polls; UNAVAILABLE says why; a READY preview without a usable representation can't be shown", () => {
  assert.deepEqual(surfaceView({ state: "PREPARING" }), { state: "PREPARING" });
  for (const reason of ["FORMAT_NOT_SUPPORTED", "TOO_LARGE", "CONVERSION_FAILED"] as const) {
    assert.deepEqual(surfaceView({ state: "UNAVAILABLE", unavailableReason: reason }), { state: "UNAVAILABLE", reason });
    assert.ok(readerText.vi.surface.unavailable[reason].title);
  }
  assert.deepEqual(surfaceView({ state: "READY" }), { state: "UNAVAILABLE", reason: "FORMAT_NOT_SUPPORTED" });
  assert.deepEqual(surfaceView({ state: "READY", representation: representation("HOLOGRAM") as never }), { state: "UNAVAILABLE", reason: "FORMAT_NOT_SUPPORTED" });
  assert.deepEqual(surfaceView({ state: "READY", representation: { kind: "PDF" } }), { state: "UNAVAILABLE", reason: "FORMAT_NOT_SUPPORTED" });
});

test("the page chrome follows the representation, or the cover before it exists", () => {
  assert.equal(viewerFormat("pdf", {}), "pdf");
  assert.equal(viewerFormat("table", {}), "sheet");
  assert.equal(viewerFormat("text", { textFormat: "MARKDOWN" }), "markdown");
  assert.equal(viewerFormat("text", { textFormat: "PLAIN" }), "text");
  assert.equal(coverFormat({ kind: "SLIDE" }), "slide");
  assert.equal(coverFormat({ kind: "SHEET" }), "sheet");
  assert.equal(coverFormat({ kind: "PAGE" }), "pdf");
  assert.equal(coverFormat(undefined), "pdf");
});

/* ═══════════════ Needles and marks ═══════════════ */

test("a search is one phrase when the document holds it, else its meaningful words", () => {
  assert.deepEqual(searchNeedles("phep nam", "Nghỉ phép năm: 12 ngày.", false), ["phep nam"]);
  assert.deepEqual(searchNeedles("How are meals reimbursed?", "Meals are reimbursed up to the limit.", false), ["meals", "reimbursed"]);
  // A citation quote is one needle, whatever it contains.
  assert.deepEqual(searchNeedles("Meals are paid", "", true), ["Meals are paid"]);
});

test("a text marks search words in reading order", () => {
  const text = "Meals are reimbursed.\nTravel   must be booked early. Meals again.";
  const marks = textMarks(text, ["meals", "travel"]);
  assert.equal(marks.total, 3);
  assert.deepEqual(
    marks.ranges.map((r) => [text.slice(r.start, r.end), r.hit]),
    [
      ["Meals", 0],
      ["Travel", 1],
      ["Meals", 2],
    ],
  );
  assert.equal(textMarks(text, []).total, 0);
});

test("a PDF page's text reads as its text layer does, and marks are numbered across pages", () => {
  const page1 = pageText([{ str: "Meals are", hasEOL: true }, { str: "reimbursed." }, { str: "", hasEOL: true }, { str: "Policy" }]);
  assert.equal(page1, "Meals are\nreimbursed.\nPolicy");
  const pages = new Map([
    [2, "Travel must be booked early. Meals again."],
    [1, page1],
  ]);
  const marks = pagedTextMarks(pages, ["meals", "travel"]);
  assert.equal(marks.total, 3);
  assert.deepEqual(marks.pages.get(1), [{ start: 0, end: 5, hit: 0 }]);
  assert.deepEqual(marks.pages.get(2), [
    { start: 0, end: 6, hit: 1 },
    { start: 29, end: 34, hit: 2 },
  ]);
  assert.equal(marks.hitPages.get(1), 2);
});

/* ═══════════════ TABLE payload ═══════════════ */

test("a table payload is normalized and its cut sheets say how", () => {
  const payload = parseTablePayload({
    schema: 2,
    sheets: [
      { name: "Costs", rows: [["Name", "Amount"], ["Alice", 300], ["Bob", null]], totalRows: 12000, totalColumns: 2, truncated: true },
      { name: "", rows: [["a", "b", "c"]], totalRows: 1, totalColumns: 250 },
      { name: "Cells", rows: [["x"]], totalRows: 1, totalColumns: 1, truncated: true },
      { name: "Whole", rows: [["x"]], totalRows: 1, totalColumns: 1, truncated: false },
    ],
  });
  const [costs, wide, cells, whole] = payload.sheets;
  assert.deepEqual(costs!.rows, [["Name", "Amount"], ["Alice", "300"], ["Bob", ""]]);
  assert.deepEqual(sheetNotice(costs!), { cut: "rows", shown: 3, total: 12000 });
  // A sheet whose totals exceed what it holds is cut even when the flag is missing.
  assert.equal(wide!.name, "Trang tính 2");
  assert.equal(wide!.truncated, true);
  assert.deepEqual(sheetNotice(wide!), { cut: "columns", shown: 3, total: 250 });
  // Cut by the cell bound only: no count to give.
  assert.deepEqual(sheetNotice(cells!), { cut: "part" });
  assert.equal(sheetNotice(whole!), null);
  assert.throws(() => parseTablePayload({ schema: 1, sheets: [] }), TablePayloadError);
  assert.throws(() => parseTablePayload(null), TablePayloadError);
});

test("rows are drawn in groups of 100; columns are lettered like a spreadsheet", () => {
  assert.deepEqual(rowGroups(250), [
    [0, 100],
    [100, 200],
    [200, 250],
  ]);
  assert.deepEqual(rowGroups(0), []);
  assert.deepEqual([0, 25, 26, 51, 701, 702].map(columnLetter), ["A", "Z", "AA", "AZ", "ZZ", "AAA"]);
});

test("an A1 range names row and column indices counted from A1", () => {
  assert.deepEqual(["A", "Z", "AA", "AZ", "DH", "ZZ", "AAA"].map(columnIndex), [0, 25, 26, 51, 111, 701, 702]);
  assert.deepEqual(cellRect("A24:DH26"), { top: 23, left: 0, bottom: 25, right: 111 });
  assert.deepEqual(cellRect("B3"), { top: 2, left: 1, bottom: 2, right: 1 });
  assert.deepEqual(cellRect("C5:A1"), { top: 0, left: 0, bottom: 4, right: 2 });
  for (const junk of ["", "A0", "1A", "A1:", "A1:B"]) assert.equal(cellRect(junk), null, junk);
  // A range past what a cut sheet holds keeps the part held; one wholly cut away is none.
  const sheet = { rows: [["a", "b"], ["c", "d"], ["e"]] };
  assert.deepEqual(heldRect({ top: 1, left: 1, bottom: 9, right: 9 }, sheet), { top: 1, left: 1, bottom: 2, right: 1 });
  assert.equal(heldRect({ top: 3, left: 0, bottom: 4, right: 0 }, sheet), null);
  assert.equal(heldRect({ top: 0, left: 2, bottom: 0, right: 3 }, sheet), null);
});

test("a citation's ranges land on the sheet they name, when the payload holds them", () => {
  const payload = parseTablePayload({ schema: 2, sheets: [{ name: "Tóm tắt", rows: [["x"]] }, { name: "Phí", rows: [["", ""], ["", "300"]] }] });
  assert.deepEqual(sheetRects(payload, [{ sheet: "Phí", cellRange: "B2" }, { sheet: "Khác", cellRange: "A1" }, { sheet: "Tóm tắt", cellRange: "A5:B6" }, { pageNumber: 1 } as never]), [
    { sheet: 1, rect: { top: 1, left: 1, bottom: 1, right: 1 } },
  ]);
});

test("a highlight box is placed on its page as percentages, clamped to the page", () => {
  assert.deepEqual(boxStyle({ left: 0.1, top: 0.25, right: 0.6, bottom: 0.3 }), { left: "10%", top: "25%", width: "50%", height: "5%" });
  assert.deepEqual(boxStyle({ left: -0.2, top: 0.9, right: 0.5, bottom: 1.4 }), { left: "0%", top: "90%", width: "50%", height: "10%" });
  const box = { left: 0, top: 0, right: 1, bottom: 0.5 };
  const pages = pageBoxes({ focus: [{ pageNumber: 2, boxes: [box] }, { pageNumber: 3, boxes: [] }], others: [{ pageNumber: 2, boxes: [box, box] }, { sheet: "A", cellRange: "A1" }] });
  assert.deepEqual([...pages.keys()], [2]);
  assert.deepEqual(pages.get(2)!.map((b) => b.focus), [false, false, true]);
});

test("a needle marks every cell holding it, in reading order", () => {
  const rows = [["Name", "Amount"], ["Alice", "300"], ["Carol", "450"], ["Ali", "30"]];
  const payload = parseTablePayload({ schema: 2, sheets: [{ name: "A", rows }, { name: "B", rows: [["alice again"]] }] });
  const marks = tableMarks(payload, ["ali"]);
  assert.deepEqual(marks.cells.get(cellKey(0, 1, 0)), [{ start: 0, end: 3, hit: 0 }]);
  assert.equal(marks.cells.get(cellKey(0, 1, 1)), undefined);
  assert.deepEqual(marks.cells.get(cellKey(0, 3, 0)), [{ start: 0, end: 3, hit: 1 }]);
  assert.deepEqual(marks.cells.get(cellKey(1, 0, 0)), [{ start: 0, end: 3, hit: 2 }]);
  assert.equal(marks.total, 3);
  assert.equal(marks.hitSheets.get(2), 1);
  assert.equal(tableMarks(payload, []).total, 0);
});

/* ═══════════════ ARCHIVE payload ═══════════════ */

test("an archive listing is a tree: folders first, folder sizes summed, missing folders added", () => {
  const payload = parseArchivePayload({
    schema: 1,
    entries: [
      { path: "b.txt", sizeBytes: 5, directory: false },
      { path: "docs/", sizeBytes: 0, directory: true },
      { path: "docs/a.md", sizeBytes: 10, directory: false },
      { path: "src/lib/x.ts", sizeBytes: 7, directory: false },
    ],
    totalEntries: 20,
    truncated: false,
  });
  assert.equal(payload.truncated, true);
  assert.equal(payload.totalEntries, 20);
  assert.deepEqual(
    archiveRows(payload.entries).map((r) => [r.path, r.depth, r.directory, r.sizeBytes]),
    [
      ["docs", 0, true, 10],
      ["docs/a.md", 1, false, 10],
      ["src", 0, true, 7],
      ["src/lib", 1, true, 7],
      ["src/lib/x.ts", 2, false, 7],
      ["b.txt", 0, false, 5],
    ],
  );
  assert.throws(() => parseArchivePayload({ schema: 9, entries: [] }));
});

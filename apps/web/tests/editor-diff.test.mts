import assert from "node:assert/strict";
import test from "node:test";

import type { Node as PMNode } from "prosemirror-model";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { compareBlocks, compareInline } = await import("../src/modules/editor/diff.ts");
const { bodyOf, parseBlocksOf, parseBody, parseInline } = await import("../src/modules/editor/markdown.ts");
const { numbersOf } = await import("../src/modules/editor/numbers.ts");
const { schema } = await import("../src/modules/editor/schema.ts");
const { EditorState } = await import("prosemirror-state");

type Change = ReturnType<typeof compareBlocks>["changes"][number];
/** The document with the changes made, as accepting them one by one would. */
function applied(doc: PMNode, changes: readonly Change[]): PMNode {
  const tr = EditorState.create({ doc }).tr;
  for (const change of changes) {
    if (change.kind === "remove") tr.delete(tr.mapping.map(change.from, 1), tr.mapping.map(change.to, -1));
    else tr.insert(tr.mapping.map(change.at, -1), change.nodes as PMNode[]);
  }
  return tr.doc;
}
const said = (changes: readonly Change[], doc: PMNode) => changes.map((c) => (c.kind === "remove" ? `-${doc.textBetween(c.from, c.to, "|")}` : `+${c.nodes.map((n) => n.textContent).join("")}`));
const blocks = (doc: PMNode) => {
  const out: PMNode[] = [];
  doc.forEach((node) => void out.push(node));
  return out;
};

test("a small fix shows as a small fix", () => {
  const doc = parseBody("Sinh viên phải hoàn thành tất cả môn học trong trương trình đào tạo.\n");
  const { changes, ratio } = compareBlocks(blocks(doc), parseBlocksOf("Sinh viên phải hoàn thành tất cả môn học trong chương trình đào tạo."), 0);
  assert.deepEqual(said(changes, doc), ["-trương", "+chương"]);
  assert.ok(ratio < 0.2);
});

test("making the changes gives the proposed text", () => {
  const cases: [string, string][] = [
    ["Một câu ngắn [@a]. Câu thứ hai nói về kết quả.", "Một câu rất ngắn [@a]. Câu thứ hai nêu kết quả [@b]."],
    ["Đoạn đầu giữ nguyên.\n\nĐoạn hai sẽ bị bỏ hẳn đi.\n\nĐoạn ba được viết lại cho gọn hơn.", "Đoạn đầu giữ nguyên.\n\nĐoạn ba được viết cho gọn.\n\nMột đoạn hoàn toàn mới ở cuối bài."],
    ["- mục một dài\n- mục hai\n- mục ba", "- mục một rất dài\n- mục ba\n- mục bốn"],
    ["Câu có **chữ đậm** ở giữa.", "Câu có chữ đậm ở **giữa**."],
  ];
  for (const [before, after] of cases) {
    const doc = parseBody(before);
    const { changes } = compareBlocks(blocks(doc), parseBlocksOf(after), 0);
    assert.equal(bodyOf(applied(doc, changes), { tableWord: "Bảng" }).trim(), after, before);
  }
});

test("part of a sentence is compared in its place", () => {
  const doc = parseBody("Trước đây câu này dài dòng quá mức cần thiết sau đó.\n");
  const from = 1 + "Trước đây ".length;
  const to = from + "câu này dài dòng quá mức cần thiết".length;
  const before: PMNode[] = [];
  doc.slice(from, to).content.forEach((n) => void before.push(n));
  const after: PMNode[] = [];
  parseInline("câu này dài quá").forEach((n) => void after.push(n));
  const { changes } = compareInline(before, after, from);
  assert.equal(applied(doc, changes).textContent.replace(/ +/g, " "), "Trước đây câu này dài quá sau đó.");
});

test("numbers follow the text: chapters, captions and citations in the order they appear", () => {
  const doc = parseBody("# Mở đầu {-}\n\nXem [#b] và [@y].\n\n# Một\n\n## Mục\n\n![Hình {#b}]()\n\nBảng: B {#t}\n\n| a |\n|---|\n\n## Trống\n\n# Phụ lục A\n\n[@x] [@zz]\n");
  const numbers = numbersOf(doc, { words: { chapter: "CHƯƠNG", figure: "Hình", table: "Bảng" }, references: ["x", "y", "z"] });
  assert.deepEqual(numbers.outline.map((e) => [e.number, e.empty]), [["", false], ["1", false], ["1.1", false], ["1.2", true], ["", false]]);
  assert.deepEqual(numbers.captions.map((c) => c.label), ["Hình 1.1", "Bảng 1.1"]);
  assert.deepEqual([...numbers.citations], [["y", 1], ["x", 2], ["z", 3]]);
  const labels = numbers.set.find().map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs["data-label"]);
  assert.ok(labels.includes("[?]"), "a citation without a reference says so");
});

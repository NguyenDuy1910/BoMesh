import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { Node as PMNode } from "prosemirror-model";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { adoptOrigins, bodyOf, blocksMarkdown, inlineMarkdown, parseBlocksOf, parseBody, parseInline } = await import("../src/modules/editor/markdown.ts");
const { parseBlocks } = await import("../src/modules/editor/grammar.ts");
const { schema } = await import("../src/modules/editor/schema.ts");
const { EditorState } = await import("prosemirror-state");

const options = { tableWord: "Bảng" };
const FIXTURES = new URL("../../../tests/fixtures/report/", import.meta.url);
const bodyOfFixture = (name: string) => {
  const text = readFileSync(new URL(`${name}.md`, FIXTURES), "utf8");
  return text.slice(text.indexOf("\n---\n", 3) + 5);
};
const NAMES = ["standard", "thesis-gaps", "english", "handwritten"];
/** The same tree without what each block remembers of its source: everything is written anew. */
const fresh = (doc: PMNode) => schema.nodeFromJSON(doc.toJSON());

test("a document nobody edited comes back byte for byte", () => {
  for (const name of NAMES) assert.equal(bodyOf(parseBody(bodyOfFixture(name)), options), bodyOfFixture(name), name);
  for (const body of ["", "\n", "\n# A\n## B\ntext\n\n\n\nmore  \n", "- a\n1. b\n\n> q\n\n---\n\n<b>x</b>\n", "Bảng: x {#a}\n\n| a | b |\n|:--|--:|\n| 1 | c \\| d |\n"]) assert.equal(bodyOf(parseBody(body), options), body || "\n", JSON.stringify(body));
});

test("every block written anew reads as the same block", () => {
  for (const name of NAMES) {
    const doc = parseBody(bodyOfFixture(name));
    const again = bodyOf(fresh(doc), options);
    assert.ok(parseBody(again).eq(parseBody(bodyOf(fresh(parseBody(again)), options))), `${name}: stable`);
    assert.deepEqual(parseBlocks(again).map((b) => b.kind), parseBlocks(bodyOfFixture(name)).map((b) => b.kind), name);
    const plain = (d: PMNode) => d.textContent.replace(/\s+/g, " ");
    assert.equal(plain(parseBody(again)), plain(doc), name);
  }
});

test("an edit writes its own block and nothing else", () => {
  const body = "\n# Mở đầu {-}\n\nMột  đoạn *cũ*   viết lạ.\n\n\n* mục   một\n* mục hai\n\nĐoạn cuối [@a].\n";
  let state = EditorState.create({ doc: parseBody(body) });
  const at = state.doc.content.size - 2; // before the last full stop
  state = state.apply(state.tr.insertText("!", at));
  assert.equal(bodyOf(state.doc, options), body.replace("Đoạn cuối [@a].", "Đoạn cuối [@a]!."));
  // A new empty paragraph is a place to type, not text.
  const end = state.doc.content.size;
  state = state.apply(state.tr.insert(end, schema.nodes.paragraph.create()));
  assert.equal(bodyOf(state.doc, options), body.replace("Đoạn cuối [@a].", "Đoạn cuối [@a]!."));
});

test("typed characters stay the characters typed", () => {
  const said = ["2 * 3 * 4", "a_b_c và _x_", "giá 5$ hay 10$", "[@không] [x](y) [#z", "# không phải tiêu đề", "- không phải mục", "1. không phải mục", "a < b <c> &amp; d", "**", "`mã", "~~x~~", "\\ và \\*", "| a | b |", "> trích", "===", "www.a.vn và a@b.vn", "$x$ là tiền"];
  for (const text of said) {
    const doc = schema.nodes.doc.create(null, [schema.nodes.paragraph.create(null, schema.text("trước")), schema.nodes.paragraph.create(null, schema.text(text))]);
    const back = parseBody(bodyOf(doc, options));
    assert.equal(back.childCount, 2, text);
    assert.equal(back.child(1).type.name, "paragraph", text);
    assert.equal(back.child(1).textContent, text, bodyOf(doc, options));
  }
});

test("marks, atoms and breaks survive being written and read", () => {
  const lines = [
    "**đậm** và *nghiêng* và ***cả hai***, `mã` [liên kết](https://a.vn/b_c)",
    "Theo [@codd-1970], xem [#so-do] và $E = mc^2$ [CẦN BỔ SUNG: số liệu]",
    "**đậm *nghiêng* tiếp** ~~bỏ~~",
    "dòng một\\\ndòng hai",
    "$$\\sum_i x_i$$",
  ];
  for (const line of lines) {
    const read = parseInline(line);
    assert.ok(parseInline(inlineMarkdown(read)).eq(read), `${line} → ${inlineMarkdown(read)}`);
  }
  const { strong } = schema.marks;
  // A mark that ends on a blank closes before it.
  const spaced = schema.nodes.paragraph.create(null, [schema.text("a "), schema.text("đậm ", [strong.create()]), schema.text("b")]);
  assert.equal(inlineMarkdown(spaced.content), "a **đậm** b");
});

test("random paragraphs keep their text, marks and atoms", () => {
  // A small deterministic generator: the same cases on every run.
  let seed = 7;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const words = ["báo", "cáo", "x_1", "a*b", "5$", "[1]", "(", ")", "kết quả", "–", "1.", "#", "~", "<", "&", "cơ sở", "."];
  const { strong, em, code } = schema.marks;
  let wrong = 0;
  for (let k = 0; k < 400; k++) {
    const nodes: PMNode[] = [];
    for (let i = 0; i < 2 + next(7); i++) {
      const kind = next(10);
      if (kind === 0) nodes.push(schema.nodes.cite.create({ key: "k1" }));
      else if (kind === 1) nodes.push(schema.nodes.gap.create({ text: "[CẦN BỔ SUNG: x]" }));
      else nodes.push(schema.text(`${words[next(words.length)]!}${next(2) ? " " : ""}`, kind === 2 ? [strong.create()] : kind === 3 ? [em.create()] : kind === 4 ? [strong.create(), em.create()] : kind === 5 ? [code.create()] : []));
    }
    const p = schema.nodes.paragraph.create(null, nodes);
    const back = parseBody(bodyOf(schema.nodes.doc.create(null, [p]), options));
    const text = (node: PMNode) => node.textBetween(0, node.content.size, "", (leaf) => leaf.type.spec.leafText?.(leaf) ?? "").trim();
    if (back.childCount !== 1 || text(back.child(0)) !== text(p)) {
      wrong++;
      if (wrong < 4) console.log(JSON.stringify(text(p)), "→", JSON.stringify(bodyOf(schema.nodes.doc.create(null, [p]), options)));
    }
  }
  assert.equal(wrong, 0);
});

test("lists, tables, figures and headings written anew", () => {
  const source = "- một\n  1. hai\n  2. ba\n- bốn\n\nBảng: Kết *quả* {#kq}\n\n| A | B |\n|---|:---:|\n| 1 | x \\| y |\n\n![Sơ đồ {#sd}](/doc/abc)\n\n## Mục [CẦN BỔ SUNG: tên] {-}\n\n```sql\nSELECT 1;\n```";
  assert.equal(blocksMarkdown(parseBlocksOf(source).map((node) => schema.nodeFromJSON(node.toJSON())), options), source);
});

test("text from elsewhere keeps its own bytes once it is in the document", () => {
  const before = parseBody("Một.\n\nHai.\n");
  const after = parseBody("Một.\n\n\nHai  *khác*.\n");
  // The document keeps its old first block (it reads the same) and takes the second one.
  const doc = after.copy(after.content.replaceChild(0, before.child(0)));
  adoptOrigins(doc, after);
  assert.equal(bodyOf(doc, options), "Một.\n\n\nHai  *khác*.\n");
});

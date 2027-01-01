import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

const { RevealPacer, crossReferencesOf, openMathAsCode, rehypeCaret, segmentMarkdown, snapToBoundary } = await import("../src/modules/chat/streaming-markdown.ts");
const { CitationContext, Segments } = await import("../src/modules/chat/markdown-blocks.ts");
const { markedText, sourceLookup } = await import("../src/modules/chat/citations.ts");
type Segment = import("../src/modules/chat/streaming-markdown.ts").Segment;

/** The answer's Markdown with the writing caret, as the chat renders it while streaming. */
const withCaret = (markdown: string) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm], rehypePlugins: [rehypeCaret] }, markdown));
const CARET = '<span class="chat-caret" aria-hidden="true"></span>';

test("the caret never goes inside a void element and sits at the very end of the text", () => {
  // A hard line break, a rule, a task checkbox: React refuses children on void elements.
  assert.ok(withCaret("Line one  \nline two").endsWith(`line two${CARET}</p>`));
  assert.ok(withCaret("Text\n\n---").endsWith(`<hr/>${CARET}`));
  assert.ok(withCaret("- [ ] task").includes(`task${CARET}</li>`));
  // After the last words, not inside an earlier bold run.
  assert.ok(withCaret("a **b** c").endsWith(`c${CARET}</p>`));
  assert.ok(withCaret("ends **bold**").endsWith(`</strong>${CARET}</p>`));
  // Into the last cell and the last item, never into code.
  assert.ok(withCaret("| a |\n|---|\n| b |").includes(`b${CARET}</td>`));
  assert.ok(withCaret("- one\n- two").includes(`two${CARET}</li>`));
  assert.ok(withCaret("```\ncode\n```").endsWith(`</pre>${CARET}`));
});

const FRAME = 1000 / 60;

/** Paint frames until ``until`` ms; ``arrivals`` add text at their time. Returns each frame's shown length. */
function simulate(text: string, arrivals: Array<[at: number, length: number]>, until: number, doneAt = Infinity) {
  const pacer = new RevealPacer();
  const frames: Array<{ now: number; received: number; position: number; shown: number }> = [];
  let received = 0;
  let shown = 0;
  for (let now = 0; now <= until; now += FRAME) {
    for (const [at, length] of arrivals) if (at <= now && length > received) received = length;
    const position = pacer.advance(received, FRAME, now >= doneAt);
    shown = snapToBoundary(text.slice(0, received), position, shown);
    frames.push({ now, received, position, shown });
  }
  return frames;
}

/* ── Pieces ── */

/** Rendered HTML; the whitespace between tags is not content. */
const html = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(element).replace(/>\s+</g, "><");
/** The answer as the chat renders it: from its pieces, streamed (`open`, cut where it is) or stored. */
const pieces = (markdown: string, open = false) => html(createElement(Fragment, null, createElement(Segments, { segments: segmentMarkdown(markdown, open), open, refs: crossReferencesOf(markdown) })));

const LIST = Array.from({ length: 12 }, (_, i) => `${i + 1}. **Mục ${i}**: nội dung giải thích về chính sách ${i} theo tài liệu nội bộ [${(i % 5) + 1}].\n\n   Chi tiết bổ sung cho mục ${i}, gồm điều kiện áp dụng.\n`).join("\n");
const TABLE = ["| Chỉ tiêu | Q1 | Q2 | Q3 | Ghi chú |", "|---|---:|:-:|---|---|"].concat(Array.from({ length: 40 }, (_, i) => `| Doanh thu mảng ${i} | ${i * 10} | ${i * 11} | ${i * 12} | tăng trưởng ổn định [${(i % 5) + 1}] |`)).join("\n");

const SAMPLES: Record<string, string> = {
  "paragraphs and headings": "# Tổng quan\n\nĐoạn một với **đậm** và *nghiêng* [1].\n\n## Chi tiết\n\nĐoạn hai\nnối dòng.",
  "loose numbered list": `Các bước:\n\n${LIST}`,
  "tight bullets after a paragraph": "Gồm:\n- một\n- hai [2]\n- ba",
  "list numbered from 3": "3. ba\n4. bốn\n5. năm",
  "nested list": "- cha\n  - con một\n  - con hai\n- cha hai\n\n  đoạn thêm",
  "list item with code": "1. Chạy:\n\n   ```bash\n   make init\n\n   make seed\n   ```\n2. Xong",
  "a new bullet starts a new list": "- a\n- b\n* c\n* d",
  "list then heading": "- a\n- b\n# Tiêu đề\n\nVăn bản",
  "task list": "- [ ] việc một\n- [x] việc hai",
  table: `Bảng:\n\n${TABLE}\n\nKết luận.`,
  "table after a paragraph, a lazy row": "Số liệu\n| a | b |\n|---|---|\n| 1 | 2 |\ndòng lười",
  "math and code": "Công thức $a^2 + b^2$ và\n\n$$\n\\frac{a}{b}\n$$\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n> Trích dẫn\n\n---\n\nHết.",
  "reference definitions": "Xem [chính sách][p].\n\n[p]: https://example.com/p\n",
};

/** The top-level blocks of rendered HTML, the writing caret left out. */
function blocks(rendered: string): string[] {
  const out = rendered.replace(/<span class="chat-caret"[^>]*><\/span>/g, "");
  const found: string[] = [];
  let depth = 0, start = 0;
  for (const m of out.matchAll(/<(\/?)([a-z0-9]+)[^>]*?(\/?)>/g)) {
    const [, close, tag, self] = m;
    if (self || ["hr", "br", "img", "input"].includes(tag!)) { if (!depth) found.push(m[0]); continue; }
    if (close) { depth -= 1; if (!depth) found.push(out.slice(start, m.index! + m[0].length)); }
    else { if (!depth) start = m.index!; depth += 1; }
  }
  return found;
}

test("text under a line of dashes stays a paragraph, then a rule: no heading appears under text already shown", () => {
  assert.deepEqual(blocks(pieces("Tiêu đề phụ\n---\n\nĐoạn sau.")), ["<p>Tiêu đề phụ</p>", "<hr/>", "<p>Đoạn sau.</p>"]);
  assert.equal(blocks(pieces("Tiêu đề phụ", true))[0], "<p>Tiêu đề phụ</p>");
});

test("a line break written as <br> breaks the line, in a table cell too", () => {
  assert.match(pieces("| A | B |\n|---|---|\n| dòng 1<br>dòng 2 | x |"), /<td>dòng 1<br\/>dòng 2<\/td>/);
  assert.ok(!pieces("Một<br/>hai").includes("&lt;br"));
});

test("a quote opening with [!WARNING] is a warning callout with its title, from its first line, never the raw marker", () => {
  const text = "> [!WARNING]\n> Không tắt máy khi đang cập nhật.";
  const out = pieces(text);
  assert.match(out, /<div class="chat-callout chat-callout--warning" role="note"><div class="chat-callout__title"><svg[^>]*>.*?<\/svg>Cảnh báo<\/div><p>Không tắt máy khi đang cập nhật.<\/p><\/div>/);
  assert.match(pieces("> [!WARNING]\n", true), /chat-callout--warning/);
  for (let at = 1; at <= text.length; at += 1) assert.ok(!pieces(text.slice(0, at), at < text.length).includes("[!WARNING]") || at < "> [!WARNING]".length, `raw marker at ${at}`);
  assert.match(pieces("> Trích dẫn [!note] ở giữa"), /<blockquote>/, "only a marker that opens the quote");
});

test("a blank line before a later item never changes the items already shown", () => {
  const before = pieces("- Bước một ngắn\n- Bước hai ngắn\n");
  const after = pieces("- Bước một ngắn\n- Bước hai ngắn\n\n- Bước ba sau dòng trống\n\n  với đoạn thêm");
  assert.equal(after.slice(0, before.indexOf("</ul>")), before.slice(0, before.indexOf("</ul>")));
  // An item with a paragraph of its own is loose by itself.
  assert.match(after, /<li><p>Bước ba sau dòng trống<\/p><p>với đoạn thêm<\/p><\/li>/);
});

test("a marker standing for its own citations renders as its chip, never as a footnote number or a mark", () => {
  const answer = "USD 75 a day [1].\n\n- First day 75% [1]\n- Footnote too[^n]\n\n[^n]: Note.";
  const reference = (location: string) => ({ item: "workspaces/w/items/a", revision: "workspaces/w/items/a/revisions/1", structureVersion: "0123456789abcdef", refs: ["texts/1"], quote: location, location, highlights: [] });
  const markers = [
    { at: answer.indexOf("[1]"), n: 1, references: [reference("Per diem")], available: true },
    { at: answer.lastIndexOf("[1]"), n: 1, references: [reference("First and last day")], available: true },
  ];
  const sources = [{ n: 1, item: "workspaces/w/items/a", title: "Travel policy", references: markers.flatMap((m) => m.references), available: true }];
  const shown = markedText(answer, markers);
  const markup = html(createElement(CitationContext.Provider, { value: { lookup: sourceLookup(sources), markers } }, createElement(Segments, { segments: segmentMarkdown(shown, false), open: false, refs: crossReferencesOf(shown) })));

  const chips = [...markup.matchAll(/<button[^>]*class="cite"[^>]*aria-label="([^"]*)"[^>]*>1<\/button>/g)].map((m) => m[1]);
  assert.equal(chips.length, 2);
  assert.ok(chips[0]!.includes("Per diem") && chips[1]!.includes("First and last day"), "each chip names its own passage");
  assert.ok(!/[\uE000-\uF8FF]/.test(markup), "no private-use mark reaches the page");
  assert.equal((markup.match(/<sup/g) ?? []).length, 2, "only the footnote call and its definition are superscripts");
});

test("a footnote shows as its number from the moment it is written, and its definition as that number and text", () => {
  const text = "Câu có chú thích[^nguon].\n\nCâu khác[^b].\n\n[^nguon]: Nguồn nội bộ.\n[^b]: Sổ tay sinh viên.";
  for (let at = 1; at <= text.length; at += 1) assert.ok(!pieces(text.slice(0, at), at < text.length).includes("[^"), `raw footnote at ${at}`);
  const first = blocks(pieces("Câu có chú thích[^nguon].", true))[0];
  assert.equal(first, '<p>Câu có chú thích<sup class="chat-fn">1</sup>.</p>');
  const final = blocks(pieces(text));
  assert.equal(final[0], first);
  assert.equal(final[1], '<p>Câu khác<sup class="chat-fn">2</sup>.</p>');
  assert.match(final[2]!, /<sup class="chat-fn">1<\/sup> Nguồn nội bộ\./);
});

test("a reference link is its text, locked, until its definition is complete; a shortcut reference stays text", () => {
  const locked = pieces("Xem [chính sách][p] trước.", true);
  assert.match(locked, /<span class="chat-link is-locked" aria-disabled="true">chính sách<\/span>/);
  const linked = pieces("Xem [chính sách][p] trước.\n\n[p]: https://example.com/p\n");
  assert.match(linked, /<a class="chat-link" href="https:\/\/example.com\/p"[^>]*>chính sách<\/a>/);
  assert.equal(linked.replace(/<[^>]+>/g, ""), locked.replace(/<[^>]+>/g, ""));
  assert.match(pieces("Xem [p] trước.\n\n[p]: https://example.com/p\n"), /<p>Xem \[p\] trước\.<\/p>/);
});

/** The piece re-parsed at each step: the last segment, or of a list or table its last item or row. */
function writing(segments: readonly Segment[]): string {
  const last = segments.at(-1);
  if (!last) return "";
  if (last.kind === "list") return last.items.at(-1) ?? "";
  if (last.kind === "table") return last.rows.at(-1) ?? last.header;
  return last.source;
}

test("while a list or a table is written only its last item or row is re-parsed", () => {
  const items = LIST.split(/\n(?=\d+\. )/);
  const longestItem = Math.max(...items.map((i) => i.length + 1));
  for (let at = 10; at <= LIST.length; at += 3) assert.ok(writing(segmentMarkdown(LIST.slice(0, at), true)).length <= longestItem, `list cut at ${at}`);
  const rows = TABLE.split("\n");
  const longestRow = Math.max(...rows.map((r) => r.length));
  for (let at = rows[0]!.length + rows[1]!.length + 2; at <= TABLE.length; at += 3) {
    assert.ok(writing(segmentMarkdown(TABLE.slice(0, at), true)).length <= longestRow, `table cut at ${at}`);
  }
});

test("a table shows nothing until its delimiter row is complete, then its header", () => {
  for (const text of ["Số liệu\n| Chỉ tiêu | Q1 |", "Số liệu\n| Chỉ tiêu | Q1 |\n|---|-"]) {
    const out = pieces(text, true);
    assert.ok(!out.includes("|"), out);
    assert.ok(out.includes("Số liệu"));
  }
  assert.match(pieces("| Chỉ tiêu | Q1 |\n|---|---|", true), /<thead><tr><th>Chỉ tiêu<\/th><th>Q1<\/th><\/tr><\/thead>/);
  // A line that only looked like a header is text once the stream ends.
  assert.equal(pieces("Số liệu\n| Chỉ tiêu | Q1 |"), "<p>Số liệu\n| Chỉ tiêu | Q1 |</p>");
});

test("a table's columns are fixed by its header: rows that arrive later never move them, long cells wrap", () => {
  const head = "| Tiêu chí | TCP | UDP |\n|---|---|---|\n";
  const colgroup = (html: string) => /<colgroup>.*?<\/colgroup>/.exec(html)?.[0];
  const shortRows = pieces(`${head}| A | b | c |`, true);
  const longRows = pieces(`${head}| A | b | c |\n| Một dòng rất dài với nhiều chữ để thử | ${"x ".repeat(80)}| y |`);
  assert.ok(colgroup(shortRows), "the header fixes the widths");
  assert.equal(colgroup(longRows), colgroup(shortRows));
  assert.match(shortRows, /class="chat-table is-fixed"/);
});

test("keeps a fenced code block whole even when it contains a blank line", () => {
  const segments = segmentMarkdown("Here is the fix:\n\n```python\na = 1\n\nb = 2\n```\nDone.", true);
  assert.deepEqual(segments.map((s) => s.kind === "md" && s.source), ["Here is the fix:\n\n", "```python\na = 1\n\nb = 2\n```\nDone."]);
});

test("math still being written shows as its TeX, never as a broken formula", () => {
  assert.equal(openMathAsCode("Ta có\n$$\n\\frac{a"), "Ta có\n\n```tex\n\\frac{a\n```");
  assert.equal(openMathAsCode("Ta có $\\frac{a"), "Ta có `$\\frac{a`");
  assert.equal(openMathAsCode("Ta có $a$ và $b$"), "Ta có $a$ và $b$");
  assert.equal(openMathAsCode("Giá $ 5"), "Giá $ 5");
});

/** A stored answer (conversation "cho tôi công thức phương trình bậc 2"): one-line `$$…$$` formulas, two of them
 *  continuing list items after a hard line break. */
const QUADRATIC = [
  "Phương trình bậc hai có dạng:",
  "",
  "$$ax^2 + bx + c = 0 \\quad (a \\ne 0)$$",
  "",
  "Tính biệt thức:",
  "",
  "$$\\Delta = b^2 - 4ac$$",
  "",
  "Nghiệm của phương trình:",
  "",
  "- Nếu $\\Delta < 0$: phương trình vô nghiệm trong tập số thực.",
  "- Nếu $\\Delta = 0$: phương trình có nghiệm kép  ",
  "  $$x = \\frac{-b}{2a}$$",
  "- Nếu $\\Delta > 0$: phương trình có hai nghiệm phân biệt  ",
  "  $$x_1 = \\frac{-b+\\sqrt{\\Delta}}{2a}, \\qquad x_2 = \\frac{-b-\\sqrt{\\Delta}}{2a}$$",
].join("\n");

const MATH_SAMPLES: Record<string, string> = {
  "formulas inside bullet items": QUADRATIC,
  "formula at column 0 right under an item": "- Nếu $\\Delta = 0$: nghiệm kép\n$$x = \\frac{-b}{2a}$$\n- Nếu $\\Delta > 0$: hai nghiệm",
  "formulas inside numbered items": "1. Tính biệt thức:\n   $$\\Delta = b^2 - 4ac$$\n2. Tính nghiệm:\n   $$x = \\frac{-b \\pm \\sqrt{\\Delta}}{2a}$$\n3. Kết luận.",
  "formula right after a paragraph, no blank line": "Ta có công thức\n$$\\Delta = b^2 - 4ac$$\nvới a khác 0.",
  "formulas one after another": "$$a = 1$$\n$$b = 2$$\n\n$$\nc = 3\n$$\n$$\nd = 4\n$$",
  "a display block whose lines look like list items": "- Bước một:\n\n  $$\n  - b + 1\n  1. x\n  $$\n- Bước hai",
  "a formula KaTeX cannot read, in Vietnamese": "Công thức: $$\\frac{a}{ trình tính$$ xong.\n\n$$\n\\frac{1}{ trình\n$$",
};

/** An answer's pieces in order, flat: blocks, list items, table header and rows. */
function parts(segments: readonly Segment[]): string[] {
  return segments.flatMap((s) => (s.kind === "md" ? [`md:${s.source}`] : s.kind === "list" ? s.items.map((item) => `li:${item}`) : [`th:${s.header}`, ...s.rows.map((row) => `tr:${row}`)]));
}

test("formulas in lists and paragraphs render as KaTeX, keep every item, and never print undefined", () => {
  for (const [name, markdown] of Object.entries(MATH_SAMPLES)) {
    const out = pieces(markdown);
    assert.ok(!out.includes("undefined"), name);
    assert.ok(!out.includes("katex-error"), name);
  }
  const out = pieces(QUADRATIC);
  const list = out.slice(out.indexOf("<ul>"));
  assert.equal((list.match(/<li>/g) ?? []).length, 3);
  assert.equal((list.match(/class="katex-display"/g) ?? []).length, 2);
  assert.ok(!/<p>[^<]*\\frac/.test(out), "no formula is left as raw TeX");
  // The formula under an item at column 0 is still written as the item's formula, and the next item is kept.
  const lazy = pieces(MATH_SAMPLES["formula at column 0 right under an item"]!);
  assert.match(lazy, /hai nghiệm/);
  assert.ok(!/<p>[^<]*\\frac/.test(lazy));
});

test("while an answer is written, settled pieces never change", () => {
  for (const [name, markdown] of Object.entries({ ...SAMPLES, ...MATH_SAMPLES })) {
    const final = parts(segmentMarkdown(markdown, false));
    for (let at = 1; at < markdown.length; at += 1) {
      // Every piece but the one being written is settled: it is already the final answer's piece.
      const done = parts(segmentMarkdown(markdown.slice(0, at), true)).slice(0, -1);
      assert.deepEqual(done, final.slice(0, done.length), `${name}: a settled piece changed at ${at}`);
      if (name in MATH_SAMPLES) assert.ok(!pieces(markdown.slice(0, at), true).includes("undefined"), `${name} at ${at}`);
    }
  }
});

test("an empty formula shows nothing, one KaTeX cannot read shows its TeX quietly", () => {
  assert.equal(pieces("A $$ $$ B"), pieces("A  B"));
  assert.equal(pieces("$$\n\n$$"), "");
  const broken = pieces("$$\n\\frac{1}{ trình\n$$");
  assert.match(broken, /<code class="math-error math-error--display">\\frac\{1\}\{ trình<\/code>/);
  assert.ok(!broken.includes("undefined") && !broken.includes("color:"));
  assert.match(pieces("Giá $\\frac{1$ đồng"), /<code class="math-error">\\frac\{1<\/code>/);
  // A formula still open at the end of the stream shows as its TeX, not as math or as an error.
  const open = pieces("Ta có\n\n$$\nx = \\frac{-b}{", true);
  assert.ok(!open.includes("katex") && !open.includes("math-error") && open.includes("\\frac{-b}{"), open);
});

test("reveals whole words and never overshoots the received text", () => {
  const text = "The quick brown fox jumps over the lazy dog and keeps running along.";
  const frames = simulate(text, [[0, text.length]], 3000, 0);

  const paints = [...new Set(frames.map((f) => f.shown))].map((n) => text.slice(0, n));
  assert.ok(paints.length > 3, "a burst is revealed over several paints");
  assert.equal(paints.at(-1), text);
  for (const paint of paints.slice(0, -1)) assert.match(paint, /(^$|[ \n\t]$)/, `"${paint}" ends mid-word`);
  for (const f of frames) assert.ok(f.shown <= f.received);
});

test("trails the received text by a steady lag through network bursts, never stalling while text waits", () => {
  // 30 characters every 300ms (100 characters/s), the way a model streams over a proxy.
  const text = "lorem ipsum dolor sit amet ".repeat(40);
  const arrivals: Array<[number, number]> = [];
  for (let at = 0, length = 30; length <= text.length; at += 300, length += 30) arrivals.push([at, length]);
  const frames = simulate(text, arrivals, 6000).filter((f) => f.now >= 1000 && f.now <= 6000);

  for (let i = 1; i < frames.length; i += 1) {
    const step = frames[i]!.position - frames[i - 1]!.position;
    // A burst is spread over the lag: max(1, ceil(backlog / (220ms / one frame))) characters a frame.
    assert.ok(step <= 3, `jumped ${step.toFixed(1)} characters in one frame at ${frames[i]!.now.toFixed(0)}ms`);
    if (frames[i - 1]!.position < frames[i - 1]!.received) assert.ok(step > 0, `stalled at ${frames[i]!.now.toFixed(0)}ms with text waiting`);
  }
  // It keeps up: never more than one burst (and a frame's worth) behind.
  for (const f of frames) assert.ok(f.received - f.position <= 33, `fell ${f.received - f.position} characters behind`);
});

test("drains what is left within about 300ms once the stream ends", () => {
  const text = "word ".repeat(2000); // 10k characters arriving at once, then the stream ends
  const frames = simulate(text, [[0, text.length]], 3000, 0);
  const finished = frames.find((f) => f.shown === text.length);
  assert.ok(finished && finished.now <= 320, `finished at ${finished?.now.toFixed(0)}ms`);
});

test("shows a short reply at once without waiting for more text", () => {
  const frames = simulate("Hi", [[0, 2]], 200);
  assert.ok(frames.find((f) => f.shown === 2)!.now <= 100);
  assert.equal(snapToBoundary("Hi there", 8, 2), 8);
});

/** Every length `snapToBoundary` reveals while `text` is revealed one character at a time. */
function cuts(text: string): string[] {
  const out = new Set<string>();
  let shown = 0;
  for (let at = 1; at < text.length; at += 1) {
    shown = snapToBoundary(text, at, shown);
    out.add(text.slice(0, shown));
  }
  return [...out];
}

test("never shows part of a word or of a Vietnamese letter, written composed (NFC) or decomposed (NFD)", () => {
  for (const form of ["NFC", "NFD"] as const) {
    const text = "Nghỉ phép năm được chuyển sang năm sau tối đa năm ngày".normalize(form);
    for (const cut of cuts(text)) {
      const rest = text.slice(cut.length);
      // Whole words: the cut is at a space on one side or the other.
      assert.ok(/(^|\s)$/u.test(cut) || /^\s/u.test(rest), `${form}: "${cut}"`);
      assert.ok(!/^\p{M}/u.test(rest), `${form}: "${cut}" leaves a combining mark behind`);
    }
  }
  // A token longer than a word reveals grapheme by grapheme, never splitting a decomposed letter from its marks.
  const long = "Đường_dẫn_rất_dài_không_có_dấu_cách_nào_ở_đây_cả_đúng_không".normalize("NFD");
  const parts = cuts(long);
  assert.ok(parts.length > 3, "a long token is revealed as it is written");
  for (const cut of parts) assert.ok(!/^\p{M}/u.test(long.slice(cut.length)), `"${cut}" leaves a combining mark behind`);
});

test("never shows part of an emoji sequence", () => {
  const family = "👨‍👩‍👧‍👦";
  const text = `Nhóm ${family.repeat(8)} hoàn thành 👍🏽 rồi`;
  for (const cut of cuts(text)) {
    const rest = text.slice(cut.length);
    assert.ok(!/^[\u200d\u{1F3FB}-\u{1F3FF}\uFE0F]/u.test(rest), `cut before "${rest.slice(0, 4)}"`);
    assert.ok(!/\u200d$/u.test(cut), `cut "${cut}" ends with a joiner`);
  }
});

test("never shows a markdown run in part, an opening run alone, or a link or citation being written", () => {
  const text = "Mức **20 tuần** có lương [1] theo [chính sách nghỉ](https://example.com/policy/leave) mới.";
  for (const cut of cuts(text)) {
    assert.ok(!/(^|\s)\*{1,2}$/.test(cut), `"${cut}" ends with an opening run`);
    assert.ok(!/\*$/.test(cut) || /\*\*$/.test(cut), `"${cut}" splits **`);
    const open = cut.lastIndexOf("[");
    assert.ok(open < cut.lastIndexOf("]") || open === -1, `"${cut}" shows an unclosed [`);
    assert.ok(!/\]\([^)]*$/.test(cut), `"${cut}" shows a link target being written`);
  }
});

test("a link to a page of the app opens it, except where the reader can't open the sharer's files", () => {
  const render = (text: string, value: Record<string, unknown> = {}) =>
    renderToStaticMarkup(createElement(CitationContext.Provider, { value: { lookup: new Map(), ...value } }, createElement(Segments, { segments: segmentMarkdown(text, true) } as never)));
  const text = "Đây: [Đề mạng](/work/1) và [web](https://a.vn/x)";
  assert.match(render(text), /href="\/work\/1"/);
  const shared = render(text, { renderCite: () => null });
  assert.doesNotMatch(shared, /\/work\/1/);
  assert.match(shared, /Đề mạng/);
  assert.match(shared, /href="https:\/\/a\.vn\/x"/);
});

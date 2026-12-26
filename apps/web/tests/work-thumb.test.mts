import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

const { draftThumb, quizThumb, skipHeader, thumbOf, plainLine } = await import("../src/modules/work/thumb.ts");
const { templateTone, kindTone } = await import("../src/modules/templates/tones.ts");
const { templateHref } = await import("../src/modules/work/kinds.ts");
const { practiceFromParams, reportFromParams } = await import("../src/modules/chat/newChat.ts");

const REPORT = `---
report: 1
type: course
title: Thiết kế cơ sở dữ liệu quản lý điểm sinh viên
layout: {font: Times New Roman, size: 13}
---

# Mở đầu {-}

Quản lý điểm sinh viên đòi hỏi **cơ sở dữ liệu** được tổ chức hợp lý.

# Cơ sở lý thuyết

Chương này trình bày các nền tảng lý thuyết.
`;

test("a report's header is skipped; the first heading and the lines under it are the thumbnail", () => {
  assert.equal(skipHeader(REPORT).startsWith("\n# Mở đầu"), true);
  const t = draftThumb(REPORT);
  assert.equal(t.heading, "Mở đầu");
  assert.deepEqual(t.lines, ["Quản lý điểm sinh viên đòi hỏi cơ sở dữ liệu được tổ chức hợp lý."]);
});

test("a heading with nothing under it gives way to the next; two lines at most", () => {
  const t = draftThumb("# Mở đầu {-}\n\n# Cơ sở lý thuyết\n\nMột.\n\nHai.\n\nBa.\n");
  assert.equal(t.heading, "Cơ sở lý thuyết");
  assert.deepEqual(t.lines, ["Một.", "Hai."]);
});

test("the title line at the top is skipped; text before the first heading is the thumbnail's text; no headings is lines only", () => {
  const t = draftThumb("# The causes of the First World War\n\nAlliances tied the powers together.\n\n## Background\n\nMore.", "The causes of the First World War");
  assert.equal(t.heading, null);
  assert.deepEqual(t.lines, ["Alliances tied the powers together."]);
  const under = draftThumb("# The causes\n\n## Background\n\nMore.", "The causes");
  assert.deepEqual(under, { heading: "Background", lines: ["More."] });
  const plain = draftThumb("Just a paragraph.\nAnd another.\n");
  assert.equal(plain.heading, null);
  assert.deepEqual(plain.lines, ["Just a paragraph.", "And another."]);
});

test("code, images, table rules and bracketed placeholders are not text", () => {
  const t = draftThumb("## Setup\n\n```sh\nnpm i\n```\n\n![fig](a.png)\n\n|---|---|\n\n[TO ADD: source]\n\nReal line with `code` and a [link](http://x).\n");
  assert.equal(t.heading, "Setup");
  assert.deepEqual(t.lines, ["Real line with code and a link."]);
});

test("plain text drops list marks, emphasis and escapes", () => {
  assert.equal(plainLine("- *Một* __hai__ \\*ba\\*"), "Một hai *ba*");
  assert.equal(plainLine("1) > quoted"), "quoted");
});

test("a quiz's thumbnail is its first question; text that is not a quiz reads as a draft", () => {
  const quiz = "## Questions\n\n1. Điểm trung bình phải đạt mức nào?\n   A. Yếu\n   B. Khá\n   C. Giỏi\n   D. Trung bình\n\n## Answer key\n\n1. D\n";
  assert.deepEqual(quizThumb(quiz), { heading: null, lines: ["1. Điểm trung bình phải đạt mức nào?"] });
  assert.deepEqual(thumbOf("QUIZ", quiz), quizThumb(quiz));
  assert.deepEqual(thumbOf("QUIZ", "# Notes\n\nNot a quiz."), { heading: "Notes", lines: ["Not a quiz."] });
  assert.deepEqual(thumbOf("DRAFT", "   \n"), { heading: null, lines: [] });
});

test("tones: a declared one is kept, an unknown one falls back to the palette by index; kinds have their own", () => {
  assert.equal(templateTone("purple", 0), "purple");
  assert.equal(templateTone("mauve", 1), "orange");
  assert.equal(templateTone(undefined, 9), "orange");
  assert.equal(kindTone("QUIZ"), "amber");
  assert.equal(kindTone("WHATEVER"), "purple");
});

test("a template's link opens the right job with its key, and New chat chooses it from the address", () => {
  assert.equal(templateHref({ kind: "QUIZ", key: "exam" }), "/chat?mode=practice&template=exam");
  assert.equal(templateHref({ kind: "DRAFT", key: "thesis" }), "/chat?mode=report&template=thesis");
  assert.equal(reportFromParams(new URLSearchParams("mode=report&template=thesis")).type, "thesis");
  assert.equal(reportFromParams(new URLSearchParams("mode=report&type=course&template=thesis")).type, "course");
  const exam = { kind: "QUIZ", key: "exam", options: { questions: "15", difficulty: "balanced", minutes: "30" } } as const;
  const o = practiceFromParams(new URLSearchParams("mode=practice&template=exam"), [exam]);
  assert.deepEqual(o, { count: 15, mix: "balanced", format: "exam", minutes: 30 });
  // An explicit value still wins; a key the server doesn't have changes nothing.
  assert.equal(practiceFromParams(new URLSearchParams("mode=practice&template=exam&count=5"), [exam]).count, 5);
  assert.equal(practiceFromParams(new URLSearchParams("mode=practice&template=nope"), [exam]).format, "practice");
});

import assert from "node:assert/strict";
import test from "node:test";

const { escapeLoneDollars, mathSegments, plainOf, typeset } = await import("../src/modules/chat/math.ts");

const text = (s: string) => ({ math: false, text: s });
const math = (s: string) => ({ math: true, text: s });

test("text without a formula comes back as one run, unchanged", () => {
  assert.deepEqual(mathSegments("Dạng chuẩn 3NF yêu cầu gì?"), [text("Dạng chuẩn 3NF yêu cầu gì?")]);
  assert.deepEqual(mathSegments(""), []);
});

test("formulas between single dollars are split from the text around them", () => {
  assert.deepEqual(mathSegments("Tính $x^2 + 1$ khi $x = 2$."), [text("Tính "), math("x^2 + 1"), text(" khi "), math("x = 2"), text(".")]);
  assert.deepEqual(mathSegments("$E = mc^2$"), [math("E = mc^2")]);
  assert.deepEqual(mathSegments("A. $\\frac{1}{2}$"), [text("A. "), math("\\frac{1}{2}")]);
  // An escaped dollar inside a formula belongs to it.
  assert.deepEqual(mathSegments("Giá $5\\$ + x$ nhé"), [text("Giá "), math("5\\$ + x"), text(" nhé")]);
  assert.deepEqual(mathSegments("$$a^2 + b^2 = c^2$$ là định lý nào?"), [{ math: true, text: "a^2 + b^2 = c^2", display: true }, text(" là định lý nào?")]);
});

test("a lone dollar sign is money: it never swallows text", () => {
  for (const money of [
    "Giá 5$ một chiếc",
    "Giá 5$ và 10$ một cặp",
    "It costs $5 and $10 a pair",
    "Lãi $20,000 rồi lỗ $30,000 trong năm",
    "Chỉ có $ thôi",
    "Viết \\$5 và \\$10",
    "Hai dòng $a\nb$ không phải công thức",
    "$ x $ có dấu cách",
    "$$",
  ])
    assert.deepEqual(mathSegments(money), [text(money)], money);
  // Money before a real formula leaves the formula alone.
  assert.deepEqual(mathSegments("Mua với $5 thì $x = 5$."), [text("Mua với $5 thì "), math("x = 5"), text(".")]);
  // A closing dollar is never followed by a digit.
  assert.deepEqual(mathSegments("$5 hay $6$7"), [text("$5 hay $6$7")]);
});

test("a plain run shows an escaped dollar as a dollar", () => {
  assert.equal(plainOf(text("Viết \\$5 và \\$10")), "Viết $5 và $10");
  assert.equal(plainOf(text("Không có gì")), "Không có gì");
});

test("a formula is typeset once and copied after; one KaTeX cannot read stays its TeX", () => {
  const first = typeset("x^2", false);
  const again = typeset("x^2", false);
  assert.deepEqual(again, first);
  assert.notEqual(again, first);
  assert.match(JSON.stringify(first), /katex/);
  const broken = typeset("\\frac{1}{", false);
  assert.deepEqual(broken, [{ type: "element", tagName: "code", properties: { className: ["math-error"] }, children: [{ type: "text", value: "\\frac{1}{" }] }]);
});

test("Markdown keeps its formulas and escapes every other dollar sign, outside code", () => {
  assert.equal(escapeLoneDollars("Không có ký hiệu nào"), "Không có ký hiệu nào");
  assert.equal(escapeLoneDollars("Công thức $E = mc^2$ và giá $5 đến $10."), "Công thức $E = mc^2$ và giá \\$5 đến \\$10.");
  assert.equal(escapeLoneDollars("Đã viết \\$5 sẵn"), "Đã viết \\$5 sẵn");
  assert.equal(escapeLoneDollars("Lệnh `echo $HOME` in ra $HOME"), "Lệnh `echo $HOME` in ra \\$HOME");
  assert.equal(escapeLoneDollars("```sh\necho $PATH\n```\nGiá $5"), "```sh\necho $PATH\n```\nGiá \\$5");
  assert.equal(escapeLoneDollars("$$\n\\sum_{i=1}^n i\n$$\nTổng là $n(n+1)/2$, phí 3$."), "$$\n\\sum_{i=1}^n i\n$$\nTổng là $n(n+1)/2$, phí 3\\$.");
  assert.equal(escapeLoneDollars("Một dòng $$a^2$$ giữa chữ"), "Một dòng $$a^2$$ giữa chữ");
});

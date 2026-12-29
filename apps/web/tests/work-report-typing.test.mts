import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { asTyped, grownHeight } = await import("../src/modules/work/report/autosize.ts");
const { withoutMathMarks } = await import("../src/modules/chat/math.ts");
const { mergeVersions, versionRow } = await import("../src/modules/work/versions.ts");

test("a text area grows only when its text no longer fits", () => {
  // Without a border the box's three measures are equal while the text fits: it must not gain height with every key.
  assert.equal(grownHeight({ scroll: 375, client: 375, offset: 375 }), null);
  assert.equal(grownHeight({ scroll: 80, client: 80, offset: 82 }), null);
  // A line more than the box shows: the border box that shows it all.
  assert.equal(grownHeight({ scroll: 401, client: 375, offset: 375 }), 401);
  assert.equal(grownHeight({ scroll: 100, client: 80, offset: 82 }), 102);
  // Typing key after key at the same height never moves the height.
  let height = 375;
  for (let key = 0; key < 50; key++) height = grownHeight({ scroll: 375, client: height, offset: height }) ?? height;
  assert.equal(height, 375);
});

test("a text is compared with what a text area holds: one line feed per line break", () => {
  assert.equal(asTyped("a\r\nb\rc\nd"), "a\nb\nc\nd");
  const same = "không có gì để đổi\nhai dòng";
  assert.equal(asTyped(same), same);
});

test("a title in a browser tab shows its formulas without the dollar signs", () => {
  assert.equal(withoutMathMarks("Ứng dụng định lý Pythagoras $a^2 + b^2 = c^2$ trong đo đạc xây dựng"), "Ứng dụng định lý Pythagoras a^2 + b^2 = c^2 trong đo đạc xây dựng");
  assert.equal(withoutMathMarks("Tích phân $$\\int_0^1 x\\,dx$$ và $E = mc^2$"), "Tích phân \\int_0^1 x\\,dx và E = mc^2");
  // A dollar sign that opens no formula is money, and stays.
  assert.equal(withoutMathMarks("Giá 5$ và $10"), "Giá 5$ và $10");
  assert.equal(withoutMathMarks("Giá \\$5 cho $x$"), "Giá $5 cho x");
  assert.equal(withoutMathMarks("Không có công thức"), "Không có công thức");
  assert.equal(withoutMathMarks(""), "");
});

const row = (n: number, summary = `v${n}`) => ({ n, name: `workspaces/w/artifacts/a/revisions/${n}`, summary, author: "you" as const, createTime: undefined, words: null });

test("pages of versions read at different moments make one list: none twice, none dropped", () => {
  // The newest page, then two versions are saved, then the older page is read with the first page's token: an
  // offset-based token now repeats the tail of what is known, a cursor-based one does not — either way one list.
  const newest = [row(10), row(9), row(8)];
  const later = [row(12), row(11), row(10)];
  const olderByOffset = [row(9), row(8), row(7)];
  const olderByCursor = [row(7), row(6), row(5)];
  let known = mergeVersions([], newest);
  known = mergeVersions(known, later);
  assert.deepEqual(mergeVersions(known, olderByOffset).map((v) => v.n), [7, 8, 9, 10, 11, 12]);
  assert.deepEqual(mergeVersions(known, olderByCursor).map((v) => v.n), [5, 6, 7, 8, 9, 10, 11, 12]);
  // A revision never changes: the row already listed is kept as it is.
  assert.equal(mergeVersions(known, [row(10, "read again")]).find((v) => v.n === 10), known.find((v) => v.n === 10));
  assert.deepEqual(mergeVersions([], []), []);
});

test("a listed version keeps how long its text was, not the text", () => {
  const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
  const listed = versionRow({ ...row(3), text: "ba từ thôi" }, words);
  assert.deepEqual(listed, { ...row(3), words: 3 });
  assert.equal("text" in listed, false);
  // A version that is not a text (a file) has no word count.
  assert.equal(versionRow({ ...row(4), text: undefined }, words).words, null);
});

import assert from "node:assert/strict";
import { test } from "node:test";

import { monthDays, parseMillions, projected, toMillions, usedPercent } from "../src/modules/ai-usage/model.ts";
import { niceMax } from "../src/components/admin/scale.ts";

const LABEL = { CHAT: "chat", QUIZ: "quiz", REPORT: "report", SEARCH: "search", DOCUMENT_PROCESSING: "docs", OTHER: "other" };
const use = (purpose: string, n: number) => ({ purpose, countsTowardLimit: true, usage: { totalTokenCount: String(n) } }) as never;

test("a month's chart keeps the server's days, then the days to come until the reset", () => {
  const { days, keys } = monthDays(
    [{ date: "2026-12-29", purposeUsages: [use("QUIZ", 5), use("CHAT", 2)] }, { date: "2026-12-30" }] as never,
    "2027-01-01T00:00:00Z",
    LABEL,
  );
  assert.deepEqual(days.map((d) => [d.label, d.parts, Boolean(d.future)]), [["29/12", [2, 5], false], ["30/12", [0, 0], false], ["31/12", [0, 0], true]]);
  assert.deepEqual(keys.map((k) => k.label), ["chat", "quiz"]);
});

test("a limit of 0 is reached at once, and no limit has no percentage", () => {
  assert.equal(usedPercent(0, "0"), 100);
  assert.equal(usedPercent(5, undefined), null);
  assert.equal(usedPercent(50, "200"), 25);
});

test("a typed limit: empty removes it, a comma is a decimal point, anything else is refused", () => {
  assert.equal(parseMillions("  ", "vi"), null);
  assert.equal(parseMillions("1,5", "vi"), 1_500_000);
  assert.equal(parseMillions("1.5", "vi"), 1_500_000);
  assert.equal(parseMillions("1.000", "vi"), 1_000 * 1_000_000);
  assert.equal(parseMillions("1,000", "en"), 1_000 * 1_000_000);
  assert.equal(parseMillions("1.250,5", "vi"), 1_250_500_000);
  for (const lang of ["vi", "en"] as const) assert.equal(parseMillions(toMillions("1234000", lang), lang), 1_234_000);
  assert.equal(parseMillions("0", "vi"), 0);
  assert.equal(parseMillions("-1", "vi"), undefined);
  assert.equal(parseMillions("2x", "vi"), undefined);
  assert.equal(toMillions("1500000", "vi"), "1,5");
  assert.equal(toMillions(undefined, "vi"), "");
});

test("the pace needs a full day behind it and never runs past the month", () => {
  const start = "2026-12-01T00:00:00Z";
  const reset = "2027-01-01T00:00:00Z";
  assert.equal(projected(10, start, reset, Date.parse("2026-12-01T10:00:00Z")), null);
  assert.equal(projected(10, start, reset, Date.parse("2026-12-16T12:00:00Z")), 20);
  assert.equal(projected(10, start, reset, Date.parse("2027-02-01T00:00:00Z")), 10);
});

test("the axis ends on a round number at or above the tallest day", () => {
  assert.deepEqual([0, 3, 7, 21, 2168, 450_000].map(niceMax), [4, 4, 8, 30, 3000, 500_000]);
});

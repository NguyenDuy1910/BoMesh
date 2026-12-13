/**
 * Interface formatters (port of the preview's `scripts/core/util.js`) in the interface language (`vi-VN` or `en-US`,
 * the language being rendered: `activeLang()`), on the server and in the browser alike, so the first paint and
 * hydration agree. Date inputs accept ISO strings, epoch milliseconds or
 * `Date`; missing or invalid values render as "—".
 */

import { EN_PLURALS } from "@/i18n/nouns";
import { LOCALES } from "@/i18n/messages";
import { activeLang, textOf, uiNoun } from "@/lib/i18n";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Accepted date input: ISO-8601 string (API timestamps), epoch ms or Date. */
export type DateInput = string | number | Date | null | undefined;

/** Intl locale of the interface language. */
const locale = () => LOCALES[activeLang()];

function toMs(value: DateInput): number | null {
  if (value === null || value === undefined || value === "") return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Locale-grouped number: `1.234`. */
export function fmtNum(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString(locale());
}

/** Compact count: `999`, `1.2k`, `12k`, `3.4M`, `12M`. */
export function fmtCompact(n: number): string {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e4) return Math.round(n / 1e3) + "k";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return String(n);
}

/**
 * Count with noun: `12 tài liệu` / `12 documents`. The caller names the singular English noun. Vietnamese nouns don't
 * inflect: it is looked up in the counter nouns (`src/i18n/nouns.ts`). English takes its plural (`EN_PLURALS` for the
 * irregular ones, else the regular rules) unless the count is 1.
 */
export function plural(n: number, one: string): string {
  if (activeLang() === "vi") return `${fmtNum(n)} ${uiNoun(one) ?? one}`;
  return `${fmtNum(n)} ${n === 1 ? one : englishPlural(one)}`;
}

/** `document` → `documents`, `query` → `queries`, `match` → `matches`; the last word of a phrase inflects. */
function englishPlural(one: string): string {
  const irregular = EN_PLURALS[one];
  if (irregular) return irregular;
  if (/[^aeiou]y$/.test(one)) return one.slice(0, -1) + "ies";
  if (/(s|x|z|ch|sh)$/.test(one)) return one + "es";
  return one + "s";
}

/** Whole percentage of `a` in `b` (0 when `b` is 0). */
export function pct(a: number, b: number): number {
  return b ? Math.round((a / b) * 100) : 0;
}

/** Byte size: `512 B`, `48 KB`, `2,4 MB`, `1,1 GB`. Accepts the API's int64 strings. */
export function fmtSize(bytes: number | string | null | undefined): string {
  const b = Number(bytes ?? 0);
  if (!Number.isFinite(b)) return "—";
  if (b < 1024) return `${b} B`;
  if (b < 1_048_576) return `${Math.round(b / 1024)} KB`;
  const oneDecimal = (n: number) => n.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (b < 1_073_741_824) return `${oneDecimal(b / 1_048_576)} MB`;
  return `${oneDecimal(b / 1_073_741_824)} GB`;
}

/** Relative past time: `Vừa xong` / `Just now`, `5 phút trước` / `5 min ago`, …, `Hôm qua` / `Yesterday`, then a date. */
export function rel(value: DateInput): string {
  return relative(value, false);
}

/** `rel()` inside a sentence ("Đã gửi hôm qua", "Sent yesterday"): the word-only values lose their capital. */
export function relInline(value: DateInput): string {
  return relative(value, true);
}

function relative(value: DateInput, inline: boolean): string {
  const ts = toMs(value);
  if (ts === null) return "—";
  const t = textOf().time;
  const d = Date.now() - ts;
  if (d < MIN) return inline ? t.justNowInline : t.justNow;
  if (d < HOUR) return t.minutesAgo(fmtNum(Math.floor(d / MIN)));
  if (d < DAY) return t.hoursAgo(fmtNum(Math.floor(d / HOUR)));
  if (d < 2 * DAY) return inline ? t.yesterdayInline : t.yesterday;
  if (d < 7 * DAY) return t.daysAgo(fmtNum(Math.floor(d / DAY)));
  return fmtDate(ts);
}

/** Relative future time: `sau 5 phút` / `in 5 min`, `sau 3 giờ` / `in 3 hours`, `sau 2 ngày` / `in 2 days`. */
export function relFuture(value: DateInput): string {
  const ts = toMs(value);
  if (ts === null) return "—";
  const t = textOf().time;
  const d = ts - Date.now();
  if (d < HOUR) return t.inMinutes(fmtNum(Math.max(1, Math.round(d / MIN))));
  if (d < DAY) return t.inHours(fmtNum(Math.round(d / HOUR)));
  return t.inDays(fmtNum(Math.round(d / DAY)));
}

/** Short date: `4 thg 3` this year, `4 thg 3, 2025` otherwise. */
export function fmtDate(value: DateInput): string {
  const ts = toMs(value);
  if (ts === null) return "—";
  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(locale(), { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" });
}

/** Date and time: `15:20 4 thg 3`. */
export function fmtDateTime(value: DateInput): string {
  const ts = toMs(value);
  if (ts === null) return "—";
  return new Date(ts).toLocaleString(locale(), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Time of day: `15:20`. */
export function fmtTime(value: DateInput): string {
  const ts = toMs(value);
  if (ts === null) return "—";
  return new Date(ts).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
}

/** Duration from milliseconds: `42 giây` / `42 s`, `3 phút 12 giây` / `3 min 12 s`, `2 giờ 5 phút` / `2 h 5 min`. */
export function fmtDuration(ms: number): string {
  const t = textOf().time;
  const s = Math.round(ms / 1000);
  if (s < 60) return t.seconds(String(s));
  const m = Math.floor(s / 60);
  if (m < 60) return t.minutesSeconds(String(m), String(s % 60));
  return t.hoursMinutes(String(Math.floor(m / 60)), String(m % 60));
}

/** Up to two initials, upper-cased: `Linh Tran` → `LT`. */
export function initials(name: string | null | undefined): string {
  return (
    String(name || "?")
      .trim()
      .split(/\s+/)
      .map((w) => w[0] ?? "")
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

/** Stable 32-bit hash of a string (preview `hashOf`), for name-stable tones. */
export function hashOf(value: string): number {
  let h = 7;
  for (const c of String(value)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

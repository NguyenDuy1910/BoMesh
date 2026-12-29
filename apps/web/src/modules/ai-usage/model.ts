import type { ChartDay, ChartKey } from "@/components/admin";
import type { Lang } from "@/i18n/messages";

import type { AiDailyUsage, AiProvider, AiPurposeUsage } from "./api";

export type Purpose = NonNullable<AiPurposeUsage["purpose"]>;

/** Every purpose has its colour, wherever it appears; the ones not counted against a limit share the quiet one. */
export const PURPOSE_COLOR: Record<Purpose, string> = { CHAT: "adm-c1", QUIZ: "adm-c2", REPORT: "adm-c3", SEARCH: "adm-c4", DOCUMENT_PROCESSING: "adm-c5", OTHER: "adm-c6" };
const ORDER: readonly Purpose[] = ["CHAT", "QUIZ", "REPORT", "SEARCH", "DOCUMENT_PROCESSING", "OTHER"];

export const tokensOf = (u: { usage?: { totalTokenCount?: string } } | undefined) => Number(u?.usage?.totalTokenCount ?? 0);
export const MILLION = 1_000_000;

/** Percent of a limit used; null without one. A limit of 0 is reached at once. */
export function usedPercent(used: number, limit: string | undefined): number | null {
  if (limit === undefined) return null;
  const n = Number(limit);
  return n > 0 ? (used / n) * 100 : 100;
}

/**
 * The month as chart days, split by the purposes that occur: the days so far from the server, the rest as days to come. Days
 * are the server's (UTC), so the columns and the limit count the same calls.
 */
export function monthDays(daily: readonly AiDailyUsage[], resetTime: string | undefined, label: Record<Purpose, string>): { days: ChartDay[]; keys: ChartKey[] } {
  const seen = new Set(daily.flatMap((d) => (d.purposeUsages ?? []).filter((p) => tokensOf(p) > 0).map((p) => p.purpose)));
  const shown = ORDER.filter((p) => seen.has(p));
  const purposes = shown.length ? shown : (["CHAT"] as const);
  const day = (date: string) => {
    const [, m, d] = date.split("-");
    return `${Number(d)}/${Number(m)}`;
  };
  const days: ChartDay[] = daily.map((d) => {
    const by = new Map((d.purposeUsages ?? []).map((p) => [p.purpose, tokensOf(p)]));
    return { label: day(d.date ?? ""), parts: purposes.map((p) => by.get(p) ?? 0) };
  });
  const last = daily[daily.length - 1]?.date;
  const end = Date.parse(resetTime ?? "");
  if (last && Number.isFinite(end)) {
    for (let at = Date.parse(`${last}T00:00:00Z`) + 86_400_000; at < end; at += 86_400_000) {
      days.push({ label: day(new Date(at).toISOString().slice(0, 10)), parts: purposes.map(() => 0), future: true });
    }
  }
  return { days, keys: purposes.map((p) => ({ label: label[p], className: PURPOSE_COLOR[p] })) };
}

/** Where the month is heading at the current pace; null in its first day, when there is no pace yet. */
export function projected(used: number, startTime: string | undefined, resetTime: string | undefined, now = Date.now()): number | null {
  const start = Date.parse(startTime ?? "");
  const end = Date.parse(resetTime ?? "");
  const passed = now - start;
  if (!Number.isFinite(passed) || !Number.isFinite(end) || passed < 86_400_000) return null;
  return Math.round(used * ((end - start) / Math.min(passed, end - start)));
}

/** A typed amount in millions of tokens: tokens, null for an empty field (no limit), undefined when it is no number. Read as
 *  the language writes numbers: "1.000" is a thousand in Vietnamese and one in English. */
export function parseMillions(text: string, lang: Lang): number | null | undefined {
  const value = text.trim();
  if (!value) return null;
  const [group, point] = lang === "vi" ? [".", ","] : [",", "."];
  const grouped = new RegExp(`^\\d{1,3}(\\${group}\\d{3})+(\\${point}\\d+)?$`);
  // Without groups either sign is the decimal one: "1.5" is what a Vietnamese keyboard's number pad types.
  const plain = grouped.test(value) ? value.split(group).join("").replace(point, ".") : value.replace(",", ".");
  return /^\d+(\.\d+)?$/.test(plain) ? Math.round(Number(plain) * MILLION) : undefined;
}

/** The amount as `parseMillions` reads it back. */
export const toMillions = (limit: string | undefined, lang: Lang): string =>
  limit === undefined ? "" : String(Number(limit) / MILLION).replace(".", lang === "vi" ? "," : ".");

const URGENCY: Record<NonNullable<AiProvider["state"]>, number> = { KEY_REJECTED: 0, LIMIT_REACHED: 0, UNREACHABLE: 1, NEAR_LIMIT: 2, ACTIVE: 3 };

/** Providers that need someone first. */
export const byUrgency = (list: readonly AiProvider[]): AiProvider[] => [...list].sort((a, b) => URGENCY[a.state ?? "ACTIVE"] - URGENCY[b.state ?? "ACTIVE"]);

"use client";

import { ChartKeys, DayChart, Lines, Panel } from "@/components/admin";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { fmtCompact, pct } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { AiDailyUsage, AiPurposeUsage } from "../api";
import { monthDays, PURPOSE_COLOR, tokensOf } from "../model";

/** This month's tokens by day, split by purpose. */
export function TokensByDay({ daily, resetTime }: { daily: readonly AiDailyUsage[]; resetTime?: string }) {
  const t = useMessages(aiUsageText);
  const { days, keys } = monthDays(daily, resetTime, t.purpose);
  return (
    <Panel title={t.byDay} actions={keys.length > 1 ? <ChartKeys keys={keys} /> : undefined}>
      <DayChart days={days} keys={keys} label={t.byDay} format={fmtCompact} empty={t.noneYet} />
    </Panel>
  );
}

/** How the month splits: shares are of what counts toward the limit; the rest is named as not counted. */
export function PurposeSplit({ purposes }: { purposes: readonly AiPurposeUsage[] }) {
  const t = useMessages(aiUsageText);
  const used = purposes.filter((p) => tokensOf(p) > 0);
  const counted = used.reduce((a, p) => a + (p.countsTowardLimit ? tokensOf(p) : 0), 0);
  return (
    <Panel title={t.purposes} flush>
      {used.length ? (
        <Lines
          split
          items={[...used]
            .sort((a, b) => Number(b.countsTowardLimit ?? false) - Number(a.countsTowardLimit ?? false) || tokensOf(b) - tokensOf(a))
            .map((p) => ({
              id: p.purpose ?? "OTHER",
              dot: PURPOSE_COLOR[p.purpose ?? "OTHER"],
              title: t.purpose[p.purpose ?? "OTHER"],
              note: p.countsTowardLimit ? undefined : t.notCounted,
              end: (
                <>
                  <span>{fmtCompact(tokensOf(p))}</span>
                  {p.countsTowardLimit ? <span className="muted t-sm adm-share">{pct(tokensOf(p), counted)}%</span> : null}
                </>
              ),
            }))}
        />
      ) : (
        <p className="muted t-sm adm-panel__none">{t.noneYet}</p>
      )}
    </Panel>
  );
}

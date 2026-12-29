"use client";

import { uiText } from "@/i18n/messages/ui";
import { fmtNum } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import { niceMax } from "./scale";

export interface ChartKey {
  label: string;
  /** Colour class: `adm-c1` … `adm-c4`. */
  className: string;
}

export interface ChartDay {
  /** "4/12". */
  label: string;
  /** One value per key. */
  parts: readonly number[];
  /** A day that has not come: a mark on the axis. */
  future?: boolean;
}

const AXIS = [0, 0.5, 1];

/** First, middle and last day, for the axis. */
export const dayTicks = (days: readonly ChartDay[]): string[] =>
  days.length < 3 ? days.map((d) => d.label) : [days[0]!.label, days[Math.floor(days.length / 2)]!.label, days[days.length - 1]!.label];

const sum = (d: ChartDay) => d.parts.reduce((a, b) => a + b, 0);

/** Columns by day with an axis; the exact day on hover or focus (preview `X.adm.chart`). `empty` stands in when every day is 0. */
export function DayChart({ days, keys, label, format = fmtNum, empty }: { days: readonly ChartDay[]; keys: readonly ChartKey[]; label: string; format?: (n: number) => string; empty: string }) {
  const t = useMessages(uiText);
  const max = niceMax(Math.max(0, ...days.map(sum)));
  const several = keys.length > 1;
  return (
    <div className="adm-chart" role="group" aria-label={label}>
      <div className="adm-chart__y" aria-hidden>
        {/* The labels are placed, so this one, in the flow, gives the column its width. */}
        <i>{format(max / 2).length > format(max).length ? format(max / 2) : format(max)}</i>
        {AXIS.map((a) => (
          <span key={a} style={{ bottom: `${a * 100}%` }}>
            {format(max * a)}
          </span>
        ))}
      </div>
      <div className="adm-chart__plot">
        {AXIS.map((a) => (
          <div key={a} className="adm-chart__line" style={{ bottom: `${a * 100}%` }} />
        ))}
        {days.map((d) => {
          if (d.future) return <div key={d.label} className="adm-chart__day adm-chart__day--future" aria-hidden />;
          const total = sum(d);
          return (
            <div key={d.label} className="adm-chart__day" tabIndex={0} role="img" aria-label={`${d.label}: ${format(total)}`}>
              <div className="adm-chart__tip" aria-hidden>
                <b>{d.label}</b>
                {several
                  ? keys.map((k, i) =>
                      d.parts[i] ? (
                        <span key={k.label}>
                          <span className="row gap-6">
                            <i className={`adm-dot ${k.className}`} />
                            {k.label}
                          </span>
                          {format(d.parts[i])}
                        </span>
                      ) : null,
                    )
                  : null}
                <span>
                  {several ? t.total : keys[0]?.label} <span className="medium">{format(total)}</span>
                </span>
              </div>
              <div className="adm-chart__bar" style={{ height: `${total ? Math.max(1, (total / max) * 100) : 0}%` }}>
                {keys.map((k, i) => (d.parts[i] ? <div key={k.label} className={`adm-chart__seg ${k.className}`} style={{ flex: `${d.parts[i]} 0 0` }} /> : null)).reverse()}
              </div>
            </div>
          );
        })}
        {days.some((d) => sum(d) > 0) ? null : <div className="adm-chart__empty">{empty}</div>}
      </div>
      <div className="adm-chart__x" aria-hidden>
        {dayTicks(days).map((x) => (
          <span key={x}>{x}</span>
        ))}
      </div>
    </div>
  );
}

/** The chart's colours by name, in its panel's corner. */
export function ChartKeys({ keys }: { keys: readonly ChartKey[] }) {
  return (
    <div className="adm-key">
      {keys.map((k) => (
        <span key={k.label}>
          <i className={`adm-dot ${k.className}`} />
          {k.label}
        </span>
      ))}
    </div>
  );
}

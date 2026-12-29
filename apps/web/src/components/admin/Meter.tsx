import clsx from "clsx";
import type { ReactNode } from "react";

/** From 80 % a limit is near, at 100 % it is reached (the server's NEAR_LIMIT and LIMIT_REACHED). */
export const levelOf = (percent: number): "" | "near" | "full" => (percent >= 100 ? "full" : percent >= 80 ? "near" : "");

/** How much of a limit is used (preview `X.adm.meter`): neutral, amber from 80 %, red when reached. The number stands beside it. */
export function Meter({ value, label }: { value: number; label: string }) {
  const level = levelOf(value);
  const shown = Math.max(0, Math.min(100, value));
  return (
    <div className={clsx("adm-meter", level && `adm-meter--${level}`)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(shown)}>
      <span className="adm-meter__fill" style={{ width: `${shown}%` }} />
    </div>
  );
}

/** A table cell: the meter with its figure; the figure alone where there is no limit to measure against. */
export function MeterCell({ value, label, children }: { value: number | null; label: string; children: ReactNode }) {
  return (
    <div className={clsx("adm-meter-cell", value === null && "adm-meter-cell--bare")}>
      {value === null ? null : <Meter value={value} label={label} />}
      <span className="adm-meter-cell__text">{children}</span>
    </div>
  );
}

import clsx from "clsx";
import NextLink from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { Meter } from "./Meter";

export interface Stat {
  label: string;
  value: ReactNode;
  unit?: string;
  /** What to compare the number with, or what it means. */
  note?: ReactNode;
  tone?: "good" | "warn" | "bad";
  /** Percent of a limit: a meter under the number. */
  meter?: number;
  /** Where the number comes from. */
  href?: string;
}

/** A page's figures in one panel, at most four (preview `X.adm.stats`). */
export function Stats({ items }: { items: readonly Stat[] }) {
  return (
    <div className="adm-stats" style={{ "--n": items.length } as CSSProperties}>
      {items.map((s) => {
        const body = (
          <>
            <span className="adm-stat__label">{s.label}</span>
            <span className="adm-stat__value">
              {s.value}
              {s.unit ? <span className="adm-stat__unit"> {s.unit}</span> : null}
            </span>
            {s.meter === undefined ? null : <Meter value={s.meter} label={s.label} />}
            {s.note ? <span className={clsx("adm-stat__note", s.tone && `adm-stat__note--${s.tone}`)}>{s.note}</span> : null}
          </>
        );
        return s.href ? (
          <NextLink key={s.label} className="adm-stat" href={s.href}>
            {body}
          </NextLink>
        ) : (
          <div key={s.label} className="adm-stat">
            {body}
          </div>
        );
      })}
    </div>
  );
}

import clsx from "clsx";
import NextLink from "next/link";
import type { ReactNode } from "react";

import { ChevronRightIcon } from "@/components/ui/icons";

export interface Line {
  id: string;
  /** How urgent (a dot), or `dot`: the colour of a chart key. */
  mark?: "bad" | "warn" | "good";
  dot?: string;
  title: ReactNode;
  note?: ReactNode;
  end?: ReactNode;
  /** The whole line opens it. */
  href?: string;
}

/** What needs doing, or how a total splits: one line each (preview `X.adm.lines`). */
export function Lines({ items, split }: { items: readonly Line[]; split?: boolean }) {
  return (
    <div className="adm-lines">
      {items.map((l) => {
        const body = (
          <>
            {l.mark ? <span className={`adm-line__mark adm-line__mark--${l.mark}`} aria-hidden /> : l.dot ? <span className={`adm-dot ${l.dot}`} aria-hidden /> : null}
            <span className="adm-line__text">
              <span className="adm-line__title">{l.title}</span>
              {l.note ? (
                <>
                  <br />
                  <span className="adm-line__note">{l.note}</span>
                </>
              ) : null}
            </span>
            <span className="adm-line__end">
              {l.end}
              {l.href ? <ChevronRightIcon className="i i-sm" aria-hidden /> : null}
            </span>
          </>
        );
        const cls = clsx("adm-line", split && "adm-line--split");
        return l.href ? (
          <NextLink key={l.id} className={cls} href={l.href}>
            {body}
          </NextLink>
        ) : (
          <div key={l.id} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

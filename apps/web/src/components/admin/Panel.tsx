import clsx from "clsx";
import type { ReactNode } from "react";

/** One surface for a chart or a list (preview `X.adm.panel`); panels in an `.adm-row` share their height. */
export function Panel({ title, note, actions, flush, className, children }: { title: string; note?: ReactNode; actions?: ReactNode; flush?: boolean; className?: string; children: ReactNode }) {
  return (
    <section className={clsx("adm-panel", className)}>
      <div className="adm-panel__head">
        <div className="grow">
          <h2 className="adm-panel__title">{title}</h2>
          {note ? <p className="adm-panel__note">{note}</p> : null}
        </div>
        {actions}
      </div>
      <div className={clsx("adm-panel__body", flush && "adm-panel__body--flush")}>{children}</div>
    </section>
  );
}

/** A titled part of an admin page whose content brings its own surface (a table, a list). */
export function Block({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="adm-block">
      <div className="adm-block__head">
        <h2 className="adm-block__title">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

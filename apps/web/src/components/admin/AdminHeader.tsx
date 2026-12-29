"use client";

import type { ReactNode } from "react";

import { ContextBar } from "@/components/ui/ContextBar";
import { PageChrome } from "@/components/shell/page-chrome";

export interface AdminHeaderProps {
  title: string;
  chips?: ReactNode;
  /** One line on where things stand ("4 things need you"). A fact, never a description of the page. */
  meta?: ReactNode;
  /** At most one primary action, quiet ones beside it. */
  actions?: ReactNode;
  /** Views of one thing, sticking under the header. */
  children?: ReactNode;
}

/** An admin page's own header (preview `X.adm.header`); the top row shows the title once it has scrolled away. */
export function AdminHeader({ title, chips, meta, actions, children }: AdminHeaderProps) {
  return (
    <>
      <PageChrome title={title} hero />
      <header className="adm-head" id="page-hero">
        <div className="adm-head__text">
          <div className="row gap-8">
            <h1 className="adm-head__title">{title}</h1>
            {chips}
          </div>
          {meta ? <p className="adm-head__meta">{meta}</p> : null}
        </div>
        {actions ? <div className="adm-head__actions">{actions}</div> : null}
      </header>
      {children ? <ContextBar>{children}</ContextBar> : null}
    </>
  );
}

"use client";

import { Skeleton } from "@heroui/react";
import type { UseQueryResult } from "@tanstack/react-query";
import clsx from "clsx";
import { useId } from "react";

import { workText } from "@/i18n/messages/work";
import { useAppear } from "@/lib/appear";
import { useLang, useMessages } from "@/lib/i18n";
import type { ArtifactTemplate } from "@/modules/artifacts";
import { templateText } from "@/modules/chat/newChat";
import { TemplateTile, templateLook } from "@/modules/templates";

import { kindMeta, templateHref } from "../kinds";

/** Placeholder tiles while the list loads: enough to run past the page's width, as the real row usually does. */
const PLACEHOLDERS = 6;

/**
 * "Make something new" above the Work sections (contract §G): every template the server offers as a compact tile
 * (tone, sketch, icon, label) in one row that scrolls sideways, each a link to New chat with that template chosen.
 * `templates` is read by the page from its first render, beside the list. While it loads the row keeps its place —
 * its title and placeholder tiles of the same size — and the tiles fade in; nothing once there is none (or the server
 * could not be asked): the page's New menu still makes work.
 */
export function MakeNewRow({ templates }: { templates: UseQueryResult<ArtifactTemplate[]> }) {
  const t = useMessages(workText).list;
  const lang = useLang();
  const headingId = useId();
  const arrived = useAppear(templates.isPending);
  if (!templates.isPending && !templates.data?.length) return null;
  return (
    <section className="work-new" aria-labelledby={headingId} aria-busy={templates.isPending || undefined}>
      <h2 className="work-new__title" id={headingId}>
        {t.makeNew}
      </h2>
      <div className={clsx("work-new__row", arrived)}>
        {templates.isPending
          ? Array.from({ length: PLACEHOLDERS }, (_, i) => (
              <div key={i} className="tpl tpl--sm tpl--skeleton" aria-hidden>
                <Skeleton className="work-new__skel-tile" />
                <Skeleton className="work-new__skel-label" />
              </div>
            ))
          : templates.data?.map((x, i) => (
              <TemplateTile key={x.name ?? i} compact {...templateLook(x, i, kindMeta(x.kind).icon)} title={templateText(x.title, lang) || x.key || ""} href={templateHref(x)} />
            ))}
      </div>
    </section>
  );
}

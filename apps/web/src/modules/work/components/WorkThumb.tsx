"use client";

import clsx from "clsx";
import { useEffect, useState } from "react";

import { fmtDate } from "@/lib/format";
import { kindTone, toneClass } from "@/modules/templates";

import { kindMeta } from "../kinds";
import type { Artifact } from "../model";
import { useArtifactPreview } from "../queries";

/** The text is read this far before the card scrolls into view, so it is there when the card is. */
const AHEAD = "200px";

/**
 * A work card's thumbnail (contract §G; the Claude Artifacts concept): a white sheet in serif with the work's title
 * and date, then — once the card has come into view and its text is read — the document's first heading and two lines
 * (a quiz's first question), on the backdrop of the kind's tone with the kind's icon bottom-left. Cropped by the card
 * with a soft fade. Decorative: the card's body says the title and date as text.
 */
export function WorkThumb({ artifact }: { artifact: Artifact }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!el || seen) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: AHEAD });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen]);
  const thumb = useArtifactPreview(artifact, seen);
  const Icon = kindMeta(artifact.kind).icon;
  return (
    <div ref={setEl} className={clsx("work-thumb", toneClass(kindTone(artifact.kind)))} aria-hidden>
      <div className="work-thumb__sheet" translate="no">
        <div className="work-thumb__title">{artifact.displayName}</div>
        <div className="work-thumb__date">{fmtDate(artifact.updateTime)}</div>
        {thumb?.heading ? <div className="work-thumb__heading">{thumb.heading}</div> : null}
        {thumb?.lines.map((line, i) => (
          <p key={i} className="work-thumb__line">
            {line}
          </p>
        ))}
      </div>
      <Icon className="work-thumb__icon" />
    </div>
  );
}

"use client";

import clsx from "clsx";
import NextLink from "next/link";

import { overviewText } from "@/i18n/messages/overview";
import { fmtNum, pct } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { docsHref, firstQualityPart, qualityCount, taxonomyHref, useDocCounts, useSuggestionCount } from "@/modules/curation";

export interface HealthMetric {
  label: string;
  value: string;
  /** The Studio view (and filter) it opens. */
  href: string;
  /** Tone while it needs someone ('' = calm). */
  tone: "" | "accent" | "danger" | "warning" | "share";
  tip: string;
}

/**
 * Knowledge health (preview `healthMetrics()`): what keeps documents from people first, in the order work flows
 * (Processing, then Review), then Classification's suggestions, then what keeps published knowledge right (All filtered
 * by quality). Undefined when the caller can't review or the counts are loading. The suggestions metric is left out for
 * whoever can't open Classification.
 */
export function useHealthMetrics(): HealthMetric[] | undefined {
  const { can } = useWorkspace();
  const m = useMessages();
  const t = useMessages(overviewText).health;
  const counts = useDocCounts();
  const suggestions = useSuggestionCount();
  const c = counts.data;
  const classifies = can("conceptSchemes.update") || can("conceptProposals.decide");
  if (!can("contributions.review") || !c || (classifies && suggestions.isPending)) return undefined;
  // Sync batches have no API (curation `useDocCounts` leaves them out), so they aren't shown.
  const quality = qualityCount(c);
  const sug = suggestions.data;
  const classification: HealthMetric[] = classifies
    ? [
        {
          label: t.suggestions,
          value: sug === undefined ? "—" : fmtNum(sug),
          href: taxonomyHref("suggestions"),
          tone: sug ? "warning" : "",
          tip: t.suggestionsTip,
        },
      ]
    : [];
  return [
    {
      label: m.studio.documentViews.processing,
      value: fmtNum(c.processing),
      href: docsHref("processing"),
      tone: c.waiting ? "warning" : "",
      tip: t.processingTip,
    },
    { label: m.studio.documentViews.review, value: fmtNum(c.review), href: docsHref("review"), tone: c.review ? "accent" : "", tip: t.reviewTip },
    ...classification,
    { label: m.studio.quality.label, value: fmtNum(quality), href: docsHref("all", { quality: firstQualityPart(c) }), tone: quality ? "warning" : "", tip: t.qualityTip },
    {
      label: m.state.verification.verified.label,
      value: c.published ? `${pct(c.verified, c.published)}%` : "—",
      href: docsHref("all", { quality: "reverify" }),
      tone: c.published ? "share" : "",
      tip: t.verifiedTip({ verified: c.verified, published: c.published }),
    },
  ];
}

/** Decisions waiting before documents reach people: counted in the page's "need you" line. */
export const healthDue = (metrics: readonly HealthMetric[] | undefined) => (metrics ?? []).slice(0, 2).filter((m) => m.tone).length;

/** One row of metrics, each opening its Studio view (preview `healthHtml`). */
export function Health({ metrics }: { metrics: readonly HealthMetric[] }) {
  const t = useMessages(overviewText);
  return (
    <nav className="health" aria-label={t.sections.health}>
      {metrics.map((m) => (
        <NextLink key={m.label} className={clsx("health__item", m.tone && "is-due", m.tone && `health__item--${m.tone}`)} href={m.href} title={m.tip}>
          <span className="health__value num">{m.value}</span>
          <span className="health__label">{m.label}</span>
        </NextLink>
      ))}
    </nav>
  );
}

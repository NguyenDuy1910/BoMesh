"use client";

import { buttonVariants } from "@heroui/react";

import { Meter } from "@/components/admin";
import { StatusChip, type Tone } from "@/components/ui";
import { ExternalIcon } from "@/components/ui/icons";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { fmtDate, fmtUsd, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { AiProvider } from "../api";

const TONE: Record<NonNullable<AiProvider["state"]>, Tone> = { ACTIVE: "success", NEAR_LIMIT: "warning", LIMIT_REACHED: "danger", KEY_REJECTED: "danger", UNREACHABLE: "warning" };

/**
 * One AI provider as its own API reports it (preview `provider()`): what is left first — of the limit that blocks first, else of the
 * prepaid credit, else what was spent —, the facts beside it, and what stops when it runs out. A provider that shares no
 * figures says so, and which setting would change that, instead of showing zeros.
 */
export function ProviderCard({ provider: p }: { provider: AiProvider }) {
  const t = useMessages(aiUsageText).provider;
  const state = p.state ?? "ACTIVE";
  const uses = [...new Set((p.models ?? []).map((m) => m.purpose))].flatMap((u) => (u ? [t.use[u]] : [])).join(" · ");
  const { limit, credit, spend } = p;
  const stopped = state === "LIMIT_REACHED";
  // Whichever runs out first decides: the limit's rest, or the account's credit under it.
  const left = limit?.remainingUsd;
  const figure =
    limit?.amountUsd !== undefined && left !== undefined
      ? { value: fmtUsd(left), of: t.leftOf(fmtUsd(limit.amountUsd)), used: limit.amountUsd > 0 ? ((limit.amountUsd - left) / limit.amountUsd) * 100 : 100 }
      : credit?.remainingUsd !== undefined
        ? { value: fmtUsd(credit.remainingUsd), of: t.creditLeft, used: null }
        : spend?.monthUsd !== undefined
          ? { value: fmtUsd(spend.monthUsd), of: t.spentMonth, used: null }
          : null;
  const facts: [string, string][] = [];
  if (spend?.dayUsd !== undefined) facts.push([t.today, fmtUsd(spend.dayUsd)]);
  if (spend?.monthUsd !== undefined && figure?.of !== t.spentMonth) facts.push([t.month, fmtUsd(spend.monthUsd)]);
  if (credit?.remainingUsd !== undefined && figure?.of !== t.creditLeft) facts.push([t.credit, fmtUsd(credit.remainingUsd)]);
  if (limit) facts.push([t.renews, limit.period === "TOTAL" || !limit.resetTime ? t.never : fmtDate(limit.resetTime)]);
  const missing = p.reportingState === "ACCESS_MISSING" ? t.accessMissing(p.accessSetting ?? "") : p.reportingState === "UNSUPPORTED" ? t.unsupported : null;

  return (
    <section className="adm-panel" aria-label={p.displayName}>
      <div className="adm-panel__body adm-prov">
        <div className="adm-prov__top">
          <h3 className="adm-prov__name" translate="no">
            {p.displayName}
          </h3>
          <StatusChip label={t.state[state]} tone={TONE[state]} />
        </div>
        {figure ? (
          <>
            <p className="adm-prov__figure">
              {figure.value} <span className="adm-prov__of">{figure.of}</span>
            </p>
            {figure.used === null ? null : <Meter value={figure.used} label={p.displayName ?? ""} />}
          </>
        ) : (
          <p className="adm-prov__figure adm-prov__figure--none">{t.unknownSpend}</p>
        )}
        {facts.length ? (
          <dl className="adm-prov__facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {stopped ? <p className="adm-prov__msg adm-prov__msg--bad">{t.stopped(uses)}</p> : state === "KEY_REJECTED" ? <p className="adm-prov__msg adm-prov__msg--bad">{t.rejected}</p> : uses ? <p className="adm-prov__msg">{t.uses(uses)}</p> : null}
        {missing ? <p className="adm-prov__msg">{missing}</p> : null}
        <div className="adm-prov__foot">
          <span>{p.checkTime ? t.checked(relInline(p.checkTime)) : null}</span>
          {p.consoleUri ? (
            <a className={buttonVariants({ size: "sm", variant: "secondary" })} href={p.consoleUri} target="_blank" rel="noreferrer">
              <ExternalIcon className="i" aria-hidden />
              {t.billing}
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}

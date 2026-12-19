"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, Info, XCircle, type LucideIcon } from "lucide-react";

import { requestsText } from "@/i18n/messages/requests";
import { useMessages } from "@/lib/i18n";
import { openDocumentPreview } from "@/modules/knowledge/preview/store";

import type { CheckLine, CheckState } from "../model";

const CHECK_ICON: Record<CheckState, LucideIcon> = {
  pass: CheckCircle2,
  warn: AlertTriangle,
  fail: XCircle,
  info: Info,
  wait: CircleDashed,
};

/** Eligibility lines with numbered policy citations (preview `checkLines`); a number opens the source in the document preview. */
export function RuleChecks({ lines, notes = true }: { lines: readonly CheckLine[]; notes?: boolean }) {
  const t = useMessages(requestsText);
  let n = 0;
  return (
    <ul className="rq-checks">
      {lines.map((c) => {
        const Icon = CHECK_ICON[c.state];
        const label = t.check[c.state];
        const num = c.cite ? ++n : 0;
        return (
          <li key={c.key} className={`rq-check rq-check--${c.state}`}>
            <span className="rq-check__icon">
              <Icon className="i" aria-hidden />
              <span className="sr-only">{label}:</span>
            </span>
            <div className="rq-check__body">
              <div className="rq-check__label">
                <span translate="no">{c.label}</span>
                {c.cite ? (
                  <button type="button" className="cite" aria-label={t.check.source(num)} onClick={() => c.cite && openDocumentPreview({ item: c.cite })}>
                    {num}
                  </button>
                ) : null}
              </div>
              {c.detail ? <div className="rq-check__detail">{c.detail}</div> : null}
              {notes && c.consequence ? <div className="rq-check__note">{c.consequence}</div> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

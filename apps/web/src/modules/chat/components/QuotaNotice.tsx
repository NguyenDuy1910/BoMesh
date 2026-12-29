"use client";

import { ClockIcon } from "@/components/ui/icons";
import { chatText } from "@/i18n/messages/chat";
import { fmtDayMonth } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { AiQuota } from "../quota";

/** The month's AI allowance at the composer (preview `quotaNote`): a quiet line from 80 percent; used up, what happened,
 *  whose allowance it is and the day it starts again in local time. */
export function QuotaNotice({ quota: q }: { quota: AiQuota }) {
  const t = useMessages(chatText).quota;
  if (!q.out) return <p className="quota">{q.shared ? t.nearShared(q.percent) : t.near(q.percent)}</p>;
  const date = q.resetTime ? fmtDayMonth(q.resetTime) : "";
  return (
    <p className="quota quota--stop" role="status">
      <ClockIcon className="i i-sm" aria-hidden />
      <span>{[q.shared ? t.outShared : t.out, date && t.resets(date), q.shared && t.askAdmin, t.stays].filter(Boolean).join(" ")}</span>
    </p>
  );
}

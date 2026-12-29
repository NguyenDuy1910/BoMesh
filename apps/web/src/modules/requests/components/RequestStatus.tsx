"use client";

import clsx from "clsx";

import { StatusChip, Tip } from "@/components/ui";
import { ClockIcon } from "@/components/ui/icons";
import { requestsText } from "@/i18n/messages/requests";
import { useMessages } from "@/lib/i18n";

import { isQuestion, REQUEST_STATUS, requestStatus, slaOf, type Request, type RequestStatus, type Space } from "../model";

/**
 * Status chip as the viewer should read it (preview `requestStatus`): staff see
 * "Waiting for reply" where the requester sees "Needs your reply"; answered questions read "Answered".
 */
export function RequestStatusChip({ request, mine, space, size }: { request: Request; mine: boolean; space?: Space | null; size?: "sm" | "md" }) {
  const t = useMessages(requestsText);
  const st = requestStatus(request);
  if (st === "needs_info" && !mine) return <StatusChip label={space?.spaceType === "course" ? t.chip.waitingStudent : t.chip.waitingReply} tone="warning" dot size={size} />;
  if (st === "completed" && isQuestion(request)) return <StatusChip label={t.chip.answered} tone="success" variant="tertiary" dot size={size} />;
  const [tone, variant] = REQUEST_STATUS[st];
  return <StatusChip label={t.status[st]} tone={tone} variant={variant} dot size={size} />;
}

/** A status change inside the thread, in past tense (preview `stepChip`). */
export function StepChip({ request, status }: { request: Request; status: RequestStatus }) {
  const t = useMessages(requestsText);
  const label = status === "completed" && isQuestion(request) ? t.chip.answered : t.step[status];
  return <StatusChip label={label} tone={REQUEST_STATUS[status][0]} size="sm" dot={false} />;
}

/** SLA for staff: due in / overdue / paused (preview `slaHtml`). */
export function SlaText({ request }: { request: Request }) {
  useMessages(requestsText);
  const s = slaOf(request);
  const el = (
    <span className={clsx("rq-sla", s.tone && `rq-sla--${s.tone}`)}>
      {s.tone === "danger" ? <ClockIcon className="i i-sm" aria-hidden /> : null}
      {s.text}
    </span>
  );
  return s.tip ? <Tip content={s.tip}>{el}</Tip> : el;
}

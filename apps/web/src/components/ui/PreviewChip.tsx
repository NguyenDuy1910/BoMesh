"use client";

import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

import { StatusChip } from "./StatusChip";

export interface PreviewChipProps {
  /** Tooltip explaining what is not final (default: the contract is a proposal). */
  tooltip?: string;
  /** Label (default "Preview"). */
  label?: string;
}

/** Outline "Preview" chip for headers of pages whose backend contract is still a proposal (design rule 6). */
export function PreviewChip({ tooltip, label }: PreviewChipProps) {
  const t = useMessages(uiText);
  return <StatusChip label={label ?? t.preview.label} variant="outline" dot={false} tooltip={tooltip ?? t.preview.tooltip} />;
}

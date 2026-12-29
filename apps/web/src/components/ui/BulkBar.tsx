"use client";

import type { ReactNode } from "react";

import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

import { IconButton } from "./IconButton";
import { XIcon } from "./icons";

export interface BulkBarProps {
  /** Selected rows; nothing renders at 0. */
  count: number;
  onClear: () => void;
  /** Replaces "N selected" (preview `bulkBar(…, label)`, e.g. "All matching selected"). */
  label?: string;
  /** The batch actions (buttons). */
  children: ReactNode;
}

/** Floating bulk-action bar (preview `bulkBar()`): "N selected", the actions, and Clear selection. */
export function BulkBar({ count, onClear, label, children }: BulkBarProps) {
  const t = useMessages(uiText);
  if (!count) return null;
  return (
    <div className="bulk-bar" role="toolbar" aria-label={t.bulk.label}>
      <span className="bulk-bar__count">{label || t.bulk.selected(count)}</span>
      {children}
      <IconButton icon={XIcon} tip={t.bulk.clearSelection} size="sm" onPress={onClear} />
    </div>
  );
}

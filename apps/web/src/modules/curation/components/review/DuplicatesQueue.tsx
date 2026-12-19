"use client";

import { Copy } from "lucide-react";

import { EmptyState } from "@/components/ui";
import { reviewText } from "@/i18n/messages/review";
import { useMessages } from "@/lib/i18n";

/**
 * Review → Possible duplicates (preview `tabDups`). Processing doesn't flag duplicates yet (the server computes no
 * quality issues), so there is nothing to read: the list is empty and its count 0.
 */
export function DuplicatesQueue() {
  const t = useMessages(reviewText);
  return (
    <div className="kh gov">
      <p className="gov-summary">{t.queueHint.duplicates}</p>
      <EmptyState icon={Copy} tone="success" title={t.duplicates.emptyTitle} description={t.duplicates.emptyDesc} boxed />
    </div>
  );
}

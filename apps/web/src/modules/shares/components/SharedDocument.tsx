"use client";

import { useQuery } from "@tanstack/react-query";

import { EmptyState, ErrorState } from "@/components/ui";
import { LockIcon } from "@/components/ui/icons";
import { sharesText } from "@/i18n/messages/shares";
import { useMessages } from "@/lib/i18n";
import { PdfPages, PdfWait } from "@/modules/work/components/PdfPages";

import { readSharedFile, shareKeys, type SharedContent } from "../api";

/**
 * A report, a draft or a study guide behind a public or invited link (preview `documentHtml`): the pages of its PDF, with
 * the file to download. Withheld whole when one of its sources may no longer leave the workspace.
 */
export function SharedDocument({ token, viewer, content }: { token: string; viewer: string; content: SharedContent }) {
  const t = useMessages(sharesText).page;
  const available = content.document?.available !== false;
  const file = useQuery({
    queryKey: shareKeys.file(token, viewer, content.contentTime ?? ""),
    queryFn: () => readSharedFile(token),
    enabled: available,
    staleTime: Infinity,
    retry: false,
  });
  if (!available) return <EmptyState icon={LockIcon} title={t.documentTitle} description={t.documentText} />;
  if (file.isError) return <ErrorState error={file.error} onRetry={() => void file.refetch()} />;
  if (!file.data) return <PdfWait text={t.openingDocument} />;
  return <PdfPages blob={file.data} fileKey={`${token}:${content.contentTime ?? ""}`} name={content.displayName || t.document} label={t.document} preparing={t.openingDocument} />;
}

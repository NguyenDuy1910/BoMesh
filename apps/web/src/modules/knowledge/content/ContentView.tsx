"use client";

import { Button } from "@heroui/react";
import { useMemo, useState, type ReactNode } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { ChevronDownIcon, ClockIcon, FileTextIcon, HistoryIcon, InfoIcon, LockIcon } from "@/components/ui/icons";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { ApiError } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";

import type { ContentNode } from "./api";
import { DocumentRenderer } from "./DocumentRenderer";
import { useContentWindows } from "./queries";

export interface ContentViewProps {
  /** Item name or bare ID. */
  item: string;
  /** Revision number; default the document's indexed revision. */
  revision?: number;
  /** Structure version; default the revision's current one. */
  version?: string;
}

function ContentSkeleton() {
  const m = useMessages();
  return (
    <div className="cv-doc cv-doc--busy" aria-busy="true" aria-label={m.common.loading}>
      <span className="skeleton cv-skeleton cv-skeleton--title" />
      {[94, 88, 97, 72, 0, 90, 84, 61].map((w, i) => (w ? <span key={i} className="skeleton cv-skeleton" style={{ width: `${w}%` }} /> : <span key={i} className="cv-gap" />))}
    </div>
  );
}

/**
 * Content view of an artifact revision (document_viewer.md "Content view: artifact revisions"): the revision's
 * Structured Document (GetItemContent) drawn by `DocumentRenderer`, from the start, "Show more" reading the next
 * window. A version that is gone or a revision not processed yet says so. Knowledge documents are read in their
 * Original, never here. Callers key it by the revision and version they show.
 */
export function ContentView({ item, revision, version }: ContentViewProps) {
  const t = useMessages(knowledgeText);
  // "Read current version" drops the pinned version.
  const [current, setCurrent] = useState(false);
  const windows = useContentWindows(item, { revision: current ? undefined : revision, version: current ? undefined : version });

  const nodes = useMemo(() => {
    const seen = new Set<string>();
    const out: ContentNode[] = [];
    for (const page of windows.data?.pages ?? []) {
      for (const node of page.nodes ?? []) {
        if (seen.has(node.ref)) continue;
        seen.add(node.ref);
        out.push(node);
      }
    }
    return out;
  }, [windows.data]);

  let body: ReactNode;
  if (windows.isPending) body = <ContentSkeleton />;
  else if (windows.isError) {
    const e = windows.error;
    const reason = e instanceof ApiError ? e.reason : undefined;
    if (reason === "CONTENT_NOT_PROCESSED") {
      body = <EmptyState compact icon={ClockIcon} title={t.content.notProcessed} description={t.content.notProcessedDescription} />;
    } else if (reason === "CONTENT_VERSION_UNAVAILABLE") {
      body = (
        <EmptyState
          compact
          icon={HistoryIcon}
          title={t.content.versionGone}
          description={t.content.versionGoneDescription}
          actions={
            <Button variant="secondary" onPress={() => setCurrent(true)}>
              <FileTextIcon className="i" aria-hidden />
              {t.content.readCurrent}
            </Button>
          }
        />
      );
    } else if (e instanceof ApiError && e.isNotFound) {
      body = <EmptyState compact icon={LockIcon} title={t.common.unavailable} description={t.common.unavailableDescription} />;
    } else body = <ErrorState compact boxed={false} title={t.content.loadFailed} error={e} onRetry={() => void windows.refetch()} />;
  } else if (!nodes.length) {
    body = <EmptyState compact icon={FileTextIcon} title={t.content.empty} description={t.content.emptyDescription} />;
  } else {
    body = (
      <>
        <p className="cv-note">
          <InfoIcon className="i i-xs" aria-hidden />
          <span>{t.content.extracted}</span>
        </p>
        <DocumentRenderer nodes={nodes} />
        {windows.hasNextPage ? (
          <div className="cv-more">
            <Button variant="ghost" size="sm" isPending={windows.isFetchingNextPage} onPress={() => void windows.fetchNextPage()}>
              <ChevronDownIcon className="i" aria-hidden />
              {t.content.more}
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return <div className="cv cv--pane">{body}</div>;
}

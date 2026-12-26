"use client";

import { queryOptions, useMutation, usePrefetchQuery, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCallback } from "react";

import { toast } from "@/components/ui/Toast";
import { readerText } from "@/i18n/messages/reader";
import { ApiError, errorMessage } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { createIngestionRun, listContributionsPage } from "@/modules/curation/api";

import { getItem, getItemPreview, itemName, quote, searchItems, type ItemPreview } from "../api";
import { invalidateKnowledge, itemPermissionsQuery, knowledgeKeys, savedItemsQuery } from "../queries";
import { conversationCitations, getItemRevision, listItemRevisions } from "./api";

const SETTLING: Readonly<Record<string, true>> = { PENDING: true, RUNNING: true };

/** The document (FULL view). 403/404 are final; processing documents are re-read until they settle. */
export function useReaderItem(item: string) {
  const { id } = useWorkspace();
  return useQuery({
    queryKey: knowledgeKeys.item(id, item),
    queryFn: () => getItem(id, item),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchInterval: (query) => (SETTLING[query.state.data?.document?.indexingState ?? ""] ? 10_000 : false),
  });
}

/**
 * Starts the Reader's reads that need only the document's ID together with the document (GetItem), not once it has
 * arrived: the caller's abilities on it, its versions, the contribution it may be the candidate of, the saved list
 * (Save) and — unless the address opens another revision (`current` false) — the current revision's preview. The
 * components that show them read their own queries as before; this only starts them.
 */
export function useStartReaderReads(item: string, current: boolean) {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  usePrefetchQuery(itemPermissionsQuery(id, item));
  usePrefetchQuery(revisionsQuery(id, item));
  usePrefetchQuery(submissionQuery(id, item));
  usePrefetchQuery(savedItemsQuery(id));
  const preview = itemPreviewQuery(id, item, undefined);
  if (current && !qc.getQueryState(preview.queryKey)) void qc.prefetchQuery(preview);
}

/** A preview is read again this long before its signed URLs expire, so a view never starts on a dead URL. */
const URL_MARGIN_MS = 30_000;
/** While the preview engine makes the representation (`PREPARING`). */
const PREPARING_POLL_MS = 2_000;

/** A document's preview query, with `refresh()` for a view whose signed URL stopped working. */
export type ItemPreviewQuery = UseQueryResult<ItemPreview> & {
  /** Reads the preview again (fresh signed URLs); resolves to it, or `undefined` when the read failed. */
  refresh: () => Promise<ItemPreview | undefined>;
};

/** `GetItemPreview` of one revision (current when empty): fresh until shortly before its signed URLs expire. */
export function itemPreviewQuery(ws: string, item: string, revision: string | undefined) {
  return queryOptions({
    queryKey: [...knowledgeKeys.item(ws, item), "preview", revision ?? ""],
    queryFn: () => getItemPreview(ws, item, revision),
    retry: false,
    staleTime: (q) => {
      const expires = Date.parse(q.state.data?.representation?.expireTime ?? q.state.data?.original?.expireTime ?? "");
      return Number.isFinite(expires) ? Math.max(0, expires - Date.now() - URL_MARGIN_MS) : 0;
    },
  });
}

/**
 * How to show one revision of a document (current when `revision` is empty): `GetItemPreview`,
 * independent of processing. Polled every two seconds while PREPARING; fresh until shortly before
 * its signed URLs expire. `refresh()` is for a view whose storage read failed (a 403 from storage
 * means the URL expired).
 */
export function useItemPreview(item: string, revision: string | undefined, { enabled = true }: { enabled?: boolean } = {}): ItemPreviewQuery {
  const { id } = useWorkspace();
  const query = useQuery({
    ...itemPreviewQuery(id, item, revision),
    enabled,
    refetchInterval: (q) => (q.state.data?.state === "PREPARING" ? PREPARING_POLL_MS : false),
  });
  const { refetch } = query;
  const refresh = useCallback(async () => (await refetch()).data, [refetch]);
  return { ...query, refresh };
}

export function revisionsQuery(ws: string, item: string) {
  return queryOptions({ queryKey: [...knowledgeKeys.item(ws, item), "revisions"], queryFn: () => listItemRevisions(ws, item), staleTime: 60_000 });
}

export function useRevisions(item: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({ ...revisionsQuery(id, item), enabled });
}

/** One older version by number (`?v=` past the listed page). */
export function useRevision(item: string, revision: number | undefined, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({
    queryKey: [...knowledgeKeys.item(id, item), "revisions", revision],
    queryFn: () => getItemRevision(id, item, revision ?? 0),
    enabled: enabled && revision !== undefined,
    staleTime: 60_000,
    retry: false,
  });
}

/** References a conversation cited in this document (`?from=`); none when the conversation can't be read. */
export function useConversationCitations(conversation: string, item: string) {
  const { id } = useWorkspace();
  return useQuery({
    queryKey: [id, "conversations", "citations", conversation, item],
    queryFn: () => conversationCitations(id, conversation, item).catch(() => []),
    enabled: !!conversation,
    staleTime: 60_000,
  });
}

/** Process / Process again / Process the update: one ingestion run for this document (never publishes). */
export function useProcessDocument() {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ item }: { item: string; title: string }) => createIngestionRun(id, { selector: { items: [itemName(id, item)] } }),
    onSuccess: (_run, { title }) => {
      invalidateKnowledge(qc, id);
      const t = textOf(readerText).page;
      toast(t.processing({ title }), { description: t.processingDesc });
    },
    onError: (error) => toast(errorMessage(error), { tone: "danger" }),
  });
}

/** Related documents (SearchItems `relatedItem`). */
export function useRelated(item: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({
    queryKey: knowledgeKeys.search(id, { relatedItem: `workspaces/${id}/items/${item}`, pageSize: 6 }),
    queryFn: () => searchItems(id, { relatedItem: `workspaces/${id}/items/${item}`, pageSize: 6 }),
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

/** The open (or declined) contribution this document is the candidate of, when the caller can see one (one read, by `item`). */
export function submissionQuery(ws: string, item: string) {
  return queryOptions({
    queryKey: [...knowledgeKeys.contributions(ws), "candidate", item],
    queryFn: async () => {
      const page = await listContributionsPage(ws, {
        filter: `item = ${quote(itemName(ws, item))} AND (state = ANALYZING OR state = IN_REVIEW OR state = CHANGES_REQUESTED OR state = REJECTED)`,
        orderBy: "updateTime desc",
        view: "FULL",
        pageSize: 1,
      });
      return page.contributions?.[0] ?? null;
    },
    staleTime: 30_000,
  });
}

export function useSubmission(item: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({ ...submissionQuery(id, item), enabled });
}

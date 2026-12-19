"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { confirm } from "@/components/ui/Confirm";
import { toast } from "@/components/ui/Toast";
import { knowledgeCoreText } from "@/i18n/messages/knowledge-core";
import { errorMessage, resourceId } from "@/lib/api/client";
import { fmtDate } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useCopyShareLink } from "@/modules/shares/queries";

import {
  createSavedItem,
  deleteItem,
  deleteSavedItem,
  downloadItem,
  moveItem,
  publishItem,
  undeleteItem,
  unpublishItem,
  verifyItem,
  type SavedItem,
} from "./api";
import { invalidateKnowledge, knowledgeKeys } from "./queries";

/** What an operation needs to know about a document. `Resource` satisfies it. */
export interface DocRef {
  /** Full item name. */
  name: string;
  /** Title shown in toasts. */
  title: string;
  fileName?: string;
  /** Concurrency token (optional). */
  etag?: string;
}

const refOf = (r: DocRef | { name: string; title: string; fileName?: string; item?: { etag?: string } }): DocRef => ({
  name: r.name,
  title: r.title,
  fileName: r.fileName,
  etag: "item" in r ? r.item?.etag : "etag" in r ? r.etag : undefined,
});

/**
 * Shared document operations (preview `features/documents.js` + resource actions):
 * every one updates data, refreshes the knowledge caches, then toasts (Undo where
 * the API can reverse it). Callers decide visibility with item permissions.
 */
export function useDocumentOperations() {
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const copyShareLink = useCopyShareLink();
  const t = useMessages(knowledgeCoreText).operations;

  return useMemo(() => {
    const refresh = () => invalidateKnowledge(qc, ws);
    const fail = (error: unknown) => toast(errorMessage(error), { tone: "danger" });

    async function setSaved(doc: DocRef, saved: boolean, { quiet = false } = {}) {
      // The bookmark follows the press at once (when the saved list is loaded); a refusal puts the list back.
      const key = knowledgeKeys.saved(ws);
      const id = resourceId(doc.name);
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<SavedItem[]>(key);
      if (before) {
        const others = before.filter((s) => resourceId(s.item) !== id);
        qc.setQueryData<SavedItem[]>(key, saved ? [{ item: `workspaces/${ws}/items/${id}`, createTime: new Date().toISOString() }, ...others] : others);
      }
      try {
        if (saved) await createSavedItem(ws, doc.name);
        else await deleteSavedItem(ws, doc.name);
        if (!quiet) {
          toast(saved ? t.saved({ title: doc.title }) : t.unsaved({ title: doc.title }), { undo: () => void setSaved(doc, !saved, { quiet: true }) });
        }
      } catch (error) {
        if (before) qc.setQueryData(key, before);
        fail(error);
      } finally {
        void qc.invalidateQueries({ queryKey: key });
      }
    }

    async function restore(docs: DocRef[]) {
      try {
        await Promise.all(docs.map((d) => undeleteItem(ws, d.name)));
        refresh();
        toast(docs.length === 1 ? t.restoredOne({ title: docs[0].title }) : t.restored(docs.length));
      } catch (error) {
        fail(error);
      }
    }

    return {
      setSaved,
      restore,

      /** Confirm, soft-delete (30-day restore), toast with Undo. Resolves true when archived. */
      async archive(input: DocRef[] | DocRef): Promise<boolean> {
        const docs = (Array.isArray(input) ? input : [input]).map(refOf);
        if (!docs.length) return false;
        const one = docs.length === 1;
        const ok = await confirm({
          title: one ? t.archiveOneTitle({ title: docs[0].title }) : t.archiveTitle(docs.length),
          description: one ? t.archiveOneDescription : t.archiveDescription,
          confirmLabel: t.archive,
          tone: "danger",
        });
        if (!ok) return false;
        try {
          await Promise.all(docs.map((d) => deleteItem(ws, d.name)));
          refresh();
          toast(one ? t.archivedOne({ title: docs[0].title }) : t.archived(docs.length), { undo: () => void restore(docs) });
          return true;
        } catch (error) {
          refresh();
          fail(error);
          return false;
        }
      },

      async publish(doc: DocRef) {
        try {
          await publishItem(ws, doc.name);
          refresh();
          toast(t.published({ title: doc.title }), { undo: () => void unpublishItem(ws, doc.name).then(refresh, fail) });
        } catch (error) {
          fail(error);
        }
      },

      async unpublish(doc: DocRef) {
        try {
          await unpublishItem(ws, doc.name);
          refresh();
          toast(t.unpublished({ title: doc.title }), { undo: () => void publishItem(ws, doc.name).then(refresh, fail) });
        } catch (error) {
          fail(error);
        }
      },

      /** Mark as verified / renew verification (no API to revert, so no Undo). */
      async verify(doc: DocRef) {
        try {
          const item = await verifyItem(ws, doc.name);
          refresh();
          const due = item.document?.verification?.nextReviewTime;
          toast(due ? t.verifiedUntil({ title: doc.title, date: fmtDate(due) }) : t.verified({ title: doc.title }));
        } catch (error) {
          fail(error);
        }
      },

      /** Move documents into another collection; Undo moves them back. */
      async move(docs: DocRef[], destination: { name: string; displayName: string }, from?: string) {
        try {
          await Promise.all(docs.map((d) => moveItem(ws, d.name, destination.name)));
          refresh();
          toast(t.moved({ count: docs.length, to: destination.displayName }), {
            undo: from
              ? () =>
                  void Promise.all(docs.map((d) => moveItem(ws, d.name, from))).then(() => {
                    refresh();
                    toast(t.movedBack(docs.length));
                  }, fail)
              : undefined,
          });
          return true;
        } catch (error) {
          refresh();
          fail(error);
          return false;
        }
      },

      async download(doc: DocRef) {
        try {
          await downloadItem(ws, doc.name, doc.fileName || doc.title);
          toast(t.downloaded({ name: doc.fileName || doc.title }));
        } catch (error) {
          fail(error);
        }
      },

      /** Copy link: a share of the document to the workspace (`origin + /s/{share}`); it grants nothing. */
      async copyLink(doc: DocRef) {
        await copyShareLink(`workspaces/${ws}/items/${resourceId(doc.name)}`);
      },
    };
  }, [qc, ws, copyShareLink, t]);
}

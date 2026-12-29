"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { toast, type RowAction } from "@/components/ui";
import {
  ArchiveIcon,
  CheckIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FolderIcon,
  type IconComponent,
  PencilIcon,
  PlayIcon,
  PlugIcon,
  RefreshIcon,
  RetryIcon,
  ShieldCheckIcon,
  UploadIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import { curationText } from "@/i18n/messages/curation";
import { errorMessage, resourceId } from "@/lib/api/client";
import { textOf, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { publishItem, unpublishItem } from "@/modules/knowledge/api";
import { openContribute } from "@/modules/knowledge/components/contribute-store";
import { openEditDetails, openMoveItems } from "@/modules/knowledge/components/dialogs";
import { useDocumentOperations } from "@/modules/knowledge/operations";

import { createIngestionRun } from "../api";
import { isAssessmentRequired, needsAcknowledgement, splitFlagged } from "../assessment";
import { canArchiveRow, canPublishRow, canUnpublishRow, docsHref, isRowFix, opsFor, studioHref, type DocOp, type DocRow } from "../model";
import { openAcknowledge } from "./Assessment";
import { useInvalidateCuration } from "../queries";

const OP_LOOK: Readonly<Record<DocOp, { icon: IconComponent; danger?: boolean }>> = {
  review: { icon: CheckIcon },
  process: { icon: PlayIcon },
  retry: { icon: RetryIcon },
  replace: { icon: UploadIcon },
  update: { icon: RefreshIcon },
  source: { icon: PlugIcon },
  republish: { icon: EyeIcon },
  confirm: { icon: ShieldCheckIcon },
  unpublish: { icon: EyeOffIcon },
  edit: { icon: PencilIcon },
  move: { icon: FolderIcon },
  open: { icon: FileTextIcon },
  download: { icon: DownloadIcon },
  changes: { icon: PencilIcon },
  decline: { icon: XCircleIcon },
  archive: { icon: ArchiveIcon, danger: true },
};

type OpMeta = { readonly label: string; icon: IconComponent; danger?: boolean };

/** Each operation's icon, and its label in the active language at each access. */
export const OP_META = Object.fromEntries(
  (Object.keys(OP_LOOK) as DocOp[]).map((op) => [
    op,
    {
      ...OP_LOOK[op],
      get label() {
        return textOf(curationText).ops[op];
      },
    },
  ]),
) as Readonly<Record<DocOp, OpMeta>>;

/** Request changes or Decline a submission waiting in Processing (the list that owns the message dialog). */
export type DecideOp = (mode: "changes" | "decline", row: DocRow) => void;

export interface DocOps {
  /** Publish unpublished rows (readers see them at once and indexing starts). `done(keep)` keeps the flagged rows it
   *  skipped selected, so they're easy to find and publish one by one. */
  bulkPublish: (rows: DocRow[], done?: (keep?: readonly DocRow[]) => void) => Promise<void>;
  /** Unpublishing is reversible: it happens at once, with Undo (no confirmation). */
  unpublish: (rows: DocRow[], done?: () => void) => Promise<void>;
  archive: (rows: DocRow[], done?: () => void) => Promise<void>;
  /** Runs one lifecycle operation on a row (`after` closes the drawer first when the op navigates away). */
  run: (op: DocOp, row: DocRow, after?: () => void) => void;
  /** Row ⋯ (preview `MENUS['cur-row']`): what the row and the drawer footer don't already show. */
  menu: (row: DocRow, ctx: "row" | "drawer", after?: () => void) => RowAction[];
}

/**
 * Lifecycle operations on curated documents (preview `OPS`): data first, then a toast (Undo where the API reverses it).
 * `decide` answers a submission from its row (Processing); without it, Request changes and Decline aren't offered.
 */
export function useDocOps(decide?: DecideOp): DocOps {
  const { id: ws, can } = useWorkspace();
  const router = useRouter();
  const docs = useDocumentOperations();
  const invalidate = useInvalidateCuration();
  const t = useMessages(curationText).opsDone;

  return useMemo<DocOps>(() => {
    const fail = (error: unknown) => {
      invalidate();
      toast(errorMessage(error), { tone: "danger" });
    };
    const names = (rows: DocRow[]) => rows.flatMap((r) => (r.item?.name ? [r.item.name] : []));
    const ref = (r: DocRow) => ({ name: r.item?.name ?? "", title: r.title, fileName: r.fileName, etag: r.item?.etag });

    /** One flagged document: the acknowledgement dialog, then PublishItem with the note (`release` frees a HELD one). */
    function acknowledge(r: DocRow, mode: "publish" | "release", after?: () => void) {
      if (!r.item?.name) return;
      after?.();
      openAcknowledge({
        mode,
        item: r.item,
        onConfirm: async (note) => {
          try {
            await publishItem(ws, r.item!.name!, undefined, note);
            invalidate();
            toast(mode === "release" ? t.confirmed({ title: r.title }) : t.publishedOne({ title: r.title }));
          } catch (error) {
            fail(error);
          }
        },
      });
    }

    /**
     * Publish: readers see them at once (with Undo) and indexing starts. A document the value assessment flagged needs
     * an acknowledgement each: one opens the dialog, several are skipped (and kept selected by the caller) with a summary.
     */
    async function publish(rows: DocRow[], done?: (keep?: readonly DocRow[]) => void) {
      const candidates = rows.filter(canPublishRow);
      if (!candidates.length) {
        toast(t.noneUnpublished, { tone: "danger" });
        return;
      }
      const { ok, flagged } = splitFlagged(candidates);
      if (candidates.length === 1 && flagged.length === 1) return acknowledge(flagged[0], "publish");
      if (!ok.length) {
        toast(t.allFlagged(flagged.length), { tone: "danger" });
        return;
      }
      const results = await Promise.allSettled(ok.map((r) => publishItem(ws, r.item!.name!)));
      // The server's gate catches what the list didn't know was flagged (an assessment written meanwhile).
      const gated = ok.filter((_, i) => results[i].status === "rejected" && isAssessmentRequired((results[i] as PromiseRejectedResult).reason));
      const failed = results.find((x) => x.status === "rejected" && !isAssessmentRequired(x.reason)) as PromiseRejectedResult | undefined;
      const list = ok.filter((_, i) => results[i].status === "fulfilled");
      const skipped = flagged.length + gated.length;
      if (failed) fail(failed.reason);
      if (!list.length) {
        if (candidates.length === 1 && gated.length === 1) acknowledge(gated[0], "publish");
        else if (!failed) toast(t.someFlagged(skipped), { tone: "danger" });
        invalidate();
        return;
      }
      done?.([...flagged, ...gated]);
      invalidate();
      const one = list.length === 1 && !skipped;
      const msg = one ? t.publishedOne({ title: list[0].title }) : t.publishedMany({ n: list.length, skipped });
      toast(msg, { undo: () => void Promise.all(list.map((r) => unpublishItem(ws, r.item!.name!))).then(invalidate, fail) });
    }

    /** Process: one ingestion run over the rows. It never publishes. */
    async function process(rows: DocRow[], msg: string) {
      try {
        await createIngestionRun(ws, { selector: { items: names(rows) } });
        invalidate();
        toast(msg, { tone: "accent" });
      } catch (error) {
        fail(error);
      }
    }

    async function unpublish(rows: DocRow[], done?: () => void) {
      const list = rows.filter(canUnpublishRow);
      if (!list.length) {
        toast(t.nonePublished, { tone: "danger" });
        return;
      }
      const one = list.length === 1;
      try {
        await Promise.all(list.map((r) => unpublishItem(ws, r.item!.name!)));
        done?.();
        invalidate();
        toast(one ? t.unpublishedOne({ title: list[0].title }) : t.unpublishedMany(list.length), {
          undo: () =>
            void Promise.all(list.map((r) => publishItem(ws, r.item!.name!))).then(() => {
              invalidate();
              toast(one ? t.republishedOne({ title: list[0].title }) : t.republishedMany(list.length), { tone: "accent" });
            }, fail),
        });
      } catch (error) {
        fail(error);
      }
    }

    async function archive(rows: DocRow[], done?: () => void) {
      const list = rows.filter(canArchiveRow);
      if (!list.length) {
        toast(t.cantArchive, { tone: "danger" });
        return;
      }
      if (await docs.archive(list.map(ref))) {
        done?.();
        invalidate();
      }
    }

    function run(op: DocOp, r: DocRow, after?: () => void) {
      const id = resourceId(r.item?.name);
      switch (op) {
        case "review":
          after?.();
          router.push(docsHref("review", { sel: resourceId(r.contribution?.name) }));
          return;
        case "process":
          void process([r], t.processing({ title: r.title }));
          return;
        case "retry":
          void process([r], t.processingAgain({ title: r.title }));
          return;
        case "update":
          // Changed at its source: process the source's version (never a file picker for synced documents).
          void process([r], t.processingUpdate({ title: r.title }));
          return;
        case "source":
          after?.();
          router.push(can("sources.list") && r.source ? studioHref("sources", { open: resourceId(r.source) }) : studioHref("sources"));
          return;
        case "replace":
          openContribute({ item: r.item?.name });
          return;
        case "republish":
          if (needsAcknowledgement(r.item)) acknowledge(r, "publish", after);
          else void publish([r]);
          return;
        case "confirm":
          acknowledge(r, "release", after);
          return;
        case "unpublish":
          void unpublish([r]);
          return;
        case "edit":
          openEditDetails(r.item!.name!);
          return;
        case "move":
          openMoveItems([r.item!.name!], r.item?.parentItem);
          return;
        case "open":
          after?.();
          router.push(`/doc/${id}`);
          return;
        case "download":
          void docs.download(ref(r));
          return;
        case "changes":
        case "decline":
          decide?.(op, r);
          return;
        case "archive":
          void archive([r], after);
          return;
      }
    }

    function menu(r: DocRow, ctx: "row" | "drawer", after?: () => void): RowAction[] {
      const { main, more, tail } = opsFor(r);
      const item = (op: DocOp): RowAction => ({ id: op, label: OP_META[op].label, icon: OP_META[op].icon, danger: OP_META[op].danger, onAction: () => run(op, r, after) });
      const shown = ctx === "drawer" || isRowFix(main);
      return [...(shown ? [] : [main]), ...more, ...tail].filter((op) => decide || (op !== "changes" && op !== "decline")).map(item);
    }

    return { bulkPublish: publish, unpublish, archive, run, menu };
  }, [ws, can, router, docs, invalidate, decide, t]);
}

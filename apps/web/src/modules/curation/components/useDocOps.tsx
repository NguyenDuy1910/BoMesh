"use client";

import { Archive, Check, CircleX, Download, Eye, EyeOff, FileText, Folder, Pencil, Play, Plug, RefreshCw, RotateCcw, ShieldCheck, Upload, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { toast, type RowAction } from "@/components/ui";
import { errorMessage, resourceId } from "@/lib/api/client";
import { plural } from "@/lib/format";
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

export const OP_META: Readonly<Record<DocOp, { label: string; icon: LucideIcon; danger?: boolean }>> = {
  review: { label: "Duyệt", icon: Check },
  process: { label: "Xử lý", icon: Play },
  retry: { label: "Xử lý lại", icon: RotateCcw },
  replace: { label: "Thay tệp", icon: Upload },
  update: { label: "Xử lý bản cập nhật", icon: RefreshCw },
  source: { label: "Mở bản gốc", icon: Plug },
  republish: { label: "Công bố", icon: Eye },
  confirm: { label: "Xác nhận…", icon: ShieldCheck },
  unpublish: { label: "Ngừng công bố", icon: EyeOff },
  edit: { label: "Sửa chi tiết…", icon: Pencil },
  move: { label: "Chuyển đến…", icon: Folder },
  open: { label: "Mở", icon: FileText },
  download: { label: "Tải xuống", icon: Download },
  changes: { label: "Yêu cầu chỉnh sửa…", icon: Pencil },
  decline: { label: "Từ chối…", icon: CircleX },
  archive: { label: "Lưu trữ", icon: Archive, danger: true },
};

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
            toast(mode === "release" ? `Đã xác nhận “${r.title}”. Tài liệu đang được index.` : `Đã công bố “${r.title}”. Tài liệu đang được index.`);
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
        toast("Không tài liệu nào đang ngừng công bố", { tone: "danger" });
        return;
      }
      const { ok, flagged } = splitFlagged(candidates);
      if (candidates.length === 1 && flagged.length === 1) return acknowledge(flagged[0], "publish");
      if (!ok.length) {
        toast(`Chưa công bố gì: cả ${plural(flagged.length, "document")} đều có cảnh báo. Hãy công bố từng tài liệu kèm ghi chú.`, { tone: "danger" });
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
        else if (!failed) toast(`Chưa công bố gì: ${plural(skipped, "document")} có cảnh báo. Hãy công bố từng tài liệu kèm ghi chú.`, { tone: "danger" });
        invalidate();
        return;
      }
      done?.([...flagged, ...gated]);
      invalidate();
      const one = list.length === 1 && !skipped;
      const msg = one
        ? `Đã công bố “${list[0].title}”. Tài liệu đang được index.`
        : `Đã công bố ${plural(list.length, "document")} · đang index${skipped ? ` · bỏ qua ${skipped} tài liệu có cảnh báo (vẫn đang chọn)` : ""}`;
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
        toast("Chưa tài liệu nào được công bố", { tone: "danger" });
        return;
      }
      const one = list.length === 1;
      try {
        await Promise.all(list.map((r) => unpublishItem(ws, r.item!.name!)));
        done?.();
        invalidate();
        toast(one ? `Đã ngừng công bố “${list[0].title}”. Tài liệu không còn trong tìm kiếm và câu trả lời.` : `Đã ngừng công bố ${plural(list.length, "document")}. Chúng không còn trong tìm kiếm và câu trả lời.`, {
          undo: () =>
            void Promise.all(list.map((r) => publishItem(ws, r.item!.name!))).then(() => {
              invalidate();
              toast(one ? `“${list[0].title}” đã được công bố lại` : `${plural(list.length, "document")} đã được công bố lại`, { tone: "accent" });
            }, fail),
        });
      } catch (error) {
        fail(error);
      }
    }

    async function archive(rows: DocRow[], done?: () => void) {
      const list = rows.filter(canArchiveRow);
      if (!list.length) {
        toast("Không lưu trữ được tài liệu đang chờ duyệt", { tone: "danger" });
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
          void process([r], `Đang xử lý ${r.title}`);
          return;
        case "retry":
          void process([r], `Đang xử lý lại ${r.title}`);
          return;
        case "update":
          // Changed at its source: process the source's version (never a file picker for synced documents).
          void process([r], `Đang xử lý bản cập nhật của ${r.title}`);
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
  }, [ws, can, router, docs, invalidate, decide]);
}

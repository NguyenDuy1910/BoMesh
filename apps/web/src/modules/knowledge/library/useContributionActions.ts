"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { toast } from "@/components/ui/Toast";
import { libraryText } from "@/i18n/messages/library";
import { errorMessage } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { createContribution, deleteContribution, resubmitContribution, uploadDocument, withdrawContribution } from "../api";
import { invalidateKnowledge } from "../queries";
import type { ContributionView } from "./useContributionViews";

/** Withdraw (Undo re-submits) and resubmit (optional new file) — preview `ctb-withdraw` / `ctb-resubmit`. */
export function useContributionActions() {
  const { id: ws, member } = useWorkspace();
  const qc = useQueryClient();

  return useMemo(() => {
    const refresh = () => invalidateKnowledge(qc, ws);
    const fail = (e: unknown) => toast(errorMessage(e), { tone: "danger" });

    /** Puts a withdrawn contribution back up for review (same document, same base and note), then drops the withdrawn record. */
    async function submitAgain(v: ContributionView) {
      const c = v.contribution;
      try {
        await createContribution(ws, {
          kind: c.kind,
          item: c.item,
          targetCollection: c.kind === "NEW_REVISION" ? undefined : c.targetCollection || undefined,
          replacesItem: c.replacesItem,
          note: c.note,
          changeSummary: c.changeSummary,
        });
        await deleteContribution(ws, c.name ?? "").catch(() => undefined);
        refresh();
      } catch (e) {
        fail(e);
      }
    }

    return {
      /** Withdraws at once (preview: cheap to reverse, no confirmation); Undo submits it again. Resolves true when withdrawn. */
      async withdraw(v: ContributionView): Promise<boolean> {
        try {
          await withdrawContribution(ws, v.contribution.name ?? "", v.contribution.etag);
          refresh();
          toast(textOf(libraryText).actions.withdrawn({ title: v.title }), { undo: () => void submitAgain(v) });
          return true;
        } catch (e) {
          refresh();
          fail(e);
          return false;
        }
      },

      /** Resubmits with what changed and an optional replacement file (uploaded to My files first). */
      async resubmit(v: ContributionView, { changeSummary, file }: { changeSummary: string; file?: File | null }): Promise<boolean> {
        try {
          let item: string | undefined;
          if (file) {
            if (!member?.personalCollection) throw new Error(textOf(libraryText).actions.noMyFiles);
            item = (await uploadDocument(ws, { parentItem: member.personalCollection, file })).name;
          }
          await resubmitContribution(ws, v.contribution.name ?? "", { item, changeSummary, etag: v.contribution.etag });
          refresh();
          toast(textOf(libraryText).actions.resubmitted);
          return true;
        } catch (e) {
          refresh();
          fail(e);
          return false;
        }
      },
    };
  }, [qc, ws, member?.personalCollection]);
}

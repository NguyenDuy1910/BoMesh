"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { toast } from "@/components/ui/Toast";
import { errorMessage, resourceId } from "@/lib/api/client";
import { useLang } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { templatesQuery } from "@/modules/artifacts";
import { saveFile } from "@/modules/artifacts/api";
import { MIME } from "@/modules/artifacts/model";
import { useRequireMember } from "@/modules/auth/gate";
import { isDefaultMode, modeHref, templateText } from "@/modules/chat/newChat";
import { useModes } from "@/modules/chat/queries";
import { aiLimitText } from "@/modules/chat/quota";
import { useAiQuota } from "@/modules/chat/useAiQuota";
import { useStartConversation } from "@/modules/chat/useStartConversation";
import { workKeys } from "@/modules/work/queries";

import { copySample, readSampleFile, sampleId, sampleKeys, type Sample } from "./api";
import { ownFileRequest } from "./model";
import { handOff } from "./state";

/** Opens the system's file picker on the press that asked for it. */
function pickFiles(onPick: (files: File[]) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.hidden = true;
  input.onchange = () => {
    const files = Array.from(input.files ?? []);
    input.remove();
    if (files.length) onPick(files);
  };
  input.oncancel = () => input.remove();
  document.body.append(input);
  input.click();
}

/**
 * What can be done with a sample (preview `smp-own`, `smp-again`, `smp-edit`): with the person's own file, again on a copy of
 * its document, or as a private copy to change. Each needs an account; the sign-in gate names it and it goes on by itself
 * afterwards. `withMyFile` without a sample only brings the file to New chat.
 */
export function useSampleActions() {
  const router = useRouter();
  const client = useQueryClient();
  const lang = useLang();
  const { id: ws } = useWorkspace();
  const { modes } = useModes();
  const { start } = useStartConversation();
  const requireMember = useRequireMember();
  const quota = useAiQuota();
  const [busy, setBusy] = useState<"again" | "edit" | "PDF" | "DOCX" | null>(null);
  const modeOf = (s: Sample) => modes.find((m) => m.key === s.mode)?.key ?? null;

  const run = async (what: NonNullable<typeof busy>, job: () => Promise<void>) => {
    setBusy(what);
    try {
      await job();
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(null);
    }
  };

  /** The file first, then the account, then New chat in the sample's mode with both, ready to send. */
  const withMyFile = (sample?: Sample) =>
    pickFiles((files) =>
      requireMember("file", () => {
        void (async () => {
          const templates = sample?.template ? await client.fetchQuery(templatesQuery(ws)).catch(() => []) : [];
          const template = templates.find((x) => x.key === sample?.template);
          handOff({ files, ...(sample ? { text: ownFileRequest(sample, templateText(template?.title, lang)) } : {}) });
          const mode = sample ? modeOf(sample) : null;
          if (sample || window.location.pathname !== "/chat") router.push(modeHref(isDefaultMode(modes, mode) ? null : mode));
        })();
      }),
    );

  const makeAgain = (sample: Sample) =>
    requireMember("sample", () => {
      void run("again", async () => {
        // Nothing left to make it with: no copy is made for nothing.
        if (quota?.out) throw new Error(aiLimitText("AI_LIMIT_REACHED"));
        const { sourceItem } = await copySample(ws, sampleId(sample), false);
        if (!sourceItem) return;
        const mode = modeOf(sample);
        await start({
          question: sample.prompt ?? "",
          mode: isDefaultMode(modes, mode) ? undefined : mode,
          attachments: [sourceItem],
          files: [{ name: sample.source?.fileName ?? "", item: sourceItem, mime: MIME.pdf, kind: "upload" }],
        });
      });
    });

  const editCopy = (sample: Sample) =>
    requireMember("sample", () => {
      void run("edit", async () => {
        const { artifact } = await copySample(ws, sampleId(sample), true);
        if (!artifact) return;
        void client.invalidateQueries({ queryKey: workKeys.list(ws) });
        router.push(`/work/${resourceId(artifact)}`);
      });
    });

  const download = (sample: Sample, format: "PDF" | "DOCX") =>
    void run(format, async () => {
      const file = `REPORT_${format}` as const;
      const blob = await client.fetchQuery({ queryKey: sampleKeys.file(sampleId(sample), file), queryFn: () => readSampleFile(sampleId(sample), file), staleTime: Infinity });
      saveFile({ blob, fileName: `${sample.displayName}.${format.toLowerCase()}` });
    });

  return { withMyFile, makeAgain, editCopy, download, busy };
}

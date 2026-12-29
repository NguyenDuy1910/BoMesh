"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";

import { useLang } from "@/lib/i18n";
import { useComposerFiles, type ArtifactTemplate } from "@/modules/artifacts";
import { ownFileRequest, sampleId, samplesQuery, sampleStart } from "@/modules/samples";

import { focusComposer } from "./components/NewChatBox";
import { setDraft } from "./drafts";
import { templateRequest, templateText } from "./newChat";

/**
 * A quick start (preview `cm-template`): makes New chat's composer ready to send, and never sends. A sample document that
 * fits the template is attached with the request that goes with it; files of the person's own stay instead, with the same
 * request for them. Without a sample: the template's title and first example, the example selected so typing replaces it.
 */
export function useTemplateStart(): (template: ArtifactTemplate) => Promise<void> {
  const client = useQueryClient();
  const lang = useLang();
  const { offerSample } = useComposerFiles("new");
  // Read ahead, so the press answers at once.
  useEffect(() => void client.prefetchQuery(samplesQuery), [client]);

  return useCallback(
    async (template) => {
      const samples = await client.fetchQuery(samplesQuery).catch(() => []);
      const start = sampleStart(samples, template.key ?? "");
      if (!start) {
        const request = templateRequest(template, lang);
        setDraft("new", request.text);
        focusComposer(request.pick);
        return;
      }
      const { sample, prompt } = start;
      const own = ownFileRequest(sample, templateText(template.title, lang));
      setDraft("new", offerSample(sample.source?.fileName ?? "", { id: sampleId(sample), prompt, own }) ? prompt : own);
      focusComposer();
    },
    [client, lang, offerSample],
  );
}

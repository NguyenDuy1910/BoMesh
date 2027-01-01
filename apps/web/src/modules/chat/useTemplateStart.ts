"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";

import { useLang } from "@/lib/i18n";
import { useComposerFiles, type ArtifactTemplate } from "@/modules/artifacts";
import { ownFileRequest, sampleCoverUrl, sampleId, samplesQuery, sampleStart, type Sample } from "@/modules/samples";

import { focusComposer } from "./components/NewChatBox";
import { setDraft } from "./drafts";
import { templateRequest, templateText } from "./newChat";

/**
 * A quick start (preview `cm-template`): makes New chat's composer ready to send, and never sends. A sample document that
 * fits the template is attached with the request that goes with it; files of the person's own stay instead, with the same
 * request for them. `chosen`: the ID of the sample whose document was picked. Without a sample: the template's title and first example, the example selected so typing replaces it.
 */
export function useTemplateStart(): (template: ArtifactTemplate, chosen?: string) => Promise<void> {
  const client = useQueryClient();
  const lang = useLang();
  const { offerSample } = useComposerFiles("new");
  // Read ahead, so the press answers at once.
  useEffect(() => void client.prefetchQuery(samplesQuery), [client]);

  return useCallback(
    async (template, chosen) => {
      const samples = await client.fetchQuery(samplesQuery).catch(() => []);
      const start = sampleStart(samples, template.key ?? "", chosen);
      if (!start) {
        const request = templateRequest(template, lang);
        setDraft("new", request.text);
        focusComposer(request.pick);
        return;
      }
      const { sample, prompt } = start;
      const own = ownFileRequest(sample, templateText(template.title, lang));
      setDraft("new", offerSample(sample.source?.fileName ?? "", { id: sampleId(sample), template: template.key ?? "", coverUri: sampleCoverUrl(sampleId(sample)), prompt, own }) ? prompt : own);
      focusComposer();
    },
    [client, lang, offerSample],
  );
}

/** A question on a real document (preview `smp-ask`): both in New chat's composer, ready to send; the person's own files stay. */
export function useSampleQuestion(): (sample: Sample) => void {
  const { offerSample } = useComposerFiles("new");
  return useCallback(
    (sample) => {
      const id = sampleId(sample);
      const prompt = sample.prompt ?? "";
      offerSample(sample.source?.fileName ?? "", { id, template: "", coverUri: sampleCoverUrl(id), prompt, own: prompt });
      setDraft("new", prompt);
      focusComposer();
    },
    [offerSample],
  );
}

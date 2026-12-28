"use client";

import { chatText } from "@/i18n/messages/chat";
import { useLang, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useArtifactTemplates, type ArtifactTemplateKind } from "@/modules/artifacts";
import { templateLook } from "@/modules/templates";
import { kindMeta } from "@/modules/work/kinds";

import { templateRequest, templateText } from "../newChat";
import { setDraft } from "./Composer";
import { focusComposer } from "./NewChatBox";
import { TemplateStrip } from "./TemplateStrip";

/**
 * A mode's quick starts under the composer (preview `chat-examples.js` `templates(mode)`): one tile per template of the
 * mode's kind (ListArtifactTemplates) — its tone, the scene of what it makes, its icon, its title and when to use it.
 * A tile fills the composer with an editable request naming the template (`"{title}: {first example}"`, the example
 * selected so typing replaces it); it never sends and never stays chosen. While the list loads, placeholders of the
 * tiles' size; without templates, nothing.
 */
export function ModeStarts({ kind }: { kind: ArtifactTemplateKind }) {
  const t = useMessages(chatText).home;
  const lang = useLang();
  const { id: ws } = useWorkspace();
  const templates = useArtifactTemplates(ws, kind);
  const list = (templates.data ?? []).filter((x) => !!x.key);
  const items = list.map((x, i) => ({ id: x.key!, ...templateLook(x, i, kindMeta(kind).icon), title: templateText(x.title, lang) || x.key!, description: templateText(x.description, lang) }));
  return (
    <TemplateStrip
      label={t.quickStarts}
      items={items}
      pending={templates.isPending}
      onPress={(id) => {
        const template = list.find((x) => x.key === id);
        if (!template) return;
        const request = templateRequest(template, lang);
        setDraft("new", request.text);
        focusComposer(request.pick);
      }}
    />
  );
}

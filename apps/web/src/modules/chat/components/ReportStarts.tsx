"use client";

import { FileText } from "lucide-react";

import { chatText } from "@/i18n/messages/chat";
import { useLang, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useArtifactTemplates } from "@/modules/artifacts";
import { templateLook } from "@/modules/templates";

import { AUTO_TYPE, setReportStart, templateText, useNewChatStart } from "../newChat";
import { focusComposer } from "./NewChatBox";
import { TemplateStrip } from "./TemplateStrip";

/**
 * The report types under Report's composer (contract §H): one tile per DRAFT template the server offers — its tone,
 * the scene of what it makes, its icon, then its title and when to use it. Pressing a tile chooses the type (the box
 * takes the caret; pressing the chosen one goes back to Auto); the arrow keys move the choice. Its outline and examples
 * show in the composer, not here. Nothing is written until the primary is pressed. While the list loads, placeholders;
 * without one (the server has none, or could not be asked), nothing — Auto still works.
 */
export function ReportStarts() {
  const t = useMessages(chatText).report;
  const lang = useLang();
  const { id: ws } = useWorkspace();
  const { report } = useNewChatStart();
  const templates = useArtifactTemplates(ws, "DRAFT");
  const items = (templates.data ?? []).flatMap((x, i) =>
    x.key
      ? [{ id: x.key, ...templateLook(x, i, FileText), title: templateText(x.title, lang) || x.key, description: templateText(x.description, lang), selected: report.type === x.key }]
      : [],
  );
  return (
    <TemplateStrip
      label={t.pick}
      items={items}
      pending={templates.isPending}
      onSelect={(x, keyboard) => {
        setReportStart({ type: report.type === x.id ? AUTO_TYPE : x.id });
        if (!keyboard) focusComposer();
      }}
    />
  );
}

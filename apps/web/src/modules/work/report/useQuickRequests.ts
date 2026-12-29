import { useMemo } from "react";

import { useLang } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useArtifactTemplates } from "@/modules/artifacts/queries";
import type { QuickRequest } from "@/modules/editor";

/** What this type of report offers to ask in one press: its profile's `assists`, in the interface language. */
export function useQuickRequests(type: string | undefined): readonly QuickRequest[] {
  const { id } = useWorkspace();
  const lang = useLang();
  const templates = useArtifactTemplates(id, "DRAFT").data;
  return useMemo(() => {
    const assists = templates?.find((template) => template.key === type)?.assists ?? [];
    return assists.flatMap(({ label, instruction, scope }) => {
      const words = { label: label?.[lang], instruction: instruction?.[lang] };
      return words.label && words.instruction ? [{ label: words.label, instruction: words.instruction, scope: scope ?? "PASSAGE" }] : [];
    });
  }, [templates, type, lang]);
}

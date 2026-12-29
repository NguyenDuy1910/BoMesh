"use client";

import { Button } from "@heroui/react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent } from "react";

import { FormSection, toast, WorkspaceMark } from "@/components/ui";
import { AlertCircleIcon, UploadIcon } from "@/components/ui/icons";
import { workspaceSettingsText } from "@/i18n/messages/workspace-settings";
import { errorMessage } from "@/lib/api/client";
import { relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { patchWorkspaceContext, useWorkspace } from "@/lib/workspace";

import { removeLogo, uploadLogo, type WorkspaceSettings } from "../api";
import { logoFileError, logoToast } from "../model";

/** The saved image, fetched before a replace or remove so Undo can upload it again; null when it can't be read. */
async function keepImage(uri: string | undefined): Promise<Blob | null> {
  if (!uri) return null;
  try {
    const response = await fetch(uri);
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}

/** The new settings everywhere the mark shows: the context (sidebar), and the chooser's and switcher's workspace lists. */
function applied(qc: QueryClient, settings: WorkspaceSettings) {
  patchWorkspaceContext(qc, { settings, workspace: { logoUri: settings.branding?.logo?.uri } });
  for (const queryKey of [["shell", "my-workspaces"], ["my-workspaces"], ["public-workspaces"]]) void qc.invalidateQueries({ queryKey });
}

/**
 * Settings › General › Logo (preview `logoHtml`): the mark as the sidebar shows it, what's set, and Upload / Replace /
 * Remove. Each change applies at once with Undo; the file is checked here first (type, size) so the message is immediate.
 * Shown to those who may update the settings.
 */
export function LogoSetting() {
  const qc = useQueryClient();
  const { workspace, id, settings, can } = useWorkspace();
  const t = useMessages(workspaceSettingsText);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!can("workspaces.updateSettings")) return null;

  const logo = settings?.branding?.logo;
  const uri = logo?.uri ?? workspace.logoUri;

  async function change(next: { image: Blob; name: string } | null) {
    const before = logo;
    setBusy(true);
    setError(null);
    try {
      const kept = before ? await keepImage(before.uri) : null;
      const saved = next ? await uploadLogo(id, next.image, next.name) : await removeLogo(id);
      applied(qc, saved);
      const undo = async () => {
        const restored = before ? (kept ? await uploadLogo(id, kept, before.fileName ?? "logo") : null) : await removeLogo(id);
        if (!restored) return;
        applied(qc, restored);
        toast(t.changeUndone, { tone: "accent" });
      };
      toast(logoToast(Boolean(before), Boolean(next)), {
        undo: !before || kept ? () => void undo().catch((e: unknown) => toast(errorMessage(e), { tone: "danger" })) : undefined,
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function picked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = logoFileError(file);
    if (problem) return setError(problem);
    void change({ image: file, name: file.name });
  }

  return (
    <FormSection title="Logo" description={t.logo.description}>
      <div className="set-logo">
        <WorkspaceMark name={workspace.displayName} logo={uri} size={48} />
        <div className="grow set-logo__text">
          {logo ? (
            <>
              <div className="medium truncate" translate="no">
                {logo.fileName}
              </div>
              {logo.updateTime ? <div className="t-xs muted">{t.logo.updatedAgo({ when: relInline(logo.updateTime) })}</div> : null}
            </>
          ) : (
            <>
              <div className="medium">{t.logo.none}</div>
              <div className="t-xs muted">{t.logo.showingInitial}</div>
            </>
          )}
        </div>
        <div className="row gap-8">
          <Button size="sm" variant="tertiary" isPending={busy} isDisabled={busy} onPress={() => input.current?.click()}>
            <UploadIcon className="i" aria-hidden />
            {logo ? t.logo.replace : t.logo.upload}
          </Button>
          {logo ? (
            <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => void change(null)}>
              {t.logo.remove}
            </Button>
          ) : null}
        </div>
        <input ref={input} type="file" className="sr-only" accept="image/*" tabIndex={-1} aria-hidden onChange={picked} />
      </div>
      {error ? (
        <div className="field-error" role="alert">
          <AlertCircleIcon className="i" aria-hidden />
          <span>{error}</span>
        </div>
      ) : null}
    </FormSection>
  );
}

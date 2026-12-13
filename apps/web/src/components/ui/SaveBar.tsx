"use client";

import { Button } from "@heroui/react";
import type { ReactNode } from "react";

import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

export interface SaveBarProps {
  /** Show only while the form has unsaved changes. */
  isDirty: boolean;
  onSave: () => void;
  onDiscard: () => void;
  isSaving?: boolean;
  /** Disables Save (e.g. invalid form) while keeping Discard. */
  isSaveDisabled?: boolean;
  /** Left text (default "Unsaved changes"; append " · 2 fields to fix" after a failed save). */
  message?: ReactNode;
  saveLabel?: string;
}

/** Sticky dirty-form bar (preview `.savebar`): message, Discard, Save; appears only when the form is dirty. */
export function SaveBar({ isDirty, onSave, onDiscard, isSaving, isSaveDisabled, message, saveLabel }: SaveBarProps) {
  const t = useMessages(uiText);
  if (!isDirty) return null;
  return (
    <div className="savebar" role="region" aria-label={t.saveBar.message}>
      <span className="savebar__text">{message === undefined ? t.saveBar.message : message}</span>
      <Button variant="ghost" onPress={onDiscard} isDisabled={isSaving}>
        {t.saveBar.discard}
      </Button>
      <Button variant="primary" onPress={onSave} isPending={isSaving} isDisabled={isSaveDisabled}>
        {saveLabel ?? t.saveBar.save}
      </Button>
    </div>
  );
}

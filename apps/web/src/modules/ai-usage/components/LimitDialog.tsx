"use client";

import { Button, Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { toast } from "@/components/ui";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { errorMessage } from "@/lib/api/client";
import { useLang, useMessages } from "@/lib/i18n";
import { Dialog } from "@/modules/people/components/Dialog";

import { parseMillions, toMillions } from "../model";

export interface LimitDialogProps {
  title: string;
  /** The limit set now, as the API has it. */
  limit: string | undefined;
  help: string;
  /** Something to know before choosing (the workspace's own limit). */
  note?: string;
  onSave: (tokens: number | null) => Promise<unknown>;
  onClose: () => void;
}

/** One monthly limit, typed in millions of tokens; empty removes it. Saving waits for the server, and what was typed stays when it refuses. */
export function LimitDialog({ title, limit, help, note, onSave, onClose }: LimitDialogProps) {
  const t = useMessages(aiUsageText).limits;
  const lang = useLang();
  const [text, setText] = useState(() => toMillions(limit, lang));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const tokens = parseMillions(text, lang);
  const invalid = tried && tokens === undefined;

  const save = async () => {
    setTried(true);
    if (tokens === undefined || busy) return;
    setBusy(true);
    try {
      await onSave(tokens);
      toast(tokens === null ? t.removed : t.saved);
      onClose();
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
      setBusy(false);
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      guard={busy}
      title={title}
      footer={
        <>
          <Button variant="tertiary" isDisabled={busy} onPress={onClose}>
            {t.cancel}
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void save()}>
            {t.save}
          </Button>
        </>
      }
    >
      <TextField fullWidth value={text} onChange={setText} isInvalid={invalid} isDisabled={busy} autoFocus>
        <Label>{t.label}</Label>
        <Input inputMode="decimal" onKeyDown={(e) => (e.key === "Enter" ? void save() : undefined)} />
        {invalid ? <FieldError>{t.invalid}</FieldError> : <Description>{help}</Description>}
      </TextField>
      {note ? <p className="t-sm muted">{note}</p> : null}
    </Dialog>
  );
}

"use client";

import { Button, Description, FieldError, Label, TextArea, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { ClockIcon, EyeIcon, LockIcon, PencilIcon, SendIcon, UsersIcon } from "@/components/ui/icons";
import { StatusChip } from "@/components/ui/StatusChip";
import { Tip } from "@/components/ui/Tip";
import { toast } from "@/components/ui/Toast";
import { collectionsText } from "@/i18n/messages/collections";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { KnowledgeModal } from "../../components/KnowledgeModal";
import { createAccessRequest } from "../api";
import type { Item } from "../model";
import { basesKeys, useMyAccessRequest } from "../queries";
import { ownersLabel } from "./parts";

export interface RequestAccessDialogProps {
  /** The base (a LOCKED projection is enough). */
  base: Item;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Preview `M['kb-request']`: access you need (View / Edit) and a required reason for the owners. */
export function RequestAccessDialog({ base, isOpen, onOpenChange }: RequestAccessDialogProps) {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  const tt = useMessages(collectionsText);
  const t = tt.request;
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const error = touched && !note.trim() ? t.reasonRequired : "";
  const owners = ownersLabel(base);

  function close() {
    onOpenChange(false);
    setRole("viewer");
    setNote("");
    setTouched(false);
  }

  async function send() {
    if (busy) return;
    setTouched(true);
    if (!note.trim()) {
      noteRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await createAccessRequest(id, { base, role, reason: note.trim() });
      await qc.invalidateQueries({ queryKey: basesKeys.requests(id) });
      close();
      toast(t.sent({ name: base.displayName ?? "" }));
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <KnowledgeModal
      isOpen={isOpen}
      onClose={close}
      guard={busy}
      size="md"
      icon={LockIcon}
      title={t.title}
      description={t.description({ name: base.displayName ?? "" })}
      footerStart={
        owners ? (
          <span className="row gap-6 t-xs muted">
            <UsersIcon className="i i-sm" aria-hidden />
            <span>{owners}</span>
          </span>
        ) : undefined
      }
      footer={
        <>
          <Button variant="ghost" onPress={close} isDisabled={busy}>
            {tt.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void send()} isPending={busy}>
            {busy ? null : <SendIcon className="i" aria-hidden />}
            {t.send}
          </Button>
        </>
      }
    >
      <div className="kn-form">
        <div className="field kb-req-access">
          <span className="label">{t.accessYouNeed}</span>
          <ChoiceGroup
            label={t.accessYouNeed}
            columns={2}
            value={role}
            onChange={setRole}
            isDisabled={busy}
            options={[
              { value: "viewer", title: tt.roles.viewer.label, description: tt.roles.viewer.desc, icon: EyeIcon },
              { value: "editor", title: tt.roles.editor.label, description: tt.roles.editor.desc, icon: PencilIcon },
            ]}
          />
        </div>
        <TextField className="field" value={note} onChange={setNote} isRequired isInvalid={!!error} isDisabled={busy}>
          <Label>{t.reason}</Label>
          <TextArea ref={noteRef} rows={3} maxLength={300} placeholder={t.reasonPlaceholder} />
          {error ? <FieldError>{error}</FieldError> : <Description>{t.reasonHint}</Description>}
        </TextField>
      </div>
    </KnowledgeModal>
  );
}

/**
 * Locked base call to action (preview list card / locked page): "Request access", or the
 * "Pending" chip once the caller asked. Unavailable while the Requests module is off.
 */
export function RequestAccessCta({ base, variant = "secondary", size = "sm" }: { base: Item; variant?: "primary" | "secondary"; size?: "sm" | "md" }) {
  const { hasModule } = useWorkspace();
  const t = useMessages(collectionsText).request;
  const mine = useMyAccessRequest(base.name);
  const [open, setOpen] = useState(false);
  if (mine.data) return <StatusChip label={t.pending} tone="warning" icon={ClockIcon} size={size === "sm" ? "sm" : "md"} />;
  if (!hasModule("requests")) {
    return (
      <Tip content={t.off}>
        <Button size={size} variant={variant} isDisabled>
          <LockIcon className="i" aria-hidden />
          {t.title}
        </Button>
      </Tip>
    );
  }
  return (
    <>
      <Button size={size} variant={variant} onPress={() => setOpen(true)} isDisabled={mine.isPending}>
        <LockIcon className="i" aria-hidden />
        {t.title}
      </Button>
      <RequestAccessDialog base={base} isOpen={open} onOpenChange={setOpen} />
    </>
  );
}

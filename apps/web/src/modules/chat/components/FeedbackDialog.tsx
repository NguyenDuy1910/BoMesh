"use client";

import { Button, Description, FieldError, Label, TextArea, TextField } from "@heroui/react";
import { useEffect, useState } from "react";

import { MessageIcon, SendIcon, ThumbsDownIcon } from "@/components/ui/icons";
import { ItemIcon } from "@/components/ui/ItemIcon";
import { chatText } from "@/i18n/messages/chat";
import { useMessages } from "@/lib/i18n";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";

/** Longest feedback note (preview `FB_MAX`). */
export const FEEDBACK_MAX = 140;

/** "Something else…" under Bad answer (preview `M['chat-feedback']`): a short note the workspace admins see with the answer. */
export function FeedbackDialog({ isOpen, question, onClose, onSubmit }: { isOpen: boolean; question?: string; onClose: () => void; onSubmit: (comment: string) => Promise<void> }) {
  const t = useMessages(chatText);
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    setText("");
    setTouched(false);
  }, [isOpen]);
  const error = touched && !text.trim() ? t.feedback.noteRequired : "";

  const send = async () => {
    setTouched(true);
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(text.trim().slice(0, FEEDBACK_MAX));
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <KnowledgeModal
      isOpen={isOpen}
      onClose={onClose}
      size="sm"
      icon={ThumbsDownIcon}
      title={t.feedback.title}
      description={t.feedback.description}
      guard={busy}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void send()}>
            <SendIcon className="i" aria-hidden />
            {t.feedback.title}
          </Button>
        </>
      }
    >
      {question ? (
        <div className="chat-ctx">
          <ItemIcon icon={MessageIcon} size="sm" />
          <div className="grow">
            <div className="chat-ctx__title truncate" translate="no">{`“${question}”`}</div>
            <div className="t-xs muted truncate">{t.feedback.question}</div>
          </div>
        </div>
      ) : null}
      <TextField fullWidth value={text} onChange={setText} isInvalid={!!error} maxLength={FEEDBACK_MAX} isDisabled={busy} autoFocus>
        <Label>{t.message.whatsWrong}</Label>
        <TextArea
          id="chat-fb-text"
          rows={3}
          placeholder={t.feedback.placeholder}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {error ? (
          <FieldError>{error}</FieldError>
        ) : (
          <div className="row between gap-12">
            <span />
            <Description className="counter num">{`${text.length}/${FEEDBACK_MAX}`}</Description>
          </div>
        )}
      </TextField>
    </KnowledgeModal>
  );
}

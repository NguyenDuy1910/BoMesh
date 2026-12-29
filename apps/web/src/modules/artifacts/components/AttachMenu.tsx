"use client";

import { Button, Dropdown, Header, Label } from "@heroui/react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";

import { BookIcon, PaperclipIcon, UploadIcon } from "@/components/ui/icons";
import { artifactsText } from "@/i18n/messages/artifacts";
import { resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useRequireMember } from "@/modules/auth/gate";

import { MAX_ATTACHMENTS, type ComposerAttachments } from "../attachments";
import { KnowledgePicker } from "./KnowledgePicker";

/** Paperclip menu of the composer (preview `wk-attach`): upload from computer, or add from knowledge. A visitor signs in
 *  first, then the menu opens (preview `chat-attach`). */
export function AttachMenu({ composer }: { composer: ComposerAttachments }) {
  const input = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState(false);
  const requireMember = useRequireMember();
  const t = useMessages(artifactsText).attach;
  return (
    <>
      <Dropdown isOpen={open} onOpenChange={(next) => (next ? requireMember(null, () => setOpen(true)) : setOpen(false))}>
        <Button isIconOnly size="sm" variant="ghost" className="button--muted" aria-label={t.attach}>
          <PaperclipIcon aria-hidden />
        </Button>
        <Dropdown.Popover placement="bottom start">
          <Dropdown.Menu
            aria-label={t.attach}
            onAction={(key) => {
              if (key === "upload") input.current?.click();
              else setPicking(true);
            }}
          >
            <Dropdown.Section>
              <Header>{t.addToMessage}</Header>
              <Dropdown.Item id="upload" textValue={t.upload}>
                <UploadIcon className="i" aria-hidden />
                <Label>{t.upload}</Label>
                <span className="t-xs muted ms-auto">{t.toMyFiles}</span>
              </Dropdown.Item>
              <Dropdown.Item id="knowledge" textValue={t.fromKnowledge}>
                <BookIcon className="i" aria-hidden />
                <Label>{t.fromKnowledge}</Label>
                <span className="t-xs muted ms-auto">{t.readInPlace}</span>
              </Dropdown.Item>
            </Dropdown.Section>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={t.chooseFiles}
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (files.length) composer.addFiles(files);
        }}
      />
      <KnowledgePicker
        isOpen={picking}
        onOpenChange={setPicking}
        title={t.pickerTitle}
        description={t.pickerDescription}
        exclude={composer.files.map((f) => resourceId(f.item)).filter(Boolean)}
        room={MAX_ATTACHMENTS - composer.count}
        roomFullText={t.messageFull(MAX_ATTACHMENTS)}
        onAdd={composer.addRefs}
      />
    </>
  );
}

/**
 * Drag and drop files onto the chat (preview `.chat-drop` + `.wk-drop`):
 * spread `dropProps` on the drop zone and render `overlay` inside it. A visitor signs in first, then the files attach.
 */
export function useFileDrop(composer: ComposerAttachments): {
  dropProps: { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void };
  overlay: ReactNode;
} {
  const [over, setOver] = useState(false);
  const requireMember = useRequireMember();
  const t = useMessages(artifactsText).attach;
  // Signing in re-renders the composer with the member's "My files": the files go to the composer as it is then.
  const latest = useRef(composer);
  latest.current = composer;
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  return {
    dropProps: {
      onDragOver: (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        if (!over) setOver(true);
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e) => {
        setOver(false);
        if (!hasFiles(e)) return;
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files);
        if (files.length) requireMember(null, () => latest.current.addFiles(files));
      },
    },
    overlay: over ? (
      <div className="wk-drop" aria-hidden="true">
        <UploadIcon className="i i-lg" />
        <span className="medium">{t.drop}</span>
        <span className="t-xs muted">{t.dropHint}</span>
      </div>
    ) : null,
  };
}

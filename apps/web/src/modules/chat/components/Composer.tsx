"use client";

import { Button, TextArea, Tooltip } from "@heroui/react";
import clsx from "clsx";
import { ArrowUp, Square } from "lucide-react";
import { memo, useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";

import { chatText } from "@/i18n/messages/chat";
import { useMessages } from "@/lib/i18n";
import { AttachMenu, AttachmentCard, type ComposerAttachments } from "@/modules/artifacts";

import type { ConversationScope } from "../api";
import { ScopePicker, useScope } from "./ScopePicker";

/** Drafts per place ("new" for New chat, "proj:<id>", a conversation id): they never leak between threads and survive
 *  navigation. Only the composer showing a draft reads it, so typing re-renders that composer and nothing else. */
const drafts = new Map<string, string>();
const draftListeners = new Set<() => void>();

function subscribeDrafts(listener: () => void) {
  draftListeners.add(listener);
  return () => void draftListeners.delete(listener);
}

export function getDraft(key: string): string {
  return drafts.get(key) ?? "";
}

/** Set a place's draft from anywhere (URL entry, a suggestion, clearing after send). */
export function setDraft(key: string, value: string) {
  if (getDraft(key) === value) return;
  drafts.set(key, value);
  for (const l of draftListeners) l();
}

/** A place's draft, re-rendering only the caller when it changes. */
export function useDraft(key: string): string {
  return useSyncExternalStore(subscribeDrafts, () => getDraft(key), () => "");
}

export interface ComposerProps {
  /** Whose draft this composer edits (see {@link setDraft}). */
  draftKey: string;
  attachments: ComposerAttachments;
  scope: ConversationScope;
  onScopeChange: (scope: ConversationScope) => void;
  /** Defaults to where the question goes (the scope's placeholder). */
  placeholder?: string;
  /** The trimmed question; the caller clears the draft once it is sent. */
  onSend: (message: string) => void;
  /** An answer is streaming in this place: the send button becomes Stop. */
  streaming?: boolean;
  onStop?: () => void;
  /** Work the last answer started is still being made: until something is typed, the send button stops it. */
  onStopWork?: () => void;
  /** The home composer (bigger). */
  lg?: boolean;
  autoFocus?: boolean;
  /** Chips before this message's own files: the file being edited, a project's documents. */
  chips?: ReactNode;
  /** Editing a file: the question goes to that file, not to a scope. */
  hideScope?: boolean;
}

/** Browsers that size a textarea to its text themselves (`field-sizing: content` in chat.css) need no measuring. */
const SIZES_ITSELF = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

/**
 * The message composer (preview `composerHtml`): chips row, the question,
 * then Attach · Search in · count · Send/Stop. Enter sends, Shift+Enter
 * breaks the line; it grows up to 220 px. The placeholder follows the scope.
 * Memoized and owning its draft: a page re-rendering, or an answer streaming above, never re-renders it, and typing
 * re-renders only it.
 */
export const Composer = memo(function Composer({ draftKey, attachments, scope, onScopeChange, placeholder, onSend, streaming, onStop, onStopWork, lg, autoFocus = true, chips, hideScope }: ComposerProps) {
  const t = useMessages(chatText);
  const input = useRef<HTMLTextAreaElement>(null);
  const draft = useDraft(draftKey);
  const canSend = !!draft.trim() && attachments.ready;
  const stop = streaming ? { label: t.composer.stop, run: onStop } : onStopWork && !draft.trim() ? { label: t.composer.stopQuiz, run: onStopWork } : null;
  const where = useScope(scope);
  const hint = placeholder ?? where.placeholder;

  useEffect(() => {
    const el = input.current;
    if (!el || SIZES_ITSELF) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [draft]);
  useEffect(() => {
    if (!autoFocus) return;
    const el = input.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);

  const send = () => {
    if (canSend && !streaming) onSend(draft.trim());
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  return (
    <div className={clsx("chat-composer", lg && "chat-composer--lg")} id="chat-composer">
      <div className="chat-composer__files" id="chat-files" hidden={!chips && !attachments.files.length}>
        {chips}
        {attachments.files.map((file, i) => (
          <AttachmentCard key={`${file.name}-${i}`} file={file} onRemove={() => attachments.remove(i)} />
        ))}
      </div>
      <TextArea
        ref={input}
        className="chat-composer__input"
        id="chat-input"
        rows={lg ? 2 : 1}
        placeholder={hint}
        aria-label={hint}
        value={draft}
        onChange={(e) => setDraft(draftKey, e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="chat-composer__bar">
        <AttachMenu composer={attachments} />
        {hideScope ? null : <ScopePicker scope={scope} onChange={onScopeChange} />}
        <span className="grow" />
        {attachments.files.length ? <span className="t-xs muted num chat-composer__count">{attachments.files.length}/5</span> : null}
        {stop ? (
          <Tooltip>
            <Button isIconOnly variant="tertiary" aria-label={stop.label} className="chat-composer__send" onPress={stop.run}>
              <Square className="i" aria-hidden />
            </Button>
            <Tooltip.Content>{stop.label}</Tooltip.Content>
          </Tooltip>
        ) : (
          <Tooltip>
            <Button isIconOnly variant="primary" aria-label={t.common.send} id="chat-send" className="chat-composer__send" isDisabled={!canSend} onPress={send}>
              <ArrowUp className="i" aria-hidden />
            </Button>
            <Tooltip.Content>{t.common.send}</Tooltip.Content>
          </Tooltip>
        )}
      </div>
    </div>
  );
});

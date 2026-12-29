"use client";

import { Skeleton } from "@heroui/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SectionTabs } from "@/components/ui/SectionTabs";
import { toast } from "@/components/ui/Toast";
import { chatText } from "@/i18n/messages/chat";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useComposerFiles, useFileDrop } from "@/modules/artifacts";
import { useRequireMember } from "@/modules/auth/gate";
import { copySample } from "@/modules/samples/api";

import { isDefaultMode, modeHref, modeKeyOf, setNewChatStart, shownMode, useNewChatStart, type AssistantMode } from "../newChat";
import { useModes } from "../queries";
import { sentFiles } from "../runtime";
import { useStartConversation } from "../useStartConversation";
import { getDraft, setDraft } from "../drafts";
import { Composer } from "./Composer";

/** The mode New chat shows (the address's while the server lists it, else the default), the list, and whether the list
 *  is still unknown. Null without a list: the conversation then takes the server's default. */
export function useChatMode(): { mode: AssistantMode | null; modes: readonly AssistantMode[]; pending: boolean } {
  const value = modeKeyOf(useSearchParams().get("mode"));
  const { modes, pending } = useModes();
  return { mode: shownMode(modes, value), modes, pending };
}

/** Puts the caret at the end of the composer's text, or around `pick` (a template's example, to be typed over). */
export function focusComposer(pick?: readonly [number, number]) {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLTextAreaElement>("#chat-input");
    if (!el) return;
    el.focus({ preventScroll: !!pick });
    el.setSelectionRange(pick?.[0] ?? el.value.length, pick?.[1] ?? el.value.length);
  });
}

/**
 * Starts a conversation in an assistant mode (New chat, `#chat-ask`: the product tour's first target; preview
 * `chat-modes.js`). The modes are the server's list (`WorkspaceAssistant.modes`), shown as underline tabs with their
 * titles while there is more than one; the mode lives in the address, and switching keeps the documents, Search in and
 * the typed text. Every mode has the one composer — attach, Search in, send — with the mode's placeholder; sending
 * creates the conversation in that mode and opens its thread. What waits under the box is the page's (ChatHome). The
 * whole box takes dropped files. A visitor writes freely; sending asks them to sign in first, then the question is sent
 * as written.
 */
export function NewChatBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const t = useMessages(chatText);
  const files = useComposerFiles("new");
  const { scope, project } = useNewChatStart();
  const { mode, modes, pending: modesPending } = useChatMode();
  const drop = useFileDrop(files);
  const { start, pending } = useStartConversation();
  const requireMember = useRequireMember();
  const { id: ws } = useWorkspace();
  const [copying, setCopying] = useState(false);

  /* A quick start's document left (their own file took its place, or it was removed): its request, if untouched, follows. */
  const sample = files.files.find((f) => f.sample)?.sample;
  const had = useRef(sample);
  useEffect(() => {
    const before = had.current;
    had.current = sample;
    if (before && !sample && getDraft("new") === before.prompt) setDraft("new", files.count ? before.own : "");
  }, [sample, files.count]);

  const send = async (question: string) => {
    if (!question || !files.ready || pending || copying) return;
    let sending = files.files;
    if (sample) {
      // Copied to My files only now that it is used.
      setCopying(true);
      try {
        const { sourceItem } = await copySample(ws, sample.id, false);
        sending = sending.map((f) => (f.sample ? { ...f, item: sourceItem, kind: "upload" } : f));
      } catch (error) {
        toast(errorMessage(error), { tone: "danger" });
        return;
      } finally {
        setCopying(false);
      }
    }
    const attached = sentFiles(sending);
    const ok = await start({ question, mode: mode?.key, scope, attachments: attached.flatMap((f) => (f.item ? [f.item] : [])), files: attached, project });
    if (!ok) return;
    setDraft("new", "");
    files.clear();
    setNewChatStart({ scope: {}, project: null });
  };

  return (
    <div className="chat-start chat-drop" id="chat-ask" {...drop.dropProps}>
      {drop.overlay}
      {modes.length > 1 && mode?.key ? (
        <SectionTabs
          className="chat-modes"
          label={t.home.modes}
          active={mode.key}
          keyboardActivation="manual"
          items={modes.flatMap((m) => (m.key ? [{ id: m.key, label: m.title || m.key }] : []))}
          onChange={(key) => {
            if (key === mode.key) return;
            /* The documents, Search in and the text stay where they are (the store and the draft); only the mode moves. */
            if (sample && getDraft("new") === sample.prompt) files.clear(); // another mode's quick start stays behind
            window.history.pushState(null, "", modeHref(isDefaultMode(modes, key) ? null : key));
            focusComposer();
          }}
        />
      ) : modesPending ? (
        /* The list isn't known yet (no copy kept with the workspace context): the tabs' row is held. */
        <Skeleton className="chat-modes chat-modes--skel" aria-hidden />
      ) : null}
      <Composer
        lg
        draftKey="new"
        attachments={files}
        scope={scope}
        onScopeChange={(next) => setNewChatStart({ scope: next })}
        placeholder={mode?.placeholder || undefined}
        autoFocus={autoFocus}
        onSend={(question) => requireMember("ask", () => void send(question))}
      />
    </div>
  );
}

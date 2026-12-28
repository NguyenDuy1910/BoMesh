"use client";

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import { CircleCheck, FileText, List, Sparkles, Table2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { SectionTabs } from "@/components/ui/SectionTabs";
import { Tip } from "@/components/ui/Tip";
import { chatText } from "@/i18n/messages/chat";
import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useComposerFiles, useFileDrop } from "@/modules/artifacts";
import { useRequireMember } from "@/modules/auth/gate";
import { useMemberHome } from "@/modules/member-home/queries";

import { isDefaultMode, modeForKind, modeHref, modeKeyOf, setNewChatStart, shownMode, useNewChatStart, type AssistantMode } from "../newChat";
import { useAssistant, useModes } from "../queries";
import { sentFiles } from "../runtime";
import { useStartConversation } from "../useStartConversation";
import { Composer, setDraft } from "./Composer";

/** The mode New chat shows (the address's while the server lists it, else the default), the list, and whether the list
 *  is still unknown. Null without a list (a visitor): the conversation then takes the server's default. */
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
 * creates the conversation in that mode and opens its thread. A mode without templates keeps Ask's suggestions row
 * under the composer; a mode with templates has its quick starts there instead (ChatHome). The whole box takes dropped
 * files. A visitor writes freely; sending asks them to sign in first, then the question is sent as written.
 */
export function NewChatBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const t = useMessages(chatText);
  const { visitor } = useWorkspace();
  const files = useComposerFiles("new");
  const { scope, project } = useNewChatStart();
  const { mode, modes, pending: modesPending } = useChatMode();
  const drop = useFileDrop(files);
  const { start, pending } = useStartConversation();
  const requireMember = useRequireMember();

  const send = async (question: string) => {
    if (!question || !files.ready || pending) return;
    const ok = await start({ question, mode: mode?.key, scope, attachments: files.attachments, files: sentFiles(files.files), project });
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
            window.history.pushState(null, "", modeHref(isDefaultMode(modes, key) ? null : key));
            focusComposer();
          }}
        />
      ) : modesPending && !visitor ? (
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
      {mode?.templateKind ? null : (
        <Suggestions
          attached={files.attachments.length + files.files.length > 0}
          quizMode={!!modeForKind(modes, "QUIZ")}
          onPrompt={(prompt) => {
            setDraft("new", prompt);
            focusComposer();
          }}
        />
      )}
    </div>
  );
}

/** What a question can ask for (preview `INTENTS`). Quiz me is left out while a mode makes quizzes (it does that job,
 * as a work item); Create a file while the assistant may not create files. */
const INTENTS = [
  { id: "summary", icon: List },
  { id: "compare", icon: Table2 },
  { id: "quiz", icon: CircleCheck },
  { id: "file", icon: FileText },
] as const;

/** The suggestions row while it is held: a few placeholder labels on its one line. */
const HELD_PILLS = [104, 96, 120] as const;

/**
 * One suggestion area under the composer, as short labels (preview `suggestions`): what a question can ask for
 * (INTENTS), then the starter prompts for your role (a visitor: the assistant's every-role starters), six at most.
 * Either fills the box without sending — an intent as a sentence to finish, or a whole one about the attached documents —
 * and its full prompt shows on hover. Until what decides the row is known (your role's starters, the assistant) its line
 * holds placeholder labels, then the whole row fades in, so no label moves sideways as others arrive.
 */
function Suggestions({ attached, quizMode, onPrompt }: { attached: boolean; quizMode: boolean; onPrompt: (prompt: string) => void }) {
  const t = useMessages(chatText);
  const { visitor } = useWorkspace();
  const home = useMemberHome();
  const assistant = useAssistant();

  const pending = (!visitor && home.isPending) || assistant.isPending;
  const arrived = useAppear(pending);
  if (pending)
    return (
      <div className="chat-starters" aria-hidden>
        {HELD_PILLS.map((width, i) => (
          <Skeleton key={i} className="chat-starter--skel" style={{ width }} />
        ))}
      </div>
    );

  const fileWork = assistant.data?.capabilities?.fileWork === true;
  const intents = INTENTS.filter((x) => (x.id !== "quiz" || !quizMode) && (x.id !== "file" || fileWork));
  const prompts: readonly { title?: string; prompt?: string }[] = (visitor ? assistant.data?.starterPrompts : home.data?.starterPrompts) ?? [];
  const starters = prompts.filter((s) => s.prompt?.trim()).slice(0, 6 - intents.length);
  return (
    <div className={clsx("chat-starters", arrived)} id="chat-starters" role="group" aria-label={t.home.suggested}>
      {intents.map(({ id, icon: Icon }) => {
        const it = t.home.intents[id];
        const prompt = attached ? it.attached : it.open;
        return (
          <Pill key={id} tip={prompt.trim()} onClick={() => onPrompt(prompt)}>
            <Icon className="i i-sm" aria-hidden />
            <span className="truncate">{it.label}</span>
          </Pill>
        );
      })}
      {starters.map((s, i) => (
        <Pill key={`${s.title}-${i}`} tip={s.title ? s.prompt : undefined} onClick={() => onPrompt(s.prompt!.trim())}>
          <Sparkles className="i i-sm" aria-hidden />
          <span className="truncate" translate="no">
            {s.title || s.prompt}
          </span>
        </Pill>
      ))}
    </div>
  );
}

function Pill({ tip, onClick, children }: { tip?: string; onClick: () => void; children: ReactNode }) {
  const button = (
    <button type="button" className="chat-starter" onClick={onClick}>
      {children}
    </button>
  );
  return tip ? <Tip content={tip}>{button}</Tip> : button;
}

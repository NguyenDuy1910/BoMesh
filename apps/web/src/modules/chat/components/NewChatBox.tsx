"use client";

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useSyncExternalStore, type ReactNode } from "react";

import { Tip } from "@/components/ui/Tip";
import { chatText } from "@/i18n/messages/chat";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useComposerFiles, useFileDrop } from "@/modules/artifacts";
import { useRequireMember } from "@/modules/auth/gate";
import { useMemberHome } from "@/modules/member-home/queries";
import { useMySpaces } from "@/modules/spaces";
import { newWorkHref, workflowsFor } from "@/modules/work/kinds";

import type { ConversationScope } from "../api";
import { useAssistant } from "../queries";
import { sentFiles } from "../runtime";
import { useStartConversation } from "../useStartConversation";
import { Composer, setDraft } from "./Composer";
import { useScope } from "./ScopePicker";

/* The new-chat composer's scope and project survive navigation like its draft (preview `composer('new')`). */
interface NewChatStart {
  scope: ConversationScope;
  project: string | null;
}
let newChatStart: NewChatStart = { scope: {}, project: null };
const listeners = new Set<() => void>();

/** Sets the new-chat composer's scope and project (URL entry on `/chat`). */
export function setNewChatStart(next: Partial<NewChatStart>) {
  newChatStart = { ...newChatStart, ...next };
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useNewChatStart(): NewChatStart {
  return useSyncExternalStore(subscribe, () => newChatStart, () => newChatStart);
}

/** Puts the caret at the end of the composer's text. */
export function focusComposer() {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLTextAreaElement>("#chat-input");
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

/**
 * Starts a conversation (New chat, `#chat-ask`: the product tour's first target): the large composer with its scope and
 * attachments, a drop zone for files, then one row of suggestions. Sending creates the conversation and opens its thread.
 * A visitor writes freely; sending asks them to sign in first, then the question is sent as written.
 */
export function NewChatBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const files = useComposerFiles("new");
  const drop = useFileDrop(files);
  const { scope, project } = useNewChatStart();
  const { start, pending } = useStartConversation();
  const requireMember = useRequireMember();

  const send = async (question: string) => {
    if (!question || !files.ready || pending) return;
    const ok = await start({ question, scope, attachments: files.attachments, files: sentFiles(files.files), project });
    if (!ok) return;
    setDraft("new", "");
    files.clear();
    setNewChatStart({ scope: {}, project: null });
  };

  return (
    <div className="chat-start chat-drop" id="chat-ask" {...drop.dropProps}>
      {drop.overlay}
      <Composer
        lg
        draftKey="new"
        attachments={files}
        scope={scope}
        onScopeChange={(next) => setNewChatStart({ scope: next })}
        autoFocus={autoFocus}
        onSend={(question) => requireMember("ask", () => void send(question))}
      />
      <Suggestions
        scope={scope}
        onPrompt={(prompt) => {
          setDraft("new", prompt);
          focusComposer();
        }}
      />
    </div>
  );
}

/**
 * One suggestion area under the composer, as short labels (preview `suggestions`): a chosen space (or one collection that a
 * space of yours has among its materials) with AI workflows shows its workflows; otherwise the starter prompts for your role
 * (a visitor: the assistant's every-role starters).
 * A starter fills the box without sending; its full prompt shows on hover.
 */
function Suggestions({ scope, onPrompt }: { scope: ConversationScope; onPrompt: (prompt: string) => void }) {
  const t = useMessages(chatText);
  const { settings, hasModule, visitor } = useWorkspace();
  const where = useScope(scope);
  const spaces = useMySpaces();
  const home = useMemberHome();
  const assistant = useAssistant();
  const router = useRouter();

  const one = where.chosen.length === 1 ? where.chosen[0]?.name : undefined;
  const scopeSpace = where.space ?? (one ? ((spaces.data ?? []).find((s) => s.callerRole && s.collections?.includes(one)) ?? null) : null);
  const workflows = hasModule("work") && settings && scopeSpace ? workflowsFor(settings, scopeSpace).slice(0, 3) : [];

  if (workflows.length && scopeSpace)
    return (
      <div className="chat-starters" id="chat-starters" role="group" aria-label={t.home.startWork({ name: scopeSpace.displayName })}>
        {workflows.map((w) => (
          <Pill key={w.id} tip={w.desc} onClick={() => router.push(newWorkHref({ workflow: w.id, space: scopeSpace.name }))}>
            <w.icon className="i i-sm" aria-hidden />
            <span className="truncate">{w.label}</span>
          </Pill>
        ))}
      </div>
    );

  const prompts: readonly { title?: string; prompt?: string }[] = (visitor ? assistant.data?.starterPrompts : home.data?.starterPrompts) ?? [];
  const starters = prompts.filter((s) => s.prompt?.trim()).slice(0, 4);
  if (!starters.length) return null;
  return (
    <div className="chat-starters" id="chat-starters" role="group" aria-label={t.home.suggested}>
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

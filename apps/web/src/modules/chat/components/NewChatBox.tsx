"use client";

import { CircleCheck, FileText, List, MessageSquare, Sparkles, Table2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, type ReactNode } from "react";

import { SectionTabs } from "@/components/ui/SectionTabs";
import { Tip } from "@/components/ui/Tip";
import { chatText } from "@/i18n/messages/chat";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { MAX_ATTACHMENTS, useComposerFiles, useFileDrop, type ComposerAttachments } from "@/modules/artifacts";
import { useRequireMember } from "@/modules/auth/gate";
import { useMemberHome } from "@/modules/member-home/queries";
import { useMySpaces } from "@/modules/spaces";
import { newWorkHref, workflowsFor } from "@/modules/work/kinds";

import type { ConversationScope } from "../api";
import { openAsk, setNewChatStart, useNewChatStart, type ChatMode } from "../newChat";
import { useAssistant } from "../queries";
import { sentFiles } from "../runtime";
import { useStartConversation } from "../useStartConversation";
import { Composer, setDraft } from "./Composer";
import { PracticeBox } from "./PracticeBox";
import { useScope } from "./ScopePicker";

/** Practice is offered while the Work module and its QUIZ workflow are on (Settings › Workspace setup). */
function usePracticeOn(): boolean {
  const { hasModule, settings } = useWorkspace();
  return hasModule("work") && workflowsFor(settings).some((w) => w.id === "QUIZ");
}

/** The mode New chat shows: Practice falls back to Ask while it isn't offered. */
export function useChatMode(): ChatMode {
  const { mode } = useNewChatStart();
  const practiceOn = usePracticeOn();
  return mode === "practice" && practiceOn ? "practice" : "ask";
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
 * Starts a conversation or a quiz (New chat, `#chat-ask`: the product tour's first target). The mode selector (underline
 * tabs, shown while Practice is offered) switches the box between Ask and Practice; both keep the same documents and typed
 * text. Ask: the large composer with its scope and attachments, then one row of suggestions; sending creates the
 * conversation and opens its thread. Practice: `PracticeBox`. The whole box takes dropped files. A visitor writes freely;
 * sending asks them to sign in first, then the question is sent as written.
 */
export function NewChatBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const tt = useMessages(chatText);
  const t = tt.modes;
  const composerFiles = useComposerFiles("new");
  const { scope, project, practice, leftOut } = useNewChatStart();
  const mode = useChatMode();
  const practiceOn = usePracticeOn();
  /* Practice counts documents, not a message's files: adding past the limit says so in its words (preview `tooMany`). */
  const full = tt.practice.tooMany(MAX_ATTACHMENTS);
  const practiceFiles = useMemo<ComposerAttachments>(
    () => ({ ...composerFiles, addFiles: (list) => composerFiles.addFiles(list, { fullText: full }) }),
    [composerFiles, full],
  );
  const files = mode === "practice" ? practiceFiles : composerFiles;
  const drop = useFileDrop(files);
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
      {practiceOn ? (
        <SectionTabs
          className="chat-modes"
          label={t.label}
          active={mode}
          keyboardActivation="manual"
          items={[
            { id: "ask", label: t.ask, icon: MessageSquare },
            { id: "practice", label: t.practice, icon: CircleCheck },
          ]}
          onChange={(id) => {
            setNewChatStart({ mode: id as ChatMode });
            focusComposer();
          }}
        />
      ) : null}
      {mode === "practice" ? (
        <PracticeBox
          files={files}
          options={practice}
          onOptions={(next) => setNewChatStart({ practice: { ...practice, ...next } })}
          leftOut={leftOut}
          onCreated={openAsk}
          autoFocus={autoFocus}
        />
      ) : (
        <>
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
            attached={files.attachments.length + files.files.length > 0}
            practiceOn={practiceOn}
            onPrompt={(prompt) => {
              setDraft("new", prompt);
              focusComposer();
            }}
          />
        </>
      )}
    </div>
  );
}

/** What a question can ask for (preview `INTENTS`). Quiz me is left out while Practice is offered (its tab does that job,
 * as a work item); Create a file while the assistant may not create files. */
const INTENTS = [
  { id: "summary", icon: List },
  { id: "compare", icon: Table2 },
  { id: "quiz", icon: CircleCheck },
  { id: "file", icon: FileText },
] as const;

/**
 * One suggestion area under the composer, as short labels (preview `suggestions`): a chosen space (or one collection that a
 * space of yours has among its materials) with AI workflows shows its workflows; otherwise what a question can ask for
 * (INTENTS), then the starter prompts for your role (a visitor: the assistant's every-role starters), six at most.
 * Either fills the box without sending — an intent as a sentence to finish, or a whole one about the attached documents —
 * and its full prompt shows on hover.
 */
function Suggestions({
  scope,
  attached,
  practiceOn,
  onPrompt,
}: {
  scope: ConversationScope;
  attached: boolean;
  practiceOn: boolean;
  onPrompt: (prompt: string) => void;
}) {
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

  const fileWork = assistant.data?.capabilities?.fileWork === true;
  const intents = INTENTS.filter((x) => (x.id !== "quiz" || !practiceOn) && (x.id !== "file" || fileWork));
  const prompts: readonly { title?: string; prompt?: string }[] = (visitor ? assistant.data?.starterPrompts : home.data?.starterPrompts) ?? [];
  const starters = prompts.filter((s) => s.prompt?.trim()).slice(0, 6 - intents.length);
  return (
    <div className="chat-starters" id="chat-starters" role="group" aria-label={t.home.suggested}>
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

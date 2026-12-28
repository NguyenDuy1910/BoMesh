"use client";

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import { MessageCircle } from "lucide-react";
import { useId } from "react";

import { chatText } from "@/i18n/messages/chat";
import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { templateIcon, templateTone, toneClass } from "@/modules/templates";

import { exampleQuestions, type AssistantMode } from "../newChat";
import { useAssistant } from "../queries";
import { setDraft } from "./Composer";
import { focusComposer } from "./NewChatBox";

const PLACEHOLDERS = 6;

/**
 * What to ask, under the composer of a mode without templates (preview `chat-examples.js` `questions(mode)`): compact
 * cards — an icon in a tint, what the question does, the whole question. The words come with the assistant (the
 * workspace's starters for the caller, else the mode's examples), so no document is read to show them. A card fills the
 * composer with its question; it never sends. Same-size placeholders only while no assistant is known yet (it is kept
 * with the workspace context); nothing when there is none.
 */
export function ExampleQuestions({ mode }: { mode: AssistantMode | null }) {
  const t = useMessages(chatText).home;
  const { member } = useWorkspace();
  const assistant = useAssistant();
  const headingId = useId();
  const arrived = useAppear(assistant.isPending);
  const questions = exampleQuestions(assistant.data?.starterPrompts, member?.roles, mode);
  if (!assistant.isPending && !questions.length) return null;
  return (
    <section className="ask-examples" aria-labelledby={headingId} aria-busy={assistant.isPending || undefined}>
      <h2 className="tpl-strip__title" id={headingId}>
        {t.exampleQuestions}
      </h2>
      <div className={clsx("ask-examples__grid", arrived)}>
        {assistant.isPending
          ? Array.from({ length: PLACEHOLDERS }, (_, i) => <Skeleton key={i} className="ask-example ask-example--skel" />)
          : questions.map((q, i) => {
              const Icon = templateIcon(q.icon, MessageCircle);
              return (
                <button
                  key={q.prompt}
                  type="button"
                  className="ask-example"
                  translate="no"
                  onClick={() => {
                    setDraft("new", q.prompt);
                    focusComposer();
                  }}
                >
                  <span className="ask-example__head">
                    <span className={clsx("ask-example__icon", toneClass(templateTone(q.tone, i)))} aria-hidden>
                      <Icon className="i i-sm" />
                    </span>
                    <span className="ask-example__title">{q.title || q.prompt}</span>
                  </span>
                  {q.title ? <span className="ask-example__text">{q.prompt}</span> : null}
                </button>
              );
            })}
      </div>
    </section>
  );
}

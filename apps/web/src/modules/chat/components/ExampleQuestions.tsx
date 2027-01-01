"use client";

import { chatText } from "@/i18n/messages/chat";
import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { setDraft } from "../drafts";
import { exampleQuestions, type AssistantMode } from "../newChat";
import { useAssistant } from "../queries";
import { focusComposer } from "./NewChatBox";
import { StartLines } from "./StartLines";

const PLACEHOLDERS = 4;

/**
 * What to ask, under the composer of a mode without templates (preview `chat-examples.js` `questions(mode)`). The words
 * come with the assistant (the workspace's starters for the caller, else the mode's examples), so no document is read to
 * show them. A line fills the composer with its question; it never sends. Placeholders only while no assistant is known yet
 * (it is kept with the workspace context); nothing when there is none.
 */
export function ExampleQuestions({ mode }: { mode: AssistantMode | null }) {
  const t = useMessages(chatText).home;
  const { member } = useWorkspace();
  const assistant = useAssistant();
  const arrived = useAppear(assistant.isPending);
  const questions = exampleQuestions(assistant.data?.starterPrompts, member?.roles, mode);
  if (!assistant.isPending && !questions.length) return null;
  return (
    <StartLines
      title={t.exampleQuestions}
      className={arrived}
      pending={assistant.isPending ? PLACEHOLDERS : undefined}
      lines={questions.map((text) => ({
        id: text,
        text,
        onPress: () => {
          setDraft("new", text);
          focusComposer();
        },
      }))}
    />
  );
}

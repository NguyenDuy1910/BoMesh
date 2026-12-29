"use client";

import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useShowWorkSteps } from "@/components/shell/preferences";
import { IconButton } from "@/components/ui/IconButton";
import { ChevronRightIcon, ExpandIcon, RetryIcon, XIcon } from "@/components/ui/icons";
import { SelectionToolbar } from "@/components/ui/SelectionToolbar";
import { toast } from "@/components/ui/Toast";
import { chatText } from "@/i18n/messages/chat";
import { useMessages as useCatalogMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { invalidateArtifact, useComposerFiles } from "@/modules/artifacts";

import { chatKeys, type ConversationScope, type Message } from "../api";
import { openAnswerCitation, openFoundSource } from "../open";
import { useMessages } from "../queries";
import { dismissTurn, sendTurn, sentFiles, stopTurn, useLiveShape, useStreamingConversation, type SentFile } from "../runtime";
import { buildThread, RETRY_MODIFIER, type AnswerView, type ThreadRow } from "../thread";
import type { AnswerMarker, FoundSource } from "../turn";
import { useStartConversation } from "../useStartConversation";
import { setDraft } from "../drafts";
import { Composer } from "./Composer";
import { focusComposer } from "./NewChatBox";
import { quotePassage } from "./quotePassage";
import { ThreadAnswer, UserMessage, type RetryMode } from "./ThreadMessages";

const NO_SCOPE: ConversationScope = {};
const noop = () => {};
/** Wider/narrower survives closing the panel and moving to another page. */
let widePanel = false;

export interface AskPanelProps {
  /** The panel's title and its box's hint when it goes on in a conversation that already exists (the one that made
   *  this page's work) instead of asking about the page. */
  going?: { title: string; hint: string };
  /** What was asked from the page: sent as soon as it arrives; empty: the person writes the question. `n` tells one ask from the next. */
  ask: { text: string; n: number };
  /** Documents every question here reads (attached to each): with any, the conversation searches only them, else the space. */
  docs: readonly string[];
  space?: string | null;
  /** The box's placeholder until the first question. */
  placeholder?: string;
  /** The conversation this page already asks in; null until the first question starts one. */
  conversation: string | null;
  onConversation: (id: string | null) => void;
  onClose: () => void;
}

/**
 * Asking beside the page it is about (preview `askPanel`, `.quiz-ask`): a real conversation in a side panel, so the page
 * stays where it is — nothing in the panel's header leaves it. The first question starts the conversation (listed in
 * Recent like any other, where copying, feedback and rewriting are); every later ask and follow-up goes on in it. With
 * `going` it is the conversation that made the page's work: a change asked for there is read by the page as it lands. The
 * panel widens in place for a long answer. Escape or × closes it; the conversation stays.
 */
export function AskPanel({ going, ask, docs, space, placeholder, conversation, onConversation, onClose }: AskPanelProps) {
  const t = useCatalogMessages(chatText);
  const { id: ws } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const showSteps = useShowWorkSteps();
  const { start } = useStartConversation();
  const [wide, setWide] = useState(widePanel);
  /** The composer's place until there is a conversation to keep its draft and files. */
  const place = conversation ?? "ask";
  const files = useComposerFiles(place);
  const messages = useMessages(conversation ?? undefined);
  const live = useLiveShape(conversation ?? undefined);
  const streamingIn = useStreamingConversation();
  const busy = !!streamingIn;
  const turns = useMemo(() => buildThread(messages.data ?? [], live), [messages.data, live]);

  const send = async (input: { message: string; attachments?: string[]; files?: SentFile[]; replaceFromMessage?: string }): Promise<boolean> => {
    const attachments = [...new Set([...docs, ...(input.attachments ?? [])])];
    if (!conversation)
      return start({
        question: input.message,
        scope: docs.length ? { documents: [...docs] } : space ? { spaces: [space] } : NO_SCOPE,
        attachments,
        files: input.files,
        open: (id) => {
          onConversation(id);
          if (!id) setDraft("ask", input.message);
        },
      });
    if (streamingIn) {
      toast(streamingIn === conversation ? t.thread.waitForThis : t.thread.waitForOther, { tone: "accent" });
      return false;
    }
    dismissTurn(conversation);
    return sendTurn(queryClient, {
      workspace: ws,
      conversation,
      ...input,
      attachments,
      /* As in the thread: a turn may change work an earlier answer made without naming it, so every work of the
         conversation is read again — the page beside this panel shows it change. */
      onSettled: (turn) => {
        const stored = queryClient.getQueryData<Message[]>(chatKeys.messages(ws, conversation)) ?? [];
        for (const a of new Set([...turn.artifacts, ...stored.flatMap((m) => m.artifacts ?? [])])) void invalidateArtifact(queryClient, ws, a);
      },
    });
  };

  /* An ask from the page goes out once; one that can't yet (another answer is being written) waits in the box. */
  const asked = useRef(0);
  useEffect(() => {
    if (asked.current === ask.n) return;
    asked.current = ask.n;
    if (!ask.text) return focusComposer();
    void send({ message: ask.text }).then((sent) => {
      if (!sent) setDraft(place, ask.text);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per ask, with the state it arrives in
  }, [ask.n]);

  const sendDraft = async (message: string) => {
    if (!message || !files.ready) return;
    if (!(await send({ message, attachments: files.attachments, files: sentFiles(files.files) }))) return;
    setDraft(place, "");
    files.clear();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=dialog], [role=menu], [role=listbox]")) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  /* A new question goes to the top and its answer grows below it, as in the thread. */
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    const question = [...(el?.querySelectorAll<HTMLElement>(".chat-msg--user") ?? [])].at(-1);
    if (el && question) el.scrollTop += question.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
  }, [turns.length]);

  const id = conversation ?? "";
  const last = turns.at(-1)?.rows.at(-1);
  const renderRow = (row: ThreadRow) => {
    if (row.kind === "user")
      return <UserMessage key={row.key} id={row.key} text={row.text} files={row.files} canEdit={false} editing={false} onEdit={noop} onCancel={noop} onSave={noop} />;
    if (row.kind === "unanswered")
      return (
        <div key={row.key} className="chat-stopped">
          <span>{t.thread.unanswered}</span>
          <Button variant="ghost" size="sm" isDisabled={busy} onPress={() => void send({ message: row.text, replaceFromMessage: row.question })}>
            <RetryIcon className="i" aria-hidden />
            {t.thread.answerNow}
          </Button>
        </div>
      );
    const shared = {
      title: t.ask.title,
      showSteps,
      busy,
      scoped: false,
      activeCite: null,
      activeArtifact: null,
      latest: row === last,
      onCite: (n: number, answer: AnswerView, marker?: AnswerMarker) => openAnswerCitation(answer.sources, n, id, marker),
      onOpenArtifact: () => router.push(`/chat/${id}`),
      onRetry: (answer: AnswerView, mode: RetryMode) =>
        void send({ message: answer.questionText + (mode === "detail" || mode === "shorter" ? RETRY_MODIFIER[mode] : ""), replaceFromMessage: answer.question }),
      onFeedback: noop,
      onFeedbackComment: noop,
      onOpenSource: (source: FoundSource) => openFoundSource(source, id),
    };
    if (row.kind === "live") return <ThreadAnswer key={row.key} conversation={id} question={row.question} {...shared} />;
    return <ThreadAnswer key={row.answer.key} answer={row.answer} {...shared} />;
  };

  return (
    <aside className={clsx("split__panel ask-panel", wide && "split__panel--wide")} aria-labelledby="ask-panel-h">
      <header className="panel__header">
        <h2 className="panel__title" id="ask-panel-h">
          {going?.title ?? t.ask.title}
        </h2>
        <IconButton
          icon={wide ? ChevronRightIcon : ExpandIcon}
          tip={wide ? t.ask.narrower : t.ask.wider}
          size="sm"
          className="ask-panel__wide"
          onPress={() => {
            widePanel = !wide;
            setWide(!wide);
          }}
        />
        <IconButton icon={XIcon} tip={t.ask.close} size="sm" onPress={onClose} />
      </header>
      <div className="chat-scroll" ref={scroller}>
        <div className="chat-thread">
          {turns.map((turn, i) => (
            <div key={turn.key} className={clsx("chat-turn", i === turns.length - 1 && "is-pinned")}>
              {turn.rows.map(renderRow)}
            </div>
          ))}
        </div>
      </div>
      <div className="chat-dock">
        <Composer
          key={place}
          draftKey={place}
          attachments={files}
          scope={NO_SCOPE}
          onScopeChange={noop}
          hideScope
          placeholder={going?.hint ?? (conversation ? t.thread.followUp : (placeholder ?? t.thread.followUp))}
          onSend={(message) => void sendDraft(message)}
          streaming={!!conversation && streamingIn === conversation}
          onStop={() => conversation && stopTurn(conversation)}
        />
      </div>
      <SelectionToolbar within=".ask-panel .chat-answer, .ask-panel .chat-bubble" onAsk={(passage) => quotePassage(place, passage)} />
    </aside>
  );
}

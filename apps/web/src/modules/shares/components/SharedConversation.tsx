"use client";

import { Focusable, Tooltip } from "@heroui/react";
import { useMemo, type ReactNode } from "react";

import { Callout } from "@/components/ui/Callout";
import { FileBlankIcon, LockIcon } from "@/components/ui/icons";
import { sharesText } from "@/i18n/messages/shares";
import type { Schema } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { AnswerMarkdown, type AnswerMarkdownProps } from "@/modules/chat/components/AnswerMarkdown";

type SharedMessage = Schema<"SharedMessage">;

/** A `[n]` that opens nothing: its tooltip names the source. */
const renderCite: AnswerMarkdownProps["renderCite"] = (n, source, label) => (
  <Tooltip>
    <Focusable>
      <span className="cite cite--static" role="img" aria-label={label} tabIndex={0}>
        {n}
      </span>
    </Focusable>
    <Tooltip.Content>{source.title}</Tooltip.Content>
  </Tooltip>
);

/** A document or file by its name: never a link, whoever reads it may have no account. */
function Named({ lead, name }: { lead: ReactNode; name: string }) {
  return (
    <li className="chat-source chat-source--static">
      {lead}
      <span className="truncate" translate="no">
        {name}
      </span>
    </li>
  );
}

/**
 * A conversation behind a public or invited link (preview `conversationHtml`): the questions as bubbles, the answers as
 * written with the same Markdown as a thread, each with its sources by name. An answer that rests on restricted documents
 * comes back withheld and says so. Nothing here acts: no composer, copy, feedback or files — except in a sample, whose
 * document stands beside the answer: its markers and sources lead there (`onCite`, the source's number).
 */
export function SharedConversation({ messages, onCite }: { messages: readonly SharedMessage[]; onCite?: (n: number) => void }) {
  const t = useMessages(sharesText).page;
  return (
    <div className="chat-thread">
      {messages.map((m, i) =>
        m.role === "USER" ? (
          <div key={i} className="chat-msg chat-msg--user">
            <div className="chat-user">
              {m.files?.length ? (
                <ul className="chat-user__files">
                  {m.files.map((name, k) => (
                    <Named key={k} lead={<FileBlankIcon className="i i-sm" aria-hidden />} name={name} />
                  ))}
                </ul>
              ) : null}
              <div className="chat-bubble" translate="no">
                {m.text}
              </div>
            </div>
          </div>
        ) : m.available === false ? (
          <div key={i} className="chat-msg chat-msg--ai">
            <Callout icon={LockIcon} title={t.answerWithheld} />
          </div>
        ) : (
          <SharedAnswer key={i} message={m} onCite={onCite} />
        ),
      )}
    </div>
  );
}

function SharedAnswer({ message: m, onCite }: { message: SharedMessage; onCite?: (n: number) => void }) {
  const t = useMessages(sharesText).page;
  const sources = useMemo(
    () => (m.sources ?? []).flatMap(({ number: n, displayName: title }) => (n && title ? [{ n, title, item: "", references: [], available: true }] : [])),
    [m.sources],
  );
  return (
    <div className="chat-msg chat-msg--ai">
      <AnswerMarkdown text={m.text ?? ""} sources={sources} onCite={onCite} renderCite={onCite ? undefined : renderCite} />
      {sources.length ? (
        <ul className="chat-sources" aria-label={t.sources}>
          {sources.map((s) => {
            const lead = (
              <span className="chat-source__ns">
                <span className="chat-source__n">{s.n}</span>
              </span>
            );
            return onCite ? (
              <li key={s.n} className="contents">
                <button type="button" className="chat-source" onClick={() => onCite(s.n)}>
                  {lead}
                  <span className="truncate" translate="no">
                    {s.title}
                  </span>
                </button>
              </li>
            ) : (
              <Named key={s.n} lead={lead} name={s.title} />
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

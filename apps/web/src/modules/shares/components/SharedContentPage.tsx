"use client";

import { useEffect } from "react";

import { LinkButton } from "@/components/ui";
import { EyeIcon, LayersIcon } from "@/components/ui/icons";
import { sharesText } from "@/i18n/messages/shares";
import { fmtDateTime } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { openLinkSignIn } from "@/modules/auth/gate";

import type { SharedContent } from "../api";
import { SharedConversation } from "./SharedConversation";
import { SharedDocument } from "./SharedDocument";
import { SharedQuiz } from "./SharedQuiz";

/**
 * What a public or invited link shows, at its own address (preview `sharedPage`): a light header and the content, without
 * the app around it. It needs no session and no workspace, and asks for neither: everything it reads is `shares:read` and
 * `shares:readFile`. The scroller carries the ID the quiz paper and the PDF pages scroll by (`#work-scroll`).
 */
export function SharedContentPage({ token, viewer, content }: { token: string; viewer: string; content: SharedContent }) {
  const { page: t, landing, invite } = useMessages(sharesText);
  const { conversation, quiz, displayName: title = "" } = content;

  useEffect(() => {
    if (title) document.title = `${title} · BoMesh`;
  }, [title]);

  return (
    <div className={quiz ? "sh-view sh-view--quiz" : "sh-view"} id="work-scroll">
      <header className="sh-head">
        <span className="brand__mark" role="img" aria-label="BoMesh">
          <LayersIcon className="i i-sm" aria-hidden />
        </span>
        <div className="sh-head__text">
          <h1 className="sh-head__title" translate="no">
            {title}
          </h1>
          <p className="sh-head__meta">{t.by({ name: content.sharedBy || invite.someone, time: fmtDateTime(content.contentTime) })}</p>
        </div>
        {viewer ? null : <LinkButton onPress={openLinkSignIn}>{landing.signIn}</LinkButton>}
      </header>
      <main className="sh-main">
        {content.own ? (
          <p className="sh-note">
            <EyeIcon className="i i-sm" aria-hidden />
            <span>{t.own}</span>
          </p>
        ) : null}
        {conversation ? <SharedConversation messages={conversation.messages ?? []} /> : quiz ? <SharedQuiz quiz={quiz} /> : <SharedDocument token={token} viewer={viewer} content={content} />}
      </main>
    </div>
  );
}

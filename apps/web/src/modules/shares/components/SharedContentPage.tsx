"use client";

import { buttonVariants } from "@heroui/react";
import NextLink from "next/link";
import { useEffect, useState } from "react";

import { EyeIcon } from "@/components/ui/icons";
import { sharesText } from "@/i18n/messages/shares";
import { fmtDateTime } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { LANDING_PATH } from "@/lib/navigation";
import { BrandLink } from "@/modules/auth/components/AuthLayout";
import { modeHref } from "@/modules/chat/newChat";

import type { SharedContent } from "../api";
import { SharedConversation } from "./SharedConversation";
import { SharedDocument } from "./SharedDocument";
import { SharedQuiz } from "./SharedQuiz";

/**
 * What a public or invited link shows, at its own address (preview `sharedPage`): a light header and the content, without
 * the app around it. It needs no session and no workspace, and asks for neither: everything it reads is `shares:read` and
 * `shares:readFile`. It leads into BoMesh all the same: the brand and the button beside it, and after the content an
 * invitation to do the same with one's own ({@link Try}). The scroller carries the ID the quiz paper and the PDF pages scroll by (`#work-scroll`).
 */
export function SharedContentPage({ token, viewer, content }: { token: string; viewer: string; content: SharedContent }) {
  const { page: t, invite } = useMessages(sharesText);
  const { conversation, quiz, displayName: title = "" } = content;
  // A quiz is never interrupted: its invitation waits for the graded paper.
  const [graded, setGraded] = useState(false);

  useEffect(() => {
    if (title) document.title = `${title} · BoMesh`;
  }, [title]);

  return (
    <div className={quiz ? "sh-view sh-view--quiz" : "sh-view"} id="work-scroll">
      <header className="sh-head">
        <div className="sh-head__bar">
          <BrandLink />
          <NextLink href={LANDING_PATH} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {viewer ? t.open : t.try}
          </NextLink>
        </div>
        <h1 className="sh-head__title" translate="no">
          {title}
        </h1>
        <p className="sh-head__meta">{t.by({ name: content.sharedBy || invite.someone, time: fmtDateTime(content.contentTime) })}</p>
      </header>
      <main className="sh-main">
        {content.own ? (
          <p className="sh-note">
            <EyeIcon className="i i-sm" aria-hidden />
            <span>{t.own}</span>
          </p>
        ) : null}
        {conversation ? <SharedConversation messages={conversation.messages ?? []} /> : quiz ? <SharedQuiz quiz={quiz} onScore={() => setGraded(true)} /> : <SharedDocument token={token} viewer={viewer} content={content} />}
        {quiz && !graded ? null : <Try kind={conversation ? "conversation" : quiz ? "quiz" : "document"} />}
      </main>
    </div>
  );
}

/** New chat in the mode that makes what was just read (a workspace without that mode opens its default one). */
const TRY_HREF = { conversation: LANDING_PATH, quiz: modeHref("practice"), document: modeHref("report") };

/** After the content (preview `tryHtml`): how to do the same with one's own. */
function Try({ kind }: { kind: keyof typeof TRY_HREF }) {
  const t = useMessages(sharesText).page.tryIt[kind];
  return (
    <aside className="sh-try">
      <div>
        <h2 className="sh-try__title">{t.title}</h2>
        <p className="muted">{t.text}</p>
      </div>
      <NextLink href={TRY_HREF[kind]} className={buttonVariants({ variant: "primary" })}>
        {t.action}
      </NextLink>
    </aside>
  );
}

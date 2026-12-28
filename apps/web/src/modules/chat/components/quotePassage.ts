import { chatText } from "@/i18n/messages/chat";
import { clipPassage } from "@/lib/format";
import { textOf } from "@/lib/i18n";

import { getDraft, setDraft } from "./Composer";
import { focusComposer } from "./NewChatBox";

/**
 * A selected passage of a conversation goes to its own composer (preview `chat.js`), never sent by itself: an empty box
 * asks to explain it, those first words selected so typing asks something else; words already there keep theirs, the
 * passage after them.
 */
export function quotePassage(draftKey: string, passage: string) {
  const { head } = textOf(chatText).ask;
  const quote = `“${clipPassage(passage)}”`;
  const draft = getDraft(draftKey).trim();
  setDraft(draftKey, draft ? `${draft}\n${quote} ` : `${head} ${quote}`);
  focusComposer(draft ? undefined : [0, head.length]);
}

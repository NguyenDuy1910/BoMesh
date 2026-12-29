"use client";

import { Button, FieldError, Label, TextArea, TextField } from "@heroui/react";
import { useRef, useState } from "react";

import { FileIcon } from "@/components/ui";
import { CheckIcon, PencilIcon, QuoteIcon, SendIcon, XCircleIcon } from "@/components/ui/icons";
import { curationText } from "@/i18n/messages/curation";
import { useMessages } from "@/lib/i18n";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";

import { QUICK_REPLIES } from "../model";

export interface DecideRequest {
  mode: "changes" | "decline";
  /** Submissions the decision covers. */
  titles: string[];
  /** The one document's file (shown above the message). */
  fileName?: string;
  mime?: string;
  /** Contributor name (one member submission). */
  contributor?: string;
}

/**
 * Request changes / Decline (preview `M['cur-decide']`): the document, a required message the contributor sees,
 * then common replies as quiet rows. The decision has Undo right after.
 */
export function DecideDialog({ request, onClose, onSubmit }: { request: DecideRequest | null; onClose: () => void; onSubmit: (message: string) => void }) {
  return request ? <DecideForm key={`${request.mode}:${request.titles.join("|")}`} request={request} onClose={onClose} onSubmit={onSubmit} /> : null;
}

function DecideForm({ request, onClose, onSubmit }: { request: DecideRequest; onClose: () => void; onSubmit: (message: string) => void }) {
  const t = useMessages(curationText);
  const d = t.decide;
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const changes = request.mode === "changes";
  const n = request.titles.length;
  const person = n === 1 ? request.contributor : "";
  const error = tried && !text.trim() ? (changes ? d.changesError : d.declineError) : "";
  const desc = changes
    ? n > 1
      ? d.changesMany
      : person
        ? d.changesPerson({ person })
        : d.changesOne
    : n > 1
      ? d.declineMany
      : person
        ? d.declinePerson({ person })
        : d.declineOne;

  const submit = () => {
    setTried(true);
    if (!text.trim()) {
      ref.current?.focus();
      return;
    }
    onSubmit(text.trim());
  };
  const quick = (q: string) => {
    setText(q);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(q.length, q.length);
    });
  };

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      size="md"
      icon={changes ? PencilIcon : XCircleIcon}
      tone={changes ? "warning" : "danger"}
      title={changes ? d.changesTitle : n > 1 ? d.declineManyTitle(n) : d.declineTitle}
      description={desc}
      footerStart={<span className="t-xs muted">{d.undoHint}</span>}
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant={changes ? "primary" : "danger"} onPress={submit}>
            {changes ? <SendIcon className="i" aria-hidden /> : <XCircleIcon className="i" aria-hidden />}
            {changes ? d.send : n > 1 ? d.declineN(n) : d.decline}
          </Button>
        </>
      }
    >
      {n === 1 ? (
        <div className="cur-dec-doc">
          <FileIcon name={request.fileName} mime={request.mime} size="sm" />
          <span className="truncate" title={request.titles[0]} translate="no">
            {request.titles[0]}
          </span>
        </div>
      ) : null}
      <TextField className="field" value={text} onChange={setText} isRequired isInvalid={!!error} maxLength={600}>
        <Label>{changes ? d.changesLabel : d.reason}</Label>
        <TextArea ref={ref} rows={4} autoFocus placeholder={changes ? d.changesPlaceholder : d.declinePlaceholder} />
        <FieldError>{error}</FieldError>
      </TextField>
      <div className="cur-quick" role="group" aria-labelledby="cur-quick-label">
        <div className="t-label" id="cur-quick-label">
          {d.quick}
        </div>
        {QUICK_REPLIES[request.mode].map((q) => {
          const on = text.trim() === q;
          const Icon = on ? CheckIcon : QuoteIcon;
          return (
            <button key={q} type="button" className="cur-quick__opt" aria-pressed={on} onClick={() => quick(q)}>
              <Icon className="i i-sm" aria-hidden />
              <span>{q}</span>
            </button>
          );
        })}
      </div>
    </KnowledgeModal>
  );
}

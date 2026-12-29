"use client";

import { Button, InputGroup, Label, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";

import { ChoiceGroup, IconButton, toast } from "@/components/ui";
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  ExternalIcon,
  GlobeIcon,
  LinkIcon,
  MailIcon,
  RefreshIcon,
  ShareIcon,
  XIcon,
} from "@/components/ui/icons";
import { sharesText } from "@/i18n/messages/shares";
import { errorMessage } from "@/lib/api/client";
import { fmtDateTime } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { copyText } from "@/modules/chat/download";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { EMAIL_RE, splitEmails } from "@/modules/people/model";

import { createShare, deleteShare, refreshShare, shareKeys, updateShareAudience, type LinkAudience } from "../api";
import { MAX_INVITED, sameEmails, shareUrl } from "../model";
import { useMyShare } from "../queries";

export interface ShareDialogProps {
  /** The conversation's or the piece of work's resource name; the caller owns it. */
  target: string;
  /** Its title: what is shared. */
  title: string;
  isOpen: boolean;
  onClose: () => void;
}

/** One address per chip, in the order they were added, however often one is typed or pasted. */
const withEmails = (emails: readonly string[], text: string) => [...new Set([...emails, ...splitEmails(text)])];

/**
 * Share a conversation or a piece of work with a link (preview `M['sh-share']`, "Resource shares"): to anyone, or to the
 * people invited by email. *Create link* takes the content as it is then and copies the address; *Update content* takes it
 * again. Changing who can open it (*Save*) and updating the content keep the address; *Stop sharing* revokes it (final).
 * The dialog edits a draft: Cancel discards it.
 */
export function ShareDialog({ target, title, isOpen, onClose }: ShareDialogProps) {
  const t = useMessages(sharesText).share;
  const { id: ws } = useWorkspace();
  const queryClient = useQueryClient();
  const mine = useMyShare(target, { enabled: isOpen });
  const current = mine.share;
  const [who, setWho] = useState<LinkAudience>("PUBLIC");
  const [emails, setEmails] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<"save" | "refresh" | "stop" | null>(null);
  const [problem, setProblem] = useState("");
  const emailInput = useRef<HTMLInputElement>(null);

  /* The draft starts from what is saved: when the dialog opens, and when who can open the link was saved. Updating the
     content alone keeps what is being typed. */
  const saved = JSON.stringify([current?.name, current?.audience, current?.invitedEmails]);
  const [draftOf, setDraftOf] = useState<string | null>(null);
  const start = isOpen ? saved : null;
  if (draftOf !== start) {
    setDraftOf(start);
    setWho(current?.audience === "INVITED" ? "INVITED" : "PUBLIC");
    setEmails(current?.invitedEmails ?? []);
    setDraft("");
    setTried(false);
    setProblem("");
  }

  const url = current ? shareUrl(window.location.origin, current.uri) : null;
  const changed = !!current && (current.audience !== who || (who === "INVITED" && (!!draft.trim() || !sameEmails(current.invitedEmails ?? [], emails))));

  /** Runs one request; what the lists show follows it before the dialog is usable again. */
  const run = async (what: "save" | "refresh" | "stop", request: () => Promise<unknown>) => {
    setBusy(what);
    setProblem("");
    try {
      await request();
      await queryClient.invalidateQueries({ queryKey: shareKeys.all(ws) });
      return true;
    } catch (error) {
      setProblem(errorMessage(error));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (busy) return;
    const invited = who === "INVITED" ? withEmails(emails, draft) : [];
    if (who === "INVITED") {
      setEmails(invited);
      setDraft("");
      setTried(true);
      if (!invited.length || invited.length > MAX_INVITED || invited.some((e) => !EMAIL_RE.test(e))) {
        emailInput.current?.focus();
        return;
      }
    }
    if (current && !changed) {
      if (url && (await copyText(url, t.linkCopied))) onClose();
      return;
    }
    if (current) {
      if (await run("save", () => updateShareAudience(current, who, invited))) toast(t.saved);
      return;
    }
    await run("save", async () => {
      const share = await createShare(ws, { kind: "SHARE", target, audience: who, ...(invited.length ? { invitedEmails: invited } : {}) });
      const made = shareUrl(window.location.origin, share.uri);
      // A browser may refuse a copy this long after the press: the link is on screen with its own Copy.
      if (made)
        await navigator.clipboard.writeText(made).then(
          () => toast(t.linkCopied),
          () => undefined,
        );
    });
  };
  const refresh = async (name: string) => {
    if (await run("refresh", () => refreshShare(name))) toast(t.updated);
  };
  const stop = async (name: string) => {
    if (!(await run("stop", () => deleteShare(name)))) return;
    onClose();
    toast(t.stopped);
  };

  return (
    <KnowledgeModal
      isOpen={isOpen}
      onClose={onClose}
      icon={ShareIcon}
      title={t.title}
      description={<span translate="no">{title}</span>}
      guard={!!busy}
      footerStart={
        current?.name ? (
          <Button variant="danger-soft" isDisabled={!!busy} isPending={busy === "stop"} onPress={() => void stop(current.name!)}>
            {t.stop}
          </Button>
        ) : null
      }
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={!!busy}>
            {current && !changed ? t.close : t.cancel}
          </Button>
          <Button variant="primary" isPending={busy === "save"} isDisabled={mine.isPending || !!busy} onPress={() => void save()}>
            {!current ? <LinkIcon className="i" aria-hidden /> : changed ? <CheckIcon className="i" aria-hidden /> : <CopyIcon className="i" aria-hidden />}
            {!current ? t.create : changed ? t.save : t.copyLink}
          </Button>
        </>
      }
    >
      <div className="sh-share">
        <div className="field">
          <span className="label">{t.whoCanOpen}</span>
          <ChoiceGroup<LinkAudience>
            label={t.whoCanOpen}
            value={who}
            onChange={(next) => {
              setWho(next);
              setTried(false);
              setProblem("");
              if (next === "INVITED") requestAnimationFrame(() => emailInput.current?.focus());
            }}
            isDisabled={!!busy}
            options={[
              { value: "PUBLIC", title: t.anyone, description: t.anyoneText, icon: GlobeIcon },
              { value: "INVITED", title: t.invited, description: t.invitedText, icon: MailIcon },
            ]}
          />
        </div>
        {who === "INVITED" ? <InvitedEmails input={emailInput} emails={emails} draft={draft} tried={tried} onEmails={setEmails} onDraft={setDraft} onEnter={() => void save()} /> : null}
        {current?.name && url ? (
          <div className="field">
            <TextField fullWidth value={url} isReadOnly>
              <Label>{t.link}</Label>
              <InputGroup fullWidth className="sh-url">
                <InputGroup.Input className="mono" />
                <InputGroup.Suffix>
                  <IconButton icon={CopyIcon} tip={t.copyLink} size="sm" onPress={() => void copyText(url, t.linkCopied)} />
                </InputGroup.Suffix>
              </InputGroup>
            </TextField>
            <div className="description">{t.upTo({ time: fmtDateTime(current.contentTime) })}</div>
            <div className="sh-link__acts">
              <Button variant="ghost" size="sm" isPending={busy === "refresh"} isDisabled={!!busy} onPress={() => void refresh(current.name!)}>
                <RefreshIcon className="i" aria-hidden />
                {t.update}
              </Button>
              <a className="button button--ghost button--sm" href={url} target="_blank" rel="noopener">
                <ExternalIcon className="i" aria-hidden />
                {t.view}
              </a>
            </div>
          </div>
        ) : null}
        <p className="description">{t.note}</p>
        {problem ? (
          <div className="field-error" role="alert">
            <AlertCircleIcon className="i" aria-hidden />
            <span>{problem}</span>
          </div>
        ) : null}
      </div>
    </KnowledgeModal>
  );
}

/**
 * The people a link is for (preview `emailField`; the chip box of Add people): a comma, a space or Enter ends an address, a
 * pasted list becomes one chip each, × or Backspace takes one back. An address that isn't one stays, marked, until fixed.
 */
function InvitedEmails({
  input,
  emails,
  draft,
  tried,
  onEmails,
  onDraft,
  onEnter,
}: {
  input: RefObject<HTMLInputElement | null>;
  emails: readonly string[];
  draft: string;
  /** The person tried to go on: an empty box is an error from then. */
  tried: boolean;
  onEmails: (emails: string[]) => void;
  onDraft: (draft: string) => void;
  /** Enter with nothing typed. */
  onEnter: () => void;
}) {
  const t = useMessages(sharesText).share;
  const bad = emails.filter((e) => !EMAIL_RE.test(e));
  const errors = tried && !emails.length ? [t.needEmail] : emails.length > MAX_INVITED ? [t.tooMany({ max: MAX_INVITED })] : [];
  const invalid = bad.length > 0 || errors.length > 0;

  const type = (value: string) => {
    if (!/[,;\s]/.test(value)) return onDraft(value);
    const parts = value.split(/[,;\s]+/);
    const rest = /[,;\s]$/.test(value) ? "" : (parts.pop() ?? "");
    onEmails(withEmails(emails, parts.join(",")));
    onDraft(rest);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!draft.trim()) return onEnter();
      onEmails(withEmails(emails, draft));
      onDraft("");
    } else if (event.key === "Backspace" && !draft && emails.length) {
      event.preventDefault();
      onDraft(emails[emails.length - 1]!);
      onEmails(emails.slice(0, -1));
    }
  };
  /* A one-line input drops the line breaks of a pasted list, so it is split here first. */
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text");
    if (!/[,;\s]/.test(text.trim())) return;
    event.preventDefault();
    onEmails(withEmails(emails, `${draft} ${text}`));
    onDraft("");
  };

  return (
    <div className="field">
      <label className="label" htmlFor="sh-email">
        {t.emails}
      </label>
      <div className={invalid ? "ppl-chipin is-invalid" : "ppl-chipin"} onClick={() => input.current?.focus()}>
        {emails.map((e) => (
          <span key={e} className={bad.includes(e) ? "ppl-chip is-invalid" : "ppl-chip sh-chip"}>
            {bad.includes(e) ? <AlertCircleIcon className="i i-xs" aria-hidden /> : null}
            <span className="truncate" translate="no">
              {e}
            </span>
            <button
              type="button"
              className="ppl-chip__x"
              aria-label={t.remove({ email: e })}
              onClick={(event) => {
                event.stopPropagation();
                onEmails(emails.filter((x) => x !== e));
                input.current?.focus();
              }}
            >
              <XIcon className="i i-xs" aria-hidden />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id="sh-email"
          className="ppl-chipin__input"
          type="text"
          inputMode="email"
          value={draft}
          placeholder={emails.length ? t.addAnother : "name@company.com"}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby="sh-email-status"
          onChange={(event) => type(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
      </div>
      <div id="sh-email-status">
        {invalid ? (
          <div className="stack gap-4" role="alert">
            {errors.map((error) => (
              <div key={error} className="field-error">
                <AlertCircleIcon className="i" aria-hidden />
                <span>{error}</span>
              </div>
            ))}
            {bad.map((e) => (
              <div key={e} className="field-error">
                <AlertCircleIcon className="i" aria-hidden />
                <span>
                  <span className="medium" translate="no">
                    {e}
                  </span>
                  {" · "}
                  {t.badEmail}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="description">{t.noMail}</div>
        )}
      </div>
    </div>
  );
}

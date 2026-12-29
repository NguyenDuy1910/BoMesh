"use client";

import { Button, Description, FieldError, Label, TextArea, TextField } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { toast, UserAvatar } from "@/components/ui";
import { BotIcon, MessageIcon, SendIcon } from "@/components/ui/icons";
import { requestsText } from "@/i18n/messages/requests";
import { errorMessage, resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { useSpaceStaff } from "@/modules/spaces/queries";

import { clip, teamWord, type Space } from "../model";
import { useCreateRequest } from "../queries";

export interface AskSpaceDialogProps {
  space: Space;
  isOpen: boolean;
  onClose: () => void;
  /** Prefilled question (e.g. "Ask the office instead" from a failed rule check). */
  initialQuestion?: string;
  /** Muted line after the space name ("About Annual leave"). */
  about?: string;
  /** Conversation message (`…/conversations/{c}/messages/{m}`) the caller owns; the server attaches its answer and citations. */
  sourceMessage?: string;
  /** What the assistant answered, shown as "Sent along" (display only). */
  assistantAnswer?: string;
}

/**
 * Ask a space's staff a question (preview `M['rq-ask']`): files a QUESTION request.
 * Used by "Ask the office instead" on /requests/new, the space header and chat escalation.
 */
export function AskSpaceDialog(props: AskSpaceDialogProps) {
  return props.isOpen ? <AskSpaceForm {...props} /> : null;
}

function AskSpaceForm({ space, onClose, initialQuestion, about, sourceMessage, assistantAnswer }: AskSpaceDialogProps) {
  const t = useMessages(requestsText);
  const router = useRouter();
  const [text, setText] = useState(initialQuestion ?? "");
  const [error, setError] = useState("");
  const create = useCreateRequest();
  const staff = useSpaceStaff(resourceId(space.name));
  const team = staff.data?.members ?? [];
  const course = space.spaceType === "course";
  const note = course ? t.ask.noteCourse : t.ask.note({ space: space.displayName ?? "" });

  const send = () => {
    const question = text.trim();
    if (!question) {
      setError(t.ask.empty);
      return;
    }
    setError("");
    create.mutate(
      { kind: "QUESTION", space: space.name, question, title: clip(question, 120), sourceMessage },
      {
        onSuccess: (r) => {
          onClose();
          toast(t.ask.sent({ team: teamWord(space) }), { action: { label: t.open, onPress: () => router.push(`/requests/${resourceId(r.name)}`) } });
        },
        onError: (e) => toast(errorMessage(e), { tone: "danger" }),
      },
    );
  };

  const names = team.map((m) => m.displayName ?? "");
  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={create.isPending}
      size="md"
      icon={MessageIcon}
      title={course ? t.ask.titleCourse({ space: space.displayName ?? "" }) : t.ask.title({ space: space.displayName ?? "" })}
      description={note}
      footerStart={
        team.length ? (
          <span className="row gap-8" style={{ minWidth: 0 }}>
            <span className="rq-avatars">
              {team.slice(0, 3).map((m) => (
                <UserAvatar key={m.name} name={m.displayName ?? ""} size="xs" />
              ))}
            </span>
            <span className="truncate" translate="no">
              {names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.length === 2 ? t.ask.pair({ a: names[0], b: names[1] }) : names[0]}
            </span>
          </span>
        ) : undefined
      }
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={create.isPending}>
            {t.cancel}
          </Button>
          <Button variant="primary" onPress={send} isPending={create.isPending}>
            <SendIcon className="i" aria-hidden />
            {t.ask.send}
          </Button>
        </>
      }
    >
      <TextField className="field" value={text} onChange={(v) => (setText(v), error && setError(""))} isRequired isInvalid={!!error}>
        <Label>{t.ask.label}</Label>
        <TextArea rows={5} placeholder={t.ask.placeholder} autoFocus translate="no" />
        {error ? <FieldError>{error}</FieldError> : <Description>{about ?? t.ask.hint}</Description>}
      </TextField>
      {assistantAnswer ? (
        <div className="rq-ai mt-16">
          <BotIcon className="i i-sm" aria-hidden />
          <div className="grow">
            <div className="rq-ai__label">{t.ask.sentAlong}</div>
            <p translate="no">{clip(assistantAnswer, 280)}</p>
          </div>
        </div>
      ) : null}
    </KnowledgeModal>
  );
}

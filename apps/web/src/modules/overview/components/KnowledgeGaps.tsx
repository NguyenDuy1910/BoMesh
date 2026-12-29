"use client";

import { Button, Description, FieldError, Label, TextArea, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { IconButton, List, ListItem, Tip, toast } from "@/components/ui";
import { Block } from "@/components/admin";
import { CheckIcon, MessagePlusIcon, PencilIcon, UploadIcon, XIcon } from "@/components/ui/icons";
import { overviewText } from "@/i18n/messages/overview";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { deleteItem, uploadDocument } from "@/modules/knowledge/api";
import { openContribute } from "@/modules/knowledge/components/contribute-store";
import { useItemPermissions, useKnowledgeBases } from "@/modules/knowledge/queries";
import { createIngestionRun } from "@/modules/curation/api";
import { useInvalidateCuration } from "@/modules/curation/queries";
import { Dialog } from "@/modules/people/components/Dialog";
import { MoreMenu } from "@/modules/people/components/MoreMenu";

import { dismissGap, reopenGap, type KnowledgeGap } from "../api";
import { overviewKeys, useGaps } from "../queries";

type GapsText = (typeof overviewText)["vi"]["gaps"];

/** Why a question counts as a gap, in words (the API sends a reason code); undefined for a code without words. */
const whyOf = (t: GapsText, reason: string | undefined): string | undefined => (t.why as Readonly<Record<string, string>>)[reason ?? ""];

/** The FAQ document an answer becomes. */
const faqName = (q: string) => `FAQ — ${q.trim().replace(/[?？.\s]+$/, "").slice(0, 70)}.md`;

/**
 * Knowledge gaps (preview `gapsSection`): frequent questions knowledge couldn't answer well, one fix each
 * (Answer it), the rest in ⋯. Hidden when there are none.
 */
export function KnowledgeGaps() {
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const t = useMessages(overviewText).gaps;
  const gaps = useGaps();
  const bases = useKnowledgeBases({ showLocked: true });
  const [answering, setAnswering] = useState<KnowledgeGap | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: overviewKeys.gaps(ws) });
  const baseName = new Map((bases.data ?? []).map((b) => [b.name ?? "", b.displayName ?? ""]));

  const dismiss = async (g: KnowledgeGap) => {
    try {
      await dismissGap(ws, g.name ?? "");
      refresh();
      toast(t.dismissed, {
        undo: () => void reopenGap(ws, g.name ?? "").then(refresh, (error: unknown) => toast(errorMessage(error), { tone: "danger" })),
      });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  const top = gaps.data ?? [];
  if (!top.length) return null;
  return (
    <Block title={t.title}>
      <List className="ov-gaps">
        {top.map((g) => (
          <GapRow key={g.name} gap={g} base={baseName.get(g.suggestedCollection ?? "") ?? ""} onDismiss={() => void dismiss(g)} onAnswer={() => setAnswering(g)} />
        ))}
      </List>
      {answering ? <AnswerForm key={answering.name} gap={answering} base={baseName.get(answering.suggestedCollection ?? "") || t.someCollection} onClose={() => setAnswering(null)} /> : null}
    </Block>
  );
}

function GapRow({ gap: g, base, onDismiss, onAnswer }: { gap: KnowledgeGap; base: string; onDismiss: () => void; onAnswer: () => void }) {
  const t = useMessages(overviewText).gaps;
  const perms = useItemPermissions(g.suggestedCollection);
  const why = whyOf(t, g.reason);
  const edit = Boolean(g.suggestedCollection) && perms.can("items.create");
  return (
    <ListItem
      lead={
        <Tip content={t.timesAsked}>
          <span className="ov-gap-n">{g.askCount ?? 0}×</span>
        </Tip>
      }
      title={<span translate="no">“{g.question}”</span>}
      description={
        <span className="ov-line">
          {base ? <span translate="no">{base}</span> : null}
          {base && why ? " · " : null}
          {why}
        </span>
      }
      actions={
        edit ? (
          <>
            <Button variant="secondary" size="sm" onPress={onAnswer}>
              <PencilIcon className="i" aria-hidden />
              {t.answer}
            </Button>
            <MoreMenu
              actions={[
                { id: "contribute", label: t.contribute, icon: UploadIcon, onAction: () => openContribute({ collection: g.suggestedCollection }) },
                { id: "dismiss", label: t.dismiss, icon: XIcon, sep: true, onAction: onDismiss },
              ]}
            />
          </>
        ) : (
          <IconButton icon={XIcon} tip={t.dismiss} size="sm" onPress={onDismiss} />
        )
      }
    />
  );
}

/**
 * Answer a gap (preview `M['ov-gap-answer']`): the answer becomes a FAQ document in the suggested collection and is
 * published for the assistant to cite; the gap leaves the list. Undo removes the document and reopens the gap.
 */
function AnswerForm({ gap: g, base, onClose }: { gap: KnowledgeGap; base: string; onClose: () => void }) {
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const t = useMessages(overviewText).gaps;
  const invalidate = useInvalidateCuration();
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const name = faqName(g.question ?? "");
  const why = whyOf(t, g.reason);
  const error = tried && !text.trim() ? t.answerRequired : "";

  const save = async () => {
    setTried(true);
    const answer = text.trim();
    if (!answer) {
      ref.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const doc = await uploadDocument(ws, {
        parentItem: g.suggestedCollection ?? "",
        file: new File([`# ${(g.question ?? "").trim()}\n\n${answer}\n`], name, { type: "text/markdown" }),
        displayName: name.replace(/\.md$/, ""),
      });
      await createIngestionRun(ws, { selector: { items: [doc.name ?? ""] } }).catch(() => undefined);
      await dismissGap(ws, g.name ?? "");
      void qc.invalidateQueries({ queryKey: overviewKeys.gaps(ws) });
      invalidate();
      onClose();
      toast(t.saved(base), {
        undo: () =>
          void Promise.all([deleteItem(ws, doc.name ?? ""), reopenGap(ws, g.name ?? "")]).then(
            () => {
              void qc.invalidateQueries({ queryKey: overviewKeys.gaps(ws) });
              invalidate();
            },
            (e: unknown) => toast(errorMessage(e), { tone: "danger" }),
          ),
      });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      guard={busy}
      size="md"
      icon={MessagePlusIcon}
      title={t.dialogTitle}
      description={t.dialogDescription}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.cancel}
          </Button>
          <Button variant="primary" onPress={() => void save()} isPending={busy}>
            <CheckIcon className="i" aria-hidden />
            {t.save}
          </Button>
        </>
      }
    >
      <div className="ov-gap-q">
        <span className="ov-gap-n">{g.askCount ?? 0}×</span>
        <span className="stack gap-2">
          <span translate="no">“{g.question}”</span>
          {why ? (
            <span className="t-sm muted" style={{ fontWeight: 400 }}>
              {why}
            </span>
          ) : null}
        </span>
      </div>
      <TextField value={text} onChange={setText} isRequired isInvalid={Boolean(error)} isDisabled={busy}>
        <Label>{t.answerLabel}</Label>
        <TextArea ref={ref} rows={6} autoFocus placeholder={t.answerPlaceholder} />
        {error ? <FieldError>{error}</FieldError> : <Description>{t.savedAs(base)}</Description>}
      </TextField>
    </Dialog>
  );
}

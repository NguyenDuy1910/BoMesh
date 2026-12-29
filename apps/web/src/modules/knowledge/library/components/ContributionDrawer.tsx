"use client";

import { Button, Drawer, FieldError, Label, TextArea, TextField } from "@heroui/react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { Callout } from "@/components/ui/Callout";
import { EmptyState } from "@/components/ui/EmptyState";
import { FileIcon } from "@/components/ui/FileIcon";
import { IconButton } from "@/components/ui/IconButton";
import { AlertCircleIcon, FileBlankIcon, FileTextIcon, SendIcon, UndoIcon, UploadIcon, XIcon } from "@/components/ui/icons";
import { SkeletonRows } from "@/components/ui/SkeletonRows";
import type { Messages } from "@/i18n/messages";
import { libraryText } from "@/i18n/messages/library";
import { resourceId } from "@/lib/api/client";
import { fmtSize } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { Contribution } from "../../api";
import { pickFiles } from "../../file-picker";
import { fileProblem } from "../../model";
import { useContribution } from "../../queries";
import { lastEvent, who } from "../contributions";
import { useContributionActions } from "../useContributionActions";
import { useContributionViews, type ContributionView } from "../useContributionViews";

/**
 * One contribution, opened from a notification (preview `DR['ctb']`): the reviewer's answer, and the revise form when they
 * asked for changes. How it is processed, classified or indexed is the reviewers' business and isn't told here.
 */
export function ContributionDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useMessages(libraryText);
  const query = useContribution(id);
  return (
    <Drawer.Backdrop isOpen onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content placement="right">
        <Drawer.Dialog>
          <Drawer.CloseTrigger aria-label={t.drawer.close} />
          {query.data ? (
            <Panel contribution={query.data} onClose={onClose} />
          ) : query.isError ? (
            <>
              <Drawer.Header>
                <Drawer.Heading>{t.drawer.missing}</Drawer.Heading>
              </Drawer.Header>
              <Drawer.Body>
                <EmptyState icon={FileBlankIcon} title={t.drawer.missingTitle} description={t.drawer.missingDesc} compact />
              </Drawer.Body>
            </>
          ) : (
            <>
              <Drawer.Header>
                <Drawer.Heading>{t.drawer.title}</Drawer.Heading>
              </Drawer.Header>
              <Drawer.Body>
                <SkeletonRows rows={4} />
              </Drawer.Body>
            </>
          )}
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}

function Panel({ contribution: c, onClose }: { contribution: Contribution; onClose: () => void }) {
  const router = useRouter();
  const m = useMessages();
  const t = useMessages(libraryText);
  const { view } = useContributionViews([c]);
  const actions = useContributionActions();
  const v = view(c);
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const revising = v.mine && v.life === "changes";
  const ext = (v.fileName.split(".").pop() || "file").toUpperCase();
  const subtitle: ReactNode[] = [
    `${ext} · ${fmtSize(v.sizeBytes)}`,
    !v.mine ? t.drawer.contributedBy({ name: who(c.contributor ?? "", v.ctx) }) : null,
    c.replacesItem ? (
      <span key="orig">
        {t.drawer.newVersionOf}{" "}
        <NextLink className="link" href={`/doc/${resourceId(c.replacesItem)}`} translate="no">
          {v.revised?.displayName ?? t.drawer.publishedDocument}
        </NextLink>
      </span>
    ) : null,
  ].filter(Boolean);

  async function resubmit() {
    setTouched(true);
    if (!note.trim() || (file && fileProblem(file))) return;
    setBusy(true);
    const ok = await actions.resubmit(v, { changeSummary: note.trim(), file });
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <>
      <Drawer.Header>
        <div className="row gap-12">
          <FileIcon name={v.fileName} mime={v.mime} />
          <div className="grow">
            <Drawer.Heading>
              <span translate="no">{v.title}</span>
            </Drawer.Heading>
            <p className="drawer__description">
              {subtitle.map((part, i) => (
                <span key={i}>
                  {i ? " · " : null}
                  {part}
                </span>
              ))}
            </p>
          </div>
        </div>
      </Drawer.Header>
      <Drawer.Body>
        <div className="ctb-panel">
          <Answer view={v} m={m} t={t} />
          {revising ? <ReviseForm note={note} setNote={setNote} file={file} setFile={setFile} touched={touched} /> : null}
        </div>
      </Drawer.Body>
      <Drawer.Footer>
        {/* The API withdraws only once it's in review. */}
        {v.mine && (c.state === "IN_REVIEW" || revising) ? (
          <div className="drawer__footer-start row gap-8">
            <Button
              variant="ghost"
              isDisabled={busy}
              onPress={() =>
                void actions.withdraw(v).then((done) => {
                  if (done) onClose();
                })
              }
            >
              <UndoIcon className="i" aria-hidden />
              {t.drawer.withdraw}
            </Button>
          </div>
        ) : null}
        {revising ? (
          <Button variant="primary" isPending={busy} onPress={() => void resubmit()}>
            <SendIcon className="i" aria-hidden />
            {t.drawer.resubmit}
          </Button>
        ) : (
          <Button variant={v.published ? "primary" : "secondary"} onPress={() => router.push(`/doc/${resourceId(v.published?.name ?? c.item)}`)}>
            <FileTextIcon className="i" aria-hidden />
            {t.open}
          </Button>
        )}
      </Drawer.Footer>
    </>
  );
}

/** What the panel says: the reviewer's answer with their message, else where it stands in one sentence (preview `stateBlock`). */
function Answer({ view: v, m, t }: { view: ContributionView; m: Messages; t: (typeof libraryText)["vi"] }) {
  const quote = (text?: string) =>
    text ? (
      <blockquote className="ctb-quote" translate="no">
        {text}
      </blockquote>
    ) : null;
  switch (v.life) {
    case "changes": {
      const e = lastEvent(v.contribution, "changes");
      return <Callout tone="warning" title={t.event.changes({ who: who(e?.by ?? "", v.ctx) })} description={quote(e?.text)} />;
    }
    case "rejected": {
      const e = lastEvent(v.contribution, "rejected");
      return <Callout tone="danger" title={t.event.rejected({ who: who(e?.by ?? "", v.ctx) })} description={quote(e?.text) ?? t.drawer.wontPublish} />;
    }
    case "unpublished":
      return <Callout tone="default" title={m.state.lifecycle.unpublished.label} description={m.state.lifecycle.unpublished.desc} />;
    case "analyzing":
    case "review":
      return <Callout tone="default" title={t.drawer.waiting} description={t.drawer.waitingDesc} />;
    default:
      return <Callout tone="success" title={t.drawer.approved} description={t.drawer.approvedDesc} />;
  }
}

function ReviseForm({
  note,
  setNote,
  file,
  setFile,
  touched,
}: {
  note: string;
  setNote: (v: string) => void;
  file: File | null;
  setFile: (f: File | null) => void;
  touched: boolean;
}) {
  const t = useMessages(libraryText);
  const err = touched && !note.trim() ? t.revise.noteMissing : "";
  const problem = file ? fileProblem(file) : "";
  return (
    <section className="ctb-revise" aria-label={t.revise.title}>
      <h3 className="ctb-sec__title">{t.revise.title}</h3>
      <div className="field">
        <span className="label">
          {t.revise.replacementFile} <span className="label__opt">{t.optional}</span>
        </span>
        {file ? (
          <div className="ctb-revfile">
            <FileIcon name={file.name} mime={file.type} />
            <span className="grow stack gap-2">
              <span className="medium truncate" translate="no">
                {file.name}
              </span>
              {problem ? (
                <span className="field-error">
                  <AlertCircleIcon className="i" aria-hidden />
                  <span>{problem}</span>
                </span>
              ) : (
                <span className="t-xs muted">{fmtSize(file.size)}</span>
              )}
            </span>
            <IconButton icon={XIcon} tip={t.revise.removeFile} size="sm" onPress={() => setFile(null)} />
          </div>
        ) : (
          <>
            <div className="row wrap gap-8">
              <Button
                size="sm"
                variant="tertiary"
                onPress={() =>
                  void pickFiles({ multiple: false, zip: false }).then(([picked]) => {
                    if (picked) setFile(picked);
                  })
                }
              >
                <UploadIcon className="i" aria-hidden />
                {t.revise.chooseFile}
              </Button>
            </div>
            <div className="description">{t.revise.keepFile}</div>
          </>
        )}
      </div>
      <TextField value={note} onChange={setNote} maxLength={400} isRequired isInvalid={!!err}>
        <Label>{t.revise.whatChanged}</Label>
        <TextArea rows={3} placeholder={t.revise.placeholder} />
        <FieldError>{err}</FieldError>
      </TextField>
    </section>
  );
}

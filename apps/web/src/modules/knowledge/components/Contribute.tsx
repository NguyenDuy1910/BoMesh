"use client";

import { Button, FieldError, Input, Label, ListBox, Select, Spinner, TextArea, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { IconButton } from "@/components/ui/IconButton";
import { AlertCircleIcon, AlertIcon, FolderIcon, InfoIcon, LockIcon, PlusIcon, SendIcon, UploadIcon, XIcon } from "@/components/ui/icons";
import { LinkButton } from "@/components/ui/LinkButton";
import { List, ListItem } from "@/components/ui/List";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { toast } from "@/components/ui/Toast";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { errorMessage, resourceId } from "@/lib/api/client";
import { fmtSize, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { createContribution, deleteItem, uploadDocument, withdrawContribution, type Contribution, type Item } from "../api";
import { pickFiles } from "../file-picker";
import { fileProblem } from "../model";
import { invalidateKnowledge, useContributionTargets, useItem } from "../queries";
import { entriesOf, expandPicked, isZipName, MAX_BATCH_FILES, pickedFromEntries, pickedFromInput, type LeftOut, type Picked } from "../upload-sources";
import type { ContributeOptions } from "./contribute-store";
import { KnowledgeModal } from "./KnowledgeModal";

interface Entry {
  id: number;
  file: File;
  /** The folder it came from inside a picked folder or ZIP ("Forms.zip/Admissions"); "" for a loose file. */
  where: string;
  err: string;
  /** 0–1 while uploading. */
  progress: number;
}

/** Files uploaded at the same time; a folder can hold up to `MAX_BATCH_FILES`. */
const UPLOAD_PARALLEL = 4;
/** The collection choice that leaves it to the assistant and the reviewer. */
const SUGGEST = "suggest";
let entrySeq = 0;

const stemOf = (name: string) => name.replace(/\.[^.]+$/, "");

/** File names that suggest personal data (preview `PERSONAL_RE`); the assistant checks the content after submission. */
// i18n-exempt: words matched in file names, not interface text.
const PERSONAL_RE = /(^|[^a-z])cv([^a-z]|$)|résumé|resume|transcript|salary|payslip|passport|national id|\bid card\b|medical|customer export|card numbers?|\bpan\b|cccd|bảng điểm|bảng lương|hộ chiếu/i;

export interface ContributeDialogProps extends ContributeOptions {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Contribute (preview `M['contribute']`, DOCUMENT_LIFECYCLE.md): the files, then Send. There is no destination, title,
 * concepts, summary or note to fill in: the assistant suggests them and the reviewer decides. Only people who review can also
 * choose the collection and pick a whole folder. A new version (`item`) takes one file and the one thing a reviewer can't
 * see from it: what changed. Each file is uploaded into the member's PERSONAL collection, then opened as a contribution;
 * a thank-you with Undo ends it.
 */
export function ContributeDialog({ isOpen, onClose, collection, folder, item, files: picked }: ContributeDialogProps) {
  const t = useMessages(knowledgeText);
  const { id: ws, can, member } = useWorkspace();
  const router = useRouter();
  const qc = useQueryClient();
  const targets = useContributionTargets();
  const base = useItem(item);
  const baseDoc: Item | undefined = item ? base.data : undefined;
  const personal = member?.personalCollection;
  const reviewer = can("contributions.review");
  const preset = collection ? `workspaces/${ws}/items/${resourceId(collection)}` : "";
  const [chosen, setChosen] = useState(preset);
  // A collection that takes no contributions leaves the choice to the assistant.
  const target = targets.data.find((x) => x.name === chosen);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  /** What folders and ZIPs held that can't be sent, one line per source; `capped`: a pick went over `MAX_BATCH_FILES`. */
  const [leftOut, setLeftOut] = useState<LeftOut[]>([]);
  const [capped, setCapped] = useState(false);
  const [reading, setReading] = useState(false);
  // Folders and ZIPs are read asynchronously: they join the list as it is when they're done.
  const filesRef = useRef(files);
  filesRef.current = files;

  const valid = files.filter((f) => !f.err);
  const n = valid.length;
  const noteError = item && touched && !note.trim() ? t.contribute.noteRequired : "";

  const toEntry = (file: File, where = "", err = fileProblem(file)): Entry => ({ id: ++entrySeq, file, where, err, progress: 0 });

  /**
   * Add picked or dropped files (preview `addInputs`). Loose files are listed as they are; a folder or a ZIP adds the
   * documents inside it, flat, each with where it came from (upload-sources.ts). A new version takes one file, never
   * a folder or a ZIP.
   */
  async function add(more: Picked[]) {
    if (!more.length) return;
    if (item) {
      const file = more.filter((p) => !p.path.includes("/")).at(-1)?.file;
      if (file) setFiles([toEntry(file, "", isZipName(file.name) ? t.contribute.notZip : fileProblem(file))]);
      return;
    }
    setReading(true);
    try {
      const { added, leftOut: left, unreadable } = await expandPicked(more, (f) => !fileProblem(f));
      let next = [...filesRef.current, ...added.map((a) => toEntry(a.file, a.where)), ...unreadable.map((f) => toEntry(f, "", t.contribute.zipUnreadable))];
      const ok = next.filter((x) => !x.err);
      if (ok.length > MAX_BATCH_FILES) {
        const extra = new Set(ok.slice(MAX_BATCH_FILES));
        next = next.filter((x) => !extra.has(x));
        setCapped(true);
      }
      if (left.length) setLeftOut((list) => [...list, ...left]);
      setFiles(next);
    } finally {
      setReading(false);
    }
  }

  // The files picked before the dialog opened.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !picked?.length) return;
    started.current = true;
    void add(pickedFromInput(picked));
  });

  const browse = (inFolder = false) => void pickFiles({ multiple: !item, zip: !item, folder: inFolder }).then((list) => add(pickedFromInput(list)));
  const patch = (id: number, p: Partial<Entry>) => setFiles((list) => list.map((x) => (x.id === id ? { ...x, ...p } : x)));

  async function send() {
    if (busy || !personal || !n) return;
    if (item && !note.trim()) {
      setTouched(true);
      return;
    }
    setBusy(true);
    const sent: { doc: Item; contribution: Contribution }[] = [];
    let failed = 0;
    const one = async (entry: Entry) => {
      patch(entry.id, { progress: 0 });
      try {
        const doc = await uploadDocument(ws, { parentItem: personal, file: entry.file }, (p) => patch(entry.id, { progress: p }));
        const contribution = await createContribution(ws, {
          kind: item ? "NEW_REVISION" : "NEW_DOCUMENT",
          item: doc.name,
          targetCollection: item ? undefined : target ? (target.name === preset && folder ? `workspaces/${ws}/items/${resourceId(folder)}` : target.name) : undefined,
          replacesItem: item ? `workspaces/${ws}/items/${resourceId(item)}` : undefined,
          note: item ? note.trim() : undefined,
          changeSummary: item ? note.trim() : undefined,
        });
        sent.push({ doc, contribution });
        setFiles((list) => list.filter((x) => x.id !== entry.id || list.length === 1));
      } catch (error) {
        patch(entry.id, { err: errorMessage(error) });
        failed++;
      }
    };
    // A folder can bring a hundred files: a few uploads at a time, not all at once.
    const queue = [...valid];
    await Promise.all(
      Array.from({ length: Math.min(UPLOAD_PARALLEL, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) await one(next);
      }),
    );
    setBusy(false);
    invalidateKnowledge(qc, ws);
    if (failed) {
      // What couldn't be sent stays listed with its reason.
      if (sent.length) toast(t.contribute.partlySent({ sent: plural(sent.length, "file"), failed: plural(failed, "file") }), { tone: "warning" });
      return;
    }
    onClose();
    toast(
      t.contribute.sent,
      reviewer ? { action: { label: t.contribute.reviewNow, onPress: () => router.push("/studio?tab=documents&view=review") } } : { undo: () => void undo(sent) },
    );
  }

  /** Undo: nothing was sent, and nothing is left behind in My files. */
  async function undo(sent: { doc: Item; contribution: Contribution }[]) {
    try {
      await Promise.all(
        sent.map(async ({ doc, contribution }) => {
          await withdrawContribution(ws, contribution.name ?? "", contribution.etag);
          await deleteItem(ws, doc.name ?? "");
        }),
      );
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
    invalidateKnowledge(qc, ws);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    // Entries are only readable while the drop event runs: take them now, walk the folders after.
    const entries = item ? [] : entriesOf(e.dataTransfer);
    if (entries.some((x) => x.isDirectory)) {
      setReading(true);
      void pickedFromEntries(entries).then(add);
    } else void add(pickedFromInput(e.dataTransfer.files));
  };

  const version = /\/revisions\/(\d+)$/.exec(baseDoc?.document?.revision ?? "")?.[1] ?? "1";
  const description = item
    ? t.contribute.versionDescription
    : target && !reviewer
      ? t.contribute.goesTo({ collection: target.displayName ?? "" })
      : t.contribute.description;

  return (
    <KnowledgeModal
      isOpen={isOpen}
      onClose={onClose}
      guard={busy}
      title={item ? t.contribute.submitVersion : t.contribute.contributeTitle}
      description={description}
      footer={
        <Button variant="primary" onPress={() => void send()} isPending={busy} isDisabled={!personal || reading || !n}>
          <SendIcon className="i" aria-hidden />
          {n > 1 ? t.contribute.sendMany(n) : t.contribute.send}
        </Button>
      }
    >
      <div
        className={clsx("ctb-body", dragging && "is-drag")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        {baseDoc ? (
          <div className="ctb-current">
            <FileIcon name={baseDoc.document?.fileName} mime={baseDoc.document?.mimeType} />
            <div className="grow">
              <div className="medium truncate" translate="no">
                {stemOf(baseDoc.displayName ?? "")}
              </div>
              <div className="t-xs muted">
                {t.contribute.currentVersion({ version })}
                {baseDoc.ancestors?.[0]?.displayName ? ` · ${baseDoc.ancestors[0].displayName}` : ""}
              </div>
            </div>
          </div>
        ) : null}
        {!personal ? (
          <p className="t-sm muted row gap-6">
            <LockIcon className="i i-sm" aria-hidden />
            {t.contribute.noCollection}
          </p>
        ) : !files.length && !reading ? (
          <button type="button" className="ctb-drop" aria-describedby="ctb-drop-hint" onClick={() => browse()}>
            <span className="medium">
              <UploadIcon className="i" aria-hidden />
              {item ? t.contribute.chooseNewFile : t.contribute.chooseFiles}
            </span>
            <span className="description" id="ctb-drop-hint">
              {item ? t.contribute.typesOne : t.contribute.types}
            </span>
          </button>
        ) : null}
        {files.length ? (
          <div className="ctb-files">
            <List>
              {files.map((x) => (
                <ListItem
                  key={x.id}
                  lead={<FileIcon name={x.file.name} />}
                  title={<span translate="no">{x.file.name}</span>}
                  description={
                    x.err ? (
                      <span className="field-error">
                        <AlertCircleIcon className="i" aria-hidden />
                        <span>{x.err}</span>
                      </span>
                    ) : busy ? (
                      <ProgressBar label={t.contribute.uploadProgress} value={Math.round(x.progress * 100)} />
                    ) : PERSONAL_RE.test(x.file.name) ? (
                      <span className="ctb-warn">
                        <AlertIcon className="i i-sm" aria-hidden />
                        <span>{t.contribute.personal}</span>
                      </span>
                    ) : (
                      <>
                        {x.where ? <span translate="no">{`${x.where} · `}</span> : null}
                        {fmtSize(x.file.size)}
                      </>
                    )
                  }
                  actions={busy ? null : <IconButton icon={XIcon} tip={t.common.remove({ name: x.file.name })} size="sm" onPress={() => setFiles(files.filter((f) => f.id !== x.id))} />}
                />
              ))}
            </List>
          </div>
        ) : null}
        {reading ? (
          <div className="ctb-more t-sm muted" role="status">
            <Spinner size="sm" />
            {t.contribute.readingFiles}
          </div>
        ) : !item && !busy && personal && (files.length || reviewer) ? (
          <div className="ctb-more">
            {files.length ? (
              <LinkButton icon={PlusIcon} onPress={() => browse()}>
                {t.contribute.addMore}
              </LinkButton>
            ) : null}
            {reviewer ? (
              <LinkButton icon={FolderIcon} onPress={() => browse(true)}>
                {t.contribute.chooseFolder}
              </LinkButton>
            ) : null}
          </div>
        ) : null}
        {!busy && (leftOut.length || capped) ? (
          // What a folder or ZIP held that can't be sent: one line per source, never one error row per file.
          <ul className="ctb-left" role="status">
            {leftOut.map((l) => (
              <li key={l.source}>
                <InfoIcon className="i i-sm" aria-hidden />
                <span>{t.contribute.leftOut({ files: plural(l.count, "file"), source: l.source })}</span>
              </li>
            ))}
            {capped ? (
              <li>
                <InfoIcon className="i i-sm" aria-hidden />
                <span>{t.contribute.capped(MAX_BATCH_FILES)}</span>
              </li>
            ) : null}
          </ul>
        ) : null}
        {!item && reviewer ? (
          <div className="ctb-fields">
            <Select value={target?.name ?? SUGGEST} onChange={(v) => setChosen(v === SUGGEST ? "" : String(v))} isDisabled={busy}>
              <Label>{t.common.collection}</Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id={SUGGEST} textValue={t.contribute.letAssistantSuggest}>
                    {t.contribute.letAssistantSuggest}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  {targets.data.map((x) => (
                    <ListBox.Item key={x.name} id={x.name ?? ""} textValue={x.displayName ?? ""}>
                      <span translate="no">{x.displayName}</span>
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        ) : null}
        {item ? (
          <div className="ctb-fields">
            <TextField value={note} onChange={setNote} maxLength={400} isRequired isInvalid={!!noteError} isDisabled={busy}>
              <Label>{t.contribute.whatChanged}</Label>
              <TextArea rows={2} placeholder={t.contribute.whatChangedPlaceholder} />
              <FieldError>{noteError}</FieldError>
            </TextField>
          </div>
        ) : null}
      </div>
    </KnowledgeModal>
  );
}

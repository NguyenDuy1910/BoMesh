"use client";

import { Button, Dropdown, Header, Label, Modal, Separator, TextArea } from "@heroui/react";
import clsx from "clsx";
import { AlertCircle, Library, Lock, Plus, Upload, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type Key, type KeyboardEvent, type ReactNode } from "react";

import { FileIcon, toast } from "@/components/ui";
import { artifactsText } from "@/i18n/messages/artifacts";
import { chatText, type ChatText } from "@/i18n/messages/chat";
import { uiText } from "@/i18n/messages/ui";
import { errorMessage } from "@/lib/api/client";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { useMessages } from "@/lib/i18n";
import { fmtSize } from "@/lib/format";
import { FileCard, MAX_ATTACHMENTS, type ComposerAttachments, type ComposerFile } from "@/modules/artifacts";
import { useRequireMember } from "@/modules/auth/gate";
import type { Item } from "@/modules/knowledge/api";
import { useItemsByName, useRecentItems } from "@/modules/knowledge/queries";
import { MATERIAL_PAGE, MaterialsPicker, docStatus, isUsableDoc, useMaterialDocs } from "@/modules/work";

import { startProblem, type StartFile, type StartProblem } from "../newChat";
import { ExampleChips } from "./ComposerChips";
import { setDraft, useDraft } from "./Composer";

/** A chosen file with what it is doing: still uploading or being prepared, or why it can't be read from. */
export interface ChosenFile extends StartFile {
  file: ComposerFile;
}

/**
 * The chosen files with their state. Work is written from a document's stored text: it needs the content and no failed
 * or unsupported processing (`isUsableDoc`). A document whose stored content is still arriving is read again until it
 * is there.
 */
export function useChosenFiles(files: ComposerAttachments): ChosenFile[] {
  const t = useMessages(chatText).compose;
  const items = useItemsByName(files.files.map((f) => f.item));
  const waiting = files.files.some((f) => f.item && items.items.get(f.item)?.document?.contentState === "PENDING");
  const refetch = useRef(items.refetch);
  refetch.current = items.refetch;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => refetch.current(), 3000);
    return () => clearInterval(timer);
  }, [waiting]);
  return files.files.map((file): ChosenFile => {
    const base = { file, name: file.name, item: file.item };
    if (file.error) return { ...base, bad: file.error };
    if (file.progress != null && file.progress < 100) return { ...base, busy: "upload" };
    if (!file.ready) return { ...base, busy: "prep" };
    const item = file.item ? items.items.get(file.item) : undefined;
    if (!item || isUsableDoc(item)) return base;
    if (item.document?.contentState === "PENDING") return { ...base, busy: "prep" };
    return { ...base, bad: docStatus(item) === "unsupported" ? t.noText : t.notProcessed };
  });
}

/** What you just read that work can be written from and isn't chosen yet, newest first. A visitor has none. */
export function useRecentDocs(chosen: readonly (string | undefined)[], limit = 3): Item[] {
  const recent = useRecentItems(8);
  const loaded = useItemsByName((recent.data ?? []).map((r) => r.item));
  const taken = new Set(chosen);
  return (recent.data ?? []).flatMap((r) => (r.item ? (loaded.items.get(r.item) ?? []) : [])).filter((i) => i.itemKind === "DOCUMENT" && !taken.has(i.name) && isUsableDoc(i)).slice(0, limit);
}

function problemText(t: ChatText["compose"], problem: StartProblem, needInput: string): string {
  if (problem.kind === "empty") return needInput;
  if (problem.kind === "bad") return t.remove({ name: problem.name, why: problem.why });
  return problem.kind === "upload" ? t.uploading({ name: problem.name }) : t.preparing({ name: problem.name });
}

/** One more entry at the end of the Add menu (Report's "Continue from my unfinished file…", "Use my department's sample layout…"). */
export interface ExtraAdd {
  id: string;
  label: string;
  icon: LucideIcon;
  onAction: () => void;
}

interface Props {
  files: ComposerAttachments;
  /** Accessible name of the chosen documents. */
  documents: string;
  placeholder: string;
  /** Said when there is neither text nor a file. */
  needInput: string;
  /** The job's setup as chips in the bar, after Add (`ComposerChips`). */
  chips?: ReactNode;
  /** One muted line under the bar on what the chips mean; none when there is nothing to say. */
  caption?: ReactNode;
  /** The chosen template's example sentences, under the text; pressing one fills the box. */
  examples?: readonly string[];
  primary: string;
  /** Documents the address asked for that the person can no longer open. */
  leftOut: number;
  /** A word on a chosen file's chip (Report's "Your draft"). */
  tagOf?: (file: ComposerFile) => string | undefined;
  extraAdd?: readonly ExtraAdd[];
  /** Starts the work from what the person typed and chose; it rejects when the server refuses. */
  onStart: (text: string, chosen: readonly ChosenFile[]) => Promise<unknown>;
  autoFocus?: boolean;
}

/**
 * Practice's and Report's composer (preview `chat-modes.js` composerHtml) — Ask's composer with the job's words, one
 * surface: the chosen documents as chips (nothing until one is chosen), the text, the chosen template's examples
 * (nothing until one is chosen), then one bar: Add documents (one menu: what you just read · the library · upload ·
 * the job's own entries), the job's setup as quiet chips, and the one primary; under it, at most one muted line. The
 * text is the shared New chat draft: it only ever holds what the person typed, an example they pressed or an
 * address's `q`; choosing documents never writes to it, and files pasted into it become documents, not their names.
 *
 * The primary stays enabled: pressed with something missing, it says what under the box and keeps saying it until it
 * is fixed. A visitor sets everything up; adding documents and starting ask them to sign in first, then go on.
 */
export function ModeComposer({ files, documents, placeholder, needInput, chips, caption, examples, primary, leftOut, tagOf, extraAdd, onStart, autoFocus = true }: Props) {
  const t = useMessages(chatText).compose;
  const draft = useDraft("new");
  const requireMember = useRequireMember();
  const chosen = useChosenFiles(files);
  const recent = useRecentDocs(files.files.map((f) => f.item));
  const fileInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const errLine = useRef<HTMLParagraphElement>(null);
  const [picking, setPicking] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  /** One piece of work per press: two quick presses both pass React state before it re-renders. */
  const starting = useRef(false);

  useEffect(() => {
    if (!autoFocus) return;
    const el = input.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);

  const problem = startProblem(draft, chosen);
  const err = tried && problem ? problemText(t, problem, needInput) : null;

  const start = async () => {
    if (starting.current) return;
    starting.current = true;
    setBusy(true);
    try {
      await onStart(draft, chosen);
      setDraft("new", "");
      files.clear();
      setTried(false);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      starting.current = false;
      setBusy(false);
    }
  };

  const create = () => {
    if (starting.current) return;
    setTried(true);
    if (problem) {
      // Nothing to write from: the quickest fix is typing a topic. Otherwise the line under the box says what waits.
      requestAnimationFrame(() => (problem.kind === "empty" ? input.current : errLine.current)?.focus());
      return;
    }
    requireMember(null, () => void start());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    create();
  };
  /* Files copied in the file manager come with their names as text: they are documents, never words in the box. */
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData.files);
    if (!pasted.length) return;
    e.preventDefault();
    requireMember(null, () => files.addFiles(pasted));
  };

  const onAdd = (key: Key) => {
    const id = String(key);
    const doc = recent.find((d) => d.name === id);
    const extra = extraAdd?.find((x) => x.id === id);
    if (doc) {
      files.addRefs([doc]);
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    } else if (id === "library") requireMember(null, () => setPicking(true));
    else if (id === "upload") requireMember(null, () => fileInput.current?.click());
    else if (extra) requireMember(null, extra.onAction);
  };

  const fill = (text: string) => {
    setDraft("new", text);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  return (
    <>
      <div className={clsx("chat-composer chat-composer--lg chat-composer--mode", err && "is-invalid")} id="chat-composer">
        {chosen.length ? (
          <div className="chat-composer__files cm-files" role="group" aria-label={documents}>
            {chosen.map((c, i) => (
              <DocChip key={c.file.key} chosen={c} tag={tagOf?.(c.file)} onRemove={() => files.remove(i)} />
            ))}
          </div>
        ) : null}
        <TextArea
          ref={input}
          className="chat-composer__input"
          id="chat-input"
          rows={2}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-describedby={err ? "cm-err" : undefined}
          aria-invalid={err && problem?.kind === "empty" ? true : undefined}
          value={draft}
          onChange={(e) => setDraft("new", e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        {examples?.length ? <ExampleChips examples={examples} onPick={fill} /> : null}
        <div className="chat-composer__bar">
          {files.count < MAX_ATTACHMENTS ? (
            <Dropdown>
              <Button size="sm" variant={files.count ? "ghost" : "secondary"} className={clsx("cm-add", files.count > 0 && "button--muted")} id="cm-add-btn" aria-label={t.addDocuments}>
                <Plus className="i" aria-hidden />
                {files.count ? t.add : t.addDocuments}
              </Button>
              <Dropdown.Popover placement="bottom start" className="cm-add-menu">
                <Dropdown.Menu aria-label={t.addDocuments} onAction={onAdd}>
                  {recent.length ? (
                    <Dropdown.Section>
                      <Header>{t.recent}</Header>
                      {recent.map((d) => (
                        <Dropdown.Item key={d.name} id={d.name} textValue={d.displayName ?? ""}>
                          <FileIcon size="sm" mime={d.document?.mimeType} name={d.document?.fileName ?? d.displayName} />
                          <Label className="truncate" translate="no">
                            {d.displayName}
                          </Label>
                        </Dropdown.Item>
                      ))}
                    </Dropdown.Section>
                  ) : null}
                  {recent.length ? <Separator /> : null}
                  <Dropdown.Item id="library" textValue={t.library}>
                    <Library className="i" aria-hidden />
                    <Label>{t.library}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="upload" textValue={t.upload}>
                    <Upload className="i" aria-hidden />
                    <Label>{t.upload}</Label>
                  </Dropdown.Item>
                  {extraAdd?.map((x) => (
                    <Dropdown.Item key={x.id} id={x.id} textValue={x.label}>
                      <x.icon className="i" aria-hidden />
                      <Label>{x.label}</Label>
                    </Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          ) : null}
          {chips}
          <span className="grow" />
          <Button variant="primary" className="cm-go" id="cm-go" isPending={busy} onPress={create}>
            {primary}
          </Button>
        </div>
        {caption ? <p className="cm-caption">{caption}</p> : null}
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          aria-label={t.chooseFiles}
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            e.target.value = "";
            if (list.length) files.addFiles(list);
          }}
        />
      </div>
      {err ? (
        <p className="field-error cm-err" id="cm-err" role="alert" tabIndex={-1} ref={errLine}>
          <AlertCircle className="i" aria-hidden />
          <span>{err}</span>
        </p>
      ) : null}
      {leftOut ? (
        <p className="cm-gone">
          <Lock className="i i-xs" aria-hidden />
          <span>{t.leftOut(leftOut)}</span>
        </p>
      ) : null}
      <LibraryDialog isOpen={picking} onClose={() => setPicking(false)} files={files} />
    </>
  );
}

/** A chosen document as its file card: the state while it isn't ready or why work can't read it, else its tag, its
 *  collection (a knowledge reference) or its size. */
function DocChip({ chosen: c, tag, onRemove }: { chosen: ChosenFile; tag?: string; onRemove: () => void }) {
  const t = useMessages(chatText).compose;
  const chip = useMessages(artifactsText).chip;
  const { file } = c;
  const uploading = c.busy === "upload";
  const state = c.bad ?? (uploading ? chip.uploading(Math.round(file.progress ?? 0)) : c.busy === "prep" ? t.preparingState : undefined);
  const meta = tag ?? (file.kind === "ref" ? file.base : file.size ? fmtSize(file.size) : undefined);
  return (
    <FileCard
      name={file.name}
      mime={file.mime}
      item={file.item}
      meta={meta}
      state={state}
      busy={c.busy}
      progress={file.progress ?? undefined}
      tone={file.error ? "danger" : c.bad ? "warn" : undefined}
      tagged={!!tag && !state}
      cover={file.cover}
      title={c.bad ?? file.name}
      onRemove={onRemove}
    />
  );
}

/** Choose from library: the documents you can read (My files included), as Work's checklist; adds them to the box. */
function LibraryDialog({ isOpen, onClose, files }: { isOpen: boolean; onClose: () => void; files: ComposerAttachments }) {
  const t = useMessages(chatText).compose;
  const ui = useMessages(uiText);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const search = useDebounced(q.trim(), SEARCH_PAUSE_MS);
  const materials = useMaterialDocs(null, { mine: true, q: search, enabled: isOpen });
  /** The selection outlives the page and search it was made on. */
  const seen = useRef(new Map<string, Item>());
  for (const d of (materials.groups ?? []).flatMap((g) => g.docs)) if (d.name) seen.current.set(d.name, d);
  const room = MAX_ATTACHMENTS - files.count;
  const n = selected.size;

  const close = () => {
    setQ("");
    setSelected(new Set());
    onClose();
  };
  const add = () => {
    files.addRefs([...selected].flatMap((name) => seen.current.get(name) ?? []));
    close();
    requestAnimationFrame(() => document.getElementById("chat-input")?.focus());
  };

  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && close()}>
      <Modal.Container size="md">
        <Modal.Dialog>
          <Modal.CloseTrigger aria-label={ui.close} />
          <Modal.Header>
            <Modal.Heading>{t.libraryTitle}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <MaterialsPicker
              groups={materials.groups}
              isPending={materials.isPending}
              error={materials.error}
              onRetry={materials.refetch}
              pager={{ page: materials.page, pageSize: MATERIAL_PAGE, total: materials.total, hasNext: materials.hasNext, onPageChange: materials.setPage }}
              selected={selected}
              onChange={setSelected}
              q={q}
              onQ={setQ}
              max={room}
            />
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="ghost">
              {ui.cancel}
            </Button>
            <Button variant="primary" onPress={add} isDisabled={!n || n > room}>
              <Plus className="i" aria-hidden />
              {t.addN(n)}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

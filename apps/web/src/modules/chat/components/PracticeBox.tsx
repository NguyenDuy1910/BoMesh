"use client";

import { Button, Dropdown, Label, Modal, TextArea } from "@heroui/react";
import clsx from "clsx";
import { AlertCircle, Library, Lock, Plus, Upload } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Segmented, toast } from "@/components/ui";
import { chatText } from "@/i18n/messages/chat";
import { uiText } from "@/i18n/messages/ui";
import { errorMessage } from "@/lib/api/client";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { useMessages } from "@/lib/i18n";
import { AttachmentChip, MAX_ATTACHMENTS, type ComposerAttachments, type ComposerFile } from "@/modules/artifacts";
import { useRequireMember } from "@/modules/auth/gate";
import type { Item } from "@/modules/knowledge/api";
import { useItemsByName } from "@/modules/knowledge/queries";
import {
  MATERIAL_PAGE,
  MaterialsPicker,
  defaultTitle,
  docStatus,
  generationInstructions,
  isUsableDoc,
  useMaterialDocs,
  useStartWork,
  type QuizFormat,
} from "@/modules/work";

import { EXAM_MINUTES, QUESTION_COUNTS, type Difficulty, type PracticeOptions } from "../newChat";
import { setDraft, useDraft } from "./Composer";

/** What a chosen file is doing: still uploading or being prepared, or why it can't be a source. */
interface FileState {
  busy?: "upload" | "prep";
  bad?: string;
}

/** A quiz is read from a document's stored text: it needs the content and no failed or unsupported processing (`isUsableDoc`). */
function stateOf(f: ComposerFile, item: Item | undefined, t: { noText: string; notProcessed: string }): FileState {
  if (f.error) return { bad: f.error };
  if (f.progress != null && f.progress < 100) return { busy: "upload" };
  if (!f.ready) return { busy: "prep" };
  if (!item) return {};
  if (item.document?.contentState === "PENDING") return { busy: "prep" };
  if (isUsableDoc(item)) return {};
  return { bad: docStatus(item) === "unsupported" ? t.noText : t.notProcessed };
}

interface Props {
  files: ComposerAttachments;
  options: PracticeOptions;
  onOptions: (next: Partial<PracticeOptions>) => void;
  /** Documents the address asked for that the person can no longer open. */
  leftOut: number;
  /** The quiz is generating (its page is open): New chat goes back to Ask. */
  onCreated: () => void;
  autoFocus?: boolean;
}

/**
 * New chat in Practice (preview `chat-modes.js`): the box sets the quiz up in place. With no document it is a drop zone with
 * Upload and Choose from library; with documents, their list, then Questions, Difficulty, Format and (Mock exam only) Minutes,
 * one line on what the format means, the focus line (the composer's draft) and the one primary. The primary stays enabled:
 * pressed with something missing, it says what under the box and keeps saying it until it is fixed. A visitor sees it all;
 * adding documents (upload or library: a visitor's list withholds what a quiz needs) asks them to sign in first, then goes on.
 * Creating starts the generation (`useStartWork`) and opens its page, like Work does.
 */
export function PracticeBox({ files, options: o, onOptions, leftOut, onCreated, autoFocus = true }: Props) {
  const t = useMessages(chatText).practice;
  const draft = useDraft("new");
  const requireMember = useRequireMember();
  const startWork = useStartWork();
  const fileInput = useRef<HTMLInputElement>(null);
  const focusInput = useRef<HTMLTextAreaElement>(null);
  const errLine = useRef<HTMLParagraphElement>(null);
  const [picking, setPicking] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  /** One quiz per press: two quick presses both pass React state before it re-renders. */
  const creating = useRef(false);

  const items = useItemsByName(files.files.map((f) => f.item));
  const states = files.files.map((f) => ({ f, s: stateOf(f, f.item ? items.items.get(f.item) : undefined, t) }));
  /* A document whose stored content is still arriving is read again until it is there. */
  const waiting = files.files.some((f) => f.item && items.items.get(f.item)?.document?.contentState === "PENDING");
  const refetch = useRef(items.refetch);
  refetch.current = items.refetch;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => refetch.current(), 3000);
    return () => clearInterval(timer);
  }, [waiting]);

  useEffect(() => {
    if (!autoFocus) return;
    const el = focusInput.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);

  /** What stops Create, first thing first; null when the quiz can be created. */
  const problem = (() => {
    if (!files.count) return t.needDoc;
    const up = states.find((x) => x.s.busy === "upload");
    if (up) return t.uploading({ name: up.f.name });
    const prep = states.find((x) => x.s.busy === "prep");
    if (prep) return t.preparing({ name: prep.f.name });
    const bad = states.find((x) => x.s.bad);
    if (bad) return t.remove({ name: bad.f.name, why: bad.s.bad! });
    return null;
  })();
  const err = tried ? problem : null;

  const start = async () => {
    if (creating.current) return;
    creating.current = true;
    const sources = files.files.flatMap((f) => (f.item ? [f.item] : []));
    const count = o.count === "auto" ? undefined : o.count;
    const options = { count: o.count, mix: o.mix, focus: draft.trim() || undefined };
    setBusy(true);
    try {
      await startWork({
        kind: "QUIZ",
        workflow: "QUIZ",
        title: defaultTitle("QUIZ", { docNames: files.files.map((f) => f.name), options, format: o.format }),
        sources,
        instructions: generationInstructions("QUIZ", options),
        format: o.format,
        minutes: o.format === "exam" ? o.minutes : undefined,
        count,
      });
      setDraft("new", "");
      files.clear();
      setTried(false);
      onCreated();
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };

  const create = () => {
    if (creating.current) return;
    setTried(true);
    if (problem) {
      requestAnimationFrame(() => (files.count ? errLine.current : document.getElementById("cm-upload"))?.focus());
      return;
    }
    requireMember(null, () => void start());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    create();
  };

  return (
    <>
      <div className={clsx("chat-composer chat-composer--lg chat-composer--mode", err && "is-invalid")} id="chat-composer">
        {files.count ? (
          <div className="chat-composer__files" role="group" aria-label={t.documents}>
            {files.files.map((file, i) => (
              <AttachmentChip key={file.key} file={file} onRemove={() => files.remove(i)} />
            ))}
          </div>
        ) : (
          <div className="cm-drop" role="group" aria-labelledby="cm-drop-h">
            <Upload className="cm-drop__icon" aria-hidden />
            <p className="cm-drop__title" id="cm-drop-h">
              {t.dropTitle}
            </p>
            <p className="cm-drop__note">{t.dropNote}</p>
            <div className="cm-drop__acts">
              <Button size="sm" variant="secondary" id="cm-upload" onPress={() => requireMember(null, () => fileInput.current?.click())}>
                <Upload className="i" aria-hidden />
                {t.upload}
              </Button>
              <Button size="sm" variant="secondary" onPress={() => requireMember(null, () => setPicking(true))}>
                <Library className="i" aria-hidden />
                {t.library}
              </Button>
            </div>
          </div>
        )}
        {files.count ? <PracticeOptionsRows options={o} onOptions={onOptions} /> : null}
        <TextArea
          ref={focusInput}
          className="chat-composer__input"
          id="chat-input"
          rows={2}
          placeholder={t.placeholder}
          aria-label={t.placeholder}
          aria-describedby={err ? "cm-err" : undefined}
          value={draft}
          onChange={(e) => setDraft("new", e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="chat-composer__bar">
          {files.count && files.count < MAX_ATTACHMENTS ? (
            <Dropdown>
              <Button size="sm" variant="ghost" className="button--muted" id="cm-add-btn">
                <Plus className="i" aria-hidden />
                {t.addMenu}
              </Button>
              <Dropdown.Popover placement="bottom start">
                <Dropdown.Menu aria-label={t.addMenu} onAction={(key) => (key === "upload" ? fileInput.current?.click() : setPicking(true))}>
                  <Dropdown.Item id="library" textValue={t.libraryMenu}>
                    <Library className="i" aria-hidden />
                    <Label>{t.libraryMenu}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="upload" textValue={t.uploadMenu}>
                    <Upload className="i" aria-hidden />
                    <Label>{t.uploadMenu}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          ) : null}
          <span className="grow" />
          {files.count ? <span className="t-xs muted num chat-composer__count">{files.count}/{MAX_ATTACHMENTS}</span> : null}
          <Button variant="primary" className="cm-go" id="cm-go" isPending={busy} onPress={create}>
            {t.create(o.format)}
          </Button>
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          aria-label={t.upload}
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

/** Questions · Difficulty · Format · Minutes (Mock exam only), then one line on what the format means. */
function PracticeOptionsRows({ options: o, onOptions }: { options: PracticeOptions; onOptions: (next: Partial<PracticeOptions>) => void }) {
  const t = useMessages(chatText).practice;
  const row = (label: string, control: ReactNode) => (
    <div className="cm-row">
      <span className="cm-row__label" aria-hidden>
        {label}
      </span>
      {control}
    </div>
  );
  return (
    <div className="cm-rows">
      {row(
        t.questions,
        <Segmented
          label={t.questions}
          value={String(o.count)}
          options={[{ value: "auto", label: t.auto }, ...QUESTION_COUNTS.map((n) => ({ value: String(n), label: String(n) }))]}
          onChange={(v) => onOptions({ count: v === "auto" ? "auto" : (Number(v) as PracticeOptions["count"]) })}
        />,
      )}
      {row(
        t.difficulty,
        <Segmented<Difficulty>
          label={t.difficulty}
          value={o.mix}
          options={[
            { value: "easy", label: t.easy },
            { value: "balanced", label: t.balanced },
            { value: "hard", label: t.hard },
          ]}
          onChange={(mix) => onOptions({ mix })}
        />,
      )}
      {row(
        t.format,
        <Segmented<QuizFormat>
          label={t.format}
          value={o.format}
          options={[
            { value: "practice", label: t.practiceFormat },
            { value: "exam", label: t.exam },
          ]}
          onChange={(format) => onOptions({ format })}
        />,
      )}
      {o.format === "exam"
        ? row(
            t.minutes,
            <Segmented
              label={t.minutes}
              value={String(o.minutes)}
              options={EXAM_MINUTES.map((n) => ({ value: String(n), label: String(n) }))}
              onChange={(v) => onOptions({ minutes: Number(v) as PracticeOptions["minutes"] })}
            />,
          )
        : null}
      <p className="cm-rows__note">{o.format === "exam" ? t.examNote : t.practiceNote}</p>
    </div>
  );
}

/** Choose from library: the documents you can read (My files included), as Work's checklist; adds them to the box. */
function LibraryDialog({ isOpen, onClose, files }: { isOpen: boolean; onClose: () => void; files: ComposerAttachments }) {
  const t = useMessages(chatText).practice;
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
            <Modal.Heading>{t.library}</Modal.Heading>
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
              {t.add(n)}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

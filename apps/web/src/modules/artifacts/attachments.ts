"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

import { artifactsText } from "@/i18n/messages/artifacts";
import { errorMessage } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { toast } from "@/components/ui";
import { uploadDocument, mimeOf, type DocumentCover, type Item } from "@/modules/knowledge/api";

/** Most files on one message, and the largest upload (preview `MAX`, `MAXB`). */
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 100 * 1048576;
const BLOCKED = /\.(mp4|mov|avi|mkv|exe|dmg|iso|app|msi)$/i;

/** What a file card shows: an attached file on a sent message, or one in the composer. */
export interface ChipFile {
  name: string;
  mime?: string;
  /** Size in bytes, when known. */
  size?: number;
  /** The first page (`document.cover`), when the item came with one. */
  cover?: DocumentCover;
  /** Full item name of the document (`workspaces/w/items/i`). */
  item?: string;
  /** `ref`: a knowledge document read in place; `upload`: a file saved to My files. */
  kind?: "upload" | "ref";
  /** Collection name of a reference. */
  base?: string;
  /** A reference the reader can no longer open. */
  locked?: boolean;
  /** Upload progress 0–100 while uploading. */
  progress?: number | null;
  ready?: boolean;
  /** Why it can't be attached. */
  error?: string;
}

export interface ComposerFile extends ChipFile {
  key: string;
  kind: "upload" | "ref";
  ready: boolean;
  /** A quick start's sample document: it has no item until the message is sent. */
  sample?: SampleFile;
}

export interface SampleFile {
  /** Sample ID (CopySample). */
  id: string;
  /** The template its request makes; empty for a question. */
  template: string;
  /** The picture of the document. */
  coverUri: string;
  /** The request that came with it. */
  prompt: string;
  /** The same request, for a file of the person's own. */
  own: string;
}

/** A sent attachment's chip from its item: an upload shows its file name, a knowledge reference its title. */
export function chipFileFromItem(item: Item, personalCollection?: string): ChipFile {
  const personal = !!personalCollection && (item.parentItem === personalCollection || item.ancestors?.some((a) => a.name === personalCollection));
  const upload = personal || item.document?.purpose === "CONVERSATION_ATTACHMENT";
  return {
    name: (upload ? item.document?.fileName || item.displayName : item.displayName || item.document?.fileName) || textOf(artifactsText).file.file,
    mime: item.document?.mimeType,
    item: item.name,
    kind: upload ? "upload" : "ref",
    base: item.ancestors?.[0]?.displayName,
    size: item.document?.sizeBytes ? Number(item.document.sizeBytes) : undefined,
    cover: item.document?.cover,
    ready: true,
  };
}

/* ═══════════════ Per-composer store ═══════════════ */

const stores = new Map<string, ComposerFile[]>();
const uploads = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const EMPTY: ComposerFile[] = [];

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function set(key: string, next: ComposerFile[]) {
  stores.set(key, next);
  listeners.forEach((listener) => listener());
}
function patch(key: string, fileKey: string, change: Partial<ComposerFile>) {
  const files = stores.get(key);
  if (files?.some((f) => f.key === fileKey)) set(key, files.map((f) => (f.key === fileKey ? { ...f, ...change } : f)));
}

let seq = 0;
/** What is attached but a sample: the person's own files take its place. */
const ownFiles = (key: string) => (stores.get(key) ?? []).filter((f) => !f.sample);

export interface ComposerAttachments {
  files: ComposerFile[];
  count: number;
  /** No upload in flight: the message can be sent. */
  ready: boolean;
  /** Item names for `ConverseRequest.attachments`. */
  attachments: string[];
  /** `fullText`: what to say when the files pass the limit (a message's files by default). */
  addFiles: (files: FileList | File[], options?: { fullText?: string }) => void;
  addRefs: (items: Item[]) => void;
  /** Attaches a sample document in place of another; false when the person's own files are there, which stay. */
  offerSample: (name: string, sample: SampleFile) => boolean;
  remove: (index: number) => void;
  clear: () => void;
}

/**
 * Files on the message being written, per composer (`key` = "new",
 * "proj:<id>" or a conversation id), kept while navigating. Uploads go to the
 * caller's "My files" as CONVERSATION_ATTACHMENT documents; knowledge
 * documents are referenced in place (preview `addFiles`, `wk-pick-add`).
 */
export function useComposerFiles(key: string): ComposerAttachments {
  const { id: ws, member } = useWorkspace();
  const personal = member?.personalCollection;
  const storeKey = `${ws}:${key}`;
  const files = useSyncExternalStore(subscribe, () => stores.get(storeKey) ?? EMPTY, () => EMPTY);

  const addFiles = useCallback(
    (list: FileList | File[], { fullText }: { fullText?: string } = {}) => {
      const t = textOf(artifactsText).attach;
      const current = ownFiles(storeKey);
      const fresh: { file: File; entry: ComposerFile }[] = [];
      for (const file of Array.from(list)) {
        if (current.length >= MAX_ATTACHMENTS) {
          toast(fullText ?? t.tooMany(MAX_ATTACHMENTS), { tone: "accent" });
          break;
        }
        const entry: ComposerFile = { key: `f${++seq}`, name: file.name, mime: mimeOf(file), size: file.size, kind: "upload", ready: false, progress: 0 };
        if (BLOCKED.test(file.name)) Object.assign(entry, { error: t.blocked, progress: null });
        else if (file.size > MAX_ATTACHMENT_BYTES) Object.assign(entry, { error: t.tooLarge, progress: null });
        else if (!personal) Object.assign(entry, { error: t.myFilesNotReady, progress: null });
        else fresh.push({ file, entry });
        current.push(entry);
      }
      set(storeKey, current);
      if (!fresh.length) return;
      void Promise.all(
        fresh.map(async ({ file, entry }) => {
          const controller = new AbortController();
          uploads.set(entry.key, controller);
          try {
            const item = await uploadDocument(
              ws,
              { parentItem: personal!, file, displayName: file.name.replace(/\.[^.]+$/, ""), purpose: "CONVERSATION_ATTACHMENT" },
              (fraction) => patch(storeKey, entry.key, { progress: Math.round(fraction * 100) }),
              controller.signal,
            );
            patch(storeKey, entry.key, { item: item.name, ready: true, progress: null, mime: item.document?.mimeType ?? entry.mime });
            return true;
          } catch (error) {
            if (!controller.signal.aborted) patch(storeKey, entry.key, { error: errorMessage(error), progress: null });
            return false;
          } finally {
            uploads.delete(entry.key);
          }
        }),
      ).then((done) => {
        const added = fresh.filter((_, i) => done[i]);
        const text = textOf(artifactsText).attach;
        if (added.length) toast(added.length > 1 ? text.addedMany(added.length) : text.addedOne(added[0]!.file.name));
      });
    },
    [personal, storeKey, ws],
  );

  const addRefs = useCallback(
    (items: Item[]) => {
      const current = ownFiles(storeKey);
      for (const item of items) {
        if (current.length >= MAX_ATTACHMENTS || current.some((f) => f.item === item.name)) continue;
        current.push({ ...chipFileFromItem(item, personal), key: `f${++seq}`, kind: "ref", ready: true });
      }
      set(storeKey, current);
    },
    [personal, storeKey],
  );

  const offerSample = useCallback(
    (name: string, sample: SampleFile) => {
      if (ownFiles(storeKey).length) return false;
      set(storeKey, [{ key: `f${++seq}`, name, mime: "application/pdf", kind: "ref", base: textOf(artifactsText).chip.sample, ready: true, cover: { kind: "PAGE", imageUri: sample.coverUri }, sample }]);
      return true;
    },
    [storeKey],
  );

  const remove = useCallback(
    (index: number) => {
      const current = stores.get(storeKey) ?? [];
      const gone = current[index];
      if (gone) uploads.get(gone.key)?.abort();
      set(storeKey, current.filter((_, i) => i !== index));
    },
    [storeKey],
  );

  const clear = useCallback(() => set(storeKey, []), [storeKey]);

  return useMemo(
    () => ({
      files,
      count: files.length,
      ready: files.every((f) => f.ready || !!f.error),
      attachments: files.filter((f) => f.ready && f.item).map((f) => f.item!),
      addFiles,
      addRefs,
      offerSample,
      remove,
      clear,
    }),
    [addFiles, addRefs, clear, files, offerSample, remove],
  );
}

"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { toast } from "@/components/ui/Toast";
import { libraryText } from "@/i18n/messages/library";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useRequireMember } from "@/modules/auth/gate";
import { createIngestionRun } from "@/modules/curation/api";

import { uploadDocument } from "../api";
import { pickFiles } from "../file-picker";
import { fileProblem } from "../model";
import { invalidateKnowledge } from "../queries";
import { expandPicked, MAX_BATCH_FILES, pickedFromInput, type Picked } from "../upload-sources";

/** A file on its way into My files. */
export interface Upload {
  id: number;
  workspace: string;
  name: string;
  size: number;
  /** 0–1. */
  progress: number;
}

interface State {
  uploads: readonly Upload[];
  /** Item names whose preparation was just asked for: they read `PENDING` until a worker picks them up. */
  preparing: ReadonlySet<string>;
}

/** Files uploaded at the same time; a folder can bring up to `MAX_BATCH_FILES`. */
const UPLOAD_PARALLEL = 4;
const EMPTY: State = { uploads: [], preparing: new Set() };

/* Kept outside the page: an upload goes on while its owner looks at something else. */
let state = EMPTY;
let seq = 0;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};
const patch = (id: number, progress: number) => set({ uploads: state.uploads.map((u) => (u.id === id ? { ...u, progress } : u)) });
const drop = (id: number) => set({ uploads: state.uploads.filter((u) => u.id !== id) });

export function useMyFilesUploads(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
    () => EMPTY,
  );
}

/** Asks the system to read files of My files, so their owner can ask about them. */
export async function prepareFiles(qc: QueryClient, workspace: string, items: readonly string[]) {
  set({ preparing: new Set([...state.preparing, ...items]) });
  try {
    await createIngestionRun(workspace, { selector: { items } });
  } catch {
    const left = new Set(state.preparing);
    items.forEach((i) => left.delete(i));
    set({ preparing: left });
    toast(textOf(libraryText).files.prepareFailed, { tone: "danger" });
  }
  invalidateKnowledge(qc, workspace);
}

/**
 * Upload straight into My files (preview `uploadToMyFiles`): no dialog and nothing to press afterwards. Each file shows on
 * the page at once with its progress, then is prepared on its own. A ZIP or a folder adds the documents inside it. What
 * can't be added is said once, in one toast.
 */
async function addToMyFiles(qc: QueryClient, workspace: string, parentItem: string, picked: Picked[]) {
  const t = textOf(libraryText).files;
  const { added, leftOut, unreadable } = await expandPicked(picked, (f) => !fileProblem(f));
  const good = added.filter((a) => !fileProblem(a.file)).map((a) => a.file);
  const files = good.slice(0, MAX_BATCH_FILES);
  const bad = [...added.filter((a) => fileProblem(a.file)).map((a) => a.file.name), ...unreadable.map((f) => f.name)];
  const refused = bad.length + leftOut.reduce((n, l) => n + l.count, 0) + good.length - files.length;
  if (refused) toast(refused === 1 && bad.length ? t.refusedOne({ name: bad[0] }) : t.refused(refused), { tone: "danger" });
  if (!files.length) return;

  const queue = files.map((file) => ({ file, id: ++seq }));
  set({ uploads: [...queue.map(({ file, id }) => ({ id, workspace, name: file.name, size: file.size, progress: 0 })), ...state.uploads] });
  const done: string[] = [];
  const failed: File[] = [];
  await Promise.all(
    Array.from({ length: Math.min(UPLOAD_PARALLEL, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { file, id } = next;
        try {
          const doc = await uploadDocument(workspace, { parentItem, file }, (p) => patch(id, p));
          if (doc.name) done.push(doc.name);
        } catch {
          failed.push(file);
        }
        drop(id);
        invalidateKnowledge(qc, workspace);
      }
    }),
  );
  if (failed.length) {
    toast(failed.length === 1 ? t.uploadFailedOne({ name: failed[0].name }) : t.uploadFailed(failed.length), {
      tone: "danger",
      action: { label: t.retry, onPress: () => void addToMyFiles(qc, workspace, parentItem, pickedFromInput(failed)) },
    });
  }
  if (done.length) await prepareFiles(qc, workspace, done);
}

/** Upload's file picker straight away, and files dropped on the page (a visitor signs in first). */
export function useAddToMyFiles() {
  const { id, member } = useWorkspace();
  const qc = useQueryClient();
  const requireMember = useRequireMember();
  const parent = member?.personalCollection;
  const add = (picked: Picked[]) => {
    if (parent) void addToMyFiles(qc, id, parent, picked);
  };
  /** `onAdded` runs once something was picked. */
  const pick = (onAdded?: () => void) =>
    requireMember(null, () => {
      void pickFiles().then((files) => {
        if (!files.length) return;
        add(pickedFromInput(files));
        onAdded?.();
      });
    });
  return { add, pick };
}

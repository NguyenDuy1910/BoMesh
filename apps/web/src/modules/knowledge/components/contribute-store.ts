"use client";

import { canPickFiles, pickFiles } from "../file-picker";
import { createOverlayStore } from "./dialog-store";

export interface ContributeOptions {
  /** Preselected collection (item name or ID). */
  collection?: string;
  /** A folder of `collection` (its Contents): where the files land while they stay in that collection. */
  folder?: string;
  /** Submit a new version of this published document (item name or ID). */
  item?: string;
  /** Files already picked. */
  files?: readonly File[];
}

const store = createOverlayStore<ContributeOptions>();

/**
 * Contribute (preview `A['contribute']`): the file picker first, then the dialog with the files in it; cancelling the
 * picker opens nothing. Where no picker can open (right after signing in) the dialog opens with its drop zone, and a new
 * version opens on the document it replaces. Rendered by `<ContributeHost/>`, which loads the dialog on first open.
 */
export function openContribute(options: ContributeOptions = {}) {
  if (options.item || options.files || !canPickFiles()) {
    store.open(options);
    return;
  }
  void pickFiles().then((files) => {
    if (files.length) store.open({ ...options, files });
  });
}

/** Current Contribute request (for `<ContributeHost/>`). */
export const useContributeRequest = store.useCurrent;
export const closeContribute = store.close;

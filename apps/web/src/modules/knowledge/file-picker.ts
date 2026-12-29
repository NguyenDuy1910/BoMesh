import { CONTRIBUTE_TYPES } from "./model";

const ACCEPT = CONTRIBUTE_TYPES.map((x) => `.${x}`).join(",");

export interface PickOptions {
  multiple?: boolean;
  /** Pick a folder instead of files: a picker opens one or the other, never both. */
  folder?: boolean;
  /** Offer ZIP archives, which open into the documents inside them (`upload-sources.ts`). */
  zip?: boolean;
}

/** Browsers open the file picker only while a click or key press is being handled. */
export const canPickFiles = () => typeof navigator !== "undefined" && navigator.userActivation?.isActive !== false;

/** The system file picker; resolves with what was picked, `[]` when it was cancelled. */
export function pickFiles({ multiple = true, folder = false, zip = true }: PickOptions = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.hidden = true;
    input.multiple = multiple;
    if (folder) input.webkitdirectory = true;
    else input.accept = zip ? `${ACCEPT},.zip` : ACCEPT;
    const done = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => done([...(input.files ?? [])]));
    input.addEventListener("cancel", () => done([]));
    // Safari only opens the picker of an input that is in the document.
    document.body.append(input);
    input.click();
  });
}

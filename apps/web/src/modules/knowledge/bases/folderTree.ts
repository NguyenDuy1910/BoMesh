import { collectionsText } from "@/i18n/messages/collections";
import { textOf } from "@/lib/i18n";

import type { CollectionImportRow } from "./api";

/**
 * Folder-tree file for Import folders (preview `features/knowledge.js` `parseFolderTree`): pure functions. The file is
 * JSON — `{"folders": [Node…]}` or a bare `[Node…]`, `Node = {name, description?, folders?}`; unknown keys are ignored —
 * and is flattened depth-first (parents before children) into ImportCollections rows, so row N is the Nth folder of
 * the file. Matching, limits per name and depth, and the skip reasons are the server's (`items/{item}:importCollections`).
 */

export const MAX_ROWS = 1000;
export const DESCRIPTION_MAX = 2000;

export type FolderTree = { rows: CollectionImportRow[] } | { error: string };

const isObject = (v: unknown): v is object => !!v && typeof v === "object" && !Array.isArray(v);

export function parseFolderTree(text: string): FolderTree {
  const t = textOf(collectionsText).folderFile;
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\ufeff/, ""));
  } catch {
    return { error: t.notJson };
  }
  let top: [readonly unknown[], string];
  if (Array.isArray(data)) top = [data, "$"];
  else if (isObject(data) && "folders" in data && Array.isArray(data.folders)) top = [data.folders, "$.folders"];
  else return { error: t.notList };

  const rows: CollectionImportRow[] = [];
  const walk = (list: readonly unknown[], at: string, path: readonly string[]): string => {
    for (const [i, node] of list.entries()) {
      const here = `${at}[${i}]`;
      const name = isObject(node) && "name" in node ? node.name : undefined;
      if (!isObject(node) || typeof name !== "string") return t.noName({ at: here });
      const description = "description" in node ? node.description : undefined;
      const folders = "folders" in node ? node.folders : undefined;
      if (description != null && typeof description !== "string") return t.descriptionNotText({ at: here });
      if (typeof description === "string" && description.length > DESCRIPTION_MAX) return t.descriptionTooLong({ at: here });
      if (folders != null && !Array.isArray(folders)) return t.foldersNotList({ at: here });
      const p = [...path, name.trim()];
      const desc = typeof description === "string" ? description.trim() : "";
      rows.push(desc ? { path: p, description: desc } : { path: p });
      const error = Array.isArray(folders) ? walk(folders, `${here}.folders`, p) : "";
      if (error) return error;
    }
    return "";
  };
  const error = walk(top[0], top[1], []);
  if (error) return { error };
  if (!rows.length) return { error: t.empty };
  if (rows.length > MAX_ROWS) return { error: t.tooMany };
  return { rows };
}

/** Download template in the interface language: a small tree with the optional description. */
export function templateJson(): string {
  const t = textOf(collectionsText).folderFile.template;
  const template = {
    folders: [
      {
        name: t.faculty,
        description: t.facultyDescription,
        folders: [{ name: t.slides }, { name: t.exams, description: t.examsDescription }],
      },
      { name: t.forms },
    ],
  };
  return JSON.stringify(template, null, 2) + "\n";
}

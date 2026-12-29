"use client";

import { listItems, quote } from "../api";

/** Library calls the knowledge core doesn't cover: the caller's "My files" (`Member.personalCollection`). */

/** What My files holds: the documents in the caller's personal collection. */
export const myFilesFilter = (personalCollection: string) => `parentItem = ${quote(personalCollection)} AND itemKind = DOCUMENT`;

/** One page of My files, newest first: everything the member uploaded or the assistant made for them — files added here, files
 *  attached in New chat (`CONVERSATION_ATTACHMENT`) and the copy of each artifact (item_model.md §4.5; an ordinary document,
 *  nothing marks it) alike; `search` narrows it (more filter clauses). */
export function listMyFiles(workspace: string, personalCollection: string, { search, pageSize, pageToken }: { search: string; pageSize: number; pageToken?: string }) {
  const mine = myFilesFilter(personalCollection);
  return listItems(workspace, { filter: search ? `${mine} AND ${search}` : mine, orderBy: "updateTime desc", view: "FULL", pageSize, pageToken });
}

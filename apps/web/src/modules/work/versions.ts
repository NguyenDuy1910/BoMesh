/**
 * The version history as a page lists it. A report is saved once per pause in typing, so its history is long and each
 * version is a whole text: the list is read a page at a time, and a version's text is counted and then let go.
 * Pure: no React, no I/O.
 */

/** A version as the list keeps it: what made it, when, and how long its text was (null: not a text). */
export interface VersionRow {
  n: number;
  /** Revision resource name. */
  name: string;
  summary: string;
  author: "you" | "assistant";
  createTime: string | undefined;
  words: number | null;
}

export function versionRow(version: Omit<VersionRow, "words"> & { text: string | undefined }, count: (text: string) => number): VersionRow {
  return { n: version.n, name: version.name, summary: version.summary, author: version.author, createTime: version.createTime, words: version.text === undefined ? null : count(version.text) };
}

/**
 * `known` with `more` added, oldest first: one row per revision number, the one already known kept (a stored
 * revision never changes). Pages read at different moments overlap when new versions were saved in between; a
 * version is never listed twice and none is dropped.
 */
export function mergeVersions<V extends { n: number }>(known: readonly V[], more: readonly V[]): V[] {
  const byNumber = new Map(known.map((v) => [v.n, v]));
  for (const v of more) if (!byNumber.has(v.n)) byNumber.set(v.n, v);
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}

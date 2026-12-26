/**
 * The working copy of a report between the page and the server: what the person sees (`text`), what the server last
 * agreed to (`base` at `revision`), and what travels in between. One rule runs through every case — text the person
 * typed is never replaced by text read from the server: a read that is older than our own commit is ignored, a newer
 * one waits as `theirs` until the person reloads, and a reload re-applies what they typed where it still fits and
 * keeps the rest for them to copy. Pure: no React, no I/O; the hook (`useReportDoc`) only schedules.
 */

export type SaveStatus = "saved" | "waiting" | "saving" | "failed" | "conflict";

/** An open block editor: the span of the body its text area shows. A header edit (a panel) leaves it open. */
export interface EditSession {
  /** Offset into the body where the block starts. */
  at: number;
  length: number;
}

export interface DocState {
  /** The server text the working copy last agreed with, and its revision name. */
  base: string;
  revision: string;
  /** What the person sees and edits. */
  text: string;
  /** The text of a commit in flight. */
  sending: string | null;
  status: SaveStatus;
  /** Why the last commit failed. */
  error: string | null;
  /** A newer server revision that arrived while typed text was unsaved. */
  theirs: { revision: string; text: string } | null;
  /** Typed text a reload could not place; shown until dismissed. */
  kept: string | null;
  session: EditSession | null;
}

export type DocEvent =
  /** The whole text changed (a structural edit, a panel). Closes the session when the body moved. */
  | { type: "edit"; text: string }
  | { type: "open"; at: number; length: number }
  /** The open editor's text. */
  | { type: "type"; draft: string }
  | { type: "close" }
  /** A commit starts with the current text. */
  | { type: "send" }
  /** The commit became `revision`. */
  | { type: "sent"; revision: string }
  | { type: "failed"; message: string }
  /** The server refused the commit because the report moved on (409). */
  | { type: "conflict" }
  /** A revision read from the server. */
  | { type: "server"; revision: string; text: string }
  /** The person takes the server's version; what they typed is re-applied or kept. */
  | { type: "reload" }
  | { type: "dismissKept" };

export const emptyDoc: DocState = { base: "", revision: "", text: "", sending: null, status: "saved", error: null, theirs: null, kept: null, session: null };

/** `workspaces/w/artifacts/a/revisions/3` → 3 (0 for none). */
export function revisionNumber(name: string | null | undefined): number {
  const n = Number((name ?? "").split("/").pop());
  return Number.isFinite(n) ? n : 0;
}

/** Where the body starts in a report's text (after the header's closing fence); 0 for text without a header. */
export function bodyStart(text: string): number {
  if (!text.startsWith("---\n")) return 0;
  const end = text.indexOf("\n---\n", 3);
  return end < 0 ? 0 : end + 5;
}

/**
 * The text the page lays out: the open editor's span stands as the one `slot` paragraph, so the layout is the same
 * string for every key typed and nothing around the editor is laid out again.
 */
export function layoutText(state: Pick<DocState, "text" | "session">, slot: string): string {
  const s = state.session;
  if (!s) return state.text;
  const at = bodyStart(state.text) + s.at;
  return state.text.slice(0, at) + slot + state.text.slice(at + s.length);
}

/**
 * Whether two moments of the working copy differ by nothing but what is typed in the open editor: the same editor at
 * the same place, the same text before and after it. Then the layout is the same, and what is read from the whole
 * text (numbers, the reference list, the checks) can wait for a pause in typing.
 */
export function onlyTyped(a: Pick<DocState, "text" | "session">, b: Pick<DocState, "text" | "session">): boolean {
  if (!a.session || !b.session || a.session.at !== b.session.at) return false;
  const from = bodyStart(a.text) + a.session.at;
  if (from !== bodyStart(b.text) + b.session.at) return false;
  if (a.text.length - a.session.length !== b.text.length - b.session.length) return false;
  return a.text.startsWith(b.text.slice(0, from)) && a.text.endsWith(b.text.slice(from + b.session.length));
}

function statusOf(state: Pick<DocState, "text" | "base" | "sending" | "theirs">, failed = false): SaveStatus {
  if (state.theirs && state.text !== state.base) return "conflict";
  if (state.sending !== null) return "saving";
  if (state.text === state.base) return "saved";
  return failed ? "failed" : "waiting";
}

/** The first and last lines that differ between two texts, as a range of `a` and its replacement from `b`. */
function changed(a: readonly string[], b: readonly string[]): { start: number; end: number; lines: string[] } {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let tail = 0;
  while (tail < a.length - start && tail < b.length - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { start, end: a.length - tail, lines: b.slice(start, b.length - tail) };
}

/**
 * Puts the person's change (`base` → `mine`) onto the server's newer text (`theirs`). When the two changed different
 * lines both are kept; when they touched the same lines the server's text stands and the person's lines come back as
 * `kept`, so nothing typed is lost.
 */
export function rebase(base: string, mine: string, theirs: string): { text: string; kept: string | null } {
  if (mine === base || mine === theirs) return { text: theirs, kept: null };
  if (theirs === base) return { text: mine, kept: null };
  const b = base.split("\n");
  const t = theirs.split("\n");
  const my = changed(b, mine.split("\n"));
  const their = changed(b, t);
  const bothInsertHere = my.start === my.end && their.start === their.end && my.start === their.start;
  if (my.end <= their.start && !bothInsertHere) return { text: [...t.slice(0, my.start), ...my.lines, ...t.slice(my.end)].join("\n"), kept: null };
  if (their.end <= my.start && !bothInsertHere) {
    const shift = their.lines.length - (their.end - their.start);
    return { text: [...t.slice(0, my.start + shift), ...my.lines, ...t.slice(my.end + shift)].join("\n"), kept: null };
  }
  return { text: theirs, kept: my.lines.join("\n").trim() || null };
}

export function reduceDoc(state: DocState, event: DocEvent): DocState {
  switch (event.type) {
    case "edit": {
      if (event.text === state.text) return state;
      const from = bodyStart(state.text);
      const to = bodyStart(event.text);
      const sameBody = state.text.slice(from) === event.text.slice(to);
      const next = { ...state, text: event.text, session: sameBody ? state.session : null, error: null };
      return { ...next, status: statusOf(next) };
    }
    case "open":
      return { ...state, session: { at: event.at, length: event.length } };
    case "close":
      return state.session ? { ...state, session: null } : state;
    case "type": {
      const s = state.session;
      if (!s) return state;
      const at = bodyStart(state.text) + s.at;
      const text = state.text.slice(0, at) + event.draft + state.text.slice(at + s.length);
      const next = { ...state, text, session: { at: s.at, length: event.draft.length }, error: null };
      return { ...next, status: statusOf(next) };
    }
    case "send": {
      if (state.sending !== null || state.text === state.base || state.theirs) return state;
      return { ...state, sending: state.text, status: "saving", error: null };
    }
    case "sent": {
      if (state.sending === null) return state;
      // A read that reached us during the send and is not newer than our own revision is now behind us.
      const theirs = state.theirs && revisionNumber(state.theirs.revision) > revisionNumber(event.revision) ? state.theirs : null;
      const next = { ...state, base: state.sending, revision: event.revision, sending: null, theirs, error: null };
      return { ...next, status: statusOf(next) };
    }
    case "failed": {
      const next = { ...state, sending: null, error: event.message };
      return { ...next, status: statusOf(next, true) };
    }
    case "conflict":
      return { ...state, sending: null, status: "conflict", error: null };
    case "server": {
      if (revisionNumber(event.revision) <= revisionNumber(state.revision) && state.revision) return state;
      const unsaved = state.text !== state.base || state.sending !== null;
      if (!unsaved) return { ...state, base: event.text, text: event.text, revision: event.revision, status: "saved", error: null, theirs: null, session: null };
      const next = { ...state, theirs: { revision: event.revision, text: event.text } };
      return { ...next, status: statusOf(next) };
    }
    case "reload": {
      const theirs = state.theirs;
      if (!theirs) return state;
      const merged = rebase(state.base, state.text, theirs.text);
      const next = { ...state, base: theirs.text, revision: theirs.revision, text: merged.text, sending: null, theirs: null, kept: merged.kept ?? state.kept, session: null, error: null };
      return { ...next, status: statusOf(next) };
    }
    case "dismissKept":
      return { ...state, kept: null };
  }
}

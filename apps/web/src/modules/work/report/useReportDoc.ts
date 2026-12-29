"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { toast } from "@/components/ui";
import { reportText } from "@/i18n/messages/report";
import { ApiError, errorMessage, resourceId } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { commitArtifact, getArtifact } from "@/modules/artifacts/api";
import { artifactKeys } from "@/modules/artifacts/queries";

import type { Artifact } from "../model";
import { useArtifactText } from "../queries";
import { deleteBlockAt, insertAfter, parseBlocks, parseReport, replaceBlockAt, ReportError, serializeReport, type ReportText } from "./model";
import { bodyStart, emptyDoc, layoutText, reduceDoc, type DocEvent, type DocState } from "./save";

/** One commit per pause in typing this long. */
const PAUSE_MS = 900;
/** Stands for the open editor's text in the layout, so the page around it does not move while the person types. */
export const SLOT = "\uE000";

/** Maps an offset of the layout (the body with the open editor as one slot) to the body after the editor closed. */
type OffsetMap = (offset: number) => number;
const SAME: OffsetMap = (offset) => offset;

/**
 * What the page does to the report's working copy. Every function keeps its identity for the life of the page and
 * reads the working copy when it is called, so a component that only acts is never drawn again because text was typed.
 */
export interface ReportDoc {
  /** The working copy as it is stored, read at call time (what an action works on). */
  current: () => ReportText | null;
  /** The working copy's text and its revision, read at call time. */
  text: () => string;
  revision: () => string;
  /** Why the last save failed, read at call time. */
  error: () => string | null;
  /** Applies a change to the report; the open editor is closed first. `at` is an offset of the layout, mapped for the change. */
  edit: (change: (report: ReportText, at: number) => ReportText, at?: number) => boolean;
  /** Opens the editor on the block that starts at `start` (an offset of the layout). */
  open: (start: number) => void;
  /** Adds an empty block after the block (or heading) at `after` and opens the editor in it. */
  openNew: (after: number | null, initial?: string) => void;
  type: (draft: string) => void;
  /** Closes the editor; returns how layout offsets map to the body now. */
  close: () => OffsetMap;
  /** Replaces the whole text (the raw editor of an unreadable header). */
  setText: (text: string) => void;
  /** Saves what is pending now; resolves true when nothing is left unsaved. */
  flush: () => Promise<boolean>;
  /** Takes the server's newer version, re-applying what was typed. */
  reload: () => Promise<void>;
  dismissKept: () => void;
}

/** The working copy as one render sees it: what changes with every key typed (`state`, `draft`) beside what never does (`doc`). */
export interface ReportWorkingCopy {
  doc: ReportDoc;
  state: DocState;
  /** The working copy as the page lays it out: the open editor's span is one `SLOT` paragraph. Null when the header can't be read. */
  view: ReportText | null;
  /** Why the header can't be read (the page offers the raw text). */
  unreadable: ReportError | null;
  /** The open editor's text. */
  draft: string;
}

/**
 * The report's working copy on the page: read from the server, edited here, committed once per pause in typing with
 * the artifact's etag. The rules that keep typed text are `reduceDoc`'s; this hook only feeds it server reads and
 * schedules commits.
 */
export function useReportDoc(a: Artifact, canEdit: boolean): ReportWorkingCopy {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  const key = resourceId(a.name);
  const text = useArtifactText(a);
  const [state, setState] = useState<DocState>(emptyDoc);
  /** The latest state at once (events arrive faster than renders while typing). */
  const latest = useRef(state);
  const apply = useCallback((event: DocEvent) => {
    const next = reduceDoc(latest.current, event);
    if (next === latest.current) return;
    latest.current = next;
    setState(next);
  }, []);
  const etag = useRef(a.etag);
  etag.current = a.etag ?? etag.current;
  const editable = useRef(canEdit);
  editable.current = canEdit;

  // A revision read from the server (first load, the assistant's writing, a restore, another device).
  useEffect(() => {
    if (text.data === undefined || text.isPlaceholderData || !a.revision) return;
    apply({ type: "server", revision: a.revision, text: text.data });
  }, [text.data, text.isPlaceholderData, a.revision, apply]);

  const sending = useRef<Promise<void> | null>(null);
  const commit = useCallback(async () => {
    if (sending.current) await sending.current;
    const s = latest.current;
    if (!editable.current || s.text === s.base || s.theirs || s.status === "conflict") return;
    const sent = s.text;
    apply({ type: "send" });
    const body = { text: sent, changeSummary: textOf(reportText).save.yourEdits };
    const run = (async () => {
      try {
        let next: Artifact;
        try {
          next = await commitArtifact(id, key, { ...body, etag: etag.current });
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 409)) throw error;
          // The etag also moves with a rename or a share: only a newer revision is a real conflict.
          const now = await getArtifact(id, key);
          if (now.revision !== latest.current.revision) {
            apply({ type: "conflict" });
            qc.setQueryData(artifactKeys.one(id, key), now);
            return;
          }
          next = await commitArtifact(id, key, { ...body, etag: now.etag });
        }
        etag.current = next.etag;
        // Our own revision's text is known: the page never reads it back over what was typed since.
        qc.setQueryData([...artifactKeys.one(id, key), "text", next.revision ?? ""], sent);
        apply({ type: "sent", revision: next.revision ?? "" });
        qc.setQueryData(artifactKeys.one(id, key), next);
        void qc.invalidateQueries({ queryKey: artifactKeys.all(id), refetchType: "none" });
        void qc.invalidateQueries({ queryKey: artifactKeys.revisions(id, key) });
      } catch (error) {
        apply({ type: "failed", message: errorMessage(error) });
      }
    })();
    sending.current = run;
    await run;
    if (sending.current === run) sending.current = null;
  }, [apply, id, key, qc]);

  // Closing the tab over unsaved text asks first (an unmount inside the app saves it below).
  const unsaved = canEdit && state.text !== state.base;
  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);

  // One commit per pause in typing.
  useEffect(() => {
    if (state.status !== "waiting" || !canEdit) return;
    const timer = setTimeout(() => void commit(), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [state.status, state.text, canEdit, commit]);

  const flush = useCallback(async () => {
    for (let round = 0; round < 3; round++) {
      await commit();
      const s = latest.current;
      if (s.text === s.base) return true;
      if (s.status === "failed" || s.status === "conflict") return false;
    }
    return latest.current.text === latest.current.base;
  }, [commit]);
  // Leaving the page saves pending typing.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => void commitRef.current(), []);

  // While typing only the session's length changes: the layout text stays the same string, so nothing around the editor is laid out again.
  const { text: shown, session } = state;
  const outer = useMemo(() => layoutText({ text: shown, session }, SLOT), [shown, session]);
  const parsed = useMemo((): { view: ReportText | null; unreadable: ReportError | null } => {
    if (!state.revision) return { view: null, unreadable: null };
    try {
      return { view: parseReport(outer), unreadable: null };
    } catch (error) {
      if (error instanceof ReportError) return { view: null, unreadable: error };
      throw error;
    }
  }, [outer, state.revision]);

  const current = useCallback((): ReportText | null => {
    try {
      return parseReport(latest.current.text);
    } catch {
      return null;
    }
  }, []);

  const close = useCallback((): OffsetMap => {
    const s = latest.current;
    const session = s.session;
    if (!session) return SAME;
    const from = bodyStart(s.text);
    const draft = s.text.slice(from + session.at, from + session.at + session.length);
    apply({ type: "close" });
    try {
      // Tidy what was typed (blank lines around it; nothing typed removes the block) through the layout's slot.
      const layout = parseReport(s.text.slice(0, from + session.at) + SLOT + s.text.slice(from + session.at + session.length));
      const closed = draft.trim() ? replaceBlockAt(layout, session.at, draft) : deleteBlockAt(layout, session.at);
      const shift = closed.body.length - layout.body.length;
      apply({ type: "edit", text: serializeReport(closed) });
      return (offset) => (offset > session.at ? offset + shift : offset);
    } catch {
      return SAME;
    }
  }, [apply]);

  const edit = useCallback(
    (change: (report: ReportText, at: number) => ReportText, at = 0) => {
      if (!editable.current) return false;
      const map = close();
      const report = current();
      if (!report) return false;
      try {
        apply({ type: "edit", text: serializeReport(change(report, map(at))) });
        return true;
      } catch (error) {
        if (!(error instanceof ReportError)) throw error;
        toast(errorMessage(error), { tone: "danger" });
        return false;
      }
    },
    [apply, close, current],
  );

  const open = useCallback(
    (start: number) => {
      if (!editable.current) return;
      const at = close()(start);
      const report = current();
      const block = report && parseBlocks(report.body).find((b) => b.start === at);
      if (block) apply({ type: "open", at: block.start, length: block.end - block.start });
    },
    [apply, close, current],
  );

  const openNew = useCallback(
    (after: number | null, initial = "") => {
      if (!editable.current) return;
      const at = after === null ? null : close()(after);
      if (after === null) close();
      const report = current();
      if (!report) return;
      try {
        // The slot holds the new block's place; the editor then opens on it with the starting text.
        const placed = insertAfter(report, at, SLOT);
        apply({ type: "edit", text: serializeReport(placed.report) });
        apply({ type: "open", at: placed.start, length: SLOT.length });
        apply({ type: "type", draft: initial });
      } catch (error) {
        if (!(error instanceof ReportError)) throw error;
        toast(errorMessage(error), { tone: "danger" });
      }
    },
    [apply, close, current],
  );

  const type = useCallback((draft: string) => apply({ type: "type", draft }), [apply]);
  const setText = useCallback((next: string) => apply({ type: "edit", text: next }), [apply]);

  /** Set when the person asked to reload before the server's newer revision was read here. */
  const wantsReload = useRef(false);
  const reload = useCallback(async () => {
    if (latest.current.theirs) return apply({ type: "reload" });
    wantsReload.current = true;
    await qc.invalidateQueries({ queryKey: artifactKeys.one(id, key) });
  }, [apply, id, key, qc]);
  useEffect(() => {
    if (!wantsReload.current || !state.theirs) return;
    wantsReload.current = false;
    apply({ type: "reload" });
  }, [state.theirs, apply]);
  const dismissKept = useCallback(() => apply({ type: "dismissKept" }), [apply]);
  const textNow = useCallback(() => latest.current.text, []);
  const revisionNow = useCallback(() => latest.current.revision, []);
  const errorNow = useCallback(() => latest.current.error, []);

  const doc = useMemo(
    (): ReportDoc => ({ current, text: textNow, revision: revisionNow, error: errorNow, edit, open, openNew, type, close, setText, flush, reload, dismissKept }),
    [current, textNow, revisionNow, errorNow, edit, open, openNew, type, close, setText, flush, reload, dismissKept],
  );
  const from = bodyStart(state.text);
  const draft = state.session ? state.text.slice(from + state.session.at, from + state.session.at + state.session.length) : "";
  return { doc, state, view: parsed.view, unreadable: parsed.unreadable, draft };
}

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
import { parseReport, ReportError, serializeReport, type ReportText } from "./model";
import { bodyStart, emptyDoc, reduceDoc, type DocEvent, type DocState } from "./save";

/** One commit per pause in typing this long. */
const PAUSE_MS = 900;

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
  /** Applies a change to the report (a panel's form, a reference); false when the report refuses it. */
  edit: (change: (report: ReportText) => ReportText) => boolean;
  /** The document's body as it is typed; the header stays. */
  setBody: (body: string) => void;
  /** Replaces the whole text (an unreadable header, an undo). */
  setText: (text: string) => void;
  /** The document editor's own flush: what is typed reaches the working copy before anything reads or saves it. */
  attach: (flush: (() => void) | null) => void;
  /** Saves what is pending now; resolves true when nothing is left unsaved. */
  flush: () => Promise<boolean>;
  /** Takes the server's newer version, re-applying what was typed. */
  reload: () => Promise<void>;
  dismissKept: () => void;
}

/** The working copy as one render sees it (`state`) beside what the page does with it (`doc`, which never changes). */
export interface ReportWorkingCopy {
  doc: ReportDoc;
  state: DocState;
  /** The report read from the text. Null when the header can't be read. */
  view: ReportText | null;
  /** Why the header can't be read (the page offers the raw text). */
  unreadable: ReportError | null;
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

  const typing = useRef<(() => void) | null>(null);
  const attach = useCallback((own: (() => void) | null) => void (typing.current = own), []);
  const flush = useCallback(async () => {
    typing.current?.();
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

  const { text: shown } = state;
  const parsed = useMemo((): { view: ReportText | null; unreadable: ReportError | null } => {
    if (!state.revision) return { view: null, unreadable: null };
    try {
      return { view: parseReport(shown), unreadable: null };
    } catch (error) {
      if (error instanceof ReportError) return { view: null, unreadable: error };
      throw error;
    }
  }, [shown, state.revision]);

  const current = useCallback((): ReportText | null => {
    typing.current?.();
    try {
      return parseReport(latest.current.text);
    } catch {
      return null;
    }
  }, []);

  const edit = useCallback(
    (change: (report: ReportText) => ReportText) => {
      if (!editable.current) return false;
      const report = current();
      if (!report) return false;
      try {
        apply({ type: "edit", text: serializeReport(change(report)) });
        return true;
      } catch (error) {
        if (!(error instanceof ReportError)) throw error;
        toast(errorMessage(error), { tone: "danger" });
        return false;
      }
    },
    [apply, current],
  );
  const setBody = useCallback((body: string) => apply({ type: "edit", text: latest.current.text.slice(0, bodyStart(latest.current.text)) + body }), [apply]);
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
  const textNow = useCallback(() => {
    typing.current?.();
    return latest.current.text;
  }, []);
  const revisionNow = useCallback(() => latest.current.revision, []);
  const errorNow = useCallback(() => latest.current.error, []);

  const doc = useMemo(
    (): ReportDoc => ({ current, text: textNow, revision: revisionNow, error: errorNow, edit, setBody, setText, attach, flush, reload, dismissKept }),
    [current, textNow, revisionNow, errorNow, edit, setBody, setText, attach, flush, reload, dismissKept],
  );
  return { doc, state, view: parsed.view, unreadable: parsed.unreadable };
}

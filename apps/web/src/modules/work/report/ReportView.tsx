"use client";

import { Button, Drawer, Spinner } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Callout, IconButton, LinkButton, Segmented, SkeletonRows, toast } from "@/components/ui";
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  ListChecksIcon,
  ListIcon,
  PencilIcon,
  StopIcon,
  XIcon,
} from "@/components/ui/icons";
import { flowText } from "@/i18n/messages/flow";
import { reportText } from "@/i18n/messages/report";
import { uiText } from "@/i18n/messages/ui";
import { announce } from "@/lib/announce";
import { errorMessage, resourceId, statusError } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { cancelOperation, reviseArtifact, rollbackRevision, waitForOperation } from "@/modules/artifacts/api";
import { artifactKeys } from "@/modules/artifacts/queries";
import { StepRail, flowSteps, itemDoc, type FlowDoc } from "@/modules/flow";
import { useWidth } from "@/modules/knowledge/reader/components/ReaderParts";
import { useOperationRun } from "@/modules/operations";

import { DraftActions } from "../components/DraftView";
import type { WorkViewProps } from "../components/WorkItemPage";
import { loadRecipe, recipeOf, saveRecipe } from "../model";
import { useDocs, useRunOperation, workKeys } from "../queries";
import { ReportContents } from "./Contents";
import { anchors, ReportProvider, reportUi, type Editing, type PageLayout, type PageMarks, type PageNumbers, type PageReview, type PageSaved, type PageTools, type PlacedCheck, type ReportUi, type Suggestion } from "./context";
import { ReportDocument } from "./Document";
import { blocksOf, checksOf, labelsOf, locateBlock, numberingOf, parseReport, progressOf, referenceList, refusalWords, runTarget, sectionsOf, unsectionedOf, type ReportError, type ReportText } from "./model";
import { DownloadDialog, PrintView } from "./Output";
import { ReportPanel } from "./Panels";
import { AutoTextArea, type MarkdownHandlers } from "./parts";
import { onlyTyped, rebase, revisionNumber, type DocState } from "./save";
import { SLOT, useReportDoc, type ReportDoc } from "./useReportDoc";

/** Below this width of the page the contents and the panel are drawers and a bottom bar opens them. */
const NARROW = 1080;

/** Print view and Download in the page header (the report's primary action is the file). */
export function ReportActions(view: WorkViewProps) {
  const t = useMessages(reportText);
  const ui = reportUi(view.panel);
  const set = (patch: Partial<ReportUi>) => view.setPanel({ ...ui, ...patch });
  return (
    <>
      <Segmented
        label={t.view}
        value={ui.view}
        onChange={(next) => set({ view: next })}
        options={[
          { value: "write", label: t.write, icon: PencilIcon },
          { value: "print", label: t.printView, icon: EyeIcon },
        ]}
        className="rp-viewswitch"
      />
      <Button variant={view.space && view.canEdit ? "secondary" : "primary"} onPress={() => set({ download: true })}>
        <DownloadIcon className="i" aria-hidden />
        {t.download}
      </Button>
      <DraftActions {...view} />
    </>
  );
}

/**
 * Where the saving stands, in words. Saved and saving are both in the page and only shown or hidden: this line
 * changes while the person types, and an element added or taken away makes the browser restyle the whole report (the
 * stylesheet's `:has()` rules) — a pause in the typing on a long one.
 */
function SaveLine({ state, doc, canEdit }: { state: DocState; doc: ReportDoc; canEdit: boolean }) {
  const t = useMessages(reportText);
  const status = state.status;
  if (!canEdit && status === "saved") return null;
  const failed = status === "failed" || status === "conflict";
  return (
    <span className="rp-saved" aria-live="polite">
      <span className="rp-saved__state" hidden={status !== "saved"}>
        <CheckIcon className="i i-sm" aria-hidden />
        {t.save.saved}
      </span>
      <span className="rp-saved__state" hidden={failed || status === "saved"}>
        <Spinner size="sm" />
        {t.save.saving}
      </span>
      {failed ? (
        <span className="rp-saved__state">
          <AlertIcon className="i i-sm is-bad" aria-hidden />
          <span title={state.error ?? undefined}>{t.save.failed}</span>
          {status === "failed" ? (
            <LinkButton size="sm" onPress={() => void doc.flush()}>
              {t.save.retry}
            </LinkButton>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

/** What a save ran into: the report changed elsewhere (reload), and typed text a reload could not put back. */
function SaveNotices({ state, doc }: { state: DocState; doc: ReportDoc }) {
  const t = useMessages(reportText);
  return (
    <>
      {state.status === "conflict" ? (
        <Callout
          tone="warning"
          title={t.save.conflictTitle}
          description={t.save.conflictText}
          actions={
            <Button size="sm" variant="primary" onPress={() => void doc.reload()}>
              {t.save.reload}
            </Button>
          }
        />
      ) : null}
      {state.kept ? (
        <Callout
          tone="warning"
          title={t.save.keptTitle}
          description={
            <>
              <span>{t.save.keptText}</span>
              <pre className="rp-kept" translate="no">
                {state.kept}
              </pre>
            </>
          }
          actions={
            <>
              <Button
                size="sm"
                variant="secondary"
                onPress={() =>
                  void navigator.clipboard
                    .writeText(state.kept ?? "")
                    .then(() => announce(t.save.copied))
                    .catch((error: unknown) => toast(errorMessage(error), { tone: "danger" }))
                }
              >
                <CopyIcon className="i" aria-hidden />
                {t.save.copy}
              </Button>
              <Button size="sm" variant="ghost" onPress={doc.dismissKept}>
                {t.save.dismiss}
              </Button>
            </>
          }
        />
      ) : null}
    </>
  );
}

/** The whole text of a report whose header this page cannot read: edited as it is, saved like any other edit. */
function RawEditor({ text, reason, onChange, readOnly }: { text: string; reason: ReportError; onChange: (text: string) => void; readOnly: boolean }) {
  const t = useMessages(reportText).raw;
  return (
    <div className="rp-raw">
      <Callout tone="warning" title={t.title} description={t.text(reason.refusal ? refusalWords(reason.refusal, t) : reason.message)} />
      <AutoTextArea className="textarea rp-raw__area" aria-label={t.label} value={text} readOnly={readOnly} spellCheck={false} translate="no" rows={12} onText={onChange} />
    </div>
  );
}

/** A function that keeps one identity and always runs as last rendered: what the page's tools hand out. */
function useLatest<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

/** `value`, the same object while `key` says it holds the same. */
function useKept<T>(value: T, key: string): T {
  const kept = useRef({ key, value });
  if (kept.current.key !== key) kept.current = { key, value };
  return kept.current.value;
}

/** How long typing rests before the numbers, the reference list and the checks are read again from the whole text. */
const SETTLE_MS = 300;

/**
 * The working copy's text as the numbers and the checks are read from: the text now, except while the only change is
 * typing in the open editor — then the text of the last pause, so a key costs the editor alone. Anything else (an
 * editor opened or closed, a structural edit, a panel, the server's text) is read at once.
 */
function useAfterTyping(now: Pick<DocState, "text" | "session">): Pick<DocState, "text" | "session"> {
  const [rested, setRested] = useState(now);
  const typing = rested !== now && onlyTyped(rested, now);
  useEffect(() => {
    if (rested === now) return;
    if (!typing) return setRested(now);
    // Reading the whole text again is not urgent: a key typed meanwhile goes first.
    const timer = setTimeout(() => startTransition(() => setRested(now)), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [rested, now, typing]);
  return typing ? rested : now;
}

/**
 * A report on its page (`/work/{id}` of a draft whose text is a report): contents on the left, the document in the
 * middle, one panel on the right; on narrow screens the two sides are drawers opened from a bottom bar. While the
 * assistant writes, the report is shown live with how far it is, and editing waits.
 */
export function ReportView({ artifact: a, canEdit: isOwner, space, actions, flush, panel, setPanel }: WorkViewProps) {
  const t = useMessages(reportText);
  const common = useMessages(uiText);
  const { id } = useWorkspace();
  const qc = useQueryClient();
  const key = resourceId(a.name);
  const busy = a.state === "GENERATING";
  /* The body is read-only while the report is in review (shared with its space), like any draft. */
  const canEdit = isOwner && !(a.audience === "SPACE" && space) && !busy;
  const { doc, state, view, unreadable, draft } = useReportDoc(a, canEdit);

  const root = useRef<HTMLDivElement>(null);
  const width = useWidth(root);
  const narrow = width > 0 && width < NARROW;

  const ui = reportUi(panel);
  const setUi = useLatest((patch: Partial<ReportUi>) => setPanel({ ...ui, ...patch }));
  const refresh = useLatest(actions.refresh);

  const [editing, setEditing] = useState<Editing | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);

  // Other actions of the page (send for review) save pending edits first.
  const { close, flush: save } = doc;
  useEffect(() => {
    flush.current = async () => {
      close();
      await save();
    };
  }, [flush, close, save]);
  // The assistant starts writing: every editor closes (the server refuses writes while it runs).
  useEffect(() => {
    if (!busy) return;
    close();
    setEditing(null);
    setRenaming(null);
  }, [busy, close]);

  /* ── What the page shows, computed from the text ──
     The layout (blocks, sections) is read from the text with the open editor as one slot, so nothing around the editor
     is laid out again while the person types. Numbers, the reference list and the checks are read from the whole
     text, typing included — a citation being edited still counts — once typing rests, and their places are mapped
     onto the layout. */
  const structure = useMemo(() => (view ? { blocks: blocksOf(view), sections: sectionsOf(view), unsectioned: unsectionedOf(view) } : null), [view]);
  const language = view?.header.language;
  const labels = useMemo(() => (language ? labelsOf(language) : null), [language]);
  const slot = state.session ? state.session.at : null;
  const layout = useMemo((): PageLayout | null => (view && structure && labels ? { report: view, ...structure, labels, canEdit, busy, narrow, slot } : null), [view, structure, labels, canEdit, busy, narrow, slot]);

  const typed = useMemo(() => ({ text: state.text, session: state.session }), [state.text, state.session]);
  const rested = useAfterTyping(typed);
  const whole = useMemo(() => {
    if (!view || !rested.session) return view;
    try {
      return parseReport(rested.text);
    } catch {
      return view;
    }
  }, [view, rested]);
  const derived = useMemo(() => {
    if (!structure || !whole) return null;
    const session = rested.session;
    /** An offset of the whole body on the layout: the open editor's span is the one slot character. */
    const onLayout = (offset: number) => (!session || offset < session.at ? offset : offset < session.at + session.length ? session.at : offset - session.length + SLOT.length);
    const sections = session ? sectionsOf(whole) : structure.sections;
    const unsectioned = session ? unsectionedOf(whole) : structure.unsectioned;
    const numbering = numberingOf(whole);
    const references = referenceList(whole);
    const citationNumbers = new Map(references.map((r) => [r.reference.key, r.n]));
    const captionLabels = new Map(numbering.captionLabels.map(([start, label]) => [onLayout(start), label]));
    const checks = checksOf(whole).map((check): PlacedCheck => {
      const s = check.section === null ? undefined : sections[check.section - 1];
      const block = check.block === null ? undefined : (s ? s.blocks : unsectioned)[check.block - 1];
      return { ...check, place: block ? anchors.block(onLayout(block.start)) : s ? anchors.section(s.index) : null, where: s ?? null };
    });
    return {
      review: { outline: sections, numbering, references, citationNumbers, checks } satisfies PageReview,
      displayCtx: { citationNumbers, captions: numbering.captions },
      displayKey: JSON.stringify([[...citationNumbers], [...numbering.captions]]),
      captionLabels,
      labelsKey: JSON.stringify([...captionLabels]),
      progress: progressOf(sections),
    };
  }, [structure, whole, rested]);
  // The same numbers and labels keep the same objects, so a pause in typing redraws no block whose numbers stayed.
  const displayCtx = useKept(derived?.displayCtx ?? null, derived?.displayKey ?? "");
  const captionLabels = useKept(derived?.captionLabels ?? null, derived?.labelsKey ?? "");
  const numbers = useMemo((): PageNumbers | null => (displayCtx && captionLabels ? { displayCtx, captionLabels } : null), [displayCtx, captionLabels]);

  /* ── Going to a place ── */
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  const jump = useCallback(
    (target: string) => {
      setUi({ view: "write", ...(narrowRef.current ? { drawer: null } : {}) });
      // After the drawer closed and the document is back on screen.
      setTimeout(() => {
        const el = document.getElementById(target);
        if (!el) return;
        el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
        el.focus({ preventScroll: true });
        el.classList.add("is-target");
        setTimeout(() => el.classList.remove("is-target"), 1800);
      }, 60);
    },
    [setUi],
  );
  const blocksRef = useRef(structure?.blocks ?? []);
  blocksRef.current = structure?.blocks ?? [];
  const handlers = useMemo(
    (): MarkdownHandlers => ({
      gapLabel: t.block.gapMark,
      unknownCitation: t.block.unknownCitation,
      unknownCrossref: t.block.unknownCrossref,
      onCite: (cited) => (isOwner ? setUi({ tab: "references", drawer: "panel", focus: cited }) : jump(anchors.reference(cited))),
      onCross: (name) => {
        const target = blocksRef.current.find((b) => b.name === name);
        if (target) jump(anchors.block(target.start));
      },
    }),
    [t, isOwner, setUi, jump],
  );

  /* ── Runs of the assistant ── */
  const [started, setOperation] = useState(() => (a.name ? (loadRecipe(a.name)?.operation ?? null) : null));
  /* The run this page started, else the one the server knows for this report (started from chat or on another device):
     its Stop and its failure are here either way. */
  const operation = useRunOperation(a, started);
  /** The request lines of the run this page started (`Write: 3`): what the run line says is being written. */
  const [asked, setAsked] = useState(() => (a.name ? (loadRecipe(a.name)?.revise ?? null) : null));
  const watched = useOperationRun(operation);
  /* The run's steps as the rail above the document shows them (each source read, the search, each chapter written),
     with the documents they name as cards. */
  const f = useMessages(flowText);
  const router = useRouter();
  const readNames = useMemo(() => [...new Set([...(a.sourceItems ?? []), ...watched.steps.flatMap((s) => s.items ?? [])])], [a.sourceItems, watched.steps]);
  const readDocs = useDocs(readNames);
  const steps = flowSteps(f, watched.steps, (item) => {
    const found = readDocs.byName.get(item);
    return found ? itemDoc(found) : undefined;
  });
  const liveStep = [...steps].reverse().find((s) => s.live);
  const openDoc = (doc: FlowDoc) => router.push(`/doc/${resourceId(doc.item)}`);
  const running = useRef(false);
  const run = useLatest(async (instructions: string): Promise<boolean> => {
    if (!isOwner || running.current || !a.name) return false;
    running.current = true;
    try {
      close();
      if (!(await save())) {
        toast(t.save.saveFirst, { tone: "danger" });
        return false;
      }
      const started = await reviseArtifact(id, key, { instructions });
      // Kept on this device, so Stop, what the run works on and the reason of a failure are still there after a reload.
      saveRecipe(a.name, { ...recipeOf(a), operation: started.name, revise: instructions });
      setOperation(started.name ?? null);
      setAsked(instructions);
      refresh();
      const done = await waitForOperation(started);
      refresh();
      void qc.invalidateQueries({ queryKey: workKeys.operation(id, started.name ?? "") });
      return !done.error;
    } catch (error) {
      refresh();
      toast(t.run.startFailed, { tone: "danger", description: errorMessage(error) });
      return false;
    } finally {
      running.current = false;
    }
  });
  const [stopping, setStopping] = useState(false);
  const stop = async () => {
    if (!operation) return;
    setStopping(true);
    try {
      await cancelOperation(operation);
      await Promise.all([qc.invalidateQueries({ queryKey: workKeys.operation(id, operation) }), qc.invalidateQueries({ queryKey: artifactKeys.one(id, key) })]);
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setStopping(false);
    }
  };
  /** The last run's failure is put away: the stored operation is forgotten on this device. */
  const dismissFailure = () => {
    if (a.name) saveRecipe(a.name, { ...recipeOf(a), operation: undefined, revise: undefined });
    setOperation(null);
    setAsked(null);
  };

  const assist = useLatest((start: number, action: "rewrite" | "shorten" | "expand" | "cite") => {
    void (async () => {
      const at = close()(start);
      if (!(await save())) return void toast(t.save.saveFirst, { tone: "danger" });
      const now = doc.current();
      const where = now && locateBlock(now, at);
      if (!where) return;
      const before = revisionNumber(doc.revision());
      if (await run(`Paragraph: ${where.section}.${where.block}\nAction: ${action}`)) setSuggestion({ start: at, before, after: null });
    })();
  });
  // The assistant's paragraph is marked on the revision it wrote; any later revision takes the mark away.
  useEffect(() => {
    if (!suggestion || suggestion.after !== null || busy) return;
    if (revisionNumber(state.revision) > suggestion.before) setSuggestion({ ...suggestion, after: state.revision });
  }, [suggestion, busy, state.revision]);
  const keepSuggestion = useCallback(() => setSuggestion(null), []);
  const restoreMine = useLatest(() => {
    if (!suggestion) return;
    const back = suggestion.before;
    setSuggestion(null);
    rollbackRevision(id, key, back)
      .then((next) => {
        refresh(next);
        announce(t.block.restored);
      })
      .catch((error: unknown) => toast(errorMessage(error), { tone: "danger" }));
  });

  /* ── Removing with Undo ── */
  const removeWithUndo = useLatest((message: string, change: (report: ReportText, at: number) => ReportText, at?: number) => {
    close();
    const before = doc.text();
    if (!doc.edit(change, at)) return;
    const after = doc.text();
    toast(message, {
      undo: () => {
        const now = doc.text();
        // What was changed elsewhere since stays: the removal alone is taken back.
        const undone = now === after ? { text: before, kept: null } : rebase(after, now, before);
        if (undone.kept !== null) toast(t.block.undoGone, { tone: "warning" });
        else doc.setText(undone.text);
      },
    });
  });

  /* ── What the parts read ── each piece changes at its own pace (see `context.tsx`). */
  const tools = useMemo(
    (): PageTools => ({ t, doc, refresh, handlers, setUi, jump, run, assist, keepSuggestion, restoreMine, setEditing, setRenaming, removeWithUndo }),
    [t, doc, refresh, handlers, setUi, jump, run, assist, keepSuggestion, restoreMine, removeWithUndo],
  );
  const suggested = suggestion && suggestion.after !== null && suggestion.after === state.revision && state.status === "saved" ? suggestion.start : null;
  const marks = useMemo((): PageMarks => ({ editing, renaming, suggested }), [editing, renaming, suggested]);
  const saved = useMemo((): PageSaved => ({ artifact: a, revision: state.revision }), [a, state.revision]);
  const closeDrawer = useCallback(() => setUi({ drawer: null }), [setUi]);

  /* ── Rendering ── */
  /* A header this page cannot read: the text as it is, saved like any other edit, with the same word on how the
     saving stands (a silent failure here would lose the repair). */
  if (!derived || !layout || !numbers)
    return (
      <div className="rp" ref={root}>
        {unreadable !== null ? (
          <>
            <div className="rp-bar">
              <SaveLine state={state} doc={doc} canEdit={canEdit} />
            </div>
            <SaveNotices state={state} doc={doc} />
            <RawEditor text={state.text} reason={unreadable} readOnly={!canEdit} onChange={doc.setText} />
          </>
        ) : (
          <SkeletonRows rows={8} />
        )}
      </div>
    );
  const { progress, review } = derived;
  /* A run this page asked for one place (`Write: 3`, a paragraph) says that place; any other run (the first writing,
     `Write: empty`, one started elsewhere) is followed through the text: the next section still empty. */
  const target = busy && operation && !watched.done ? runTarget(asked, review.outline) : null;
  const writingIndex = !busy ? null : target ? (target.what === "section" ? target.section.index : null) : (progress.next?.index ?? null);

  const failure = !busy && watched.done ? watched.operation?.error : undefined;
  const stopped = failure?.code === 1;
  const unwritten = progress.total - progress.written;
  const continueWriting =
    isOwner && unwritten > 0 && !busy ? (
      <Button size="sm" variant="primary" onPress={() => void run("Write: empty")}>
        <PencilIcon className="i" aria-hidden />
        {t.run.continue}
      </Button>
    ) : null;
  const drawerOpen = (which: "contents" | "panel") => narrow && ui.drawer === which;

  return (
    // The root element is the same one in every state: its width (the breakpoint) is measured from the first render.
    <div className={clsx("rp", narrow && "is-narrow", busy && "is-busy")} ref={root}>
      <ReportProvider page={{ tools, layout, numbers, review, marks, ui, saved, draft }}>
        {ui.view === "print" ? (
          <PrintView />
        ) : (
          <>
            <div className="rp-bar">
              {busy ? (
                <div className="rp-run" role="status">
                  <span className="chat-think" aria-hidden>
                    <i />
                    <i />
                  </span>
                  {/* The bar says the running step once the server streams them; until then, what the text shows. */}
                  <span className="rp-run__text truncate">
                    {liveStep
                      ? liveStep.label
                      : target
                        ? t.run[target.what === "section" ? "writingOne" : "revising"](`${target.section.number} ${target.section.title}`.trim())
                        : progress.next
                          ? t.run.writingOne(`${progress.next.number} ${progress.next.title}`.trim())
                          : progress.total
                            ? t.run.finishing
                            : t.run.working}
                  </span>
                  {/* How far the writing is stays in view however long the section's name is. */}
                  {!liveStep && !target && progress.total ? <span className="rp-run__count">· {t.run.count({ done: progress.written, total: progress.total })}</span> : null}
                  {isOwner && operation && !watched.done ? (
                    <Button size="sm" variant="secondary" onPress={() => void stop()} isPending={stopping}>
                      <StopIcon className="i" aria-hidden />
                      {stopping ? t.run.stopping : t.run.stop}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <SaveLine state={state} doc={doc} canEdit={canEdit} />
              )}
              {busy && isOwner ? <span className="rp-bar__note muted">{t.run.waitEditing}</span> : null}
            </div>
            <SaveNotices state={state} doc={doc} />
            {failure ? (
              <Callout
                tone={stopped ? "default" : "danger"}
                title={stopped ? t.run.stoppedTitle : t.run.failedTitle}
                description={stopped ? t.run.stoppedText : errorMessage(statusError(failure))}
                actions={
                  <>
                    {continueWriting}
                    {isOwner ? <IconButton icon={XIcon} tip={t.save.dismiss} size="sm" onPress={dismissFailure} /> : null}
                  </>
                }
              />
            ) : unwritten > 0 && !busy ? (
              <Callout title={t.run.notWritten(unwritten)} description={isOwner ? t.run.notWrittenText : undefined} actions={continueWriting} />
            ) : null}
            <div className="rp-cols">
              {narrow ? null : (
                <aside className="rp-side rp-side--toc">
                  <ReportContents writingIndex={writingIndex} />
                </aside>
              )}
              <div className="rp-main">
                {busy && steps.length ? (
                  <div className="rp-rail">
                    <StepRail steps={steps} onOpenDoc={openDoc} />
                  </div>
                ) : null}
                <ReportDocument writingIndex={writingIndex} />
              </div>
              {narrow ? null : (
                <aside className="rp-side rp-side--panel" aria-label={t.panel.label}>
                  <ReportPanel />
                </aside>
              )}
            </div>
            {narrow ? (
              <>
                <div className="rp-mbar" role="group" aria-label={t.bar.label}>
                  <Button variant="ghost" size="sm" aria-haspopup="dialog" onPress={() => setUi({ drawer: "contents" })}>
                    <ListIcon className="i" aria-hidden />
                    {t.bar.contents}
                  </Button>
                  <Button variant="ghost" size="sm" aria-haspopup="dialog" onPress={() => setUi({ drawer: "panel", tab: "check" })}>
                    <ListChecksIcon className="i" aria-hidden />
                    {t.bar.check}
                    {review.checks.length ? <span className="tabs__badge">{review.checks.length}</span> : null}
                  </Button>
                  <Button variant="primary" size="sm" onPress={() => setUi({ download: true })}>
                    <DownloadIcon className="i" aria-hidden />
                    {t.download}
                  </Button>
                </div>
                <Drawer.Backdrop isOpen={drawerOpen("contents")} onOpenChange={(open) => !open && setUi({ drawer: null })}>
                  <Drawer.Content placement="left" className="rp-drawer">
                    <Drawer.Dialog aria-label={t.contents.title}>
                      <Drawer.CloseTrigger aria-label={common.close} />
                      <Drawer.Header>
                        <Drawer.Heading>{t.contents.title}</Drawer.Heading>
                      </Drawer.Header>
                      <Drawer.Body>
                        <ReportContents writingIndex={writingIndex} onGo={closeDrawer} />
                      </Drawer.Body>
                    </Drawer.Dialog>
                  </Drawer.Content>
                </Drawer.Backdrop>
                <Drawer.Backdrop isOpen={drawerOpen("panel")} onOpenChange={(open) => !open && setUi({ drawer: null })}>
                  <Drawer.Content placement="right" className="rp-drawer">
                    <Drawer.Dialog aria-label={t.panel.label}>
                      <Drawer.CloseTrigger aria-label={t.panel.close} />
                      <Drawer.Body>
                        <ReportPanel />
                      </Drawer.Body>
                    </Drawer.Dialog>
                  </Drawer.Content>
                </Drawer.Backdrop>
              </>
            ) : null}
          </>
        )}
        <DownloadDialog />
      </ReportProvider>
    </div>
  );
}

"use client";

import { Button, Drawer, Spinner } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { Callout, IconButton, LinkButton, Segmented, SkeletonRows, toast } from "@/components/ui";
import { AlertIcon, CheckIcon, CopyIcon, DownloadIcon, EyeIcon, ListChecksIcon, ListIcon, PanelRightIcon, PencilIcon, StopIcon, XIcon } from "@/components/ui/icons";
import { flowText } from "@/i18n/messages/flow";
import { reportText } from "@/i18n/messages/report";
import { uiText } from "@/i18n/messages/ui";
import { announce } from "@/lib/announce";
import { errorMessage, resourceId, statusError } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { cancelOperation, reviseArtifact, waitForOperation } from "@/modules/artifacts/api";
import { artifactKeys } from "@/modules/artifacts/queries";
import { suggestEdit, type SuggestedReference } from "@/modules/artifacts/suggest";
import { appendChapter, EditorToolbar, useDocumentEditor, type AssistHandlers, type AssistRequest, type AssistResult, type EditorReference } from "@/modules/editor";
import type { Block } from "@/modules/editor/grammar";
import { StepRail, flowSteps, itemDoc, type FlowDoc } from "@/modules/flow";
import { useWidth } from "@/modules/knowledge/reader/components/ReaderParts";
import { useOperationRun } from "@/modules/operations";

import { DraftActions } from "../components/DraftView";
import type { WorkViewProps } from "../components/WorkItemPage";
import { loadRecipe, recipeOf, saveRecipe } from "../model";
import { useDocs, useRunOperation, workKeys } from "../queries";
import { ReportContents } from "./Contents";
import { anchors, ReportProvider, reportUi, type PageLayout, type PageReview, type PageSaved, type PageTools, type PlacedCheck, type ReportUi, type TextPlace } from "./context";
import { ReportDocument } from "./Document";
import { ReportFigure, useUploadPicture } from "./Figure";
import { checksOf, followCitations, labelsOf, numberingOf, progressOf, referenceList, refusalWords, runTarget, sectionsOf, unsectionedOf, withReferences, type ReportError, type ReportText } from "./model";
import { DownloadDialog, PrintView } from "./Output";
import { ReportPanel } from "./Panels";
import { AutoTextArea } from "./parts";
import { rebase, type DocState } from "./save";
import { useQuickRequests } from "./useQuickRequests";
import { useReportDoc, type ReportDoc } from "./useReportDoc";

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
        <span className="rp-saved__word">{t.save.saved}</span>
      </span>
      <span className="rp-saved__state" hidden={failed || status === "saved"}>
        <Spinner size="sm" />
        <span className="rp-saved__word">{t.save.saving}</span>
      </span>
      {failed ? (
        <span className="rp-saved__state">
          <AlertIcon className="i i-sm is-bad" aria-hidden />
          <span title={state.error ?? undefined}>{t.save.failed}</span>
          {/* The page's own notice may be scrolled away: what helps stands here too. */}
          <LinkButton size="sm" onPress={() => void (status === "failed" ? doc.flush() : doc.reload())}>
            {status === "failed" ? t.save.retry : t.save.reload}
          </LinkButton>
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

const FOCUS_KEY = "bomesh.report.focus";

/** Whether this device writes with the side columns put away. */
function useFocused(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(localStorage.getItem(FOCUS_KEY) === "1"), []);
  const set = useCallback((next: boolean) => {
    setOn(next);
    localStorage.setItem(FOCUS_KEY, next ? "1" : "0");
  }, []);
  return [on, set];
}

/** A function that keeps one identity and always runs as last rendered: what the page's tools hand out. */
function useLatest<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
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
  const { doc, state, view, unreadable } = useReportDoc(a, canEdit);

  const root = useRef<HTMLDivElement>(null);
  const width = useWidth(root);
  const narrow = width > 0 && width < NARROW;

  const ui = reportUi(panel);
  const [focused, setFocused] = useFocused();
  const setUi = useLatest((patch: Partial<ReportUi>) => setPanel({ ...ui, ...patch }));
  const refresh = useLatest(actions.refresh);

  // Other actions of the page (send for review) save pending edits first.
  const { flush: save } = doc;
  useEffect(() => {
    flush.current = async () => void (await save());
  }, [flush, save]);

  /* ── What the page shows around the text, read from the whole of it once typing rests ── */
  const language = view?.header.language;
  const labels = useMemo(() => (language ? labelsOf(language) : null), [language]);
  const layout = useMemo((): PageLayout | null => (view && labels ? { report: view, labels, canEdit, busy, narrow } : null), [view, labels, canEdit, busy, narrow]);
  // The contents, the checks and the reference list may come a moment after the text: typing goes first.
  const rested = useDeferredValue(view);
  const review = useMemo((): PageReview | null => {
    if (!rested) return null;
    const outline = sectionsOf(rested);
    const numbering = numberingOf(rested);
    const references = referenceList(rested);
    const labelAt = new Map(numbering.captionLabels);
    const captionsIn = (section: number | null, blocks: readonly Block[]) =>
      blocks.flatMap((block, i) => (labelAt.has(block.start) ? [{ kind: block.kind as "figure" | "table", label: labelAt.get(block.start)!, text: block.caption ?? "", section, block: i + 1 }] : []));
    return {
      outline,
      references,
      citationNumbers: new Map(references.map((r) => [r.reference.key, r.n])),
      captions: [...captionsIn(null, unsectionedOf(rested)), ...outline.flatMap((s) => captionsIn(s.index, s.blocks))],
      checks: checksOf(rested).map((check): PlacedCheck => ({ ...check, where: check.section === null ? null : (outline[check.section - 1] ?? null) })),
    };
  }, [rested]);

  /* ── The text ── */
  const refs = useMemo(() => (review?.references ?? []).map(({ reference, n }): EditorReference => ({ key: reference.key, n, text: reference.text, source: reference.source })), [review?.references]);
  const quick = useQuickRequests(view?.header.type);
  const offered = useRef(new Map<string, SuggestedReference>());
  /** What the assistant's texts brought into the list: it goes when they are undone and comes back when they are redone. */
  const taken = useRef(new Map<string, SuggestedReference>());
  const setBody = useCallback(
    (body: string) => {
      doc.setBody(body);
      if (taken.current.size) doc.edit((r) => followCitations(r, [...taken.current.values()]));
    },
    [doc],
  );
  const suggest = useLatest(async (request: AssistRequest, handlers: AssistHandlers): Promise<AssistResult> => {
    // The assistant reads the report as it is stored: its header, its outline, its references.
    if (!(await save())) throw new Error(t.save.saveFirst);
    const { text, references } = await suggestEdit(id, key, request, handlers);
    // A refined proposal may keep citations of the one before it, which the answer does not list again.
    if (!request.draft) offered.current.clear();
    for (const reference of references) offered.current.set(reference.key, reference);
    const cited = [...offered.current.values()].filter((r) => text.includes(`@${r.key}`));
    return {
      text,
      cites: cited.map((r) => r.key),
      onAccept: () => {
        for (const reference of cited) taken.current.set(reference.key, reference);
        if (cited.length) doc.edit((r) => withReferences(r, cited));
      },
    };
  });
  const words = useMemo(() => ({ chapter: labels?.chapter ?? "", figure: labels?.figure ?? "", table: labels?.table ?? "", gap: labels?.gap ?? "" }), [labels]);
  const uploadPicture = useUploadPicture();
  const editor = useDocumentEditor({
    body: view?.body ?? "",
    onChange: setBody,
    editable: canEdit,
    words,
    references: refs,
    sectionId: anchors.section,
    assist: isOwner ? suggest : null,
    quick,
    onOpenReference: isOwner ? (cited) => setUi({ tab: "references", drawer: "panel", focus: cited }) : (cited) => jump(anchors.reference(cited)),
    uploadPicture,
    renderFigure: (figure) => <ReportFigure {...figure} />,
  });
  const { controller } = editor;
  useEffect(() => {
    const own = () => controller.flush();
    doc.attach(own);
    return () => doc.attach(null);
  }, [doc, controller]);

  /* ── Going to a place ── */
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  /** Once the drawer closed and the document is back on screen. */
  const onPage = useCallback(
    (go: () => void) => {
      setUi({ view: "write", ...(narrowRef.current ? { drawer: null } : {}) });
      setTimeout(go, 60);
    },
    [setUi],
  );
  const jump = useCallback(
    (target: string) =>
      onPage(() => {
        const el = document.getElementById(target);
        if (!el) return;
        el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
        el.focus({ preventScroll: true });
        el.classList.add("is-target");
        setTimeout(() => el.classList.remove("is-target"), 1800);
      }),
    [onPage],
  );
  const reveal = useCallback((place: TextPlace) => onPage(() => void controller.reveal(place)), [onPage, controller]);
  const addChapter = useCallback(() => onPage(() => void controller.run(appendChapter)), [onPage, controller]);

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

  /* ── Removing with Undo ── */
  const removeWithUndo = useLatest((message: string, change: (report: ReportText) => ReportText) => {
    const before = doc.text();
    if (!doc.edit(change)) return;
    const after = doc.text();
    toast(message, {
      undo: () => {
        const now = doc.text();
        // What was changed elsewhere since stays: the removal alone is taken back.
        const undone = now === after ? { text: before, kept: null } : rebase(after, now, before);
        if (undone.kept !== null) toast(t.undoGone, { tone: "warning" });
        else doc.setText(undone.text);
      },
    });
  });

  /* ── What the parts read ── each piece changes at its own pace (see `context.tsx`). */
  const tools = useMemo((): PageTools => ({ t, doc, refresh, setUi, jump, reveal, addChapter, run, removeWithUndo }), [t, doc, refresh, setUi, jump, reveal, addChapter, run, removeWithUndo]);
  const saved = useMemo((): PageSaved => ({ artifact: a, revision: state.revision }), [a, state.revision]);
  const closeDrawer = useCallback(() => setUi({ drawer: null }), [setUi]);

  /* ── Rendering ── */
  /* A header this page cannot read: the text as it is, saved like any other edit, with the same word on how the
     saving stands (a silent failure here would lose the repair). */
  if (!layout || !review)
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
  const progress = progressOf(review.outline);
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
  /** The text by itself: no room for the side columns, or the person put them away. */
  const alone = narrow || focused;
  const drawerOpen = (which: "contents" | "panel") => narrow && ui.drawer === which;

  return (
    // The root element is the same one in every state: its width (the breakpoint) is measured from the first render.
    <div className={clsx("rp", narrow && "is-narrow", busy && "is-busy")} ref={root}>
      <ReportProvider page={{ tools, layout, review, ui, saved, editor }}>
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
                <EditorToolbar editor={editor}>
                  <SaveLine state={state} doc={doc} canEdit={canEdit} />
                  {narrow ? null : (
                    <IconButton icon={PanelRightIcon} tip={focused ? editor.t.showPanels : editor.t.hidePanels} size="sm" className={focused ? "ed-tool" : "ed-tool is-on"} ariaPressed={!focused} onPress={() => setFocused(!focused)} />
                  )}
                </EditorToolbar>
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
            <div className={clsx("rp-cols", focused && "is-focused")}>
              {alone ? null : (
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
                <ReportDocument />
              </div>
              {alone ? null : (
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

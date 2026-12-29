"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { toast } from "@/components/ui";
import { editorText, type EditorMessages } from "@/i18n/messages/editor";
import { useMessages } from "@/lib/i18n";

import { writeSection } from "./BlockMenu";
import { DocumentEditor, type EditorUi } from "./controller";
import { parseBlocksOf } from "./markdown";
import type { NumberContext } from "./numbers";
import { acceptSuggestion, askAgain, closeSuggestion, finishSuggestion, openSuggestion, passageOf, startWriting, suggestionIn, targetOf, type Passage, type Target } from "./suggestion";

/** What the assistant can be asked without words of one's own. */
export type AssistAction = "IMPROVE" | "SHORTEN" | "EXPAND" | "CITE" | "PROOFREAD" | "CONTINUE";

export interface AssistRequest extends Passage {
  action?: AssistAction;
  instruction?: string;
  /** The proposal a follow-up is about. */
  draft?: string;
}

export interface AssistHandlers {
  signal: AbortSignal;
  onStep: (kind: "READ" | "SEARCH" | "WRITE") => void;
  /** The text so far. */
  onText: (text: string) => void;
}

export interface AssistResult {
  text: string;
  /** Keys of citations the text brings that the document does not list yet, in the order they are cited. */
  cites?: readonly string[];
  /** Run when the person takes the text, before it is put into the document (its references join the list). */
  onAccept?: () => void;
}

/** A quick request of the kind of document ("Thêm ví dụ minh họa"), beside the general ones. */
export interface QuickRequest {
  label: string;
  instruction: string;
  scope: "SECTION" | "PASSAGE";
}

export interface EditorReference {
  key: string;
  n: number;
  text: string;
  source?: string;
}

export interface DocumentEditorConfig {
  body: string;
  onChange: (body: string) => void;
  editable: boolean;
  /** The document's own words, in its language. */
  words: NumberContext["words"] & { gap: string };
  references: readonly EditorReference[] | null;
  sectionId?: NumberContext["sectionId"];
  /** Writes for the person; null: no assistant here. */
  assist: ((request: AssistRequest, handlers: AssistHandlers) => Promise<AssistResult>) | null;
  quick?: readonly QuickRequest[];
  onOpenReference?: (key: string) => void;
  /** Stores a picture put into the text by pasting or dropping it, and answers its address. */
  uploadPicture?: (file: File) => Promise<string>;
  /** A figure's picture; `onChange` gives it another one. */
  renderFigure: (figure: { src: string; caption: string; editable: boolean; selected: boolean; onChange: (src: string) => void }) => ReactNode;
}

export type AssistPhase = "ask" | "working" | "ready" | "failed";

export interface AssistSession {
  target: Target;
  phase: AssistPhase;
  step: "READ" | "SEARCH" | "WRITE";
  /** Why it failed. */
  problem: string | null;
  /** The target is a whole section. */
  section: boolean;
  /** Counts the times the box was opened: a new box starts with an empty line. */
  id: number;
}

export interface EditorAssistant {
  session: AssistSession | null;
  quick: readonly QuickRequest[];
  open: (options?: { target?: Target; section?: boolean; action?: AssistAction; instruction?: string }) => void;
  ask: (request: { action?: AssistAction; instruction?: string }) => void;
  retry: () => void;
  stop: () => void;
  accept: () => void;
  close: () => void;
}

/** One document's editor for its page: the controller, what its menus offer, and the assistant. */
export interface EditorHandle {
  controller: DocumentEditor;
  t: EditorMessages;
  config: DocumentEditorConfig;
  assistant: EditorAssistant | null;
  /** Choosing a citation or a figure to point to, at the caret. */
  picking: "citation" | "crossref" | null;
  setPicking: (kind: "citation" | "crossref" | null) => void;
}

/** A piece of what the editor shows; the component is drawn again only when that piece changed. */
export function useEditorUi<T>(controller: DocumentEditor, pick: (ui: EditorUi) => T): T {
  return useSyncExternalStore(
    controller.subscribe,
    () => pick(controller.getUi()),
    () => pick(controller.getUi()),
  );
}

export function useDocumentEditor(config: DocumentEditorConfig): EditorHandle {
  const t = useMessages(editorText);
  const latest = useRef(config);
  latest.current = config;
  const { body, editable, words, references, sectionId } = config;
  const [session, setSession] = useState<AssistSession | null>(null);
  const [picking, setPicking] = useState<EditorHandle["picking"]>(null);
  const running = useRef<AbortController | null>(null);
  const last = useRef<{ request: { action?: AssistAction; instruction?: string }; draft?: string; result: AssistResult | null } | null>(null);
  const dropped = useRef(t.assist.dropped);
  dropped.current = t.assist.dropped;

  const assists = !!config.assist;
  const uploads = !!config.uploadPicture;
  const writing = useRef<(section: number) => void>(() => undefined);
  const keys = references ? references.map((r) => r.key).join("\u0000") : null;
  const options = useMemo(
    () => ({
      tableWord: words.table,
      numbers: { words: { chapter: words.chapter, figure: words.figure, table: words.table }, references: keys === null ? null : keys ? keys.split("\u0000") : [], sectionId },
      onChange: (next: string) => latest.current.onChange(next),
      onDrop: () => {
        running.current?.abort();
        setSession(null);
        toast(dropped.current, { tone: "warning" });
      },
      uploadPicture: uploads ? (file: File) => latest.current.uploadPicture!(file) : null,
      onPictureFailed: (error: unknown) => toast(error instanceof Error ? error.message : String(error), { tone: "danger" }),
      placeholder: t.placeholder,
      write: assists ? { label: t.block.writeSection, run: (section: number) => writing.current(section) } : null,
    }),
    [words.chapter, words.figure, words.table, keys, sectionId, t.placeholder, t.block.writeSection, assists, uploads],
  );
  const [controller] = useState(() => new DocumentEditor(body, options, editable));
  useEffect(() => controller.setOptions(options), [controller, options]);
  useEffect(() => controller.setEditable(editable), [controller, editable]);
  useEffect(() => controller.setBody(body), [controller, body]);

  /* ── The assistant ── */

  const ask = useCallback(
    async (request: { action?: AssistAction; instruction?: string }, draft?: string) => {
      const assist = latest.current.assist;
      const target = controller.view && suggestionIn(controller.now);
      if (!assist || !target || !controller.view) return;
      running.current?.abort();
      const run = (running.current = new AbortController());
      last.current = { request, draft, result: null };
      const passage = passageOf(controller.now.doc, target, { tableWord: latest.current.words.table });
      controller.live.replaceChildren();
      controller.pending = [];
      startWriting(controller.view);
      setSession((s) => s && { ...s, phase: "working", step: "READ", problem: null });
      let shown = "";
      let frame = 0;
      const draw = () => {
        frame = 0;
        controller.draw(controller.live, parseBlocksOf(shown));
      };
      try {
        const result = await assist({ ...passage, ...request, ...(draft ? { draft } : {}) }, {
          signal: run.signal,
          onStep: (step) => !run.signal.aborted && setSession((s) => s && { ...s, step }),
          onText: (text) => {
            shown = text;
            if (!frame && !run.signal.aborted) frame = requestAnimationFrame(draw);
          },
        });
        if (run.signal.aborted || !controller.view) return;
        last.current = { request, draft, result };
        controller.pending = result.cites ?? [];
        if (!finishSuggestion(controller.view, result.text)) return;
        setSession((s) => s && { ...s, phase: "ready" });
      } catch (error) {
        if (run.signal.aborted || !controller.view) return;
        askAgain(controller.view);
        setSession((s) => s && { ...s, phase: "failed", problem: error instanceof Error ? error.message : String(error) });
      } finally {
        if (frame) cancelAnimationFrame(frame);
        controller.live.replaceChildren();
      }
    },
    [controller],
  );

  const close = useCallback(() => {
    running.current?.abort();
    if (controller.view) {
      closeSuggestion(controller.view);
      controller.view.focus();
    }
    setSession(null);
  }, [controller]);

  const count = useRef(0);
  const assistant = useMemo((): EditorAssistant | null => {
    if (!config.assist || !editable) return null;
    return {
      session,
      quick: config.quick ?? [],
      open: ({ target, section = false, action, instruction } = {}) => {
        if (!controller.view) return;
        running.current?.abort();
        const chosen = target ?? targetOf(controller.now);
        openSuggestion(controller.view, chosen);
        setSession({ target: chosen, phase: "ask", step: "READ", problem: null, section, id: ++count.current });
        if (action || instruction) void ask({ action, instruction });
      },
      ask: (request) => void ask(request, last.current?.result && session?.phase === "ready" ? last.current.result.text : undefined),
      retry: () => last.current && void ask(last.current.request, last.current.draft),
      stop: () => {
        running.current?.abort();
        if (controller.view) askAgain(controller.view);
        setSession((s) => s && { ...s, phase: "ask" });
      },
      accept: () => {
        if (!controller.view) return;
        last.current?.result?.onAccept?.();
        if (acceptSuggestion(controller.view)) controller.flush();
        setSession(null);
      },
      close,
    };
  }, [config.assist, config.quick, editable, session, controller, ask, close]);

  // The page closes, or the text is no longer the person's to change: what was being written is dropped.
  useEffect(() => {
    if (!editable) close();
  }, [editable, close]);
  useEffect(() => () => running.current?.abort(), []);

  const handle = useMemo(() => ({ controller, t, config, assistant, picking, setPicking }), [controller, t, config, assistant, picking]);
  writing.current = (section) => {
    const entry = controller.numbers.outline[section - 1];
    if (entry) writeSection(handle, entry.pos);
  };
  return handle;
}

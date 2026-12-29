"use client";

import "katex/dist/katex.min.css";

import { memo, startTransition, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { chatText } from "@/i18n/messages/chat";
import { useMessages } from "@/lib/i18n";

import { markedText, sourceLookup } from "../citations";
import { cancelFrame, onNextFrame } from "../frame";
import { CitationContext, MarkdownBlock, Segments, type CitationRendering } from "../markdown-blocks";
import { CommitEngine, type Hold } from "../reveal/commit";
import { crossReferencesOf, RevealPacer, segmentMarkdown, snapToBoundary } from "../streaming-markdown";
import type { AnswerMarker, AnswerSource } from "../turn";

/**
 * An answer's Markdown with inline citation markers (preview `md()` + `.chat-answer`).
 *
 * A streamed answer renders as the pieces it is written in — blocks, and the items and rows of lists and tables —
 * each parsed once when it is finished, plus the piece being written (`streaming-markdown.ts`, `markdown-blocks.ts`).
 * It appears in units that are ready (`reveal/commit.ts`, conversation_loop.md "Answer reveal"); each unit fades in
 * once. A marker a citation stands behind (`markers`) opens what was cited there; in an answer stored before markers
 * were kept, `[n]` becomes a marker when the answer cites `n`. Markers of documents the reader can't open render
 * nothing; any other `[n]` stays literal.
 */
export interface AnswerMarkdownProps {
  text: string;
  sources: readonly AnswerSource[];
  /** The answer's markers in text order (`Turn.markers`, `markersFromCitations`). */
  markers?: readonly AnswerMarker[];
  streaming?: boolean;
  /** The source shown in the panel (its markers are pressed). */
  activeN?: number | null;
  onCite?: (n: number, marker?: AnswerMarker) => void;
  /** Shows a marker that opens nothing (`CitationRendering.renderCite`); keep one identity across renders. */
  renderCite?: CitationRendering["renderCite"];
  className?: string;
}

const NO_MARKERS: readonly AnswerMarker[] = [];

export function AnswerMarkdown({ text, sources, markers = NO_MARKERS, streaming = false, activeN, onCite, renderCite, className }: AnswerMarkdownProps) {
  const lookup = useMemo(() => sourceLookup(sources), [sources]);
  const value = useMemo(() => ({ lookup, markers, activeN, onCite, renderCite }), [lookup, markers, activeN, onCite, renderCite]);
  const shown = useMemo(() => markedText(text, markers), [text, markers]);
  return (
    <CitationContext.Provider value={value}>
      {LEGACY ? <LegacyMarkdown text={shown} streaming={streaming} className={className ?? "chat-answer"} /> : <UnitMarkdown text={shown} streaming={streaming} className={className ?? "chat-answer"} />}
    </CitationContext.Provider>
  );
}

/**
 * The reveal before units (text paced character by character, a caret at its end): kept behind a flag for comparison
 * until it is removed — `NEXT_PUBLIC_BOMESH_ANSWER_REVEAL=legacy` at build time, or `localStorage["bomesh.answerReveal"]`
 * set to `legacy` (or `units`) in a browser.
 */
const LEGACY = (() => {
  let chosen: string | null = null;
  try {
    chosen = typeof window !== "undefined" ? window.localStorage.getItem("bomesh.answerReveal") : null;
  } catch {
    // Storage may be unavailable (private mode, blocked): the build setting decides.
  }
  return (chosen ?? process.env.NEXT_PUBLIC_BOMESH_ANSWER_REVEAL) === "legacy";
})();

/* ═══════════════ Units ═══════════════ */

interface RevealView {
  /** The end of what is on screen. */
  pos: number;
  hold: Hold | null;
  /** The stream ended: everything shows, and nothing fades any more. */
  done: boolean;
  /** Unit wrappers are gone: the DOM is the stored answer's. */
  settled: boolean;
}

/**
 * One renderer for every answer, streamed or stored: the pieces it is written in (`segmentMarkdown`), so a streamed
 * answer ends as exactly the stored one and replacing the live copy with the stored one swaps no DOM. A stored answer
 * (not streaming when it mounts) shows at once, with no unit wrappers.
 */
const UnitMarkdown = memo(function UnitMarkdown({ text, streaming, className }: { text: string; streaming: boolean; className: string }) {
  const root = useRef<HTMLDivElement>(null);
  const view = useReveal(text, streaming, root);
  const shown = view.done ? text : text.slice(0, view.pos);
  const open = !view.done;
  const segments = useMemo(() => segmentMarkdown(shown, open), [shown, open]);
  const refs = useMemo(() => crossReferencesOf(shown), [shown]);
  return (
    <div ref={root} className={view.done && !view.settled ? `${className} rv-ended` : className} translate="no" aria-busy={open || undefined}>
      {segments.length ? <Segments segments={segments} open={open} refs={refs} reveal={!view.settled} /> : null}
      {view.hold ? <HoldPlace lines={view.hold.lines} /> : null}
    </div>
  );
});

/** A held block's place while it is written: about as tall as it will be, busy, with a quiet sign of progress. */
function HoldPlace({ lines }: { lines: number }) {
  const t = useMessages(chatText);
  return (
    <div className="rv-hold" aria-busy="true" style={{ height: Math.max(44, lines * 28 + 16) }}>
      <span className="rv-hold__label">{t.markdown.writing}</span>
    </div>
  );
}

function selectedInside(element: HTMLElement | null): boolean {
  const selection = typeof getSelection === "function" ? getSelection() : null;
  return !!element && !!selection && selection.rangeCount > 0 && !selection.isCollapsed && selection.containsNode(element, true);
}

/** What of `text` is on screen (`CommitEngine`), stepped in the chat's one frame loop (`frame.ts`). A hidden tab
 *  shows what is ready at once. */
function useReveal(text: string, streaming: boolean, root: RefObject<HTMLElement | null>): RevealView {
  const [engine] = useState(() => {
    const created = new CommitEngine();
    if (!streaming) {
      created.finish(text, 0);
      created.settled = true;
    }
    return created;
  });
  const snapshot = (): RevealView => ({ pos: engine.pos, hold: engine.hold, done: engine.done, settled: engine.settled });
  const [view, setView] = useState(snapshot);
  const loop = useRef<{ paint: (now: number) => void; scheduled: boolean } | null>(null);

  useEffect(() => {
    const publish = () => setView(snapshot());
    let state = loop.current;
    if (!state) {
      const created = {
        scheduled: false,
        paint: (now: number) => {
          created.scheduled = false;
          const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
          if (hidden ? engine.drain(now) : engine.step(now)) publish();
          if (engine.pending) {
            created.scheduled = true;
            onNextFrame(created.paint);
          }
        },
      };
      state = loop.current = created;
    }
    const now = performance.now();
    if (streaming) engine.push(text, now);
    else if (!engine.done) {
      engine.finish(text, now);
      publish();
    }
    if (engine.pending && !state.scheduled) {
      state.scheduled = true;
      onNextFrame(state.paint);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the engine and its loop live as long as the component
  }, [text, streaming]);

  // Once the stream ended and the last fade is over, the wrappers go — not while text inside is selected.
  useEffect(() => {
    if (!view.done || view.settled) return;
    const trySettle = () => {
      if (!engine.settle(performance.now(), selectedInside(root.current))) return false;
      startTransition(() => setView(snapshot()));
      return true;
    };
    const onSelection = () => {
      if (trySettle()) document.removeEventListener("selectionchange", onSelection);
    };
    const timer = setTimeout(() => {
      if (!trySettle()) document.addEventListener("selectionchange", onSelection);
    }, Math.max(0, engine.settleAt() - performance.now()));
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", onSelection);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the stream ends
  }, [view.done, view.settled]);

  useEffect(
    () => () => {
      const state = loop.current;
      if (state?.scheduled) cancelFrame(state.paint);
      if (state) state.scheduled = false;
    },
    [],
  );
  return view;
}

/* ═══════════════ Legacy ═══════════════ */

const LegacyMarkdown = memo(function LegacyMarkdown({ text, streaming, className }: { text: string; streaming: boolean; className: string }) {
  const revealed = useRevealedText(text, streaming);
  const revealing = streaming || revealed.length < text.length;
  const segments = useMemo(() => segmentMarkdown(revealed, revealing), [revealed, revealing]);
  const refs = useMemo(() => crossReferencesOf(revealed), [revealed]);
  return (
    <div className={className} translate="no">
      {segments.length ? <Segments segments={segments} open={revealing} refs={refs} /> : revealing ? <MarkdownBlock content="" partial caret /> : null}
    </div>
  );
});

interface Reveal {
  pacer: RevealPacer;
  text: string;
  streaming: boolean;
  shown: number;
  /** Its paint waits for the next frame. */
  scheduled: boolean;
  last: number;
  paint: (now: number) => void;
}

/** The part of `text` on screen: paced to the backlog (`RevealPacer`), cut only at a whole word (`snapToBoundary`),
 *  one state update per new word. Its paints run in the chat's one frame loop (`frame.ts`), with the live turn's own
 *  update. A hidden tab paints nothing, so everything received shows at once there. */
function useRevealedText(text: string, streaming: boolean): string {
  const [initial] = useState(() => (streaming ? 0 : text.length));
  const [shown, setShown] = useState(initial);
  const reveal = useRef<Reveal | null>(null);

  useEffect(() => {
    let r = reveal.current;
    if (!r) {
      const created: Reveal = {
        pacer: new RevealPacer(initial),
        text,
        streaming,
        shown: initial,
        scheduled: false,
        last: 0,
        paint: (now) => {
          created.scheduled = false;
          const elapsed = created.last ? Math.min(now - created.last, 100) : 16;
          created.last = now;
          const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
          const next = hidden ? created.text.length : snapToBoundary(created.text, created.pacer.advance(created.text.length, elapsed, !created.streaming), created.shown);
          if (hidden) created.pacer = new RevealPacer(next);
          if (next !== created.shown) {
            created.shown = next;
            setShown(next);
          }
          if (created.shown < created.text.length) {
            created.scheduled = true;
            onNextFrame(created.paint);
          } else created.last = 0;
        },
      };
      r = reveal.current = created;
    }
    const head = Math.min(64, r.shown);
    if (text.length < r.shown || text.slice(0, head) !== r.text.slice(0, head)) {
      // A regenerated answer replaces the text instead of extending it.
      r.pacer = new RevealPacer(text.length);
      r.shown = text.length;
      setShown(text.length);
    }
    r.text = text;
    r.streaming = streaming;
    if (r.scheduled || r.shown >= text.length) return;
    r.scheduled = true;
    onNextFrame(r.paint);
  }, [text, streaming, initial]);

  useEffect(
    () => () => {
      const r = reveal.current;
      if (r?.scheduled) cancelFrame(r.paint);
      if (r) r.scheduled = false;
    },
    [],
  );
  return shown >= text.length ? text : text.slice(0, shown);
}

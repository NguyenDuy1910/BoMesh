"use client";

import "katex/dist/katex.min.css";

import { memo, useEffect, useMemo, useRef, useState } from "react";

import { sourceLookup } from "../citations";
import { cancelFrame, onNextFrame } from "../frame";
import { CitationContext, MarkdownBlock, Segments } from "../markdown-blocks";
import { RevealPacer, segmentMarkdown, snapToBoundary } from "../streaming-markdown";
import type { AnswerSource } from "../turn";

/**
 * An answer's Markdown with inline citation markers (preview `md()` + `.chat-answer`).
 *
 * A streamed answer renders as the pieces it is written in — blocks, and the items and rows of lists and tables —
 * each parsed once when it is finished, plus the piece being written (`streaming-markdown.ts`, `markdown-blocks.ts`);
 * text flows onto screen at the pace it arrives (`RevealPacer`) and a caret follows it. `[n]` becomes a citation
 * marker only when the answer cites `n`; numbers of documents the reader can't open render nothing; any other `[n]`
 * stays literal.
 */
export interface AnswerMarkdownProps {
  text: string;
  sources: readonly AnswerSource[];
  streaming?: boolean;
  /** The source shown in the panel (its markers are pressed). */
  activeN?: number | null;
  onCite?: (n: number) => void;
  className?: string;
}

export function AnswerMarkdown({ text, sources, streaming = false, activeN, onCite, className }: AnswerMarkdownProps) {
  const lookup = useMemo(() => sourceLookup(sources), [sources]);
  const value = useMemo(() => ({ lookup, activeN, onCite }), [lookup, activeN, onCite]);
  return (
    <CitationContext.Provider value={value}>
      <div className={className ?? "chat-answer"} translate="no">
        <StreamingMarkdown text={text} streaming={streaming} />
      </div>
    </CitationContext.Provider>
  );
}

/* ═══════════════ Streaming ═══════════════ */

/**
 * A stored answer parses once, as one document. A streamed answer renders as the pieces it is written in, and keeps
 * that shape after it settles: the end of a stream (and the stored copy replacing the live one) swaps no DOM, and a
 * long answer never re-parses what is already on screen.
 */
const StreamingMarkdown = memo(function StreamingMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const [streamed, setStreamed] = useState(streaming);
  if (streaming && !streamed) setStreamed(true);
  const revealed = useRevealedText(text, streaming);
  const revealing = streaming || revealed.length < text.length;
  const segments = useMemo(() => (streamed ? segmentMarkdown(revealed, revealing) : null), [revealed, revealing, streamed]);
  if (!segments) return <MarkdownBlock content={text} />;
  if (!segments.length) return revealing ? <MarkdownBlock content="" partial caret /> : null;
  return <Segments segments={segments} open={revealing} />;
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



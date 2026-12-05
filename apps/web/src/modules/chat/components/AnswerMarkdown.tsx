"use client";

import "katex/dist/katex.min.css";

import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remend, { type RemendOptions } from "remend";

import { locationLabel } from "@/modules/knowledge/content/reference";

import { CITATION_NUMBER_PROP, rehypeCitationMarkers } from "../citation-markers";
import { sourceLookup } from "../citations";
import { cancelFrame, onNextFrame } from "../frame";
import { RevealPacer, rehypeCaret, revealLength, splitStreamingMarkdown } from "../streaming-markdown";
import type { AnswerSource } from "../turn";
import { CitationMarker } from "./CitationMarker";

/**
 * An answer's Markdown with inline citation markers (preview `md()` + `.chat-answer`).
 *
 * A streamed answer renders as its finished blocks, each parsed once when it
 * completes, plus the block being written (`streaming-markdown.ts`); text flows
 * onto screen at the pace it arrives (`RevealPacer`) and a caret follows it. `[n]` becomes a
 * `CitationMarker` only when the answer cites `n`; numbers of documents the
 * reader can't open render nothing; any other `[n]` stays literal.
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

interface CitationRendering {
  lookup: ReadonlyMap<number, AnswerSource>;
  activeN?: number | null;
  onCite?: (n: number) => void;
}

const CitationContext = createContext<CitationRendering>({ lookup: new Map() });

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

function MarkdownCitation({ children, ...properties }: HTMLAttributes<HTMLElement>) {
  const { lookup, activeN, onCite } = useContext(CitationContext);
  const raw = (properties as Record<string, unknown>)[CITATION_NUMBER_PROP];
  const n = typeof raw === "string" ? Number(raw) : Number.NaN;
  const source = Number.isFinite(n) ? lookup.get(n) : undefined;
  // Never a citation of this answer: keep the reader's text.
  if (!source) return <>{children}</>;
  if (!source.available) return null;
  const where = locationLabel(source.references[0]);
  const label = `Nguồn ${n}: ${source.title || "Tài liệu"}${where ? `, ${where}` : ""}`;
  return <CitationMarker n={n} label={label} pressed={activeN === source.n} onPress={() => onCite?.(n)} />;
}

/* ═══════════════ Streaming ═══════════════ */

// Only the block being written can hold a half-written marker; `text-only` keeps a partial link as text.
const TAIL_REMEND: RemendOptions = { linkMode: "text-only" };

/**
 * A stored answer parses once, as one document. A streamed answer renders as
 * its finished blocks plus the block being written, and keeps that shape after
 * it settles: the end of a stream (and the stored copy replacing the live one)
 * swaps no DOM, and a long answer never re-parses what is already on screen.
 */
const StreamingMarkdown = memo(function StreamingMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const [streamed, setStreamed] = useState(streaming);
  if (streaming && !streamed) setStreamed(true);
  const revealed = useRevealedText(text, streaming);
  const revealing = streaming || revealed.length < text.length;
  const { stable, tail } = useMemo(() => (streamed ? splitStreamingMarkdown(revealed) : { stable: "", tail: "" }), [revealed, streamed]);
  const blocks = useFinishedBlocks(stable);
  if (!streamed) return <MarkdownBlock content={text} />;
  return (
    <>
      {blocks.map((content, i) => (
        <MarkdownBlock key={i} content={content} caret={revealing && !tail && i === blocks.length - 1} />
      ))}
      {tail || (revealing && !blocks.length) ? <MarkdownBlock key={blocks.length} content={tail} partial={revealing} caret={revealing} /> : null}
    </>
  );
});

/** The finished prefix as blocks, appended as they complete (a regenerated prefix starts over). */
function useFinishedBlocks(stable: string): readonly string[] {
  const [state, setState] = useState<{ text: string; blocks: readonly string[] }>({ text: "", blocks: [] });
  if (state.text === stable) return state.blocks;
  const next = state.text && stable.startsWith(state.text)
    ? { text: stable, blocks: [...state.blocks, stable.slice(state.text.length)] }
    : { text: stable, blocks: stable ? [stable] : [] };
  setState(next);
  return next.blocks;
}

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

/** The part of `text` on screen: paced to the arrival rate, whole words at a time, one state update per new word. Its
 *  paints run in the chat's one frame loop (`frame.ts`), with the live turn's own update. */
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
          const next = revealLength(created.text, created.pacer.advance(created.text.length, elapsed, !created.streaming), created.shown);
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
    } else {
      r.pacer.arrive(text.length, performance.now());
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

/* ═══════════════ Rendering ═══════════════ */

const REMARK = [remarkGfm, remarkMath];
const REHYPE = [rehypeKatex, rehypeCitationMarkers];
const REHYPE_CARET = [rehypeKatex, rehypeCitationMarkers, rehypeCaret];

function Heading({ children }: HTMLAttributes<HTMLHeadingElement>) {
  return <h4>{children}</h4>;
}

/* react-markdown passes its `node`; keep it off the DOM. */
function Table({ children, node: _node, ...props }: HTMLAttributes<HTMLTableElement> & { node?: unknown }) {
  return (
    <div className="chat-table">
      <table {...props}>{children}</table>
    </div>
  );
}

/** Links inside the app stay in the app; external ones open a new tab; sandbox paths keep only their label. */
function Anchor({ children, href }: AnchorHTMLAttributes<HTMLAnchorElement> & { children?: ReactNode }) {
  if (!href || /^(sandbox|file|attachment):/i.test(href)) return <>{children}</>;
  if (href.startsWith("/")) {
    return (
      <Link className="chat-link" href={href}>
        {children}
      </Link>
    );
  }
  return (
    <a className="chat-link" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function Pre({ children, node: _node, ...props }: HTMLAttributes<HTMLPreElement> & { node?: unknown }) {
  return (
    <pre className="chat-code" {...props}>
      {children}
    </pre>
  );
}

const COMPONENTS: Components = { h1: Heading, h2: Heading, h3: Heading, h4: Heading, h5: Heading, h6: Heading, table: Table, a: Anchor, pre: Pre, cite: MarkdownCitation };

/** One markdown block; `partial` = still being written (healed, math left as typed). */
const MarkdownBlock = memo(function MarkdownBlock({ content, partial = false, caret = false }: { content: string; partial?: boolean; caret?: boolean }) {
  const source = useMemo(() => (partial ? remend(content, TAIL_REMEND) : normalizeMarkdownMath(content)), [content, partial]);
  if (!source && !caret) return null;
  return (
    <ReactMarkdown remarkPlugins={REMARK} rehypePlugins={caret ? REHYPE_CARET : REHYPE} components={COMPONENTS}>
      {source}
    </ReactMarkdown>
  );
});

/** `\[…\]` / `\(…\)` → `$$…$$` / `$…$`, outside code fences. */
function normalizeMarkdownMath(content: string): string {
  if (!content || (content.match(/^```/gm)?.length ?? 0) % 2 === 1) return content;
  const fence = /(^|\n)(```+|~~~+)[^\n]*\n[\s\S]*?\n\2[^\n]*(?=\n|$)/g;
  let out = "";
  let at = 0;
  for (const match of content.matchAll(fence)) {
    const index = match.index ?? 0;
    out += mathText(content.slice(at, index)) + match[0];
    at = index + match[0].length;
  }
  return out + mathText(content.slice(at));
}

function mathText(content: string): string {
  return content
    .replace(/\\\[/g, () => "$$")
    .replace(/\\\]/g, () => "$$")
    .replace(/\\\(/g, () => "$")
    .replace(/\\\)/g, () => "$")
    .replace(/\$\$([\s\S]*?)\$\$/g, (match, expression: string) => (expression.trim() ? `$$\n${expression.trim()}\n$$` : match));
}

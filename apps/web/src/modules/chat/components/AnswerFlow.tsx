"use client";

import clsx from "clsx";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { ChevronDownIcon, ChevronRightIcon, InfoIcon } from "@/components/ui/icons";
import { chatText, type ChatText } from "@/i18n/messages/chat";
import { flowText } from "@/i18n/messages/flow";
import { textOf, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { itemDoc, ReadsRow, StepRow, Thinking, type FlowDoc, type FlowKind, type FlowStep } from "@/modules/flow";
import { itemName } from "@/modules/knowledge/api";
import { locationLabel } from "@/modules/knowledge/content/reference";
import { useItemsByName } from "@/modules/knowledge/queries";

import { announce } from "@/lib/announce";
import type { AnswerState } from "../thread";
import { flowRows, notePlacement, stepLabel, type AnswerMarker, type AnswerSource, type FlowEntry, type FoundSource, type RuntimeLimit, type StepKind, type WorkStep } from "../turn";
import { AnswerMarkdown } from "./AnswerMarkdown";

/** The rail's kind of a turn step: only searches and reads are shown (`WorkStep.shown`); the rest is work behind the answer. */
const FLOW_KIND: Partial<Record<StepKind, FlowKind>> = { search: "search", read: "read" };

/** The folded flow in one line (preview `stepsSummary`): what was done, never how many or how long. `files`: the answer
 *  has artifacts; a quiz or a report it started (create_quiz, create_report) is said as what it is, not as a file. */
function summary(t: ChatText, steps: readonly WorkStep[], files: boolean): string {
  const parts: string[] = [];
  for (const s of steps) {
    if (!s.shown) continue;
    const label = stepLabel(t, s);
    if (!parts.includes(label)) parts.push(label);
  }
  const quiz = steps.some((s) => s.tool === "create_quiz");
  const report = steps.some((s) => s.tool === "create_report");
  if (quiz) parts.push(t.flow.quizCreated);
  if (report) parts.push(t.flow.reportCreated);
  if (files && ((!quiz && !report) || steps.some((s) => s.tool === "export_sandbox_file"))) parts.push(t.flow.filesCreated);
  return parts.join(" · ");
}

/** A found document as its thumbnail: what it is, its first page once read (`cover`), where it lives, how fresh, its best
 *  match and its source numbers. */
function flowDoc(source: FoundSource, cited?: readonly number[], cover?: FlowDoc["cover"]): FlowDoc {
  const doc: FlowDoc = { item: source.item, title: source.title ?? "" };
  if (source.collection) doc.collection = source.collection;
  if (source.update_time) doc.updateTime = source.update_time;
  if (source.mime_type) doc.mime = source.mime_type;
  if (source.file_name) doc.fileName = source.file_name;
  if (source.quote) doc.quote = source.quote;
  const where = locationLabel(source);
  if (where) doc.location = where;
  if (cited?.length) doc.cited = [...cited];
  if (cover) doc.cover = cover;
  return doc;
}

/** One action, on the rail where it happened: while it runs, what it does now (and the query it looks for, as it is
 *  written); once done, the same row says what it did, and what it found appears below it. Until it folds out of view
 *  a search keeps its documents on screen (`answered`): narrowing them to the cited ones would move everything below. */
function ActionRow({ step: s, folded, foldKey, cited, answered, onOpenSource }: { step: WorkStep; folded: boolean; foldKey?: string; cited: ReadonlyMap<string, number[]>; answered: boolean; onOpenSource?: (source: FoundSource) => void }) {
  const t = useMessages(chatText);
  const [fresh] = useState(s.live);
  const detail = s.query ? `“${s.query}”` : !s.live && s.detail ? t.steps[s.detail] : undefined;
  const step: FlowStep = { name: s.id, kind: FLOW_KIND[s.kind] ?? "export", label: stepLabel(t, s), live: s.live };
  if (detail) step.detail = detail;
  if (s.bad) step.bad = true;
  // The stream names what was found; its first pages are read once, together. A type icon holds each place meanwhile.
  const { items } = useItemsByName((s.sources ?? []).map((source) => source.item));
  if (s.sources?.length) step.docs = s.sources.map((source) => flowDoc(source, cited.get(source.item), items.get(source.item)?.document?.cover));
  const open = (doc: FlowDoc) => {
    const source = s.sources?.find((x) => x.item === doc.item);
    if (source) onOpenSource?.(source);
  };
  return <StepRow step={step} fresh={fresh} folded={folded} foldKey={foldKey} answered={answered} onOpenDoc={open} />;
}

/** Reads that follow one another (`flowRows`): what is read now, then how many documents were, with their first pages. A
 *  collection or folder that was only listed is not a document read. */
function ReadsActionRow({ reads, folded, foldKey, cited, onOpenDoc }: { reads: readonly WorkStep[]; folded: boolean; foldKey?: string; cited: ReadonlyMap<string, number[]>; onOpenDoc: (doc: FlowDoc) => void }) {
  const t = useMessages(chatText);
  const f = useMessages(flowText);
  const { id: ws } = useWorkspace();
  const live = reads.find((s) => s.live);
  const [fresh] = useState(!!live);
  const names = [...new Set(reads.flatMap((s) => (s.item ? [itemName(ws, s.item)] : [])))];
  // What is already shown stays while the next one read is looked up.
  const { items } = useItemsByName(names, { keepPrevious: true });
  const now = live?.item ? itemName(ws, live.item) : undefined;
  const docs = names.flatMap((name) => {
    const item = items.get(name);
    if (item?.itemKind !== "DOCUMENT") return [];
    const ns = cited.get(name);
    return [{ ...itemDoc(item), ...(ns?.length ? { cited: ns } : {}), ...(name === now ? { reading: true } : {}) }];
  });
  const title = now ? docs.find((d) => d.item === now)?.title : undefined;
  const listed = names.length > 0 && names.every((name) => items.get(name)?.itemKind === "COLLECTION");
  const label = live ? (title ? f.step.reading(title) : t.steps.read.live) : docs.length ? f.step.read(docs.length) : listed ? t.steps.listed : t.steps.read.done;
  return <ReadsRow step={{ name: reads[0].id, kind: "read", label, live: !!live, docs }} fresh={fresh} folded={folded} foldKey={foldKey} inline onOpenDoc={onOpenDoc} />;
}

/** A limit the turn ran into (preview `limitRow`): a quiet row on the rail, where it happened. */
function LimitNote({ limit, fresh, folded, foldKey }: { limit: RuntimeLimit; fresh: boolean; folded: boolean; foldKey?: string }) {
  const t = useMessages(chatText);
  const [entering] = useState(fresh);
  return (
    <div className={clsx("chat-flow__item is-work chat-step", entering && "is-fresh", folded && "is-folded")} data-fold={foldKey}>
      <InfoIcon className="i i-sm" aria-hidden />
      <div className="grow">
        <span className="muted">{t.steps.limits[limit]}</span>
      </div>
    </div>
  );
}

interface FlowTextProps {
  text: string;
  /** Commentary: a quiet note on the rail. Until an action follows it, text being written reads like the answer. */
  note: boolean;
  live: boolean;
  folded: boolean;
  /** Folds once it is out of view (`AnswerFlow`). */
  foldKey?: string;
  sources: readonly AnswerSource[];
  /** The answer's markers (its own text only; a note has none). */
  markers?: readonly AnswerMarker[];
  activeN?: number | null;
  onCite?: (n: number, marker?: AnswerMarker) => void;
}

/** Text the assistant wrote, where it wrote it: becoming a note changes its style, never its place. */
const FlowText = memo(function FlowText({ text, note, live, appear, folded, foldKey, sources, markers, activeN, onCite }: FlowTextProps & { appear: boolean }) {
  // Text that joins the flow while the turn streams eases in once (a note joins whole, once written).
  const [fresh] = useState(appear);
  return (
    <div className={clsx("chat-flow__item chat-flow__text", note && "is-work is-note", fresh && "is-fresh", folded && "is-folded")} data-fold={foldKey}>
      <AnswerMarkdown text={text} sources={sources} markers={markers} streaming={live} activeN={activeN} onCite={onCite} className={note ? "chat-answer chat-answer--note" : "chat-answer"} />
    </div>
  );
});

export interface AnswerFlowProps {
  /** What the turn wrote and ran, in output order (empty for an answer not streamed here). */
  flow: readonly FlowEntry[];
  /** The answer: the flow's last text when it is not a note, else written after the flow. */
  text: string;
  sources: readonly AnswerSource[];
  /** The answer's markers in text order. */
  markers?: readonly AnswerMarker[];
  state: AnswerState;
  /** "Show how answers were found". */
  show: boolean;
  /** The turn saved a file. */
  files?: boolean;
  /** The conversation's latest answer (default): once a newer turn comes, what still waits to fold folds at once. */
  latest?: boolean;
  /** Source numbers of each cited document, by item name. */
  cited: ReadonlyMap<string, number[]>;
  activeCite?: number | null;
  onCite?: (n: number, marker?: AnswerMarker) => void;
  onOpenSource?: (source: FoundSource) => void;
}

/** Said once to assistive technology when an answer ends, by how it ended (the text is never read out piece by piece). */
const ENDED: Partial<Record<AnswerState, keyof ChatText["ended"]>> = { COMPLETED: "announceCompleted", INTERRUPTED: "announceInterrupted", FAILED: "announceFailed" };

/**
 * The turn as it happens, in output order on one column (preview `flowHtml`, conversation_loop.md "Clients see what
 * matters to the reader"): what the assistant says, what it does that the reader can use (searches and their
 * documents, documents read), then the answer written below them. The work behind an answer or a file never shows,
 * but what the assistant says about it does: a note the model marks as commentary joins the flow whole once it is
 * written, wherever it was written, unless it is technical (code, paths, commands, errors: `technicalNote`). While it works
 * nothing on screen moves: entries are keyed by their flow id, new output only appends, and text that turns out to be
 * a note only changes style. The row last names what runs or says "Thinking". Once the answer is complete everything
 * before it folds under the summary line (it stays mounted, so opening it again shows it where it was) — but nothing
 * the reader sees moves: an answer completed here folds only what is out of view, and the rest as it leaves the view,
 * the scroll position making up for what folded above; one opened later shows folded at once. An answer that stops
 * short keeps its flow open. With "Show how answers were found" off, the notes and the live line show while it works
 * and fold away with nothing to open. No counts or timings.
 */
export function AnswerFlow({ flow, text, sources, markers, state, show, files = false, latest = true, cited, activeCite, onCite, onOpenSource }: AnswerFlowProps) {
  const t = useMessages(chatText);
  const streaming = state === "streaming";
  const answered = state === "COMPLETED";
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  /** An answer completed here: the entries folded so far (null: all of them). */
  const [pending, setPending] = useState<ReadonlySet<string> | null>(null);
  const [wasStreaming, setWasStreaming] = useState(streaming);
  if (wasStreaming !== streaming) {
    setWasStreaming(streaming);
    // A new answer starts open; one that completes here folds as its entries leave the view.
    if (streaming) {
      setOpen(false);
      setPending(null);
    } else if (answered) setPending(new Set());
  }
  // A newer turn scrolls this one away (its question goes to the top): fold the rest now, so that scroll lands right.
  if (!latest && pending) setPending(null);

  const last = flow.at(-1);
  const answer = last?.kind === "text" && !last.note ? last : undefined;
  const entries: readonly FlowEntry[] = answer || !text.trim() ? flow : [...flow, { kind: "text", id: "text-final", text, note: false, commentary: false, live: false }];
  const answerId = answer?.id ?? (text.trim() ? "text-final" : undefined);
  const steps = entries.flatMap((e) => (e.kind === "step" ? [e.step] : []));
  const liveStep = [...steps].reverse().find((s) => s.live);
  const placed = notePlacement(entries, answerId);
  const inFlow = (e: FlowEntry) => (e.kind === "text" ? (placed.get(e.id) ?? "flow") === "flow" : e.kind !== "step" || e.step.shown);
  const writing = streaming && entries.some((e) => e.kind === "text" && e.live && inFlow(e));
  // What the reader sees before the answer: notes, limits and the steps shown (the work behind them never shows).
  const rows = flowRows(entries.filter(inFlow));
  const shown = rows.filter((e) => e.id !== answerId && (e.kind === "text" || show));
  const folds = answered && (!open || !show);
  const isFolded = (id: string) => folds && (!pending || pending.has(id));
  const waiting = folds && pending ? shown.filter((e) => !pending.has(e.id)).map((e) => e.id) : [];

  // Announce how an answer streamed here ended, once (an answer opened later says nothing).
  const sawStream = useRef(streaming);
  useEffect(() => {
    if (streaming) sawStream.current = true;
    else if (sawStream.current) {
      sawStream.current = false;
      const ended = ENDED[state];
      if (ended) announce(textOf(chatText).ended[ended]);
    }
  }, [streaming, state]);

  // Fold what is out of view, now and as the reader scrolls; what folds above the view is made up for by the scroll.
  const waitingKey = waiting.join("\n");
  useEffect(() => {
    const scroller = root.current?.closest<HTMLElement>(".chat-scroll");
    if (!pending || !waitingKey || !scroller) return;
    const run = () => {
      const view = scroller.getBoundingClientRect();
      const out = [...root.current!.querySelectorAll<HTMLElement>("[data-fold]")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.bottom <= view.top || r.top >= view.bottom;
      });
      if (!out.length) return;
      const anchor = [...scroller.querySelectorAll<HTMLElement>(".chat-flow__item, .chat-msg--user")].find((el) => !out.includes(el) && el.getBoundingClientRect().bottom > view.top + 1);
      const before = anchor?.getBoundingClientRect().top;
      const next = new Set(pending);
      for (const el of out) next.add(el.dataset.fold!);
      flushSync(() => setPending(waitingKey.split("\n").every((id) => next.has(id)) ? null : next));
      if (anchor?.isConnected && before !== undefined) scroller.scrollTop += anchor.getBoundingClientRect().top - before;
    };
    // Always from a frame callback, never inside the effect: `flushSync` cannot run while React commits.
    let frame = 0;
    const queue = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          run();
        });
      }
    };
    queue();
    scroller.addEventListener("scroll", queue, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", queue);
      cancelAnimationFrame(frame);
    };
  }, [pending, waitingKey]);

  // A document read opens as itself; one a search found, at its best match.
  const openDoc = (doc: FlowDoc) => onOpenSource?.({ item: doc.item });
  const items: ReactNode[] = [];
  const first = shown[0];
  if (answered && show && first && (open || isFolded(first.id))) {
    items.push(
      <div key="summary" className="chat-flow__item chat-steps">
        <button type="button" className="chat-steps__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDownIcon className="i i-sm" aria-hidden /> : <ChevronRightIcon className="i i-sm" aria-hidden />}
          <span className="truncate">{summary(t, steps, files) || t.flow.howFound}</span>
        </button>
      </div>,
    );
  }
  for (const e of rows) {
    const isAnswer = e.id === answerId;
    const folded = !isAnswer && isFolded(e.id);
    const foldKey = !isAnswer && folds && pending && !pending.has(e.id) ? e.id : undefined;
    if (e.kind === "text") {
      items.push(<FlowText key={e.id} text={isAnswer ? text : e.text} note={!isAnswer} live={streaming && e.live} appear={streaming} folded={folded} foldKey={foldKey} sources={sources} markers={isAnswer ? markers : undefined} activeN={activeCite} onCite={onCite} />);
    } else if (show && e.reads) {
      items.push(<ReadsActionRow key={e.id} reads={e.reads} folded={folded} foldKey={foldKey} cited={cited} onOpenDoc={openDoc} />);
    } else if (show && e.kind === "step") {
      // Until it folds out of view a search keeps its documents on screen: narrowing them to the cited ones would move
      // everything below.
      items.push(<ActionRow key={e.id} step={e.step} folded={folded} foldKey={foldKey} cited={cited} answered={answered && !foldKey} onOpenSource={onOpenSource} />);
    } else if (show && e.kind === "limit") {
      items.push(<LimitNote key={e.id} limit={e.limit} fresh={streaming} folded={folded} foldKey={foldKey} />);
    }
  }
  // A finished answer is the turn's last word: while the server stores it (or checks it before `response.completed`)
  // nothing more is being thought; a new step or text, if one comes, shows on its own.
  const answerDone = !!answer && !answer.live;
  if (streaming && !writing && !answerDone && !(show && liveStep?.shown)) {
    items.push(
      <div key="thinking" className={clsx("chat-flow__item", show ? "is-work chat-step is-live" : "chat-steps__live")} role="status" aria-live="polite">
        <Thinking />
        <span className="chat-steps__label truncate">{liveStep ? stepLabel(t, liveStep) : t.flow.thinking}</span>
      </div>,
    );
  }
  return items.length ? (
    <div className="chat-flow" ref={root}>
      {items}
    </div>
  ) : null;
}

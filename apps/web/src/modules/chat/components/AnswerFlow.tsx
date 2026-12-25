"use client";

import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, FileText, Info, Search, type LucideIcon } from "lucide-react";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { FileIcon } from "@/components/ui/FileIcon";
import { chatText, type ChatText } from "@/i18n/messages/chat";
import { rel } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";
import { locationLabel } from "@/modules/knowledge/content/reference";

import { announce } from "@/lib/announce";
import type { AnswerState } from "../thread";
import { notePlacement, stepLabel, type AnswerMarker, type AnswerSource, type FlowEntry, type FoundSource, type RuntimeLimit, type StepKind, type WorkStep } from "../turn";
import { AnswerMarkdown } from "./AnswerMarkdown";

/** Icons of the steps the flow shows (`WorkStep.shown`). */
const STEP_ICON: Partial<Record<StepKind, LucideIcon>> = { search: Search, read: FileText };

/** Documents a search shows before "Show more" while the answer is still being found. */
const FOUND_SHOWN = 3;

/** The folded flow in one line (preview `stepsSummary`): what was done, never how many or how long. `files`: the answer
 *  has artifacts; a quiz it started (create_quiz) is said as a quiz, not a file. */
function summary(t: ChatText, steps: readonly WorkStep[], files: boolean): string {
  const parts: string[] = [];
  for (const s of steps) {
    if (!s.shown) continue;
    const label = stepLabel(t, s);
    if (!parts.includes(label)) parts.push(label);
  }
  const quiz = steps.some((s) => s.tool === "create_quiz");
  if (quiz) parts.push(t.flow.quizCreated);
  if (files && (!quiz || steps.some((s) => s.tool === "export_sandbox_file"))) parts.push(t.flow.filesCreated);
  return parts.join(" · ");
}

/** Two orbiting dots: the assistant is working (no spinner). */
function Thinking() {
  return (
    <span className="chat-think" aria-hidden>
      <i />
      <i />
    </span>
  );
}

/** One found document (preview `docCard`): what it is, where it lives, how fresh, its best match (where, then the
 *  quote), and its source numbers once the answer cites it. Opens the preview at that match. */
function DocCard({ source, index, cited, onOpen }: { source: FoundSource; index: number; cited?: readonly number[]; onOpen?: (source: FoundSource) => void }) {
  const t = useMessages(chatText);
  const meta = [source.collection, source.update_time ? rel(source.update_time) : null].filter(Boolean).join(" · ");
  const where = locationLabel(source);
  return (
    <button type="button" role="listitem" className="chat-doc is-fresh" style={{ animationDelay: `${index * 70}ms` }} onClick={() => onOpen?.(source)}>
      <FileIcon size="sm" mime={source.mime_type} name={source.file_name ?? source.title} />
      <span className="chat-doc__head">
        <span className="chat-doc__title truncate" translate="no">
          {source.title || t.flow.untitled}
        </span>
        {meta ? <span className="chat-doc__meta truncate">{meta}</span> : null}
        {cited?.length ? (
          <span className="chat-doc__ns" aria-label={t.flow.sourceNumbers(cited)}>
            {cited.map((n) => (
              <span key={n} className="chat-doc__n">
                {n}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      {source.quote ? (
        <span className="chat-doc__quote" translate="no">
          {where ? <b>{where} · </b> : null}
          {source.quote}
        </span>
      ) : null}
    </button>
  );
}

/** What a search found (preview `foundHtml`). While the answer is found, or when it stopped short: every document,
 *  three then "Show more". Once it is written: only the documents it cites; the others it found but did not use stay
 *  one quiet link away, since a near match is not a source. */
function Found({ sources, cited, answered, onOpen }: { sources: readonly FoundSource[]; cited: ReadonlyMap<string, number[]>; answered: boolean; onOpen?: (source: FoundSource) => void }) {
  const t = useMessages(chatText);
  const [all, setAll] = useState(false);
  const cards = (list: readonly FoundSource[]) =>
    list.length ? (
      <div className="chat-docs" role="list" aria-label={t.flow.found}>
        {list.map((s, i) => (
          <DocCard key={s.item} source={s} index={i} cited={cited.get(s.item)} onOpen={onOpen} />
        ))}
      </div>
    ) : null;
  const toggle = (label: string) => (
    <div className="chat-docs__more">
      <button type="button" className="link-button" onClick={() => setAll(!all)}>
        {label}
      </button>
    </div>
  );
  if (!answered) {
    return (
      <>
        {cards(all ? sources : sources.slice(0, FOUND_SHOWN))}
        {sources.length > FOUND_SHOWN ? toggle(all ? t.flow.showLess : t.flow.showMore) : null}
      </>
    );
  }
  const used = sources.filter((s) => cited.has(s.item));
  const unused = sources.filter((s) => !cited.has(s.item));
  if (!unused.length) return cards(used);
  const label = used.length ? (all ? t.flow.hideOthers : t.flow.showOthers) : all ? t.flow.hideFound : t.flow.showFound;
  return (
    <>
      {cards(all ? [...used, ...unused] : used)}
      {toggle(label)}
    </>
  );
}

/** One action, on the rail where it happened: while it runs, what it does now (and the query it looks for, as it is
 *  written); once done, the same row says what it did, and what it found appears below it. */
function ActionRow({ step: s, folded, foldKey, cited, answered, onOpenSource }: { step: WorkStep; folded: boolean; foldKey?: string; cited: ReadonlyMap<string, number[]>; answered: boolean; onOpenSource?: (source: FoundSource) => void }) {
  const t = useMessages(chatText);
  const [fresh] = useState(s.live);
  const label = stepLabel(t, s);
  if (s.live) {
    return (
      <div className={clsx("chat-flow__item is-work chat-step is-live", fresh && "is-fresh")} role="status" aria-live="polite">
        <Thinking />
        <span className="chat-steps__label truncate">{label}</span>
        {s.query ? (
          <span className="chat-steps__q truncate" translate="no">
            “{s.query}”
          </span>
        ) : null}
      </div>
    );
  }
  const Icon = STEP_ICON[s.kind] ?? Check;
  const detail = s.query ? `“${s.query}”` : s.detail ? t.steps[s.detail] : undefined;
  return (
    <div className={clsx("chat-flow__item is-work chat-step", s.bad && "is-bad", fresh && "is-fresh", folded && "is-folded")} data-fold={foldKey}>
      <Icon className="i i-sm" aria-hidden />
      <div className="grow">
        <span>{label}</span>
        {detail ? (
          <span className="muted" translate={s.query ? "no" : undefined}>
            {" "}
            · {detail}
          </span>
        ) : null}
        {s.sources?.length ? <Found sources={s.sources} cited={cited} answered={answered} onOpen={onOpenSource} /> : null}
      </div>
    </div>
  );
}

/** A limit the turn ran into (preview `limitRow`): a quiet row on the rail, where it happened. */
function LimitNote({ limit, fresh, folded, foldKey }: { limit: RuntimeLimit; fresh: boolean; folded: boolean; foldKey?: string }) {
  const t = useMessages(chatText);
  const [entering] = useState(fresh);
  return (
    <div className={clsx("chat-flow__item is-work chat-step", entering && "is-fresh", folded && "is-folded")} data-fold={foldKey}>
      <Info className="i i-sm" aria-hidden />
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
  const shown = entries.filter((e) => e.id !== answerId && inFlow(e) && (e.kind === "text" || show));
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

  const items: ReactNode[] = [];
  const first = shown[0];
  if (answered && show && first && (open || isFolded(first.id))) {
    items.push(
      <div key="summary" className="chat-flow__item chat-steps">
        <button type="button" className="chat-steps__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown className="i i-sm" aria-hidden /> : <ChevronRight className="i i-sm" aria-hidden />}
          <span className="truncate">{summary(t, steps, files) || t.flow.howFound}</span>
        </button>
      </div>,
    );
  }
  for (const e of entries) {
    if (!inFlow(e)) continue;
    const isAnswer = e.id === answerId;
    const folded = !isAnswer && isFolded(e.id);
    const foldKey = !isAnswer && folds && pending && !pending.has(e.id) ? e.id : undefined;
    if (e.kind === "text") {
      items.push(<FlowText key={e.id} text={isAnswer ? text : e.text} note={!isAnswer} live={streaming && e.live} appear={streaming} folded={folded} foldKey={foldKey} sources={sources} markers={isAnswer ? markers : undefined} activeN={activeCite} onCite={onCite} />);
    } else if (show && e.kind === "step") {
      // Until it folds out of view a search keeps the cards on screen: narrowing them to the cited ones would move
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

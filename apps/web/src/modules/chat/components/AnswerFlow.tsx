"use client";

import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, FileText, Info, Search, type LucideIcon } from "lucide-react";
import { memo, useState, type ReactNode } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { rel } from "@/lib/format";
import { locationLabel } from "@/modules/knowledge/content/reference";

import type { AnswerState } from "../thread";
import { notePlacement, type AnswerSource, type FlowEntry, type FoundSource, type StepKind, type WorkStep } from "../turn";
import { AnswerMarkdown } from "./AnswerMarkdown";

/** Icons of the steps the flow shows (`WorkStep.shown`). */
const STEP_ICON: Partial<Record<StepKind, LucideIcon>> = { search: Search, read: FileText };

/** Documents a search shows before "Show more" while the answer is still being found. */
const FOUND_SHOWN = 3;

/** The folded flow in one line (preview `stepsSummary`): what was done, never how many or how long. */
function summary(steps: readonly WorkStep[], files: boolean): string {
  const parts: string[] = [];
  for (const s of steps) if (!parts.includes(s.label)) parts.push(s.label);
  if (files) parts.push("Đã tạo tệp");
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
  const meta = [source.collection, source.update_time ? rel(source.update_time) : null].filter(Boolean).join(" · ");
  const where = locationLabel(source);
  return (
    <button type="button" role="listitem" className="chat-doc is-fresh" style={{ animationDelay: `${index * 70}ms` }} onClick={() => onOpen?.(source)}>
      <FileIcon size="sm" mime={source.mime_type} name={source.file_name ?? source.title} />
      <span className="chat-doc__head">
        <span className="chat-doc__title truncate" translate="no">
          {source.title || "Tài liệu chưa đặt tên"}
        </span>
        {meta ? <span className="chat-doc__meta truncate">{meta}</span> : null}
        {cited?.length ? (
          <span className="chat-doc__ns" aria-label={`Nguồn ${cited.join(", ")}`}>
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
  const [all, setAll] = useState(false);
  const cards = (list: readonly FoundSource[]) =>
    list.length ? (
      <div className="chat-docs" role="list" aria-label="Tài liệu tìm thấy">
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
        {sources.length > FOUND_SHOWN ? toggle(all ? "Thu gọn" : "Xem thêm") : null}
      </>
    );
  }
  const used = sources.filter((s) => cited.has(s.item));
  const unused = sources.filter((s) => !cited.has(s.item));
  if (!unused.length) return cards(used);
  const label = used.length ? (all ? "Ẩn các tài liệu khác" : "Xem các tài liệu khác đã tìm thấy") : all ? "Ẩn tài liệu đã tìm thấy" : "Xem tài liệu đã tìm thấy";
  return (
    <>
      {cards(all ? [...used, ...unused] : used)}
      {toggle(label)}
    </>
  );
}

/** One action, on the rail where it happened: while it runs, what it does now (and the query it looks for, as it is
 *  written); once done, the same row says what it did, and what it found appears below it. */
function ActionRow({ step: s, folded, cited, answered, onOpenSource }: { step: WorkStep; folded: boolean; cited: ReadonlyMap<string, number[]>; answered: boolean; onOpenSource?: (source: FoundSource) => void }) {
  const [fresh] = useState(s.live);
  if (s.live) {
    return (
      <div className={clsx("chat-flow__item is-work chat-step is-live", fresh && "is-fresh")} role="status" aria-live="polite">
        <Thinking />
        <span className="chat-steps__label truncate">{s.label}</span>
        {s.query ? (
          <span className="chat-steps__q truncate" translate="no">
            “{s.query}”
          </span>
        ) : null}
      </div>
    );
  }
  const Icon = STEP_ICON[s.kind] ?? Check;
  const detail = s.query ? `“${s.query}”` : s.detail;
  return (
    <div className={clsx("chat-flow__item is-work chat-step", s.bad && "is-bad", fresh && "is-fresh", folded && "is-folded")}>
      <Icon className="i i-sm" aria-hidden />
      <div className="grow">
        <span>{s.label}</span>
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
function LimitNote({ label, fresh, folded }: { label: string; fresh: boolean; folded: boolean }) {
  const [entering] = useState(fresh);
  return (
    <div className={clsx("chat-flow__item is-work chat-step", entering && "is-fresh", folded && "is-folded")}>
      <Info className="i i-sm" aria-hidden />
      <div className="grow">
        <span className="muted">{label}</span>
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
  sources: readonly AnswerSource[];
  activeN?: number | null;
  onCite?: (n: number) => void;
}

/** Text the assistant wrote, where it wrote it: becoming a note changes its style, never its place. */
const FlowText = memo(function FlowText({ text, note, live, folded, sources, activeN, onCite }: FlowTextProps) {
  const [fresh] = useState(live);
  return (
    <div className={clsx("chat-flow__item chat-flow__text", note && "is-work is-note", fresh && "is-fresh", folded && "is-folded")}>
      <AnswerMarkdown text={text} sources={sources} streaming={live} activeN={activeN} onCite={onCite} className={note ? "chat-answer chat-answer--note" : "chat-answer"} />
    </div>
  );
});

export interface AnswerFlowProps {
  /** What the turn wrote and ran, in output order (empty for an answer not streamed here). */
  flow: readonly FlowEntry[];
  /** The answer: the flow's last text when it is not a note, else written after the flow. */
  text: string;
  sources: readonly AnswerSource[];
  state: AnswerState;
  /** "Show how answers were found". */
  show: boolean;
  /** The turn saved a file. */
  files?: boolean;
  /** Source numbers of each cited document, by item name. */
  cited: ReadonlyMap<string, number[]>;
  activeCite?: number | null;
  onCite?: (n: number) => void;
  onOpenSource?: (source: FoundSource) => void;
}

/**
 * The turn as it happens, in output order on one column (preview `flowHtml`, conversation_loop.md "Clients see what
 * matters to the reader"): what the assistant says, what it does that the reader can use (searches and their
 * documents, documents read), then the answer written below them. The work behind an answer or a file never shows:
 * a note the model marks as commentary waits until what follows it is known — it joins the flow above a step the
 * reader sees, and above work that is never shown it is only the live row's words while that work runs. While it works
 * nothing on screen moves: entries are keyed by their flow id, new output only appends, and text that turns out to be
 * a note only changes style. The row last names what runs or says "Thinking". Once the answer is complete everything
 * before it folds, once, under the summary line (it stays mounted, so opening it again shows it where it was); an
 * answer that stops short keeps its flow open. With "Show how answers were found" off, the notes and the live line
 * show while it works and fold away with nothing to open. No counts or timings.
 */
export function AnswerFlow({ flow, text, sources, state, show, files = false, cited, activeCite, onCite, onOpenSource }: AnswerFlowProps) {
  const streaming = state === "streaming";
  const answered = state === "COMPLETED";
  const [open, setOpen] = useState(false);
  const [folding, setFolding] = useState(false);
  const [wasStreaming, setWasStreaming] = useState(streaming);
  if (wasStreaming !== streaming) {
    setWasStreaming(streaming);
    // A new answer starts open; one that completes folds, once, with an entrance for its summary line.
    if (streaming) setOpen(false);
    else if (answered) setFolding(true);
  }

  const last = flow.at(-1);
  const answer = last?.kind === "text" && !last.note ? last : undefined;
  const entries: readonly FlowEntry[] = answer || !text.trim() ? flow : [...flow, { kind: "text", id: "text-final", text, note: false, commentary: false, live: false }];
  const answerId = answer?.id ?? (text.trim() ? "text-final" : undefined);
  const steps = entries.flatMap((e) => (e.kind === "step" ? [e.step] : []));
  const liveStep = [...steps].reverse().find((s) => s.live);
  const placed = notePlacement(entries, answerId, streaming);
  const inFlow = (e: FlowEntry) => (e.kind === "text" ? (placed.get(e.id) ?? "flow") === "flow" : e.kind !== "step" || e.step.shown);
  const said = [...entries].reverse().find((e) => e.kind === "text" && placed.get(e.id) === "status" && !e.live);
  const writing = streaming && entries.some((e) => e.kind === "text" && e.live && inFlow(e));
  // What the reader sees before the answer: notes, limits and the steps shown (the work behind them never shows).
  const before = entries.filter((e) => e.id !== answerId && inFlow(e)).length;

  const items: ReactNode[] = [];
  if (answered && show && before > 0) {
    items.push(
      <div key="summary" className={clsx("chat-flow__item chat-steps", folding && "is-fresh")}>
        <button type="button" className="chat-steps__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown className="i i-sm" aria-hidden /> : <ChevronRight className="i i-sm" aria-hidden />}
          <span className="truncate">{summary(steps.filter((s) => s.shown), files) || "Cách tìm ra câu trả lời này"}</span>
        </button>
      </div>,
    );
  }
  for (const e of entries) {
    if (!inFlow(e)) continue;
    const folded = answered && e.id !== answerId && (!open || !show);
    if (e.kind === "text") {
      const isAnswer = e.id === answerId;
      items.push(<FlowText key={e.id} text={isAnswer ? text : e.text} note={!isAnswer} live={streaming && e.live} folded={folded} sources={sources} activeN={activeCite} onCite={onCite} />);
    } else if (show && e.kind === "step") {
      items.push(<ActionRow key={e.id} step={e.step} folded={folded} cited={cited} answered={answered} onOpenSource={onOpenSource} />);
    } else if (show && e.kind === "limit") {
      items.push(<LimitNote key={e.id} label={e.label} fresh={streaming} folded={folded} />);
    }
  }
  if (streaming && !writing && !(show && liveStep?.shown)) {
    items.push(
      <div key="thinking" className={clsx("chat-flow__item", show ? "is-work chat-step is-live" : "chat-steps__live")} role="status" aria-live="polite">
        <Thinking />
        <span className="chat-steps__label truncate">{(said?.kind === "text" && said.text.trim()) || liveStep?.label || "Đang suy nghĩ"}</span>
      </div>,
    );
  }
  return items.length ? <div className="chat-flow">{items}</div> : null;
}

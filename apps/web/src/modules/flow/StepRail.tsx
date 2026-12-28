"use client";

import clsx from "clsx";
import { Check, FileText, ListTree, Pencil, Search, ShieldCheck, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { flowText } from "@/i18n/messages/flow";
import { announce } from "@/lib/announce";
import { fmtNum, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { DocCover } from "@/modules/knowledge/components/DocCover";

import { groupReads } from "./labels";
import type { FlowDoc, FlowKind, FlowStep } from "./types";

/*
 * The rail of steps, as the chat shows a turn's work (preview `flowHtml`, `docCard`): done rows quiet, the live row
 * with two orbiting dots and a gradient label. A search in a conversation lists its documents with the passage that
 * matched; a run shows the documents it read as thumbnails, together under one row. The Ask tab lays its rows
 * between the assistant's notes (`AnswerFlow`); Work shows a whole rail (`StepRail`): a run's steps as the server
 * streams them, or one compact line for a Work card's chip. The same classes everywhere (chat.css .chat-step, .chat-docs).
 */

const ICON: Record<FlowKind, LucideIcon> = { search: Search, read: FileText, outline: ListTree, write: Pencil, check: ShieldCheck, save: Check, export: Check };

/** Documents a step shows before "Show more" while the run goes on. */
const DOCS_SHOWN = 3;

/** Two orbiting dots: the assistant is working (no spinner). */
export function Thinking() {
  return (
    <span className="chat-think" aria-hidden>
      <i />
      <i />
    </span>
  );
}

/** One document (preview `docCard`): what it is, where it lives, how fresh, its best match (where, then the quote),
 *  and its source numbers once the answer cites it. Opens it at that match. */
export function DocCard({ doc, index, onOpen }: { doc: FlowDoc; index: number; onOpen?: (doc: FlowDoc) => void }) {
  const t = useMessages(flowText).docs;
  const meta = [doc.collection, doc.updateTime ? rel(doc.updateTime) : null].filter(Boolean).join(" · ");
  return (
    <button type="button" role="listitem" className="chat-doc is-fresh" style={{ animationDelay: `${index * 70}ms` }} onClick={() => onOpen?.(doc)}>
      <FileIcon size="sm" mime={doc.mime} name={doc.fileName ?? doc.title} />
      <span className="chat-doc__head">
        <span className="chat-doc__title truncate" translate="no">
          {doc.title || t.untitled}
        </span>
        {meta ? <span className="chat-doc__meta truncate">{meta}</span> : null}
        {doc.cited?.length ? (
          <span className="chat-doc__ns" aria-label={t.sourceNumbers(doc.cited)}>
            {doc.cited.map((n) => (
              <span key={n} className="chat-doc__n">
                {n}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      {doc.quote ? (
        <span className="chat-doc__quote" translate="no">
          {doc.location ? <b>{doc.location} · </b> : null}
          {doc.quote}
        </span>
      ) : null}
    </button>
  );
}

/** A step's documents (preview `foundHtml`). While the run goes on, or when it stopped short: every document, three
 *  then "Show more". Once the answer is written (`answered`): only the documents it cites; the others it found but did
 *  not use stay one quiet link away, since a near match is not a source. */
export function DocCards({ docs, answered = false, onOpen }: { docs: readonly FlowDoc[]; answered?: boolean; onOpen?: (doc: FlowDoc) => void }) {
  const t = useMessages(flowText).docs;
  const [all, setAll] = useState(false);
  const cards = (list: readonly FlowDoc[]) =>
    list.length ? (
      <div className="chat-docs" role="list" aria-label={t.found}>
        {list.map((d, i) => (
          <DocCard key={d.item} doc={d} index={i} onOpen={onOpen} />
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
        {cards(all ? docs : docs.slice(0, DOCS_SHOWN))}
        {docs.length > DOCS_SHOWN ? toggle(all ? t.showLess : t.showMore) : null}
      </>
    );
  }
  const used = docs.filter((d) => d.cited?.length);
  const unused = docs.filter((d) => !d.cited?.length);
  if (!unused.length) return cards(used);
  const label = used.length ? (all ? t.hideOthers : t.showOthers) : all ? t.hideFound : t.showFound;
  return (
    <>
      {cards(all ? [...used, ...unused] : used)}
      {toggle(label)}
    </>
  );
}

/** Thumbnails shown before the last place says how many more there are. */
const TILES_SHOWN = 10;

/** A run's documents as thumbnails: the first page of each, its name under it. The one being read has a light passing
 *  over it. Opens the document; where it lives and how fresh are in its tooltip. */
function DocTiles({ docs, label, onOpen }: { docs: readonly FlowDoc[]; label: string; onOpen?: (doc: FlowDoc) => void }) {
  const t = useMessages(flowText).docs;
  const [all, setAll] = useState(false);
  const shown = all || docs.length <= TILES_SHOWN ? docs : docs.slice(0, TILES_SHOWN - 1);
  const more = docs.length - shown.length;
  return (
    <ul className="chat-tiles" aria-label={label}>
      {shown.map((d) => (
        <li key={d.item}>
          <button type="button" className={clsx("chat-tile is-fresh", d.reading && "is-reading")} title={[d.title || t.untitled, d.collection, d.updateTime ? rel(d.updateTime) : null].filter(Boolean).join(" · ")} onClick={() => onOpen?.(d)}>
            <span className="chat-tile__media">
              <DocCover
                cover={d.cover}
                fallback={
                  <span className="doc-thumb doc-thumb--blank" aria-hidden>
                    <FileIcon mime={d.mime} name={d.fileName ?? d.title} />
                  </span>
                }
              />
            </span>
            <span className="chat-tile__name" translate="no">
              {d.title || t.untitled}
            </span>
          </button>
        </li>
      ))}
      {more ? (
        <li>
          <button type="button" className="chat-tile" aria-label={t.showAll(docs.length)} onClick={() => setAll(true)}>
            <span className="chat-tile__media chat-tile__more num">+{fmtNum(more)}</span>
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** The documents a run reads, in one row that stays in place: what it reads now, then how many it read. */
function ReadsRow({ step: s, fresh, onOpenDoc }: { step: FlowStep; fresh: boolean; onOpenDoc?: (doc: FlowDoc) => void }) {
  const t = useMessages(flowText).docs;
  const [entering] = useState(fresh);
  return (
    <div className={clsx("chat-flow__item is-work chat-step chat-step--tiles", s.live && "is-live", s.bad && "is-bad", entering && "is-fresh")}>
      {s.live ? <Thinking /> : <FileText className="i i-sm" aria-hidden />}
      <div className="grow">
        <div className={s.live ? "chat-steps__label truncate" : undefined}>{s.label}</div>
        {s.docs?.length ? <DocTiles docs={s.docs} label={t.read} onOpen={onOpenDoc} /> : null}
      </div>
    </div>
  );
}

export interface StepRowProps {
  step: FlowStep;
  /** It joined the rail while the run was on screen: it eases in once. */
  fresh?: boolean;
  folded?: boolean;
  /** Folds once it is out of view (`AnswerFlow`). */
  foldKey?: string;
  /** The answer is written: a search narrows its cards to the documents cited. */
  answered?: boolean;
  /** The live row is a status region for assistive technology (off when the rail announces changes itself). */
  status?: boolean;
  /** Documents as thumbnails (a run) instead of a list with the passages that matched (a conversation's search). */
  tiles?: boolean;
  onOpenDoc?: (doc: FlowDoc) => void;
}

/** One step on the rail: while it runs, what it does now (and its detail, a query as it is written); once done, the
 *  same row says what it did, and the documents it read or found appear below it. */
export function StepRow({ step: s, fresh = false, folded = false, foldKey, answered = false, status = true, tiles = false, onOpenDoc }: StepRowProps) {
  const t = useMessages(flowText).docs;
  if (s.live) {
    return (
      <div className={clsx("chat-flow__item is-work chat-step is-live", fresh && "is-fresh")} role={status ? "status" : undefined} aria-live={status ? "polite" : undefined}>
        <Thinking />
        <span className="chat-steps__label truncate">{s.label}</span>
        {s.detail ? (
          <span className="chat-steps__q truncate" translate="no">
            {s.detail}
          </span>
        ) : null}
      </div>
    );
  }
  const Icon = ICON[s.kind];
  return (
    <div className={clsx("chat-flow__item is-work chat-step", s.bad && "is-bad", fresh && "is-fresh", folded && "is-folded")} data-fold={foldKey}>
      <Icon className="i i-sm" aria-hidden />
      <div className="grow">
        <span>{s.label}</span>
        {s.detail ? (
          <span className="muted" translate="no">
            {" "}
            · {s.detail}
          </span>
        ) : null}
        {s.docs?.length ? tiles ? <DocTiles docs={s.docs} label={t.found} onOpen={onOpenDoc} /> : <DocCards docs={s.docs} answered={answered} onOpen={onOpenDoc} /> : null}
      </div>
    </div>
  );
}

export interface StepRailProps {
  steps: readonly FlowStep[];
  /** One line: the live step (or `idle`) with the dots, nothing else. */
  compact?: boolean;
  /** Said on the live row while no step runs (nothing has arrived yet, or the run is between steps). */
  idle?: string;
  onOpenDoc?: (doc: FlowDoc) => void;
}

/**
 * A run's steps in order: the done ones quiet, the live one with the dots, reads that follow one another as one row
 * with their documents as thumbnails; without a live step, `idle` is the live row. Each step is said once to assistive technology as it starts (never the first: the page says it). `compact`
 * is the one live line, for a Work card's chip.
 */
export function StepRail({ steps, compact = false, idle, onOpenDoc }: StepRailProps) {
  const t = useMessages(flowText);
  const live = [...steps].reverse().find((s) => s.live);
  const current = live?.label ?? idle;
  const said = useRef(live?.name ?? (idle ? "idle" : undefined));
  useEffect(() => {
    const key = live?.name ?? (idle ? "idle" : undefined);
    if (!key || said.current === key) return;
    said.current = key;
    if (current) announce(current);
  }, [live?.name, idle, current]);

  if (compact) {
    return current ? (
      <div className="chat-steps__live flow-rail--compact">
        <Thinking />
        <span className="chat-steps__label truncate">{current}</span>
      </div>
    ) : null;
  }
  const idleRow =
    !live && idle ? (
      <div key="idle" className="chat-flow__item is-work chat-step is-live is-fresh">
        <Thinking />
        <span className="chat-steps__label truncate">{idle}</span>
      </div>
    ) : null;
  if (!steps.length && !idleRow) return null;
  return (
    <div className="chat-flow flow-rail">
      {groupReads(t, steps).map((s) =>
        s.kind === "read" ? <ReadsRow key={s.name} step={s} fresh={s.live} onOpenDoc={onOpenDoc} /> : <StepRow key={s.name} step={s} fresh={s.live} status={false} tiles onOpenDoc={onOpenDoc} />,
      )}
      {idleRow}
    </div>
  );
}

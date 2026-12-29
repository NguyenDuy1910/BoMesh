"use client";

import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { CheckIcon, FileTextIcon, type IconComponent, ListTreeIcon, PencilIcon, SearchIcon, ShieldCheckIcon } from "@/components/ui/icons";
import { flowText } from "@/i18n/messages/flow";
import { announce } from "@/lib/announce";
import { clipPassage, fmtNum, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { DocCover } from "@/modules/knowledge/components/DocCover";

import { groupReads } from "./labels";
import type { FlowDoc, FlowKind, FlowStep } from "./types";

/*
 * The rail of steps, as the chat shows a turn's work (preview `flowHtml`, `X.flow.tiles`): done rows quiet, the live row
 * with two orbiting dots and a gradient label. The documents a step read or found are thumbnails under its row, in a
 * conversation as in a run. The Ask tab lays its rows between the assistant's notes (`AnswerFlow`); Work shows a whole
 * rail (`StepRail`): a run's steps as the server streams them, or one compact line for a Work card's chip. The same
 * classes everywhere (chat.css .chat-step, .chat-tiles).
 */

const ICON: Record<FlowKind, IconComponent> = { search: SearchIcon, read: FileTextIcon, outline: ListTreeIcon, write: PencilIcon, check: ShieldCheckIcon, save: CheckIcon, export: CheckIcon };

/** Two orbiting dots: the assistant is working (no spinner). */
export function Thinking() {
  return (
    <span className="chat-think" aria-hidden>
      <i />
      <i />
    </span>
  );
}

/** Thumbnails shown before the last place says how many more there are: two rows of a run's, one of a search's in a
 *  conversation, which the answer comes under. */
const TILES_SHOWN = 10;
const FOUND_SHOWN = 5;

/** A step's documents as thumbnails: the first page of each, its name under it, its source numbers once the answer cites
 *  it. The one being read has a light passing over it. Opens the document (one found, at its best match); where it
 *  lives, how fresh and the passage that matched are in its tooltip. */
function DocTiles({ docs, label, limit = TILES_SHOWN, onOpen }: { docs: readonly FlowDoc[]; label: string; limit?: number; onOpen?: (doc: FlowDoc) => void }) {
  const t = useMessages(flowText).docs;
  const [all, setAll] = useState(false);
  const shown = all || docs.length <= limit ? docs : docs.slice(0, limit - 1);
  const about = (d: FlowDoc) =>
    [[d.title || t.untitled, d.collection, d.updateTime ? rel(d.updateTime) : null].filter(Boolean).join(" · "), d.quote ? [d.location, clipPassage(d.quote)].filter(Boolean).join(" · ") : null].filter(Boolean).join("\n");
  const more = docs.length - shown.length;
  return (
    <ul className="chat-tiles" aria-label={label}>
      {shown.map((d) => (
        <li key={d.item}>
          <button type="button" className={clsx("chat-tile is-fresh", d.reading && "is-reading")} title={about(d)} onClick={() => onOpen?.(d)}>
            <span className="chat-tile__media">
              <DocCover
                cover={d.cover}
                fallback={
                  <span className="doc-thumb doc-thumb--blank" aria-hidden>
                    <FileIcon mime={d.mime} name={d.fileName ?? d.title} />
                  </span>
                }
              />
              {d.cited?.length ? (
                <span className="chat-tile__ns" role="img" aria-label={t.sourceNumbers(d.cited)}>
                  {d.cited.map((n) => (
                    <span key={n} className="chat-tile__n">
                      {n}
                    </span>
                  ))}
                </span>
              ) : null}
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

/** What a conversation's search found. While the answer is on its way, or when it stopped short: every document. Once it
 *  is written (`answered`): only the documents it cites; the others it found but did not use stay one quiet link away,
 *  since a near match is not a source. */
function FoundTiles({ docs, answered, onOpen }: { docs: readonly FlowDoc[]; answered: boolean; onOpen?: (doc: FlowDoc) => void }) {
  const t = useMessages(flowText).docs;
  const [all, setAll] = useState(false);
  const used = answered ? docs.filter((d) => d.cited?.length) : docs;
  const unused = answered ? docs.filter((d) => !d.cited?.length) : [];
  const shown = all ? [...used, ...unused] : used;
  return (
    <>
      {shown.length ? <DocTiles docs={shown} label={t.found} limit={all ? shown.length : FOUND_SHOWN} onOpen={onOpen} /> : null}
      {unused.length ? (
        <div className="chat-docs__more">
          <button type="button" className="link-button" aria-expanded={all} onClick={() => setAll(!all)}>
            {used.length ? (all ? t.hideOthers : t.showOthers) : all ? t.hideFound : t.showFound}
          </button>
        </div>
      ) : null}
    </>
  );
}

/** Documents read one after another, in one row that stays in place: what is read now, then how many were. In a
 *  conversation (`inline`) they take one row, as what a search found does. */
export function ReadsRow({ step: s, fresh, folded = false, foldKey, inline = false, onOpenDoc }: Pick<StepRowProps, "step" | "folded" | "foldKey" | "onOpenDoc"> & { fresh: boolean; inline?: boolean }) {
  const t = useMessages(flowText).docs;
  const [entering] = useState(fresh);
  return (
    <div
      className={clsx("chat-flow__item is-work chat-step chat-step--tiles", s.live && "is-live", s.bad && "is-bad", entering && "is-fresh", folded && "is-folded")}
      data-fold={foldKey}
      role={inline && s.live ? "status" : undefined}
    >
      {s.live ? <Thinking /> : <FileTextIcon className="i i-sm" aria-hidden />}
      <div className="grow">
        <div className={s.live ? "chat-steps__label truncate" : undefined}>{s.label}</div>
        {s.docs?.length ? <DocTiles docs={s.docs} label={t.read} limit={inline ? FOUND_SHOWN : undefined} onOpen={onOpenDoc} /> : null}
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
  /** A conversation's search: whether its answer is written, which narrows what it found to the documents cited. */
  answered?: boolean;
  /** The live row is a status region for assistive technology (off when the rail announces changes itself). */
  status?: boolean;
  onOpenDoc?: (doc: FlowDoc) => void;
}

/** One step on the rail: while it runs, what it does now (and its detail, a query as it is written); once done, the
 *  same row says what it did, and the documents it read or found appear below it. */
export function StepRow({ step: s, fresh = false, folded = false, foldKey, answered, status = true, onOpenDoc }: StepRowProps) {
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
        {!s.docs?.length ? null : answered === undefined ? <DocTiles docs={s.docs} label={t.found} onOpen={onOpenDoc} /> : <FoundTiles docs={s.docs} answered={answered} onOpen={onOpenDoc} />}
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
        s.kind === "read" ? <ReadsRow key={s.name} step={s} fresh={s.live} onOpenDoc={onOpenDoc} /> : <StepRow key={s.name} step={s} fresh={s.live} status={false} onOpenDoc={onOpenDoc} />,
      )}
      {idleRow}
    </div>
  );
}

"use client";

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";
import { TemplateTile, type TemplateLook } from "@/modules/templates";

/** One tile: a ready-made way to ask (a report type, a quiz start), as the server describes it, with its look. */
export interface StripItem extends TemplateLook {
  id: string;
  title: string;
  description: string;
  selected?: boolean;
}

interface Props {
  /** The small caption above the strip. */
  label: string;
  items: readonly StripItem[];
  /** The tiles aren't all known yet (the server's list, or what decides a tile of the caller's own): placeholders of the same shape. */
  pending?: boolean;
  /** A tile pressed, or reached with the arrow keys (`keyboard`): choose it. The caller decides what pressing the chosen one does. */
  onSelect: (item: StripItem, keyboard: boolean) => void;
}

const PLACEHOLDERS = 4;

/**
 * The templates under a job's composer (contract §H; preview `templateStrip()`): one row of tiles that scrolls
 * sideways and snaps, a small caption above it, nothing under a tile but its title and description. It is glanced
 * at, swiped through and picked from: a press chooses a tile (a ring and a check; the others dim a little), the arrow
 * keys move the choice, chevrons appear on hover when the row overflows, the edges fade where there is more. While the
 * list loads — and until the caller knows every tile, so none moves sideways — placeholders; then the tiles fade in;
 * nothing when there is none (the job works without them).
 */
export function TemplateStrip({ label, items, pending = false, onSelect }: Props) {
  const m = useMessages();
  const headingId = useId();
  const row = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ prev: false, next: false });
  const arrived = useAppear(pending);

  /* Where the row can still go: read when it scrolls or changes size (the window, a longer list, a tab change). */
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const read = () => setEdge({ prev: el.scrollLeft > 2, next: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    read();
    el.addEventListener("scroll", read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", read);
      ro.disconnect();
    };
  }, [items.length, pending]);

  const selectedIndex = items.findIndex((x) => x.selected);

  /* The chosen tile stays in view, whichever way it was chosen (a press on a half-hidden tile, the keys, an address). */
  useEffect(() => {
    if (selectedIndex < 0) return;
    row.current?.querySelectorAll<HTMLElement>(".tpl")[selectedIndex]?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [selectedIndex]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!items.length) return;
    let next: number;
    if (e.key === "ArrowRight") next = selectedIndex < 0 ? 0 : Math.min(items.length - 1, selectedIndex + 1);
    else if (e.key === "ArrowLeft") next = selectedIndex < 0 ? items.length - 1 : Math.max(0, selectedIndex - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    if (next === selectedIndex) return;
    onSelect(items[next], true);
    row.current?.querySelectorAll<HTMLElement>(".tpl")[next]?.focus({ preventScroll: true });
  };

  const scrollBy = (dir: -1 | 1) => {
    const el = row.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  if (!pending && !items.length) return null;
  return (
    <section className={clsx("tpl-strip", selectedIndex >= 0 && "has-selected")} aria-labelledby={headingId} aria-busy={pending || undefined}>
      <h2 className="tpl-strip__title" id={headingId}>
        {label}
      </h2>
      <div className={clsx("tpl-strip__frame", edge.prev && "can-prev", edge.next && "can-next")}>
        <div className={clsx("tpl-strip__row", arrived)} ref={row} role="group" aria-label={pending ? m.common.loading : label} onKeyDown={onKeyDown}>
          {pending
            ? Array.from({ length: PLACEHOLDERS }, (_, i) => (
                <div key={i} className="tpl tpl--skeleton">
                  <Skeleton className="tpl-tile__skel" />
                  <Skeleton className="skeleton--line" style={{ width: "60%" }} />
                  <Skeleton className="skeleton--line" style={{ width: "90%", height: 10 }} />
                </div>
              ))
            : items.map((x) => <TemplateTile key={x.id} tone={x.tone} icon={x.icon} sketch={x.sketch} title={x.title} description={x.description} selected={x.selected ?? false} onPress={() => onSelect(x, false)} />)}
        </div>
        {/* Pointer conveniences: the keys and a swipe do the same, so they stay out of the tab order. */}
        <button type="button" className="tpl-strip__nav tpl-strip__nav--prev" tabIndex={-1} aria-hidden onClick={() => scrollBy(-1)}>
          <ChevronLeft className="i" aria-hidden />
        </button>
        <button type="button" className="tpl-strip__nav tpl-strip__nav--next" tabIndex={-1} aria-hidden onClick={() => scrollBy(1)}>
          <ChevronRight className="i" aria-hidden />
        </button>
      </div>
    </section>
  );
}

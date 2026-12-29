"use client";

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";
import { TemplateTile, type TemplateLook } from "@/modules/templates";

/** One tile: a ready-made way to ask, as the server describes it, with its look. */
export interface StripItem extends TemplateLook {
  id: string;
  title: string;
  description: string;
}

interface Props {
  /** The small caption above the strip. */
  label: string;
  items: readonly StripItem[];
  /** The server's list isn't back yet: placeholders of the same shape. */
  pending?: boolean;
  onPress: (id: string) => void;
}

const PLACEHOLDERS = 4;

/**
 * The templates under a mode's composer (preview `templateStrip()`): one row of tiles that scrolls sideways and snaps,
 * a small caption above it, nothing under a tile but its title and description. It is glanced at, swiped through and
 * pressed: the arrow keys move between the tiles, chevrons appear on hover when the row overflows, the edges fade where
 * there is more. While the list loads, placeholders; then the tiles fade in; nothing when there is none.
 */
export function TemplateStrip({ label, items, pending = false, onPress }: Props) {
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

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tiles = [...(row.current?.querySelectorAll<HTMLElement>(".tpl") ?? [])];
    const at = tiles.indexOf(document.activeElement as HTMLElement);
    if (!tiles.length) return;
    let next: number;
    if (e.key === "ArrowRight") next = Math.min(tiles.length - 1, at + 1);
    else if (e.key === "ArrowLeft") next = at < 0 ? tiles.length - 1 : Math.max(0, at - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tiles.length - 1;
    else return;
    e.preventDefault();
    tiles[next].focus({ preventScroll: true });
    tiles[next].scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
  };

  const scrollBy = (dir: -1 | 1) => {
    const el = row.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  if (!pending && !items.length) return null;
  return (
    <section className="tpl-strip" aria-labelledby={headingId} aria-busy={pending || undefined}>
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
            : items.map((x) => <TemplateTile key={x.id} tone={x.tone} icon={x.icon} sketch={x.sketch} title={x.title} description={x.description} onPress={() => onPress(x.id)} />)}
        </div>
        {/* Pointer conveniences: the keys and a swipe do the same, so they stay out of the tab order. */}
        <button type="button" className="tpl-strip__nav tpl-strip__nav--prev" tabIndex={-1} aria-hidden onClick={() => scrollBy(-1)}>
          <ChevronLeftIcon className="i" aria-hidden />
        </button>
        <button type="button" className="tpl-strip__nav tpl-strip__nav--next" tabIndex={-1} aria-hidden onClick={() => scrollBy(1)}>
          <ChevronRightIcon className="i" aria-hidden />
        </button>
      </div>
    </section>
  );
}

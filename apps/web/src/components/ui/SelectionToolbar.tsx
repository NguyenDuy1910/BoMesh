"use client";

import { Button } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { toast } from "@/components/ui/Toast";
import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

import { AskIcon, CopyIcon } from "./icons";

const MAX = 800;
/** Kept clear of the window's edges; the bar is about this wide. */
const GAP = 8;
const WIDTH = 220;
/** A touch selection has settled (its handles stopped moving). */
const SETTLE_MS = 350;

interface Selected {
  text: string;
  /** The element the selection starts in. */
  node: Element;
  /** Viewport coordinates: the bar is fixed and dismissed on scroll. */
  left: number;
  top: number;
}

export interface SelectionToolbarProps {
  /** What can be selected here: the selection must start inside a match. */
  within: string;
  min?: number;
  /** Asks about the passage; absent when nothing can be asked here (Copy alone). */
  onAsk?: (text: string, node: Element) => void;
}

/**
 * Select to ask (preview `features/select-ask.js`): the one bar over selected text, on a document, an answer or a
 * question of a quiz. Ask AI hands the passage to the page it is on; Copy copies it. Over the selection with a mouse,
 * under it on touch (the system's own menu is above). Scrolling, Escape or a new selection dismisses it.
 */
export function SelectionToolbar({ within, min = 2, onAsk }: SelectionToolbarProps) {
  const t = useMessages(uiText).selection;
  const [sel, setSel] = useState<Selected | null>(null);
  const touch = useRef(false);

  useEffect(() => {
    let timer = 0;
    const inBar = (e: Event) => !!(e.target as Element | null)?.closest?.(".doc-sel");
    const read = () => {
      const s = window.getSelection();
      const text = s ? String(s).trim() : "";
      const node = s?.anchorNode?.parentElement;
      if (!s?.rangeCount || text.length < min || text.length > MAX || !node?.closest(within)) return setSel(null);
      const r = s.getRangeAt(0).getBoundingClientRect();
      const left = Math.max(GAP, Math.min(window.innerWidth - WIDTH - GAP, r.left + r.width / 2 - WIDTH / 2));
      const top = touch.current ? Math.min(window.innerHeight - 56, r.bottom + 12) : Math.max(GAP, r.top - 44);
      setSel({ text, node, left, top });
    };
    const later = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, ms);
    };
    /* Pressing the bar itself may drop the selection: what it shows stays until it acts. */
    let pressing = false;
    const onDown = (e: PointerEvent) => {
      touch.current = e.pointerType !== "mouse";
      pressing = inBar(e);
    };
    const onUp = (e: MouseEvent) => {
      if (!inBar(e)) later(0);
    };
    const onChange = () => {
      if (touch.current && !pressing) later(SETTLE_MS);
    };
    const onScroll = (e: Event) => {
      if (!inBar(e)) setSel(null);
    };
    /* Before the page's own Escape (a side panel): the first one only puts the bar away. */
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !document.querySelector(".doc-sel")) return;
      e.preventDefault();
      setSel(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("selectionchange", onChange);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("selectionchange", onChange);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [within, min]);

  if (!sel) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sel.text);
      toast(t.copied);
      setSel(null);
    } catch {
      toast(t.copyFailed, { tone: "danger" });
    }
  };
  return createPortal(
    <div className="doc-sel" role="toolbar" aria-label={t.label} style={{ position: "fixed", left: sel.left, top: sel.top }}>
      {onAsk ? (
        <Button
          size="sm"
          variant="ghost"
          aria-label={t.askPassage}
          onPress={() => {
            setSel(null);
            onAsk(sel.text.replace(/\s+/g, " "), sel.node);
          }}
        >
          <AskIcon className="i" aria-hidden />
          {t.ask}
        </Button>
      ) : null}
      <Button size="sm" variant="ghost" onPress={() => void copy()}>
        <CopyIcon className="i" aria-hidden />
        {t.copy}
      </Button>
    </div>,
    document.body,
  );
}

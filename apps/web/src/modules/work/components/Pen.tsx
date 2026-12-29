"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";

import { paceOf, strokes } from "../ink";
import { MathText } from "./MathText";

/** The nib stands this far above the bottom of the line box, about on the baseline. */
const BASELINE = 4;
/** The longest step of one frame, so a stalled frame never makes the pen jump. */
const MAX_FRAME = 64;

/** The pen itself, once per page (`.quiz-page`); {@link InkText} and {@link usePenRest} move it. */
export function Pen({ ref }: { ref: RefObject<HTMLSpanElement | null> }) {
  return (
    <span className="quiz-pen" aria-hidden ref={ref}>
      <svg viewBox="0 0 40 40">
        <g transform="translate(1 39) rotate(45)">
          <rect className="quiz-pen__barrel" x="-4" y="-46" width="8" height="32" rx="4" />
          <rect className="quiz-pen__shine" x="-2.2" y="-42" width="1.6" height="24" rx=".8" />
          <rect className="quiz-pen__band" x="-4" y="-17" width="8" height="2.4" />
          <path className="quiz-pen__nib" d="M-3.4-14.6h6.8L2.6-8 0 0l-2.6-8z" />
          <path className="quiz-pen__slit" d="M0-9v7" />
        </g>
      </svg>
    </span>
  );
}

/** Puts the nib at `x`, on the line of `el`. */
function place(pen: HTMLElement, el: Element, x: number) {
  const page = pen.offsetParent?.getBoundingClientRect();
  if (page) pen.style.transform = `translate(${x - page.left}px, ${el.getBoundingClientRect().bottom - BASELINE - page.top}px)`;
}

/**
 * Between questions the pen waits over the line of the next one (`[data-next]`), and leaves the page when there is
 * none. Runs after every render of the page, which is when that line may have moved.
 */
export function usePenRest(pen: RefObject<HTMLSpanElement | null>, writing: boolean) {
  useLayoutEffect(() => {
    const el = pen.current;
    if (!el || writing) return;
    const line = el.parentElement?.querySelector("[data-next]");
    el.classList.add("is-resting");
    el.classList.toggle("is-on", !!line);
    if (line) place(el, line, line.getBoundingClientRect().left);
  });
}

/**
 * The words of the question under the pen. All of them are laid out from the start and inked as the nib passes, so the
 * page never moves while it writes; the DOM is driven directly, a frame at a time, without rendering again.
 * `waiting`: characters of the questions behind this one.
 */
export function InkText({ text, waiting, finished, pen, onDone }: { text: string; waiting: number; finished: boolean; pen: RefObject<HTMLSpanElement | null>; onDone: (text: string) => void }) {
  const parts = useMemo(() => strokes(text), [text]);
  const root = useRef<HTMLSpanElement>(null);
  const now = useRef({ waiting, finished, onDone });
  useEffect(() => {
    now.current = { waiting, finished, onDone };
  });
  useLayoutEffect(() => {
    const words = [...(root.current?.querySelectorAll<HTMLElement>(".ink__u") ?? [])];
    const sizes = parts.flatMap((p) => (typeof p === "string" ? [] : [p.size]));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    let written = 0;
    let at = 0;
    /** Characters before the word under the nib. */
    let before = 0;
    let last = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const el = pen.current;
      written += (Math.min(MAX_FRAME, Math.max(0, t - last)) / 1000) * paceOf(now.current.waiting + total - written, now.current.finished);
      last = t;
      while (at < words.length && written >= before + sizes[at]) {
        words[at].classList.add("is-in");
        words[at].style.clipPath = "";
        before += sizes[at];
        at += 1;
      }
      if (at >= words.length) {
        if (el) (el.firstElementChild as SVGElement).style.transform = "";
        now.current.onDone(text);
        return;
      }
      const word = words[at];
      const part = (written - before) / sizes[at];
      word.classList.add("is-in");
      // Above, below and before the word stay open: accents and tails reach outside its box.
      word.style.clipPath = `inset(-.3em ${(1 - part) * 100}% -.3em -.1em)`;
      if (el) {
        const box = word.getBoundingClientRect();
        el.classList.remove("is-resting");
        el.classList.add("is-on");
        place(el, word, box.left + box.width * part);
        (el.firstElementChild as SVGElement).style.transform = `translateY(${Math.sin(t / 45) * 1.6}px) rotate(${Math.sin(t / 90) * 5}deg)`;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [parts, pen, text]);
  return (
    <span ref={root}>
      {parts.map((p, i) =>
        typeof p === "string" ? (
          p
        ) : (
          <span key={i} className="ink__u">
            <MathText text={p.text} />
          </span>
        ),
      )}
    </span>
  );
}

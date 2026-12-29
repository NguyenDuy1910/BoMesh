/**
 * What the pen of the live quiz writes next, and how fast (`components/Pen.tsx` moves it; preview `penStep`).
 *
 * The server hands over whole questions, each checked by its rules, faster than anyone reads. The pen writes the words
 * of the one at the head of the line; the ones behind it wait their turn. It never writes anything the server has not
 * sent. Pure: no React, no DOM, no clock.
 */

import { mathSegments } from "@/modules/chat/math";

import type { CanvasQuestion } from "./canvas";

export interface InkState {
  /** The text on the page, by place: written by the pen, or there from the start. */
  dry: Readonly<Record<string, string>>;
  /** The places to write, the one under the pen first. */
  queue: readonly string[];
}

export const NO_INK: InkState = { dry: {}, queue: [] };

/**
 * The page after a read. With `write`, a question that is new, or replaced by another, waits for the pen; without it
 * (what was there when the page opened, reduced motion, a stop, a hidden tab) it is simply there. The owner's own
 * words are never written for them.
 */
export function readInk(state: InkState, questions: readonly CanvasQuestion[], write: boolean): InkState {
  const dry: Record<string, string> = {};
  const waiting: string[] = [];
  for (const { key, question, edited } of questions) {
    if (!question) continue;
    if (state.dry[key] === question.q || !write || edited) dry[key] = question.q;
    else {
      waiting.push(key);
      // Being replaced: the text before stays known, so the same text coming back is not written again.
      if (key in state.dry) dry[key] = state.dry[key];
    }
  }
  // Who waited first is written first; the rest follow in the order of the page.
  const queue = [...state.queue.filter((key) => waiting.includes(key)), ...waiting.filter((key) => !state.queue.includes(key))];
  const same = queue.length === state.queue.length && queue.every((key, i) => key === state.queue[i]);
  const keys = Object.keys(dry);
  if (same && keys.length === Object.keys(state.dry).length && keys.every((key) => dry[key] === state.dry[key])) return state;
  return { dry, queue };
}

/** The pen finished `text` in the place `key`. */
export function dried(state: InkState, key: string, text: string): InkState {
  return state.queue.includes(key) ? { dry: { ...state.dry, [key]: text }, queue: state.queue.filter((k) => k !== key) } : state;
}

/** One stroke of the pen: a word, or a formula, which is written whole. */
export interface Stroke {
  text: string;
  math: boolean;
  /** How long it takes, in characters. */
  size: number;
}

/** A question as strokes and the spaces between them (which take none). */
export function strokes(text: string): (Stroke | string)[] {
  return mathSegments(text).flatMap((s): (Stroke | string)[] =>
    s.math
      ? [{ text: s.display ? `$$${s.text}$$` : `$${s.text}$`, math: true, size: Math.max(4, Math.min(16, s.text.length)) }]
      : s.text
          .split(/(\s+)/)
          .filter(Boolean)
          .map((part) => (/^\s+$/.test(part) ? part : { text: part, math: false, size: part.length + 1 })),
  );
}

/** Characters a second at an easy pace. */
export const PACE = 70;

/**
 * How fast to write with `waiting` characters to go: an easy pace, faster when more wait, so the pen is never more than
 * about three seconds behind — one second once the quiz is finished, when the page is waiting for the pen.
 */
export const paceOf = (waiting: number, finished: boolean): number => Math.max(PACE, waiting / (finished ? 1 : 3));

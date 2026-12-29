"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

import type { CanvasQuestion } from "./canvas";
import { dried, NO_INK, readInk } from "./ink";

const CALM = "(prefers-reduced-motion: reduce)";
const onCalm = (changed: () => void) => {
  const query = window.matchMedia(CALM);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};

/**
 * What the pen writes on the page of a live quiz (`ink.ts`). `writing`: the run goes on, or has just finished and the
 * pen is catching up; otherwise, for someone who asked for less motion and in a tab nobody watches, every question is
 * simply there.
 */
export function useInk(questions: readonly CanvasQuestion[], writing: boolean) {
  const calm = useSyncExternalStore(onCalm, () => window.matchMedia(CALM).matches, () => true);
  // A hidden tab draws no frames: the pen would stand still there, and the finished quiz would wait for it.
  const hidden = useSyncExternalStore(onVisibility, () => document.hidden, () => true);
  // What is there when the page opens was written before.
  const [ink, setInk] = useState(() => readInk(NO_INK, questions, false));
  const next = readInk(ink, questions, writing && !calm && !hidden);
  // Taken in during render, so a new question never shows whole for a frame before the pen starts on it.
  if (next !== ink) setInk(next);
  const done = useCallback((key: string, text: string) => setInk((state) => dried(state, key, text)), []);
  return { ink: next, done };
}

"use client";

import type { shellText } from "@/i18n/messages/shell";

/** The product tour runs on New chat (and the sidebar around it). */
export const TOUR_PATH = "/chat";

type ShellMessages = (typeof shellText)["vi"];

export interface TourStep {
  /** Also the step's copy in `shellText.tour.steps`. */
  id: keyof ShellMessages["tour"]["steps"];
  /** What the step points at; the first match on screen. */
  sel: string;
}

/**
 * The tour's steps in order (preview `features/chat.js` TOUR): New chat's Ask box, the samples while they
 * are there, then the sidebar's
 * Knowledge and New chat rows and Search. A step whose target isn't on screen is skipped.
 */
export const TOUR: readonly TourStep[] = [
  { id: "ask", sel: "#chat-ask" },
  { id: "start", sel: "#home-samples" },
  { id: "knowledge", sel: "#nav-knowledge" },
  { id: "chat", sel: "#nav-chat" },
  { id: "search", sel: "#side-search, #topbar-search" },
];

/** The first on-screen element a step points at (phones show some controls in other places, or not at all). */
export function tourTarget(sel: string): Element | null {
  const width = document.body.clientWidth;
  return (
    [...document.querySelectorAll(sel)].find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 4 && r.left < width - 4;
    }) ?? null
  );
}

/** The steps on screen right now, in tour order (their ids). */
export function shownTourSteps(): string[] {
  return TOUR.filter((s) => tourTarget(s.sel)).map((s) => s.id);
}

/** New chat has finished loading: its Ask box is there and what waits under it has settled. */
export function canvasReady(): boolean {
  return !!document.querySelector("#chat-ask") && !document.querySelector(".chat-canvas[aria-busy='true']");
}

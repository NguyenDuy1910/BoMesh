"use client";

import { useSyncExternalStore } from "react";

/** Drafts per place ("new" for New chat, "proj:<id>", a conversation id): they never leak between threads and survive
 *  navigation. Only the composer showing a draft reads it, so typing re-renders that composer and nothing else. */
const drafts = new Map<string, string>();
const draftListeners = new Set<() => void>();

function subscribeDrafts(listener: () => void) {
  draftListeners.add(listener);
  return () => void draftListeners.delete(listener);
}

export function getDraft(key: string): string {
  return drafts.get(key) ?? "";
}

/** Set a place's draft from anywhere (URL entry, a suggestion, clearing after send). */
export function setDraft(key: string, value: string) {
  if (getDraft(key) === value) return;
  drafts.set(key, value);
  for (const l of draftListeners) l();
}

/** A place's draft, re-rendering only the caller when it changes. */
export function useDraft(key: string): string {
  return useSyncExternalStore(subscribeDrafts, () => getDraft(key), () => "");
}

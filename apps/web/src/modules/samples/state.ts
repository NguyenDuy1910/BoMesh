"use client";

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The person's own files on their way into New chat's composer, with the request they are for. Chosen before signing in (a
 *  file picker opens only on the press that asked for it), so they wait here until New chat is the member's. */
export interface Handoff {
  files: File[];
  text?: string;
}
let handoff: Handoff | null = null;

export function handOff(next: Handoff) {
  handoff = next;
  for (const l of listeners) l();
}

export function useHandoff(): Handoff | null {
  return useSyncExternalStore(subscribe, () => handoff, () => null);
}

export function takeHandoff(): Handoff | null {
  const next = handoff;
  handoff = null;
  return next;
}

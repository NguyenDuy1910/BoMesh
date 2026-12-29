"use client";

import { useSyncExternalStore } from "react";

import { getSession, useSession } from "@/lib/session";

/**
 * What a person did with the samples, on this device: the ones they opened, their score, and whether they hid them. One
 * entry per person (a visitor's goes with them once they sign in, {@link adoptVisitorSamples}). No React Query, no server:
 * samples are not part of anyone's work.
 */
export interface TriedSample {
  at: number;
  /** Right answers of the last full practice. */
  right?: number;
  total?: number;
}

export interface SampleState {
  tried: Readonly<Record<string, TriedSample>>;
  hidden: boolean;
}

const NONE: SampleState = { tried: {}, hidden: false };
const VISITOR = "visitor";
const keyOf = (user: string | undefined) => `bomesh.samples.${user ?? VISITOR}`;
const listeners = new Set<() => void>();
/** Parsed once per stored text, so a snapshot keeps its identity. */
const parsed = new Map<string, { raw: string | null; state: SampleState }>();

function read(user: string | undefined): SampleState {
  const key = keyOf(user);
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    // Storage unavailable: nothing is remembered.
  }
  const known = parsed.get(key);
  if (known && known.raw === raw) return known.state;
  let state = NONE;
  try {
    const value = raw ? (JSON.parse(raw) as Partial<SampleState>) : null;
    if (value) state = { tried: value.tried ?? {}, hidden: !!value.hidden };
  } catch {
    // Not ours: start over.
  }
  parsed.set(key, { raw, state });
  return state;
}

function write(user: string | undefined, state: SampleState) {
  try {
    window.localStorage.setItem(keyOf(user), JSON.stringify(state));
  } catch {
    // Storage unavailable: the choice lasts as long as the page.
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

const me = () => getSession()?.user.name;

export function useSampleState(): SampleState {
  const user = useSession()?.user.name;
  return useSyncExternalStore(subscribe, () => read(user), () => NONE);
}

export function markSampleTried(id: string, score?: { right: number; total: number }) {
  const state = read(me());
  write(me(), { ...state, tried: { ...state.tried, [id]: { ...state.tried[id], ...score, at: Date.now() } } });
}

export function setSamplesHidden(hidden: boolean) {
  write(me(), { ...read(me()), hidden });
}

/** Signed in over a visitor's page: what they tried goes with them. */
export function adoptVisitorSamples() {
  if (!me()) return;
  const visitor = read(undefined);
  if (visitor === NONE) return;
  const mine = read(me());
  write(me(), { tried: { ...visitor.tried, ...mine.tried }, hidden: mine.hidden || visitor.hidden });
  window.localStorage.removeItem(keyOf(undefined));
}

/** The sample opened last, of the ones still listed. */
export function lastTried(state: SampleState, ids: readonly string[]): (TriedSample & { id: string }) | null {
  return ids.reduce<(TriedSample & { id: string }) | null>((last, id) => {
    const tried = state.tried[id];
    return tried && (!last || tried.at > last.at) ? { id, ...tried } : last;
  }, null);
}

/* ═══════════════ This visit only ═══════════════ */

/** The answer given to a sample quiz's first question on its card, so the whole quiz goes on from there. */
const firstAnswers = new Map<string, number>();
export const firstAnswer = (id: string): number | undefined => firstAnswers.get(id);
export const setFirstAnswer = (id: string, choice: number) => void firstAnswers.set(id, choice);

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

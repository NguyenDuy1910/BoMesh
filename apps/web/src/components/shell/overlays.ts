"use client";

import { useSyncExternalStore } from "react";

/**
 * Shell overlays (preview `S.palette`, `S.modal`, `S.drawer`): one module
 * store, so any page or menu can open them with a plain function call and
 * the AppShell renders them.
 */
export type ShellOverlay = "palette" | "preferences" | "appearance" | "shortcuts" | null;

interface OverlayState {
  open: ShellOverlay;
  /** Initial palette query. */
  query: string;
  /** The product tour is running (or on its way: opening New chat, waiting for it to load). */
  tour: boolean;
  /** Preferences section to scroll to when the dialog opens. */
  prefsFocus: PreferencesSection | null;
}

export type PreferencesSection = "notifications";

let state: OverlayState = { open: null, query: "", tour: false, prefsFocus: null };
const listeners = new Set<() => void>();

function set(patch: Partial<OverlayState>) {
  // Nothing changes (closing with nothing open, on every new address): subscribers are not re-rendered.
  if ((Object.keys(patch) as (keyof OverlayState)[]).every((key) => state[key] === patch[key])) return;
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const SERVER: OverlayState = { open: null, query: "", tour: false, prefsFocus: null };

export function useShellOverlays(): OverlayState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}

/** ⌘K: one search for everything the caller may open. */
export function openCommandPalette(query = ""): void {
  set({ open: "palette", query });
}

/** Preferences; `focus` scrolls to a section (the Inbox's Notification settings opens Email notifications). */
export function openPreferences(focus: PreferencesSection | null = null): void {
  set({ open: "preferences", prefsFocus: focus });
}

/** The Appearance drawer replaces an open Preferences dialog (preview `X.appearance.open`). */
export function openAppearance(): void {
  set({ open: "appearance" });
}

export function openShortcuts(): void {
  set({ open: "shortcuts" });
}

export function closeOverlay(): void {
  set({ open: null, query: "", prefsFocus: null });
}

/** Starts the product tour, closing any shell overlay (the tour opens New chat first). */
export function startTour(): void {
  set({ open: null, query: "", prefsFocus: null, tour: true });
}

export function endTour(): void {
  set({ tour: false });
}

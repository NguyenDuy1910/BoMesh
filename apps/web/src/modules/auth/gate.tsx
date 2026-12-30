"use client";

import dynamic from "next/dynamic";
import { useCallback, useSyncExternalStore } from "react";

import { useOpened } from "@/lib/lazy";
import { LANDING_PATH } from "@/lib/navigation";
import { getSession, useSession } from "@/lib/session";
import { useOptionalWorkspace } from "@/lib/workspace";
import { isLinkNext, safeNext } from "@/modules/auth/next";

/**
 * The sign-in dialog's store (preview `X.signinGate`, `requireMember`): how people sign in — only when they act, in place,
 * over the page they're on. Modes:
 * - `join` (a visitor's action, `useRequireMember`): names the action and the workspace they'll join; signed in without
 *   membership it is "Join and continue". Then they join quietly, the workspace context reloads in place and the action runs —
 *   after Create account too: whoever just signed up is never asked a second time.
 * - `plain` (the sidebar's Sign in, the welcome page, `useOpenSignIn`): a member of the workspace on screen stays; anyone
 *   else goes to their last workspace (or to the address a visitor was sent away from); in no workspace yet, they join the
 *   public one they were looking at.
 * - `link` (Sign in on a `/s/…` link page, Use another account): the link resolves again for the account.
 * Closing it keeps browsing. Forgot password and Create account leave for their pages carrying `next` (the address) and come
 * back there with the dialog reopened and the same pending action. Everything lives in memory: a reload forgets it.
 */

/** What the dialog's sentence names: a document (its title when the visitor can see it), or a kind of step. */
export type GateAction = { doc: string; title?: string } | "ask" | "search" | "contribute" | "project" | "request" | "save" | "file" | "sample" | null;
export type GateMode = "join" | "plain" | "link";

export interface PendingGate {
  mode: GateMode;
  /** The workspace on screen when the dialog opened (join mode joins it). */
  workspace: { id: string; displayName: string } | null;
  /** The address it opened over: where Create account and password reset come back to. */
  path: string;
  action: GateAction;
  resume: (() => void) | null;
}

/** What the reopened dialog shows: the email carried back, and the "Password changed" notice after a reset. */
export interface GatePrefill {
  id?: string;
  notice?: "reset";
}

export interface GateState {
  open: boolean;
  pending: PendingGate | null;
  prefill: GatePrefill;
  /** Create account or password reset began on the Sign in page (`/signin`): their way back is that page. */
  fromSignInPage: boolean;
  /** Back from Create account already signed in: nothing is left to ask, so the dialog finishes by itself. */
  finish: boolean;
}

const CLOSED: GateState = { open: false, pending: null, prefill: {}, fromSignInPage: false, finish: false };
let state: GateState = CLOSED;
const listeners = new Set<() => void>();

function set(patch: Partial<GateState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function useGateState(): GateState {
  return useSyncExternalStore(subscribe, () => state, () => CLOSED);
}

export function gateState(): GateState {
  return state;
}

/** The address on screen, as a `next` value. */
export const currentAddress = (): string => `${window.location.pathname}${window.location.search}`;

export function openSignInGate(pending: PendingGate, prefill: GatePrefill = {}): void {
  set({ open: true, pending, prefill, fromSignInPage: false, finish: false });
}

/** ×, Escape, outside, or done: the dialog closes and its pending action is forgotten. */
export function closeSignInGate(): void {
  set({ open: false, pending: null, prefill: {}, finish: false });
}

/** The dialog takes the "finish by itself" request (once). */
export function takeAutoFinish(): void {
  set({ finish: false });
}

/** Forgot password / Create account from the dialog: it closes, keeping its pending action for the way back. */
export function leaveSignInGate(): void {
  set({ open: false, fromSignInPage: false });
}

/** Forgot password / Create account from the Sign in page: their way back is that page. */
export function leaveSignInPage(): void {
  set({ open: false, pending: null, prefill: {}, fromSignInPage: true, finish: false });
}

/** The narrow router surface the way back needs. */
interface Navigate {
  push: (href: string) => void;
}

/**
 * Back to signing in from Create account or password reset (preview `returnToSignin`): the dialog, reopened over the
 * address it came from (`next`) with the same pending action; the Sign in page when that's where it started; with no origin,
 * the plain dialog where BoMesh opens. Signed in by then (a new account), the dialog finishes by itself.
 */
export function returnToSignIn(router: Navigate, prefill: GatePrefill = {}, next?: string | null): void {
  if (state.fromSignInPage) {
    set({ fromSignInPage: false });
    router.push(prefill.id ? `/signin?${new URLSearchParams({ email: prefill.id })}` : "/signin");
    return;
  }
  const to = state.pending?.path ?? safeNext(next) ?? LANDING_PATH;
  const pending: PendingGate = state.pending ?? { mode: isLinkNext(to) ? "link" : "plain", workspace: null, path: to, action: null, resume: null };
  set({ open: true, pending, prefill, finish: Boolean(getSession()) });
  router.push(to);
}

/**
 * The one gate on a visitor's actions (preview `requireMember`): a member goes ahead at once; a visitor gets the sign-in
 * dialog naming the action (signed in: Join and continue), and `resume` runs at the same address once they've signed in,
 * joined and the workspace context has reloaded.
 */
export function useRequireMember(): (action: GateAction, resume: () => void) => void {
  const ws = useOptionalWorkspace();
  return useCallback(
    (action: GateAction, resume: () => void) => {
      if (!ws?.visitor) return resume();
      openSignInGate({ mode: "join", workspace: { id: ws.id, displayName: ws.workspace.displayName }, path: currentAddress(), action, resume });
    },
    [ws],
  );
}

/** The plain dialog (the sidebar's Sign in, the welcome page): just Sign in, no action to run. */
export function useOpenSignIn(): () => void {
  const ws = useOptionalWorkspace();
  return useCallback(
    () =>
      openSignInGate({
        mode: "plain",
        workspace: ws ? { id: ws.id, displayName: ws.workspace.displayName } : null,
        path: currentAddress(),
        action: null,
        resume: null,
      }),
    [ws],
  );
}

/** A link's page (`/s/…`, `/w/…`): Sign in to open this link; the link resolves again for the account. */
export function openLinkSignIn(): void {
  openSignInGate({ mode: "link", workspace: null, path: currentAddress(), action: null, resume: null });
}

/* ── Addresses a visitor may not open (preview `visitorAddress`, `X.visitorWords`) ── */

let visitorWords: string | null = null;
let visitorReturn: { path: string; at: string } | null = null;

/**
 * A visitor sent from `path` to the nearest page they may open (`at`): search words wait in Browse's search box; any other
 * address is where a plain sign-in from `at` goes on to.
 */
export function sendVisitorAway(path: string, at: string, words: string | null): void {
  visitorWords = words;
  visitorReturn = words ? null : { path, at };
}

/** Words a search address left for a visitor; Browse reads them once, on mount, to prefill its search box. */
export function consumeVisitorWords(): string | null {
  const words = visitorWords;
  visitorWords = null;
  return words;
}

/** Another address is on screen: the one the visitor was sent away from is forgotten. */
export function forgetVisitorReturnUnlessAt(href: string): void {
  if (visitorReturn && visitorReturn.at !== href) visitorReturn = null;
}

/** The address a visitor was sent away from, once they sign in (plain) from the page shown instead. */
export function takeVisitorReturn(at: string): string | null {
  const r = visitorReturn;
  visitorReturn = null;
  return r && r.at === at ? r.path : null;
}

/* ── The dialog itself: loaded once a signed-out page is idle, or on first open; then kept mounted so it animates closed ── */

const SignInGateDialog = dynamic(() => import("./components/SignInGateDialog").then((m) => m.SignInGateDialog), { ssr: false });

/** Mounted by the workspace shell and by the pages a link or the welcome lands on. */
export function SignInGateHost() {
  // Signed out, Sign in is likely next: the dialog is ready before it is asked for.
  const opened = useOpened(useGateState().open, !useSession());
  return opened ? <SignInGateDialog /> : null;
}

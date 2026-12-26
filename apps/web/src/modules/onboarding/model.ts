"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";

import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import type { MemberHome } from "@/modules/member-home/api";
import { useMemberHome } from "@/modules/member-home/queries";

/**
 * Onboarding (preview `features/onboarding.js`, docs/NEW_CHAT.md): what a new member needs to learn the workspace, and
 * nothing for everyone else. New chat greets a new member by name and shows Getting started under its composer; the
 * landing's first visit offers the product tour (`WelcomeCard`). Whether someone is new comes from their membership's
 * `joinTime` (the kept workspace context, so it is known at the first paint); Getting started's steps from the member's
 * read model (`GetMemberHome`); hiding Getting started is a preference of this device.
 */

const DAY = 86_400_000;
/** How long a member counts as new (`joinTime`). */
const NEW_FOR = 30 * DAY;

/** In their first 30 days since `joinTime` (an unknown join time is not new). */
export function isNewMember(joinTime: string | undefined, now = Date.now()): boolean {
  const joined = Date.parse(joinTime ?? "");
  return Number.isFinite(joined) && now - joined < NEW_FOR;
}

/** Getting started's three steps, each done by doing it for real. */
export interface StartSteps {
  asked: boolean;
  opened: boolean;
  saved: boolean;
}

/* Getting started hidden, per person and workspace on this device (like the welcome card's seen flag). One store, so New
   chat and the welcome card's step count agree at once. */
const startKey = (user: string, workspace: string) => `bomesh.gettingStarted.${user}:${workspace}`;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function useStartHidden(): [boolean, (hidden: boolean) => void] {
  const user = useSession()?.user.name;
  const { id } = useWorkspace();
  const key = user ? startKey(user, id) : "";
  const hidden = useSyncExternalStore(
    subscribe,
    () => !!key && !!window.localStorage.getItem(key),
    () => false,
  );
  const set = useCallback(
    (next: boolean) => {
      if (!key) return;
      if (next) window.localStorage.setItem(key, String(Date.now()));
      else window.localStorage.removeItem(key);
      for (const l of listeners) l();
    },
    [key],
  );
  return [hidden, set];
}

export interface Onboarding {
  /** The member's read model (pending until it has loaded): Getting started's steps. */
  home: UseQueryResult<MemberHome>;
  /** In their first 30 days (known at once: the membership's `joinTime`; never a visitor). */
  isNew: boolean;
  steps: StartSteps;
  /** Getting started is on New chat (a new member who hasn't hidden it; done or not). */
  starting: boolean;
  /** Getting started is on New chat with steps still open (the product tour's "What to do first"). */
  startOpen: boolean;
  setHidden: (hidden: boolean) => void;
}

/** The signed-in member's onboarding state (preview `X.onboarding.isNew` and Getting started's steps). */
export function useOnboarding({ enabled = true }: { enabled?: boolean } = {}): Onboarding {
  const { member } = useWorkspace();
  const home = useMemberHome({ enabled });
  const [hidden, setHidden] = useStartHidden();
  const data = home.data;
  const isNew = isNewMember(member?.joinTime);
  const steps = {
    asked: (data?.counts?.conversationCount ?? 0) > 0,
    opened: (data?.continue?.recentItems?.length ?? 0) > 0,
    saved: (data?.counts?.savedItemCount ?? 0) > 0,
  };
  const starting = isNew && !hidden;
  return { home, isNew, steps, starting, startOpen: starting && !(steps.asked && steps.opened && steps.saved), setHidden };
}

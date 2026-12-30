"use client";

import { useEffect, useState } from "react";

/**
 * True from the first time `open` is true onwards. Gates a lazily loaded overlay
 * (`next/dynamic`): its code loads on first open, and it stays mounted afterwards so
 * it can animate closed and reopen instantly.
 *
 * `expected`: the overlay is likely to be opened here, so it is mounted (closed) once the page is idle and its first
 * open is as quick as the next ones.
 */
export function useOpened(open: boolean, expected = false): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  useEffect(() => {
    if (!expected || opened) return;
    const mount = () => setOpened(true);
    // Safari has no requestIdleCallback.
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(mount, 1000);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(mount, { timeout: 3000 });
    return () => window.cancelIdleCallback(idle);
  }, [expected, opened]);
  return opened || open;
}

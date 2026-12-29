"use client";

import { useRef } from "react";

/**
 * The loading contract's fade-in (`.appear`, styles/base.css) for content that arrives after the first paint: the class
 * once `pending` — true when the caller first rendered — has become false. Content already there at the first paint (a
 * read served from the cache) gets nothing, so it never fades in for no reason.
 */
export function useAppear(pending: boolean): string | undefined {
  const late = useRef(pending).current;
  return late && !pending ? "appear" : undefined;
}

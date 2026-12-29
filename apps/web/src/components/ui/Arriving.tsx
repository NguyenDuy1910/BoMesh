"use client";

import { useDeferredValue, type ReactNode } from "react";

export interface ArrivingProps {
  /** Its data isn't in yet. */
  pending: boolean;
  /** The same region's skeleton, shown until `children` are drawn. */
  placeholder: ReactNode;
  children?: ReactNode;
}

/**
 * A region too large to draw in one frame (a table of twenty-five documents, a page of document cards). When its data
 * lands the skeleton stays while React draws the content in the background, in slices, so scrolling, typing and presses
 * keep answering; content already there at the first render shows at once. Keep it mounted through `pending`.
 */
export function Arriving({ pending, placeholder, children }: ArrivingProps) {
  const waiting = useDeferredValue(pending);
  return <>{pending || waiting ? placeholder : children}</>;
}

"use client";

import type { ReactNode } from "react";

import { usePlatformNavBadges } from "@/modules/platform/queries";

type Badges = ReturnType<typeof usePlatformNavBadges>;

/**
 * The platform console's sidebar counts, read for an operator in the console. A file of its own, loaded on demand
 * (`Sidebar.tsx`): the platform data layer and its catalogs stay out of every workspace route's first load.
 */
export function PlatformBadges({ children }: { children: (badges: Badges) => ReactNode }) {
  return children(usePlatformNavBadges());
}

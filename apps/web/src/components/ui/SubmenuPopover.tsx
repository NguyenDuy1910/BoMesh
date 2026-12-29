"use client";

import { Dropdown } from "@heroui/react";
import type { ReactNode } from "react";

/** Under this width a submenu has no room on either side of its menu. */
const BESIDE = 680;

/**
 * A submenu's popover: beside its row, or under it on a phone, where beside is off the screen (the preview opens a submenu
 * in place). Every `Dropdown.SubmenuTrigger` uses it.
 */
export function SubmenuPopover({ children }: { children: ReactNode }) {
  const phone = typeof window !== "undefined" && document.body.clientWidth < BESIDE;
  return <Dropdown.Popover placement={phone ? "bottom end" : undefined}>{children}</Dropdown.Popover>;
}

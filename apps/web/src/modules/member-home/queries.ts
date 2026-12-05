"use client";

import { useQuery } from "@tanstack/react-query";

import { useWorkspace } from "@/lib/workspace";

import { getMemberHome, memberHomeKeys } from "./api";

/** The member's read model; shared by New chat (starters, Getting started), the welcome card and popularity ranks. A
 *  visitor has none (no call). */
export function useMemberHome({ enabled = true }: { enabled?: boolean } = {}) {
  const { id, visitor } = useWorkspace();
  return useQuery({ queryKey: memberHomeKeys.memberHome(id), queryFn: () => getMemberHome(id), enabled: enabled && !visitor, staleTime: 60_000 });
}

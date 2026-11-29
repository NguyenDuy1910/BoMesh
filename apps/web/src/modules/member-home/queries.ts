"use client";

import { useQuery } from "@tanstack/react-query";

import { useWorkspace } from "@/lib/workspace";

import { getMemberHome, memberHomeKeys } from "./api";

/** The member's read model; shared by New chat (starters, Getting started), the welcome card and popularity ranks. */
export function useMemberHome({ enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({ queryKey: memberHomeKeys.memberHome(id), queryFn: () => getMemberHome(id), enabled, staleTime: 60_000 });
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { LANDING_PATH } from "@/lib/navigation";

/**
 * `/`: where BoMesh opens, never a sign-in page. Knowledge › Browse in every case: the workspace shell opens it in the
 * caller's workspace, else (signed out, or in no workspace) in the first public workspace as a visitor, else — nothing
 * public — on the welcome page (`/workspaces`, whose one action is Sign in).
 */
export default function IndexPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace(LANDING_PATH);
  }, [router]);
  return null;
}

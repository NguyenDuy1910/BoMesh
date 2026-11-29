"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { LANDING_PATH } from "@/lib/navigation";
import { getSession } from "@/lib/session";

/** `/`: the landing (Knowledge) when signed in, else Sign in. */
export default function IndexPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace(getSession() ? LANDING_PATH : "/signin");
  }, [router]);
  return null;
}

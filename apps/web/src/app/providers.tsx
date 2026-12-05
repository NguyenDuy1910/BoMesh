"use client";

import { I18nProvider, RouterProvider } from "@heroui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { ConfirmHost } from "@/components/ui/Confirm";
import { ToastHost } from "@/components/ui/Toast";
import { LOCALE } from "@/i18n/messages";
import { ApiError } from "@/lib/api/client";
import { preloadServerText } from "@/lib/i18n";
import { sessionTransition, watchSession } from "@/lib/session";
import { forgetShellContexts } from "@/lib/workspace";

/** Errors a person retries rather than the client: each one already took the server's or the client's deadline. */
const SLOW_FAILURES: Readonly<Record<string, true>> = { DEADLINE_EXCEEDED: true, SEARCH_UNAVAILABLE: true };

/** 4xx answers are final; only transient failures are retried, except deadlines (the error offers Try again at once). */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && ((error.status >= 400 && error.status < 500) || SLOW_FAILURES[error.reason ?? error.code])) return false;
  return failureCount < 2;
}

export function Providers({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: shouldRetry, refetchOnWindowFocus: false, staleTime: 30_000 },
          mutations: { retry: false },
        },
      }),
  );

  useEffect(() => {
    // The server-text dictionary, in the background (the boot script already painted the stored appearance).
    void preloadServerText();
  }, []);

  // Caches follow the session, synchronously before the shell re-renders (lib/session.ts `watchSession`): an expired
  // session keeps every result on screen and only stops in-flight requests; the same person signing in again refetches
  // what is shown; signing in over a visitor's page marks what was read as a visitor stale (the sign-in dialog refetches
  // it once the workspace context is the member's); another account or Sign out drops the previous user's data.
  useEffect(
    () =>
      watchSession((prev, next) => {
        const change = sessionTransition(prev, next);
        if (change === "expired") void queryClient.cancelQueries();
        else if (change === "renewed") void queryClient.invalidateQueries();
        else if (change === "signedIn") void queryClient.invalidateQueries({ refetchType: "none" });
        else if (change === "switched" || change === "ended") {
          void queryClient.cancelQueries();
          queryClient.clear();
          forgetShellContexts();
        }
      }),
    [queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider navigate={(href) => router.push(href)}>
        <I18nProvider locale={LOCALE}>
          {children}
          <ToastHost />
          <ConfirmHost />
        </I18nProvider>
      </RouterProvider>
    </QueryClientProvider>
  );
}

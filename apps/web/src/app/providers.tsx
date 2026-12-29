"use client";

import { I18nProvider, RouterProvider } from "@heroui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { ConfirmHost } from "@/components/ui/Confirm";
import { ToastHost } from "@/components/ui/Toast";
import { isLang, LANG_COOKIE, LOCALES, type Lang } from "@/i18n/messages";
import { ApiError } from "@/lib/api/client";
import { LanguageContext, onLanguageChange, preloadServerText, renderLang, setLanguage } from "@/lib/i18n";
import { sessionTransition, watchSession } from "@/lib/session";
import { forgetShellContexts } from "@/lib/workspace";
import { forgetKeptTaxonomies } from "@/modules/knowledge/kept-taxonomy";

/** Errors a person retries rather than the client: each one already took the server's or the client's deadline. */
const SLOW_FAILURES: Readonly<Record<string, true>> = { DEADLINE_EXCEEDED: true, SEARCH_UNAVAILABLE: true };

/** 4xx answers are final; only transient failures are retried, except deadlines (the error offers Try again at once). */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && ((error.status >= 400 && error.status < 500) || SLOW_FAILURES[error.reason ?? error.code])) return false;
  return failureCount < 2;
}

/**
 * Renders `lang` (from the cookie the server read) and follows switches, here and in other tabs. Everything below
 * re-renders in the new language; formatters and `textOf()` follow the language being rendered.
 */
function LanguageProvider({ lang: initial, children }: { lang: Lang; children: ReactNode }) {
  const [lang, setLang] = useState(initial);
  useEffect(() => onLanguageChange((next) => setLang(next)), []);
  // The server-text dictionary (a separate chunk) translates into Vietnamese only: loaded in the background while
  // that is the language rendered, never for English.
  useEffect(() => {
    if (lang === "vi") void preloadServerText();
  }, [lang]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LANG_COOKIE && isLang(e.newValue)) setLanguage(e.newValue, "sync");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  renderLang(lang);
  return (
    <LanguageContext.Provider value={lang}>
      <I18nProvider locale={LOCALES[lang]}>{children}</I18nProvider>
    </LanguageContext.Provider>
  );
}

export function Providers({ lang, children }: { lang: Lang; children: ReactNode }) {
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
          forgetKeptTaxonomies();
        }
      }),
    [queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider navigate={(href) => router.push(href)}>
        <LanguageProvider lang={lang}>
          {children}
          <ToastHost />
          <ConfirmHost />
        </LanguageProvider>
      </RouterProvider>
    </QueryClientProvider>
  );
}

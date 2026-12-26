"use client";

import { Button, Skeleton } from "@heroui/react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { ErrorState } from "@/components/ui/ErrorState";
import { Page } from "@/components/ui/Page";
import { SkeletonRows } from "@/components/ui/SkeletonRows";
import { shellText } from "@/i18n/messages/shell";
import { useMessages } from "@/lib/i18n";
import { useOpened } from "@/lib/lazy";
import { LANDING_PATH } from "@/lib/navigation";
import { isPlatformOperator, useSession, useSessionExpired } from "@/lib/session";
import { WorkspaceProvider } from "@/lib/workspace";
import { signInHref } from "@/modules/auth/next";

import { AppShell } from "./AppShell";
import { NoAccess } from "./NoAccess";

/** Loads once a session expires (it carries the sign-in form); stays mounted afterwards so it animates closed. */
const SessionExpiredDialog = dynamic(() => import("./SessionExpiredDialog").then((m) => m.SessionExpiredDialog), { ssr: false });

const subscribeNever = () => () => undefined;

/** `true` once the browser has hydrated (the stored session is readable only then). */
function useHydrated(): boolean {
  return useSyncExternalStore(subscribeNever, () => true, () => false);
}

/** The current address, for `?next=` after sign-in or workspace choice. */
function useCurrentHref(): string {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  return search ? `${pathname}?${search}` : pathname;
}

/**
 * New chat's first paint (the landing): its own shape — the heading line, the job tabs and the composer at their real
 * sizes and places (`.chat-canvas`, `.chat-start`) — so the page that replaces it doesn't jump. The lead line is left out:
 * only a new member has one, and that isn't known until the workspace context is read.
 */
function NewChatSkeleton() {
  return (
    <div className="main__scroll main__scroll--bare">
      <div className="chat-canvas">
        <div className="chat-canvas__inner">
          <h1 className="chat-canvas__title">
            <span className="skeleton skeleton--text" style={{ width: "min(360px, 60%)", height: 14 }} />
          </h1>
          <div className="chat-start">
            <Skeleton style={{ height: 38, width: 289, maxWidth: "100%", alignSelf: "center", borderRadius: "var(--radius-lg)" }} />
            <Skeleton style={{ height: 114, marginTop: -4, borderRadius: 24 }} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Placeholder shell while the session and workspace load: the sidebar's shape, and the page's own shape where it has one. */
export function ShellSkeleton() {
  const m = useMessages();
  const pathname = usePathname();
  return (
    <div className="app" aria-busy="true" aria-label={m.common.loading}>
      <aside className="sidebar" aria-hidden>
        <div className="sidebar__header">
          <Skeleton style={{ height: 32, flex: 1, borderRadius: "var(--radius-lg)" }} />
        </div>
        <div className="sidebar__search">
          <Skeleton style={{ height: 32, borderRadius: "var(--radius-lg)" }} />
        </div>
        <div className="sidebar__content">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} style={{ height: 28, margin: "4px 0", borderRadius: "var(--radius-lg)" }} />
          ))}
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar__inner" />
        </header>
        {pathname === "/chat" ? (
          <NewChatSkeleton />
        ) : (
          <div className="main__scroll">
            <Page>
              <SkeletonRows rows={5} />
            </Page>
          </div>
        )}
      </main>
    </div>
  );
}

function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(to);
  }, [router, to]);
  return <ShellSkeleton />;
}

/** Another account signed in over this page: a full load of the landing, so nothing of the previous one stays in memory. */
function SwitchAccount() {
  useEffect(() => {
    window.location.replace(LANDING_PATH);
  }, []);
  return <ShellSkeleton />;
}

/**
 * The session boundary. Signed out, workspace pages render for a visitor (`lib/workspace`): nothing asks anyone to sign in
 * until they act; only the Platform console (`platform`) sends a signed-out visit to its administrators' Sign in page. A
 * session that expires while the page is open keeps the page (and its client state) behind `SessionExpiredDialog`; one
 * already expired when the page loads shows the same dialog over the loading shell (its data can't load without a session).
 */
function SessionBoundary({ platform, children }: { platform?: boolean; children: ReactNode }) {
  const hydrated = useHydrated();
  const session = useSession();
  const expired = useSessionExpired();
  const href = useCurrentHref();
  const expiredOpened = useOpened(expired);
  // The user this page is rendered for: whoever had a working session when it first rendered (or signed in over a
  // visitor's page); none while signed out.
  const [owner, setOwner] = useState<string | null>(null);
  if (hydrated && session && !expired && owner === null) setOwner(session.user.name);
  if (hydrated && !session && owner !== null) setOwner(null);
  if (!hydrated) return <ShellSkeleton />;
  if (!session) return platform ? <Redirect to={signInHref(href)} /> : <>{children}</>;
  const dialog = expiredOpened ? <SessionExpiredDialog session={expired ? session : null} /> : null;
  if (owner === null)
    return (
      <>
        <ShellSkeleton />
        {dialog}
      </>
    );
  if (session.user.name !== owner) return <SwitchAccount />;
  return (
    <>
      {children}
      {dialog}
    </>
  );
}

/** `(app)` layout body: session (or a visitor) → active workspace → workspace shell. */
export function WorkspaceShell({ children }: { children: ReactNode }) {
  const href = useCurrentHref();
  const router = useRouter();
  const t = useMessages(shellText);
  return (
    <SessionBoundary>
      <WorkspaceProvider
        loading={<ShellSkeleton />}
        chooser={<Redirect to={`/workspaces?next=${encodeURIComponent(href)}`} />}
        failed={(error, retry) => (
          <div className="app" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
            <main className="main">
              <div className="main__scroll">
                <Page>
                  <ErrorState
                    error={error}
                    title={t.workspaceFailed.title}
                    onRetry={retry}
                    actions={
                      <Button variant="secondary" onPress={() => router.push("/workspaces")}>
                        {t.workspaceFailed.chooseAnother}
                      </Button>
                    }
                  />
                </Page>
              </div>
            </main>
          </div>
        )}
      >
        <AppShell mode="workspace">{children}</AppShell>
      </WorkspaceProvider>
    </SessionBoundary>
  );
}

/** `p/` layout body: session → platform role → platform console shell; signed out, the Sign in page. */
export function PlatformShell({ children }: { children: ReactNode }) {
  const session = useSession();
  return (
    <SessionBoundary platform>
      <AppShell mode="platform">{isPlatformOperator(session) ? children : <NoAccess />}</AppShell>
    </SessionBoundary>
  );
}

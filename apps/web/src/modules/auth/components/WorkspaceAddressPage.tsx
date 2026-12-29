"use client";

import { Button, Spinner } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { ClockIcon } from "@/components/ui/icons";
import { authPagesText } from "@/i18n/messages/auth-pages";
import { api, call, errorMessage, resourceId, type Schema } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { LANDING_PATH } from "@/lib/navigation";
import { useSession } from "@/lib/session";
import { listPublicWorkspaces, MEMBERSHIP, previewWorkspace, workspaceQueryKey } from "@/lib/workspace";
import { openWorkspace, signOut } from "@/modules/auth/api";
import { AuthLayout, AuthMark as Mark } from "@/modules/auth/components/AuthLayout";
import { openLinkSignIn, SignInGateHost } from "@/modules/auth/gate";

/** The caller's own workspace with this code (signed in), else the public workspace it names (none when private or unknown). */
async function lookUp(code: string, signedIn: boolean): Promise<{ member: Schema<"Workspace"> | null; open: Schema<"Workspace"> | null }> {
  const [mine, open] = await Promise.all([
    signedIn
      ? call(api.GET("/api/v1/workspaces", { params: { query: { filter: `${MEMBERSHIP} AND code = ${JSON.stringify(code)}`, pageSize: 1 } } })).then((p) => p.workspaces ?? [])
      : Promise.resolve([]),
    listPublicWorkspaces(code),
  ]);
  return { member: mine.find((w) => w.state !== "ARCHIVED") ?? null, open: open[0] ?? null };
}

function Opening() {
  const t = useMessages(authPagesText);
  return (
    <AuthLayout innerClassName="au-narrow">
      <div className="sh-loading" role="status">
        <Spinner size="sm" />
        <span className="muted">{t.link.opening}</span>
      </div>
    </AuthLayout>
  );
}

/**
 * `/w/[code]` (preview `P.wsLink`): a workspace's own address. A member goes straight in; anyone else — signed out or not —
 * sees an active public workspace as a visitor, in Knowledge › Browse (the address is replaced; nothing is joined until they
 * act). Private, archived or unknown: the same "doesn't work" answer, so the address never tells a private workspace from a
 * missing one.
 */
export function WorkspaceAddressPage({ code }: { code: string }) {
  return (
    <>
      <WorkspaceAddress code={code} />
      <SignInGateHost />
    </>
  );
}

function WorkspaceAddress({ code }: { code: string }) {
  const router = useRouter();
  const t = useMessages(authPagesText);
  const queryClient = useQueryClient();
  const session = useSession();
  // The stored session is readable only once hydrated: a member must never be looked up as a visitor first.
  const hydrated = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  const entered = useRef(false);
  const lookup = useQuery({
    queryKey: ["workspace-address", code, session?.user.name ?? null],
    queryFn: () => lookUp(code, Boolean(session)),
    enabled: hydrated,
    retry: false,
    staleTime: 0,
  });
  const found = lookup.data?.member ?? lookup.data?.open ?? null;

  useEffect(() => {
    if (!found || entered.current) return;
    entered.current = true;
    const id = resourceId(found.name);
    // The shell loads the context of the workspace this address names.
    queryClient.removeQueries({ queryKey: workspaceQueryKey });
    if (lookup.data?.member) void openWorkspace(id).then((path) => router.replace(path));
    else {
      previewWorkspace(id);
      router.replace(LANDING_PATH);
    }
  }, [found, lookup.data, queryClient, router]);

  if (lookup.isPending || found) return <Opening />;

  const switchAccount = async () => {
    await signOut();
    openLinkSignIn();
  };
  const foot = session ? (
    <p className="au-foot">
      {t.signedInAs} <span className="medium" translate="no">{session.user.email || session.user.username}</span> ·{" "}
      <button type="button" className="link link-button" onClick={() => void switchAccount()}>
        {t.link.switchAccount}
      </button>
    </p>
  ) : null;

  if (lookup.isError) {
    return (
      <AuthLayout innerClassName="au-narrow">
        <Mark icon={ClockIcon} warn />
        <h1 className="t-title au-title">{t.link.failedTitle}</h1>
        <p className="muted au-sub">{errorMessage(lookup.error)}</p>
        <div className="sh-actions">
          <Button variant="primary" size="lg" fullWidth onPress={() => void lookup.refetch()}>
            {t.tryAgain}
          </Button>
        </div>
        {foot}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout innerClassName="au-narrow">
      <Mark icon={ClockIcon} warn />
      <h1 className="t-title au-title">{t.link.brokenTitle}</h1>
      <p className="muted au-sub">{t.link.brokenLead}</p>
      <div className="sh-actions">
        <Button variant="secondary" size="lg" fullWidth onPress={() => router.replace("/")}>
          {t.link.home}
        </Button>
      </div>
      {foot}
    </AuthLayout>
  );
}

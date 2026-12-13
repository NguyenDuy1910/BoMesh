"use client";

import { Button, Spinner } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, Clock, Link as LinkIcon, Lock, Send, UserPlus, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { welcomesOnArrival } from "@/components/shell/tour";
import { toast } from "@/components/ui";
import { sharesText } from "@/i18n/messages/shares";
import { ApiError, errorMessage } from "@/lib/api/client";
import { textOf, useMessages } from "@/lib/i18n";
import { LANDING_PATH } from "@/lib/navigation";
import { useSession } from "@/lib/session";
import { openWorkspace, routeAfterSignIn, signOut } from "@/modules/auth/api";
import { AuthLayout, AuthMark as Mark } from "@/modules/auth/components/AuthLayout";
import { openLinkSignIn, SignInGateHost } from "@/modules/auth/gate";
import { createAccessRequest } from "@/modules/knowledge/bases/api";
import { getItem } from "@/modules/knowledge/api";
import { catalogHref } from "@/modules/knowledge/model";
import { requestToJoin } from "@/modules/spaces/api";

import { acceptShare, resolveShare, shareKeys } from "../api";
import { parseTarget, roleWord } from "../model";

/** Where a resolved target opens in the app (a collection is a Browse filter; a conversation is read-only for its audience). */
async function targetPath(target: string | undefined): Promise<{ workspace: string; path: string } | null> {
  const t = parseTarget(target);
  if (!t) return null;
  if (t.kind === "workspace") return { workspace: t.workspace, path: LANDING_PATH };
  if (t.kind === "space") return { workspace: t.workspace, path: `/space/${t.id}` };
  if (t.kind === "conversation") return { workspace: t.workspace, path: `/chat/${t.id}` };
  const item = await getItem(t.workspace, t.id, "BASIC");
  return { workspace: t.workspace, path: item.itemKind === "COLLECTION" ? catalogHref({ filters: { kb: [t.id] } }) : `/doc/${t.id}` };
}

function Landing({ icon, warn, title, sub, actions, foot }: { icon: LucideIcon; warn?: boolean; title: string; sub: ReactNode; actions: ReactNode; foot?: ReactNode }) {
  return (
    <AuthLayout innerClassName="au-narrow">
      <Mark icon={icon} warn={warn} />
      <h1 className="t-title au-title">{title}</h1>
      <p className="muted au-sub">{sub}</p>
      <div className="sh-actions">{actions}</div>
      {foot}
    </AuthLayout>
  );
}

/**
 * `/s/[token]` (preview `P.share`): every link BoMesh hands out. Signed out: one Sign in, opening the sign-in dialog in
 * link mode over this page (nothing about the target, nothing opens by itself); the link then resolves for the account.
 * Signed in: `shares:resolve` — open the target (replacing the link in history), Accept an invite, Request access to a
 * collection or space the caller can't open yet (never naming it), or say why the link doesn't work.
 */
export function ShareLandingPage({ token }: { token: string }) {
  return (
    <>
      <ShareLanding token={token} />
      <SignInGateHost />
    </>
  );
}

function ShareLanding({ token }: { token: string }) {
  const t = useMessages(sharesText).landing;
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [openError, setOpenError] = useState("");
  // The toast shown once the target opens ("You joined …" after Accept); opening starts once per page.
  const welcome = useRef<string | undefined>(undefined);
  const started = useRef(false);

  const resolution = useQuery({ queryKey: shareKeys.resolve(token), queryFn: () => resolveShare(token), enabled: !!session, retry: false, staleTime: 0 });
  const r = resolution.data;
  const target = parseTarget(r?.target);
  const lockedItem = r?.reason === "NO_ACCESS" && target?.kind === "item" ? target : null;
  // NO_ACCESS to an item: only a (discoverable, LOCKED) collection can be asked for; a document answers 403 here.
  const lockedBase = useQuery({
    queryKey: ["shares", "lockedBase", r?.target],
    queryFn: () => getItem(lockedItem!.workspace, lockedItem!.id, "BASIC"),
    enabled: !!lockedItem,
    retry: false,
  });

  // A share you can read, or an invite with nothing left to grant (or just accepted): open it, replacing the link. A new
  // member landing on Knowledge gets its welcome card, which confirms the join in place of the toast.
  useEffect(() => {
    if (!r?.canOpen || started.current) return;
    started.current = true;
    const joined = welcome.current;
    const message = joined ?? (r.reason === "ALREADY_MEMBER" ? textOf(sharesText).landing.alreadyIn({ name: r.targetDisplayName || r.workspaceDisplayName || textOf(sharesText).landing.thisWorkspace }) : undefined);
    targetPath(r.target)
      .then(async (to) => {
        if (!to) throw new Error(textOf(sharesText).landing.cantOpenTarget);
        const path = await openWorkspace(to.workspace, to.path);
        if (message && !(joined && welcomesOnArrival(to.workspace, path))) toast(message, { tone: "success" });
        router.replace(path);
      })
      .catch((error: unknown) => setOpenError(errorMessage(error)));
  }, [r, router]);

  if (!session) {
    return (
      <Landing
        icon={LinkIcon}
        title={t.signInTitle}
        sub={t.signInSub}
        actions={
          <Button variant="primary" size="lg" fullWidth onPress={openLinkSignIn}>
            {t.signIn}
          </Button>
        }
      />
    );
  }

  const home = (
    <Button variant="secondary" size="lg" fullWidth onPress={async () => router.replace(await routeAfterSignIn(queryClient, null))}>
      {t.home}
    </Button>
  );
  // Use another account: signed out here, the link's sign-in dialog opens over this page.
  const switchAccount = async () => {
    await signOut();
    openLinkSignIn();
  };
  const foot = (
    <p className="au-foot">
      {t.signedInAs} <span className="medium">{session.user.email || session.user.username}</span> ·{" "}
      <button type="button" className="link link-button" onClick={() => void switchAccount()}>
        {t.switchAccount}
      </button>
    </p>
  );

  if (openError) {
    return (
      <Landing
        icon={Clock}
        warn
        title={t.openFailed}
        sub={openError}
        actions={
          <Button variant="primary" size="lg" fullWidth onPress={() => window.location.reload()}>
            {t.retry}
          </Button>
        }
        foot={foot}
      />
    );
  }

  if (resolution.isPending || r?.canOpen || (lockedItem && lockedBase.isPending)) {
    return (
      <AuthLayout innerClassName="au-narrow">
        <div className="sh-loading" role="status">
          <Spinner size="sm" />
          <span className="muted">{t.opening}</span>
        </div>
      </AuthLayout>
    );
  }

  if (resolution.isError) {
    const gone = resolution.error instanceof ApiError && resolution.error.status === 404;
    if (gone) return <Landing icon={Clock} warn title={t.dead.NOT_FOUND.title} sub={t.dead.NOT_FOUND.sub} actions={home} foot={foot} />;
    return (
      <Landing
        icon={Clock}
        warn
        title={t.openFailed}
        sub={errorMessage(resolution.error)}
        actions={
          <Button variant="primary" size="lg" fullWidth onPress={() => void resolution.refetch()}>
            {t.retry}
          </Button>
        }
        foot={foot}
      />
    );
  }

  const reason = r?.reason;
  const wsName = r?.workspaceDisplayName || t.thisWorkspace;
  const name = r?.targetDisplayName || wsName;
  const role = roleWord(r?.role);

  const dead = reason && reason in t.dead ? t.dead[reason as keyof typeof t.dead] : null;
  if (dead) return <Landing icon={Clock} warn title={dead.title} sub={dead.sub} actions={home} foot={foot} />;

  if (r?.kind === "INVITE") {
    // One text node, so the interface language translates the sentence as a whole.
    const line = <span>{target?.kind === "workspace" ? t.invitedJoin({ name, role }) : t.invitedTo({ name, workspace: wsName, role })}</span>;
    if (r.canAccept) {
      const accept = async () => {
        setBusy(true);
        try {
          const after = await acceptShare(token);
          welcome.current = t.joined({ name: after.targetDisplayName || name });
          // The effect opens the target once the resolution says it can be opened.
          queryClient.setQueryData(shareKeys.resolve(token), after);
          if (!after.canOpen) setBusy(false);
        } catch (error) {
          setBusy(false);
          await resolution.refetch();
          if (!(error instanceof ApiError && error.status === 400)) toast(errorMessage(error), { tone: "danger" });
        }
      };
      return (
        <Landing
          icon={UserPlus}
          title={t.join({ name })}
          sub={line}
          actions={
            <Button variant="primary" size="lg" fullWidth isPending={busy} onPress={() => void accept()}>
              <Check className="i" aria-hidden />
              {t.accept}
            </Button>
          }
          foot={foot}
        />
      );
    }
    if (reason === "NOT_WORKSPACE_MEMBER") {
      return (
        <Landing
          icon={Building2}
          warn
          title={t.joinFirst({ workspace: wsName })}
          sub={
            <>
              {line} <span>{t.forMembers({ workspace: wsName })}</span>
            </>
          }
          actions={home}
          foot={foot}
        />
      );
    }
  }

  if (reason === "MEMBER_SUSPENDED") {
    return <Landing icon={Lock} warn title={t.suspendedTitle} sub={t.suspendedSub({ workspace: wsName })} actions={home} foot={foot} />;
  }

  if (reason === "NOT_WORKSPACE_MEMBER") {
    return (
      <Landing
        icon={Building2}
        warn
        title={r?.workspaceDisplayName ? t.forPeopleIn({ workspace: r.workspaceDisplayName }) : t.forOtherWorkspace}
        sub={t.useAccountThere}
        actions={
          <Button variant="primary" size="lg" fullWidth onPress={() => void switchAccount()}>
            {t.switchAccount}
          </Button>
        }
        foot={foot}
      />
    );
  }

  // NO_ACCESS: the target stays unnamed. A space (join request) or a LOCKED collection (access request) can be asked
  // for; a document's collection is never revealed, so a document can't.
  const base = lockedBase.data?.itemKind === "COLLECTION" ? lockedBase.data : null;
  const ask = async () => {
    if (!target) return;
    setBusy(true);
    try {
      if (target.kind === "space") await requestToJoin(target.workspace, target.id, t.requestReason);
      else if (base) await createAccessRequest(target.workspace, { base, role: "viewer", reason: t.requestReason });
      setRequested(true);
      toast(t.requested, { tone: "success" });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  const canAsk = target?.kind === "space" || !!base;
  return (
    <Landing
      icon={Lock}
      warn
      title={t.noAccessTitle}
      sub={canAsk ? t.noAccessAsk({ workspace: wsName }) : t.noAccessSender({ workspace: wsName })}
      actions={
        !canAsk ? (
          home
        ) : requested ? (
          <Button variant="secondary" size="lg" fullWidth isDisabled>
            <Check className="i" aria-hidden />
            {t.requestSent}
          </Button>
        ) : (
          <Button variant="primary" size="lg" fullWidth isPending={busy} onPress={() => void ask()}>
            <Send className="i" aria-hidden />
            {t.requestAccess}
          </Button>
        )
      }
      foot={foot}
    />
  );
}

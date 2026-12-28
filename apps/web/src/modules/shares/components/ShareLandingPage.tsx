"use client";

import { Button, Spinner } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, Clock, Link as LinkIcon, Lock, Send, UserPlus, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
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

import { acceptShare, readSharedContent, resolveShare, shareKeys } from "../api";
import { parseTarget, roleWord } from "../model";

/* What a link shows: the answer Markdown, the quiz paper and the PDF viewer load only when there is something to show. */
const SharedContentPage = dynamic(() => import("./SharedContentPage").then((m) => m.SharedContentPage), { ssr: false });

/** Where a resolved target opens in the app (a collection is a Browse filter). */
async function targetPath(target: string | undefined): Promise<{ workspace: string; path: string } | null> {
  const t = parseTarget(target);
  if (!t) return null;
  if (t.kind === "workspace") return { workspace: t.workspace, path: LANDING_PATH };
  if (t.kind === "space") return { workspace: t.workspace, path: `/space/${t.id}` };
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
 * `/s/[token]` (preview `P.share`): every link BoMesh hands out, resolved (`shares:resolve`) for whoever opens it, signed
 * in or not. A link to a conversation or a piece of work shows its content here (`SharedContentPage`). Any other asks to
 * sign in first — one Sign in, opening the sign-in dialog in link mode over this page (nothing about the target, nothing
 * opens by itself) — then opens the target (replacing the link in history), offers Accept for an invite, Request access to
 * a collection or space the caller can't open yet (never naming it), or says why the link doesn't work.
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

  // The stored session is readable only in the browser.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  // Who is asking: an expired session is nobody (its token is not sent), so a public link still opens.
  const viewer = session && !session.expired ? session.user.name : "";
  const resolution = useQuery({ queryKey: shareKeys.resolve(token, viewer), queryFn: () => resolveShare(token), enabled: hydrated, retry: false, staleTime: 0 });
  const r = resolution.data;
  // A conversation or a piece of work is read here, through the link; anything else opens where it lives.
  const shared = !!r?.canOpen && (r.audience === "PUBLIC" || r.audience === "INVITED");
  const content = useQuery({ queryKey: shareKeys.content(token, viewer), queryFn: () => readSharedContent(token), enabled: shared, retry: false, staleTime: Infinity });
  const target = parseTarget(r?.target);
  const lockedItem = r?.reason === "NO_ACCESS" && target?.kind === "item" ? target : null;
  // NO_ACCESS to an item: only a (discoverable, LOCKED) collection can be asked for; a document answers 403 here.
  const lockedBase = useQuery({
    queryKey: ["shares", "lockedBase", r?.target],
    queryFn: () => getItem(lockedItem!.workspace, lockedItem!.id, "BASIC"),
    enabled: !!lockedItem,
    retry: false,
  });

  // A target you can read, or an invite with nothing left to grant (or just accepted): open it, replacing the link. A new
  // member landing on Knowledge gets its welcome card, which confirms the join in place of the toast.
  useEffect(() => {
    if (!r?.canOpen || shared || started.current) return;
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
  }, [r, shared, router]);

  const home = (
    <Button variant="secondary" size="lg" fullWidth onPress={async () => router.replace(viewer ? await routeAfterSignIn(queryClient, null) : LANDING_PATH)}>
      {t.home}
    </Button>
  );
  // Use another account: signed out here, the link's sign-in dialog opens over this page.
  const switchAccount = async () => {
    await signOut();
    openLinkSignIn();
  };
  const account = session?.user.email || session?.user.username;
  const foot = viewer ? (
    <p className="au-foot">
      {t.signedInAs} <span className="medium">{account}</span> ·{" "}
      <button type="button" className="link link-button" onClick={() => void switchAccount()}>
        {t.switchAccount}
      </button>
    </p>
  ) : undefined;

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

  if (!hydrated || resolution.isPending || (shared ? content.isPending : r?.canOpen) || (lockedItem && lockedBase.isPending)) {
    return (
      <AuthLayout innerClassName="au-narrow">
        <div className="sh-loading" role="status">
          <Spinner size="sm" />
          <span className="muted">{t.opening}</span>
        </div>
      </AuthLayout>
    );
  }

  const failure = resolution.error ?? (shared ? content.error : null);
  // A link that changed while it was being read resolves again to why.
  const retry = async () => {
    await resolution.refetch();
    if (content.isError) await content.refetch();
  };
  if (failure) {
    const gone = failure instanceof ApiError && failure.status === 404;
    if (gone) return <Landing icon={Clock} warn title={t.dead.NOT_FOUND.title} sub={t.dead.NOT_FOUND.sub} actions={home} foot={foot} />;
    return (
      <Landing
        icon={Clock}
        warn
        title={t.openFailed}
        sub={errorMessage(failure)}
        actions={
          <Button variant="primary" size="lg" fullWidth onPress={() => void retry()}>
            {t.retry}
          </Button>
        }
        foot={foot}
      />
    );
  }

  if (shared && content.data) return <SharedContentPage token={token} viewer={viewer} content={content.data} />;

  const reason = r?.reason;
  if (reason === "SIGN_IN_REQUIRED") {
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

  const wsName = r?.workspaceDisplayName || t.thisWorkspace;
  const name = r?.targetDisplayName || wsName;
  const role = roleWord(r?.role);

  if (reason === "NOT_IN_AUDIENCE" && r?.audience === "INVITED") {
    return (
      <Landing
        icon={Lock}
        warn
        title={t.invitedOnlyTitle}
        sub={t.invitedOnlySub}
        actions={
          <Button variant="primary" size="lg" fullWidth onPress={() => void switchAccount()}>
            {t.switchAccount}
          </Button>
        }
        foot={
          <p className="au-foot">
            {t.signedInAs} <span className="medium">{account}</span>
          </p>
        }
      />
    );
  }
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
          queryClient.setQueryData(shareKeys.resolve(token, viewer), after);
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

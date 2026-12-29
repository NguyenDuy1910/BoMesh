"use client";

import { Button, Modal } from "@heroui/react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Callout } from "@/components/ui/Callout";
import { LogInIcon, UserPlusIcon } from "@/components/ui/icons";
import { LinkButton } from "@/components/ui/LinkButton";
import { toast } from "@/components/ui/Toast";
import type { Messages } from "@/i18n/messages";
import { authPagesText } from "@/i18n/messages/auth-pages";
import { ApiError, errorMessage, resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useSession, useSessionExpired } from "@/lib/session";
import { joinWorkspace, listMyWorkspaces, useOptionalWorkspace, workspaceQueryKey } from "@/lib/workspace";
import { markWorkspaceOpened, openWorkspace, routeAfterSignIn } from "@/modules/auth/api";
import {
  closeSignInGate,
  currentAddress,
  gateState,
  leaveSignInGate,
  takeAutoFinish,
  takeVisitorReturn,
  useGateState,
  type GateAction,
  type PendingGate,
} from "@/modules/auth/gate";
import { EMAIL_RE } from "@/modules/auth/validation";
import { adoptVisitorSamples } from "@/modules/samples/state";

import { SignInForm } from "./SignInForm";

/** The router surface finishing needs. */
interface Router {
  push: (href: string) => void;
  replace: (href: string) => void;
}

/** The one sentence naming the action (preview `gateSentence`); a document is named only when its title is known. */
function gateSentence(action: GateAction, workspace: string, m: Messages): string {
  if (action && typeof action === "object") return action.title ? m.auth.gate.doc({ title: action.title }) : m.auth.gate.other;
  if (action === "ask") return m.auth.gate.ask;
  if (action === "search") return m.auth.gate.search({ workspace });
  if (action === "contribute") return m.auth.gate.contribute;
  if (action === "project") return m.auth.gate.project;
  if (action === "request") return m.auth.gate.request;
  if (action === "file") return m.auth.gate.file;
  if (action === "sample") return m.auth.gate.sample;
  return m.auth.gate.other;
}

/** The workspace context first, awaited, so the page re-renders as the member's; then everything read as a visitor. */
async function reloadContext(qc: QueryClient): Promise<void> {
  await qc.invalidateQueries({ queryKey: workspaceQueryKey });
  void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== workspaceQueryKey[0] });
}

/** Joins a public workspace; false when they were in it already (another tab). A suspended member is refused by the server. */
async function join(workspace: string): Promise<boolean> {
  try {
    await joinWorkspace(workspace);
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.code === "ALREADY_EXISTS") return false;
    throw error;
  }
}

/**
 * Join mode: join the workspace on screen unless already in it, reload its context in place, then run the action at the
 * same address with the toast for the join. Nothing opens by itself on top of it.
 */
async function finishJoin(p: PendingGate, qc: QueryClient, router: Router, m: Messages): Promise<void> {
  const ws = p.workspace;
  if (!ws) return closeSignInGate();
  const mine = await listMyWorkspaces();
  const joined = !mine.some((w) => resourceId(w.name) === ws.id) && (await join(ws.id));
  markWorkspaceOpened(ws.id);
  await reloadContext(qc);
  closeSignInGate();
  if (currentAddress() !== p.path) router.push(p.path);
  // After the context re-renders as the member's, so the action runs as a member's.
  window.setTimeout(() => {
    p.resume?.();
    if (joined) toast(m.auth.gate.joined({ workspace: ws.displayName }));
  }, 0);
}

/**
 * Plain mode. Over the welcome page or the chooser: one workspace → straight in, otherwise that page signed in. A member of
 * the workspace on screen stays (and goes on to an address they were sent away from); anyone else opens their last workspace
 * (the chooser when several and none is remembered); in no workspace — a new account, above all — they join the public one
 * they were looking at. A suspended membership is left as it is: they keep previewing, signed in.
 */
async function finishPlain(p: PendingGate, here: { id: string; name: string } | null, qc: QueryClient, router: Router, m: Messages): Promise<void> {
  const mine = (await listMyWorkspaces()).map((w) => resourceId(w.name));
  if (window.location.pathname === "/workspaces") {
    closeSignInGate();
    if (mine.length === 1) router.replace(await openWorkspace(mine[0], new URLSearchParams(window.location.search).get("next")));
    return;
  }
  const to = takeVisitorReturn(p.path);
  if (here && mine.includes(here.id)) {
    await reloadContext(qc);
    closeSignInGate();
    if (to) router.push(to);
    return;
  }
  if (mine.length) {
    const path = await routeAfterSignIn(qc, to);
    await reloadContext(qc);
    closeSignInGate();
    router.push(path);
    return;
  }
  let joined = false;
  if (here) {
    try {
      joined = await join(here.id);
      markWorkspaceOpened(here.id);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
    }
  }
  await reloadContext(qc);
  closeSignInGate();
  if (!here) return;
  if (joined) toast(m.auth.gate.joined({ workspace: here.name }));
  if (currentAddress() !== p.path) router.push(p.path);
}

/** Link mode: the link's page resolves again for the account (back on it when the person left for Create account). */
function finishLink(p: PendingGate, router: Router) {
  closeSignInGate();
  if (currentAddress() !== p.path) router.push(p.path);
}

/**
 * The sign-in dialog (preview `M.signinGate`), over the page that stays as it was. Signed out: Continue with Google, or
 * email/username and password with Forgot password, and Create account — both leave for their pages and come back here.
 * Signed in without membership (join mode): Join {workspace} to continue. Dismissable: closing it keeps browsing.
 */
export function SignInGateDialog() {
  const gate = useGateState();
  const m = useMessages();
  const t = useMessages(authPagesText);
  const session = useSession();
  const expired = useSessionExpired();
  const ws = useOptionalWorkspace();
  const qc = useQueryClient();
  const router = useRouter();
  // The content stays while the dialog animates closed.
  const [shown, setShown] = useState({ pending: gate.pending, prefill: gate.prefill });
  // What is typed as the email: Create account carries it on.
  const [typed, setTyped] = useState(gate.prefill.id ?? "");
  if (gate.pending && (gate.pending !== shown.pending || gate.prefill !== shown.prefill)) {
    setShown({ pending: gate.pending, prefill: gate.prefill });
    setTyped(gate.prefill.id ?? "");
  }
  // Finishing (joining, reloading the context): the join view's button shows it, whichever way it started.
  const [working, setWorking] = useState(false);
  const [joinError, setJoinError] = useState("");
  /** Signing in here joins by itself: the form stays while it does, never the question that would ask again. */
  const [signingIn, setSigningIn] = useState(false);
  const [finishing, setFinishing] = useState(false);
  /* The workspace on screen; back from Create account its context may still be loading, so the one it was opened over. */
  const here = ws ? { id: ws.id, name: ws.workspace.displayName ?? "" } : null;

  /** Signed in (or joining): what the mode says. Join errors stay in the dialog's join view; others in the sign-in form. */
  async function finish(): Promise<void> {
    const p = gateState().pending;
    if (!p) return closeSignInGate();
    setWorking(true);
    try {
      adoptVisitorSamples();
      if (p.mode === "link") return finishLink(p, router);
      if (p.mode === "plain") return await finishPlain(p, here ?? (p.workspace && { id: p.workspace.id, name: p.workspace.displayName }), qc, router, m);
      setJoinError("");
      await finishJoin(p, qc, router, m);
    } catch (error) {
      if (p.mode !== "join") throw error;
      setJoinError(errorMessage(error));
    } finally {
      setWorking(false);
    }
  }

  // Back from Create account already signed in, with nothing to ask: finish without showing the dialog.
  useEffect(() => {
    if (!gate.finish) return;
    setFinishing(true);
    takeAutoFinish();
    void finish()
      .catch((error: unknown) => {
        closeSignInGate();
        toast(errorMessage(error), { tone: "danger" });
      })
      .finally(() => setFinishing(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request
  }, [gate.finish]);

  const p = shown.pending;
  const prefill = shown.prefill;
  const workspace = p?.workspace?.displayName ?? ws?.workspace.displayName ?? "";
  const joinView = Boolean(session && !expired) && p?.mode === "join" && !signingIn;
  const back = p?.path ?? currentAddress();
  const leave = (to: string) => {
    leaveSignInGate();
    router.push(to);
  };
  const signUp = () => {
    const id = typed.trim();
    leave(`/signup?${new URLSearchParams({ next: back, ...(EMAIL_RE.test(id) ? { email: id } : {}) })}`);
  };
  const join = () => {
    if (!working) void finish();
  };

  return (
    <Modal.Backdrop isOpen={gate.open && !gate.finish && !finishing} onOpenChange={(open) => (open ? undefined : closeSignInGate())}>
      <Modal.Container size="sm" placement="auto">
        <Modal.Dialog className="au-reauth au-gate">
          <Modal.CloseTrigger aria-label={t.close} />
          {joinView ? (
            <>
              <Modal.Header>
                <div className="row gap-12">
                  <Modal.Icon className="au-reauth__icon">
                    <UserPlusIcon className="i" aria-hidden />
                  </Modal.Icon>
                  <div className="grow">
                    <Modal.Heading>{m.auth.gate.joinTitle({ workspace })}</Modal.Heading>
                    <p className="modal__description">{m.auth.gate.joinDescription}</p>
                  </div>
                </div>
              </Modal.Header>
              {joinError ? (
                <Modal.Body>
                  <Callout tone="danger" title={joinError} />
                </Modal.Body>
              ) : null}
              <Modal.Footer>
                <Button variant="primary" isPending={working} onPress={join} autoFocus>
                  {m.auth.gate.join}
                </Button>
              </Modal.Footer>
            </>
          ) : (
            <>
              <Modal.Header>
                <div className="row gap-12">
                  <Modal.Icon className="au-reauth__icon">
                    <LogInIcon className="i" aria-hidden />
                  </Modal.Icon>
                  <div className="grow">
                    <Modal.Heading>{p?.mode === "plain" ? m.auth.signIn : m.auth.gate.title}</Modal.Heading>
                    {p?.mode === "join" ? (
                      <p className="modal__description">
                        <span>{gateSentence(p.action, workspace, m)}</span> <span>{m.auth.gate.youWillJoin({ workspace })}</span>
                      </p>
                    ) : p?.mode === "link" ? (
                      <p className="modal__description">{m.auth.gate.link}</p>
                    ) : null}
                  </div>
                </div>
              </Modal.Header>
              <Modal.Body>
                {prefill.notice === "reset" ? (
                  <div className="au-gate__notice">
                    <Callout tone="success" title={m.auth.gate.passwordChanged} description={m.auth.gate.passwordChangedDescription} />
                  </div>
                ) : null}
                <SignInForm
                  key={`${p?.path}:${prefill.id ?? ""}:${prefill.notice ?? ""}`}
                  initialId={prefill.id}
                  forgot={{
                    href: (email) => `/password-reset?${new URLSearchParams({ ...(email ? { email } : {}), next: back })}`,
                    onLeave: leaveSignInGate,
                  }}
                  onIdChange={setTyped}
                  onSignedIn={async () => {
                    setSigningIn(true);
                    await finish().finally(() => setSigningIn(false));
                  }}
                />
                <p className="au-foot">
                  {m.auth.gate.newHere} <LinkButton onPress={signUp}>{m.auth.gate.createAccount}</LinkButton>
                </p>
              </Modal.Body>
            </>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

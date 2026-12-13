"use client";

import { useQueryClient } from "@tanstack/react-query";
import NextLink from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { authPagesText } from "@/i18n/messages/auth-pages";
import { useMessages } from "@/lib/i18n";
import { getSession, sessionTransition, useSession, useSessionExpired, type StoredSession } from "@/lib/session";
import { routeAfterSignIn } from "@/modules/auth/api";
import { AuthLayout } from "@/modules/auth/components/AuthLayout";
import { SignInForm } from "@/modules/auth/components/SignInForm";
import { leaveSignInPage } from "@/modules/auth/gate";

/**
 * `/signin` (preview `P.signin`): the administrators' entry, reached only by typing its address or by a signed-out visit
 * to the Platform console (`?next=/p/…`). Nothing in the product links to it; everyone else signs in through the sign-in
 * dialog over the page they're on. Any account; never joins anything; lands on the account's last workspace (the chooser
 * when there are several and none is remembered). Its own Forgot password and Create account come back here.
 */
export function SignInPage() {
  const router = useRouter();
  const t = useMessages(authPagesText);
  const m = useMessages();
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const next = params.get("next");
  const session = useSession();
  const expired = useSessionExpired();
  // The person whose session expired; kept after their sign-in replaces it.
  const [previous, setPrevious] = useState<StoredSession | null>(null);
  if (expired && session && previous?.name !== session.name) setPrevious(session);

  // Already signed in: continue to the workspace instead of showing the form.
  useEffect(() => {
    if (!getSession()) return;
    routeAfterSignIn(queryClient, next).then((to) => router.replace(to), () => undefined);
  }, [next, router, queryClient]);

  async function signedIn(fresh: StoredSession) {
    // `next` is the expired person's page: anyone else starts from their own workspace.
    const back = !previous || sessionTransition(previous, fresh) === "renewed" ? next : null;
    router.replace(await routeAfterSignIn(queryClient, back));
  }

  return (
    <AuthLayout art>
      <h1 className="t-title au-title">{m.auth.signIn}</h1>
      <p className="muted au-sub">{t.signIn.lead}</p>
      <SignInForm
        key={previous?.name}
        initialId={previous ? previous.user.email || previous.user.username : (params.get("email") ?? undefined)}
        forgot={{
          href: (email) => (email ? `/password-reset?${new URLSearchParams({ email })}` : "/password-reset"),
          onLeave: leaveSignInPage,
        }}
        googleLast
        onSignedIn={signedIn}
      />
      <p className="au-foot">
        {m.auth.gate.newHere}{" "}
        <NextLink href="/signup" onClick={leaveSignInPage} className="link link-button">
          {m.auth.gate.createAccount}
        </NextLink>
      </p>
    </AuthLayout>
  );
}

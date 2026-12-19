"use client";

import { Spinner } from "@heroui/react";
import { useEffect, useRef, useState } from "react";

import { useAppearance } from "@/components/shell/useAppearance";
import { authPagesText } from "@/i18n/messages/auth-pages";
import { textOf, useLang } from "@/lib/i18n";
import { GoogleSignInError, renderGoogleSignInButton } from "@/modules/auth/google";

/**
 * "Continue with Google": Google Identity Services renders its own button (the
 * only supported way to obtain an ID token without One Tap); the credential is
 * exchanged through CreateSession `credential.google.idToken`.
 */
export function GoogleSignInButton({
  clientId,
  disabled,
  onCredential,
  onError,
}: {
  clientId: string;
  disabled?: boolean;
  onCredential: (idToken: string) => void;
  onError: (message: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const { dark } = useAppearance();
  const lang = useLang();
  const callbacks = useRef({ onCredential, onError });
  callbacks.current = { onCredential, onError };

  useEffect(() => {
    if (!host.current) return;
    let live = true;
    renderGoogleSignInButton(
      host.current,
      clientId,
      (credential) => callbacks.current.onCredential(credential),
      (failure) => callbacks.current.onError(textOf(authPagesText).google[failure]),
      dark,
      lang,
    ).then(
      () => live && setReady(true),
      (error: unknown) => {
        const failure = error instanceof GoogleSignInError ? error.failure : "load";
        if (live) callbacks.current.onError(textOf(authPagesText).google[failure]);
      },
    );
    return () => {
      live = false;
    };
    // Google's button is an iframe the theme tokens cannot reach: re-render it in the light/dark mode and the language.
  }, [clientId, dark, lang]);

  return (
    <div className={disabled ? "au-google pointer-events-none opacity-60" : "au-google"} aria-busy={!ready}>
      {!ready ? (
        <div className="au-google__wait">
          <Spinner size="sm" />
        </div>
      ) : null}
      <div ref={host} className="flex justify-center" />
    </div>
  );
}

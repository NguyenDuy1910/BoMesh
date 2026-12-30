import type { Lang } from "@/i18n/messages";

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleIdentityApi {
  initialize(options: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select: boolean;
    cancel_on_tap_outside: boolean;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type: "standard";
      theme: "outline" | "filled_black";
      size: "large";
      text: "continue_with";
      shape: "pill";
      logo_alignment: "left";
      width: number;
      locale: string;
    },
  ): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdentityApi } };
  }
}

const scriptId = "google-identity-services";

/** Why Google sign-in failed; the button says it in the interface language. */
export type GoogleFailure = "load" | "unsupported" | "clientId" | "noCredential";

export class GoogleSignInError extends Error {
  readonly failure: GoogleFailure;

  constructor(failure: GoogleFailure) {
    super(`Google sign-in failed: ${failure}`);
    this.name = "GoogleSignInError";
    this.failure = failure;
  }
}

interface GoogleCallbacks {
  onCredential: (credential: string) => void;
  onError: (failure: GoogleFailure) => void;
}

let initialization: { clientId: string; promise: Promise<GoogleIdentityApi> } | null = null;
let currentCallbacks: GoogleCallbacks | null = null;

/** Render Google's supported button while sharing its page-global client.
 * React Strict Mode and route remounts may render more than once, but GIS must
 * be initialized once. The default popup UX avoids requiring optional FedCM. */
export async function renderGoogleSignInButton(
  host: HTMLElement,
  clientId: string,
  onCredential: (credential: string) => void,
  onError: (failure: GoogleFailure) => void,
  dark = false,
  lang: Lang = "vi",
): Promise<void> {
  const identity = await initializeGoogleIdentity(clientId);
  currentCallbacks = { onCredential, onError };
  host.replaceChildren();
  identity.renderButton(host, {
    type: "standard",
    theme: dark ? "filled_black" : "outline",
    size: "large",
    text: "continue_with",
    shape: "pill",
    logo_alignment: "left",
    // The layout width: a dialog scales in as it opens, and its width on screen would draw the button up to 5 % too wide.
    width: Math.min(400, Math.max(240, host.clientWidth)),
    // The interface language; Google would otherwise follow the browser.
    locale: lang,
  });
}

async function initializeGoogleIdentity(clientId: string): Promise<GoogleIdentityApi> {
  if (initialization) {
    if (initialization.clientId !== clientId) {
      throw new GoogleSignInError("clientId");
    }
    return initialization.promise;
  }

  const promise = loadGoogleIdentity()
    .then((identity) => {
      identity.initialize({
        client_id: clientId,
        auto_select: false,
        cancel_on_tap_outside: true,
        callback: (response) => {
          if (response.credential) {
            currentCallbacks?.onCredential(response.credential);
            return;
          }
          currentCallbacks?.onError("noCredential");
        },
      });
      return identity;
    })
    .catch((error: unknown) => {
      if (initialization?.promise === promise) initialization = null;
      throw error;
    });
  initialization = { clientId, promise };
  return promise;
}

async function loadGoogleIdentity(): Promise<GoogleIdentityApi> {
  const current = window.google?.accounts?.id;
  if (current) return current;
  await new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new GoogleSignInError("load")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.id = scriptId;
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new GoogleSignInError("load"));
    document.head.append(script);
  });
  const identity = window.google?.accounts?.id;
  if (!identity) throw new GoogleSignInError("unsupported");
  return identity;
}

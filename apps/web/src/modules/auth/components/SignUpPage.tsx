"use client";

import { Alert, Button, Checkbox, Description, FieldError, Form, Input, Label, TextField } from "@heroui/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { LinkButton, toast } from "@/components/ui";
import { AlertCircleIcon } from "@/components/ui/icons";
import { authPagesText } from "@/i18n/messages/auth-pages";
import { ApiError, errorMessage, fieldMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { createAccount, emailInUse, signInWithGoogle } from "@/modules/auth/api";
import { AuthLayout, PasswordInput, PasswordStrength } from "@/modules/auth/components/AuthLayout";
import { GoogleSignInButton } from "@/modules/auth/components/GoogleSignInButton";
import { returnToSignIn, useGateState } from "@/modules/auth/gate";
import { isLinkNext } from "@/modules/auth/next";
import { EMAIL_RE, passwordAcceptable } from "@/modules/auth/validation";

interface Errors {
  name?: string;
  email?: string;
  dup?: boolean;
  pw?: string;
  terms?: string;
  form?: string;
}

/**
 * `/signup` (preview `P.signup`): from the sign-in dialog (`?next=` the address it was opened over, `?email=` what was
 * typed) or the Sign in page. The new account — and Sign in — go back where it started: the dialog reopened over that
 * address with its pending action (preview `created`, `returnToSignin`).
 */
export function SignUpPage() {
  const router = useRouter();
  const m = useMessages();
  const t = useMessages(authPagesText);
  const params = useSearchParams();
  const next = params.get("next");
  const pending = useGateState().pending;
  const [name, setName] = useState("");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [pw, setPw] = useState("");
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<"" | "form" | "google">("");
  const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() ?? "";
  const form = useRef<HTMLFormElement>(null);

  const focus = (field: string) => form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
  /** Why they're here (preview `signupLead`): finishing a visitor's action, opening a link, or a plain account. */
  const lead =
    pending?.mode === "join" && pending.workspace
      ? m.auth.signUpLead.join({ workspace: pending.workspace.displayName })
      : pending?.mode === "link" || (!pending && isLinkNext(next))
        ? m.auth.signUpLead.link
        : m.auth.signUpLead.plain;
  /** Back to signing in, with the email carried when one was typed. */
  const signIn = () => returnToSignIn(router, EMAIL_RE.test(email.trim()) ? { id: email.trim() } : {}, next);

  /** On leaving the email field: tell early when the address already has an account. */
  async function checkEmail() {
    const value = email.trim();
    if (!EMAIL_RE.test(value)) return;
    if (await emailInUse(value)) setErrors((e) => ({ ...e, email: t.signUp.emailUsed, dup: true }));
  }

  /** Google creates the account on first sign-in (auth_contract.md › Session creation), so sign-up offers it too; an email
      that already has an account just signs in. Either way the person goes back where they started, signed in. */
  async function google(idToken: string) {
    setBusy("google");
    setErrors({});
    try {
      await signInWithGoogle(idToken);
      returnToSignIn(router, {}, next);
    } catch (error) {
      setBusy("");
      setErrors({ form: errorMessage(error) });
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const e: Errors = {};
    if (!name.trim()) e.name = t.signUp.nameRequired;
    if (!EMAIL_RE.test(email.trim())) e.email = t.validation.emailRequired;
    else if (errors.dup) Object.assign(e, { email: errors.email, dup: true });
    if (!passwordAcceptable(pw)) e.pw = t.newPassword.tooWeak;
    if (!terms) e.terms = t.signUp.termsRequired;
    setErrors(e);
    const first = e.name ? "name" : e.email ? "email" : e.pw ? "password" : e.terms ? "terms" : "";
    if (first) return focus(first);
    setBusy("form");
    try {
      await createAccount({ displayName: name, email, password: pw });
      returnToSignIn(router, {}, next);
      toast(t.signUp.created, { tone: "success" });
    } catch (error) {
      setBusy("");
      if (error instanceof ApiError && error.reason === "EMAIL_ALREADY_USED") {
        setErrors({ email: t.signUp.emailUsed, dup: true });
        focus("email");
      } else if (error instanceof ApiError && error.reason === "USERNAME_ALREADY_USED") {
        setErrors({ form: t.signUp.usernameTaken });
      } else if (error instanceof ApiError && error.fieldViolations.some((v) => v.field === "email")) {
        // The server is stricter than the pattern (no `a..b@x.com`, no `.local`): same message, on the field.
        setErrors({ email: t.validation.emailRequired });
        focus("email");
      } else if (error instanceof ApiError && error.fieldViolations.some((v) => v.field.includes("password"))) {
        const violation = error.fieldViolations.find((v) => v.field.includes("password"))?.description;
        setErrors({ pw: violation ? fieldMessage(violation) : undefined });
        focus("password");
      } else {
        setErrors({ form: errorMessage(error) });
      }
    }
  }

  return (
    <AuthLayout art>
      <h1 className="t-title au-title">{t.signUp.title}</h1>
      <p className="muted au-sub">{lead}</p>
      <Form ref={form} onSubmit={submit} method="post" validationBehavior="aria" className="au-form">
        <TextField
          className="field"
          name="name"
          value={name}
          onChange={(v) => {
            setName(v);
            if (errors.name) setErrors((e) => ({ ...e, name: undefined }));
          }}
          isInvalid={!!errors.name}
          autoFocus
          autoComplete="name"
        >
          <Label>{t.signUp.name}</Label>
          <Input placeholder={t.signUp.namePlaceholder} />
          <FieldError>{errors.name}</FieldError>
        </TextField>
        <TextField
          className="field"
          name="email"
          type="email"
          value={email}
          onChange={(v) => {
            setEmail(v);
            if (errors.email) setErrors((e) => ({ ...e, email: undefined, dup: false }));
          }}
          onBlur={() => void checkEmail()}
          isInvalid={!!errors.email}
          autoComplete="email"
        >
          <Label>{t.email}</Label>
          <Input placeholder="name@company.com" />
          <FieldError>
            {errors.email}{" "}
            {errors.dup ? <LinkButton onPress={signIn}>{t.signUp.signInInstead}</LinkButton> : null}
          </FieldError>
        </TextField>
        <TextField
          className="field"
          name="password"
          value={pw}
          onChange={(v) => {
            setPw(v);
            if (errors.pw) setErrors((e) => ({ ...e, pw: undefined }));
          }}
          isInvalid={!!errors.pw}
        >
          <Label>{t.password}</Label>
          <PasswordInput autoComplete="new-password" />
          {/* The checklist appears once there's a password to check; before that one line says what's needed. */}
          {pw ? <PasswordStrength value={pw} /> : errors.pw ? null : <Description>{t.newPassword.hint}</Description>}
          <FieldError>{errors.pw}</FieldError>
        </TextField>
        <div className="au-terms">
          <Checkbox
            name="terms"
            isSelected={terms}
            onChange={(v) => {
              setTerms(v);
              if (errors.terms) setErrors((e) => ({ ...e, terms: undefined }));
            }}
            aria-describedby={errors.terms ? "su-terms-err" : undefined}
          >
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              {t.signUp.terms}
            </Checkbox.Content>
          </Checkbox>
          {errors.terms ? (
            <div className="field-error" id="su-terms-err" role="alert">
              <AlertCircleIcon className="i" aria-hidden />
              <span>{errors.terms}</span>
            </div>
          ) : null}
        </div>
        {errors.form ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{errors.form}</Alert.Title>
            </Alert.Content>
          </Alert>
        ) : null}
        <Button type="submit" variant="primary" size="lg" fullWidth isPending={busy === "form"} isDisabled={busy === "google"}>
          {t.signUp.submit}
        </Button>
      </Form>
      {googleClientId ? (
        <>
          <div className="au-or" role="separator">
            <span>{t.or}</span>
          </div>
          <GoogleSignInButton
            clientId={googleClientId}
            disabled={!!busy}
            onCredential={(credential) => void google(credential)}
            onError={(message) => setErrors({ form: message })}
          />
          <p className="t-xs muted au-google-terms">{t.signUp.googleTerms}</p>
        </>
      ) : null}
      <p className="au-foot">
        {t.signUp.haveAccount} <LinkButton onPress={signIn}>{t.signUp.signIn}</LinkButton>
      </p>
    </AuthLayout>
  );
}

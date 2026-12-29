"use client";

import { Alert, Button, Description, FieldError, Form, Input, Label, TextField } from "@heroui/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";

import { LinkButton, toast } from "@/components/ui";
import { ClockIcon, MailIcon } from "@/components/ui/icons";
import { authPagesText } from "@/i18n/messages/auth-pages";
import { ApiError, errorMessage, fieldMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { resetPassword, sendPasswordReset } from "@/modules/auth/api";
import { AuthLayout, AuthMark, PasswordInput, PasswordStrength } from "@/modules/auth/components/AuthLayout";
import { gateState, returnToSignIn } from "@/modules/auth/gate";
import { EMAIL_RE, passwordAcceptable } from "@/modules/auth/validation";

function FormAlert({ children }: { children: string }) {
  return (
    <Alert status="danger">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{children}</Alert.Title>
      </Alert.Content>
    </Alert>
  );
}

/**
 * `/password-reset`: SendPasswordReset; the same confirmation whether or not the account exists. Back to sign in returns
 * where it started (`?next=`: the sign-in dialog over that address; the Sign in page when begun there).
 */
export function PasswordResetRequestPage() {
  const router = useRouter();
  const t = useMessages(authPagesText);
  const params = useSearchParams();
  const next = params.get("next");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const back = () => returnToSignIn(router, EMAIL_RE.test(email.trim()) ? { id: email.trim() } : {}, next);
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    if (!EMAIL_RE.test(email.trim())) return setError(t.validation.emailRequired);
    setError(undefined);
    setFormError(undefined);
    setBusy(true);
    try {
      await sendPasswordReset(email);
      if (sentTo) toast(t.reset.resent, { tone: "accent" });
      setSentTo(email.trim());
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <AuthLayout art>
        <AuthMark icon={MailIcon} />
        <h1 className="t-title au-title">{t.reset.sentTitle}</h1>
        <p className="muted au-sub">{t.reset.sent({ email: sentTo })}</p>
        <div className="flex flex-col gap-16">
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          <Button variant="primary" size="lg" fullWidth onPress={back}>
            {t.backToSignIn}
          </Button>
        </div>
        <p className="au-foot">
          {t.reset.noEmail} <LinkButton onPress={() => void submit()}>{t.reset.resend}</LinkButton>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout art>
      <h1 className="t-title au-title">{t.reset.title}</h1>
      <p className="muted au-sub">{t.reset.lead}</p>
      <Form onSubmit={submit} method="post" validationBehavior="aria" className="au-form">
        <TextField
          className="field"
          type="email"
          value={email}
          onChange={(v) => {
            setEmail(v);
            setError(undefined);
          }}
          isInvalid={!!error}
          autoFocus
          autoComplete="email"
        >
          <Label>{t.email}</Label>
          <Input placeholder="name@company.com" />
          <FieldError>{error}</FieldError>
        </TextField>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <Button type="submit" variant="primary" size="lg" fullWidth isPending={busy}>
          {t.reset.send}
        </Button>
      </Form>
      <p className="au-foot">
        <LinkButton onPress={back}>{t.backToSignIn}</LinkButton>
      </p>
    </AuthLayout>
  );
}

/**
 * `/password-reset/[token]`: ResetPassword; every session of the account ends. Then back to signing in: the dialog it was
 * begun from, reopened with "Password changed" (the Sign in page when begun there; with no origin, the plain dialog where
 * BoMesh opens).
 */
export function PasswordResetCompletePage({ token }: { token: string }) {
  const router = useRouter();
  const t = useMessages(authPagesText);
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [invalidToken, setInvalidToken] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!passwordAcceptable(pw)) return setError(t.newPassword.tooWeak);
    setError(undefined);
    setFormError(undefined);
    setBusy(true);
    try {
      await resetPassword(token, pw);
      if (gateState().fromSignInPage) toast(t.reset.changed, { tone: "success" });
      returnToSignIn(router, { notice: "reset" });
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.reason === "RESET_TOKEN_INVALID") setInvalidToken(true);
      else if (e instanceof ApiError && e.fieldViolations.length) setError(fieldMessage(e.fieldViolations[0].description));
      else setFormError(errorMessage(e));
    }
  }

  if (invalidToken) {
    return (
      <AuthLayout art>
        <AuthMark icon={ClockIcon} warn />
        <h1 className="t-title au-title">{t.reset.expiredTitle}</h1>
        <p className="muted au-sub">{t.reset.expiredLead}</p>
        <Button variant="primary" size="lg" fullWidth onPress={() => router.push("/password-reset")}>
          {t.reset.sendNew}
        </Button>
        <p className="au-foot">
          <LinkButton onPress={() => returnToSignIn(router)}>{t.backToSignIn}</LinkButton>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout art>
      <h1 className="t-title au-title">{t.reset.newTitle}</h1>
      <p className="muted au-sub">{t.reset.newLead}</p>
      <Form onSubmit={submit} method="post" validationBehavior="aria" className="au-form">
        <TextField
          className="field"
          value={pw}
          onChange={(v) => {
            setPw(v);
            setError(undefined);
          }}
          isInvalid={!!error}
          autoFocus
        >
          <Label>{t.reset.newPassword}</Label>
          <PasswordInput autoComplete="new-password" />
          {pw ? <PasswordStrength value={pw} /> : error ? null : <Description>{t.newPassword.hint}</Description>}
          <FieldError>{error}</FieldError>
        </TextField>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <Button type="submit" variant="primary" size="lg" fullWidth isPending={busy}>
          {t.reset.change}
        </Button>
      </Form>
      <p className="au-foot">
        <LinkButton onPress={() => returnToSignIn(router)}>{t.backToSignIn}</LinkButton>
      </p>
    </AuthLayout>
  );
}

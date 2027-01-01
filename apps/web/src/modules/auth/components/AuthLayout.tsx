"use client";

import { Button, InputGroup } from "@heroui/react";
import NextLink from "next/link";
import { useState, type ReactNode } from "react";

import { LanguageMenuButton } from "@/components/shell/LanguagePicker";
import { CheckCircleIcon, CircleDashedIcon, EyeIcon, EyeOffIcon, type IconComponent, LayersIcon } from "@/components/ui/icons";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { authPagesText } from "@/i18n/messages/auth-pages";
import { useMessages } from "@/lib/i18n";
import { LANDING_PATH } from "@/lib/navigation";
import { AuthAside } from "@/modules/auth/components/AuthArt";
import { PASSWORD_RULES, passwordStrength } from "@/modules/auth/validation";

/** The logo and the name, on every page outside the app: the way into BoMesh (New chat, open to visitors). */
export function BrandLink() {
  return (
    <NextLink href={LANDING_PATH} className="brand">
      <span className="brand__mark">
        <LayersIcon className="i i-sm" aria-hidden />
      </span>
      <span translate="no">BoMesh</span>
    </NextLink>
  );
}

/**
 * Every auth page (preview `shell()` in features/auth.js): the brand bar (with the language picker), the centred
 * content and a footer; `art` adds
 * the brand panel beside it (sign in, create account, password reset). Link landings and the workspace chooser are one
 * column.
 */
export function AuthLayout({
  art,
  innerClassName,
  children,
}: {
  art?: boolean;
  innerClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={art ? "auth au-page" : "auth auth--single au-page"}>
      <main className="auth__form">
        <div className="au-brand">
          <BrandLink />
          <LanguageMenuButton />
        </div>
        <div className={innerClassName ? `auth__form-inner ${innerClassName}` : "auth__form-inner"}>{children}</div>
        <footer className="au-legal">© {new Date().getFullYear()} BoMesh</footer>
      </main>
      {art ? <AuthAside /> : null}
    </div>
  );
}

/** The status mark above a landing's title (`.au-mark`): accent, or warning when something didn't work. */
export function AuthMark({ icon: Icon, warn }: { icon: IconComponent; warn?: boolean }) {
  return (
    <span className={warn ? "au-mark au-mark--warn" : "au-mark"}>
      <Icon className="i" aria-hidden />
    </span>
  );
}

/** Password input with a show/hide icon button (`.au-pw`); render inside a HeroUI TextField. */
export function PasswordInput({ autoComplete, autoFocus }: { autoComplete: string; autoFocus?: boolean }) {
  const t = useMessages(authPagesText);
  const [show, setShow] = useState(false);
  return (
    <InputGroup className="au-pw" fullWidth>
      <InputGroup.Input type={show ? "text" : "password"} autoComplete={autoComplete} autoFocus={autoFocus} />
      <InputGroup.Suffix>
        <Button
          isIconOnly
          size="sm"
          variant="ghost"
          className="button--muted"
          aria-label={show ? t.hidePassword : t.showPassword}
          onPress={() => setShow((s) => !s)}
        >
          {show ? <EyeOffIcon className="i" aria-hidden /> : <EyeIcon className="i" aria-hidden />}
        </Button>
      </InputGroup.Suffix>
    </InputGroup>
  );
}

/** Strength meter + rules under a new-password input (`.au-strength`); render inside its TextField once there's a password. */
export function PasswordStrength({ value }: { value: string }) {
  const t = useMessages(authPagesText);
  const strength = passwordStrength(value);
  return (
    <div className="au-strength" aria-live="polite">
      {strength ? (
        <div className="row gap-8">
          <ProgressBar value={strength.value} tone={strength.tone} label={t.newPassword.strength} />
          <span className="t-xs medium au-strength__label">{t.newPassword.level[strength.level]}</span>
        </div>
      ) : null}
      <ul className="au-rules">
        {PASSWORD_RULES.map((rule) => {
          const ok = rule.test(value);
          return (
            <li key={rule.rule} className={ok ? "is-ok" : undefined}>
              {ok ? <CheckCircleIcon className="i i-sm" aria-hidden /> : <CircleDashedIcon className="i i-sm" aria-hidden />}
              {t.newPassword.rule[rule.rule]}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { authPagesText } from "@/i18n/messages/auth-pages";
import { textOf } from "@/lib/i18n";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PasswordRule {
  test: (password: string) => boolean;
  /** Its line in the checklist (`newPassword.rule` in the catalog). */
  rule: "length" | "mix" | "extra";
  required: boolean;
}

export const PASSWORD_RULES: PasswordRule[] = [
  { test: (pw) => pw.length >= 8, rule: "length", required: true },
  { test: (pw) => /[A-Za-z]/.test(pw) && /\d/.test(pw), rule: "mix", required: true },
  { test: (pw) => pw.length >= 12 || /[^A-Za-z0-9]/.test(pw), rule: "extra", required: false },
];

export type StrengthTone = "danger" | "warning" | "success";

export interface PasswordStrength {
  tone: StrengthTone;
  /** Its word in the catalog (`newPassword.level`). */
  level: "weak" | "fair" | "good" | "strong";
  value: number;
}

export function passwordStrength(pw: string): PasswordStrength | null {
  if (!pw) return null;
  const score =
    PASSWORD_RULES.filter((r) => r.test(pw)).length + (pw.length >= 12 && /[^A-Za-z0-9]/.test(pw) ? 1 : 0);
  const levels: [StrengthTone, PasswordStrength["level"]][] = [
    ["danger", "weak"],
    ["danger", "weak"],
    ["warning", "fair"],
    ["success", "good"],
    ["success", "strong"],
  ];
  const [tone, level] = levels[score];
  return { tone, level, value: score * 25 };
}

export function passwordAcceptable(pw: string): boolean {
  return PASSWORD_RULES.filter((r) => r.required).every((r) => r.test(pw));
}

export function validateIdentifier(identifier: string): string | undefined {
  const id = identifier.trim();
  const t = textOf(authPagesText).validation;
  if (!id) return t.identifierRequired;
  if (id.includes("@") && !EMAIL_RE.test(id)) return t.fullEmail;
  if (!id.includes("@") && id.length < 3) return t.usernameTooShort;
  return undefined;
}

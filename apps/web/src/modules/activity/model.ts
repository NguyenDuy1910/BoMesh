/**
 * Activity log vocabulary (preview `features/activity.js`): plain-language
 * sentences for AuditEvent `action` codes, areas for `category`, time windows
 * and the target kind of a resource name. Pure; covered by `tests/activity-model.test.mts`.
 */

import { activityText } from "@/i18n/messages/activity";
import { textOf } from "@/lib/i18n";

export type Category = "KNOWLEDGE" | "FILES" | "SOURCES" | "PEOPLE" | "SETTINGS" | "SPACES" | "REQUESTS" | "SIGN_IN";

/** Areas in the order people think about them (preview `AREA_ORDER`). Sign-ins have their own section. */
export const AREAS: readonly { value: Category; module?: "spaces" | "requests" }[] = [
  { value: "KNOWLEDGE" },
  { value: "FILES" },
  { value: "SOURCES" },
  { value: "SPACES", module: "spaces" },
  { value: "REQUESTS", module: "requests" },
  { value: "PEOPLE" },
  { value: "SETTINGS" },
  { value: "SIGN_IN" },
];

/** The area's name in the interface language; "Other" for a category this list doesn't know. */
export function areaLabel(category: string | undefined): string {
  const t = textOf(activityText).area;
  return AREAS.some((a) => a.value === category) ? t[category as Category] : t.other;
}

export type Window = "24h" | "7d" | "30d" | "90d";
/** Time windows (preview `WIN_OPTS`, labels in the catalog's `window`); `summary` is the matching SummarizeAuditEvents window, when there is one. */
export const WINDOWS: readonly { value: Window; ms: number; summary?: "P1D" | "P7D" | "P30D" }[] = [
  { value: "24h", ms: 86_400_000, summary: "P1D" },
  { value: "7d", ms: 7 * 86_400_000, summary: "P7D" },
  { value: "30d", ms: 30 * 86_400_000, summary: "P30D" },
  { value: "90d", ms: 90 * 86_400_000 },
];

/** Escapes a value for an AIP-160 string literal. */
export const quote = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** ListAuditEvents filter for the window and server-side facets; `exclude` drops one category (Changes has no sign-ins). */
export function auditFilter({ since, category, exclude, actor, outcome }: { since: Date; category?: string; exclude?: string; actor?: string; outcome?: string }): string {
  const parts = [`createTime >= ${quote(since.toISOString())}`];
  if (category) parts.push(`category = ${quote(category)}`);
  else if (exclude) parts.push(`category != ${quote(exclude)}`);
  if (actor) parts.push(`actor = ${quote(actor)}`);
  if (outcome) parts.push(`outcome = ${quote(outcome)}`);
  return parts.join(" AND ");
}

/**
 * How someone signed in, from the event's fixed sentence ("Signed in with Google" → "Google"; a password reads
 * "Password" in the interface language). Any other text is not a method (e.g. a generic "Create session (session)")
 * and reads "—".
 */
export function signInMethod(description: string | undefined): string {
  const m = /^signed in (?:with|using|via) (.+?)\.?$/i.exec(String(description ?? "").trim());
  if (!m) return "—";
  return /^(?:an? )?password$/i.test(m[1]) ? textOf(activityText).password : m[1];
}

/** Head nouns there is only one of: the sentence names them without an article. */
const SINGLE: Record<string, true> = {
  workspace: true,
  settings: true,
  assistant: true,
  access: true,
  policy: true,
  preferences: true,
  logo: true,
  background: true,
  home: true,
  overview: true,
  usage: true,
  password: true,
};

/** The code nouns the catalog names (the same in both languages). */
const NOUNS: Readonly<Record<string, string>> = activityText.vi.action.noun;

/** A code word's singular form and whether it was plural (`collections` → `collection`). */
function singular(word: string): { word: string; plural: boolean } {
  if (NOUNS[word]) return { word, plural: false };
  for (const [suffix, repl] of [["ies", "y"], ["es", ""], ["s", ""]] as const) {
    const base = word.endsWith(suffix) ? word.slice(0, -suffix.length) + repl : "";
    if (base && NOUNS[base]) return { word: base, plural: true };
  }
  return { word, plural: false };
}

/**
 * Plain sentence for an audit `action` in the interface language (`CreateSpace` → "Created a space"). Never returns
 * the raw code. `item` names the target when it is known (the catalog's `action.collection`), instead of the generic
 * "item". Each language orders the code's nouns its own way (the catalog's `action.sentence`).
 */
export function describeAction(action: string | undefined | null, item?: string): string {
  const t = textOf(activityText).action;
  const special: Readonly<Record<string, string>> = t.special;
  const verbs: Readonly<Record<string, string>> = t.verb;
  const nounText: Readonly<Record<string, string>> = t.noun;
  const code = String(action ?? "").trim();
  if (!code) return t.unknown;
  if (special[code]) return special[code];
  // "ConceptScheme" is one thing (a scheme), not a scheme of concepts.
  const words = code
    .replace(/Iam(?:Policy|Permissions)$/, "Access")
    .replace("ConceptScheme", "Scheme")
    .match(/[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])/g);
  const verb = words?.length ? verbs[words[0]] : undefined;
  if (!words || !verb) return t.unknown;
  const nouns = words.slice(1).map((w) => singular(w.toLowerCase()));
  if (!nouns.length) return t.verbOnly(verb);
  const known = nouns.filter((n) => NOUNS[n.word]);
  const head = known.at(-1);
  if (!head) return t.sentence({ verb, nouns: [nounText.item], head: "item", count: "one" });
  return t.sentence({
    verb,
    nouns: known.map((n) => (n.word === "item" && item ? item : nounText[n.word])),
    head: head.word,
    count: head.plural ? "many" : SINGLE[head.word] ? "single" : "one",
  });
}

export type TargetKind =
  | "member"
  | "user"
  | "group"
  | "role"
  | "item"
  | "space"
  | "source"
  | "connection"
  | "settings"
  | "assistant"
  | "workspace"
  | "session"
  | "request"
  | "scheme"
  | "concept"
  | "proposal"
  | "rule"
  | "contribution"
  | "artifact"
  | "other";

/** What a target resource name points at, and its bare ID (a concept's own ID, not its scheme's). */
export function targetOf(name: string | undefined | null): { kind: TargetKind; id: string } {
  const parts = String(name ?? "").split("/");
  const id = parts[parts.length - 1] ?? "";
  if (!name) return { kind: "other", id: "" };
  if (parts[0] === "sessions") return { kind: "session", id };
  if (parts[0] === "users") return { kind: "user", id };
  if (parts[0] !== "workspaces") return { kind: "other", id };
  if (parts.length === 2) return { kind: "workspace", id };
  if (parts[2] === "conceptSchemes") return parts[4] === "concepts" && parts[5] ? { kind: "concept", id: parts[5] } : { kind: "scheme", id: parts[3] ?? "" };
  const KINDS: Record<string, TargetKind> = {
    members: "member",
    groups: "group",
    roles: "role",
    items: "item",
    spaces: "space",
    sources: "source",
    connections: "connection",
    settings: "settings",
    assistant: "assistant",
    requests: "request",
    conceptProposals: "proposal",
    conceptRules: "rule",
    contributions: "contribution",
    artifacts: "artifact",
  };
  return { kind: KINDS[parts[2]] ?? "other", id: parts.length > 3 ? parts[3] : id };
}

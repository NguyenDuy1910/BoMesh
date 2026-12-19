import { createContext, useContext } from "react";

import { VI_NOUNS } from "@/i18n/nouns";
import { core, DEFAULT_LANG, LANG_COOKIE, type Catalog, type Lang, type Messages } from "@/i18n/messages";

/**
 * Interface language: Vietnamese (the default) or English, a personal preference (localization-standards §12).
 *
 * Every interface string comes from a catalog (`src/i18n/messages`): the shell-wide one, or an area's
 * `defineMessages(vi, en)`. Components read the active one with `useMessages()`; code outside a render (event
 * handlers, toasts, helpers) uses `textOf()`. The server renders the language of the `bomesh.lang` cookie, so the
 * first paint is already right and nothing rewrites the page.
 *
 * In Vietnamese, text the server sends in English (error messages, field violations) is looked up by `tr()` in
 * `src/i18n/vi.ts` (exact strings and `{0}` patterns), loaded in the background while Vietnamese is rendered (`preloadServerText`); in
 * English it is shown as sent.
 *
 * Content is never translated: documents, answers, quotes, user input and workspace data stay as written.
 */

/** The language being rendered: set by the provider and by every `useMessages()`, read by formatters and `textOf()`. */
let active: Lang = DEFAULT_LANG;
type LanguageListener = (lang: Lang, source: "person" | "sync") => void;
const listeners = new Set<LanguageListener>();

/** The active language outside React (formatters, helpers). */
export function activeLang(): Lang {
  return active;
}

/** Whether this device chose a language (the cookie); the account's preference applies only when it hasn't. */
export function hasStoredLanguage(): boolean {
  return typeof document !== "undefined" && document.cookie.split("; ").some((c) => c.startsWith(`${LANG_COOKIE}=`));
}

/**
 * Switch the interface language: the cookie (the server renders it), localStorage (other tabs follow), `<html lang>`,
 * then every component re-renders in it. `source: "sync"` adopts the account's preference without saving it back.
 */
export function setLanguage(next: Lang, source: "person" | "sync" = "person"): void {
  if (next === active) return;
  document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  try {
    localStorage.setItem(LANG_COOKIE, next);
  } catch {
    // Storage may be unavailable (private mode); the cookie still carries the choice.
  }
  document.documentElement.lang = next;
  active = next;
  listeners.forEach((listener) => listener(next, source));
}

/** Subscribe to language switches; returns the unsubscribe. */
export function onLanguageChange(listener: LanguageListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The language the root provider renders (`app/providers.tsx`): read by `useMessages()`. */
export const LanguageContext = createContext<Lang>(DEFAULT_LANG);

/** Called by the root provider as it renders `lang`, so formatters and `textOf()` follow it. */
export function renderLang(lang: Lang): void {
  active = lang;
}

/** The active language. */
export function useLang(): Lang {
  const lang = useContext(LanguageContext);
  active = lang;
  return lang;
}

/** The shell-wide catalog, or an area's, in the active language. */
export function useMessages(): Messages;
export function useMessages<T>(catalog: Catalog<T>): T;
export function useMessages<T>(catalog?: Catalog<T>): Messages | T {
  const lang = useLang();
  return catalog ? catalog[lang] : core[lang];
}

/** `useMessages()` outside a render: event handlers, toasts, helpers. Never at module top level (it would freeze). */
export function textOf(): Messages;
export function textOf<T>(catalog: Catalog<T>): T;
export function textOf<T>(catalog?: Catalog<T>): Messages | T {
  return catalog ? catalog[active] : core[active];
}

interface Pattern {
  re: RegExp;
  order: number[];
  to: string;
  lit: string;
  weight: number;
}
interface Dictionary {
  exact: Map<string, string>;
  patterns: Pattern[];
  memo: Map<string, string | null>;
}

let dictionary: Dictionary | null = null;
let loading: Promise<void> | null = null;

/** Compile the dictionary into exact entries and placeholder patterns. */
function compile(src: Record<string, string>): Dictionary {
  const exact = new Map<string, string>();
  const patterns: Pattern[] = [];
  const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const [k, v] of Object.entries(src)) {
    if (!v) continue;
    const key = k.replace(/\s+/g, " ").trim();
    if (!/\{\d+\}/.test(key)) {
      exact.set(key, v);
      continue;
    }
    // A placeholder glued to a word ("need{1}", "document{1}") is an English plural suffix: optional, and dropped in translation.
    const suffix = new Set([...key.matchAll(/[a-z]{2}\{(\d+)\}/g)].map((x) => Number(x[1])));
    const parts = key.split(/(\{\d+\})/);
    const order: number[] = [];
    const re = parts
      .map((p) => {
        const m = /^\{(\d+)\}$/.exec(p);
        if (m) {
          order.push(Number(m[1]));
          return suffix.has(Number(m[1])) ? "([a-z]{0,2})" : "([\\s\\S]+?)";
        }
        return reEsc(p);
      })
      .join("");
    const lits = parts
      .filter((p) => p && !/^\{\d+\}$/.test(p))
      .map((p) => p.trim())
      .filter(Boolean);
    const lit = lits.sort((a, b) => b.length - a.length)[0] ?? "";
    // Patterns must carry real words: "{0} in {1}" would rewrite any sentence containing "in".
    const letters = lits.join("").replace(/[^A-Za-z]/g, "").length;
    const open = /^\{\d+\}/.test(key) && /\{\d+\}$/.test(key);
    if (letters < (open ? 8 : 3)) continue;
    const to = suffix.size
      ? v
          .replace(/\{(\d+)\}/g, (all, n: string) => (suffix.has(Number(n)) ? "" : all))
          .replace(/\s+([.,;:!?])/g, "$1")
          .replace(/\s{2,}/g, " ")
      : v;
    patterns.push({ re: new RegExp("^" + re + "$"), order, to, lit, weight: key.replace(/\{\d+\}/g, "").length });
  }
  patterns.sort((a, b) => b.weight - a.weight);
  return { exact, patterns, memo: new Map() };
}

/** Start loading the server-text dictionary (a separate chunk); idempotent. Called while Vietnamese is rendered. */
export function preloadServerText(): Promise<void> {
  loading ??= import("@/i18n/vi").then((mod) => {
    dictionary = compile(mod.VI);
  });
  return loading;
}

/** Vietnamese for English text the server sent (an error message, a field violation); null when unknown or in English. */
export function tr(text: string | null | undefined, depth = 0): string | null {
  const d = dictionary;
  if (!d || text == null || active !== "vi") return null;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(String(text))!;
  const core = m[2].replace(/\s+/g, " ");
  if (!core || !/[A-Za-z]/.test(core)) return null;
  let out = d.memo.get(core);
  if (out === undefined) {
    out = d.exact.get(core) ?? null;
    if (out == null) {
      for (const p of d.patterns) {
        if (!core.includes(p.lit)) continue;
        const mm = p.re.exec(core);
        if (!mm) continue;
        const vals: Record<number, string> = {};
        p.order.forEach((n, i) => {
          const v = mm[i + 1];
          vals[n] = depth < 2 ? (tr(v, depth + 1) ?? v) : v;
        });
        out = p.to.replace(/\{(\d+)\}/g, (_, n: string) => vals[Number(n)] ?? "");
        break;
      }
    }
    d.memo.set(core, out);
  }
  return out == null ? null : m[1] + out + m[3];
}

/** Server text in the interface language when known, else as sent. */
export const serverText = (text: string): string => tr(text) ?? text;

/** Counter noun for `plural()` in Vietnamese: the Vietnamese word for a singular English noun, if it has one. */
export function uiNoun(one: string): string | undefined {
  return VI_NOUNS[one];
}

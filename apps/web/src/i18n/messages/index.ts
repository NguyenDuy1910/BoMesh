import { en } from "./en";
import { vi } from "./vi";

/**
 * Interface languages (localization-standards §3): Vietnamese, the default, is written first; English is written for
 * English readers with the same meaning — never derived from the Vietnamese sentence shape. Server-safe; components
 * read the active catalog with `useMessages()` (`lib/i18n.ts`).
 *
 * The shell-wide catalog (`vi.ts`/`en.ts`) loads with the app. Each area keeps its own catalog
 * (`defineMessages(vi, en)` in `messages/<area>.ts`), imported only by that area's code, so its copy stays in the
 * area's chunks.
 */

export type Lang = "vi" | "en";
export const LANGS: readonly Lang[] = ["vi", "en"];
export const DEFAULT_LANG: Lang = "vi";
/** The device's choice: read by the server to render the right language, written when the person switches. */
export const LANG_COOKIE = "bomesh.lang";
/** Intl and React Aria locale of each language. */
export const LOCALES: Readonly<Record<Lang, string>> = { vi: "vi-VN", en: "en-US" };
/** Each language named in itself, so a reader finds theirs whatever the interface shows. */
export const LANG_NAMES: Readonly<Record<Lang, string>> = { vi: "Tiếng Việt", en: "English" };

export const isLang = (value: unknown): value is Lang => value === "vi" || value === "en";

/** A catalog with literal strings widened: its shape, keys and parameters. */
export type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => string
    ? (...args: A) => string
    : { readonly [K in keyof T]: Widen<T[K]> };

/** One catalog in both languages. */
export type Catalog<T> = Readonly<Record<Lang, T>>;

/**
 * An area's catalog: the Vietnamese messages, and the English ones with exactly the same keys and parameters
 * (TypeScript fails the build otherwise).
 */
export function defineMessages<const V>(vi: V, en: Widen<V>): Catalog<Widen<V>> {
  return { vi: vi as Widen<V>, en };
}

export type Messages = Widen<typeof vi>;

/** A message picked from the catalog: what data modules (navigation, state tables) store instead of display text. */
export type Msg = (m: Messages) => string;

/** The shell-wide catalog. */
export const core: Catalog<Messages> = { vi, en };

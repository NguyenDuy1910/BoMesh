/**
 * Appearance — one personal theme for the whole interface, with the HeroUI
 * Theme Builder's dimensions: mode (light | dark | system), accent colour,
 * base (how much the accent tints neutrals), radius and font. Named themes
 * bundle these; any change after picking one makes a custom theme.
 * `applyTheme()` writes the CSS variables `tokens.css` derives every colour
 * from. Status and evidence colours stay fixed: they carry meaning, not brand.
 * Ported from the UX preview (`scripts/core/theme.js`). The numbers and the
 * painter live in `lib/theme-paint.ts` (server-safe, for the boot script);
 * here every entry is named in the interface language, read when shown.
 */
import { libText } from "@/i18n/messages/lib";
import { textOf } from "@/lib/i18n";
import {
  ACCENT_PAINT,
  APPEARANCE_STORAGE_KEY,
  BASE_PAINT,
  DEFAULT_LOOK,
  DEFAULT_MODE,
  FONT_PAINT,
  paint,
  RADIUS_PAINT,
  type AccentPaint,
} from "@/lib/theme-paint";

export { APPEARANCE_STORAGE_KEY, DEFAULT_LOOK, DEFAULT_MODE } from "@/lib/theme-paint";

export type ThemeMode = "light" | "dark" | "system";

export interface Accent extends AccentPaint {
  label: string;
}

export interface Look {
  /** A THEMES id, or `custom`. */
  theme: string;
  /** An ACCENTS id, or `custom` (uses `hue`). */
  accent: string;
  hue: number;
  base: string;
  radius: string;
  font: string;
}

export interface NamedTheme {
  id: string;
  label: string;
  note: string;
  /** The default's longer line on its Recommended card. */
  pitch?: string;
  accent: string;
  base: string;
  radius: string;
  font: string;
}

/** The appearance names in the interface language (read when shown, never stored). */
const names = () => textOf(libText).theme;

/** Accent palette. */
export const ACCENTS: readonly Accent[] = ACCENT_PAINT.map((a) => ({
  ...a,
  get label() {
    return names().accent[a.id];
  },
}));

/** Base: multiplier on the export's neutral chroma (Theme Builder "base" 0.02 = 1). */
export const BASES = BASE_PAINT.map((b) => ({
  ...b,
  get label() {
    return names().base[b.id];
  },
}));

/** Radius (HeroUI --radius in rem; form fields get 1.5×). */
export const RADII = RADIUS_PAINT.map((r) => ({
  ...r,
  get label() {
    return names().radius[r.id];
  },
}));

/** Fonts: CSS stack over the self-hosted font's variable (app/fonts.ts); its files download once a stack uses it. */
export const FONTS = FONT_PAINT.map((f) => ({
  ...f,
  get label() {
    return names().font[f.id];
  },
}));

type ThemeId = keyof (typeof libText)["vi"]["theme"]["themes"];

/** A named theme; `pitch` only for the default. */
function named(id: ThemeId, accent: string, base: string, radius: string, font: string): NamedTheme {
  return {
    id,
    get label() {
      return names().themes[id].label;
    },
    get note() {
      return names().themes[id].note;
    },
    get pitch() {
      return id === DEFAULT_LOOK.theme ? names().defaultPitch : undefined;
    },
    accent,
    base,
    radius,
    font,
  };
}

/** Named themes: complete looks people can pick in one click. */
export const THEMES: readonly NamedTheme[] = [
  named("ink", "graphite", "subtle", "md", "hanken"),
  named("bomesh", "sage", "subtle", "md", "google"),
  named("crm", "green", "default", "md", "google"),
  named("heroui", "blue", "none", "md", "inter"),
  named("ocean", "cyan", "subtle", "lg", "inter"),
  named("sky", "sky", "subtle", "md", "google"),
  named("forest", "emerald", "rich", "md", "google"),
  named("teal", "teal", "default", "md", "vietnam"),
  named("midnight", "indigo", "subtle", "md", "plex"),
  named("lavender", "violet", "default", "lg", "manrope"),
  named("plum", "purple", "rich", "lg", "manrope"),
  named("orchid", "fuchsia", "subtle", "xl", "inter"),
  named("sakura", "pink", "default", "xl", "vietnam"),
  named("rose", "rose", "subtle", "lg", "manrope"),
  named("crimson", "red", "none", "sm", "plex"),
  named("sunset", "orange", "default", "lg", "google"),
  named("amber", "amber", "rich", "md", "vietnam"),
  named("lemon", "yellow", "subtle", "md", "inter"),
  named("lime", "lime", "subtle", "sm", "inter"),
  named("graphite", "graphite", "none", "sm", "inter"),
];

export const MODE_LABEL: Readonly<Record<ThemeMode, string>> = {
  get light() {
    return names().mode.light;
  },
  get dark() {
    return names().mode.dark;
  },
  get system() {
    return names().mode.system;
  },
};

/* ── Pure colour helpers ── */

/** The resolved accent; `custom` uses the look's hue at a balanced lightness and chroma. */
export function accentOf(look: Look): Accent {
  if (look.accent === "custom") return { id: "custom", label: names().custom, l: 60, c: 0.17, h: Number(look.hue) || 0, ink: "light" };
  return ACCENTS.find((a) => a.id === look.accent) ?? ACCENTS[0];
}

const isMono = (a: Accent) => a.c < 0.03;

/** Per-mode accent: deep accents get lighter in dark mode; graphite flips to near-white with dark ink. */
export function accentFor(a: Accent, dark: boolean): { l: number; ink: "light" | "dark" } {
  if (!dark) return { l: a.l, ink: a.ink };
  if (isMono(a)) return { l: 92, ink: "dark" };
  return { l: Math.max(a.l, 64), ink: a.ink };
}

export const oklch = (l: number, c: number, h: number) =>
  `oklch(${l}% ${Math.round(c * 10000) / 10000} ${Math.round(h * 100) / 100})`;

/** CSS colour of an accent in a mode (swatches, previews). */
export function accentColor(look: Look, dark: boolean): string {
  const a = accentOf(look);
  const m = accentFor(a, dark);
  return oklch(m.l, a.c, a.h);
}

/** The same colour as sRGB hex (colour pickers that take hex values). */
export function accentHex(look: Look, dark: boolean): string {
  const a = accentOf(look);
  const m = accentFor(a, dark);
  return oklchToHex(m.l, a.c, a.h);
}

export const themeById = (id: string) => THEMES.find((t) => t.id === id);
export const themeLabel = (look: Look) => themeById(look.theme)?.label ?? names().custom;
export const fontById = (id: string) => FONTS.find((f) => f.id === id) ?? FONTS[0];

/** Keep a stored look only if every part is still known. */
export function validLook(l: Partial<Look> | null | undefined): l is Look {
  return (
    !!l &&
    (l.accent === "custom" || ACCENTS.some((a) => a.id === l.accent)) &&
    BASES.some((b) => b.id === l.base) &&
    RADII.some((r) => r.id === l.radius) &&
    FONTS.some((f) => f.id === l.font)
  );
}

/** Colours to draw a theme's mini preview without touching the live variables. */
export function themePreview(t: Partial<Look>, dark: boolean) {
  const look: Look = { ...DEFAULT_LOOK, ...t };
  const a = accentOf(look);
  const m = accentFor(a, dark);
  const tint = (BASES.find((b) => b.id === look.base) ?? BASES[2]).tint;
  const hue = isMono(a) ? 286 : a.h;
  return {
    bg: oklch(dark ? 12 : 97.02, 0.02 * tint, hue),
    surface: oklch(dark ? 21.03 : 100, (dark ? 0.04 : 0.01) * tint, hue),
    line: oklch(dark ? 30 : 90, 0.02 * tint, hue),
    text: oklch(dark ? 99.11 : 21.03, 0.02 * tint, hue),
    muted: oklch(dark ? 70.5 : 55.17, 0.04 * tint, hue),
    accent: oklch(m.l, a.c, a.h),
    ink: m.ink === "dark" ? "oklch(21.03% 0.0059 285.89)" : "oklch(99.11% 0 0)",
    radius: (RADII.find((r) => r.id === look.radius) ?? RADII[2]).rem,
    font: fontById(look.font).stack,
  };
}

/* ── Store (persisted on this device) ── */

export interface AppearanceState {
  mode: ThemeMode;
  look: Look;
}

const DEFAULT_STATE: AppearanceState = { mode: DEFAULT_MODE, look: DEFAULT_LOOK };
let state: AppearanceState | null = null;
const listeners = new Set<() => void>();
const changeListeners = new Set<(next: AppearanceState) => void>();

function isMode(v: unknown): v is ThemeMode {
  return v === "light" || v === "dark" || v === "system";
}

function readStored(): AppearanceState | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "null") as Partial<AppearanceState> | null;
    if (!raw) return null;
    return {
      mode: isMode(raw.mode) ? raw.mode : DEFAULT_MODE,
      look: validLook(raw.look) && raw.look.theme !== DEFAULT_LOOK.theme ? { ...DEFAULT_LOOK, ...raw.look } : DEFAULT_LOOK,
    };
  } catch {
    return null;
  }
}

/** Whether this device has an explicit appearance (else the account's saved one may apply). */
export function hasStoredAppearance(): boolean {
  return typeof window !== "undefined" && window.localStorage.getItem(APPEARANCE_STORAGE_KEY) !== null;
}

export function getAppearance(): AppearanceState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  if (!state) state = readStored() ?? DEFAULT_STATE;
  return state;
}

/** Light or dark after resolving `system`. */
export function resolvedMode(mode: ThemeMode = getAppearance().mode): "light" | "dark" {
  if (mode !== "system") return mode;
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Paint the current appearance (or a given one) onto <html>. */
export function applyTheme(next: AppearanceState = getAppearance()): void {
  paint(next.mode, next.look);
}

/**
 * Replace the appearance. `origin: "user"` notifies change listeners (the
 * shell saves it to the account); `"sync"` applies a value that came from the
 * account and is not saved back.
 */
export function setAppearance(next: AppearanceState, origin: "user" | "sync" = "user"): void {
  state = next;
  window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(next));
  applyTheme(next);
  for (const l of listeners) l();
  if (origin === "user") for (const l of changeListeners) l(next);
}

export function setMode(mode: ThemeMode): void {
  setAppearance({ ...getAppearance(), mode });
}

/** Apply a named theme. */
export function setThemePreset(id: string): void {
  const t = themeById(id);
  if (!t) return;
  const cur = getAppearance();
  setAppearance({ ...cur, look: { ...cur.look, theme: t.id, accent: t.accent, base: t.base, radius: t.radius, font: t.font } });
}

/** Change one dimension; the look stays a named theme only while it still matches one. */
export function setLook(patch: Partial<Look>): void {
  const cur = getAppearance();
  const look = { ...cur.look, ...patch };
  const match = look.accent !== "custom" && THEMES.find((t) => t.accent === look.accent && t.base === look.base && t.radius === look.radius && t.font === look.font);
  look.theme = match ? match.id : "custom";
  setAppearance({ ...cur, look });
}

/** Live hue preview while dragging the slider: paints without notifying or persisting. */
export function previewHue(hue: number): void {
  const cur = getAppearance();
  applyTheme({ ...cur, look: { ...cur.look, accent: "custom", hue } });
}

/** Restore the BoMesh default (mode is kept). */
export function resetLook(): void {
  setAppearance({ ...getAppearance(), look: DEFAULT_LOOK });
}

/** Called for user-made changes (not account sync). */
export function onAppearanceChange(fn: (next: AppearanceState) => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** Store subscription (React: `useAppearance` in the shell). Also follows the OS scheme and other tabs. */
export function subscribeAppearance(fn: () => void): () => void {
  listeners.add(fn);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onScheme = () => {
    if (getAppearance().mode !== "system") return;
    applyTheme();
    fn();
  };
  media.addEventListener("change", onScheme);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== APPEARANCE_STORAGE_KEY) return;
    state = readStored() ?? DEFAULT_STATE;
    applyTheme();
    fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    media.removeEventListener("change", onScheme);
    window.removeEventListener("storage", onStorage);
  };
}

/* ── Account sync (`users/me/preferences.appearance`) ── */

/** Contract shape of `UserAppearance` (openapi.yaml). */
export interface RemoteAppearance {
  mode?: "SYSTEM" | "LIGHT" | "DARK";
  theme?: string;
  accentColor?: string;
  backgroundTint?: string;
  cornerRadius?: "SHARP" | "DEFAULT" | "ROUNDED";
  font?: string;
}

const RADIUS_TO_REMOTE: Record<string, RemoteAppearance["cornerRadius"]> = { none: "SHARP", sm: "SHARP", md: "DEFAULT", lg: "ROUNDED", xl: "ROUNDED" };
const RADIUS_FROM_REMOTE: Record<string, string> = { SHARP: "sm", DEFAULT: "md", ROUNDED: "lg" };

/* OKLCH ↔ sRGB hex, for the contract's `accentColor`. */
function oklchToHex(lPct: number, c: number, hDeg: number): string {
  const L = lPct / 100;
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return (
    "#" +
    lin
      .map((v) => {
        const x = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055;
        return Math.round(Math.min(1, Math.max(0, x)) * 255)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  ).toUpperCase();
}

function hexToOklch(hex: string): { l: number; c: number; h: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const mm = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L * 100, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

/** The appearance in the contract's shape (radius is coarser there). */
export function toRemoteAppearance(s: AppearanceState): RemoteAppearance {
  const a = accentOf(s.look);
  return {
    mode: s.mode === "dark" ? "DARK" : s.mode === "system" ? "SYSTEM" : "LIGHT",
    theme: s.look.theme,
    accentColor: oklchToHex(a.l, a.c, a.h),
    backgroundTint: s.look.base,
    cornerRadius: RADIUS_TO_REMOTE[s.look.radius] ?? "DEFAULT",
    font: s.look.font,
  };
}

/** The account's saved appearance, or null when it has none. */
export function fromRemoteAppearance(r: RemoteAppearance | undefined): AppearanceState | null {
  if (!r || (!r.mode && !r.theme && !r.accentColor)) return null;
  const mode: ThemeMode = r.mode === "DARK" ? "dark" : r.mode === "SYSTEM" ? "system" : "light";
  const preset = r.theme ? themeById(r.theme) : undefined;
  if (preset) {
    return { mode, look: { ...DEFAULT_LOOK, theme: preset.id, accent: preset.accent, base: preset.base, radius: preset.radius, font: preset.font } };
  }
  const look: Look = { ...DEFAULT_LOOK, theme: "custom" };
  if (r.accentColor) {
    const hex = r.accentColor.toUpperCase();
    const known = ACCENTS.find((a) => oklchToHex(a.l, a.c, a.h) === hex);
    if (known) look.accent = known.id;
    else {
      const c = hexToOklch(hex);
      if (c) {
        look.accent = "custom";
        look.hue = Math.round(c.h);
      }
    }
  }
  if (r.backgroundTint && BASES.some((b) => b.id === r.backgroundTint)) look.base = r.backgroundTint;
  if (r.cornerRadius) look.radius = RADIUS_FROM_REMOTE[r.cornerRadius] ?? look.radius;
  if (r.font && FONTS.some((f) => f.id === r.font)) look.font = r.font;
  const match = look.accent !== "custom" && THEMES.find((t) => t.accent === look.accent && t.base === look.base && t.radius === look.radius && t.font === look.font);
  if (match) look.theme = match.id;
  return { mode, look };
}

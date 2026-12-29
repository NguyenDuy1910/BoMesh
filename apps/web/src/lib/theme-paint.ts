import type { Look, ThemeMode } from "@/lib/theme";

/**
 * Appearance painting, shared by the root layout's pre-paint boot script and the live app (`lib/theme.ts`): the
 * registries' numbers and font stacks, the defaults and the painter. Server-safe and without interface text (the root
 * layout renders on the server); `lib/theme.ts` names every entry in the interface language.
 */

/** An accent's colour: OKLCH lightness (%), chroma, hue, and the text on it. */
export interface AccentPaint {
  id: string;
  l: number;
  c: number;
  h: number;
  /** Text on the accent. */
  ink: "light" | "dark";
}

/** Accent palette. */
export const ACCENT_PAINT = [
  { id: "sage", l: 54, c: 0.115, h: 156, ink: "light" },
  { id: "green", l: 62.04, c: 0.195, h: 139.21, ink: "light" },
  { id: "emerald", l: 60, c: 0.145, h: 163, ink: "light" },
  { id: "teal", l: 58, c: 0.105, h: 186, ink: "light" },
  { id: "cyan", l: 60, c: 0.115, h: 215, ink: "light" },
  { id: "sky", l: 62, c: 0.15, h: 238, ink: "light" },
  { id: "blue", l: 62.04, c: 0.195, h: 253.83, ink: "light" },
  { id: "indigo", l: 54, c: 0.2, h: 275, ink: "light" },
  { id: "violet", l: 56, c: 0.235, h: 292, ink: "light" },
  { id: "purple", l: 55, c: 0.245, h: 305, ink: "light" },
  { id: "fuchsia", l: 59, c: 0.25, h: 322, ink: "light" },
  { id: "pink", l: 62, c: 0.215, h: 355, ink: "light" },
  { id: "rose", l: 61, c: 0.215, h: 15, ink: "light" },
  { id: "red", l: 58, c: 0.215, h: 27, ink: "light" },
  { id: "orange", l: 65, c: 0.19, h: 45, ink: "light" },
  { id: "amber", l: 78, c: 0.16, h: 75, ink: "dark" },
  { id: "yellow", l: 86, c: 0.17, h: 95, ink: "dark" },
  { id: "lime", l: 79, c: 0.2, h: 130, ink: "dark" },
  { id: "graphite", l: 26, c: 0.012, h: 286, ink: "light" },
] as const satisfies readonly AccentPaint[];

/** Base: multiplier on the export's neutral chroma (Theme Builder "base" 0.02 = 1). */
export const BASE_PAINT = [
  { id: "none", tint: 0 },
  { id: "subtle", tint: 0.5 },
  { id: "default", tint: 1 },
  { id: "rich", tint: 1.8 },
] as const;

/** Radius (HeroUI --radius in rem; form fields get 1.5×). */
export const RADIUS_PAINT = [
  { id: "none", rem: 0 },
  { id: "sm", rem: 0.25 },
  { id: "md", rem: 0.5 },
  { id: "lg", rem: 0.75 },
  { id: "xl", rem: 1 },
] as const;

/** Fonts: CSS stack over the self-hosted font's variable (app/fonts.ts); its files download once a stack uses it. */
export const FONT_PAINT = [
  { id: "hanken", stack: 'var(--font-hanken), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "google", stack: 'var(--font-google), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "inter", stack: 'var(--font-inter), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "vietnam", stack: 'var(--font-vietnam), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "plex", stack: 'var(--font-plex), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "manrope", stack: 'var(--font-manrope), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "system", stack: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
] as const;

export const DEFAULT_LOOK: Look = { theme: "ink", accent: "graphite", hue: 200, base: "subtle", radius: "md", font: "hanken" };
export const DEFAULT_MODE: ThemeMode = "light";

export const APPEARANCE_STORAGE_KEY = "bomesh.appearance";

/** Registry data the self-contained painter needs. */
const PAINT_DATA = {
  accents: ACCENT_PAINT,
  bases: BASE_PAINT,
  radii: RADIUS_PAINT,
  fonts: FONT_PAINT,
};
type PaintData = typeof PAINT_DATA;

/**
 * Writes the theme into CSS variables on <html>. Self-contained (no outer
 * references) so the boot script can embed it with `Function#toString`.
 */
function paintAppearance(mode: string, look: Look, data: PaintData): void {
  const html = document.documentElement;
  const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  let a: AccentPaint = data.accents[0];
  if (look.accent === "custom") a = { id: "custom", l: 60, c: 0.17, h: Number(look.hue) || 0, ink: "light" };
  else for (const x of data.accents) if (x.id === look.accent) a = x;
  const mono = a.c < 0.03;
  let l = a.l;
  let ink = a.ink;
  if (dark) {
    if (mono) {
      l = 92;
      ink = "dark";
    } else l = Math.max(a.l, 64);
  }
  let tint: number = data.bases[2].tint;
  for (const b of data.bases) if (b.id === look.base) tint = b.tint;
  let radius: number = data.radii[2].rem;
  for (const r of data.radii) if (r.id === look.radius) radius = r.rem;
  let font: string = data.fonts[0].stack;
  for (const f of data.fonts) if (f.id === look.font) font = f.stack;
  const st = html.style;
  html.dataset.theme = dark ? "dark" : "light";
  html.style.colorScheme = dark ? "dark" : "light";
  st.setProperty("--accent-l", l + "%");
  st.setProperty("--accent-c", String(a.c));
  st.setProperty("--accent-h", String(a.h));
  st.setProperty("--accent-fg", ink === "dark" ? "var(--eclipse)" : "var(--snow)");
  // Light accents (amber, yellow, lime) need more foreground in soft text to stay readable on light canvases.
  st.setProperty("--accent-ink", dark ? "73%" : ink === "dark" ? "40%" : "70%");
  st.setProperty("--base-hue", String(mono ? 286 : a.h));
  st.setProperty("--tint", String(tint));
  st.setProperty("--radius", radius + "rem");
  st.setProperty("--field-radius", radius * 1.5 + "rem");
  st.setProperty("--font-sans", font);
}

/** Paint an appearance onto <html> (the live app: `applyTheme` in lib/theme.ts). */
export function paint(mode: ThemeMode, look: Look): void {
  paintAppearance(mode, look, PAINT_DATA);
}

/**
 * Inline `<head>` script for the root layout. Reads the device's appearance from localStorage and paints it before
 * React hydrates, so there is no flash of the default theme. Someone on the default theme gets today's default, not the
 * one their device stored (`readStored` in lib/theme.ts does the same). It also drops the retired interface-language key
 * (`bomesh.language`; the language now lives in the `bomesh.lang` cookie).
 */
export function appearanceBootScript(): string {
  return `(function(){try{var s=JSON.parse(localStorage.getItem(${JSON.stringify(APPEARANCE_STORAGE_KEY)})||"null")||{};var d=${JSON.stringify(DEFAULT_LOOK)};var l=s.look&&typeof s.look==="object"?s.look:{};if(l.theme===d.theme)l=d;for(var k in d)if(l[k]===undefined)l[k]=d[k];(${paintAppearance.toString()})(s.mode||${JSON.stringify(DEFAULT_MODE)},l,${JSON.stringify(PAINT_DATA)});localStorage.removeItem("bomesh.language");}catch(e){}})();`;
}

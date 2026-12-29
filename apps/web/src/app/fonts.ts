import { Be_Vietnam_Pro, Google_Sans_Flex, IBM_Plex_Sans, Inter, Manrope } from "next/font/google";
import localFont from "next/font/local";

/**
 * The appearance fonts (`FONTS` in lib/theme.ts), served from this app. Each one is a CSS variable on <html>
 * that the font stacks name, so its files download only once a stack uses it. The default (Hanken
 * Grotesk) is preloaded: a reload paints in it at once instead of swapping fonts after hydration. next/font needs every
 * option written as a literal.
 */
// The preview's file (assets/fonts, built by its build.sh; OFL 1.1) and its size-adjust: see the preview's tokens.css.
const hanken = localFont({ src: "./fonts/hanken-grotesk.woff2", weight: "100 900", variable: "--font-hanken", display: "swap", declarations: [{ prop: "size-adjust", value: "104%" }] });
const vietnam = Be_Vietnam_Pro({ subsets: ["latin", "vietnamese"], weight: ["400", "500", "600", "700"], variable: "--font-vietnam", display: "swap", preload: false });
// Next has no fallback metrics for Google Sans Flex: say so, instead of a warning on every compile.
const google = Google_Sans_Flex({ subsets: ["latin", "vietnamese"], axes: ["opsz"], variable: "--font-google", display: "swap", preload: false, adjustFontFallback: false });
const inter = Inter({ subsets: ["latin", "vietnamese"], variable: "--font-inter", display: "swap", preload: false });
const plex = IBM_Plex_Sans({ subsets: ["latin", "vietnamese"], variable: "--font-plex", display: "swap", preload: false });
const manrope = Manrope({ subsets: ["latin", "vietnamese"], variable: "--font-manrope", display: "swap", preload: false });

export const fontVariables = [hanken, vietnam, google, inter, plex, manrope].map((font) => font.variable).join(" ");

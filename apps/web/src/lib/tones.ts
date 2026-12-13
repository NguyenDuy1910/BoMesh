/**
 * Category colors: identity colors for kinds, never for status. Preview: `CATEGORY_TONES`, `categoryTone()`,
 * `categoryColor()`, `DOMAIN_COLORS` and `freeDomainColor()` in `core/ui.js`.
 */
import { libText } from "@/i18n/messages/lib";
import { textOf } from "@/lib/i18n";

import { hashOf } from "./format";

export const CATEGORY_TONES = ["blue", "violet", "teal", "amber", "pink", "green"] as const;

export type CategoryTone = (typeof CATEGORY_TONES)[number];

/** One of the six category tones (tokens.css `--tone-*`, class `tone-*`), for small sets such as roles or avatars. */
export const categoryTone = (key: string): CategoryTone => CATEGORY_TONES[hashOf(key) % CATEGORY_TONES.length];

/**
 * A stable color for one of many kinds (top concepts without a stored color): a hue hashed from `key`, skipping the red
 * band status owns, at the lightness and chroma of the category tones. Six tones are too few for dozens of domains.
 */
export const categoryColor = (key: string): string => `oklch(63% 0.15 ${45 + (hashOf(key) % 300)})`;

type DomainColorName = keyof (typeof libText)["vi"]["domainColor"];

/** A palette color; its name follows the interface language. */
function domainColor(hex: string, name: DomainColorName): { hex: string; label: string } {
  return {
    hex,
    get label() {
      return textOf(libText).domainColor[name];
    },
  };
}

/**
 * The colors people give top concepts (`Concept.color`, lowercase `#rrggbb`): twelve hues apart, mid-tone so their soft
 * tiles and tags read in light and dark, no status red. The label is the swatch's accessible name.
 */
export const DOMAIN_COLORS: readonly { hex: string; label: string }[] = [
  domainColor("#2f6fb5", "blue"),
  domainColor("#0e7c66", "emerald"),
  domainColor("#c2620f", "orange"),
  domainColor("#6b4fbf", "violet"),
  domainColor("#b4467a", "pink"),
  domainColor("#1f7a8c", "cyan"),
  domainColor("#4e6b2e", "olive"),
  domainColor("#a8790e", "amber"),
  domainColor("#4c51bf", "indigo"),
  domainColor("#9c3fa8", "plum"),
  domainColor("#8a5a3c", "brown"),
  domainColor("#4f5865", "slate"),
];

/** A new top concept's color: the first palette color no top concept of its scheme uses (`used`: their colors); the
 *  palette repeats once all are taken. */
export function freeDomainColor(used: readonly (string | undefined)[]): string {
  const taken = new Set(used.flatMap((c) => (c ? [c.toLowerCase()] : [])));
  return (DOMAIN_COLORS.find((c) => !taken.has(c.hex)) ?? DOMAIN_COLORS[used.length % DOMAIN_COLORS.length]).hex;
}

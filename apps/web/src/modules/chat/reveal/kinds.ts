/**
 * What each kind of answer content shows while it is being written, derived from its properties only
 * (conversation_loop.md "Answer reveal"; the preview's `chat-reveal.js` holds the same table).
 *
 * - readable and stable while unfinished → it streams by its natural unit, at an even pace;
 * - otherwise a placeholder of a fitting height holds its place until it closes;
 * - costly work runs once, after it closes; interactive parts stay disabled until it closes.
 *
 * A kind missing from the table takes {@link DEFAULT_KIND}, the safest policy. Nothing else in the reveal may branch
 * on a kind's name.
 */

/** Units from the largest to the smallest. */
export const GRAINS = ["line", "sentence", "clause", "word"] as const;
export type Grain = (typeof GRAINS)[number];

export interface KindProperties {
  /** Reads well while unfinished. */
  partial: boolean;
  /** What is on screen keeps its look and size as the rest arrives. */
  stable: boolean;
  cost: "cheap" | "costly";
  /** Has controls that would act on half of it. */
  interactive: boolean;
  /** Its natural unit when it streams. */
  grain?: Grain;
}

export const KINDS: Readonly<Record<string, KindProperties>> = {
  paragraph: { partial: true, stable: true, cost: "cheap", interactive: false, grain: "sentence" },
  heading: { partial: true, stable: true, cost: "cheap", interactive: false, grain: "line" },
  list: { partial: true, stable: true, cost: "cheap", interactive: false, grain: "sentence" },
  quote: { partial: true, stable: true, cost: "cheap", interactive: false, grain: "sentence" },
  alert: { partial: true, stable: true, cost: "cheap", interactive: false, grain: "sentence" },
  // Stable only because its column widths are fixed when its header appears.
  table: { partial: true, stable: true, cost: "cheap", interactive: false, grain: "line" },
  // Copy would copy half a block.
  code: { partial: true, stable: true, cost: "cheap", interactive: true, grain: "line" },
  rule: { partial: false, stable: true, cost: "cheap", interactive: false },
  // Half a formula is TeX, and it changes size when it renders.
  math: { partial: false, stable: false, cost: "costly", interactive: false },
};

/** Anything not classified: hold its place, show it once closed, run nothing costly early, enable nothing early. */
export const DEFAULT_KIND: KindProperties = { partial: false, stable: false, cost: "costly", interactive: true };

/** Fence languages that are a kind of their own (a diagram is not classified: it takes the default policy). */
export const FENCE_KINDS: Readonly<Record<string, string>> = { mermaid: "diagram", math: "math" };

export interface Policy {
  /** Streams by units; otherwise held until it closes. */
  stream: boolean;
  /** Index in {@link GRAINS} of its natural unit. */
  grain: number;
  /** Costly rendering waits until it closes. */
  enhance: boolean;
  /** Its controls stay disabled until it closes. */
  lock: boolean;
}

export function policyOf(kind: string, kinds: Readonly<Record<string, KindProperties>> = KINDS): Policy {
  const k = Object.hasOwn(kinds, kind) ? kinds[kind]! : DEFAULT_KIND;
  return { stream: k.partial && k.stable, grain: GRAINS.indexOf(k.grain ?? "line"), enhance: k.cost === "costly", lock: k.interactive };
}

/** Timing of the reveal (ms). Fades (160 ms, opacity only) may overlap neighbouring ones: they are in different places. */
export const T = {
  /** Waiting this long for the next natural boundary, a unit may end at a clause. */
  clause: 250,
  /** … and at a word (the screen never stands still for more than ~450 ms while text waits). */
  word: 400,
  /** At least this between two units. */
  gap: 90,
  /** Text received this long ago and not shown yet: show up to the last natural boundary at once. */
  lag: 600,
  /** Unit wrappers go this long after the last fade, once the answer ended. */
  settle: 200,
  /** The fade itself. */
  fade: 160,
  /** A token longer than this may show in parts rather than stall. */
  token: 24,
} as const;

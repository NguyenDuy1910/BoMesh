/**
 * Which part of a streaming answer is on screen (conversation_loop.md "Answer reveal"): the answer appears in units
 * that are ready — a sentence, a line, a table row, a closed formula — never token by token.
 *
 * - What is committed is a prefix of the text that means exactly what it shows: it never ends inside syntax
 *   (`units.ts` `safe`), so it is never removed, moved or re-styled as the rest arrives.
 * - What a block shows while it is written follows from its kind's properties (`kinds.ts`), never from its name: it
 *   streams by its natural unit, or a placeholder holds its place until it closes.
 * - The first unit shows as soon as there is one. When the next natural boundary is slow, a unit may end at a clause
 *   (after `T.clause`) and then at a word (after `T.word`), so the screen never stands still for long while text waits.
 * - When the stream ends, everything left shows at once (`now`: no fade).
 *
 * Pure (time is passed in), so it runs under `node --test`.
 */

import { KINDS, policyOf, T, type KindProperties, FENCE_KINDS } from "./kinds.ts";
import { blocksOf, candidates, graphemeCut, headLines, roleOf, safe, textStart, type Block, type Cut } from "./units.ts";

/** One committed unit: the text up to `end` shows from `t`; `now` shows at once, without a fade. */
export interface Unit {
  end: number;
  t: number;
  now: boolean;
}

/** A block held until it closes: its place, kept by a placeholder about `lines` lines tall. */
export interface Hold {
  at: number;
  lines: number;
}

export interface RevealOptions {
  kinds?: Readonly<Record<string, KindProperties>>;
  fenceKinds?: Readonly<Record<string, string>>;
}

type Action =
  | { kind: "unit" | "head" | "whole"; to: number }
  | { kind: "skip"; to: number }
  | { kind: "hold"; at: number; lines: number };

export class CommitEngine {
  text = "";
  /** The end of what is on screen. */
  pos = 0;
  units: Unit[] = [];
  hold: Hold | null = null;
  done = false;
  /** Unit wrappers are gone: the answer's DOM is the stored one. */
  settled = false;
  /** When the stream ended. */
  private endedAt = 0;
  private first = true;
  private waitSince: number | null = null;
  private lastCommit = -Infinity;
  /** `[length, when]` of every update not shown yet. */
  private arrivals: Array<[number, number]> = [];
  private readonly kinds: Readonly<Record<string, KindProperties>>;
  private readonly fenceKinds: Readonly<Record<string, string>>;

  constructor(options: RevealOptions = {}) {
    this.kinds = options.kinds ?? KINDS;
    this.fenceKinds = options.fenceKinds ?? FENCE_KINDS;
  }

  /** Text received so far. A text that does not extend what is shown (a regenerated answer) starts over. */
  push(text: string, now: number): void {
    if (this.done || text === this.text) return;
    if (!text.startsWith(this.text.slice(0, this.pos))) {
      this.pos = 0;
      this.units = [];
      this.hold = null;
      this.first = true;
      this.arrivals = [];
      this.waitSince = null;
    }
    this.text = text;
    this.arrivals.push([text.length, now]);
    if (this.waitSince == null && text.length > this.pos) this.waitSince = now;
  }

  /** The stream ended (completed, stopped or failed): everything left shows now. */
  finish(text: string, now: number): void {
    if (this.done) return;
    this.push(text, now);
    this.done = true;
    this.endedAt = now;
    this.hold = null;
    this.arrivals = [];
    if (this.text.length > this.pos) {
      this.pos = this.text.length;
      this.units.push({ end: this.pos, t: now, now: true });
    }
  }

  /** More is waiting to show. */
  get pending(): boolean {
    return !this.done && this.text.length > this.pos;
  }

  /** One frame of the reveal. Returns whether anything on screen changed. */
  step(now: number): boolean {
    if (!this.pending) return false;
    const blocks = blocksOf(this.text, false, this.fenceKinds);
    const before = this.pos;
    const held = this.hold;
    if (this.first || now - this.lastCommit >= T.gap) {
      const age = this.waitSince == null ? 0 : now - this.waitSince;
      const oldest = this.arrivals.find(([len]) => len > this.pos)?.[1];
      const finest = this.first || age >= T.word ? 3 : age >= T.clause ? 2 : -1;
      // Structure that shows nothing (a line break, a closing fence) never takes a beat.
      for (let guard = 0; guard < 64; guard += 1) {
        const a = this.next(blocks, finest, oldest != null && now - oldest >= T.lag);
        if (!a) break;
        this.apply(a, now, false);
        if (a.kind !== "skip") break;
      }
    }
    this.arrivals = this.arrivals.filter(([len]) => len > this.pos);
    return this.pos !== before || this.hold !== held;
  }

  /** Everything that may show now, at once (a hidden tab: nobody watches a fade). */
  drain(now: number): boolean {
    if (!this.pending) return false;
    const blocks = blocksOf(this.text, false, this.fenceKinds);
    const before = this.pos;
    const held = this.hold;
    for (let guard = 0; guard < 100_000; guard += 1) {
      const a = this.next(blocks, 3, true);
      if (!a || a.kind === "hold") {
        if (a) this.apply(a, now, true);
        break;
      }
      this.apply(a, now, true);
    }
    return this.pos !== before || this.hold !== held;
  }

  /**
   * Once the answer ended (`T.settle` later, so unwrapping never shares a frame with the end), the unit wrappers may
   * go — never while text inside the answer is selected (`selected`): removing them would drop the selection. Nothing
   * fades once the stream ended (`rv-ended`: a fade still running ends at once). Returns whether it settled now.
   */
  settle(now: number, selected: boolean): boolean {
    if (!this.done || this.settled || selected || now < this.settleAt()) return false;
    this.settled = true;
    return true;
  }

  /** When {@link settle} may succeed, if nothing is selected then. */
  settleAt(): number {
    return this.endedAt + T.settle;
  }

  private apply(a: Action, now: number, instant: boolean): void {
    if (a.kind === "hold") {
      this.hold ??= { at: a.at, lines: a.lines };
      this.lastCommit = now;
      return;
    }
    this.pos = a.to;
    if (a.kind === "skip") return;
    this.hold = null;
    this.units.push({ end: a.to, t: now, now: instant });
    this.first = false;
    this.lastCommit = now;
    this.waitSince = this.text.length > this.pos ? now : null;
  }

  /** The next thing to put on screen, or null to wait. */
  private next(blocks: readonly Block[], finest: number, catchUp: boolean): Action | null {
    const text = this.text;
    for (const b of blocks) {
      const pol = policyOf(b.kind, this.kinds);
      const lastLine = b.lines.at(-1)!;
      if (this.pos > lastLine.end) continue;
      if (!pol.stream) {
        if (b.closed) return { kind: "whole", to: Math.min(text.length, lastLine.end + 1) };
        return { kind: "hold", at: b.lines[0]!.start, lines: Math.max(1, b.lines.length - (b.fence ? 1 : 0)) };
      }
      for (let li = 0; li < b.lines.length; li += 1) {
        const L = b.lines[li]!;
        if (this.pos > L.end) continue;
        const role = roleOf(b, li, text);
        if (role === "head") {
          const last = b.lines[li + headLines(b) - 1];
          return last?.complete ? { kind: "head", to: Math.min(text.length, last.end + 1) } : null;
        }
        const end = Math.min(text.length, L.end + 1);
        if (role === "end") return L.complete ? { kind: "skip", to: end } : null;
        const cs = L.start + textStart(b, role, text.slice(L.start, L.end));
        const from = Math.max(this.pos, cs);
        if (from >= L.end) return L.complete ? { kind: "skip", to: end } : null;
        const seg = text.slice(from, L.end);
        const exact = role === "verbatim" || role === "row";
        const ok = (c: Cut) => exact || c.g === 0 || safe(text.slice(cs, from + c.at));
        // A line of code shows whole: the code of an open fence ends with a line break its last line does not have yet.
        const cuts = candidates(seg, role, L.complete).filter((c) => role !== "verbatim" || c.g === 0);
        const natural = cuts.filter((c) => c.g <= pol.grain);
        // The first natural boundary, or when far behind the last one; else, when the wait is long, the last finer one.
        let cut = (catchUp ? [...natural].reverse() : natural).find(ok)?.at ?? 0;
        if (!cut && finest >= 0) cut = [...cuts].reverse().find((c) => c.g <= finest && ok(c))?.at ?? 0;
        // After a long wait, inside a bold or italic run too (its text keeps its look as it grows).
        if (!cut && finest >= 3 && !exact) cut = [...cuts].reverse().find((c) => safe(text.slice(cs, from + c.at), true))?.at ?? 0;
        if (!cut && finest >= 3 && !exact) {
          const g = graphemeCut(seg);
          if (g && safe(text.slice(cs, from + g), true)) cut = g;
        }
        if (!cut) return null;
        // A whole line includes its line break, so the next line starts clean.
        return { kind: "unit", to: from + cut === L.end && L.complete ? end : from + cut };
      }
      if (!b.closed) return null;
    }
    return null;
  }
}

import type { Node as PMNode } from "prosemirror-model";

import { schema } from "./schema.ts";

/**
 * What changed between the blocks a person has and the blocks proposed for them, as places in the document: text that
 * goes, and what comes where. Blocks are paired by how much they share; two paragraphs that are the same text reworded
 * are compared word by word, so a small fix shows as a small fix. Pure.
 */

export type Change =
  /** `[from, to)` goes; `block`: whole blocks. */
  | { kind: "remove"; from: number; to: number; block: boolean }
  /** `nodes` come at `at`: inline content, or whole blocks. */
  | { kind: "insert"; at: number; nodes: readonly PMNode[]; block: boolean };

export interface Comparison {
  changes: Change[];
  /** How much of the text is another text now, 0 to 1. */
  ratio: number;
}

interface Token {
  key: string;
  /** Offsets in the block's content. */
  from: number;
  to: number;
  node: PMNode;
  blank: boolean;
}

const WORD = /[\p{L}\p{M}\p{N}]+|\s+|[^\p{L}\p{M}\p{N}\s]/gu;

const tokensRead = new WeakMap<PMNode, readonly Token[]>();
function tokensOf(block: PMNode): readonly Token[] {
  const known = tokensRead.get(block);
  if (known) return known;
  const tokens: Token[] = [];
  block.forEach((node, offset) => {
    const marks = node.marks.map((mark) => mark.type.name + JSON.stringify(mark.attrs)).join();
    if (!node.isText) return void tokens.push({ key: `${node.type.name}${JSON.stringify(node.attrs)}${marks}`, from: offset, to: offset + node.nodeSize, node, blank: false });
    for (const word of node.text!.matchAll(WORD)) tokens.push({ key: `${word[0]}\u0000${marks}`, from: offset + word.index, to: offset + word.index + word[0].length, node: node.cut(word.index, word.index + word[0].length), blank: !word[0].trim() });
  });
  tokensRead.set(block, tokens);
  return tokens;
}

/** Longest common run of two sequences: pairs of equal places, in order. Too long to compare: nothing is shared. */
const MAX_CELLS = 4_000_000;
function common(a: readonly string[], b: readonly string[]): [number, number][] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const pairs: [number, number][] = Array.from({ length: head }, (_, i) => [i, i]);
  if (x.length && y.length && x.length * y.length <= MAX_CELLS) {
    const width = y.length + 1;
    const table = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    for (let i = 0, j = 0; i < x.length && j < y.length; ) {
      if (x[i] === y[j]) pairs.push([head + i++, head + j++]);
      else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++;
      else j++;
    }
  }
  for (let i = tail; i > 0; i--) pairs.push([a.length - i, b.length - i]);
  return pairs;
}

const weight = (tokens: readonly Token[]) => tokens.reduce((sum, t) => sum + (t.blank ? 0 : t.to - t.from), 0);

/** How alike two blocks are, 0 to 1, by the words they share. */
function likeness(a: PMNode, b: PMNode): number {
  if (a.eq(b)) return 1;
  if (a.type !== b.type) return 0;
  if (!a.isTextblock) {
    const [x, y] = [a.textContent, b.textContent];
    if (!x && !y) return 0.5;
    const words = new Set(x.split(/\s+/));
    const other = y.split(/\s+/);
    return other.filter((w) => words.has(w)).length / Math.max(words.size, other.length, 1);
  }
  const [x, y] = [tokensOf(a), tokensOf(b)];
  const total = Math.max(weight(x), weight(y));
  if (!total) return 0.5;
  const left = new Map<string, number>();
  for (const t of x) if (!t.blank) left.set(t.key, (left.get(t.key) ?? 0) + 1);
  let shared = 0;
  for (const t of y) {
    const have = left.get(t.key) ?? 0;
    if (t.blank || !have) continue;
    left.set(t.key, have - 1);
    shared += t.to - t.from;
  }
  return shared / total;
}

/** Blocks that are the same block reworded, not two different ones. */
const PAIRED = 0.35;

function pair(a: readonly PMNode[], b: readonly PMNode[]): [number, number][] {
  const width = b.length + 1;
  const score = new Float64Array((a.length + 1) * width);
  const like = (i: number, j: number) => likeness(a[i]!, b[j]!);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) {
      const together = like(i, j);
      score[i * width + j] = Math.max(score[(i + 1) * width + j]!, score[i * width + j + 1]!, together >= PAIRED ? together + score[(i + 1) * width + j + 1]! : 0);
    }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const together = like(i, j);
    if (together >= PAIRED && score[i * width + j]! === together + score[(i + 1) * width + j + 1]!) pairs.push([i++, j++]);
    else if (score[(i + 1) * width + j]! >= score[i * width + j + 1]!) i++;
    else j++;
  }
  return pairs;
}

/** Blocks whose own children are compared one by one; anything else that differs is replaced whole. */
const NESTED = new Set([schema.nodes.bullet_list, schema.nodes.ordered_list, schema.nodes.list_item, schema.nodes.blockquote]);

export function compareBlocks(before: readonly PMNode[], after: readonly PMNode[], from: number): Comparison {
  const changes: Change[] = [];
  let moved = 0;
  let total = 0;
  const size = (node: PMNode) => node.textContent.replace(/\s+/g, "").length + 1;

  const words = (a: PMNode, b: PMNode, start: number) => {
    const [x, y] = [tokensOf(a), tokensOf(b)];
    total += Math.max(weight(x), weight(y));
    const same = common(x.map((t) => t.key), y.map((t) => t.key));
    // A blank or a sign left standing between two changes would make confetti of a reworded sentence.
    const kept = same.filter(([i, j], k) => {
      const token = x[i]!;
      if (/[\p{L}\p{N}]/u.test(token.key.split("\u0000")[0]!) || !token.node.isText) return true;
      const [pi, pj] = same[k - 1] ?? [-1, -1];
      const [ni, nj] = same[k + 1] ?? [x.length, y.length];
      const alone = (pi !== i - 1 || pj !== j - 1) && (ni !== i + 1 || nj !== j + 1);
      return !alone;
    });
    let i = 0;
    let j = 0;
    for (const [ni, nj] of [...kept, [x.length, y.length] as [number, number]]) {
      const out = x.slice(i, ni);
      const come = y.slice(j, nj);
      moved += Math.max(weight(out), weight(come));
      if (out.length) changes.push({ kind: "remove", from: start + out[0]!.from, to: start + out[out.length - 1]!.to, block: false });
      if (come.length) changes.push({ kind: "insert", at: start + (out.length ? out[out.length - 1]!.to : ni < x.length ? x[ni]!.from : a.content.size), nodes: come.map((t) => t.node), block: false });
      i = ni + 1;
      j = nj + 1;
    }
  };

  const walk = (a: readonly PMNode[], b: readonly PMNode[], start: number) => {
    const places: number[] = [];
    let at = start;
    for (const node of a) {
      places.push(at);
      at += node.nodeSize;
    }
    let i = 0;
    let j = 0;
    for (const [ni, nj] of [...pair(a, b), [a.length, b.length] as [number, number]]) {
      const come = b.slice(j, nj);
      for (let k = i; k < ni; k++) {
        changes.push({ kind: "remove", from: places[k]!, to: places[k]! + a[k]!.nodeSize, block: true });
        moved += size(a[k]!);
        total += size(a[k]!);
      }
      if (come.length) {
        changes.push({ kind: "insert", at: ni < a.length ? places[ni]! : at, nodes: come, block: true });
        const added = come.reduce((sum, node) => sum + size(node), 0);
        moved += added;
        total += added;
      }
      if (ni < a.length && nj < b.length) {
        const [x, y] = [a[ni]!, b[nj]!];
        if (x.eq(y)) total += size(x);
        else if (x.isTextblock && !x.type.spec.code && x.sameMarkup(y)) words(x, y, places[ni]! + 1);
        else if (NESTED.has(x.type) && x.sameMarkup(y)) walk(children(x), children(y), places[ni]! + 1);
        else {
          changes.push({ kind: "remove", from: places[ni]!, to: places[ni]! + x.nodeSize, block: true }, { kind: "insert", at: places[ni]! + x.nodeSize, nodes: [y], block: true });
          moved += size(x) * (1 - likeness(x, y));
          total += size(x);
        }
      }
      i = ni + 1;
      j = nj + 1;
    }
  };
  walk(before, after, from);
  return { changes, ratio: total ? Math.min(1, moved / total) : before.length || after.length ? 1 : 0 };
}

function children(node: PMNode): PMNode[] {
  const out: PMNode[] = [];
  node.forEach((child) => void out.push(child));
  return out;
}

/** Part of one paragraph reworded: `before` and `after` are its inline content, `from` where it starts. */
export function compareInline(before: readonly PMNode[], after: readonly PMNode[], from: number): Comparison {
  const p = schema.nodes.paragraph;
  return before.length ? compareWords(p.create(null, before), p.create(null, after), from) : { changes: [{ kind: "insert", at: from, nodes: after, block: false }], ratio: 1 };
}

function compareWords(a: PMNode, b: PMNode, from: number): Comparison {
  // The two are the same sentence by definition: compared by words however little they share.
  const shift = from - 1;
  const { changes, ratio } = compareBlocks([a], [b], 0);
  if (!changes.some((change) => change.block)) return { changes: changes.map((c) => (c.kind === "remove" ? { ...c, from: c.from + shift, to: c.to + shift } : { ...c, at: c.at + shift })), ratio };
  return { changes: [{ kind: "remove", from, to: from + a.content.size, block: false }, { kind: "insert", at: from + a.content.size, nodes: children(b), block: false }], ratio: 1 };
}

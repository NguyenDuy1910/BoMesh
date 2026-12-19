import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import "./support/register-aliases.mjs";

import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { parseTree, prepared, Segments, wrapUnits } = await import("../src/modules/chat/markdown-blocks.ts");
const { CommitEngine } = await import("../src/modules/chat/reveal/commit.ts");
const { DEFAULT_KIND, KINDS, policyOf, T } = await import("../src/modules/chat/reveal/kinds.ts");
const { crossReferencesOf, segmentMarkdown } = await import("../src/modules/chat/streaming-markdown.ts");
type HastNode = import("../src/modules/chat/markdown-blocks.ts").HastNode;
type CommitEngine = import("../src/modules/chat/reveal/commit.ts").CommitEngine;

/* The reveal's invariants (conversation_loop.md "Answer reveal") over real answers streamed in random chunks at
   random times. Nothing here knows a kind's name: what a kind does comes from its properties. */

const ANSWERS: string[] = JSON.parse(readFileSync(new URL("./fixtures/chat-answers.json", import.meta.url), "utf8"));
const SAMPLES = [
  ...ANSWERS,
  "Một **câu có chữ đậm** và `mã` cùng [một liên kết](https://example.com/a) [1]. Rồi câu thứ hai, có dấu phẩy; và chấm phẩy.\n\n> [!WARNING]\n> Cảnh báo quan trọng, đọc kỹ.\n\n1. Mục một\n2. Mục hai với $x^2$ ở giữa\n\n---\n\n$$\n\\frac{a}{b}\n$$\n\nCuối.",
  "Tiếng Việt viết rời: Vie\u0302\u0301t Nam, ca\u0300 phê 😀👍🏽 và https://www.example.com/rat/dai/khong/co/khoang/trang/nao/ca.\n\nThoát ký tự: \\*không đậm\\* và \\[không phải liên kết\\].",
];

/** mulberry32: a seeded PRNG, so every failure replays. */
function prng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Chunking = (text: string, random: () => number) => string[];
const CHUNKINGS: Record<string, Chunking> = {
  "one character": (text) => [...text].flatMap((c) => (c.length > 1 ? [c[0]!, c.slice(1)] : [c])),
  "random small": (text, random) => cut(text, () => 1 + Math.floor(random() * 6)),
  "random large": (text, random) => cut(text, () => 20 + Math.floor(random() * 200)),
  "all at once": (text) => [text],
};
function cut(text: string, size: () => number): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length; ) {
    const n = size();
    out.push(text.slice(at, at + n));
    at += n;
  }
  return out;
}

interface Step {
  t: number;
  received: string;
  pos: number;
  hold: boolean;
}

/** Stream `chunks` into an engine at random times up to `pace` ms apart, one frame every 16 ms; `stopAt`: the stream
 *  ends there. */
function simulate(chunks: string[], random: () => number, stopAt = chunks.length, engine = new CommitEngine(), pace = 120): { steps: Step[]; engine: CommitEngine; received: string } {
  const steps: Step[] = [];
  let received = "";
  let t = 0;
  let next = 0;
  let due = 0;
  for (let guard = 0; guard < 200_000; guard += 1) {
    while (next < stopAt && due <= t) {
      received += chunks[next++]!;
      engine.push(received, t);
      due = t + random() * pace;
    }
    engine.step(t);
    steps.push({ t, received, pos: engine.pos, hold: !!engine.hold });
    if (next >= stopAt && !engine.pending) break;
    // A stream that ends while text waits: the end shows what is left.
    if (next >= stopAt && t - due > 2000) break;
    t += 16;
  }
  engine.finish(received, t);
  steps.push({ t, received, pos: engine.pos, hold: false });
  return { steps, engine, received };
}

const html = (text: string, open: boolean) => renderToStaticMarkup(createElement(Fragment, null, createElement(Segments, { segments: segmentMarkdown(text, open), open, refs: crossReferencesOf(text), reveal: true })));
const visible = (markup: string) =>
  markup
    .replace(/<annotation[^>]*>.*?<\/annotation>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

test("a kind's policy comes from its properties; an unclassified kind takes the safest one", () => {
  const unknown = policyOf("an-unregistered-kind");
  assert.deepEqual(unknown, { stream: false, grain: 0, enhance: true, lock: true });
  assert.deepEqual(policyOf("anything", { anything: DEFAULT_KIND }), unknown);
  for (const [kind, props] of Object.entries(KINDS)) {
    const p = policyOf(kind);
    assert.equal(p.stream, props.partial && props.stable, kind);
    assert.equal(p.lock, props.interactive, kind);
    assert.equal(p.enhance, props.cost === "costly", kind);
  }
});

test("at every step what shows means what it says, stays, and is the start of the final answer", () => {
  let seed = 1;
  for (const sample of SAMPLES) {
    const finalText = visible(html(sample, false));
    for (const [name, chunking] of [...Object.entries(CHUNKINGS), ["random small, slow", CHUNKINGS["random small"]!] as const]) {
      const random = prng(seed++);
      const { steps, engine } = simulate(chunking(sample, random), random, undefined, undefined, name.endsWith("slow") ? 700 : 120);
      let last = 0;
      const seen = new Set<number>();
      for (const s of steps) {
        const where = `${name} (seed ${seed - 1}) at ${s.pos}/${sample.length}`;
        assert.ok(s.pos >= last, `${where}: nothing on screen goes away`);
        assert.ok(s.pos <= s.received.length, where);
        last = s.pos;
        if (seen.has(s.pos)) continue;
        seen.add(s.pos);
        const prefix = sample.slice(0, s.pos);
        // I1: shown while written exactly as the same text reads once final (no repair of half-written syntax) — but
        // for a bold or italic run shown before it closes after a long wait, whose text keeps its look as it grows.
        const line = prefix.slice(prefix.lastIndexOf("\n") + 1);
        const openEmphasis = (line.match(/\*\*/g) ?? []).length % 2 === 1 || (line.replace(/\*\*/g, "").match(/(?<=\S)\*|\*(?=\S)/g) ?? []).length % 2 === 1;
        // Controls of an unfinished block stay locked while it is written: the one difference allowed.
        const unlocked = (markup: string) => markup.replace(/ disabled=""| aria-disabled="true"/g, "");
        if (!openEmphasis) assert.equal(unlocked(html(prefix, true)), html(prefix, false), `${where}: shows half-written syntax`);
        // I2: what shows is the start of the final answer, in place.
        assert.ok(finalText.startsWith(visible(html(prefix, true))), `${where}: changes what was shown`);
      }
      // I5: the end shows everything at once, without a fade.
      assert.equal(engine.pos, sample.length);
      const end = engine.units.at(-1);
      if (end && end.end === sample.length && steps.at(-2)!.pos < sample.length) assert.equal(end.now, true);
      // Units only grow, and never end inside the text twice.
      engine.units.forEach((u, i) => assert.ok(i === 0 || u.end > engine.units[i - 1]!.end));
    }
  }
});

test("the first unit shows at once and the screen never stands still for long while words wait", () => {
  const plain = ANSWERS.find((a) => !/[`$|#>*\\]/.test(a.replace(/\*\*[^*]+\*\*/g, ""))) ?? ANSWERS.at(-1)!;
  for (let seed = 100; seed < 120; seed += 1) {
    const random = prng(seed);
    const { steps } = simulate(CHUNKINGS["random small"]!(plain, random), random);
    const firstText = steps.find((s) => /\S\s/.test(s.received));
    const firstShown = steps.find((s) => s.pos > 0);
    // I3: the first frame that can show a word shows it.
    assert.ok(firstShown && firstText && firstShown.t - firstText.t <= 16, `seed ${seed}: first unit late`);
    // I4: while text with a word boundary waits, a unit comes within T.word plus a frame.
    let since = firstShown!.t;
    for (let i = 1; i < steps.length; i += 1) {
      const s = steps[i]!;
      if (s.pos > steps[i - 1]!.pos) since = s.t;
      const waiting = /\s\S*\s/.test(s.received.slice(s.pos)) || /\S\s/.test(s.received.slice(s.pos));
      if (waiting) assert.ok(s.t - since <= T.word + T.gap + 32, `seed ${seed}: stood still ${s.t - since} ms at ${s.pos}`);
      else since = s.t;
    }
  }
});

test("a block of an unclassified kind is held whole: a placeholder keeps its place until it closes", () => {
  const text = "Mở đầu đoạn văn.\n\n```fakelang\ndòng một\ndòng hai\n```\n\nĐoạn sau.";
  const start = text.indexOf("```");
  const after = text.indexOf("Đoạn sau");
  for (const fenceKinds of [{ fakelang: "a-kind-nobody-classified" }]) {
    const random = prng(7);
    const { steps } = simulate(CHUNKINGS["one character"]!(text, random), random, undefined, new CommitEngine({ fenceKinds }));
    const closed = text.indexOf("```\n", start + 3) + 4;
    for (const s of steps) {
      if (s.received.length < closed) assert.ok(s.pos <= start, `committed ${s.pos} inside an unclosed unclassified block`);
    }
    assert.ok(steps.some((s) => s.hold), "a placeholder held its place");
    // Once closed it shows whole, in one unit.
    const whole = steps.find((s) => s.pos > start);
    assert.ok(whole && whole.pos >= closed - 1 && whole.pos <= after, `shown in part: ${whole?.pos}`);
  }
});

test("a stream stopped anywhere — inside a grapheme, an escape, a formula — shows exactly what arrived", () => {
  for (const sample of SAMPLES) {
    for (let seed = 200; seed < 206; seed += 1) {
      const random = prng(seed);
      const chunks = CHUNKINGS["random small"]!(sample, random);
      const stopAt = 1 + Math.floor(random() * (chunks.length - 1));
      const { engine, received } = simulate(chunks, random, stopAt);
      assert.equal(engine.pos, received.length);
      assert.equal(engine.hold, null);
    }
  }
});

test("unit wrappers never wrap twice, keep their place as the piece grows, and leave the stored DOM when removed", () => {
  const strip = (node: HastNode): HastNode[] => {
    const children = (node.children ?? []).flatMap((c) => (c.type === "element" && c.tagName === "span" && (c.properties?.className as string[] | undefined)?.includes("rv-u") ? (c.children ?? []).flatMap(strip) : [strip(c)[0]!]));
    const merged: HastNode[] = [];
    for (const c of children) {
      const prev = merged.at(-1);
      if (c.type === "text" && prev?.type === "text") merged[merged.length - 1] = { type: "text", value: (prev.value ?? "") + (c.value ?? "") };
      else merged.push(c);
    }
    const { position: _p, ...rest } = node as HastNode & { position?: unknown };
    return [{ ...rest, ...(node.children ? { children: merged } : {}) }];
  };
  const length = (n: HastNode): number => (n.type === "text" ? (n.value ?? "").length : (n.children ?? []).reduce((s, c) => s + length(c), 0));
  /** Each wrapper by its React key path (tag and index among same-tag siblings), with its text. */
  const wrappers = (node: HastNode, path = "", out = new Map<string, string>(), inWrapper = false): Map<string, string> => {
    const counts = new Map<string, number>();
    for (const c of node.children ?? []) {
      if (c.type !== "element") continue;
      const n = counts.get(c.tagName!) ?? 0;
      counts.set(c.tagName!, n + 1);
      const key = `${path}/${c.tagName}-${n}`;
      const wrapper = (c.properties?.className as string[] | undefined)?.includes("rv-u");
      if (wrapper) {
        assert.ok(!inWrapper, `${key}: a wrapper inside a wrapper`);
        out.set(key, text(c));
      }
      wrappers(c, key, out, inWrapper || !!wrapper);
    }
    return out;
  };
  const text = (n: HastNode): string => (n.type === "text" ? (n.value ?? "") : (n.children ?? []).map(text).join(""));

  let seed = 300;
  for (const sample of SAMPLES) {
   for (const pace of [120, 700]) {
    const random = prng(seed++);
    const { engine } = simulate(CHUNKINGS["random small"]!(sample, random), random, undefined, undefined, pace);
    // The pieces of the answer as each unit left them; each md piece followed while it grows.
    const ends = new Map<number, number[]>();
    const before = new Map<number, Map<string, string>>();
    for (const unit of engine.units) {
      const segments = segmentMarkdown(sample.slice(0, unit.end), true);
      segments.forEach((segment, i) => {
        if (segment.kind !== "md" || /\$|\\\[/.test(segment.source)) return;
        const tree = parseTree(prepared(segment.source, i === segments.length - 1), "block");
        const own = ends.get(i) ?? [];
        if (length(tree) > (own.at(-1) ?? 0)) own.push(length(tree));
        ends.set(i, own);
        const wrapped = wrapUnits(tree, own);
        assert.deepEqual(strip(wrapped), strip(tree), `piece ${i}: removing the wrappers leaves the stored DOM`);
        const now = wrappers(wrapped);
        for (const [key, was] of before.get(i) ?? []) {
          assert.ok(now.has(key), `piece ${i}: the wrapper ${key} ("${was}") was remounted`);
          assert.equal(now.get(key)!.trimEnd(), was.trimEnd(), `piece ${i}: the wrapper ${key} changed its text`);
        }
        before.set(i, now);
      });
    }
   }
  }
});

test("wrappers are removed only after the end, and never while text in the answer is selected", () => {
  const engine = new CommitEngine();
  engine.push("Câu một. Câu hai. ", 0);
  engine.step(0);
  engine.step(T.gap);
  engine.finish("Câu một. Câu hai. Câu ba.", 200);
  assert.equal(engine.pos, "Câu một. Câu hai. Câu ba.".length, "the end shows everything at once");
  assert.equal(engine.units.at(-1)!.now, true, "without a fade");
  assert.equal(engine.settle(201, false), false, "unwrapping never shares a frame with the end");
  const at = engine.settleAt();
  assert.equal(engine.settle(at, true), false, "a selection inside keeps the wrappers");
  assert.equal(engine.settle(at + 1000, true), false, "for as long as it lasts");
  assert.equal(engine.settled, false);
  assert.equal(engine.settle(at + 1000, false), true, "and they go once it is cleared");
  assert.equal(engine.settled, true);
});

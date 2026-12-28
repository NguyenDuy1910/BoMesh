(() => {
'use strict';
/* Answer reveal: an answer appears in units that are ready — a sentence, a line, a table row, a closed formula —
   never token by token, and each unit fades in once (conversation_loop.md "Answer reveal"; the web client implements
   the same model).

   - Committed (on screen) content is never removed, moved, re-styled or animated again.
   - What a kind of content shows while it is being written follows from its properties (KINDS), never from its name:
     readable and stable while unfinished → it streams by its natural unit, at an even pace; otherwise a placeholder of
     a fitting height (aria-busy) holds its place until it closes; costly work runs once, after it closes; interactive
     parts stay disabled until it closes. A kind missing from KINDS takes the safest policy (DEFAULT_KIND).
   - The first unit shows as soon as there is one. When the next boundary is slow, the unit steps down (its natural
     unit → clause after 250 ms → word after 400 ms), so the screen never stands still for more than ~450 ms while
     text waits.
   - When the stream ends, whatever is left shows at once, without a fade. A stored answer renders through the same
     path at once, so a streamed answer ends as exactly the stored one. */

/** Thresholds (ms). Fades (160 ms, opacity only) may overlap neighbouring ones: they are in different places. */
const T = { clause: 250, word: 400, gap: 90, lag: 600, settle: 200, token: 24 };
/** Units from the largest to the smallest. */
const GRAINS = ['line', 'sentence', 'clause', 'word'];

/** Properties of each kind of content. Policy is derived from these only (policyOf). */
const KINDS = {
  paragraph: { partial: true, stable: true, cost: 'cheap', interactive: false, grain: 'sentence' },
  heading: { partial: true, stable: true, cost: 'cheap', interactive: false, grain: 'line' },
  list: { partial: true, stable: true, cost: 'cheap', interactive: false, grain: 'sentence' },
  quote: { partial: true, stable: true, cost: 'cheap', interactive: false, grain: 'sentence' },
  alert: { partial: true, stable: true, cost: 'cheap', interactive: false, grain: 'sentence' },
  // Stable only because its column widths are fixed when its header appears.
  table: { partial: true, stable: true, cost: 'cheap', interactive: false, grain: 'line' },
  // Copy would copy half a block.
  code: { partial: true, stable: true, cost: 'cheap', interactive: true, grain: 'line' },
  rule: { partial: false, stable: true, cost: 'cheap', interactive: false },
  // Half a formula is TeX, and it changes size when it renders.
  math: { partial: false, stable: false, cost: 'costly', interactive: false },
};
/** Anything not classified: hold its place, show it once closed, run nothing costly early, enable nothing early. */
const DEFAULT_KIND = { partial: false, stable: false, cost: 'costly', interactive: true };
/** Fence languages that are their own kind (a diagram is not classified: it gets the default policy). */
const FENCE_KIND = { mermaid: 'diagram' };

function policyOf(kind) {
  const k = KINDS[kind] || DEFAULT_KIND;
  return { stream: k.partial && k.stable, grain: GRAINS.indexOf(k.grain || 'line'), enhance: k.cost === 'costly', lock: k.interactive };
}

/* ═══════════════ Syntax: blocks and lines ═══════════════
   The chat dialect: no setext headings (a `---` under text is a rule), a list's looseness is each item's own,
   footnotes and reference links are not part of it. A line whose kind is not known yet (`1`, `-`, `$$` alone and
   unfinished) does not exist yet: nothing of it is committed. */
const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)\s*$/;
function kindOfLine(line) {
  const t = line.trimStart();
  let m;
  if ((m = FENCE.exec(line))) return { kind: FENCE_KIND[m[2].toLowerCase()] || 'code', fence: m[1], lang: m[2] };
  if (/^\$\$\s*$/.test(t)) return { kind: 'math', fence: '$$' };
  if ((m = /^(#{1,6})\s/.exec(t))) return { kind: 'heading', level: m[1].length };
  if ((m = /^>\s?\[!(note|tip|important|warning|caution)\]\s*$/i.exec(t))) return { kind: 'alert', type: m[1].toLowerCase() };
  if (t.startsWith('>')) return { kind: 'quote' };
  if (t.startsWith('|')) return { kind: 'table' };
  if ((m = /^([-*+]|\d{1,9}[.)])\s/.exec(t))) return { kind: 'list', ordered: /\d/.test(m[1]) };
  if (/^([-*_])(\s*\1){2,}\s*$/.test(t)) return { kind: 'rule' };
  return { kind: 'paragraph' };
}
const known = (line, complete) => complete || (line.trimStart().length >= 4 && !/^([-*_$`~])\1*$/.test(line.trim()));
const isDelimiter = line => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);
const closes = (b, line) => (b.fence === '$$' ? line.trim() === '$$' : line.trim().startsWith(b.fence) && /^\s*[`~]+\s*$/.test(line));
function continues(b, k, line) {
  if (b.kind === 'paragraph') return k.kind === 'paragraph';
  if (b.kind === 'list') return (k.kind === 'list' && k.ordered === b.ordered) || /^\s+\S/.test(line);
  if (b.kind === 'quote' || b.kind === 'alert') return k.kind === 'quote';
  if (b.kind === 'table') return k.kind === 'table';
  return false;
}

/** The text as blocks: kind, lines (`start`, `end` before the newline, `complete`), `closed` once nothing can join it. */
function blocksOf(text, done) {
  const blocks = [];
  let cur = null, at = 0;
  const end = () => { if (cur) { cur.closed = true; blocks.push(cur); cur = null; } };
  while (at < text.length) {
    let nl = text.indexOf('\n', at);
    const complete = nl >= 0 || done;
    if (nl < 0) nl = text.length;
    const line = text.slice(at, nl), L = { start: at, end: nl, complete };
    if (cur?.fence) {
      cur.lines.push(L);
      if (complete && closes(cur, line)) { L.closer = true; end(); }
      at = nl + 1; continue;
    }
    if (!line.trim()) { if (complete) end(); at = nl + 1; continue; }
    if (!known(line, complete)) break;
    const k = kindOfLine(line);
    if (cur && continues(cur, k, line)) cur.lines.push(L);
    else { end(); cur = { ...k, lines: [L], closed: false }; }
    if (cur.kind === 'heading' || cur.kind === 'rule') { if (complete) end(); }
    at = nl + 1;
  }
  if (cur) { if (done) cur.closed = true; blocks.push(cur); }
  // A table needs its delimiter row: until it arrives it is not one; if another row comes instead, it is text.
  for (const b of blocks) if (b.kind === 'table' && b.lines[1]?.complete && !isDelimiter(text.slice(b.lines[1].start, b.lines[1].end))) b.kind = 'paragraph';
  return blocks;
}

/** What a line is to its block: `head` (structure that appears whole), `end` (a closing fence), `item` (a new list
 *  item), `row` (a table row), `verbatim` (code) or `text`. */
function roleOf(b, li, text) {
  const L = b.lines[li], line = text.slice(L.start, L.end);
  if (b.fence) return li === 0 ? 'head' : L.closer ? 'end' : 'verbatim';
  if (b.kind === 'table') return li < 2 ? 'head' : 'row';
  if (b.kind === 'alert') return li === 0 ? 'head' : 'text';
  if (b.kind === 'list') return /^\s*([-*+]|\d{1,9}[.)])\s/.test(line) ? 'item' : 'text';
  return 'text';
}
const HEAD_LINES = { table: 2 };
const TEXT_START = { heading: /^\s*#{1,6}\s+/, quote: /^\s*>\s?/, alert: /^\s*>\s?/, item: /^\s*([-*+]|\d{1,9}[.)])\s+/ };
function textStart(b, role, line) {
  if (role === 'verbatim' || role === 'row') return 0;
  const m = (TEXT_START[role] || TEXT_START[b.kind] || /^\s*/).exec(line);
  return m ? m[0].length : 0;
}

/* ═══════════════ Units ═══════════════ */
const graphemes = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('vi', { granularity: 'grapheme' }) : null;

/** Where `seg` (text of one line, from what is committed) may be cut, with the grain of each cut. */
function candidates(seg, role, lineEnds) {
  const out = new Map();
  const add = (at, g) => { if (at > 0 && at <= seg.length && !(out.get(at) <= g)) out.set(at, g); };
  if (role === 'row') {
    // A row grows by whole cells, never half a cell.
    for (let i = seg.indexOf('|', 1); i > 0; i = seg.indexOf('|', i + 1)) if (seg[i - 1] !== '\\') add(i + 1, 2);
  } else {
    if (role !== 'verbatim') {
      for (const m of seg.matchAll(/[.!?…:]+(?=\s)\s*/g)) add(m.index + m[0].length, 1);
      for (const m of seg.matchAll(/[,;]+(?=\s)\s*/g)) add(m.index + m[0].length, 2);
    }
    for (const m of seg.matchAll(/\s+/g)) add(m.index + m[0].length, 3);
  }
  if (lineEnds) add(seg.length, 0);
  return [...out].map(([at, g]) => ({ at, g })).sort((a, b) => a.at - b.at);
}

/** No inline construct is open at the end of `s` (bold, italics, code, a bracket, a link target, display math). */
function safe(s) {
  const bold = (s.match(/\*\*/g) || []).length;
  if (bold % 2 || (s.replace(/\*\*/g, '').match(/\*(?=\S)|(?<=\S)\*/g) || []).length % 2) return false;
  if ((s.match(/`/g) || []).length % 2 || (s.match(/\$\$/g) || []).length % 2) return false;
  let depth = 0;
  for (const ch of s) depth += ch === '[' ? 1 : ch === ']' ? -1 : 0;
  return depth === 0 && !/\]\([^)]*$/.test(s) && !/\]$/.test(s);
}

/** A cut inside one token longer than `T.token`: before its last grapheme cluster (which may still grow). */
function graphemeCut(seg) {
  const token = /\S+$/.exec(seg)?.[0] || '';
  if (token.length <= T.token || !graphemes) return 0;
  let last = 0;
  for (const g of graphemes.segment(seg)) if (g.index > 0) last = g.index;
  return last;
}

/* ═══════════════ DOM ═══════════════ */
function h(tag, attrs, children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) el.setAttribute(k, v === true ? '' : v);
  for (const c of [].concat(children || [])) el.append(c);
  return el;
}
const say = s => (typeof tr === 'function' && tr(s)) || s;
const ALERT_TITLE = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };
const ALERT_ICON = { note: 'info', tip: 'lightbulb', important: 'info', warning: 'alert', caution: 'alert' };

/** A table's column widths, fixed when its header appears and decided by the header alone (so a stored table has the
 *  same widths): the label column by its header, the value columns share the rest. */
function columnWidths(header) {
  if (header.length < 2) return [100];
  const first = Math.min(35, Math.max(18, Math.round(header[0].length * 2.2)));
  return [first, ...Array(header.length - 1).fill(+((100 - first) / (header.length - 1)).toFixed(2))];
}
const cellsOf = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim());

/** A block's frame, the moment it appears; its text goes into `textOf(frame)` as it commits. */
const FRAME = {
  paragraph: () => h('p'),
  heading: b => h(b.level <= 2 ? 'h3' : 'h4'),
  list: b => h(b.ordered ? 'ol' : 'ul'),
  quote: () => h('blockquote', null, h('p')),
  alert: b => h('div', { class: `chat-callout chat-callout--${b.type}`, role: 'note' }, [h('div', { class: 'chat-callout__title' }, [iconEl(ALERT_ICON[b.type]), say(ALERT_TITLE[b.type])]), h('p')]),
  table: (b, text, inline) => {
    const header = cellsOf(text.slice(b.lines[0].start, b.lines[0].end));
    const widths = columnWidths(header);
    return h('div', { class: 'chat-table is-fixed' }, h('table', null, [
      h('colgroup', null, widths.map(w => h('col', { style: `width:${w}%` }))),
      h('thead', null, h('tr', null, header.map(c => cell('th', c, inline)))),
      h('tbody'),
    ]));
  },
  code: b => h('div', { class: 'chat-code' }, [
    h('div', { class: 'chat-code__head' }, [h('span', { class: 'chat-code__lang' }, b.lang || say('Code')),
      h('button', { type: 'button', class: 'chat-code__copy', 'data-act': 'chat-code-copy', 'data-lock': '', disabled: true, 'aria-disabled': 'true' }, [iconEl('copy'), say('Copy')])]),
    h('pre', null, h('code')),
  ]),
};
function iconEl(name) { const t = document.createElement('template'); t.innerHTML = typeof ic === 'function' ? ic(name, 'i-sm') : ''; return t.content; }
function cell(tag, text, inline) { const c = h(tag); c.innerHTML = inline(text); return c; }
const TEXT_OF = { quote: f => f.querySelector('p'), alert: f => f.querySelector('p'), code: f => f.querySelector('code'), table: f => f.querySelector('tbody') };

/** A held block once closed: formula, rule; anything else shows its source as written. */
const WHOLE = {
  math: (lines) => { const box = h('div', { class: 'chat-math', role: 'math', 'aria-label': lines.join(' ') }); box.innerHTML = formula(lines.join(' ')); return box; },
  rule: () => h('hr'),
};
const verbatim = lines => h('pre', { class: 'chat-verbatim' }, h('code', null, lines.join('\n')));
/** The preview's stand-in for KaTeX: superscripts, subscripts and a few operators. */
function formula(tex) {
  return esc(tex).replace(/\^\{([^}]*)\}/g, '<sup>$1</sup>').replace(/\^(\w)/g, '<sup>$1</sup>').replace(/_\{([^}]*)\}/g, '<sub>$1</sub>')
    .replace(/\\times/g, '×').replace(/\\cdot/g, '·').replace(/ - /g, ' − ').replace(/\\quad/g, '  ').replace(/\\text\{([^}]*)\}/g, '$1');
}
/** A held block's place while it is written: about as tall as it will be, busy, with a quiet sign of progress. */
function placeholder(b) {
  const lines = Math.max(1, b.lines.length - (b.fence ? 1 : 0));
  return h('div', { class: 'rv-hold', 'aria-busy': 'true', style: `height:${b.kind === 'rule' ? 17 : Math.max(44, lines * 28 + 16)}px` }, h('span', { class: 'rv-hold__label' }, say('Writing…')));
}

/* ═══════════════ The reveal ═══════════════ */
class Reveal {
  constructor({ className = 'chat-answer', inline = esc, onDone = null } = {}) {
    this.inline = inline; this.onDone = onDone;
    this.root = h('div', { class: className, 'aria-busy': 'true' });
    this.text = ''; this.pos = 0; this.done = false; this.first = true;
    this.waitSince = null; this.lastCommit = -Infinity; this.arrivals = [];
    this.dom = [];    // per block: { el, frame, text, line, last, unlocked, settled }
    this.raf = 0;
  }
  push(text) {
    if (this.done || text === this.text) return;
    const now = performance.now();
    this.text = text;
    this.arrivals.push([text.length, now]);
    if (this.waitSince == null && text.length > this.pos) this.waitSince = now;
    this.schedule();
  }
  /** The stream ended (completed, stopped or failed): everything left shows now. */
  finish(text = this.text) {
    if (this.done) return;
    this.text = text; this.done = true;
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.flush(blocksOf(this.text, true));
  }
  schedule() { if (!this.raf && !this.done) this.raf = requestAnimationFrame(() => { this.raf = 0; this.step(performance.now()); }); }

  step(now) {
    const blocks = blocksOf(this.text, false);
    if (this.first || now - this.lastCommit >= T.gap) {
      const age = this.waitSince == null ? 0 : now - this.waitSince;
      const oldest = this.arrivals.find(([len]) => len > this.pos)?.[1];
      const finest = this.first ? 3 : age >= T.word ? 3 : age >= T.clause ? 2 : -1;
      // Structure that shows nothing (a newline, a closing fence) never takes a beat.
      for (let guard = 0; guard < 64; guard++) {
        const a = this.next(blocks, finest, oldest != null && now - oldest >= T.lag);
        if (!a) break;
        this.apply(a, blocks, false, now);
        if (a.kind !== 'skip') break;
      }
    }
    this.arrivals = this.arrivals.filter(([len]) => len > this.pos);
    const unsettled = this.settle(blocks, now, false);
    if (this.text.length > this.pos || unsettled) this.schedule();
  }

  /** The next thing to put on screen, or null to wait. */
  next(blocks, finest, catchUp) {
    const text = this.text;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi], pol = policyOf(b.kind), lastLine = b.lines[b.lines.length - 1];
      if (this.pos > lastLine.end) continue;
      if (!pol.stream) return b.closed ? { kind: 'whole', bi, to: lastLine.end + 1 } : this.dom[bi] ? null : { kind: 'hold', bi };
      for (let li = 0; li < b.lines.length; li++) {
        const L = b.lines[li];
        if (this.pos > L.end) continue;
        const role = roleOf(b, li, text);
        if (role === 'head') {
          const last = b.lines[li + (HEAD_LINES[b.kind] || 1) - 1];
          return last?.complete ? { kind: 'head', bi, to: last.end + 1 } : null;
        }
        if (role === 'end') return L.complete ? { kind: 'skip', bi, li, role, to: L.end + 1 } : null;
        const cs = L.start + textStart(b, role, text.slice(L.start, L.end));
        const from = Math.max(this.pos, cs);
        if (from >= L.end) return L.complete ? { kind: 'skip', bi, li, role, to: L.end + 1 } : null;
        const seg = text.slice(from, L.end);
        const cuts = candidates(seg, role, L.complete).filter(c => role === 'verbatim' || role === 'row' || c.g === 0 || safe(text.slice(cs, from + c.at)));
        const natural = cuts.filter(c => c.g <= pol.grain);
        let cut = natural.length ? (catchUp ? natural.at(-1) : natural[0]).at : 0;
        if (!cut && finest >= 0) cut = cuts.filter(c => c.g <= finest).at(-1)?.at || 0;
        if (!cut && finest >= 3 && role !== 'row') { const g = graphemeCut(seg); if (g && (role === 'verbatim' || safe(text.slice(cs, from + g)))) cut = g; }
        return cut ? { kind: 'unit', bi, li, role, from, to: from + cut } : null;
      }
      if (!b.closed) return null;
    }
    return null;
  }

  apply(a, blocks, instant, now) {
    const b = blocks[a.bi], text = this.text;
    const fresh = el => { el.classList.add('rv-u'); if (instant) el.classList.add('rv-u--now'); return el; };
    let d = this.dom[a.bi];
    if (a.kind === 'hold') { const el = placeholder(b); this.root.append(el); this.dom[a.bi] = { el, held: true, last: now }; this.lastCommit = now; return; }
    if (a.kind === 'whole') {
      const lines = b.lines.filter((L, i) => !(b.fence && (i === 0 || L.closer))).map(L => text.slice(L.start, L.end));
      const el = fresh((WHOLE[b.kind] || verbatim)(lines));
      if (d?.el) d.el.replaceWith(el); else this.root.append(el);
      this.dom[a.bi] = { el, frame: el, last: now };
      return this.commit(a.to, now);
    }
    if (!d) {
      const frame = FRAME[b.kind](b, text, this.inline);
      d = this.dom[a.bi] = { el: fresh(frame), frame, text: (TEXT_OF[b.kind] || (f => f))(frame), line: -1, last: now };
      this.root.append(frame);
    }
    d.last = now;
    if (a.kind === 'head') return this.commit(a.to, now);
    if (a.kind === 'skip') { if (a.role === 'verbatim') d.text.append('\n'); this.pos = a.to; return; }
    const slice = text.slice(a.from, a.to);
    if (a.role === 'row') {
      if (d.line !== a.li) { d.row = h('tr'); d.text.append(d.row); d.line = a.li; }
      const columns = d.frame.querySelectorAll('th').length;
      for (const c of cellsOf(slice)) if (d.row.children.length < columns) d.row.append(fresh(cell('td', c, this.inline)));
    } else if (a.role === 'verbatim') {
      d.text.append(fresh(h('span', null, slice)));
    } else {
      if (a.role === 'item' && d.line !== a.li) { d.item = h('li'); d.frame.append(d.item); }
      const into = b.kind === 'list' ? d.item || (d.item = d.frame.appendChild(h('li'))) : d.text;
      // A soft line break inside a paragraph reads as a space.
      if (d.line !== a.li && d.line !== -1 && a.role === 'text' && a.from === b.lines[a.li].start + textStart(b, a.role, text.slice(b.lines[a.li].start, b.lines[a.li].end))) into.append(' ');
      const span = fresh(h('span'));
      span.innerHTML = this.inline(slice);
      into.append(span);
      d.line = a.li;
    }
    this.commit(a.to, now);
  }
  commit(to, now) {
    this.pos = to; this.first = false; this.lastCommit = now;
    this.waitSince = this.text.length > this.pos ? now : null;
  }

  /** Closed blocks: enable what was locked; after their last fade, drop the unit wrappers (the DOM of the stored
   *  answer) — never while text inside them is selected. Returns whether anything is left to settle. */
  settle(blocks, now, all) {
    let left = false;
    this.dom.forEach((d, bi) => {
      if (!d || d.settled) return;
      const b = blocks[bi], consumed = b && b.closed && this.pos > b.lines[b.lines.length - 1].end;
      if (!consumed) { left = true; return; }
      if (!d.unlocked) { d.el.querySelectorAll('[data-lock]').forEach(x => { x.disabled = false; x.removeAttribute('aria-disabled'); x.removeAttribute('data-lock'); }); d.unlocked = true; }
      if ((all || now - d.last >= T.settle) && !selected(d.el)) { unwrap(d.el); d.settled = true; } else left = true;
    });
    return left;
  }
  flush(blocks) {
    const now = performance.now();
    for (let guard = 0; guard < 100000; guard++) {
      const a = this.next(blocks, 3, true);
      if (!a) break;
      this.apply(a, blocks, true, now);
    }
    this.root.removeAttribute('aria-busy');
    // Selected text keeps its wrappers until the selection goes.
    if (this.settle(blocks, now, true)) {
      const retry = () => { if (!this.settle(blocks, performance.now(), true)) document.removeEventListener('selectionchange', retry); };
      document.addEventListener('selectionchange', retry);
    }
    this.onDone?.();
  }
}
function selected(el) { const s = getSelection(); return !!s && s.rangeCount > 0 && !s.isCollapsed && s.containsNode(el, true); }
function unwrap(el) {
  el.querySelectorAll('span.rv-u').forEach(s => s.replaceWith(...s.childNodes));
  [el, ...el.querySelectorAll('.rv-u')].forEach(x => { x.classList.remove('rv-u', 'rv-u--now'); if (!x.classList.length) x.removeAttribute('class'); });
  el.normalize();
}

/* ═══════════════ API ═══════════════ */
const live = new Map();   // key → Reveal, for answers streamed in this page
let announcer = null;
X.reveal = {
  KINDS, DEFAULT_KIND, policyOf, T,
  /** A reveal for an answer that is about to stream (replaces an earlier one with the same key). */
  start(key, opts) { const r = new Reveal(opts); live.set(key, r); return r; },
  /** The live reveal showing `text` under `key` (an earlier attempt shown again renders at once instead). */
  get(key, text) { const r = live.get(key); return r && (text == null || !r.done || r.text === text) ? r : null; },
  drop(prefix) { [...live.keys()].forEach(k => { if (k.startsWith(prefix)) live.delete(k); }); },
  finishAll(prefix) { live.forEach((r, k) => { if (k.startsWith(prefix)) r.finish(); }); },
  /** A stored answer: the same path, at once, no fade. */
  html(text, inline = esc) { const r = new Reveal({ inline }); r.finish(text); return r.root.innerHTML; },
  /** Put live reveals back where a repaint left their placeholders (`data-reveal="key"`). The repaint already removed
   *  them (collapsing a selection inside), so a selection taken inside one is put back from its last snapshot. */
  attach(scope) {
    scope?.querySelectorAll('[data-reveal]').forEach(ph => {
      const r = live.get(ph.dataset.reveal);
      if (!r || ph === r.root) return;
      r.root.className = ph.className;
      ph.replaceWith(r.root);
      if (r.sel) { const s = getSelection(), [a, ao, b, bo] = r.sel, g = document.createRange(); g.setStart(a, ao); g.setEnd(b, bo); s.removeAllRanges(); s.addRange(g); }
    });
  },
  /** Said once to assistive technology (the text itself is never read out piece by piece). */
  announce(message) {
    if (!announcer) { announcer = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' }); document.body.append(announcer); }
    announcer.textContent = '';
    setTimeout(() => { announcer.textContent = say(message); }, 50);
  },
};
// The selection inside each live reveal, kept for `attach` (a repaint collapses it before attach runs).
document.addEventListener('selectionchange', () => {
  const s = getSelection(), g = s?.rangeCount ? s.getRangeAt(0) : null;
  live.forEach(r => {
    if (!r.root.isConnected) return;
    r.sel = g && !g.collapsed && r.root.contains(g.startContainer) && r.root.contains(g.endContainer) ? [g.startContainer, g.startOffset, g.endContainer, g.endOffset] : null;
  });
});
})();

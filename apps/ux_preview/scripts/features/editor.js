/* The document editor — one writing surface for every long text a person finishes with the assistant (docs/DESIGN_SYSTEM.md ›
   Document editor). It knows blocks, marks and a text format; it never knows what kind of document it holds. What a kind adds
   comes in as data and four functions, its `spec` (features/work-report.js is the first one):
     words     { styles: [[value, label]…] (0 = paragraph, 1–3 = headings), ask (the box's question) }
     assists   () → [{ label, instruction, scope: 'SECTION' | 'PASSAGE' }]: the type's quick requests (its profile file)
     number    () → { head, cap, names, cites, refs }: labels by block id, by caption name; cited keys in order; known keys
     refs      () → [{ key, n, label }] for Insert › Citation; openRef(key), newRef()
     suggest   (request, at, on) → stop: what SuggestArtifactEdit streams ({ step } · { delta } · { done } · { error } · { note })
     change    (parts): the text changed (save it); addRefs(list), dropRefs(keys): what a proposal brings to the list
   Principles: type where the text is; the assistant only proposes, at the place pointed to; taking a proposal is one undo step.
   - `parts`: named lists of blocks, each its own editing host: { id, kind: h | p | list | table | figure | code, … }. A paragraph's
     text is the stored Markdown; the page never shows a marker, a key or a number that could be typed.
   - Typing is the browser's (so every Vietnamese input method works): the page is read back into the blocks after each input.
     Anything that changes the structure (Enter, joining, deleting across blocks, styles, moving) is done on the blocks and
     drawn again. Undo is ours, one list for typing, structure and the assistant.
   - A box (the assistant) stands in the flow under its target; its target waits, everything else stays editable.
   Prefix: ed-. */
(() => {
  'use strict';
  const say = s => tr(s) ?? s;
  const MAC = /Mac|iP(hone|ad)/.test(navigator.platform);
  /** A shortcut as this computer writes it. */
  const keys = k => (MAC ? k : k.replace('⌘', 'Ctrl+').replace('⌥', 'Alt+').replace('⇧', 'Shift+').replace('↵', 'Enter'));
  const phone = () => ($('#frame')?.clientWidth || innerWidth) < 680;
  const touch = () => matchMedia('(pointer: coarse)').matches;
  const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  const isText = b => ['p', 'h', 'list', 'code'].includes(b?.kind);
  const isIsland = b => b?.kind === 'table' || b?.kind === 'figure';

  /* ═══════════════ The text format: Markdown ↔ runs ↔ page ═══════════════
     A run is a stretch of one look: { t: text | gap | cite | xref | math | code, s, b, i, m } (`m`: a change mark). */
  const GAP = '\\[(?:CẦN BỔ SUNG|TO ADD):[^\\]]*\\]', GAP_ALONE = new RegExp(`^${GAP}$`);
  const MARK = new RegExp(`(${GAP})|\\[@([A-Za-z0-9_-]{1,40})\\]|\\[#([^\\]\\s]+)\\]|\\$(?=\\S)([^$\\n]*[^$\\s])\\$|\`([^\`\\n]+)\`|(\\*\\*|\\*)`, 'g');
  function runs(md) {
    const out = [], text = s => s && out.push({ t: 'text', s, b, i });
    let at = 0, b = false, i = false;
    md = String(md || '');
    for (const m of md.matchAll(MARK)) {
      const star = m[6];
      if (star) {
        const rest = md.slice(m.index + star.length);
        if (!(star === '**' ? b : i) && !(/^\S/.test(rest) && rest.includes(star))) continue;   // a star alone is a star
        text(md.slice(at, m.index));
        if (star === '**') b = !b; else i = !i;
      } else {
        text(md.slice(at, m.index));
        out.push({ ...(m[1] ? { t: 'gap', s: m[1] } : m[2] ? { t: 'cite', s: m[2] } : m[3] ? { t: 'xref', s: m[3] } : m[4] ? { t: 'math', s: m[4] } : { t: 'code', s: m[5] }), b, i });
      }
      at = m.index + m[0].length;
    }
    text(md.slice(at));
    return out;
  }
  const atomMd = r => ({ cite: `[@${r.s}]`, xref: `[#${r.s}]`, math: `$${r.s}$`, code: `\`${r.s}\`` }[r.t] ?? r.s);
  /** Runs as Markdown; a space at the edge of a bold or italic stretch stays outside its markers. */
  function mdOf(list) {
    const flat = list.flatMap(r => {
      if (r.t !== 'text' || (!r.b && !r.i)) return [r];
      const [, a, mid, z] = r.s.match(/^(\s*)([\s\S]*?)(\s*)$/);
      return [a && { t: 'text', s: a }, mid && { ...r, s: mid }, z && { t: 'text', s: z }].filter(Boolean);
    });
    let out = '', b = false, i = false;
    const to = (nb, ni) => { if (i && (!ni || b !== nb)) { out += '*'; i = false; } if (b !== nb) { out += '**'; b = nb; } if (ni && !i) { out += '*'; i = true; } };
    flat.forEach(r => { to(!!r.b, !!r.i); out += atomMd(r); });
    to(false, false);
    return out;
  }
  /** A formula as it reads: powers, indices, fractions and the common signs (the web client sets it with its math library). */
  const SIGNS = { times: '×', cdot: '·', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', pm: '±', to: '→', rightarrow: '→', infty: '∞', sum: '∑', int: '∫', sqrt: '√', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', theta: 'θ', in: '∈', subset: '⊂', cup: '∪', cap: '∩', bowtie: '⋈' };
  const mathHtml = s => esc(s)
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '<span class="ed-frac"><span>$1</span><span>$2</span></span>')
    .replace(/\^\{([^{}]*)\}|\^(\S)/g, (m, a, c) => `<sup>${a ?? c}</sup>`).replace(/_\{([^{}]*)\}|_(\S)/g, (m, a, c) => `<sub>${a ?? c}</sub>`)
    .replace(/\\([A-Za-z]+)/g, (m, n) => SIGNS[n] ?? n).replace(/[{}]/g, '');
  const attr = (k, v) => (v == null || v === false ? '' : ` ${k}="${esc(v)}"`);
  /** Runs as the page shows them. ctx: `num` (the spec's numbers); `plain`: print and files (no controls). */
  function html(list, ctx) {
    const { num, plain } = ctx, merged = [];
    list.forEach(r => { const z = merged.at(-1); if (r.t === 'text' && z?.t === 'text' && !!z.b === !!r.b && !!z.i === !!r.i && z.m === r.m) z.s += r.s; else merged.push({ ...r }); });
    const chip = (r, cls, text, label, o = '') => `<span class="${cls}" data-md="${esc(atomMd(r))}" contenteditable="false" role="button" tabindex="0" aria-label="${esc(label)}"${o}>${text}</span>`;
    const one = r => {
      if (r.t === 'text') return esc(r.s);
      if (r.t === 'code') return `<code>${esc(r.s)}</code>`;
      if (r.t === 'gap') return `<mark class="${plain ? 'rp-gap' : 'ed-gap'}">${esc(r.s)}</mark>`;
      if (r.t === 'math') return plain ? `<i>${mathHtml(r.s)}</i>` : chip(r, 'ed-math', mathHtml(r.s) || '…', `${say('Formula')}: ${r.s}`, ' data-popover="ed-math"');
      if (r.t === 'cite') {
        const n = num.refs.has(r.s) ? num.cites.indexOf(r.s) + 1 : 0;
        if (plain) return n ? `[${n}]` : `<mark class="rp-gap">[@${esc(r.s)}]</mark>`;
        return n ? chip(r, 'ed-cite', `[${n}]`, say(`Reference ${n}`), attr('data-key', r.s)) : chip(r, 'ed-cite is-bad', '[?]', say('A citation with no reference'), attr('data-tip', say('The reference it pointed to was deleted.')));
      }
      const label = num.names.get(r.s);
      if (plain) return label ? esc(label) : `<mark class="rp-gap">[#${esc(r.s)}]</mark>`;
      return label ? chip(r, 'ed-xref', esc(label), say(`Go to ${label}`), attr('data-name', r.s)) : chip(r, 'ed-xref is-bad', '[?]', say('It points to a figure or table that is gone'));
    };
    return merged.map(r => {
      let h = one(r);
      if (r.i) h = `<i>${h}</i>`; if (r.b) h = `<b>${h}</b>`;
      return r.m === 'ins' ? `<ins class="ed-ins">${h}</ins>` : r.m === 'del' ? `<del class="ed-del">${h}</del>` : r.m ? `<span class="ed-${r.m}">${h}</span>` : h;
    }).join('');
  }
  const inline = (md, ctx) => html(runs(md), ctx);
  /** The page's own nodes back to Markdown (a chip is its `data-md`; spans a browser adds mean nothing). */
  function read(root) {
    const out = [];
    const walk = (el, b, i) => el.childNodes.forEach(n => {
      if (n.nodeType === 3) { const s = n.data.replace(/[\u00a0\n]/g, ' ').replace(/\u200b/g, ''); if (s) out.push({ t: 'text', s, b, i }); return; }
      if (n.nodeType !== 1 || n.tagName === 'BR') return;
      if (n.dataset.md) { out.push({ t: 'raw', s: n.dataset.md, b, i }); return; }
      if (n.tagName === 'CODE') { if (n.textContent) out.push({ t: 'code', s: n.textContent, b, i }); return; }
      const w = parseInt(n.style.fontWeight, 10);
      walk(n, b || /^(B|STRONG)$/.test(n.tagName) || w >= 600 || n.style.fontWeight === 'bold', i || /^(I|EM)$/.test(n.tagName) || n.style.fontStyle === 'italic');
    });
    walk(root, false, false);
    const merged = [];
    out.forEach(r => { const z = merged.at(-1); if (r.t === 'text' && z?.t === 'text' && z.b === r.b && z.i === r.i) z.s += r.s; else merged.push(r); });
    return mdOf(merged);
  }
  /** Words only (a heading, a count). */
  const words = md => runs(md).map(r => (r.t === 'text' || r.t === 'gap' || r.t === 'code' ? r.s : '')).join('');

  /** Blocks from Markdown: headings, paragraphs, lists (an item two spaces in is one level down), fenced code, a caption line +
      table, a figure. */
  function parse(src) {
    const lines = Array.isArray(src) ? src : String(src || '').replace(/\r/g, '').split('\n'), out = [], block = (kind, o) => out.push({ id: uid('b'), kind, ...o });
    const cap = s => { const m = s.match(/^(.*?)\s*\{#([^}\s]+)\}\s*$/); return m ? { caption: m[1].trim(), name: m[2] } : { caption: s.trim(), name: '' }; };
    const item = /^(\s*)(?:[-*]|\d+[.)])\s+/;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; if (!line.trim()) continue;
      const h = line.match(/^(#{1,3})\s+(.*?)\s*$/);
      if (h) { block('h', { level: h[1].length, text: h[2].replace(/\s*\{-\}$/, ''), numbered: !/\{-\}$/.test(h[2]) }); continue; }
      if (/^```/.test(line)) { const code = []; for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]); block('code', { text: code.join('\n') }); continue; }
      const fig = line.match(/^!\[(.*)\]\(([^)]*)\)\s*$/);
      if (fig) { block('figure', { ...cap(fig[1]), file: fig[2] ? fig[2].split('/').pop() : '' }); continue; }
      const capLine = line.match(/^(?:Bảng|Table):\s*(.+)$/i), rowAt = capLine ? i + 1 : i;
      if (/^\s*\|/.test(lines[rowAt] || '')) {
        const rows = []; for (i = rowAt; i < lines.length && /^\s*\|/.test(lines[i]); i++) if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
        i--; block('table', { ...(capLine ? cap(capLine[1]) : { caption: '', name: '' }), rows }); continue;
      }
      if (item.test(line)) {
        const items = [], ordered = /^\s*\d/.test(line), base = line.match(item)[1].length;
        for (; i < lines.length && item.test(lines[i]); i++) items.push('  '.repeat(Math.min(2, Math.max(0, Math.floor((lines[i].match(item)[1].length - base) / 2)))) + lines[i].replace(item, '').trim());
        i--; block('list', { text: items.join('\n'), ordered }); continue;
      }
      const para = []; for (; i < lines.length && lines[i].trim() && !/^(```|#{1,3}\s|\s*\||!\[|\s*(?:[-*]|\d+[.)])\s+)/.test(lines[i]); i++) para.push(lines[i].trim());
      i--; block('p', { text: para.join(' ') });
    }
    return out;
  }
  /** One block as it is stored. */
  function blockMd(b) {
    const name = b.name ? ` {#${b.name}}` : '';
    if (b.kind === 'h') return `${'#'.repeat(b.level)} ${b.text}${b.numbered ? '' : ' {-}'}`;
    if (b.kind === 'list') return b.text.split('\n').filter(l => l.trim()).map(l => l.replace(/^(\s*)/, `$1${b.ordered ? '1.' : '-'} `)).join('\n');
    if (b.kind === 'code') return '```\n' + b.text + '\n```';
    if (b.kind === 'figure') return `![${b.caption}${name}](${b.file || ''})`;
    if (b.kind === 'table') return `${b.caption || name ? `Bảng: ${b.caption}${name}\n\n` : ''}${b.rows.map((r, i) => `| ${r.join(' | ')} |${i ? '' : `\n|${r.map(() => '---').join('|')}|`}`).join('\n')}`.replace(/\n\n\|/, '\n|');
    return b.text;
  }
  const textOf = blocks => blocks.map(blockMd).filter(s => s.trim()).join('\n\n');

  /* ═══════════════ What changed, word by word ═══════════════ */
  const units = md => runs(md).flatMap(r => (r.t === 'text' ? (r.s.match(/\n|[^\S\n]+|[\p{L}\p{M}\p{N}]+|[^\s\p{L}\p{M}\p{N}]/gu) || []).map(s => ({ ...r, s })) : [r]));
  const same = (a, b) => a.t === b.t && a.s === b.s && !!a.b === !!b.b && !!a.i === !!b.i;
  const isWord = u => u.t !== 'text' || /[\p{L}\p{N}]/u.test(u.s);
  const count = list => list.filter(isWord).length;
  /** The longest common run of units: [{ op: '=' | '-' | '+', u }]. */
  function align(a, b) {
    let s = 0; while (s < a.length && s < b.length && same(a[s], b[s])) s++;
    let e = 0; while (e < a.length - s && e < b.length - s && same(a[a.length - 1 - e], b[b.length - 1 - e])) e++;
    const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), w = y.length + 1, t = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * w + j] = same(x[i], y[j]) ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    const out = a.slice(0, s).map(u => ({ op: '=', u }));
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && same(x[i], y[j])) { out.push({ op: '=', u: y[j] }); i++; j++; }
      else if (j >= y.length || (i < x.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) out.push({ op: '-', u: x[i++] });
      else out.push({ op: '+', u: y[j++] });
    }
    return [...out, ...a.slice(a.length - e).map(u => ({ op: '=', u }))];
  }
  /** How much of the longer text both hold (words only): 1 = the same. */
  const likeness = (a, b) => { const x = units(a), y = units(b), most = Math.max(count(x), count(y)); return most ? count(align(x, y).filter(o => o.op === '=').map(o => o.u)) / most : 1; };
  /** The change as runs: what goes is struck, what comes is tinted; one word left between two changes joins them, so a
      sentence never reads as confetti. */
  function changes(a, b) {
    const groups = [];
    align(units(a), units(b)).forEach(o => { const kind = o.op === '=' ? '=' : '±', g = groups.at(-1); if (g?.kind === kind) g.ops.push(o); else groups.push({ kind, ops: [o] }); });
    const joined = [];
    groups.forEach((g, k) => {
      const lone = g.kind === '=' && k > 0 && k < groups.length - 1 && count(g.ops.map(o => o.u)) < 2 && !g.ops.some(o => o.u.s === '\n');
      const ops = lone ? g.ops.flatMap(o => [{ op: '-', u: o.u }, { op: '+', u: o.u }]) : g.ops, kind = lone ? '±' : g.kind, z = joined.at(-1);
      if (z?.kind === kind) z.ops.push(...ops); else joined.push({ kind, ops: [...ops] });
    });
    // A space both sides end with belongs to neither.
    return joined.flatMap(g => {
      if (g.kind === '=') return g.ops.map(o => o.u);
      const of = op => g.ops.filter(o => o.op === op).map(o => o.u), out = of('-'), come = of('+'), gap = u => u?.t === 'text' && u.s === ' ', tail = [];
      if (out.length && come.length && gap(out.at(-1)) && gap(come.at(-1))) { out.pop(); tail.push(come.pop()); }
      return [...out.map(u => ({ ...u, m: 'del' })), ...(out.length && come.length && !gap(out.at(-1)) ? [{ t: 'text', s: ' ' }] : []), ...come.map(u => ({ ...u, m: 'ins' })), ...tail];
    });
  }
  const all = (md, m) => runs(md).map(r => ({ ...r, m }));

  /* ═══════════════ One editor per document ═══════════════ */
  const editors = new Map();
  let live = null;   // the editor on the page
  const blockAt = (ed, id) => { for (const [part, list] of Object.entries(ed.parts)) { const i = list.findIndex(b => b.id === id); if (i >= 0) return { part, list, i, b: list[i] }; } return null; };
  const boxOf = (ed, id) => ed.boxes.find(x => x.ids.includes(id));
  /** The blocks under a heading: its own (to the next heading), and all it holds (to the next heading as high). */
  const ownEnd = (list, i) => { let j = i + 1; while (j < list.length && list[j].kind !== 'h') j++; return j; };
  const treeEnd = (list, i) => { let j = i + 1; while (j < list.length && !(list[j].kind === 'h' && list[j].level <= list[i].level)) j++; return j; };
  /** A heading with nothing under it holds one empty paragraph: the place to start. */
  function fill(ed) {
    const list = ed.parts.body; if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].kind === 'h' && ownEnd(list, i) === i + 1 && !(list[i + 1]?.level > list[i].level)) list.splice(i + 1, 0, { id: uid('b'), kind: 'p', text: '' });
    Object.keys(ed.parts).forEach(k => { if (!ed.parts[k].length) ed.parts[k].push({ id: uid('b'), kind: 'p', text: '' }); });
  }
  /** Open (or take up again) the editor of a document. `parts` are read again only when the text was changed elsewhere (`rev`). */
  function open(key, spec, parts, rev, can) {
    let ed = editors.get(key);
    if (!ed) editors.set(key, ed = { key, boxes: [], undo: [], redo: [], sel: null, hot: null });
    if (ed.rev !== rev) { ed.boxes.forEach(x => x.stop?.()); Object.assign(ed, { parts, rev, boxes: [], undo: [], redo: [], sel: null, hot: null }); fill(ed); }
    Object.assign(ed, { spec, can });
    ed.refocus = live === ed && !!document.activeElement?.closest?.('.ed-host') && !document.activeElement.closest('.ed-box');
    return ed;
  }

  /* ═══════════════ Drawing ═══════════════ */
  const hint = (ed, part) => ed.spec.parts?.[part] || {};
  /** Lines of a list from runs (a line's leading spaces are its level). */
  function listHtml(rs, ordered, ctx) {
    const lines = [[]];
    rs.forEach(r => { if (r.t !== 'text') { lines.at(-1).push(r); return; } r.s.split('\n').forEach((s, k) => { if (k) lines.push([]); if (s) lines.at(-1).push({ ...r, s }); }); });
    const n = [0, 0, 0];
    return lines.map(l => {
      let lv = 0; if (l[0]?.t === 'text') { const m = l[0].s.match(/^ */)[0].length; lv = Math.min(2, m >> 1); if (m) l[0] = { ...l[0], s: l[0].s.slice(m) }; }
      n[lv]++; n.fill(0, lv + 1);
      return `<li${lv ? ` data-lv="${lv}"` : ''}${ordered ? ` value="${n[lv]}"` : ''}>${html(l.filter(r => r.t !== 'text' || r.s), ctx) || '<br>'}</li>`;
    }).join('');
  }
  /** One block on the page. o.still: part of a waiting target or of a proposal (nothing in it can be typed); o.runs: its text
      as given instead of its own. */
  function blockHtml(ed, ctx, b, o = {}) {
    const live_ = ed.can && !o.still, id = o.still ? '' : ` data-id="${b.id}" data-k="${b.kind}"`, was = o.still && o.was ? ` data-was="${b.id}"` : '';
    const body = o.runs || runs(b.text), empty = isText(b) && !o.runs && !String(b.text).trim();
    if (b.kind === 'h') { const t = `h${b.level + 1}`, n = ctx.num.head.get(b.id) || ''; return `<${t} class="${cx('ed-h ed-h--' + b.level, empty && 'is-empty')}"${id}${was} data-level="${b.level}"${attr('data-n', n || null)} data-ph="${esc(say(b.level === 1 ? 'Chapter name' : 'Section name'))}">${o.runs ? html(body, ctx) : esc(b.text) || '<br>'}</${t}>`; }
    if (b.kind === 'list') { const t = b.ordered ? 'ol' : 'ul'; return `<${t} class="ed-list"${id}${was}>${listHtml(body, b.ordered, ctx)}</${t}>`; }
    if (b.kind === 'code') return `<pre class="ed-code"${id}${was} spellcheck="false">${esc(b.text) || '<br>'}</pre>`;
    const cell = (at, text, tag, more = '') => `<${tag} data-cell="${at}"${live_ ? ' contenteditable="true"' : ''}${more}>${inline(text, ctx) || (live_ ? '<br>' : '')}</${tag}>`;
    if (isIsland(b)) {
      const label = ctx.num.cap.get(b.id) || '';
      const cap = `<figcaption class="ed-cap"><span class="ed-cap__n">${label ? esc(label) + '.' : ''}</span> ${cell('cap', b.caption, 'span', ` class="${cx('ed-cap__text', !b.caption && 'is-empty')}" role="textbox" aria-label="${esc(say('Caption'))}" data-ph="${esc(say(b.kind === 'table' ? 'What the table shows' : 'What the figure shows'))}"`)}</figcaption>`;
      if (b.kind === 'table') return `<figure class="ed-fig"${id}${was} contenteditable="false">${cap}<div class="ed-tw"><table class="ed-table"><tbody>${b.rows.map((r, i) => `<tr>${r.map((c, j) => cell(`${i}.${j}`, c, i ? 'td' : 'th')).join('')}</tr>`).join('')}</tbody></table></div></figure>`;
      const src = pictures.get(b.id), pick = live_ ? btn(say(b.file ? 'Choose another picture' : 'Choose picture'), { v: 'secondary', size: 'sm', icon: 'image', act: 'ed-pic', data: { b: b.id } }) : '';
      const pic = b.file ? `<span class="ed-pic">${src ? `<img src="${src}" alt="">` : `${ic('image', 'i-lg')}<span>${esc(b.file)}</span>`}</span>` : `<span class="ed-pic ed-pic--none"><span>${esc(say('No picture yet'))}</span>${pick}</span>`;
      return `<figure class="ed-fig"${id}${was} contenteditable="false">${pic}${cap}</figure>`;
    }
    return `<p class="${cx('ed-p', empty && 'is-empty', o.start && 'ed-p--start')}"${id}${was}${o.ph ? ` data-ph="${esc(o.ph)}"` : ''}>${html(body, ctx) || '<br>'}</p>`;
  }
  /** Pictures chosen in this session, by block id (the prototype keeps the file's name, not its bytes). */
  const pictures = new Map();
  /** The numbers a box draws with: the document's, plus the references its proposal would bring. */
  function ctxFor(ed, box) {
    const num = ed.spec.number(); if (!box?.result?.refs?.length && !box?.stream) return { num };
    const more = [...`${box.stream || ''} ${box.result?.text || ''}`.matchAll(/\[@([A-Za-z0-9_-]+)\]/g)].map(m => m[1]).filter(k => !num.cites.includes(k));
    return { num: { ...num, cites: [...num.cites, ...new Set(more)], refs: new Set([...num.refs, ...more]) } };
  }
  /** The place a box is about, as it stands: the text it will change (tinted), the new text as it comes, or the change. */
  function view(ed, box) {
    const ctx = ctxFor(ed, box), old = box.ids.map(id => blockAt(ed, id)?.b).filter(Boolean), working = box.phase === 'working', coming = working && box.stream;
    const text = coming ? box.stream : box.result?.text;
    /** One passage, old against new. */
    const mix = (a, b, done) => {
      if (b == null) return all(a, 'target');
      if (coming) return [...all(b, 'ins'), ...(done ? [] : units(a).slice(units(b).length).map(u => ({ ...u, m: 'later' })))];
      if (a === b) return runs(b);
      return box.like ? changes(a, b) : [...(box.compare ? [...all(a, 'del'), { t: 'text', s: ' ' }] : []), ...all(b, 'ins')];
    };
    if (box.kind === 'inline') { const b = old[0]; return b ? blockHtml(ed, ctx, b, { still: true, was: true, runs: [...runs(box.cut.before), ...mix(box.text, text), ...runs(box.cut.after)] }) : ''; }
    const still = (b, o) => blockHtml(ed, ctx, b, { still: true, ...o }), fresh = b => (isText(b) && b.kind !== 'code' ? still(b, { runs: all(b.text, 'ins') }) : still(b));
    if (text == null) return box.kind === 'insert' ? '' : old.map(b => (isText(b) && b.kind !== 'code' ? still(b, { was: true, runs: mix(b.text) }) : still(b, { was: true }))).join('');
    const next = parse(text);
    if (box.kind === 'insert') return next.map(fresh).join('');
    const pairs = coming || (next.length === old.length && next.every((b, i) => b.kind === old[i].kind));
    if (pairs) return Array.from({ length: Math.max(next.length, old.length) }, (_, i) => {
      const a = old[i], b = next[i];
      if (!a) return fresh(b);
      if (!isText(a) || a.kind === 'code') return still(a, { was: true });
      if (!b) return still(a, { was: true, runs: all(a.text, 'later') });
      if (!box.like && !coming && box.compare && a.text !== b.text) return still(a, { was: true, runs: all(a.text, 'del') }) + fresh(b);
      return still({ ...a, ordered: b.ordered ?? a.ordered }, { was: true, runs: mix(a.text, b.text, i < next.length - 1) });
    }).join('');
    return (box.compare ? old.map(b => still(b, { was: true, ...(isText(b) && b.kind !== 'code' ? { runs: all(b.text, 'del') } : {}) })).join('') : '') + next.map(fresh).join('');
  }
  const lockHtml = (ed, box) => `<div class="${cx('ed-lock', box.phase === 'working' && 'is-working')}" contenteditable="false" data-lock="${box.id}" aria-busy="${box.phase === 'working'}">${view(ed, box)}</div>`;

  /** The assistant's box: ask → working → proposal. One input all along, so what comes back can be taken further. */
  function boxHtml(ed, box) {
    const act = (label, name, o = {}) => btn(say(label), { size: 'sm', v: 'ghost', act: 'ed-box', data: { box: box.id, do: name }, ...o });
    const input = ph => `<div class="ed-ask"><textarea class="ed-ask__in" id="ed-in-${box.id}" rows="1" maxlength="2000" placeholder="${esc(say(ph))}" aria-label="${esc(say(ph))}" data-box="${box.id}">${esc(box.words || '')}</textarea>${btn('', { v: box.result ? 'tertiary' : 'primary', size: 'sm', icon: 'arrow-up', tip: say('Send'), act: 'ed-box', data: { box: box.id, do: 'send' }, cls: 'ed-ask__send' })}</div>`;
    let body;
    if (box.phase === 'working') body = `<div class="ed-box__work" role="status">${X.flow.THINK}<span class="ed-box__now">${esc(say(stepWords(box.step)))}${box.step?.items?.length ? ` <span class="ed-box__item">${esc(box.step.items[0])}${box.step.items.length > 1 ? ` +${box.step.items.length - 1}` : ''}</span>` : ''}</span><span class="grow"></span>${act('Stop', 'stop', { v: 'secondary', icon: 'stop' })}</div>`;
    else {
      const note = box.note ? `<p class="ed-box__note" role="status">${esc(say(box.note))}</p>` : '';
      const failed = box.phase === 'error' ? `<div class="ed-box__bad" role="alert">${ic('alert-circle', 'i-sm')}<span>${esc(say('Couldn’t write it. Your text is unchanged.'))}</span><span class="grow"></span>${act('Try again', 'again', { v: 'secondary', icon: 'retry' })}</div>` : '';
      if (box.result) body = `${failed}<div class="ed-box__row">${act('Use this', 'use', { v: 'primary', tip: keys('⌘↵') })}${act('Discard', 'drop', { tip: 'Esc' })}${act('Write again', 'again')}${box.kind !== 'insert' && !box.like ? act('Compare with the old text', 'compare', { aria: `aria-pressed="${!!box.compare}"`, cls: 'ed-box__cmp' }) : ''}</div>${note}${input('Say more to adjust it…')}`;
      else body = `${failed}${input(box.kind === 'insert' ? 'What should be written here?' : ed.spec.words.ask)}${note}<div class="ed-box__chips" role="group" aria-label="${esc(say('Quick requests'))}">${quick(ed, box).map((q, i) => btn(q.own ? q.label : say(q.label), { v: 'tertiary', size: 'sm', act: 'ed-box', data: { box: box.id, do: 'quick', i } })).join('')}</div>`;
    }
    return `<div class="ed-box ed-box--${box.phase}" contenteditable="false" role="group" aria-label="${esc(say('Assistant'))}" data-box="${box.id}">${body}</div>`;
  }
  const stepWords = s => ({ READ: 'Reading', SEARCH: 'Looking in your documents…', WRITE: 'Writing…' }[s?.kind] || 'Thinking…');
  /** Quick requests of a place: the general ones, then the document type's (its words are its own, in the reader's language). */
  function quick(ed, box) {
    const own = scope => ed.spec.assists().filter(a => a.scope === scope).map(a => ({ label: a.label, instruction: a.instruction, own: true }));
    if (box.about) return [{ label: 'Introduce it in a sentence', ...box.about }];
    if (box.kind === 'insert') return [{ label: 'Write on', action: 'CONTINUE' }, ...own('SECTION')];
    return [...EDITS.map(([action, label]) => ({ action, label })), { action: 'PROOFREAD', label: 'Fix spelling' }, ...own(box.section ? 'SECTION' : 'PASSAGE')];
  }
  const EDITS = [['IMPROVE', 'Rewrite'], ['SHORTEN', 'Shorter'], ['EXPAND', 'More detail'], ['CITE', 'Cite a source']];

  const WAIT = '<div class="ed-wait" contenteditable="false" aria-hidden="true"><span class="skeleton skeleton--line" style="width:96%"></span><span class="skeleton skeleton--line" style="width:88%"></span><span class="skeleton skeleton--line" style="width:62%"></span></div>';
  /** A whole part. An empty section says so and offers to be written; any other empty paragraph shows its hint at the caret. */
  function partHtml(ed, part) {
    const list = ed.parts[part], ctx = ctxFor(ed), out = [], at = hint(ed, part);
    const show = box => out.push(lockHtml(ed, box), boxHtml(ed, box));
    for (let i = 0; i < list.length; i++) {
      const b = list[i], over = ed.boxes.find(x => x.ids[0] === b.id);
      ed.boxes.filter(x => x.before === b.id).forEach(show);
      if (over) { show(over); i += over.ids.length - 1; }
      else {
        const start = b.kind === 'p' && !b.text.trim() && list[i - 1]?.kind === 'h' && (list[i + 1]?.kind === 'h' || i === list.length - 1);
        if (start && ed.spec.writing?.(list[i - 1].id)) { out.push(WAIT); continue; }
        out.push(blockHtml(ed, ctx, b, { start: start || !!at.ph, ph: at.ph || (start ? say(ed.can ? 'Not written yet. Type here.' : 'Not written yet.') : `${say('Type / to insert,')} ${keys('⌘J')} ${say('to ask the assistant')}`) }));
        if (start && ed.can) out.push(`<div class="ed-start" contenteditable="false">${btn(say('Have it written'), { v: 'secondary', size: 'sm', icon: 'quill', act: 'ed-write', data: { b: list[i - 1].id } })}</div>`);
      }
      const last = over ? over.ids.at(-1) : b.id;
      ed.boxes.filter(x => x.after === last).forEach(show);
    }
    return out.join('');
  }
  const hostHtml = (ed, part, label) => `<div class="${cx('ed-host', hint(ed, part).plain && 'ed-host--plain')}" id="ed-host-${part.replace(/\W/g, '-')}" data-ed="${esc(ed.key)}" data-part="${part}" ${ed.can ? 'contenteditable="true" role="textbox" aria-multiline="true"' : ''} aria-label="${esc(say(label))}" translate="no" spellcheck="false">${partHtml(ed, part)}</div>`;
  /** The body with its left margin: one ⋯ for the block under the pointer or the caret. It comes before the text, so ⇧Tab from
      the text reaches it. */
  const bodyHtml = (ed, label) => `<div class="ed-body" id="ed-body">${ed.can ? `<button type="button" class="ed-handle" id="ed-handle" data-menu="ed-block" aria-haspopup="menu" aria-expanded="false" aria-label="Block actions" hidden>${ic('more', 'i-sm')}</button><input type="file" id="ed-file" class="sr-only" accept="image/png,image/jpeg,image/gif,image/webp" data-change="ed-pic-picked" tabindex="-1" aria-hidden="true">` : ''}${hostHtml(ed, 'body', label)}</div>`;

  /** The one row of tools; `end`: what the page adds at its end (its columns, how the saving stands); `note`: a line under it. */
  function toolbar(ed, { end = '', note = '' } = {}) {
    const t = (icon, label, tool, k = '') => btn('', { v: 'ghost', size: 'sm', icon, tip: `${say(label)}${k ? ' ' + keys(k) : ''}`, act: 'ed-tool', data: { tool }, aria: `data-ed-tool="${tool}"` });
    return `<div class="ed-bar"><div class="ed-bar__row" role="toolbar" aria-label="Formatting"><div class="ed-bar__tools" data-overflow>
      ${btn(ed.spec.words.styles[0][1], { v: 'ghost', size: 'sm', iconRight: 'chevron-down', menu: 'ed-style', cls: 'ed-bar__style', aria: 'data-ed-tool="style"' })}
      <span class="ed-bar__set">${t('bold', 'Bold', 'bold', '⌘B')}${t('italic', 'Italic', 'italic', '⌘I')}</span>
      <span class="ed-bar__set">${t('list', 'Bulleted list', 'bullets')}${t('list-ordered', 'Numbered list', 'numbers')}</span>
      ${btn('Insert', { v: 'ghost', size: 'sm', icon: 'plus', iconRight: 'chevron-down', menu: 'ed-insert' })}
      ${iconBtn('more', 'Block actions', { size: 'sm', menu: 'ed-block', data: { at: 'caret' }, cls: 'ed-bar__more' })}
      <span class="ed-bar__set">${t('undo', 'Undo', 'undo', '⌘Z')}${t('redo', 'Redo', 'redo', '⇧⌘Z')}</span></div>
      <div class="ed-bar__end">${btn('Ask AI', { v: 'secondary', size: 'sm', icon: 'quill', act: 'ed-tool', tip: keys('⌘J'), data: { tool: 'ask' }, cls: 'ed-bar__ask', aria: 'aria-keyshortcuts="Meta+J Control+J"' })}${end}</div></div>${note}</div>`;
  }

  /* ═══════════════ The page and the blocks ═══════════════ */
  const hostOf = n => { const el = n?.nodeType === 1 ? n : n?.parentElement, h = el?.closest?.('.ed-host'); return h && !el.closest('.ed-box, .ed-start') ? h : null; };
  const edOf = host => (host && live?.key === host.dataset.ed && live.can ? live : null);
  const hostEl = part => $(`.ed-host[data-part="${part}"]`);
  const elOf = id => $(`.ed-host [data-id="${CSS.escape(id)}"]`) || $(`.ed-host [data-was="${CSS.escape(id)}"]`);
  const rootOf = pos => { const el = elOf(pos.id); return el && pos.cell ? el.querySelector(`[data-cell="${pos.cell}"]`) : el; };
  /** Distance of a point from the start of its block: a character is 1, a chip is 1, a new list line is 1. */
  function offsetIn(root, node, off) {
    let n = 0, done = false;
    const walk = el => {
      for (let i = 0; i < el.childNodes.length && !done; i++) {
        if (el === node && i === off) { done = true; return; }
        const c = el.childNodes[i];
        if (c.nodeName === 'LI' && c.previousElementSibling) n++;
        if (c.nodeType === 3) { if (c === node) { n += off; done = true; return; } n += c.length; }
        else if (c.nodeType === 1 && c.dataset.md) { if (c === node || c.contains(node)) { if (off) n++; done = true; return; } n++; }
        else walk(c);
      }
      if (el === node && !done) done = true;
    };
    walk(root); return n;
  }
  function pointAt(root, off) {
    let n = 0, hit = null;
    const walk = el => {
      if (!el.childNodes.length) { if (n >= off) hit = [el, 0]; return; }
      for (let i = 0; i < el.childNodes.length && !hit; i++) {
        const c = el.childNodes[i];
        if (c.nodeName === 'LI' && c.previousElementSibling) n++;
        if (c.nodeType === 3) { if (off <= n + c.length) { hit = [c, off - n]; return; } n += c.length; }
        else if (c.nodeType === 1 && c.dataset.md) { if (off <= n) { hit = [el, i]; return; } n++; if (off === n && c.nextSibling?.nodeType !== 3) { hit = [el, i + 1]; return; } }
        else if (c.nodeName === 'BR') { if (off <= n) { hit = [el, i]; return; } }
        else { walk(c); }
      }
    };
    walk(root); return hit || [root, root.childNodes.length];
  }
  function locate(node, off) {
    let el = node?.nodeType === 1 ? node : node?.parentElement; const host = hostOf(node); if (!host) return null;
    if (node === host) {   // between blocks (Select all, a click beside a table)
      const kids = [...host.children].filter(c => c.dataset.id), at = host.childNodes[off]?.dataset?.id ? host.childNodes[off] : off ? kids.at(-1) : kids[0]; if (!at) return null;
      const end = at !== host.childNodes[off]; return { part: host.dataset.part, id: at.dataset.id, cell: '', off: end ? (at.dataset.k === 'table' || at.dataset.k === 'figure' ? 1 : lengthOf(at)) : 0 };
    }
    const cell = el.closest('[data-cell]'), root = el.closest('[data-id]'); if (!root) return null;
    if (!cell && root.classList.contains('ed-fig')) return { part: host.dataset.part, id: root.dataset.id, cell: '', off: node === root && off ? 1 : 0 };
    return { part: host.dataset.part, id: root.dataset.id, cell: cell?.dataset.cell || '', off: offsetIn(cell || root, node, off) };
  }
  const lengthOf = root => offsetIn(root, null, 0);
  function readSel() {
    const s = getSelection(); if (!s?.rangeCount) return null;
    const a = locate(s.anchorNode, s.anchorOffset); let f = s.isCollapsed ? a : locate(s.focusNode, s.focusOffset);
    if (!a || !f || a.part !== f.part) return null;
    // A triple click ends at the start of the next block: what is selected is the paragraph.
    if (f.id !== a.id && !f.off && !f.cell) {
      const el = elOf(f.id); let prev = el?.previousElementSibling; while (prev && !prev.dataset.id) prev = prev.previousElementSibling;
      if (prev && !prev.classList.contains('ed-fig') && (elOf(a.id).compareDocumentPosition(el) & 4)) f = { ...f, id: prev.dataset.id, off: lengthOf(prev) };
    }
    return { a, f, flat: s.isCollapsed };
  }
  /** Put the caret (or a selection) at a place in the text and the focus with it. */
  function setSel(ed, a, f = a) {
    const x = a && rootOf(a), y = f && rootOf(f); if (!x || !y) return;
    const host = x.closest('.ed-host'), focus = a.cell && a.id === f.id ? x : host;
    if (document.activeElement !== focus) focus.focus({ preventScroll: true });
    const p = x.classList.contains('ed-fig') && !a.cell ? [host, [...host.childNodes].indexOf(x) + (a.off ? 1 : 0)] : pointAt(x, a.off), q = f === a ? p : y.classList.contains('ed-fig') && !f.cell ? [host, [...host.childNodes].indexOf(y) + (f.off ? 1 : 0)] : pointAt(y, f.off);
    getSelection().setBaseAndExtent(p[0], p[1], q[0], q[1]);
    ed.sel = { a, f, flat: a === f || (a.id === f.id && a.cell === f.cell && a.off === f.off) };
  }
  const inView = (el, block = 'nearest') => el?.scrollIntoView({ block, behavior: smooth() });
  /** Order in the document: [from, to] whichever way the text was selected. */
  function ordered(ed, sel) {
    const i = blockAt(ed, sel.a.id)?.i ?? 0, j = blockAt(ed, sel.f.id)?.i ?? 0;
    return i < j || (i === j && sel.a.off <= sel.f.off) ? [sel.a, sel.f] : [sel.f, sel.a];
  }
  /** A block's Markdown before and after a place in it. */
  function cut(pos) {
    const root = rootOf(pos), [n, o] = pointAt(root, pos.off), r = document.createRange();
    const side = (el, before) => { r.selectNodeContents(el); if (before) r.setEnd(n, o); else r.setStart(n, o); const c = r.cloneContents(); return root.tagName === 'PRE' ? c.textContent : read(c); };
    if (root.tagName !== 'UL' && root.tagName !== 'OL') return { before: side(root, true), after: side(root, false) };
    const lis = [...root.children], li = (n.nodeType === 1 ? n : n.parentElement).closest('li') || lis[Math.min(o, lis.length - 1)] || lis[0], k = lis.indexOf(li), line = x => '  '.repeat(+x.dataset.lv || 0) + read(x);
    const b = side(li, true), a = side(li, false), pad = '  '.repeat(+li.dataset.lv || 0);
    return { li: k, lv: +li.dataset.lv || 0, lineBefore: b, lineAfter: a, up: lis.slice(0, k).map(line), down: lis.slice(k + 1).map(line), before: [...lis.slice(0, k).map(line), pad + b].join('\n'), after: [a, ...lis.slice(k + 1).map(line)].join('\n') };
  }
  /** Read a part back from the page. A waiting target keeps its blocks; what the browser made without an id is a new paragraph. */
  function readPart(ed, part) {
    const host = hostEl(part), was = new Map(ed.parts[part].map(b => [b.id, b])), seen = new Set(), out = []; if (!host) return;
    host.childNodes.forEach(n => {
      if (n.nodeType === 3) { if (n.data.trim()) out.push({ id: uid('b'), kind: 'p', text: read({ childNodes: [n] }) }); return; }
      if (n.nodeType !== 1) return;
      if (n.dataset.lock) { ed.boxes.find(x => x.id === n.dataset.lock)?.ids.forEach(id => { if (was.has(id) && !seen.has(id)) { seen.add(id); out.push(was.get(id)); } }); return; }
      if (n.matches('.ed-box, .ed-start') || n.tagName === 'BR') return;
      let id = n.dataset.id; if (!id || seen.has(id)) n.dataset.id = id = uid('b'); seen.add(id);
      const b = was.get(id) || { id, kind: 'p' };
      if (isIsland(b)) { const next = { ...b, caption: read(n.querySelector('[data-cell="cap"]')).trim() }; if (b.rows) next.rows = b.rows.map((r, i) => r.map((c, j) => { const el = n.querySelector(`[data-cell="${i}.${j}"]`); return el ? read(el).trim() : c; })); out.push(next); }
      else if (b.kind === 'list') out.push({ ...b, text: [...n.querySelectorAll('li')].map(li => '  '.repeat(+li.dataset.lv || 0) + read(li)).join('\n') });
      else if (b.kind === 'code') out.push({ ...b, text: n.textContent.replace(/\n$/, '') });
      else if (b.kind === 'h') out.push({ ...b, text: words(read(n)) });
      else out.push({ ...b, text: read(n) });
    });
    ed.parts[part] = out;
  }

  /* ═══════════════ Undo: one list for typing, structure and the assistant ═══════════════ */
  const snap = (ed, sel = ed.sel) => ({ parts: clone(ed.parts), sel: sel && clone(sel) });
  /** Keep the text as it was before a change; typing in one block within a second or so is one step. */
  function remember(ed, tag, sel) {
    const z = ed.undo.at(-1), id = (sel || ed.sel)?.f.id, now = Date.now();
    if (tag === 'type' && z?.tag === 'type' && z.id === id && now - ed.typedAt < 1200 && !ed.redo.length) { ed.typedAt = now; return z; }
    const step = { ...snap(ed, sel), tag, id }; ed.typedAt = now;
    ed.undo.push(step); if (ed.undo.length > 200) ed.undo.shift();
    ed.redo = []; return step;
  }
  function step(ed, from, to) {
    const s = from.pop(); if (!s) return;
    const now = { ...snap(ed), tag: s.tag, id: s.id, refs: s.refs };
    to.push(now);
    // References a proposal brought go and come back with it.
    if (s.refs?.length) (from === ed.undo ? ed.spec.dropRefs(s.refs.map(r => r.key)) : ed.spec.addRefs(s.refs));
    ed.parts = s.parts; ed.typedAt = 0;
    changed(ed); paint(ed);
    if (s.sel) { setSel(ed, s.sel.a, s.sel.f); inView(rootOf(s.sel.f)); }
    srAnnounce(from === ed.undo ? 'Undone' : 'Redone');
  }
  /** One structural change: remembered, made on the blocks, drawn, saved. `fn` returns where the caret goes: { a, f } or a place. */
  function edit(ed, fn, tag = 'edit') {
    const s = remember(ed, tag, readSel() || ed.sel), to = fn(s);
    if (to === false) { ed.undo.pop(); return false; }
    fill(ed); changed(ed); paint(ed);
    if (to) { setSel(ed, to.a || to, to.f || to.a || to); inView(rootOf(to.f || to.a || to)); }
    return true;
  }

  /* ═══════════════ Keeping the page current ═══════════════ */
  /** A box whose text was changed under it (undo, a version restored) goes. */
  const valid = (ed, x) => (x.ids.every(id => blockAt(ed, id)) && textOf(x.ids.map(id => blockAt(ed, id).b)) === x.was) && (!x.after || blockAt(ed, x.after)) && (!x.before || blockAt(ed, x.before));
  function paint(ed, part) {
    if (live !== ed) return;
    ed.boxes = ed.boxes.filter(x => valid(ed, x) || (x.stop?.(), false));
    const at = document.activeElement?.id;
    (part ? [part] : Object.keys(ed.parts)).forEach(k => { const h = hostEl(k); if (h) h.innerHTML = partHtml(ed, k); });
    if (at?.startsWith('ed-in-')) $('#' + at)?.focus({ preventScroll: true });
    renumber(ed); tools(ed); $$('.ed-ask__in').forEach(grow);
  }
  /** Draw a box again where it stands: the rest of the page, and the caret in it, are left alone. */
  function paintBox(ed, box) {
    const lock = $(`[data-lock="${box.id}"]`), el = $(`.ed-box[data-box="${box.id}"]`);
    if (!lock || !el) { paint(ed, box.part); return; }
    const inside = el.contains(document.activeElement);
    lock.outerHTML = lockHtml(ed, box); el.outerHTML = boxHtml(ed, box);
    const t = $('#ed-in-' + box.id); if (t) grow(t);
    if (inside) focusBox(box);
  }
  /** The text changed: the document is told (it numbers and saves), then the numbers on the page follow. */
  function changed(ed) { ed.rev = ed.spec.change(ed.parts) ?? ed.rev; }
  function renumber(ed) {
    const num = ed.spec.number();
    const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
    $$('.ed-host [data-id][data-level]').forEach(el => { const n = num.head.get(el.dataset.id) || ''; if ((el.dataset.n || '') !== n) { if (n) el.dataset.n = n; else delete el.dataset.n; } });
    $$('.ed-host .ed-fig[data-id]').forEach(el => put(el.querySelector('.ed-cap__n'), `${num.cap.get(el.dataset.id) || ''}.`));
    $$('.ed-host [data-id] .ed-cite[data-key]').forEach(el => { const n = num.cites.indexOf(el.dataset.key) + 1; if (n && num.refs.has(el.dataset.key)) { put(el, `[${n}]`); el.setAttribute('aria-label', say(`Reference ${n}`)); } });
    $$('.ed-host [data-id] .ed-xref[data-name]').forEach(el => { const l = num.names.get(el.dataset.name); if (l) put(el, l); });
  }
  /** The toolbar says what the caret is in. */
  function tools(ed) {
    const bar = $('.ed-bar__row'); if (!bar || live !== ed) return;
    const at = ed.sel && blockAt(ed, ed.sel.f.id), b = at?.b, plain = at && hint(ed, at.part).plain, cell = ed.sel?.f.cell;
    const style = ed.spec.words.styles.find(s => s[0] === (b?.kind === 'h' ? b.level : 0))[1], label = bar.querySelector('.ed-bar__style > span');
    if (label && label.textContent !== style) label.textContent = style;
    const now = readSel(), inText = !!now && now.f.id === b?.id && b.kind !== 'h', on = { bold: inText && document.queryCommandState('bold'), italic: inText && document.queryCommandState('italic'), bullets: b?.kind === 'list' && !b.ordered, numbers: b?.kind === 'list' && b.ordered };
    const off = { undo: !ed.undo.length, redo: !ed.redo.length, style: plain || !!cell, bullets: plain || !!cell, numbers: plain || !!cell, bold: b?.kind === 'h' || b?.kind === 'code', italic: b?.kind === 'h' || b?.kind === 'code' };
    bar.querySelectorAll('[data-ed-tool]').forEach(el => { const k = el.dataset.edTool; if (k in on) el.setAttribute('aria-pressed', !!(ed.sel && on[k])); if (k in off) el.disabled = !!off[k]; });
  }
  /** Which block the ⋯ stands beside. */
  function handle(ed, id) {
    const h = $('#ed-handle'); if (!h || S.menu) return;
    const el = id && blockAt(ed, id)?.part === 'body' ? elOf(id) : null;
    if (!el?.dataset.id) { h.hidden = true; ed.hot = null; return; }
    ed.hot = id; h.hidden = false;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    h.style.top = `${el.offsetTop + (el.classList.contains('ed-fig') ? 0 : parseFloat(getComputedStyle(el).paddingTop) + (line - 28) / 2)}px`;
  }

  /* ═══════════════ Editing on the blocks ═══════════════ */
  const place = (b, off = 0, cell = '') => ({ part: live && blockAt(live, b.id)?.part, id: b.id, cell, off });
  /** Where the caret goes at the start or the end of a block. */
  const edge = (b, end) => (isIsland(b) ? place(b, 0, 'cap') : place(b, end ? visible(b) : 0));
  const visible = b => (b.kind === 'code' || b.kind === 'h' ? b.text.length : b.text.split('\n').reduce((n, l) => n + runs(l.replace(/^ +/, '')).reduce((m, r) => m + (['cite', 'xref', 'math'].includes(r.t) ? 1 : r.s.length), 0) + 1, -1));
  const crosses = (ed, sel) => sel.a.id !== sel.f.id || (blockAt(ed, sel.a.id)?.b.kind === 'list' && cut(sel.a).li !== cut(sel.f).li);
  /** Two texts made one: `x` keeps its kind; a list's further lines stay a list after a paragraph. */
  function joined(x, before, tail, from) {
    if (x.kind === 'list' || from?.kind !== 'list') return [{ ...x, text: before + (x.kind === 'h' ? words(tail) : tail) }];
    const [first, ...rest] = tail.split('\n');
    return [{ ...x, text: before + first }, ...(rest.length ? [{ ...from, id: uid('b'), text: rest.join('\n') }] : [])];
  }
  /** Take out what is selected (it spans blocks); the caret stays where it began. */
  function removeSel(ed, list, sel) {
    const [from, to] = ordered(ed, sel), i = list.findIndex(b => b.id === from.id), j = list.findIndex(b => b.id === to.id);
    if (i < 0 || j < 0 || list.slice(i, j + 1).some(b => boxOf(ed, b.id))) return false;
    const a = list[i], z = list[j], head = isText(a) ? cut(from).before : '', tail = isText(z) ? cut(to).after : '';
    const keepHead = isIsland(a) && from.off, base = isText(a) ? a : { id: uid('b'), kind: 'p' };
    const next = joined(base, head, tail, z);
    list.splice(i, j - i + 1, ...(keepHead ? [a] : []), ...next, ...(isIsland(z) && !to.off && i !== j ? [z] : []));
    return { part: from.part, id: next[0].id, cell: '', off: isText(a) ? from.off : 0 };
  }
  const listOf = ed => ed.parts[ed.sel.f.part];
  function insertText(ed, text) {
    return edit(ed, () => {
      const sel = readSel() || ed.sel, list = ed.parts[sel.a.part]; let at = sel.f;
      if (!sel.flat) { if (sel.a.cell) return false; at = removeSel(ed, list, sel); if (!at) return false; paint(ed, at.part); }
      const b = list.find(x => x.id === at.id), c = cut(at);
      b.text = c.before + text + c.after; return { ...at, off: at.off + text.length };
    });
  }
  /** Enter: a new paragraph, list line, or the line under a heading; in a table the cell below; from a caption, on to the text. */
  function enter(ed) {
    const sel = readSel(); if (!sel) return;
    const { cell } = sel.f, at = blockAt(ed, sel.f.id); if (!at) return;
    if (cell) {
      if (cell === 'cap') { after(ed, at.b.id); return; }
      const [r, c] = cell.split('.').map(Number); if (r + 1 < at.b.rows.length) setSel(ed, place(at.b, 0, `${r + 1}.${c}`)); else rowCol(ed, 'row', at.b.id, r, c); return;
    }
    edit(ed, () => {
      const list = ed.parts[sel.f.part]; let pos = sel.f;
      if (!sel.flat) { pos = removeSel(ed, list, sel); if (!pos) return false; paint(ed, pos.part); }
      const i = list.findIndex(b => b.id === pos.id), b = list[i], c = cut(pos);
      if (isIsland(b)) { const p = { id: uid('b'), kind: 'p', text: '' }; list.splice(pos.off ? i + 1 : i, 0, p); return { ...pos, id: p.id, off: 0 }; }
      if (b.kind === 'code') {
        if (!c.after && /\n$/.test(c.before)) { b.text = c.before.replace(/\n+$/, ''); const p = { id: uid('b'), kind: 'p', text: '' }; list.splice(i + 1, 0, p); return { ...pos, id: p.id, off: 0 }; }
        b.text = `${c.before}\n${c.after}`; return { ...pos, off: pos.off + 1 };
      }
      if (b.kind === 'list') {
        if (!c.lineBefore && !c.lineAfter) {   // an empty line: up a level, then out of the list
          if (c.lv) { b.text = [...c.up, '  '.repeat(c.lv - 1), ...c.down].join('\n'); return pos; }
          const p = { id: uid('b'), kind: 'p', text: '' };
          list.splice(i, 1, ...(c.up.length ? [{ ...b, text: c.up.join('\n') }] : []), p, ...(c.down.length ? [{ ...b, id: uid('b'), text: c.down.join('\n') }] : []));
          return { ...pos, id: p.id, off: 0 };
        }
        b.text = `${c.before}\n${'  '.repeat(c.lv)}${c.after}`; return { ...pos, off: pos.off + 1 };
      }
      const p = { id: uid('b'), kind: 'p', text: c.after.replace(/^\s+/, '') };
      if (b.kind === 'h' && !c.before.trim() && c.after.trim()) { list.splice(i, 0, { ...p, text: '' }); return pos; }
      b.text = b.kind === 'h' ? words(c.before) : c.before.replace(/\s+$/, '');
      // Under a heading that already has an empty place, Enter goes there.
      if (b.kind === 'h' && !p.text && list[i + 1]?.kind === 'p' && !list[i + 1].text) return { ...pos, id: list[i + 1].id, off: 0 };
      list.splice(i + 1, 0, p); return { ...pos, id: p.id, off: 0 };
    });
  }
  /** An empty paragraph after a block, with the caret in it. */
  const after = (ed, id) => edit(ed, () => { const { list, i, part } = blockAt(ed, id), p = { id: uid('b'), kind: 'p', text: '' }; list.splice(i + 1, 0, p); return { part, id: p.id, cell: '', off: 0 }; });
  /** Backspace at the start of a block (dir -1), Delete at its end (dir 1): the two texts become one. */
  function join(ed, dir) {
    const sel = readSel(), at = sel && blockAt(ed, sel.f.id); if (!at) return;
    const { list, i, b } = at, c = isText(b) ? cut(sel.f) : null;
    if (dir < 0 && b.kind === 'list' && c.li > 0) { edit(ed, () => { b.text = [...c.up.slice(0, -1), c.up.at(-1) + c.lineAfter, ...c.down].join('\n'); return { ...sel.f, off: sel.f.off - 1 }; }); return; }
    if (dir > 0 && b.kind === 'list' && c.down.length) { edit(ed, () => { b.text = [...c.up, '  '.repeat(c.lv) + c.lineBefore + c.down[0].trimStart(), ...c.down.slice(1)].join('\n'); return sel.f; }); return; }
    if (dir < 0 && b.kind === 'list') { edit(ed, () => { const p = { id: uid('b'), kind: 'p', text: c.lineAfter }; list.splice(i, 1, p, ...(c.down.length ? [{ ...b, text: c.down.join('\n') }] : [])); return { ...sel.f, id: p.id, off: 0 }; }); return; }
    if (dir < 0 && b.kind === 'h') { edit(ed, () => { Object.assign(b, { kind: 'p' }); delete b.level; return sel.f; }); return; }
    const x = dir < 0 ? list[i - 1] : b, y = dir < 0 ? b : list[i + 1];
    if (!x || !y || boxOf(ed, x.id) || boxOf(ed, y.id)) return;
    if (isIsland(x) || isIsland(y)) {   // beside a table or a figure only an empty paragraph goes
      const gone = isText(b) && !b.text.trim() ? b : null; if (!gone) return;
      edit(ed, () => { list.splice(i, 1); return edge(dir < 0 ? x : y, dir < 0); }); return;
    }
    edit(ed, () => { const end = edge(x, true); list.splice(list.indexOf(x), 2, ...joined(x, x.text, y.text, y)); return end; });
  }
  /** Paragraph ↔ heading ↔ list, for every block the selection touches. */
  function style(ed, to) {
    const sel = ed.sel; if (!sel || sel.f.cell || hint(ed, sel.f.part).plain) return;
    edit(ed, () => {
      const list = listOf(ed), [from, end] = ordered(ed, sel), i = list.findIndex(b => b.id === from.id), j = list.findIndex(b => b.id === end.id), picked = list.slice(i, j + 1);
      if (picked.some(b => boxOf(ed, b.id))) return false;
      const lists = to === 'bullets' || to === 'numbers', ordered_ = to === 'numbers';
      if (lists && picked.every(b => b.kind === 'list' && !!b.ordered === ordered_)) to = 0;   // pressed again: back to paragraphs
      const flat = picked.flatMap(b => (b.kind === 'list' ? b.text.split('\n').map((l, k) => ({ id: k ? uid('b') : b.id, kind: 'p', text: l.trim() })) : [b]));
      let next;
      if (to === 'bullets' || to === 'numbers') {
        next = picked.length === 1 && picked[0].kind === 'list' ? [{ ...picked[0], ordered: ordered_ }] : [];
        if (!next.length) flat.forEach(b => { const z = next.at(-1); if (!isText(b) || b.kind === 'code') next.push(b); else if (z?.kind === 'list') z.text += '\n' + b.text; else next.push({ id: b.id, kind: 'list', ordered: ordered_, text: b.text }); });
      } else next = flat.map(b => (!isText(b) || b.kind === 'code' ? b : to ? { ...b, kind: 'h', level: to, text: words(b.text), numbered: b.kind === 'h' ? b.numbered : true } : { id: b.id, kind: 'p', text: b.text }));
      list.splice(i, j - i + 1, ...next);
      return next.length === 1 && picked.length === 1 ? { a: sel.a, f: sel.f } : edge(next.at(-1), true);
    });
  }
  function toggle(ed, what) {
    const sel = readSel(), b = sel && blockAt(ed, sel.f.id)?.b; if (!b || b.kind === 'h' || b.kind === 'code') return;
    if (sel.flat) { document.execCommand(what); tools(ed); return; }
    remember(ed, 'mark', sel);
    document.execCommand('styleWithCSS', false, false); document.execCommand(what);
  }
  /** Tab in a list: a level down or up. */
  function indent(ed, by) {
    const sel = readSel(), b = sel && blockAt(ed, sel.f.id)?.b; if (b?.kind !== 'list') return;
    const [x, y] = ordered(ed, sel), i = cut(x).li, j = cut(y).li, lines = b.text.split('\n'), lv = l => l.match(/^ */)[0].length >> 1;
    edit(ed, () => {
      let any = false;
      for (let k = i; k <= j; k++) { const n = Math.max(0, Math.min(2, k ? lv(lines[k - 1]) + 1 : 0, lv(lines[k]) + by)); any ||= n !== lv(lines[k]); lines[k] = '  '.repeat(n) + lines[k].trimStart(); }
      if (!any) return false; b.text = lines.join('\n'); return { a: sel.a, f: sel.f };
    });
  }
  function rowCol(ed, op, id, r, c) {
    edit(ed, () => {
      const { b } = blockAt(ed, id), rows = b.rows, w = rows[0].length;
      if (op === 'row') { rows.splice(r + 1, 0, Array(w).fill('')); return place(b, 0, `${r + 1}.${op === 'row' && c < w ? c : 0}`); }
      if (op === 'col') { rows.forEach(x => x.splice(c + 1, 0, '')); return place(b, 0, `${r}.${c + 1}`); }
      if (op === '-row') { if (rows.length < 3 || !r) return false; rows.splice(r, 1); return place(b, 0, `${Math.min(r, rows.length - 1)}.${c}`); }
      if (w < 2) return false; rows.forEach(x => x.splice(c, 1)); return place(b, 0, `${r}.${Math.min(c, w - 2)}`);
    });
  }
  function tab(ed, back) {
    const { f } = ed.sel, b = blockAt(ed, f.id)?.b;
    if (b?.kind === 'list') { indent(ed, back ? -1 : 1); return true; }
    if (b?.kind !== 'table' || !f.cell || f.cell === 'cap') return false;
    const w = b.rows[0].length, [r, c] = f.cell.split('.').map(Number), n = r * w + c + (back ? -1 : 1);
    if (n < 0) return false;
    if (n >= w * b.rows.length) { rowCol(ed, 'row', b.id, r, w); return true; }
    const to = `${Math.floor(n / w)}.${n % w}`; setSel(ed, place(b, 0, to), place(b, lengthOf(rootOf({ id: b.id, cell: to })), to)); return true;
  }
  /** The headings (with what they hold) a heading can change places with; any other block swaps with its neighbour. */
  function move(ed, id, dir) {
    const at = blockAt(ed, id); if (!at || at.part !== 'body') return;
    const { list, i, b } = at, n = b.kind === 'h' ? treeEnd(list, i) - i : 1, to = target(list, i, dir); if (to < 0) return;
    if (list.slice(Math.min(i, to), Math.max(i + n, to)).some(x => boxOf(ed, x.id))) return;
    const keepAt = ed.sel?.f.id === id ? { a: ed.sel.a, f: ed.sel.f } : null;
    edit(ed, () => { const part = list.splice(i, n); list.splice(dir < 0 ? to : to - n, 0, ...part); return keepAt || edge(b, false); });
    srAnnounce(dir < 0 ? 'Moved up' : 'Moved down');
  }
  /** Where it would land (the index it goes before), -1 when it can't move that way. */
  function target(list, i, dir) {
    const b = list[i];
    if (b.kind !== 'h') return dir < 0 ? (i > 1 ? i - 1 : -1) : i + 1 < list.length ? i + 2 : -1;
    if (dir > 0) { const e = treeEnd(list, i); return list[e]?.level === b.level ? treeEnd(list, e) : -1; }
    for (let j = i - 1; j >= 0; j--) if (list[j].kind === 'h') { if (list[j].level === b.level) return j; if (list[j].level < b.level) return -1; }
    return -1;
  }
  function remove(ed, id) {
    const { list, i, b } = blockAt(ed, id), n = b.kind === 'h' ? treeEnd(list, i) - i : 1;
    edit(ed, () => { list.splice(i, n); const near = list[i - 1] || list[i]; return near && !boxOf(ed, near.id) ? edge(near, !!list[i - 1]) : null; });
    srAnnounce(`Deleted. ${keys('⌘Z')} brings it back.`);
  }
  function duplicate(ed, id) {
    edit(ed, () => { const { list, i, b } = blockAt(ed, id), n = b.kind === 'h' ? treeEnd(list, i) : i + 1, copy = clone(list.slice(i, n)).map(x => ({ ...x, id: uid('b'), ...(x.name ? { name: uid(x.kind === 'table' ? 'bang' : 'hinh') } : {}) })); list.splice(n, 0, ...copy); list.slice(i, n).forEach((x, k) => pictures.has(x.id) && pictures.set(copy[k].id, pictures.get(x.id))); return edge(copy[0], false); });
  }
  function addHeading(ed, id, level) {
    edit(ed, () => {
      const { list, i } = blockAt(ed, id); let at = i; if (level === 1) while (at > 0 && !(list[at].kind === 'h' && list[at].level === 1)) at--;
      const h = { id: uid('s'), kind: 'h', level, text: '', numbered: true }; list.splice(treeEnd(list, at), 0, h); return edge(h);
    });
  }

  /* ═══════════════ Insert ═══════════════ */
  /** A block where the caret is: an empty paragraph becomes it, else it goes after. */
  function insertBlock(ed, b) {
    const at = ed.sel && blockAt(ed, ed.sel.f.id), here = at?.part === 'body' ? at : { list: ed.parts.body, i: ed.parts.body.length - 1, b: ed.parts.body.at(-1) };
    edit(ed, () => { const own = here.b.kind === 'p' && !here.b.text.trim(); here.list.splice(own ? here.i : here.i + 1, own ? 1 : 0, b); return b.kind === 'table' ? place(b, 0, '0.0') : edge(b); });
  }
  const NEW = {
    table: () => ({ id: uid('b'), kind: 'table', caption: '', name: uid('bang'), rows: [['', '', ''], ['', '', ''], ['', '', '']] }),
    figure: () => ({ id: uid('b'), kind: 'figure', caption: '', name: uid('hinh'), file: '' }),
  };
  /** A mark at the caret (a citation, a reference to a figure, a gap, a formula), replacing what is selected. `pick` selects
      the words inside it. */
  function insertMark(ed, md) {
    const sel = ed.sel; if (!sel || blockAt(ed, sel.f.id)?.b.kind === 'h' || blockAt(ed, sel.f.id)?.b.kind === 'code') { toast('Put the cursor in a paragraph first.', { tone: 'warning' }); return null; }
    let at = null;
    edit(ed, () => {
      const list = listOf(ed), { b } = blockAt(ed, sel.f.id), [from, to] = ordered(ed, sel); let c, off = from.off;
      if (!sel.flat && sel.a.id !== sel.f.id) { const p = removeSel(ed, list, sel); if (!p) return false; paint(ed, p.part); at = p; c = cut(p); off = p.off; } else c = { ...cut(to), before: cut(from).before };
      const target = blockAt(ed, from.id)?.b || b, lead = c.before && !/[\s(]$/.test(c.before) ? ' ' : '', text = c.before + lead + md + c.after;
      if (from.cell === 'cap') target.caption = text; else if (from.cell) { const [r, k] = from.cell.split('.').map(Number); target.rows[r][k] = text; } else target.text = text;
      const width = runs(md)[0].t === 'gap' ? md.length : 1; at = { ...from, off: off + lead.length + width };
      return runs(md)[0].t === 'gap' ? { a: { ...at, off: at.off - width + md.indexOf(':') + 2 }, f: { ...at, off: at.off - 1 } } : at;
    });
    return at;
  }
  function insert(ed, what) {
    if (what === 'table' || what === 'figure') { insertBlock(ed, NEW[what]()); if (what === 'figure') pickFile(ed.sel.f.id); return; }
    if (what === 'gap') { insertMark(ed, ed.spec.words.gap); return; }
    if (what === 'math') { const at = insertMark(ed, '$x$'); if (!at) return; const chip = [...(rootOf(at)?.querySelectorAll('.ed-math') || [])].find(c => offsetIn(rootOf(at), c, 1) === at.off); if (chip) openPopover(chip); return; }
  }
  const pickFile = id => { const f = $('#ed-file'); if (!f) return; f.dataset.b = id; f.click(); };

  /* ═══════════════ The assistant ═══════════════ */
  /** The place the person points to: selected words, the blocks selected, the paragraph or the section of the caret, or an
      empty place to write in. */
  function pointed(ed) {
    let sel = ed.sel;
    if (!sel || !blockAt(ed, sel.f.id)) {   // no caret yet: the first text on screen
      const top = $('#work-scroll')?.getBoundingClientRect().top ?? 0, el = $$('.ed-host[data-part="body"] > .ed-p[data-id]').find(x => x.getBoundingClientRect().top > top + 60); if (!el) return null;
      const p = { part: 'body', id: el.dataset.id, cell: '', off: 0 }; sel = { a: p, f: p, flat: true };
    }
    const [from, to] = ordered(ed, sel), { list, i, b, part } = blockAt(ed, from.id), j = list.findIndex(x => x.id === to.id);
    if (sel.flat || from.cell || isIsland(b) && i === j) {
      if (b.kind === 'h') return section(ed, b.id);
      if (isIsland(b)) return { part, kind: 'insert', ids: [], before: b.id, about: { instruction: isVi() ? 'Viết một câu dẫn vào hình hoặc bảng ngay phía sau.' : 'Write one sentence that introduces the figure or table right after it.' } };
      if (b.kind === 'code') return { part, kind: 'insert', ids: [], after: b.id };
      return b.text.trim() ? { part, kind: 'replace', ids: [b.id] } : { part, kind: 'insert', ids: [b.id] };
    }
    if (i === j && b.kind === 'p') { const c = { before: cut(from).before, after: cut(to).after }, text = between(from, to); if (c.before.trim() || c.after.trim()) return text.trim() ? { part, kind: 'inline', ids: [b.id], cut: c, text } : null; }
    if (i === j && b.kind === 'h') return section(ed, b.id);
    return { part, kind: 'replace', ids: list.slice(i, j + 1).map(x => x.id) };
  }
  function between(from, to) { const r = document.createRange(), a = pointAt(rootOf(from), from.off), z = pointAt(rootOf(to), to.off); r.setStart(...a); r.setEnd(...z); return read(r.cloneContents()); }
  /** A heading stands for its own text; with none, for the place right under it. */
  function section(ed, id) {
    const { part, list, i } = blockAt(ed, id), own = list.slice(i + 1, ownEnd(list, i));
    if (!own.length) return { part, kind: 'insert', ids: [], after: id, section: true };
    if (own.length === 1 && own[0].kind === 'p' && !own[0].text.trim()) return { part, kind: 'insert', ids: [own[0].id], section: true };
    return { part, kind: 'replace', ids: own.map(b => b.id), section: true };
  }
  /** Open the box at a place; `go` ({ action } or { instruction }) sends at once. */
  function ask(ed, at, go) {
    if (!at) return;
    hideBar(); closeSlash();
    const busy = ed.boxes.find(x => at.ids.some(id => x.ids.includes(id)) || (at.after && x.after === at.after) || (at.before && x.before === at.before));
    if (busy) { focusBox(busy); inView($(`.ed-box[data-box="${busy.id}"]`)); return; }
    ed.boxes = ed.boxes.filter(x => x.phase !== 'ask' || x.words);   // a box nobody wrote in gives way
    const box = { id: uid('x'), phase: 'ask', words: '', back: ed.sel, was: textOf(at.ids.map(id => blockAt(ed, id).b)), ...at };
    if (box.text == null) box.text = box.kind === 'insert' ? '' : box.was;
    ed.boxes.push(box); paint(ed);
    $('#ed-handle')?.setAttribute('hidden', '');
    if (go) send(ed, box, go); else { focusBox(box); inView($(`.ed-box[data-box="${box.id}"]`)); }
  }
  /** Focus in the box: its input (on touch, the main button once there is a proposal: a keyboard would cover it), or Stop. */
  function focusBox(box) {
    const el = $(`.ed-box[data-box="${box.id}"]`); if (!el) return;
    (box.phase === 'working' || (touch() && box.result) ? el.querySelector('.button') : el.querySelector('.ed-ask__in'))?.focus({ preventScroll: true });
  }
  function send(ed, box, go) {
    const { list } = blockAt(ed, box.ids[0] || box.after || box.before) || {}; if (!list) return;
    const first = list.findIndex(b => b.id === (box.ids[0] || box.after || box.before)), last = box.ids.length ? list.findIndex(b => b.id === box.ids.at(-1)) : box.before ? first - 1 : first;
    const lead = textOf(list.slice(0, box.after ? first + 1 : first)), rest = textOf(list.slice(last + 1)), inl = box.kind === 'inline';
    const follow = !go.action && box.result;
    box.req = go;
    const req = { text: box.text, before: (inl ? `${lead}\n\n${box.cut.before}` : lead).slice(-6000), after: (inl ? `${box.cut.after}\n\n${rest}` : rest).slice(0, 3000), inline: inl, ...go, ...(follow ? { draft: go.draft ?? box.result.text } : {}) };
    if (follow) box.req = { ...go, draft: req.draft };
    Object.assign(box, { phase: 'working', step: null, stream: '', note: '', words: '' });
    paintBox(ed, box); focusBox(box); inView($(`.ed-box[data-box="${box.id}"]`));
    const on = ev => {
      if (!ed.boxes.includes(box) || box.phase !== 'working') return;
      if (ev.step) { box.step = ev.step; srAnnounce(stepWords(ev.step)); paintBox(ed, box); return; }
      if (ev.delta) { box.stream += ev.delta; const lock = $(`[data-lock="${box.id}"]`); if (lock) lock.innerHTML = view(ed, box); return; }
      box.stop = null; box.stream = '';
      if (ev.done) {
        box.result = ev.done; box.compare = false;
        box.like = box.kind !== 'insert' && likeness(box.text, ev.done.text) >= 0.5;
        box.phase = 'proposal'; srAnnounce('A new version is ready.');
      } else if (ev.note) { box.phase = box.result ? 'proposal' : 'ask'; box.note = ev.note; box.words = go.instruction || ''; } else { box.phase = 'error'; box.words = go.instruction || ''; }
      paintBox(ed, box); inView($(`.ed-box[data-box="${box.id}"]`));
    };
    box.stop = ed.spec.suggest(req, { part: box.part, box: box.id, section: list.slice(0, first + 1).findLast(b => b.kind === 'h')?.id }, on);
  }
  function halt(ed, box) { box.stop?.(); Object.assign(box, { stop: null, stream: '', phase: box.result ? 'proposal' : 'ask', words: box.result ? '' : box.req?.instruction || '' }); paintBox(ed, box); focusBox(box); }
  /** Take the proposal: one step, its references with it. */
  function take(ed, box) {
    if (!box.result) return;
    const { text, refs = [] } = box.result; ed.boxes = ed.boxes.filter(x => x !== box); ed.sel = box.back || ed.sel;
    edit(ed, s => {
      s.refs = ed.spec.addRefs(refs);
      const at = blockAt(ed, box.ids[0] || box.after || box.before), { list, i, part } = at;
      if (box.kind === 'inline') { const md = box.cut.before + text; at.b.text = md + box.cut.after; return { part, id: at.b.id, cell: '', off: visible({ kind: 'p', text: md }) }; }
      const next = parse(text).map((b, k) => { const was = blockAt(ed, box.ids[k])?.b; return was?.kind === b.kind ? { ...was, ...b, id: was.id } : b; });
      if (box.ids.length) list.splice(i, box.ids.length, ...next); else list.splice(box.before ? i : i + 1, 0, ...next);
      return next.length ? { ...edge(next.at(-1), true), part } : null;
    }, 'take');
    srAnnounce(`The new text is in. ${keys('⌘Z')} takes it back.`);
  }
  function drop(ed, box) {
    box.stop?.(); ed.boxes = ed.boxes.filter(x => x !== box); paint(ed);
    if (box.back && rootOf(box.back.f)) setSel(ed, box.back.a, box.back.f);
  }
  A['ed-box'] = el => {
    const ed = live, box = ed?.boxes.find(x => x.id === el.dataset.box); if (!box) return;
    const what = el.dataset.do;
    if (what === 'send') { const t = $('#ed-in-' + box.id), v = t?.value.trim(); if (!v) { t?.focus(); return; } send(ed, box, { instruction: v }); }
    else if (what === 'quick') { const { action, instruction } = quick(ed, box)[+el.dataset.i]; send(ed, box, action ? { action } : { instruction }); }
    else if (what === 'stop') halt(ed, box);
    else if (what === 'again') send(ed, box, box.req);
    else if (what === 'use') take(ed, box);
    else if (what === 'drop') drop(ed, box);
    else if (what === 'compare') { box.compare = !box.compare; paintBox(ed, box); inView($(`.ed-box[data-box="${box.id}"]`)); $(`.ed-box[data-box="${box.id}"] .ed-box__cmp`)?.focus({ preventScroll: true }); }
  };
  A['ed-write'] = el => { if (live) ask(live, section(live, el.dataset.b), { action: 'CONTINUE' }); };
  const grow = t => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; };

  /* ═══════════════ Over the selection: the assistant's actions, then bold and italic ═══════════════ */
  let pressing = false;
  const hideBar = () => $('#ed-sel')?.remove();
  function selBar(ed) {
    const s = getSelection(), sel = ed.sel;
    if (!s?.rangeCount || s.isCollapsed || pressing || !hostOf(s.anchorNode) || !sel || sel.flat || !String(s).trim()) { hideBar(); return; }
    const b = blockAt(ed, sel.a.id)?.b, one = sel.a.id === sel.f.id; if (one && (b?.kind === 'h' || b?.kind === 'code')) { hideBar(); return; }
    // A gap selected by a click is there to be typed over: no bar in the way.
    if (s.anchorNode.parentElement.closest('.ed-gap') || GAP_ALONE.test(String(s).trim())) { hideBar(); return; }
    let el = $('#ed-sel'); const cell = !!sel.a.cell;
    if (!el || el.dataset.cell !== String(cell)) {
      el?.remove(); el = document.createElement('div'); el.id = 'ed-sel'; el.className = 'ed-sel'; el.dataset.cell = cell; el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Selected text');
      const t = (label, tool, o = {}) => btn(label, { v: 'ghost', size: 'sm', act: 'ed-tool', ...o, data: { tool, ...o.data } });
      el.innerHTML = (cell ? '' : t('Edit with AI', 'ask', { icon: 'quill', cls: 'ed-sel__ask' }) + EDITS.map(([a, l]) => t(l, 'quick', { data: { action: a } })).join('')) + `<span class="ed-sel__marks">${t('', 'bold', { icon: 'bold', tip: 'Bold' })}${t('', 'italic', { icon: 'italic', tip: 'Italic' })}</span>`;
      $('#frame').append(el);
    }
    el.classList.toggle('ed-sel--dock', phone());
    if (phone()) { const v = window.visualViewport; el.style.cssText = `bottom:${Math.max(0, innerHeight - (v ? v.height + v.offsetTop : innerHeight))}px`; return; }
    const r = s.getRangeAt(0).getBoundingClientRect(), fr = $('#frame').getBoundingClientRect(), pane = $('#work-scroll')?.getBoundingClientRect() || fr, w = el.offsetWidth, top = r.top - fr.top - el.offsetHeight - 8, low = pane.top - fr.top + 64;
    el.hidden = r.bottom < pane.top + 48 || r.top > pane.bottom; if (el.hidden) return;
    el.style.left = `${Math.max(8, Math.min(fr.width - w - 8, r.left - fr.left + r.width / 2 - w / 2))}px`;
    el.style.top = `${top < low ? Math.min(r.bottom - fr.top + 8, fr.height - el.offsetHeight - 8) : top}px`;
  }

  /* ═══════════════ "/" in an empty paragraph ═══════════════ */
  const slashItems = ed => [...ed.spec.words.styles.slice(1).map(([v, l]) => ({ label: l, icon: 'heading', run: () => style(ed, v) })),
    { label: 'List', icon: 'list', run: () => style(ed, 'bullets') }, { label: 'Table', icon: 'table', run: () => insert(ed, 'table') }, { label: 'Figure', icon: 'image', run: () => insert(ed, 'figure') }, { label: 'Formula', icon: 'function', run: () => insert(ed, 'math') },
    { label: 'AI writes on', icon: 'quill', run: () => ask(ed, pointed(ed), { action: 'CONTINUE' }) }];
  let slash = null;   // { id, sel, items }
  function closeSlash() { if (!slash) return; slash = null; $('#ed-slash')?.remove(); $$('.ed-host[aria-controls]').forEach(h => ['aria-controls', 'aria-activedescendant', 'aria-expanded'].forEach(a => h.removeAttribute(a))); }
  function openSlash(ed, b) {
    const q = fold(b.text.slice(1).trim()), items = slashItems(ed).filter(x => fold(`${say(x.label)} ${x.label}`).includes(q)); if (!items.length) { closeSlash(); return; }
    slash = { ed, id: b.id, items, sel: 0 }; drawSlash();
  }
  function drawSlash() {
    let el = $('#ed-slash'); if (!el) { el = document.createElement('div'); el.id = 'ed-slash'; el.className = 'menu ed-slash'; el.setAttribute('role', 'listbox'); el.setAttribute('aria-label', 'Insert'); $('#frame').append(el); }
    el.innerHTML = slash.items.map((x, i) => `<button type="button" class="${cx('menu-item', i === slash.sel && 'is-on')}" role="option" id="ed-slash-${i}" aria-selected="${i === slash.sel}" tabindex="-1" data-act="ed-slash" data-i="${i}">${ic(x.icon)}<span class="grow truncate">${esc(x.label)}</span></button>`).join('');
    const r = elOf(slash.id)?.getBoundingClientRect(), fr = $('#frame').getBoundingClientRect(); if (!r) return;
    const below = r.bottom - fr.top + 6, fits = below + el.offsetHeight < fr.height - 8;
    el.style.left = `${Math.max(8, Math.min(r.left - fr.left, fr.width - el.offsetWidth - 8))}px`; el.style.top = `${fits ? below : Math.max(8, r.top - fr.top - el.offsetHeight - 6)}px`;
    const h = elOf(slash.id).closest('.ed-host'); h.setAttribute('aria-controls', 'ed-slash'); h.setAttribute('aria-expanded', 'true'); h.setAttribute('aria-activedescendant', `ed-slash-${slash.sel}`);
    $(`#ed-slash-${slash.sel}`)?.scrollIntoView({ block: 'nearest' });
  }
  function chooseSlash(i) {
    const { ed, id, items } = slash, at = blockAt(ed, id); closeSlash(); if (!at) return;
    at.b.text = ''; paint(ed, at.part); setSel(ed, edge(at.b)); items[i].run();
  }
  A['ed-slash'] = el => slash && chooseSlash(+el.dataset.i);

  /* ═══════════════ Typing ═══════════════ */
  /** After the browser has typed: read it back; then what typing alone means (a marker at the start of a line, "/", a gap that is
      no longer one). */
  function typed(ed, part, e) {
    remember(ed, 'type', ed.before);
    readPart(ed, part);
    ed.sel = readSel() || ed.sel;
    const at = ed.sel && blockAt(ed, ed.sel.f.id), b = at?.b, el = b && elOf(b.id);
    if (el && isText(b)) el.classList.toggle('is-empty', !b.text.trim());
    if (el && isIsland(b)) el.querySelector('[data-cell="cap"]').classList.toggle('is-empty', !b.caption);
    if (b && !e.isComposing && e.inputType !== 'insertCompositionText') {
      if (b.kind === 'p' && !hint(ed, part).plain && e.data === ' ' && ed.sel.flat) {
        const m = cut(ed.sel.f).before.match(/^(#{1,3}|[-*]|1[.)]) $/);
        if (m) { b.text = b.text.slice(m[0].length); const to = m[1][0] === '#' ? { kind: 'h', level: m[1].length, numbered: true, text: words(b.text) } : { kind: 'list', ordered: m[1][0] === '1' }; ed.undo.push({ ...snap(ed), tag: 'auto', id: b.id }); Object.assign(b, to); fill(ed); changed(ed); paint(ed, part); setSel(ed, edge(b)); return; }
      }
      if (b.kind === 'p' && !hint(ed, part).plain && b.text[0] === '/' && b.text.length < 24 && (slash || b.text === '/')) openSlash(ed, b); else closeSlash();
      const stale = [...(el?.querySelectorAll('.ed-gap') || [])].some(m => !GAP_ALONE.test(m.textContent)), fresh = isText(b) && b.kind !== 'code' && b.kind !== 'h' && runs(b.text).filter(r => r.t === 'gap').length !== (el?.querySelectorAll('.ed-gap').length || 0);
      if (stale || fresh) { const to = ed.sel; el.innerHTML = b.kind === 'list' ? listHtml(runs(b.text), b.ordered, ctxFor(ed)) : inline(b.text, ctxFor(ed)) || '<br>'; setSel(ed, to.a, to.f); }
    }
    changed(ed); renumber(ed); tools(ed);
  }
  document.addEventListener('beforeinput', e => {
    const host = hostOf(e.target), ed = edOf(host); if (!ed) return;
    const t = e.inputType, sel = readSel(); ed.before = sel; if (sel) ed.sel = sel;
    if (t === 'historyUndo' || t === 'historyRedo') { e.preventDefault(); t === 'historyUndo' ? step(ed, ed.undo, ed.redo) : step(ed, ed.redo, ed.undo); return; }
    if (t.startsWith('format')) { if (t !== 'formatBold' && t !== 'formatItalic') e.preventDefault(); return; }
    if (e.isComposing || !sel) return;
    if (t === 'insertParagraph' || t === 'insertLineBreak') { e.preventDefault(); enter(ed); return; }
    if (t === 'insertFromPaste' || t === 'insertFromDrop' || t === 'deleteByDrag') { e.preventDefault(); return; }
    const b = blockAt(ed, sel.f.id)?.b;
    if (!sel.flat) {
      if (!crosses(ed, sel) && !(isIsland(b) && !sel.a.cell)) return;
      e.preventDefault();
      if (t.startsWith('delete')) edit(ed, () => removeSel(ed, ed.parts[sel.a.part], sel)); else if (e.data) insertText(ed, e.data);
      return;
    }
    if (isIsland(b) && !sel.f.cell) { e.preventDefault(); if (t.startsWith('delete')) remove(ed, b.id); return; }
    if (!t.startsWith('delete') || sel.f.cell) return;
    const back = !/Forward/.test(t), c = b.kind === 'list' ? cut(sel.f) : null;
    if (back ? (c ? !c.lineBefore : !sel.f.off) : c ? !c.lineAfter : sel.f.off >= lengthOf(rootOf(sel.f))) { e.preventDefault(); join(ed, back ? -1 : 1); }
  });
  document.addEventListener('input', e => {
    if (e.target.matches?.('.ed-ask__in')) { const box = live?.boxes.find(x => x.id === e.target.dataset.box); if (box) box.words = e.target.value; grow(e.target); return; }
    const host = hostOf(e.target), ed = edOf(host); if (ed) typed(ed, host.dataset.part, e);
  });
  document.addEventListener('compositionend', e => { const host = hostOf(e.target), ed = edOf(host); if (ed) setTimeout(() => typed(ed, host.dataset.part, { data: null })); });
  document.addEventListener('paste', e => {
    const host = hostOf(e.target), ed = edOf(host); if (!ed) return;
    e.preventDefault();
    const text = (e.clipboardData?.getData('text/plain') || '').replace(/\r/g, ''), sel = readSel(); if (!text.trim() || !sel) return;
    ed.sel = sel; const b = blockAt(ed, sel.f.id).b;
    if (sel.f.cell || b.kind === 'h') { document.execCommand('insertText', false, text.replace(/\s+/g, ' ')); return; }
    if (b.kind === 'code' || !text.trim().includes('\n')) { insertText(ed, b.kind === 'code' ? text : text.trim()); return; }
    // Several lines: each paragraph on its own (one per line, as Word and web pages give them).
    const blocks = parse(/\n\s*\n/.test(text) ? text : text.replace(/^(?!\s*(?:[-*|]|\d+[.)]))(.*\S)$/gm, '$1\n'));
    edit(ed, () => {
      const list = ed.parts[sel.a.part]; let at = sel.f; if (!sel.flat) { at = removeSel(ed, list, sel); if (!at) return false; paint(ed, at.part); }
      const i = list.findIndex(x => x.id === at.id), here = list[i];
      if (here.kind === 'list') { const c = cut(at); here.text = c.before + blocks.map(x => x.text || '').filter(Boolean).join('\n') + c.after; return edge(here, true); }
      const c = cut(at), next = hint(ed, at.part).plain ? blocks.filter(isText).map(x => ({ id: x.id, kind: 'p', text: x.text })) : blocks;
      list.splice(i, 1, ...[c.before.trim() && { ...here, text: c.before }, ...next, c.after.trim() && { ...here, id: uid('b'), text: c.after }].filter(Boolean)); return edge(next.at(-1), true);
    });
  });
  ['dragstart', 'drop'].forEach(t => document.addEventListener(t, e => { if (hostOf(e.target)) e.preventDefault(); }));

  document.addEventListener('keydown', e => {
    const ed = live; if (!ed?.can || !ed.parts) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase(), inBox = e.target.closest?.('.ed-box'), stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (inBox) {
      const box = ed.boxes.find(x => x.id === inBox.dataset.box); if (!box || e.isComposing) return;
      if (e.key === 'Escape') { stop(); box.phase === 'working' ? halt(ed, box) : drop(ed, box); }
      else if (e.key === 'Enter' && mod) { stop(); take(ed, box); }
      else if (e.key === 'Enter' && !e.shiftKey && e.target.matches('.ed-ask__in')) { stop(); A['ed-box']({ dataset: { box: box.id, do: 'send' } }); }
      else if (mod && k === 'z' && e.target.matches('.ed-ask__in')) return;
      return;
    }
    if (S.modal || S.drawer || S.palette || S.menu || S.popover) return;
    const host = hostOf(e.target), free = host || !e.target.closest?.('input, textarea, select, [contenteditable]');
    if (!free) return;
    if (host) ed.sel = readSel() || ed.sel;
    if (mod && k === 'j') { stop(); ask(ed, pointed(ed)); return; }
    if (mod && k === 'z') { stop(); e.shiftKey ? step(ed, ed.redo, ed.undo) : step(ed, ed.undo, ed.redo); return; }
    if (!host) return;
    const chip = e.target.closest('[data-md]'); if (chip && (e.key === 'Enter' || e.key === ' ')) { stop(); press(chip); return; }
    if (slash) {
      const n = slash.items.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); slash.sel = (slash.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; drawSlash(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { stop(); chooseSlash(slash.sel); return; }
      if (e.key === 'Escape') { stop(); closeSlash(); return; }
    }
    if (mod && e.key === 'Enter') { const box = ed.boxes.filter(x => x.result && x.phase === 'proposal').at(-1); if (box) { stop(); take(ed, box); } return; }
    if (mod && e.altKey && /^Digit[0-3]$/.test(e.code)) { stop(); style(ed, +e.code.slice(5)); return; }
    if (mod && (k === 'b' || k === 'i')) { stop(); toggle(ed, k === 'b' ? 'bold' : 'italic'); return; }
    if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && ed.sel) { stop(); move(ed, ed.sel.f.id, e.key === 'ArrowUp' ? -1 : 1); return; }
    if (e.key === 'Tab' && !mod && ed.sel && tab(ed, e.shiftKey)) { stop(); return; }
    if (e.key === 'Escape' && $('#ed-sel')) { stop(); const s = ed.sel; hideBar(); if (s) setSel(ed, s.f); }
  }, true);

  /* ═══════════════ Pointer, caret ═══════════════ */
  function press(chip) {
    if (chip.matches('.ed-cite[data-key]')) live.spec.openRef(chip.dataset.key);
    else if (chip.matches('.ed-xref[data-name]')) { const b = live.parts.body.find(x => x.name === chip.dataset.name); if (b) reveal(b.id, true); }
    else if (chip.matches('.ed-math')) openPopover(chip);
  }
  document.addEventListener('click', e => {
    const host = hostOf(e.target); if (!host || live?.key !== host.dataset.ed) return;
    const chip = e.target.closest('[data-md]'); if (chip && !chip.dataset.popover) { press(chip); return; }
    const gap = live.can && e.target.closest('.ed-gap'), s = getSelection();
    if (gap && s.isCollapsed && gap.closest('[data-id]')) { s.setBaseAndExtent(gap, 0, gap, gap.childNodes.length); live.sel = readSel(); }
  });
  // A press on a tool keeps the text selected.
  document.addEventListener('mousedown', e => { if (e.target.closest?.('.ed-bar__row, #ed-sel, #ed-slash') && !e.target.closest('input, textarea')) e.preventDefault(); });
  document.addEventListener('pointerdown', e => { if (hostOf(e.target)) { pressing = true; hideBar(); } if (slash && !e.target.closest('#ed-slash')) closeSlash(); });
  document.addEventListener('pointerup', () => { if (!pressing) return; pressing = false; setTimeout(() => live?.can && selBar(live)); });
  let frame = 0;
  document.addEventListener('selectionchange', () => {
    const ed = live; if (!ed?.can) return;
    const n = getSelection()?.anchorNode; if (!n || !hostOf(n)) { if (!document.activeElement?.closest?.('#ed-sel')) hideBar(); return; }
    ed.sel = readSel() || ed.sel;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { if (live !== ed) return; $$('.ed-host .is-here').forEach(x => x.classList.remove('is-here')); const el = ed.sel && elOf(ed.sel.f.id); el?.classList.add('is-here'); tools(ed); selBar(ed); if (!pressing && ed.sel) handle(ed, ed.sel.f.id); });
  });
  document.addEventListener('pointermove', e => {
    const wrap = e.target.closest?.('.ed-body'); if (!wrap || !live?.can || e.pointerType === 'touch' || e.buttons || e.target.closest('.ed-handle')) return;
    const el = [...(wrap.querySelector('.ed-host')?.children || [])].find(x => { const r = x.getBoundingClientRect(); return e.clientY >= r.top - 4 && e.clientY < r.bottom + 4; });
    if (el?.dataset.id && el.dataset.id !== live.hot) handle(live, el.dataset.id);
  });
  document.addEventListener('scroll', e => { if (e.target.id === 'work-scroll') { closeSlash(); if ($('#ed-sel') && live) selBar(live); } }, true);
  window.addEventListener('hashchange', () => { hideBar(); closeSlash(); live = null; });
  /* Left and right move between the tools (Tab leaves the row). */
  document.addEventListener('keydown', e => {
    const row = e.target.closest?.('.ed-bar__row, .ed-sel'); if (!row || S.menu || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const f = $$('button:not([disabled])', row).filter(x => x.offsetParent), i = f.indexOf(e.target); if (i < 0) return;
    e.preventDefault(); f[(i + (e.key === 'ArrowRight' ? 1 : -1) + f.length) % f.length].focus();
  });

  /* ═══════════════ Tools and menus ═══════════════ */
  const back = ed => { if (ed.sel && rootOf(ed.sel.f)) setSel(ed, ed.sel.a, ed.sel.f); };
  A['ed-tool'] = el => {
    const ed = live, t = el.dataset.tool; if (!ed?.can) return;
    if (t === 'undo') step(ed, ed.undo, ed.redo); else if (t === 'redo') step(ed, ed.redo, ed.undo);
    else if (t === 'ask') { back(ed); ask(ed, pointed(ed)); } else if (t === 'quick') { back(ed); ask(ed, pointed(ed), { action: el.dataset.action }); }
    else { back(ed); if (t === 'bold' || t === 'italic') toggle(ed, t); else style(ed, t); }
  };
  MENUS['ed-style'] = () => { const ed = live, b = ed.sel && blockAt(ed, ed.sel.f.id)?.b, now = b?.kind === 'h' ? b.level : 0; return ed.spec.words.styles.map(([v, l]) => ({ label: l, meta: keys(`⌥⌘${v}`), checked: v === now, run: () => { back(ed); style(ed, v); } })); };
  MENUS['ed-insert'] = () => {
    const ed = live, num = ed.spec.number(), plain = ed.sel && hint(ed, ed.sel.f.part).plain, none = label => [{ label, disabled: true }];
    const caps = ed.parts.body.filter(b => isIsland(b) && num.cap.has(b.id)), refs = ed.spec.refs();
    const own = (text, run) => ({ html: `<span class="grow truncate" translate="no">${esc(text)}</span>`, run });
    return [
      ...(plain ? [] : [{ label: 'Table', icon: 'table', run: () => insert(ed, 'table') }, { label: 'Figure', icon: 'image', run: () => insert(ed, 'figure') }]),
      { label: 'Formula', icon: 'function', run: () => insert(ed, 'math') },
      { label: inLang('Citation', 'Trích dẫn'), icon: 'quote', sub: [...(refs.length ? refs.map(r => own(`${r.n ? `[${r.n}] ` : ''}${r.label}`, () => insertMark(ed, `[@${r.key}]`))) : none('No reference yet')), { sep: true }, { label: 'Add reference', icon: 'plus', run: () => ed.spec.newRef() }] },
      { label: 'Mention a figure or table', icon: 'link', sub: caps.length ? caps.map(b => own(`${num.cap.get(b.id)}. ${b.caption}`, () => { b.name ||= uid(b.kind === 'table' ? 'bang' : 'hinh'); insertMark(ed, `[#${b.name}]`); })) : none('No figure or table yet') },
      { label: 'A gap to fill in later', icon: 'circle-dashed', run: () => insert(ed, 'gap') },
    ];
  };
  /** The one ⋯ of a block: the assistant first, then what can be done with it. */
  MENUS['ed-block'] = el => {
    const ed = live, id = el.dataset.at === 'caret' ? ed.sel?.f.id || ed.parts.body[0]?.id : ed.hot, at = id && blockAt(ed, id); if (!at || at.part !== 'body') return [];
    const { list, i, b } = at, sel = ed.sel?.f.id === id ? ed.sel.f : null, [r, c] = sel?.cell && sel.cell !== 'cap' ? sel.cell.split('.').map(Number) : [(b.rows?.length || 1) - 1, (b.rows?.[0].length || 1) - 1];
    const on = () => { ed.sel = sel ? ed.sel : { a: edge(b), f: edge(b), flat: true }; };
    const moves = [{ label: 'Move up', icon: 'arrow-up', meta: keys('⌥↑'), disabled: target(list, i, -1) < 0, run: () => move(ed, id, -1) }, { label: 'Move down', icon: 'arrow-down', meta: keys('⌥↓'), disabled: target(list, i, 1) < 0, run: () => move(ed, id, 1) }];
    if (b.kind === 'h') {
      const at_ = section(ed, id), words_ = at_.kind === 'insert' ? 'Write this section' : 'Rewrite this section', name = ed.spec.words.styles.find(s => s[0] === 1)[1];
      return [{ label: words_, icon: 'quill', run: () => ask(ed, at_, { action: at_.kind === 'insert' ? 'CONTINUE' : 'IMPROVE' }) }, { sep: true }, ...moves, { sep: true },
        { label: 'Add section', icon: 'plus', run: () => addHeading(ed, id, Math.max(2, b.level)) }, { label: 'Add chapter', icon: 'plus', run: () => addHeading(ed, id, 1) },
        { label: inLang('Numbered', 'Đánh số'), icon: 'list-ordered', checked: !!b.numbered, run: () => edit(ed, () => { b.numbered = !b.numbered; return null; }) }, { sep: true },
        { label: b.level === 1 ? 'Delete chapter' : 'Delete section', icon: 'trash', danger: true, run: () => remove(ed, id) }];
    }
    return [
      ...(b.kind === 'code' ? [] : [{ label: isIsland(b) ? 'Introduce it in a sentence' : 'Ask AI', icon: 'quill', meta: isIsland(b) ? '' : keys('⌘J'), run: () => { on(); const p = isIsland(b) ? pointed({ ...ed, sel: { a: edge(b), f: edge(b), flat: true } }) : pointed(ed); ask(ed, p, isIsland(b) ? p.about : null); } }, { sep: true }]),
      ...(b.kind === 'table' ? [{ label: 'Add row', icon: 'plus', run: () => rowCol(ed, 'row', id, r, c) }, { label: 'Add column', icon: 'plus', run: () => rowCol(ed, 'col', id, r, c) }, { label: 'Delete row', icon: 'minus', disabled: b.rows.length < 3 || !r, run: () => rowCol(ed, '-row', id, r, c) }, { label: 'Delete column', icon: 'minus', disabled: b.rows[0].length < 2, run: () => rowCol(ed, '-col', id, r, c) }, { sep: true }] : []),
      ...(b.kind === 'figure' ? [{ label: b.file ? 'Choose another picture' : 'Choose picture', icon: 'image', run: () => pickFile(id) }, { sep: true }] : []),
      ...moves, { label: 'Duplicate', icon: 'copy', run: () => duplicate(ed, id) }, ...(isText(b) && b.kind !== 'code' ? [] : [{ label: 'Paragraph below', icon: 'plus', run: () => after(ed, id) }]),
      { sep: true }, { label: 'Delete', icon: 'trash', danger: true, run: () => remove(ed, id) }];
  };
  A['ed-pic'] = el => pickFile(el.dataset.b);
  A['ed-pic-picked'] = el => {
    const ed = live, file = el.files?.[0], at = ed && blockAt(ed, el.dataset.b); el.value = ''; if (!at || !file) return;
    if (!/^image\//.test(file.type)) { toast('Choose a picture: PNG, JPEG, GIF or WebP.', { tone: 'danger' }); return; }
    pictures.set(at.b.id, URL.createObjectURL(file)); edit(ed, () => { at.b.file = file.name; return edge(at.b); });
  };
  /** A formula is written in a small field beside it and shown as it reads. */
  PO['ed-math'] = chip => ({ title: 'Formula', width: 320, body: `<div class="ed-mathbox">${input({ id: 'ed-math-in', value: chip.dataset.md.slice(1, -1), attrs: 'data-input="ed-math" data-enter="popover-close" spellcheck="false" aria-label="Formula"', placeholder: 'x^2 + y^2 = r^2', autofocus: true })}<p class="description">${esc('Write powers as x^2, indices as x_1, fractions as \\frac{a}{b}.')}</p></div>` });
  A['ed-math'] = el => {
    const chip = popoverTrigger(), ed = live, v = el.value.replace(/\$/g, '').trim(); if (!chip || !ed || !v) return;
    remember(ed, 'type'); chip.dataset.md = `$${v}$`; chip.innerHTML = mathHtml(v); chip.setAttribute('aria-label', `${say('Formula')}: ${v}`);
    const host = chip.closest('.ed-host'); readPart(ed, host.dataset.part); changed(ed);
  };

  /* ═══════════════ For the page that holds it ═══════════════ */
  /** After the page is drawn: this is the editor in use; a caret that was in the text is there again. */
  function mount(key) {
    const ed = editors.get(key); if (!ed) return;
    live = ed; if (!ed.can) return;
    $$('.ed-ask__in').forEach(grow);
    if (ed.refocus && ed.sel && rootOf(ed.sel.f)) setSel(ed, ed.sel.a, ed.sel.f);
    ed.refocus = false; tools(ed); handle(ed, ed.sel?.f.id);
  }
  /** Bring a block into view with the caret in it; `pick`: 'gap' selects its gap, ready to be typed over. */
  function reveal(id, flash, pick) {
    const el = elOf(id), at = live && blockAt(live, id); if (!el || !at) return;
    inView(el, 'center');
    if (live.can && el.dataset.id) {
      setSel(live, edge(at.b, at.b.kind === 'p')); const gap = pick === 'gap' && el.querySelector('.ed-gap');
      if (gap) { getSelection().setBaseAndExtent(gap, 0, gap, gap.childNodes.length); live.sel = readSel(); }
    }
    if (flash) { el.classList.remove('is-found'); void el.offsetWidth; el.classList.add('is-found'); setTimeout(() => el.classList.remove('is-found'), 1400); }
  }
  X.editor = {
    open, mount, reveal, toolbar, body: bodyHtml, host: hostHtml, parse, blockMd, textOf, inline, words, visible, pictures,
    /** For the Keyboard shortcuts dialog, while a document is open for writing. */
    shortcuts: () => (live?.can ? [['Ask AI', '⌘ J'], ['Use the new version', '⌘ ↵'], ['Heading level', '⌥ ⌘ 1–3'], ['Back to a paragraph', '⌥ ⌘ 0'], ['Move the block up or down', '⌥ ↑ ↓'], ['Undo', '⌘ Z'], ['Redo', '⇧ ⌘ Z']] : []),
    insert: md => (live ? insertMark(live, md) : null),
  };
})();

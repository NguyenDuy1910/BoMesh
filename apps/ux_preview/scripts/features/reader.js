/* Reader — the universal resource reader (/doc/:id?anchor&q&page&from&v&ask).
   The document's Original fills the reader — the one rendering of a document (backend document_viewer.md "Reading (web)"):
   PDF pages (Word and slides as their printed pages) with a slim viewer bar, a spreadsheet grid, or a flowing text view. One
   header row carries Ask (primary), Save and ⋯ (on phones it shrinks to title + icons and slides away while reading down);
   editors rename the document by clicking its title. Citations open here marked where indexing located them
   ("Citations open in the Original"): boxes over the PDF pages, tinted cells in the grid, the quote in a text view — ?anchor
   (a passage of this document) or every passage a conversation cites in it (?from), stepped through one at a time; ?q marks a
   search's words, ?page opens a page. One side panel opens on demand with Tabs Ask · About · Related: Ask answers in place
   from the document's own chunks and cites their passages (the header's Ask, the selection toolbar, and ?ask=1 — "Ask about
   this document" from anywhere); About holds details and versions (⋯ → About this document); Related lists resources and
   conversations. ?v= shows an older revision: the header and trust follow it, Ask and Save stay with the current one. Back
   appears only when the breadcrumb doesn't lead where the reader came from.
   Documents that aren't published (submissions, changes requested, declined,
   unpublished) open as a preview for their contributor and the base's reviewers
   only: lifecycle, who can see it, Track / Revise / Review — no Ask, save or collect.
   Document model: X.docModel (documents.js). Shared pieces: X.cite (content.js), X.res (resources.js), X.ctb (contribute.js).
   Prefix: rdr-. */
(() => {
  'use strict';

  const RAIL_MIN = 1024;
  const frameW = () => $('#frame')?.clientWidth || innerWidth;
  /** Content first: the side panel (Ask · About · Related) opens on demand and closes when another document opens. */
  const rdrUi = () => ui('rdr', { rail: false, tab: 'ask', hit: 0, hitKey: '', doc: '' });
  const railOpen = u => !!u.rail;
  /** A new document starts with the panel closed. */
  const forDoc = (u, id) => { if (u.doc !== id) Object.assign(u, { doc: id, rail: false, tab: 'ask', renaming: '', cleared: '' }); return u; };
  /** Ask thread per document (transient view state). */
  const askUi = id => ui('rdrAsk-' + id, { q: '', thread: [] });
  const dot = '<span class="res-dot" aria-hidden="true">·</span>';
  const clip = (s, n = 240) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
  const firstSentence = s => clip(String(s).split(/(?<=[.!?])\s+(?=[A-ZĐ“"(\d])/)[0] || String(s));

  /* Where "Back" goes: the page the reader was opened from (captured before the router renders). */
  let origin = '';
  window.addEventListener('hashchange', e => {
    const from = decodeURI((e.oldURL || '').split('#')[1] || ''), to = decodeURI(location.hash.slice(1));
    if (to.startsWith('/doc/') && from && !from.startsWith('/doc/')) origin = from;
  }, true);
  /** Back only where the breadcrumb doesn't already lead: from a conversation ("Back to conversation"), search, My library or
      a space. From Browse the breadcrumb's Knowledge is the way back, so Back would only repeat it. */
  function backBtn(conv) {
    if (conv) return iconBtn('arrow-left', 'Back to conversation', { href: '/chat/' + conv.id, cls: 'rdr-back' });
    if (!origin || /^\/knowledge(\?|$)/.test(origin)) return '';
    return iconBtn('arrow-left', 'Back', { act: 'rdr-back', cls: 'rdr-back' });
  }
  /** Phones: the header slides away while reading down and comes back on the way up (HeroUI Navbar shouldHideOnScroll). */
  let headHidden = false;

  /* ═══════════════ Marks ═══════════════
     A citation is marked where indexing located it (its highlights); a search (?q) is matched as text in what's shown. */
  /** What a search marks: the phrase when the document has it, else its words (3+ letters). */
  function needles(q, text) {
    q = (q || '').trim(); if (!q) return [];
    return fold(text).includes(fold(q)) ? [q] : tokens(q).filter(t => t.length >= 3);
  }
  /* Applied to text nodes after render (accent-insensitive), so markup is never broken. */
  function markHits(root, list) {
    if (!root) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const nds = list.map(fold).filter(Boolean);
    nodes.forEach(n => {
      if (n.parentElement?.closest('.doc-run, .doc-foot, .doc-viewer__bar, .doc-fx, .doc-mail, .rdr-banners')) return;
      const text = n.nodeValue, low = fold(text); let ranges = [];
      if (low.length !== text.length) return;
      nds.forEach(nd => { let i = 0; while ((i = low.indexOf(nd, i)) !== -1) { ranges.push([i, i + nd.length]); i += nd.length; } });
      if (!ranges.length) return;
      ranges.sort((a, b) => a[0] - b[0]); ranges = ranges.filter((r, i) => !i || r[0] >= ranges[i - 1][1]);
      const frag = document.createDocumentFragment(); let at = 0;
      ranges.forEach(([s, e]) => { if (s > at) frag.append(text.slice(at, s)); const mk = document.createElement('mark'); mk.className = 'evidence'; mk.textContent = text.slice(s, e); frag.append(mk); at = e; });
      if (at < text.length) frag.append(text.slice(at));
      n.replaceWith(frag);
    });
    return $$('mark.evidence', root);
  }

  /** A cited quote in a text view (a text representation gets no highlights): marked where it is — the whole paragraph when
      bold or a link inside it splits the words across elements. */
  function markQuote(root, quote) {
    const direct = markHits(root, [quote]);
    if (direct.length || !root) return direct;
    const q = fold(quote).replace(/\s+/g, ' ').trim(), head = q.slice(0, 60);
    const el = [...root.querySelectorAll('p, li, td, th, h2, h3')].find(e => { const t = fold(e.textContent).replace(/\s+/g, ' '); return t.includes(q) || t.includes(head); });
    if (!el) return [];
    const mk = document.createElement('mark'); mk.className = 'evidence';
    while (el.firstChild) mk.append(el.firstChild);
    el.append(mk);
    return [mk];
  }

  /** Mock indexing: where each block sits on its PDF page, as fractions of the page from its top-left corner — measured once per
      document version on an offscreen render of the pages at their own size (the engine reads it from the parse, or from the
      PDF's text layer). Keys are the pages' data-b blocks: { [key]: { pageNumber, box } }. */
  function locate(doc) {
    const m = X.docModel(doc);
    if (m.located) return m.located;
    const out = m.located = {};
    if (m.marks !== 'boxes') return out;
    const host = document.createElement('div');
    host.className = 'doc-fixed';
    host.style.cssText = 'position:absolute;left:-12000px;top:0;width:1200px;visibility:hidden;pointer-events:none;contain:layout';
    host.innerHTML = viewerHtml(m, { zoom: 1 }, { bar: false });
    document.body.append(host);
    const f = v => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
    host.querySelectorAll('.doc-page[data-n]').forEach(pg => {
      const r = pg.getBoundingClientRect();
      pg.querySelectorAll('[data-b]').forEach(el => {
        const b = el.getBoundingClientRect();
        // A block's box, a hair wider than its text like a parser's provenance box (not taller: rows of a table touch).
        out[el.dataset.b] = { pageNumber: +pg.dataset.n, box: { left: f((b.left - r.left - 4) / r.width), top: f((b.top - r.top) / r.height), right: f((b.right - r.left + 4) / r.width), bottom: f((b.bottom - r.top) / r.height) } };
      });
    });
    host.remove();
    return out;
  }
  /** Mark a document's citations on its Original (`root`): every box drawn over its page, every cell range tinted, every quote
      of a text view marked — the citation in focus (`at`) stronger. Returns what to bring into view for the citation in focus
      (its first box, its page when only the page is known, its first cell, its quote), or null when it can't be marked there
      (no highlight, a range outside the grid): then the reader shows its quote. */
  function markCites(root, doc, cites, at) {
    if (!root) return null;
    const text = X.docModel(doc).marks === 'quote';
    let focus = null;
    cites.forEach((c, i) => {
      const on = i === at; let first = null;
      (c.highlights || []).forEach(h => {
        if (h.pageNumber) {
          const pg = root.querySelector(`.doc-page[data-n="${h.pageNumber}"]`); if (!pg) return;
          let layer = pg.querySelector(':scope > .doc-hls');
          if (!layer) { layer = document.createElement('div'); layer.className = 'doc-hls'; layer.setAttribute('aria-hidden', 'true'); pg.append(layer); }
          (h.boxes || []).forEach(b => {
            const s = document.createElement('span');
            s.className = cx('doc-hl', on && 'is-focus');
            s.style.cssText = `left:${b.left * 100}%;top:${b.top * 100}%;width:${(b.right - b.left) * 100}%;height:${(b.bottom - b.top) * 100}%`;
            layer.append(s); first ||= s;
          });
          first ||= pg;
        } else if (h.sheet) {
          const grid = [...root.querySelectorAll('.doc-sheet[data-sheet]')].find(g => g.dataset.sheet === h.sheet), r = X.a1.range(h.cellRange);
          if (!grid || !r) return;
          grid.querySelectorAll('tr[data-r]').forEach(tr => {
            const n = +tr.dataset.r; if (n < r.r1 || n > r.r2) return;
            tr.querySelectorAll('td[data-c]').forEach(td => {
              const c0 = +td.dataset.c, c1 = c0 + (td.colSpan || 1) - 1; if (c1 < r.c1 || c0 > r.c2) return;
              td.classList.add('is-cited'); if (on) td.classList.add('is-focus'); first ||= td;
            });
          });
        }
      });
      if (text && !c.highlights?.length && c.quote) { const mk = markQuote(root, c.quote); if (on) mk.forEach(x => x.classList.add('is-focus')); first ||= mk[0] || null; }
      if (on) focus = first;
    });
    return focus;
  }
  /** Bring a mark into view: vertically in `scroller`, and sideways in a wide grid. */
  function bringMark(scroller, el, smooth = false) {
    X.content.reveal(scroller, el, smooth);
    const grid = el.closest?.('.doc-sheet');
    if (grid && el.tagName === 'TD') grid.scrollTo({ left: Math.max(0, el.offsetLeft - 48), behavior: smooth ? 'smooth' : 'instant' });
  }
  /** Where citations are marked (.doc-fixed), PDF pages keep their own size, like a PDF viewer: scaled down to fit a narrower
      view (zoom applies on top), so the regions indexing recorded stay on their words at every width. */
  const PAGE_W = { slide: 960 };
  function fit(root) {
    (root ? $$('.doc-viewer__pages', root) : []).filter(el => el.closest('.doc-fixed')).forEach(el => {
      const v = el.parentElement, cs = getComputedStyle(v), w = v.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const page = PAGE_W[[...v.classList].find(k => k.startsWith('doc-viewer--'))?.slice(12)] || 816;
      el.style.setProperty('--doc-fit', String(Math.min(1, w / page)));
    });
  }
  window.addEventListener('resize', () => { fit($('#rdr-scroll')); fit($('#layer .pv-doc')); });

  /* ═══════════════ Ask: answers grounded in the document's passages ═══════════════ */
  const PROMPTS = {
    policy: ['What are the deadlines?', 'Who does this apply to?', 'What do I need to do?', 'Summarize this'],
    procedure: ['What do I need to do?', 'What are the deadlines?', 'Summarize this'],
    form: ['What do I need to do?', 'Summarize this'],
    calendar: ['What are the key dates?', 'Summarize this'],
    announcement: ['What do I need to do?', 'What are the deadlines?', 'Summarize this'],
    guide: ['What are the key steps?', 'What are the deadlines?', 'Summarize this'],
    lecture: ['Explain the key idea simply', 'Give me 3 practice questions', 'Summarize this'],
    syllabus: ['How is the course assessed?', 'What are the learning outcomes?', 'Summarize this'],
    lab: ['What do I need to prepare?', 'What are the safety rules?', 'Summarize this'],
    paper: ['What’s the method and main result?', 'What are the limitations?', 'Summarize this'],
    dataset: ['What’s in the dataset?', 'How can I use it?', 'Summarize this'],
    default: ['Summarize this', 'What do I need to do?'],
  };
  Object.assign(PROMPTS, { handbook: PROMPTS.guide, thesis: PROMPTS.paper, report: PROMPTS.paper, protocol: PROMPTS.procedure, exam: PROMPTS.lecture, assignment: PROMPTS.procedure });
  const promptsFor = doc => PROMPTS[res(doc).kind] || PROMPTS.default;

  const stem = w => { let s = w.length > 4 ? w.replace(/(ations?|ments?|ings?|als?|ies|ied|es|ed|s|y)$/, '') : w; if (s.length < 4) s = w.replace(/s$/, ''); return s; };
  const TIME_G = /\b(week \d+|weeks \d+|\d+ (working )?days?|within|no later than|before|by the end|deadline|until|closes?|opens?|january|february|march|april|may|june|july|august|september|october|november|december|\d{1,2}\/\d{1,2})\b|tuần \d+|trước (ngày|cuối)/gi;
  const STRONG_TIME = /no later than|deadline|within \d|by the end|before|until|closes|trước/i;
  const WHO_RE = /appl(y|ies) to|eligib|who can|enrolled|full-time|all (students|employees|staff|undergraduate)/i;
  const ACT_RE = /\b(must|should|need to|submit|send|request|pay|register|complete|bring|book|arrive)\b|mang theo|có mặt|nộp|đăng ký|báo cho|hoàn thành/i;
  const INTENT = { time: new Set(['deadlin', 'date', 'due', 'time', 'key', 'when']), who: new Set(['appl', 'eligibl']) };
  const timeScore = text => { const n = (String(text).match(TIME_G) || []).length; return n ? 0.5 + Math.min(n, 3) * 0.2 + (STRONG_TIME.test(text) ? 0.5 : 0) : 0; };

  /** A cited passage of the answer: the chunk as a citation (its refs and the highlights indexing located), what it says. */
  const cite = (doc, b, n) => ({ n, ...X.cite.fromChunk(doc, b), text: b.text, kind: b.kind });
  /** Table rows read as one passage: "Final exam 40%, Midterm exam 20%". */
  const rowValues = b => b.text.split(' · ').map(p => p.split(': ').slice(1).join(': ')).join(' ');
  function mergeRows(picks, blocks) {
    const out = [];
    picks.forEach(b => {
      if (b.kind !== 'row') { if (!out.includes(b)) out.push(b); return; }
      if (out.some(x => x.kind === 'row' && x.refs[0] === b.refs[0])) return;
      const rows = blocks.filter(x => x.kind === 'row' && x.refs[0] === b.refs[0]);
      // The rows read as one passage are located as all of them: one range of the sheet (first row's first cell to the last
      // row's last), or every row's box on the page.
      const a = rows[0].at, z = rows.at(-1).at;
      const at = a?.cellRange && z?.cellRange ? { sheet: a.sheet, cellRange: `${a.cellRange.split(':')[0]}:${z.cellRange.split(':').at(-1)}` } : { boxes: rows.map(x => x.at?.box).filter(Boolean) };
      out.push({ ...b, text: rows.map(rowValues).join(', '), quote: rows[0].quote, at });
    });
    return out;
  }

  /** Mock answer engine: intent → the document's chunks → a short lead plus cited bullets, or an honest miss. */
  function answer(doc, q) {
    const m = X.docModel(doc), blocks = m.chunks.filter(b => ['p', 'li', 'row'].includes(b.kind) && b.text.trim()), r = res(doc);
    if (!blocks.length) return { none: true };
    const mk = (b, n) => cite(doc, b, n);
    /** A cited answer: a short lead (from the first passage unless given) and the passages as numbered quotes. leadFrom marks the
        quote the lead was taken from, so it isn't shown twice. */
    const result = (mode, picks, lead) => {
      const cites = picks.map((b, i) => mk(b, i + 1)), first = cites.find(c => c.kind !== 'row') || cites[0];
      return { mode, lead: lead || (first.kind === 'row' ? `${first.location}: ${first.text}.` : firstSentence(first.text)), leadCite: first.n, leadFrom: lead ? 0 : first.n, quotes: cites.map(c => c.n), cites };
    };
    // Sections: the headings the chunks sit under (the document's title isn't a section).
    const title = X.plainOf(m.nodes.find(n => n.kind === 'HEADING')?.runs || []);
    const sections = [...new Set(blocks.map(b => b.location))].filter(t => t && t !== title).map(t => ({ title: t, blocks: blocks.filter(b => b.location === t) }));
    const passage = q.match(/^Explain this passage:\s*“([\s\S]+)”$/);
    if (passage) {
      const sel = fold(passage[1].replace(/…$/, '')).slice(0, 60);
      const i = blocks.findIndex(b => fold(b.text).includes(sel) || sel.includes(fold(b.text).slice(0, 40)));
      if (i >= 0) {
        const b = blocks[i], next = blocks[i + 1] && blocks[i + 1].location === b.location ? blocks[i + 1] : null;
        const point = b.kind === 'row' ? rowValues(b) : firstSentence(b.text);
        const page = X.cite.highlightsOf(doc, b).find(h => h.pageNumber)?.pageNumber;
        return result('explain', [b, ...(next ? [next] : [])], page ? `This is from “${b.location}” on page ${page}. The key point: ${point}` : `This is from “${b.location}”. The key point: ${point}`);
      }
      q = passage[1];
    }
    if (/summar|overview|tl;?dr|main points|what is this( about)?\??$/i.test(q)) {
      const picks = sections.length ? sections.slice(0, 5).map(s => s.blocks[0]) : blocks.slice(0, 3);
      const cites = picks.map((b, i) => mk(b, i + 1));
      return { mode: 'summary', lead: r.summary, list: cites.map(c => ({ text: (sections.length ? `${c.location}: ` : '') + (c.kind === 'row' ? rowValues(c) : firstSentence(c.text)), n: c.n })), cites };
    }
    if (/practice|quiz|test me|self-check|exam questions/i.test(q)) {
      const self = sections.find(s => /self-check|questions/i.test(s.title));
      const T = [h => `Explain “${h}” in your own words.`, h => `What is the most important rule or idea in “${h}”, and why?`, h => `Give an example that applies “${h}”.`];
      const items = self ? self.blocks.slice(0, 3).map(b => ({ text: b.text, b }))
        : sections.filter(s => !/^(contact|questions|where to get help|references?|purpose|overview)$/i.test(s.title)).slice(0, 3).map((s, i) => ({ text: T[i](s.title), b: s.blocks[0] }));
      if (!items.length) return { none: true };
      const cites = items.map((x, i) => mk(x.b, i + 1));
      return { mode: 'practice', lead: `Here are ${items.length} practice questions from this document:`, list: items.map((x, i) => ({ text: x.text, n: i + 1 })), ordered: true, cites };
    }
    if (/explain|key idea|simply|in simple/i.test(q)) {
      const s = [/key idea/i, /overview|purpose|abstract|description|introduction/i].map(re => sections.find(x => re.test(x.title))).find(Boolean) || sections[0];
      if (s) {
        const after = sections[sections.indexOf(s) + 1];
        const picks = mergeRows([...s.blocks.slice(0, 2), ...(after ? [after.blocks[0]] : [])], blocks);
        const res0 = result('explain', picks);
        return { ...res0, lead: `In short: ${res0.lead}` };
      }
    }
    if (/what do i (need|have) to do|next steps|what should i do|action/i.test(q)) {
      const ranked = blocks.map((b, i) => ({ b, i, s: (ACT_RE.test(b.text) ? 1 : 0) + (b.kind === 'li' ? 0.6 : 0) + (/\b(must|need to|should)\b/i.test(b.text) ? 0.4 : 0) }))
        .filter(x => x.s >= 1).sort((a, c) => c.s - a.s || a.i - c.i).slice(0, 3).sort((a, c) => a.i - c.i).map(x => x.b);
      if (ranked.length) {
        const cites = ranked.map((b, i) => mk(b, i + 1));
        return { mode: 'action', lead: 'Here’s what this document asks you to do:', list: cites.map(c => ({ text: firstSentence(c.text), n: c.n })), cites };
      }
    }
    // Retrieval: rare query words count more (idf), headings mark the section, intent boosts dates or audience.
    const time = /\b(when|deadlines?|due|dates?|how long|by when)\b/i.test(q), who = /\bwho\b|appl(y|ies) to|eligib/i.test(q);
    const toks = [...new Set(tokens(q).map(stem))].filter(t => !(time && INTENT.time.has(t)) && !(who && INTENT.who.has(t)));
    const need = Math.max(1, Math.ceil(toks.length * 0.5));
    const folded = blocks.map(b => [fold(b.text), fold(b.location)]);
    const idf = Object.fromEntries(toks.map(t => [t, Math.log(1 + blocks.length / Math.max(1, folded.filter(([x, h]) => x.includes(t) || h.includes(t)).length))]));
    const scored = blocks.map((b, i) => {
      const [text, head] = folded[i]; let hits = 0, s = 0;
      toks.forEach(t => { const inT = text.includes(t), inH = head.includes(t); if (inT || inH) hits++; s += idf[t] * ((inT ? 1 : 0) + (inH ? 0.8 : 0)); });
      if (doc.summary && b.text === doc.summary) s *= 0.6;
      const boost = (time ? timeScore(b.text) : 0) + (who && (WHO_RE.test(b.text) || /scope|who|eligib/i.test(b.location)) ? 1.2 : 0);
      return { b, i, hits, s: s + boost, boost };
    });
    let qual = toks.length ? scored.filter(x => x.hits >= need) : [];
    if (time || who) { const boosted = qual.filter(x => x.boost > 0); qual = boosted.length ? boosted : qual.length ? qual : scored.filter(x => x.boost > 0); }
    if (!qual.length) return { none: true };
    qual.sort((a, c) => c.s - a.s || a.i - c.i);
    const best = qual[0].s;
    return result('answer', mergeRows(qual.filter(x => x.s >= best * 0.6).slice(0, 3).map(x => x.b), blocks));
  }

  /** A passage marker in an answer: marks that passage on the document beside the panel. */
  const citeBtn = c => `<button type="button" class="rdr-cite" data-act="rdr-cite" data-cite="${esc(X.cite.data(c))}" data-tip="${esc(X.cite.where(c) || 'Show passage')}" aria-label="Show passage ${c.n}">${c.n}</button>`;
  function answerHtml(t) {
    const a = t.a;
    if (a.none) return `<div class="rdr-a"><p class="rdr-a__lead">This document doesn’t cover that.</p><div class="rdr-a__actions">${btn('Search all knowledge', { size: 'sm', icon: 'search', act: 'rdr-ask-all', data: { q: t.q } })}</div></div>`;
    const byN = n => a.cites.find(c => c.n === n);
    const list = a.list?.length ? `<${a.ordered ? 'ol' : 'ul'} class="rdr-a__list">${a.list.map(x => `<li>${esc(x.text)} ${citeBtn(byN(x.n))}</li>`).join('')}</${a.ordered ? 'ol' : 'ul'}>` : '';
    // The lead already says what its passage says (with its marker): that passage isn't repeated as a quote card.
    const lead = fold(a.lead);
    const said = c => c.n === a.leadFrom || lead.includes(fold(firstSentence(c.text)).slice(0, 60));
    const shown = (a.quotes || []).map(byN).filter(c => c && !said(c));
    const quotes = shown.length ? `<div class="rdr-quotes">${shown.map(c => `<button type="button" class="rdr-quote" data-act="rdr-cite" data-cite="${esc(X.cite.data(c))}"><span class="rdr-quote__n">${c.n}</span><span class="rdr-quote__body"><span class="rdr-quote__text" translate="no">“${esc(clip(c.text, 280))}”</span>${X.cite.where(c) ? `<span class="rdr-quote__meta">${X.cite.whereHtml(c)}</span>` : ''}</span></button>`).join('')}</div>` : '';
    return `<div class="rdr-a"><p class="rdr-a__lead">${esc(a.lead)}${a.leadCite ? ' ' + citeBtn(byN(a.leadCite)) : ''}</p>${list}${quotes}</div>`;
  }
  function askPane(doc) {
    const a = askUi(doc.id);
    if (!a.thread.length) return `<div class="rdr-ask-empty"><div class="rdr-ask-empty__title">Try asking</div>
      <div class="rdr-prompts">${promptsFor(doc).map(p => `<button type="button" class="rdr-prompt" data-act="rdr-ask-prompt" data-q="${esc(p)}"><span>${esc(p)}</span>${ic('arrow-right', 'i-xs')}</button>`).join('')}</div></div>`;
    const done = !a.thread.some(t => t.pending);
    return `<div class="rdr-thread" aria-live="polite">${a.thread.map(t => `<div class="rdr-turn"><div class="rdr-q">${esc(t.q)}</div>${t.pending
      ? `<div class="rdr-typing" role="status"><span class="rdr-dots" aria-hidden="true"><i></i><i></i><i></i></span>Reading the document…</div>`
      : answerHtml(t)}</div>`).join('')}
      ${done ? `<div class="rdr-ask-foot">${btn('Continue in chat', { size: 'sm', icon: 'message', act: 'rdr-ask-chat' })}${btn('Clear', { size: 'sm', v: 'ghost', act: 'rdr-ask-clear' })}</div>` : ''}</div>`;
  }
  let stick = false;
  function ask(doc, q) {
    q = String(q || '').trim(); if (!q || !doc) return;
    const a = askUi(doc.id), u = rdrUi(); if (a.thread.some(t => t.pending)) return;
    const turn = { q, pending: true }; a.thread.push(turn); a.q = '';
    u.rail = true; u.tab = 'ask'; stick = true; refresh();
    setTimeout(() => { turn.a = answer(doc, q); turn.pending = false; stick = true; if (S.cur?.r.page === 'docViewer') refresh(); }, 600);
  }

  /* ═══════════════ Rail panes ═══════════════ */
  const railSec = (title, body, extra = '') => `<section class="rdr-sec"><div class="rdr-sec__head"><h3 class="rdr-sec__title">${esc(title)}</h3>${extra}</div>${body}</section>`;
  function aboutPane(doc, query) {
    const r = res(doc), kb = r.kb, edit = X.res.canEditRes(doc), owner = kbRole(kb) === 'owner' && !kb.personal;
    const acts = [
      r.source.url && btn('Copy source link', { v: 'ghost', size: 'sm', icon: 'link', act: 'rdr-copy-source', data: { id: doc.id } }),
      owner && btn('Manage access', { v: 'ghost', size: 'sm', icon: 'lock', href: kbManageHref(kb, 'access') }),
    ].filter(Boolean).join('');
    const viewing = +query.v || r.version;
    const versions = [...r.versions].sort((a, b) => b.v - a.v).map(v => {
      const cur = v.v === r.version, on = v.v === viewing;
      const trail = cur ? chip('Current', { size: 'sm', tone: on ? 'accent' : 'default' }) : on ? chip('Viewing', { size: 'sm', tone: 'accent' }) : linkBtn('View', { act: 'rdr-version', data: { v: v.v } });
      return `<li class="${cx('rdr-ver', on && 'is-on')}"><span class="rdr-ver__v num">v${v.v}</span><span class="rdr-ver__body"><span class="rdr-ver__note">${esc(v.note || (v.v === 1 ? 'First version' : 'Updated'))}</span><span class="rdr-ver__meta">${esc(fmtDate(v.at))}${v.by ? ' · ' + esc(v.by) : ''}</span></span><span class="rdr-ver__trail">${trail}</span></li>`;
    }).join('');
    return railSec('Details', X.res.details(doc), edit ? btn('Edit', { v: 'ghost', size: 'sm', icon: 'pencil', act: 'res-edit', data: { id: doc.id }, aria: 'aria-label="Edit details"' }) : '') + (acts ? `<div class="rdr-acts">${acts}</div>` : '') + railSec('Version history', `<ol class="rdr-vers">${versions}</ol>`);
  }
  function relatedPane(doc) {
    const related = relatedResources(doc, 6);
    const convs = citingConvs(doc);
    const none = t => `<p class="rdr-none">${esc(t)}</p>`;
    return railSec('Related resources', related.length ? X.res.rows(related, { compact: true }) : none('Nothing related yet.'))
      + railSec('Cited in your conversations', convs.length ? list(convs.slice(0, 6).map(c => item({ lead: itemIcon('message', '', 'sm'), title: esc(c.title || 'Conversation'), desc: esc(rel(c.at)), href: '/chat/' + c.id })), 'list--plain rdr-list') : none('Not cited in your conversations yet.'));
  }

  /* ═══════════════ States ═══════════════ */
  /** Processing state as a quiet note above the Original: the file can always be opened; search, Ask and citations wait for
      processing (with the editor's fix as its action). */
  function procNote(doc, edit) {
    const fix = edit ? X.docFix(doc, { size: 'sm' }) : '';
    switch (doc.status) {
      case 'processing': return alertBox('accent', 'Processing', 'Its content, search and Ask will be ready in a few minutes.', '', { icon: 'loader' });
      case 'pending': return alertBox('default', 'Not processed yet', 'Its content, search and Ask work once it’s processed.', fix, { icon: 'clock' });
      case 'failed': return alertBox('danger', 'Processing failed', esc(doc.error || 'The file couldn’t be processed.') + ' Search and Ask don’t include it.', fix);
      default: return '';
    }
  }
  const unavailable = (title, desc, actions) => `<div class="rdr-msg">${emptyState({ icon: 'lock', title, desc, actions, boxed: true })}</div>`;
  function noAccess(doc, kb) {
    const role = kbRole(kb);
    crumbs([{ label: 'Knowledge', to: '/knowledge' }, { label: 'Not available' }]);
    if (role === null) return unavailable('This document isn’t available', 'It may have been removed, or it isn’t shared with you.', btn('Go to Browse', { v: 'primary', href: '/knowledge' }));
    const pending = D.requests.find(r => r.kb === kb.id && r.user === me().id && r.status === 'pending');
    return unavailable('You don’t have access to this document', `It’s in ${esc(kb.name)}, which is restricted.`, pending ? chip('Access requested', { tone: 'warning', icon: 'clock' }) : btn('Request access', { v: 'primary', icon: 'lock', act: 'kb-request', data: { kb: kb.id } }));
  }
  /* ═══════════════ Original (native viewer) ═══════════════
     The document the way its own app shows it (format from X.docFormat): PDF and Word pages with their print chrome, a slide
     deck, a spreadsheet with a formula bar and sheet tabs, or a continuous Markdown / web page / plain text / email. Paged
     formats get a slim viewer bar: where you are and zoom — nothing the header already says. */
  const PAGED = ['pdf', 'docx', 'slide'];
  const ZOOMS = [0.75, 0.9, 1, 1.15, 1.3, 1.5];
  const countNoun = m => (m.format === 'slide' ? 'slide' : PAGED.includes(m.format) ? 'page' : '');
  function viewerHtml(m, u, { bar: withBar = true } = {}) {
    const f = m.format;
    if (f === 'sheet') {
      const hdr = /<tr class="doc-sheet__hdr"[^>]*><td[^>]*>1<\/td><td[^>]*>([\s\S]*?)<\/td>/.exec(m.pages[0]?.html || '')?.[1] || '';
      return `<div class="doc-viewer doc-viewer--sheet"><div class="doc-fx" role="group" aria-label="Formula bar"><span class="doc-fx__ref" id="doc-cell-ref">A1</span><span class="doc-fx__fn" aria-hidden="true">fx</span><span class="doc-fx__val" id="doc-cell-val" translate="no">${hdr}</span></div>${m.pages.map(p => `<div class="${cx('doc-page', p.cls)}" data-page="${p.no}" translate="no">${p.html}</div>`).join('')}</div>`;
    }
    if (!PAGED.includes(f)) return `<article class="doc-viewer doc-viewer--flow doc-viewer--${f}" translate="no">${m.pages.map(p => `<section class="${cx('doc-page', p.cls)}" data-page="${p.no}">${p.html}</section>`).join('')}</article>`;
    const zoom = ZOOMS.includes(u.zoom) ? u.zoom : 1, zi = ZOOMS.indexOf(zoom), noun = countNoun(m);
    let pages = '', prev = 0;
    m.pages.forEach((p, i) => {
      const n = f === 'slide' ? i + 1 : p.no;
      if (f !== 'slide' && p.no > prev + 1) pages += `<div class="doc-gap">${p.no - 1 === prev + 1 ? `Page ${prev + 1}` : `Pages ${prev + 1}–${p.no - 1}`}</div>`;
      pages += `<div class="${cx('doc-page', p.cls)}" data-page="${p.no}" data-n="${n}">${p.html}</div>`;
      prev = p.no;
    });
    if (f !== 'slide' && m.count > prev) pages += `<div class="doc-gap">${prev + 1 === m.count ? `Page ${m.count}` : `Pages ${prev + 1}–${m.count}`}</div>`;
    const label = noun === 'slide' ? 'Slide' : 'Page';
    const bar = `<div class="doc-viewer__bar"><span class="doc-viewer__where num" id="doc-page-n" data-label="${label}" data-count="${m.count}" data-n="1" aria-live="polite">${label} 1 of ${m.count}</span>
      <div class="doc-viewer__zoom" role="group" aria-label="Zoom">${iconBtn('minus', 'Zoom out', { size: 'sm', act: 'rdr-zoom', data: { dir: -1 }, disabled: zi <= 0 })}<button type="button" class="doc-viewer__pct num" data-act="rdr-zoom" data-dir="0" data-tip="Reset zoom">${Math.round(zoom * 100)}%</button>${iconBtn('plus', 'Zoom in', { size: 'sm', act: 'rdr-zoom', data: { dir: 1 }, disabled: zi >= ZOOMS.length - 1 })}</div></div>`;
    return `<div class="doc-viewer doc-viewer--${f}">${withBar ? bar : ''}<div class="doc-viewer__pages" style="--doc-zoom:${zoom}" translate="no">${pages}</div></div>`;
  }
  const skelPage = () => `<div class="doc-page" aria-busy="true" aria-label="Loading"><div class="stack gap-12"><span class="skeleton skeleton--title" style="width:55%"></span>${[92, 86, 95, 70, 0, 40, 90, 84, 60].map(w => w ? `<span class="skeleton skeleton--line" style="width:${w}%"></span>` : '<span style="height:12px"></span>').join('')}</div></div>`;
  /** The cover the list already had (no extra request), drawn as the document's first page at reading size: its image, else its text in
      the format's shape — a page with the title and first lines, a slide with its title and bullets, the first sheet's top-left cells.
      While the file loads (`loading`), a paged document gets a sized blank after it, so nothing moves when the pages arrive. No cover → a
      skeleton page while loading, else nothing. */
  function coverPages(doc, { loading = true } = {}) {
    const c = X.res?.cover(doc), f = X.docFormat?.(doc);
    if (!c || c.kind === 'IMAGE') return loading ? skelPage() : '';
    const busy = loading ? ' aria-busy="true" aria-label="Loading"' : '';
    const head = c.title ? `<h2>${esc(c.title)}</h2>` : '';
    let page, cls;
    if (c.image?.html) { cls = c.image.cls; page = c.image.html; }
    else if (c.kind === 'SHEET') {
      const cols = Math.max(...c.cells.map(r => r.length));
      cls = 'doc-page--sheet';
      page = `<div class="doc-sheet"><table><thead><tr><th class="doc-sheet__rn"></th>${'ABCDE'.slice(0, cols).split('').map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${c.cells.map((r, i) => `<tr${i ? '' : ' class="doc-sheet__hdr"'}><td class="doc-sheet__rn">${i + 1}</td>${Array.from({ length: cols }, (_, j) => `<td>${esc(r[j] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    } else if (c.kind === 'SLIDE') { cls = 'doc-page--slide'; page = head + (c.lines.length ? `<ul>${c.lines.slice(0, 5).map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''); }
    else { cls = 'doc-page--' + f; page = head + c.lines.map(l => `<p>${esc(l)}</p>`).join(''); }
    const first = `<div class="${cx('doc-page doc-page--cover', cls)}">${page}</div>`;
    if (f === 'sheet') return `<div class="doc-viewer doc-viewer--sheet"${busy} translate="no">${first}</div>`;
    if (!PAGED.includes(f)) return `<article class="doc-viewer doc-viewer--flow doc-viewer--${f}"${busy} translate="no">${first}</article>`;
    return `<div class="doc-viewer doc-viewer--${f}"><div class="doc-viewer__pages"${busy} translate="no">${first}${loading ? `<div class="${cx('doc-page doc-page--blank', cls)}"></div>` : ''}</div></div>`;
  }
  /* ═══════════════ The file, processed or not (GetItemPreview → one of six representations) ═══════════════
     The preview engine turns every supported format into PDF, IMAGE, TABLE, TEXT, MEDIA or ARCHIVE once per revision (when the
     content arrives), so the viewer below only ever branches on those six. PDFs, pictures and playable media are shown as they are;
     Office, OpenDocument, RTF, web pages and e-mail are converted to PDF, spreadsheets (xlsx, xlsm, xls) and CSV to a table, text and code to clean
     UTF-8, ZIP files to their entry list. Anything else is offered as a download. */
  const AS_IS = 1, MADE = 2;
  const REPRESENTATION = {
    pdf: ['PDF', AS_IS], doc: ['PDF', MADE], docx: ['PDF', MADE], odt: ['PDF', MADE], rtf: ['PDF', MADE], ppt: ['PDF', MADE], pptx: ['PDF', MADE], odp: ['PDF', MADE], ods: ['PDF', MADE], html: ['PDF', MADE], htm: ['PDF', MADE], eml: ['PDF', MADE],
    png: ['IMAGE', AS_IS], jpg: ['IMAGE', AS_IS], jpeg: ['IMAGE', AS_IS], gif: ['IMAGE', AS_IS], webp: ['IMAGE', AS_IS], tif: ['IMAGE', MADE], tiff: ['IMAGE', MADE], bmp: ['IMAGE', MADE],
    csv: ['TABLE', MADE], tsv: ['TABLE', MADE], xlsx: ['TABLE', MADE], xlsm: ['TABLE', MADE], xls: ['TABLE', MADE],
    md: ['TEXT', MADE], txt: ['TEXT', MADE], json: ['TEXT', MADE], log: ['TEXT', MADE], yaml: ['TEXT', MADE], sql: ['TEXT', MADE], py: ['TEXT', MADE],
    mp4: ['MEDIA', AS_IS], webm: ['MEDIA', AS_IS], mp3: ['MEDIA', AS_IS], m4a: ['MEDIA', AS_IS], wav: ['MEDIA', AS_IS],
    zip: ['ARCHIVE', MADE],
  };
  const representationOf = doc => REPRESENTATION[String(doc?.type || '').toLowerCase()] || null;
  /** Representations the engine made this session for files opened right after upload (a processed or older file already has one). */
  const prepared = new Set(), preparing = new Set();
  /** A ZIP file's entry list (ARCHIVE): paths and sizes, nothing extracted. */
  function archiveView(doc) {
    const base = docTitle(doc).replace(/\s+/g, '-').toLowerCase();
    const entries = [[`${base}/`, 0, true], [`${base}/README.md`, 2140], [`${base}/report.pdf`, 482113], [`${base}/data/`, 0, true], [`${base}/data/figures.xlsx`, 38220], [`${base}/data/raw.csv`, 912004]];
    return `<div class="doc-viewer doc-viewer--archive" translate="no"><ul class="doc-archive" role="list">${entries.map(([p, size, dir]) => `<li class="${cx('doc-archive__row', dir && 'is-dir')}" style="--depth:${p.split('/').filter(Boolean).length - 1}">${ic(dir ? 'folder' : 'file', 'i-sm')}<span class="truncate">${esc(p.split('/').filter(Boolean).pop())}</span>${dir ? '' : `<span class="doc-archive__size num">${esc(fmtSize(size))}</span>`}</li>`).join('')}</ul></div>`;
  }
  function fileView(doc, u = {}, { bar } = {}) {
    const rep = representationOf(doc);
    if (!rep) return `<div class="doc-state">${emptyState({ icon: 'file', title: 'This file can’t be shown here', desc: 'Download it to open it in its own app.', actions: btn('Download', { icon: 'download', act: 'doc-dl', data: { id: doc.id } }) })}</div>`;
    const [kind, how] = rep;
    // Made when the content arrived; a file opened the moment it was uploaded may still be in the worker's queue.
    if (how === MADE && doc.status === 'pending' && !prepared.has(doc.id)) {
      if (!preparing.has(doc.id)) {
        preparing.add(doc.id);
        setTimeout(() => { preparing.delete(doc.id); prepared.add(doc.id); refresh(); refreshLayer(); }, 1400);
      }
      return `<div class="doc-preparing" role="status">${spinner('sm')}<span>Preparing the preview…</span></div>${coverPages(doc)}`;
    }
    if (kind === 'IMAGE') return `<div class="doc-viewer doc-viewer--image" translate="no"><figure class="doc-picture"><span class="doc-cover__pic" style="--hue:${X.res?.cover(doc)?.image?.hue ?? 210}" role="img" aria-label="${esc(docTitle(doc))}"></span></figure></div>`;
    if (kind === 'MEDIA') return `<div class="doc-viewer doc-viewer--media" translate="no"><div class="doc-media" role="group" aria-label="${esc(docTitle(doc))}">${iconBtn('play', 'Play', { size: 'lg' })}<span class="doc-media__bar"></span><span class="doc-media__time num">0:00</span></div></div>`;
    if (kind === 'ARCHIVE') return archiveView(doc);
    // PDF (Word pages, slides, web pages and e-mail as their printed pages), TABLE (a grid) and TEXT share the native pages.
    return viewerHtml(X.docModel(doc), u, { bar });
  }
  const railSkel = () => `<div class="stack gap-12">${[80, 64, 92, 50].map(w => `<span class="skeleton skeleton--line" style="width:${w}%"></span>`).join('')}</div>`;
  function notAvailable() {
    crumbs([{ label: 'Knowledge', to: '/knowledge' }, { label: 'Not available' }]);
    return `<div class="rdr-msg">${emptyState({ icon: 'file', title: 'This document isn’t available', desc: 'It may have been archived or removed.', actions: btn('Go to Browse', { v: 'primary', href: '/knowledge' }), boxed: true })}</div>`;
  }
  /** A document address a visitor opened (signed out, or not a member): what Browse shows of it — title, collection, when it
      changed, its summary — and one action. Reading it is a member's step, so Sign in (or Join) asks first and the Reader then
      opens here. Anything Browse wouldn't list for them answers like an absent document. */
  function visitorView(doc, kb) {
    if (!canOpenRes(doc) || !isSearchable(doc) || kb.personal) return notAvailable();
    crumbs([{ label: 'Knowledge', to: '/knowledge' }, { label: kb.name, to: kbHref(kb) }, { label: docTitle(doc) }]);
    const ws = curWs(), when = `Updated ${esc(rel(doc.updated).replace(/^(Just now|Yesterday)$/, s => s.toLowerCase()))}`;
    const head = `<header class="rdr-head" id="rdr-head"><div class="rdr-head__row">${fileIcon(doc.type, 'lg')}<div class="rdr-head__main"><div class="rdr-head__title-row"><h1 class="rdr-head__title">${esc(docTitle(doc))}</h1></div><div class="rdr-head__meta"><span>${esc(kb.name)}</span>${dot}<span>${when}</span></div></div></div></header>`;
    const action = S.signedIn
      ? emptyState({ icon: 'user-plus', title: `Join ${ws.name} to read it`, desc: esc(doc.summary || ''), actions: btn('Join and read', { v: 'primary', act: 'rdr-visitor-open', data: { id: doc.id } }), boxed: true })
      : emptyState({ icon: 'log-in', title: 'Sign in to read it', desc: esc(doc.summary || ''), actions: btn('Sign in', { v: 'primary', act: 'rdr-visitor-open', data: { id: doc.id } }), boxed: true });
    return `<div class="rdr">${head}<div class="rdr-body"><div class="rdr-canvas" id="rdr-scroll" data-keep-scroll><div class="rdr-msg">${action}</div></div></div></div>`;
  }
  A['rdr-visitor-open'] = el => requireMember({ doc: el.dataset.id }, refresh);

  /* ═══════════════ Submissions: seen only by the contributor and the base's reviewers ═══════════════ */
  /** Not published (in review, changes requested, not approved, unpublished, published as a new version): a preview with its
      lifecycle and who can see it. No Ask, no saving — it isn't knowledge yet. */
  function submissionView(doc, kb, query) {
    const u = forDoc(rdrUi(), doc.id), l = lifecycleOf(doc), st = stageOf(doc), sub = doc.submission || {}, mine = isMine(doc);
    const reviewer = canReviewKb(kb) && can('knowledge.manage');
    // A new document's submission is processed before it's reviewed: until then the reviewer's task is Process.
    const p = processingOf(doc), toProcess = isCandidate(doc) && TO_PROCESS.includes(p);
    const track = X.ctb?.href(doc.id) || '/contributions';
    crumbs(mine || !reviewer
      ? [{ label: 'Knowledge', to: '/knowledge' }, { label: 'My contributions', to: '/contributions' }, { label: docTitle(doc) }]
      : [{ label: 'Documents', to: docsHref(toProcess ? 'processing' : 'review') }, { label: docTitle(doc) }]);
    const open = railOpen(u);
    const back = backBtn(null);
    const meta = [esc(kb.name), esc(mine ? 'Contributed by you' : `Contributed by ${contributorName(doc)}`), sub.at && `<span>Submitted ${esc(rel(sub.at).replace(/^(Just now|Yesterday)$/, s => s.toLowerCase()))}</span>`].filter(Boolean).join(dot);
    // One primary: Process, then Review (reviewers), or Revise (the contributor, when changes were asked for — it opens the same place as Track).
    const op = p === 'failed' ? 'retry' : 'process';
    const main = reviewer && st === 'review' ? (toProcess ? (p === 'processing' ? '' : btn(op === 'retry' ? 'Process again' : 'Process', { v: 'primary', icon: 'play', act: 'cur-op', data: { id: doc.id, op } })) : btn('Review', { v: 'primary', icon: 'check-check', href: docsHref('review', { sel: doc.id }) }))
      : mine && st === 'changes' ? btn('Revise', { v: 'primary', icon: 'pencil', href: track })
        : '';
    const trackBtn = mine && !(st === 'changes') ? btn('Track', { v: main ? 'secondary' : 'primary', icon: 'history', href: track }) : '';
    // The decision and Track sit in the top row with the trail; the head below is the document's identity only.
    pageHeader({ title: docTitle(doc), inPage: true, actions: main + trackBtn + iconBtn('more', 'More actions', { menu: 'rdr-sub-more', data: { id: doc.id } }) });
    const head = `<header class="rdr-head">
      <div class="rdr-head__row">${back}${fileIcon(doc.type, 'lg')}<div class="rdr-head__main"><div class="rdr-head__title-row"><h1 class="rdr-head__title">${esc(docTitle(doc))}</h1>${lifeChip(doc)}${X.res.demoChip()}</div><div class="rdr-head__meta">${meta}</div></div></div></header>`;

    /* Banner: why only some people can see it, and what happens next */
    const lastOf = kind => [...(sub.events || [])].reverse().find(e => e.kind === kind);
    const byName = e => (e?.by === me().id ? 'You' : e?.by ? actorName(e.by) : 'A reviewer');
    const quote = e => (e?.text ? `<blockquote class="rdr-sub-quote">${esc(e.text)}</blockquote>` : '');
    const audience = `Only ${mine ? 'you' : esc(contributorName(doc))} and the reviewers of ${esc(kb.name)} can see it.`;
    let banner;
    if (st === 'review') banner = alertBox('accent', l.key === 'analyzing' ? 'In review · the assistant is reading it' : 'In review', `${audience} It isn’t searchable yet.`, '', { icon: 'eye-off' });
    else if (st === 'changes') { const e = lastOf('changes'); banner = alertBox('warning', `${byName(e)} asked for changes`, quote(e) + `${audience} It isn’t searchable yet.`); }
    else if (st === 'rejected') { const e = lastOf('rejected'); banner = alertBox('danger', LIFECYCLE.rejected.label, quote(e) + `It won’t be published. ${audience}`); }
    else if (st === 'unpublished') { const e = lastOf('unpublished'); banner = alertBox('default', 'Unpublished', quote(e) + `${byName(e)} removed it from search and answers. ${audience}`, '', { icon: 'eye-off' }); }
    else if (st === 'versioned') { const o = versionTarget(doc); banner = alertBox('success', 'Published as a new version', o ? `It replaced the earlier version of “${esc(docTitle(o))}”. This is the file as it was submitted.` : 'It replaced the earlier version.', o && canOpenRes(o) ? btn('Open current version', { size: 'sm', href: '/doc/' + o.id }) : ''); }
    else banner = alertBox('default', l.label, `${esc(l.desc)} ${audience}`);

    const canvas = gate({
      ok: () => fileView(doc, u),
      loading: () => coverPages(doc),
      empty: () => `<div class="doc-state">${emptyState({ icon: 'file', title: 'Nothing to show', desc: 'This document has no readable content yet.' })}</div>`,
      error: () => errorState({ title: 'This document didn’t load' }),
    });
    const orig = sub.versionOf ? docById(sub.versionOf) : null;
    const about = () => `<section class="rdr-sec">${kv([
      ['Status', lifeChip(doc, 'sm')],
      ['Collection', esc(kb.name)],
      ['Contributed by', esc(mine ? 'You' : contributorName(doc))],
      sub.at && ['Submitted', esc(fmtDateTime(sub.at))],
      orig && ['New version of', canOpenRes(orig) ? `<a class="link" href="#/doc/${orig.id}">${esc(orig.name)}</a>` : esc(orig.name)],
      ['File', `${esc((doc.type || 'file').toUpperCase())} · ${fmtSize(doc.size || 0)}`],
    ])}</section>` + railSec('History', X.ctb ? X.ctb.timeline(doc, { compact: true }) : '');
    const railBody = gate({ ok: about, empty: about, loading: railSkel, error: () => errorState({ boxed: false }) });
    const rail = open ? `<aside class="rdr-rail" aria-labelledby="rdr-rail-title"><div class="rdr-rail__head"><h2 class="rdr-rail__title" id="rdr-rail-title">About this contribution</h2>${iconBtn('x', 'Close panel', { size: 'sm', act: 'rdr-rail' })}</div>
      <div class="rdr-rail__body" id="rdr-rail-body" data-keep-scroll>${railBody}</div></aside><div class="rdr-scrim" data-act="rdr-rail" aria-hidden="true"></div>` : '';
    return `<div class="rdr rdr--sub">${head}<div class="${cx('rdr-body', open && 'has-rail')}"><div class="rdr-canvas" id="rdr-scroll" data-keep-scroll><div class="rdr-banners">${banner}</div>${canvas}</div>${rail}</div></div>`;
  }

  /* ═══════════════ Page ═══════════════
     The Original, its citations marked — ?anchor (a passage of this document), or the passages a conversation cited from this
     document when opened from it (?from) — stepped through in document order. ?v= is the revision (an older one gets its
     banner), ?q= a search in the document, ?page= a page to open. */
  /** What AFTER needs from the last render. */
  let view = null;
  /** Where a citation sits in the document, to step through them in reading order. */
  function readingPos(m, c) {
    const h = c.highlights?.[0];
    if (h?.pageNumber) return h.pageNumber + (h.boxes?.[0]?.top || 0);
    if (h?.cellRange) return X.a1.range(h.cellRange)?.r1 || 0;
    const i = fold(m.text).indexOf(fold(c.quote || '').slice(0, 40));
    return i < 0 ? Infinity : i;
  }
  P.docViewer = ({ params, query }) => {
    view = null;
    const doc = docById(params.id), kb = doc && kbById(doc.kb);
    if (!doc || doc.archived || !kb || kb.archived) return notAvailable();
    if (isVisitor()) return visitorView(doc, kb);
    if (!canOpenRes(doc)) {
      if (canSeeDoc(doc)) return submissionView(doc, kb, query);
      // Submissions and unpublished documents don't exist for anyone else: no title, no base.
      if (!isPublishedStage(doc)) return notAvailable();
    }
    if (!canReadKb(kb)) return noAccess(doc, kb);
    const u = forDoc(rdrUi(), doc.id), r = res(doc), edit = canEditKb(kb), readable = isSearchable(doc), m = X.docModel(doc);
    crumbs([{ label: 'Knowledge', to: '/knowledge' }, { label: kb.name, to: kbHref(kb) }, { label: docTitle(doc) }]);
    const conv = query.from ? convById(query.from) : null;
    // An older version (?v=): the header, trust and Ask follow it — Ask and Save work on the current version only.
    const vq = +query.v, ver = vq && vq !== r.version ? r.versions.find(x => x.v === vq) : null;
    const askable = readable && !ver;
    // ?ask=1 (Ask about this document from anywhere): open the Ask panel once; AFTER drops the flag from the address.
    if (query.ask && askable) { u.rail = true; u.tab = 'ask'; }
    if (!askable && u.tab === 'ask') u.tab = 'about';
    const open = railOpen(u);

    /* What's marked: the citations of this document in reading order, stepped through one at a time; else a search's matches. */
    const fromConv = conv && u.cleared !== conv.id ? conv.messages.flatMap(x => x.citations || []).filter(c => c.item === doc.id).map(X.cite.resolve) : [];
    // ?anchor: a passage of this document — the one Ask cited (it knows which row of a table), the conversation's citation of
    // that block, else the first passage of that block.
    const pinned = u.pin?.item === doc.id && u.pin.refs?.[0] === query.anchor ? u.pin : fromConv.find(c => c.refs?.[0] === query.anchor) || null;
    const anchorChunk = query.anchor && !pinned ? m.chunks.find(ch => ch.refs.includes(query.anchor)) : null;
    const anchored = pinned || (anchorChunk ? X.cite.fromChunk(doc, anchorChunk) : null);
    const key = c => `${c.refs?.[0]}|${c.quote}`;
    const cites = [...new Map([anchored, ...fromConv].filter(c => c?.refs?.length).map(c => [key(c), c])).values()]
      .sort((a, b) => readingPos(m, a) - readingPos(m, b));
    const qText = (query.q || '').trim(), searching = !cites.length && !!qText && readable;
    if (u.hitKey !== S.cur.full) { Object.assign(u, { hitKey: S.cur.full, hit: Math.max(0, anchored ? cites.findIndex(c => key(c) === key(anchored)) : 0) }); }
    const at = cites.length ? ((u.hit % cites.length) + cites.length) % cites.length : 0;
    view = { cites, at, searching, needles: searching ? needles(qText, m.text) : [], page: +query.page || 0 };
    /* Header: one row — (Back) · file icon · title · trust · Ask, Save, ⋯. The icon says what the file is; the meta who owns it and when it
       changed; the base is in the breadcrumb, the version in About and the page count in the viewer bar. On phones it collapses to title +
       icons and hides on scroll. */
    const back = backBtn(conv);
    const when = ver
      ? `<span>Version ${ver.v} · ${esc(fmtDate(ver.at))}</span>`
      : `<span data-tip="${esc(fmtDateTime(doc.updated))}">Updated ${esc(rel(doc.updated).replace(/^(Just now|Yesterday)$/, s => s.toLowerCase()))}</span>`;
    const meta = [r.owner && `Owned by ${esc(r.owner)}`, when].filter(Boolean).join(dot);
    const asking = open && u.tab === 'ask';
    const actions = [
      askable ? btn('Ask', { v: 'primary', icon: 'sparkles', act: 'rdr-ask-open', cls: 'rdr-ask-btn', aria: `aria-pressed="${asking}" aria-label="Ask about this document"` }) : '',
      ver ? '' : X.res.saveBtn(doc, { label: true, size: 'md' }),
      X.res.moreBtn(doc, 'md'),
    ].join('');
    const trust = ver ? chip('Older version', { size: 'sm', icon: 'history', tip: `Current: v${r.version}, ${fmtDate(doc.updated)}` }) : X.res.trustChip(doc);
    // Same shape as the preview's bar: what is marked, then where you are ("2 / 5") and the steps.
    const steps = (n, label) => (n > 1 ? `<span class="rdr-hits__n num">${label}</span>${iconBtn('chevron-up', 'Previous', { size: 'sm', act: 'rdr-hit', data: { dir: -1 } })}${iconBtn('chevron-down', 'Next', { size: 'sm', act: 'rdr-hit', data: { dir: 1 } })}` : '');
    const clear = iconBtn('x', 'Clear highlights', { size: 'sm', act: 'rdr-clear' });
    let hits = '';
    if (cites.length) {
      const c = cites[at], where = X.cite.where(c);
      hits = `<div class="rdr-hits" role="status">${ic('quote', 'i-sm')}<span class="grow truncate">Cited passage${where ? `<span class="rdr-hits__where"> · ${X.cite.whereHtml(c)}</span>` : ''}</span>${steps(cites.length, `${at + 1} / ${cites.length}`)}${clear}</div>`;
    } else if (searching) {
      hits = `<div class="rdr-hits" role="status">${ic('search', 'i-sm')}<span class="grow truncate" id="rdr-hit-label">Matches for “${esc(qText)}”</span><span class="rdr-hits__n num" id="rdr-hit-count" hidden><span id="rdr-hit-n">1</span> / <span id="rdr-hit-total">1</span></span><span id="rdr-hit-steps" hidden>${iconBtn('chevron-up', 'Previous', { size: 'sm', act: 'rdr-hit', data: { dir: -1 } })}${iconBtn('chevron-down', 'Next', { size: 'sm', act: 'rdr-hit', data: { dir: 1 } })}</span>${clear}</div>`;
    }
    // Ask, Save and ⋯ sit in the top row with the trail (Knowledge › base); the head below is the document's identity and
    // the find-in-document bar. On phones the head slides away while reading down and the top row shows the title instead.
    // Editors rename the document right on its title (Enter or leaving the field saves, Escape cancels); others read it.
    pageHeader({ title: docTitle(doc), inPage: true, actions });
    const naming = edit && !ver && u.renaming === doc.id;
    const title = edit && !ver
      ? editableTitle({ id: 'rdr-title', tag: 'h1', cls: 'rdr-head__title', value: naming ? u.renameVal : docTitle(doc), editing: naming, edit: 'rdr-rename', commit: 'rdr-rename-done', cancel: 'rdr-rename-cancel', label: 'Rename document', maxlength: 160, data: { id: doc.id } })
      : `<h1 class="rdr-head__title">${esc(docTitle(doc))}</h1>`;
    const head = `<header class="rdr-head" id="rdr-head">
      <div class="rdr-head__row">${back}${fileIcon(doc.type, 'lg')}<div class="rdr-head__main"><div class="rdr-head__title-row">${title}${naming ? '' : trust + X.res.statusChip(doc) + X.res.demoChip()}</div><div class="rdr-head__meta">${meta}</div></div></div>${hits}</header>`;

    /* Banners: only when they change what the reader should do. */
    const t = trustOf(doc), canEdit = X.res.canEditRes(doc);
    const trustBanner = t.state === 'review' ? alertBox('warning', doc.status === 'outdated' ? 'Changed at the source' : 'Review due', esc(t.note || t.desc) + (canEdit ? '' : ` Check with ${esc(r.owner || 'the owner')} before relying on it.`),
      canEdit ? btn('Mark as verified', { size: 'sm', icon: 'shield-check', act: 'res-verify', data: { id: doc.id } }) + (doc.status === 'outdated' ? X.docFix(doc, { size: 'sm' }) : '') : '') : '';
    const verBanner = ver ? alertBox('accent', `You’re viewing version ${ver.v} from ${fmtDate(ver.at)}`, esc([ver.note, 'Ask and Save work on the current version.'].filter(Boolean).join(' · ')), btn('View current', { size: 'sm', act: 'rdr-version', data: { v: '' } }), { icon: 'history' }) : '';
    const note = procNote(doc, edit);
    const banners = trustBanner || verBanner || note ? `<div class="rdr-banners">${note}${verBanner}${trustBanner}</div>` : '';

    /* Canvas: the Original (GetItemPreview of the revision in view). */
    const canvas = gate({
      ok: () => fileView(doc, u),
      loading: () => coverPages(doc),
      empty: () => `<div class="doc-state">${emptyState({ icon: 'file', title: 'Nothing to show', desc: 'This document has no readable content yet.' })}</div>`,
      error: () => errorState({ title: 'This document didn’t load' }),
    });

    /* Side panel: closed by default; once open, Tabs switch between Ask · About · Related (Ask from the header, About from ⋯). */
    const paneTabs = [askable && { id: 'ask', label: 'Ask' }, { id: 'about', label: 'About' }, { id: 'related', label: 'Related' }].filter(Boolean);
    const paneBody = () => (u.tab === 'ask' ? askPane(doc) : u.tab === 'related' ? relatedPane(doc) : aboutPane(doc, query));
    const railBody = gate({ ok: paneBody, empty: paneBody, loading: railSkel, error: () => errorState({ boxed: false }) });
    const composer = u.tab === 'ask' && askable ? `<div class="rdr-composer">${input({ id: 'rdr-ask-q', bind: `rdrAsk-${doc.id}.q`, value: askUi(doc.id).q, placeholder: 'Ask about this document', onEnter: 'rdr-ask-send', attrs: 'aria-label="Ask about this document"' })}${btn('', { v: 'primary', icon: 'send', tip: 'Ask', act: 'rdr-ask-send', loading: askUi(doc.id).thread.some(x => x.pending) })}</div>` : '';
    const rail = open ? `<aside class="rdr-rail" aria-label="Document panel"><div class="rdr-rail__head">${tabs(paneTabs, u.tab, '', { act: 'rdr-tab' })}${iconBtn('x', 'Close panel', { size: 'sm', act: 'rdr-rail' })}</div>
      <div class="rdr-rail__body" id="rdr-rail-body" data-keep-scroll>${railBody}</div>${composer}</aside><div class="rdr-scrim" data-act="rdr-rail" aria-hidden="true"></div>` : '';

    return `<div class="${cx('rdr', headHidden && 'is-collapsed')}">${head}<div class="${cx('rdr-body', open && 'has-rail')}"><div class="rdr-canvas doc-fixed" id="rdr-scroll" data-keep-scroll>${banners}${canvas}</div>${rail}</div></div>`;
  };

  let lastScrolled = '';
  AFTER.docViewer = ({ params, changed }) => {
    const doc = docById(params.id);
    if (changed && doc && canOpenRes(doc)) trackRecent(doc.id);
    if (stick) { stick = false; const rb = $('#rdr-rail-body'); if (rb) rb.scrollTop = rb.scrollHeight; }
    const sc = $('#rdr-scroll'); if (!sc) return;
    if (changed) lastScrolled = '';
    const u = rdrUi(), v = view;
    const bring = (el, key) => { if (!el || lastScrolled === key) return; lastScrolled = key; requestAnimationFrame(() => bringMark(sc, el, !changed)); };
    const root = sc.querySelector('.doc-viewer');
    fit(sc);
    if (v?.cites.length && root) {
      // The citations, where indexing located them; the one in focus brought into view — or, when it can't be marked here, its quote.
      const el = markCites(root, doc, v.cites, v.at);
      if (el) bring(el, `${S.cur.full}|c${v.at}`);
      else { root.insertAdjacentHTML('beforebegin', `<div class="doc-unmarked">${X.cite.quoteCard(v.cites[v.at])}</div>`); bring(sc.querySelector('.doc-unmarked'), `${S.cur.full}|c${v.at}`); }
    } else if (v?.searching && root) {
      const marks = markHits(root, v.needles), n = marks.length, label = $('#rdr-hit-label');
      if (label && !n) label.textContent = label.textContent.replace(/^Matches for/, 'No matches for');
      $('#rdr-hit-count')?.toggleAttribute('hidden', n < 2); $('#rdr-hit-steps')?.toggleAttribute('hidden', n < 2);
      if (n) { u.hit = ((u.hit % n) + n) % n; const tn = $('#rdr-hit-n'), tt = $('#rdr-hit-total'); if (tn) tn.textContent = u.hit + 1; if (tt) tt.textContent = n; }
      const mk = marks[u.hit];
      if (mk) { mk.classList.add('is-focus'); bring(mk, `${S.cur.full}|m${u.hit}`); }
    } else if (v?.page && root) bring(root.querySelector(`.doc-page[data-n="${v.page}"]`), `${S.cur.full}|p`);
    // Viewer bar: the page (or slide) in view, like the file's own app.
    const pages = $$('.doc-viewer__pages .doc-page[data-n]', sc), where = $('#doc-page-n');
    const trackPage = () => { const top = sc.getBoundingClientRect().top + sc.clientHeight / 3; let n = pages[0]?.dataset.n || 1; pages.forEach(p => { if (p.getBoundingClientRect().top <= top) n = p.dataset.n; }); if (where && where.dataset.n !== String(n)) { where.dataset.n = n; where.textContent = `${where.dataset.label} ${n} of ${where.dataset.count}`; } };
    // Header collapse (applies on phones only, in CSS): hide after reading down past the first lines, show again when scrolling up.
    const rd = $('.rdr'), hd = $('#rdr-head');
    if (changed) { headHidden = false; rd?.classList.remove('is-collapsed'); }
    if (rd && hd) rd.style.setProperty('--rdr-head-h', hd.offsetHeight + 'px');
    let lastTop = sc.scrollTop;
    const collapse = () => {
      const t = sc.scrollTop, dy = t - lastTop; lastTop = t;
      const want = t <= 48 ? false : dy > 4 ? true : dy < -4 ? false : headHidden;
      if (want !== headHidden) { headHidden = want; rd?.classList.toggle('is-collapsed', want); $('#main')?.classList.toggle('is-past-hero', want); }
    };
    sc.onscroll = () => { collapse(); if (pages.length) trackPage(); };
    if (pages.length) trackPage();
    // ?ask=1 opened the Ask panel (P.docViewer); keep the address clean and put the cursor in the question box.
    if (S.cur.query.ask) {
      const q = { ...S.cur.query }; delete q.ask; const qs = new URLSearchParams(q).toString();
      history.replaceState(null, '', '#' + S.cur.path + (qs ? '?' + qs : ''));
      S.cur.query = q;
      requestAnimationFrame(() => $('#rdr-ask-q')?.focus());
    }
  };
  A['rdr-zoom'] = el => {
    const d = curDoc(); if (!d) return;
    const u = forDoc(rdrUi(), d.id), i = ZOOMS.indexOf(ZOOMS.includes(u.zoom) ? u.zoom : 1), dir = +el.dataset.dir;
    u.zoom = dir ? ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + dir))] : 1; refresh();
  };
  /* Spreadsheets: selecting a cell shows its reference and value in the formula bar, as in the file's own app. */
  document.addEventListener('click', e => {
    const td = e.target.closest?.('.doc-viewer--sheet .doc-sheet td'); if (!td || td.classList.contains('doc-sheet__rn')) return;
    const row = td.parentElement.dataset.r || '', col = +td.dataset.c;
    $$('.doc-viewer--sheet td.is-sel').forEach(x => x.classList.remove('is-sel')); td.classList.add('is-sel');
    const ref = $('#doc-cell-ref'), val = $('#doc-cell-val');
    if (ref && row && td.dataset.c != null) ref.textContent = X.a1.name(col) + row; if (val) val.textContent = td.textContent;
  });

  /* ═══════════════ Actions ═══════════════ */
  const curDoc = () => docById(S.cur?.params?.id);
  A['rdr-back'] = () => go(origin || '/knowledge');
  A['rdr-hit'] = el => { rdrUi().hit += +el.dataset.dir; refresh(); };
  /** Clear highlights: the anchor and the search leave the address; a conversation's passages stop being marked (Back stays). */
  A['rdr-clear'] = () => { const u = rdrUi(); u.cleared = S.cur.query.from || ''; u.pin = null; setQuery({ q: '', anchor: '' }); };
  A['rdr-rail'] = () => { const u = rdrUi(); u.rail = !railOpen(u); refresh(); };
  /** Open the side panel on one view: Ask from the header, About and Related from ⋯. */
  function openPane(tab) {
    const u = rdrUi(); u.rail = true; u.tab = tab; refresh();
    const rb = $('#rdr-rail-body'); if (rb) rb.scrollTop = tab === 'ask' ? rb.scrollHeight : 0;
  }
  A['rdr-version'] = el => setQuery({ v: el.dataset.v || '' });
  A['rdr-copy-source'] = el => { const d = docById(el.dataset.id); if (d) copyText(res(d).source.url, 'Source link copied'); };
  /* ── Rename in place (editors): the title is the name people see everywhere; the file keeps its extension. ── */
  A['rdr-rename'] = el => { const d = docById(el.dataset.id); if (!X.res.canEditRes(d)) return; Object.assign(rdrUi(), { renaming: d.id, renameVal: docTitle(d) }); refresh(); };
  A['rdr-rename-cancel'] = () => { const u = rdrUi(); if (!u.renaming) return; u.renaming = ''; refresh(); };
  /** Enter or leaving the field. Idempotent; an empty or unchanged title just closes it. Applies at once, with Undo. */
  A['rdr-rename-done'] = el => {
    const u = rdrUi(), d = docById(el.dataset.id); if (!d || u.renaming !== d.id || !X.res.canEditRes(d)) return;
    const name = el.value.trim(); u.renaming = '';
    if (!name || name === docTitle(d)) { refresh(); return; }
    const prev = d.name; d.name = name + d.name.slice(docTitle(d).length);
    D.audit.unshift({ id: uid('ev'), at: Date.now(), actor: me().id, action: 'Renamed a resource', type: 'Knowledge', target: d.name, outcome: 'success', ip: '10.4.12.30', device: 'Chrome on macOS' });
    refresh();
    toast(`Renamed to “${name}”`, { action: { label: 'Undo', run: () => { d.name = prev; refresh(); } } });
  };
  /** The header's Ask: opens the Ask panel (focused), or closes it when it's already showing. */
  A['rdr-ask-open'] = () => {
    const u = rdrUi(); if (railOpen(u) && u.tab === 'ask') { u.rail = false; refresh(); return; }
    openPane('ask'); requestAnimationFrame(() => $('#rdr-ask-q')?.focus());
  };
  A['rdr-ask-prompt'] = el => ask(curDoc(), el.dataset.q);
  A['rdr-ask-send'] = () => { const d = curDoc(); if (!d) return; const v = $('#rdr-ask-q')?.value ?? askUi(d.id).q; ask(d, v); requestAnimationFrame(() => $('#rdr-ask-q')?.focus()); };
  A['rdr-ask-clear'] = () => { const d = curDoc(); if (d) { S.ui['rdrAsk-' + d.id] = { q: '', thread: [] }; refresh(); } };
  A['rdr-ask-all'] = el => A['chat-ask']?.({ dataset: { q: el.dataset.q || '' } });
  A['rdr-ask-chat'] = () => { const d = curDoc(); if (!d) return; const last = askUi(d.id).thread.at(-1); A['chat-ask']?.({ dataset: { q: last?.q || '', doc: d.id, kb: d.kb } }); };
  /** A passage marker in the rail: mark that passage and bring it into view (closes the overlay rail on narrow screens). */
  A['rdr-cite'] = el => {
    const u = rdrUi(), c = X.cite.parse(el.dataset.cite); if (!c?.refs?.length) return;
    if (frameW() < RAIL_MIN) u.rail = false;
    u.pin = c; u.hitKey = ''; lastScrolled = '';
    setQuery({ anchor: c.refs[0], q: '' });
  };
  A['rdr-tab'] = el => openPane(el.dataset.value);
  /** Reader entries in the document's ⋯ menu (resources.js): About opens the side panel (its tabs lead to Ask and Related).
      The preview (preview.js) shares the Original viewer, its cover, the fit and the marks; content.js the located boxes. */
  X.rdr = {
    panels: () => [{ label: 'About this document', icon: 'info', run: () => openPane('about') }],
    locate,
    mark: markCites,
    bring: bringMark,
    fit,
    coverPages,
    fileView: (doc, opts) => fileView(doc, {}, opts),
    /** The passage the Reader opens on, exactly (a citation's row of a table, not just its table): matched against ?anchor. */
    pin: c => { rdrUi().pin = c; },
  };
  /** Submission preview ⋯: its details and history, and the file. */
  MENUS['rdr-sub-more'] = el => {
    const d = docById(el.dataset.id); if (!d) return [];
    const open = railOpen(rdrUi());
    return [
      { label: open ? 'Hide details and history' : 'Details and history', icon: 'info', run: () => A['rdr-rail']() },
      { label: 'Download', icon: 'download', run: () => X.downloadDocument?.(d) },
    ];
  };

  /* ── Selection toolbar: ask about a passage (in the rail) or copy it ── */
  const hideSel = () => $('#doc-sel')?.remove();
  document.addEventListener('mouseup', e => {
    if (e.target.closest?.('#doc-sel')) return;
    setTimeout(() => {
      hideSel(); if (S.cur?.r.page !== 'docViewer') return;
      const sel = getSelection(), txt = sel && String(sel).trim();
      if (!txt || txt.length < 12 || txt.length > 800) return;
      const node = sel.anchorNode?.parentElement; if (!node?.closest('.doc-page')) return;
      const r = sel.getRangeAt(0).getBoundingClientRect(), fr = $('#frame').getBoundingClientRect();
      const el = document.createElement('div'); el.id = 'doc-sel'; el.className = 'doc-sel'; el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Selection actions');
      // Same verb as the header: Ask answers in the side panel, here. Not on an older version (Ask works on the current one).
      const d = curDoc(), older = d && +S.cur.query.v && +S.cur.query.v !== res(d).version;
      el.innerHTML = (d && isSearchable(d) && !older ? btn('Ask', { v: 'ghost', size: 'sm', icon: 'sparkles', act: 'rdr-sel-ask', aria: 'aria-label="Ask about this passage"' }) : '') + btn('Copy', { v: 'ghost', size: 'sm', icon: 'copy', act: 'rdr-sel-copy' });
      el.dataset.text = txt; $('#frame').appendChild(el);
      const w = el.offsetWidth;
      el.style.left = Math.max(8, Math.min(fr.width - w - 8, r.left - fr.left + r.width / 2 - w / 2)) + 'px';
      el.style.top = Math.max(8, r.top - fr.top - 44) + 'px';
    }, 0);
  });
  document.addEventListener('scroll', e => { if (!e.target.closest?.('#doc-sel')) hideSel(); }, true);
  window.addEventListener('hashchange', hideSel);
  A['rdr-sel-ask'] = () => {
    const t = $('#doc-sel')?.dataset.text || ''; hideSel();
    ask(curDoc(), `Explain this passage: “${clip(t.replace(/\s+/g, ' '))}”`);
  };
  A['rdr-sel-copy'] = async () => { const t = $('#doc-sel')?.dataset.text || ''; if (await copyText(t)) hideSel(); };
  const prevEsc = A['esc-page'];
  A['esc-page'] = () => {
    if ($('#doc-sel')) { hideSel(); return true; }
    if (S.cur?.r.page === 'docViewer' && frameW() < RAIL_MIN && railOpen(rdrUi())) { rdrUi().rail = false; refresh(); return true; }
    return prevEsc ? prevEsc() : false;
  };
})();

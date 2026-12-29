/* The step rail: what the assistant does, one row per step, shared by a chat answer (features/chat.js) and a piece of
   Work while it is made (features/work.js, features/work-report.js). Steps are the operation stream's OperationStep
   (core/ops.js: name, kind, state, subject, count, items); their words come from kind + subject + count alone, here —
   the server sends no labels. A done row is quiet with its icon; the live one has the chat's orbiting dots; a failed
   one is marked. Reads that follow one another are one row — what is being read, then how many were — with the documents'
   first pages as thumbnails under it; the documents a search found show the same way (ten, then +n). */
(() => {
  'use strict';
  const ICON = { READ: 'file-text', SEARCH: 'search', OUTLINE: 'list-tree', WRITE: 'pencil', CHECK: 'shield-check', SAVE: 'check', FAILED: 'alert-circle' };
  const THINK = '<span class="chat-think" aria-hidden="true"><i></i><i></i></span>';
  const SHOWN = 10;
  /** The verb of a step, as the interface says it (translated); the subject stays the content's own words. */
  function verb(step) {
    switch (step.kind) {
      case 'READ': return 'Reading';
      case 'SEARCH': return 'Looking in the library for';
      case 'OUTLINE': return 'Making the outline';
      case 'WRITE': return step.subject ? 'Writing' : step.count ? 'Writing questions' : 'Writing';
      case 'CHECK': return 'Checking each answer';
      case 'SAVE': return 'Saving';
      default: return 'Working on it';
    }
  }
  /** A step's words in one plain string ("Reading Quy chế đào tạo 2023", "Writing questions 3/12"): announcements, labels. */
  const stepLabel = step => [verb(step), step.subject, step.count ? `${step.count.done}/${step.count.total}` : ''].filter(Boolean).join(' ');
  /** The same words as HTML: the verb translatable, the subject never, the count as a figure. */
  const labelHtml = step => `<span>${esc(verb(step))}</span>${step.subject ? ` <span class="medium" translate="no">${esc(step.subject)}</span>` : ''}`;
  const countHtml = step => (step.count ? `<span class="chat-steps__q num" translate="no">· ${step.count.done}/${step.count.total}</span>` : '');
  /** One row on the rail. live: the dots and the sweeping label. icon, label (HTML), extra (after a live label), detail
      (muted, after a done label), body (under it), bad, cls (for the chat's fade-in), attrs. */
  function row({ icon = 'check', label, live, extra = '', detail = '', body = '', bad, cls = '', attrs = '' }) {
    if (live) return `<div class="${cx('chat-flow__item is-work chat-step is-live', cls)}" role="status" aria-live="polite"${attrs}>${THINK}<span class="chat-steps__label truncate">${label}</span>${extra}</div>`;
    return `<div class="${cx('chat-flow__item is-work chat-step', bad && 'is-bad', cls)}"${attrs}>${ic(icon, 'i-sm')}<div class="grow"><span>${label}</span>${detail ? ` <span class="muted">· ${detail}</span>` : ''}${body}</div></div>`;
  }
  const st = () => ui('flow', { open: {} });
  /** The documents a step read or found (those the viewer can open) as thumbnails: the first page, the name under it.
      The one being read has a light passing down it; after ten, the last place says how many more. */
  function docsHtml(step) {
    return tiles((step.items || []).map(docById).filter(d => d && X.chat?.canDoc(d)), { key: step.name, label: step.kind === 'SEARCH' ? 'Found documents' : 'Documents read', reading: step.reading });
  }
  /** Documents as thumbnails. key: what "+n" opens; limit: how many show before it; hit(d): the passage that matched ({ data,
      text }: its citation and its words, in the tooltip); ns(d): its source numbers once the answer cites it. */
  function tiles(docs, { key, label, reading, limit = SHOWN, hit, ns, act = 'flow-more', cls = '', style = '' }) {
    if (!docs.length) return '';
    const shown = st().open[key] || docs.length <= limit ? docs : docs.slice(0, limit - 1), more = docs.length - shown.length;
    const badges = list => (list?.length ? `<span class="chat-tile__ns" role="img" aria-label="${list.length > 1 ? 'Sources' : 'Source'} ${list.join(', ')}">${list.map(n => `<span class="chat-tile__n">${n}</span>`).join('')}</span>` : '');
    const tile = d => `<li><button type="button" class="${cx('chat-tile', reading === d.id && 'is-reading', cls)}"${style} data-act="doc-preview" data-id="${d.id}"${hit?.(d) ? ` data-cite="${esc(hit(d).data)}"` : ''} title="${esc([[docTitle(d), kbById(d.kb)?.name].filter(Boolean).join(' · '), hit?.(d)?.text].filter(Boolean).join('\n'))}"><span class="chat-tile__media">${X.res.media(d)}${badges(ns?.(d))}</span><span class="chat-tile__name" translate="no">${esc(docTitle(d))}</span></button></li>`;
    return `<ul class="chat-tiles" aria-label="${esc(label)}">${shown.map(tile).join('')}${more ? `<li><button type="button" class="chat-tile" data-act="${act}" data-k="${esc(key)}" aria-label="${esc(`Show all ${plural(docs.length, 'document')}`)}"><span class="chat-tile__media chat-tile__more num">+${fmtNum(more)}</span></button></li>` : ''}</ul>`;
  }
  /** Reads that follow one another as one step (web `groupReads`): the first's name, every document, the one being read
      marked. A failed read stands on its own. */
  function grouped(steps) {
    const out = [];
    let g = null;
    for (const s of steps) {
      if (s.kind !== 'READ' || s.state === 'FAILED') { g = null; out.push(s); continue; }
      if (!g) out.push(g = { ...s, items: [], reads: 0 });
      g.reads += Math.max(1, (s.items || []).length); g.items = [...new Set([...g.items, ...(s.items || [])])];
      g.state = s.state; g.subject = s.subject; g.reading = s.state === 'RUNNING' ? s.items?.[0] : '';
    }
    return out;
  }
  A['flow-more'] = el => { const u = st(); u.open[el.dataset.k] = !u.open[el.dataset.k]; refresh(); };
  /** One step as a row: running → live; done → quiet with its documents under it; failed → marked. */
  function stepRow(step, o = {}) {
    if (step.reads) {
      const live = step.state === 'RUNNING';
      return `<div class="${cx('chat-flow__item is-work chat-step chat-step--tiles', live && 'is-live', o.cls)}"${live ? ' role="status" aria-live="polite"' : ''}>${live ? THINK : ic(ICON.READ, 'i-sm')}<div class="grow"><div class="${live ? 'chat-steps__label truncate' : ''}">${live ? labelHtml(step) : `<span>${esc(`Read ${plural(step.reads, 'document')}`)}</span>`}</div>${o.docs === false ? '' : docsHtml(step)}</div></div>`;
    }
    if (step.state === 'RUNNING') return row({ live: true, label: labelHtml(step), extra: countHtml(step), cls: o.cls });
    const bad = step.state === 'FAILED';
    return row({ icon: bad ? ICON.FAILED : ICON[step.kind] || 'check', label: labelHtml(step) + (step.count ? ' ' + countHtml(step) : ''), bad, body: o.docs === false ? '' : docsHtml(step), cls: o.cls });
  }
  /** The rail: every step in order. o.live: a live row while no step runs; o.fallback: its words, also while no step has
      arrived yet ("Making the quiz"). o.docs: false hides the documents. */
  function rail(steps, o = {}) {
    const list = steps || [];
    const rows = grouped(list).map(s => stepRow(s, o));
    if (!rows.length || (o.live && !list.some(s => s.state === 'RUNNING'))) rows.push(row({ live: true, label: esc(o.fallback || 'Working on it') }));
    return `<div class="${cx('chat-flow', o.cls)}">${rows.join('')}</div>`;
  }
  /** The rows of a finished run, without the rail around them. */
  const rows = steps => grouped(steps || []).map(s => stepRow(s)).join('');
  /** The live step now, if any. */
  const current = steps => (steps || []).find(s => s.state === 'RUNNING') || null;
  X.flow = { ICON, THINK, stepLabel, labelHtml, countHtml, row, rows, rail, tiles, current };
})();

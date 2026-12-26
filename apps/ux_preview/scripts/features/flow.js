/* The step rail: what the assistant does, one row per step, shared by a chat answer (features/chat.js) and a piece of
   Work while it is made (features/work.js, features/work-report.js). Steps are the operation stream's OperationStep
   (core/ops.js: name, kind, state, subject, count, items); their words come from kind + subject + count alone, here —
   the server sends no labels. A done row is quiet with its icon; the live one has the chat's orbiting dots; a failed
   one is marked. Documents a step read or found open as cards under it (three, then Show more). */
(() => {
  'use strict';
  const ICON = { READ: 'file-text', SEARCH: 'search', OUTLINE: 'list-tree', WRITE: 'pencil', CHECK: 'shield-check', SAVE: 'check', FAILED: 'alert-circle' };
  const THINK = '<span class="chat-think" aria-hidden="true"><i></i><i></i></span>';
  const SHOWN = 3;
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
  /** The documents a step read or found, as cards (those the viewer can open); three, then Show more. */
  function docsHtml(step) {
    const docs = (step.items || []).map(docById).filter(d => d && X.chat?.canDoc(d));
    if (!docs.length) return '';
    const all = !!st().open[step.name], shown = all ? docs : docs.slice(0, SHOWN);
    const card = d => `<button type="button" role="listitem" class="chat-doc" data-act="doc-preview" data-id="${d.id}">${fileIcon(d.type, 'sm')}<span class="chat-doc__head"><span class="chat-doc__title truncate" translate="no">${esc(docTitle(d))}</span><span class="chat-doc__meta truncate">${esc(kbById(d.kb)?.name || '')}</span></span></button>`;
    const more = docs.length > SHOWN ? `<div class="chat-docs__more">${linkBtn(all ? 'Show less' : 'Show more', { act: 'flow-more', data: { k: step.name } })}</div>` : '';
    return `<div class="chat-docs work-run__docs" role="list" aria-label="${esc(step.kind === 'SEARCH' ? 'Found documents' : 'Documents read')}">${shown.map(card).join('')}</div>${more}`;
  }
  A['flow-more'] = el => { const u = st(); u.open[el.dataset.k] = !u.open[el.dataset.k]; refresh(); };
  /** One step as a row: running → live; done → quiet with its documents under it; failed → marked. */
  function stepRow(step, o = {}) {
    if (step.state === 'RUNNING') return row({ live: true, label: labelHtml(step), extra: countHtml(step), cls: o.cls });
    const bad = step.state === 'FAILED';
    return row({ icon: bad ? ICON.FAILED : ICON[step.kind] || 'check', label: labelHtml(step) + (step.count ? ' ' + countHtml(step) : ''), bad, body: o.docs === false ? '' : docsHtml(step), cls: o.cls });
  }
  /** The rail: every step in order. o.compact: only the live step (or the last one), for a card. o.fallback: the live
      words while no step has arrived yet ("Making the quiz"). o.docs: false hides the document cards. */
  function rail(steps, o = {}) {
    const list = steps || [];
    let rows;
    if (o.compact) {
      const live = list.find(s => s.state === 'RUNNING') || list.at(-1);
      rows = live ? [stepRow(live, { ...o, docs: false })] : [row({ live: true, label: esc(o.fallback || 'Working on it') })];
    } else {
      rows = list.map(s => stepRow(s, o));
      if (!rows.length || (o.live && !list.some(s => s.state === 'RUNNING'))) rows.push(row({ live: true, label: esc(o.fallback || 'Working on it') }));
    }
    return `<div class="${cx('chat-flow', o.compact && 'chat-flow--compact', o.cls)}">${rows.join('')}</div>`;
  }
  /** The live step now, if any. */
  const current = steps => (steps || []).find(s => s.state === 'RUNNING') || null;
  X.flow = { ICON, THINK, stepLabel, labelHtml, countHtml, row, stepRow, rail, current };
})();

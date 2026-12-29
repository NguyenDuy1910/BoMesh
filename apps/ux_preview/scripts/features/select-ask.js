/* Select to ask: the one toolbar over selected text, on every surface where asking about a passage makes sense — a
   document in the Reader, an answer in a conversation, a question of a quiz. Ask AI hands the passage to that surface;
   Copy copies it. A surface registers what can be selected and what Ask does there:
     X.selectAsk.on({ within, min?, ask(node) → (text) => void | null | undefined })
   `within`: the selector the selection must start in. `ask(node)` answers the handler, null (Copy alone: nothing can be
   asked here now) or undefined (no toolbar at all: another page, a mock exam being taken).
   Scrolling, Escape, a new address or a new selection dismisses it. Styles: `.doc-sel` (styles/components.css). */
(() => {
  'use strict';
  const MAX = 800, surfaces = [];
  let ask = null;
  const bar = () => $('#doc-sel');
  const hide = () => { ask = null; bar()?.remove(); };
  const flat = t => t.replace(/\s+/g, ' ').trim();
  function show() {
    hide();
    const sel = getSelection(), text = sel && String(sel).trim(), node = sel?.anchorNode?.parentElement;
    if (!text || !node || text.length > MAX) return;
    const on = surfaces.find(s => node.closest(s.within) && text.length >= (s.min ?? 2)), run = on?.ask(node);
    if (run === undefined) return;
    const r = sel.getRangeAt(0).getBoundingClientRect(), fr = $('#frame').getBoundingClientRect();
    const el = document.createElement('div'); el.id = 'doc-sel'; el.className = 'doc-sel'; el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Selection actions');
    el.innerHTML = (run ? btn('Ask AI', { v: 'ghost', size: 'sm', icon: 'ask', act: 'sel-ask', aria: 'aria-label="Ask about this passage"' }) : '') + btn('Copy', { v: 'ghost', size: 'sm', icon: 'copy', act: 'sel-copy' });
    el.dataset.text = text; ask = run; $('#frame').appendChild(el);
    const w = el.offsetWidth;
    el.style.left = Math.max(8, Math.min(fr.width - w - 8, r.left - fr.left + r.width / 2 - w / 2)) + 'px';
    el.style.top = Math.max(8, r.top - fr.top - 44) + 'px';
  }
  document.addEventListener('mouseup', e => { if (!e.target.closest?.('#doc-sel')) setTimeout(show, 0); });
  document.addEventListener('scroll', e => { if (!e.target.closest?.('#doc-sel')) hide(); }, true);
  window.addEventListener('hashchange', hide);
  // Dragging over an option's words selects them; it never chooses that option. Keys (`detail` 0) always choose.
  document.addEventListener('click', e => { const s = getSelection(), o = e.target.closest?.('.quiz-opt'); if (o && e.detail > 0 && s && !s.isCollapsed && s.toString().trim() && o.contains(s.anchorNode)) e.preventDefault(); }, true);
  A['sel-ask'] = () => { const t = bar()?.dataset.text || '', run = ask; hide(); if (t) run?.(flat(t)); };
  A['sel-copy'] = async () => { const t = bar()?.dataset.text || ''; if (await copyText(t)) hide(); };
  A['esc-page'] = (prev => () => { if (bar()) { hide(); return true; } return prev ? prev() : false; })(A['esc-page']);
  /** A passage as it is quoted in a question: its own quotation marks become single inside the quote's. */
  const quote = (t, n = 240) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t).replace(/“/g, '‘').replace(/”/g, '’');
  X.selectAsk = { on: s => surfaces.push(s), quote };
})();

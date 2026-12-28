/* New chat's examples: what a person can do here, shown before they type (the Claude / ChatGPT pattern, docs/NEW_CHAT.md).
   - A mode without templates (Ask): one row of verbs — Look up · Summarize · Compare · Create a file (and Quiz me while
     no mode makes quizzes). Choosing a verb opens its examples under it: whole sentences, made from the assistant's
     starters and the documents you just read. An example fills the box (attaching the documents it names); it never sends.
   - A mode with a template kind (`templates(mode)`): the template strip under the composer: one row of tiles that scrolls
     sideways (snap, swipe, chevrons on hover when it overflows), from the templates the server lists for that kind
     (data/templates.js, the skills' profiles). Each tile is a scene drawn from the template's own data in its tone
     (core/sketch.js art) and its icon; under it only the title and a two-line description. A tile fills the composer
     with the template's request (features/chat-modes.js `cm-template`); nothing is selected or set. Prefix: cx-; tiles
     tt-. */
(() => {
  'use strict';
  const M = () => X.chatModes;
  const box = () => X.chat.composer('new');
  const st = () => ui('chatEx', { open: null });
  /** What you just read and can still use (and isn't in the box already), newest first. */
  const recent = () => (isVisitor() ? [] : recentResources(10).map(x => x.doc).filter(d => d && X.chat.canDoc(d) && ['ready', 'outdated'].includes(d.status) && !box().files.some(f => f.doc === d.id)));
  const quoted = d => `“${docTitle(d)}”`;

  /* ═══════════════ Template tiles ═══════════════ */
  /** A template's text in the interface language (the server's own words: never translated again). */
  const txt = m => (m && (m[S.lang] || m.en || m.vi)) || '';
  /** The eight tones a profile may name (tokens.css `--tone-<name>-bg/-fg`); a template without one takes its turn. */
  const TONES = ['blue', 'orange', 'green', 'purple', 'red', 'pink', 'teal', 'amber'];
  const KIND_ICON = { DRAFT: 'file-text', QUIZ: 'check-circle' };
  /** How a template looks: its own icon and tone (an unknown icon → the kind's; an unknown tone → one by its place in the
      list) and the scene drawn from its data (core/sketch.js art), varied by `index` — its place in the row it is in —
      so neighbours never share a tilt or a backdrop. */
  function templateLook(t, index) {
    const i = Math.max(0, (D.templates || []).indexOf(t)), at = index ?? i;
    const icon = ICONS[t.icon] ? t.icon : KIND_ICON[t.kind] || 'sparkles', tone = TONES.includes(t.tone) ? t.tone : TONES[i % TONES.length];
    return { icon, tone, art: X.sketch.art(t, at) };
  }
  /** The tile alone: the scene in the tone's pastel and ink, the icon bottom-left on a white square. Decorative — the
      words are the caller's title beside it. */
  function templateTile({ icon, tone, art = '' }) {
    return `<span class="${cx('tt', 'tt--' + tone)}" aria-hidden="true">${art}<span class="tt__icon">${ic(icon)}</span></span>`;
  }
  /** The strip: a small muted caption, then the tiles in one row that scrolls sideways with snap. It is a core
      `[data-overflow]` strip (core/app.js): its edges fade where there is more, it keeps its position across renders;
      the chevrons beside it show on hover at the side that has more. While the templates are loading the caption shows
      and same-size skeleton tiles hold the row, so the tiles land in place and never shift sideways. */
  function templateStrip(title, tiles) {
    const loading = pageLoading();
    if (!loading && !tiles.length) return '';
    const nav = dir => `<button type="button" class="cx-strip__nav cx-strip__nav--${dir < 0 ? 'prev' : 'next'}" data-act="cx-nav" data-dir="${dir}" tabindex="-1" aria-hidden="true">${ic(dir < 0 ? 'chevron-left' : 'chevron-right')}</button>`;
    const row = loading
      ? `<div class="cx-strip__scroll" aria-busy="true" aria-label="${esc(title)}">${Array.from({ length: 4 }, skelTile).join('')}</div>`
      : `<div class="cx-strip__scroll" role="group" aria-label="${esc(title)}" data-overflow data-n="${tiles.length}">${tiles.join('')}</div>${nav(-1)}${nav(1)}`;
    return `<section class="cx-strip" aria-label="${esc(title)}"><h2 class="cx-strip__title">${esc(title)}</h2>
      <div class="${cx('cx-strip__wrap', !loading && arrival())}">${row}</div></section>`;
  }
  /** A tile's skeleton: the picture's 10 : 7 frame, one title line, two description lines (the tile's own boxes). */
  const skelTile = () => `<div class="cx-tile" aria-hidden="true"><span class="cx-tile__pick"><span class="skeleton cx-tile__skel"></span><span class="cx-tile__title"><span class="skeleton skeleton--text" style="width:70%"></span></span><span class="cx-tile__desc cx-tile__desc--skel"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text" style="width:55%"></span></span></span></div>`;
  A['cx-nav'] = el => { const s = el.parentNode.querySelector('.cx-strip__scroll'); if (!s) return; const tile = s.firstElementChild?.getBoundingClientRect().width || 184; s.scrollBy({ left: +el.dataset.dir * (tile + 16) * 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  /** One tile: the picture, then the title and a description clamped to two lines (the server's words, never
      translated). Pressing it fills the composer. */
  const tile = (t, i) => `<div class="cx-tile" data-id="${esc(t.key)}">
      <button type="button" class="cx-tile__pick" data-act="cm-template" data-key="${esc(t.key)}">
        ${templateTile(templateLook(t, i))}
        <span class="cx-tile__title" translate="no">${esc(txt(t.title))}</span>
        <span class="cx-tile__desc" translate="no">${esc(txt(t.description))}</span>
      </button>
    </div>`;
  /** A mode's starters: its kind's templates. */
  const templates = mode => templateStrip('Quick starts', (X.chatModes?.templatesOf(mode) || []).map(tile));

  /* ═══════════════ Ask: verbs, then their examples ═══════════════ */
  const CATS = [
    { id: 'find', icon: 'search', label: 'Look up' },
    { id: 'summary', icon: 'list', label: 'Summarize' },
    { id: 'compare', icon: 'table', label: 'Compare' },
    { id: 'quiz', icon: 'check-circle', label: 'Quiz me' },
    { id: 'file', icon: 'file', label: 'Create a file' },
  ];
  /** One verb's examples: { text, icon, act, data, own (the workspace's own words: never translated) }. */
  function examples(id) {
    const rec = recent();
    const attach = (text, docs, prompt) => ({ text, icon: 'file-text', act: 'cx-ask', data: { docs: docs.map(d => d.id).join(','), prompt } });
    const fill = (text, prompt) => ({ text, icon: 'pencil', act: 'cx-fill', data: { prompt } });
    if (id === 'find') return (X.assistantStarters?.() || D.assistant.starters || []).filter(s => s?.prompt).slice(0, 4).map(s => ({ text: s.prompt, icon: 'message', act: 'cx-fill', data: { prompt: s.prompt }, own: true }));
    if (id === 'summary') return [
      ...rec.slice(0, 2).map(d => attach(`Summarize the key points of ${quoted(d)}`, [d], 'Summarize the key points of the attached documents.')),
      fill('Summarize the key points about …', 'Summarize the key points about '),
    ];
    if (id === 'compare') {
      const pair = rec.slice(0, 2);
      return [
        ...(pair.length < 2 ? [] : [attach(`Compare ${quoted(pair[0])} and ${quoted(pair[1])}`, pair, 'Compare the similarities and differences between the attached documents.')]),
        fill('Compare the similarities and differences between …', 'Compare the similarities and differences between '),
      ];
    }
    // A mode that makes quizzes makes them from its own tab; without one, a question can still ask for one.
    if (id === 'quiz' && !M()?.forKind('QUIZ')) return [...rec.slice(0, 1).map(d => attach(`Write 10 multiple-choice questions from ${quoted(d)} to test me`, [d], 'Write 10 multiple-choice questions from the attached documents to test me.')), fill('Write 10 multiple-choice questions to test me on …', 'Write 10 multiple-choice questions to test me on ')];
    if (id === 'file' && D.assistant.caps?.files) return [
      ...rec.slice(0, 1).map(d => attach(`A one-page Word summary of ${quoted(d)}`, [d], 'Draft a Word document from the attached documents about ')),
      fill('Draft a Word document about …', 'Draft a Word document about '),
      fill('Make an Excel sheet that lists …', 'Make an Excel sheet that lists '),
    ];
    return [];
  }
  /** The verbs. Until the member's home lands (its starter prompts are Look up's examples) the row holds its one-pill
      height with skeleton pills; then the verbs fade in. */
  function ask() {
    if (pageLoading()) return `<div class="cx" id="cx" aria-hidden="true"><div class="chat-starters cx-cats">${[92, 112, 100, 124].map(w => `<span class="skeleton cx-cat--skel" style="width:${w}px"></span>`).join('')}</div></div>`;
    const cats = CATS.map(c => ({ ...c, list: examples(c.id) })).filter(c => c.list.length);
    if (!cats.length) return '';
    const open = cats.find(c => c.id === st().open);
    const chips = cats.map(c => `<button type="button" class="chat-starter cx-cat" data-act="cx-cat" data-id="${c.id}" aria-expanded="${c === open}"${c === open ? ' aria-controls="cx-list"' : ''}>${ic(c.icon, 'i-sm')}<span>${esc(c.label)}</span></button>`).join('');
    const row = x => `<li><button type="button" class="cx-ex" data-act="${x.act}" ${dataAttrs(x.data)}>${ic(x.icon, 'i-sm cx-ex__icon')}<span class="cx-ex__text"${x.own ? ' translate="no"' : ''}>${esc(x.text)}</span></button></li>`;
    const list = open ? `<ul class="cx-list" id="cx-list" aria-label="${esc(open.label)}">${open.list.map(row).join('')}</ul>` : '';
    return `<div class="${cx('cx', arrival())}" id="cx"><div class="chat-starters cx-cats" role="group" aria-label="What you can do">${chips}</div>${list}</div>`;
  }
  const focusCat = id => setTimeout(() => $(`.cx-cat[data-id="${id}"]`)?.focus(), 0);
  A['cx-cat'] = el => { const s = st(), id = el.dataset.id; s.open = s.open === id ? null : id; refresh(); focusCat(id); };
  /** An example fills the box in the interface language, the caret after it; it never sends. */
  A['cx-fill'] = el => { const t = el.dataset.prompt; box().draft = tr(t) ?? t; st().open = null; refresh(); X.chat.focusComposer(); };
  A['cx-ask'] = el => {
    const c = box();
    (el.dataset.docs || '').split(',').map(docById).forEach(d => { if (d && X.chat.canDoc(d) && c.files.length < 5 && !c.files.some(f => f.doc === d.id)) c.files.push({ name: d.name, type: d.type, kind: 'ref', doc: d.id, ready: true }); });
    A['cx-fill'](el);
  };
  // Escape closes the examples, back on their verb.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !st().open || !e.target.closest?.('#cx')) return;
    const id = st().open; st().open = null; refresh(); focusCat(id);
  });

  X.chatExamples = { ask, templates, templateTile, templateLook, txt };
})();

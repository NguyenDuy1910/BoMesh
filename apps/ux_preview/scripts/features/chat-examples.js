/* New chat's examples: what a person can do here, shown before they type (the Claude / ChatGPT pattern, docs/NEW_CHAT.md).
   - Ask: one row of verbs — Look up · Summarize · Compare · Create a file (and Quiz me while the Practice tab is off).
     Choosing a verb opens its examples under it: whole sentences, made from the assistant's starters and the documents you
     just read. An example fills the box (attaching the documents it names); it never sends.
   - Practice and Report: the template strip under the composer (`templateStrip`): one row of tiles that scrolls sideways
     (snap, swipe, chevrons on hover when it overflows, arrow keys move the selection), from the templates the server lists
     (data/templates.js, the skills' profiles). Each tile is a scene drawn from the template's own data in its tone
     (core/sketch.js art: a report's fanned pages with its seal, tag or chart; a quiz's answer sheet with its clock or
     stars) and its icon; under it only the title and a two-line description. Choosing a tile selects it (a ring and a
     check; the others dim) and focuses the box; choosing it again deselects. What the selection means — the chip in the
     composer, the outline caption and the example chips — is the composer's (features/chat-modes.js, `selected()` here).
     Report: the four report types, the type Auto until one is chosen. Practice: Mock exam · Quick check · Go deeper, and
     Your weak spots when there are results; choosing one sets the options (and, with no document chosen, the document it
     would use). The same tile is the Work page's "Make something new" row. Prefix: cx-; tiles tt-. */
(() => {
  'use strict';
  const M = () => X.chatModes;
  const box = () => X.chat.composer('new');
  const st = () => ui('chatEx', { open: null });
  const labelsOf = d => (d.concepts || []).filter(a => a.state !== 'rejected').map(a => conceptById(a.id)).filter(Boolean)
    .flatMap(c => [c.pref?.vi, c.pref?.en, ...(c.alt || []).map(x => x[1])]).filter(Boolean).map(s => s.toLowerCase());
  /** Does a document look like what a job is for (an exam paper for Practice)? Its concepts against the job's signals. */
  const fits = (d, cap) => { const sig = CAPABILITIES[cap]?.signals || []; return labelsOf(d).some(l => sig.some(s => l.includes(s))); };
  /** What you just read and can still use (and isn't in the box already), newest first. */
  const recent = () => (isVisitor() ? [] : recentResources(10).map(x => x.doc).filter(d => d && X.chat.canDoc(d) && ['ready', 'outdated'].includes(d.status) && !box().files.some(f => f.doc === d.id)));
  const quoted = d => `“${docTitle(d)}”`;

  /* ═══════════════ Template tiles (Practice and Report) ═══════════════ */
  /** A template's text in the interface language (the server's own words: never translated again). */
  const txt = m => (m && (m[S.lang] || m.en || m.vi)) || '';
  const templates = kind => (D.templates || []).filter(t => t.kind === kind);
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
  /** The tile alone: the scene in the tone's pastel and ink, the icon bottom-left on a white square and a check when
      `selected`. Decorative — the words are the caller's title beside it. */
  function templateTile({ icon, tone, art = '', selected = false }) {
    return `<span class="${cx('tt', 'tt--' + tone, selected && 'is-selected')}" aria-hidden="true">${art}<span class="tt__icon">${ic(icon)}</span>${selected ? `<span class="tt__check">${ic('check', 'i-sm')}</span>` : ''}</span>`;
  }
  /** One tile in the strip: the press selects it (`act`, `data`, `aria-pressed`); under it the title and a description
      clamped to two lines, nothing else. `own`: the server's text, never translated. */
  function stripTile({ id, look, title, desc, selected = false, act, data = {}, own = false }) {
    const no = own ? ' translate="no"' : '';
    return `<div class="${cx('cx-tile', selected && 'is-selected')}" data-id="${esc(id)}">
      <button type="button" class="cx-tile__pick" data-act="${act}" ${dataAttrs(data)} aria-pressed="${selected}">
        ${templateTile({ ...look, selected })}
        <span class="cx-tile__title"${no}>${esc(title)}</span>
        <span class="cx-tile__desc"${no}>${esc(desc)}</span>
      </button>
    </div>`;
  }
  /** The strip: a small muted caption, then the tiles in one row that scrolls sideways with snap. It is a core
      `[data-overflow]` strip (core/app.js): its edges fade where there is more, it keeps its position across renders and
      brings the pressed tile into view; the chevrons beside it show on hover at the side that has more.
      `selecting`: one is chosen, the others dim. While its reads are in flight (the templates; Practice's weak spots) the
      caption shows and same-size skeleton tiles hold the row, so the tiles land in place and never shift sideways. */
  function templateStrip(title, tiles, selecting) {
    const loading = pageLoading();
    if (!loading && !tiles.length) return '';
    const nav = dir => `<button type="button" class="cx-strip__nav cx-strip__nav--${dir < 0 ? 'prev' : 'next'}" data-act="cx-nav" data-dir="${dir}" tabindex="-1" aria-hidden="true">${ic(dir < 0 ? 'chevron-left' : 'chevron-right')}</button>`;
    const row = loading
      ? `<div class="cx-strip__scroll" aria-busy="true" aria-label="${esc(title)}">${Array.from({ length: 4 }, skelTile).join('')}</div>`
      : `<div class="cx-strip__scroll" role="group" aria-label="${esc(title)}" data-overflow data-n="${tiles.length}">${tiles.join('')}</div>${nav(-1)}${nav(1)}`;
    return `<section class="${cx('cx-strip', selecting && 'is-selecting')}" aria-label="${esc(title)}"><h2 class="cx-strip__title">${esc(title)}</h2>
      <div class="${cx('cx-strip__wrap', !loading && arrival())}">${row}</div></section>`;
  }
  /** A tile's skeleton: the picture's 10 : 7 frame, one title line, two description lines (the tile's own boxes). */
  const skelTile = () => `<div class="cx-tile" aria-hidden="true"><span class="cx-tile__pick"><span class="skeleton cx-tile__skel"></span><span class="cx-tile__title"><span class="skeleton skeleton--text" style="width:70%"></span></span><span class="cx-tile__desc cx-tile__desc--skel"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text" style="width:55%"></span></span></span></div>`;
  A['cx-nav'] = el => { const s = el.parentNode.querySelector('.cx-strip__scroll'); if (!s) return; const tile = s.firstElementChild?.getBoundingClientRect().width || 184; s.scrollBy({ left: +el.dataset.dir * (tile + 16) * 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  /* Arrow keys move the selection along the strip (Home/End to its ends); the chosen tile keeps the focus. */
  document.addEventListener('keydown', e => {
    const t = e.target.closest?.('.cx-tile__pick'); if (!t || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const all = [...t.closest('.cx-strip__scroll').querySelectorAll('.cx-tile__pick')], i = all.indexOf(t);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)));
    e.preventDefault();
    const next = all[n]; if (next === t) return;
    if (next.getAttribute('aria-pressed') !== 'true') A['cx-pick'](next, { keep: true });
    requestAnimationFrame(() => { const el = $(`.cx-tile[data-id="${CSS.escape(next.closest('.cx-tile').dataset.id)}"] .cx-tile__pick`); el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
  });

  /* ── Practice: the quiz templates, and your weak spots ── */
  /** Your weak spots is the client's own start, not a server template: the target on the one tone no template takes. */
  const WEAK_LOOK = () => ({ icon: 'target', tone: 'pink', art: X.sketch.art({ kind: 'QUIZ', options: { questions: '5' } }, 3) });
  /** The starts, each with the documents it would use when none is chosen yet: your weak topics' sources; an exam paper
      you read for the mock exam; the latest course material (lectures, chapters) for the rest — what you read that
      isn't for studying is never offered. A start with no document to offer still works: a topic alone is enough. */
  function starts() {
    const rec = recent(), exam = rec.find(d => fits(d, 'practice'));
    const other = rec.filter(d => d !== exam && fits(d, 'study-guide'));
    const weak = (X.quizReview?.weakTopics().rows || []).slice(0, 2);
    const one = d => (d ? [d.id] : []), pick = { exam: one(exam), quick: one(other[0] || exam), deep: one(other[1] || other[0] || exam) };
    const out = [];
    if (weak.length) {
      const topics = weak.map(t => t.topic).join(', ');
      out.push({ id: 'weak', look: WEAK_LOOK(), title: 'Your weak spots', desc: `${topics} — from the questions you missed`, options: { format: 'practice', count: 'auto', mix: 'balanced' }, docs: [...new Set(weak.flatMap(t => t.docs))].slice(0, 5), focus: topics, examples: [] });
    }
    templates('QUIZ').forEach(t => out.push({ id: t.key, look: templateLook(t, out.length), title: txt(t.title), desc: txt(t.description), own: true, options: M().templateOptions(t), docs: pick[t.key] || [], examples: t.examples.map(e => txt(e)) }));
    return out;
  }
  const same = (a, b) => ['format', 'count', 'mix', 'minutes'].every(k => (b[k] === undefined ? true : a[k] === b[k]));
  const practiceSelected = s => same(M().options('practice'), s.options) && (s.id !== 'weak' || box().draft === s.focus);
  function practice() {
    if (!M()?.isOn('practice')) return '';
    const list = starts(), sel = list.find(practiceSelected);
    return templateStrip('Quick starts', list.map(s => stripTile({ ...s, selected: s === sel, act: 'cx-pick', data: { kind: 'practice', id: s.id } })), !!sel);
  }

  /* ── Report: the report types ── */
  function report() {
    if (!M()?.isOn('report')) return '';
    const cur = M().options('report').type, list = templates('DRAFT');
    return templateStrip('Choose a report type', list.map((t, i) => stripTile({ id: t.key, look: templateLook(t, i), title: txt(t.title), desc: txt(t.description), own: true, selected: cur === t.key, act: 'cx-pick', data: { kind: 'report', id: t.key } })), list.some(t => t.key === cur));
  }
  /** The chosen template of a job, for the composer's chip, caption and example chips: `{ id, icon, title, own,
      examples, outline? }`, or null while nothing is chosen (Report: Auto; Practice: the default options). */
  function selected(mode) {
    if (mode === 'report') {
      const t = templates('DRAFT').find(x => x.key === M().options('report').type); if (!t) return null;
      return { id: t.key, icon: templateLook(t).icon, title: txt(t.title), own: true, examples: t.examples.map(e => txt(e)), outline: t.outline };
    }
    const s = starts().find(practiceSelected); if (!s) return null;
    return { id: s.id, icon: s.look.icon, title: s.title, own: !!s.own, examples: s.examples };
  }
  /** A tile sets its job up and puts the cursor in the box. Practice: the options, the documents (none chosen yet) and
      the focus; the chosen one again goes back to the defaults. Report: the type; the chosen one again goes back to Auto.
      `keep`: the arrow keys move the selection and keep the focus on the strip. */
  A['cx-pick'] = (el, { keep = false } = {}) => {
    st().open = null;
    const focus = () => { if (!keep) setTimeout(() => $('#chat-input')?.focus({ preventScroll: true }), 0); };
    if (el.dataset.kind === 'report') {
      const o = M().options('report'); o.type = o.type === el.dataset.id ? 'auto' : el.dataset.id; refresh(); focus(); return;
    }
    const s = starts().find(x => x.id === el.dataset.id); if (!s) return;
    if (practiceSelected(s)) { M().resetOptions('practice'); if (s.focus && box().draft === s.focus) box().draft = ''; refresh(); focus(); return; }
    const have = box().files.some(f => f.doc);
    M().apply('practice', { options: s.options, docs: have ? [] : s.docs, focus: s.focus || '' });
    focus();
  };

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
    // The Practice tab makes quizzes as Work; without it, a question can still ask for one.
    if (id === 'quiz' && !M()?.isOn('practice')) return [...rec.slice(0, 1).map(d => attach(`Write 10 multiple-choice questions from ${quoted(d)} to test me`, [d], 'Write 10 multiple-choice questions from the attached documents to test me.')), fill('Write 10 multiple-choice questions to test me on …', 'Write 10 multiple-choice questions to test me on ')];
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

  X.chatExamples = { ask, practice, report, selected, templateTile, templateLook, txt };
})();

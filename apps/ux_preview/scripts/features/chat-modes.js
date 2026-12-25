/* New chat's modes (docs/NEW_CHAT.md › Modes): one composer, five jobs. Ask is the conversation (features/chat.js); Practice,
   Study, Compare and Draft make a piece of Work from the documents chosen here (features/work*.js), every part cited.
   - The mode lives in the address (/chat?mode=practice&doc=a,b): it can be shared, and Back returns to the previous mode.
   - Switching keeps the chosen documents and the typed text; the composer stays where it is and only its contents change.
   - A mode shows only while Work and its workflow are on (Settings › Workspace setup); with Ask alone there is no selector.
   - The primary stays enabled: pressed with something missing, it says exactly what, where it is missing. */
(() => {
  'use strict';
  const composer = key => X.chat.composer(key);
  const canDoc = d => X.chat.canDoc(d);
  const MAX = 5;
  /** One entry per mode. workflow: what it makes (core/workspace.js WORKFLOWS); min: documents it needs. */
  const MODES = {
    ask: { icon: 'message', label: () => 'Ask', desc: 'Get an answer with its sources' },
    practice: {
      icon: 'check-circle', label: () => 'Practice', workflow: 'practice-quiz', min: 1, desc: 'Practise with questions from your documents',
      title: 'Practise from your documents', lead: 'Pick an exam paper or a lecture. Every answer shows the page it comes from.',
      placeholder: 'Anything to focus on? For example, normalization (optional)', primary: o => (o.format === 'exam' ? 'Create mock exam' : 'Create practice'),
    },
    study: {
      icon: 'book', label: () => 'Study', workflow: 'study-guide', min: 1, desc: 'A summary, key terms and self-check',
      title: 'Understand your material quickly', lead: 'A summary, key terms and questions to check yourself, each with its source.',
      placeholder: 'What do you need to understand? (optional)', primary: () => 'Create study guide',
    },
    compare: {
      icon: 'table', label: () => 'Compare', workflow: 'review', min: 2, desc: 'Documents side by side',
      title: 'See documents side by side', lead: 'Pick two or more. Every finding cites the passage it comes from.',
      placeholder: 'What do you need to decide? (optional)', primary: () => 'Build comparison',
    },
    draft: {
      // "Draft" alone is the status word (Nháp): the mode's name is chosen where it is defined (core/i18n.js inLang).
      icon: 'pencil', label: () => inLang('Draft', 'Soạn tài liệu'), workflow: 'draft', min: 1, desc: 'A first draft from your sources',
      title: 'Start from a first draft', lead: 'Choose what you’re writing. Every claim cites the document it comes from.',
      placeholder: 'What should it say? For example, who it’s for and the main point (optional)', primary: () => 'Write draft',
    },
  };
  const ORDER = ['ask', 'practice', 'study', 'compare', 'draft'];
  /** The mode a piece of Work was made in (its setup can be reopened there). */
  const MODE_OF = { 'practice-quiz': 'practice', 'study-guide': 'study', review: 'compare', draft: 'draft' };

  const flows = () => curWs()?.workflows || wsTemplate().workflows;
  const isOn = m => m === 'ask' || (!!MODES[m]?.workflow && hasModule('work') && flows().includes(MODES[m].workflow));
  const available = () => ORDER.filter(isOn);
  const current = (query = S.cur?.query || {}) => (isOn(query.mode) ? query.mode : 'ask');
  const st = () => ui('chatModes', { opts: {}, err: null, applied: null });
  const box = () => composer('new');

  /* ═══════════════ Options (sensible defaults: a person in a hurry only picks a document) ═══════════════ */
  const DEFAULTS = {
    // Auto: the assistant writes as many questions as the documents support (5 to 15), so a person only picks documents.
    practice: { count: 'auto', mix: 'balanced', format: 'practice', minutes: 15 },
    study: { depth: 'full', check: true },
    compare: { picked: null, own: [], adding: false, text: '' },
    draft: { type: 'email', tone: 'neutral', length: 'medium' },
  };
  const opts = m => (st().opts[m] ??= clone(DEFAULTS[m]));
  /** Criteria offered for the chosen documents: papers compare on method and results; everything else on what a reader
      decides by. A person's own criteria join them. */
  const PAPER_CRITERIA = ['Method', 'Dataset', 'Result', 'Limitations'];
  const POLICY_CRITERIA = ['Eligibility', 'Amount', 'Deadline', 'How to apply'];
  const isPaper = d => /\b(19|20)\d\d\s+[—–-]/.test(d?.name || '');
  const suggested = () => { const ds = chosenDocs(); return ds.length && ds.every(isPaper) ? PAPER_CRITERIA : POLICY_CRITERIA; };
  function criteria() {
    const o = opts('compare'), sug = suggested();
    if (!o.picked || o.for !== sug.join()) { o.picked = sug.slice(0, 3); o.for = sug.join(); }
    return [...o.picked, ...o.own];
  }

  /* ═══════════════ Sources: the composer's files (Ask's attachments are the same list) ═══════════════ */
  const ref = d => ({ name: d.name, type: d.type, kind: 'ref', doc: d.id, ready: true });
  const own = d => !!kbById(d?.kb)?.personal;
  /** What a chosen file is doing right now; `gone`: the person can no longer open it (never named, never shown). */
  function stateOf(f) {
    if (f.error) return { bad: true, text: f.error };
    if (f.progress != null && f.progress < 100) return { busy: 'upload', text: `Uploading ${Math.round(f.progress)}%`, pct: f.progress };
    if (!f.ready) return { busy: 'prep', text: 'Preparing…' };
    const d = docById(f.doc);
    if (!d || !canDoc(d) || d.archived) return { gone: true };
    if (d.status === 'unsupported') return { bad: true, text: 'No readable text' };
    if (d.status === 'failed') return { bad: true, text: own(d) ? 'Couldn’t prepare' : 'Couldn’t be processed' };
    if (d.status === 'processing' || (d.status === 'pending' && own(d))) return { busy: 'prep', text: 'Preparing…' };
    if (d.status === 'pending') return { bad: true, text: 'Not processed yet' };
    return {};
  }
  const chosen = () => box().files.map((f, i) => ({ f, i, s: stateOf(f) }));
  const chosenDocs = () => chosen().filter(x => !x.s.gone && !x.s.bad && !x.s.busy).map(x => docById(x.f.doc));
  const docIds = () => [...new Set(box().files.filter(f => f.doc && !stateOf(f).gone).map(f => f.doc))];

  /** The address follows the selection (replace: picking documents isn't a step Back should undo); switching modes pushes. */
  function writeAddress() {
    if (S.cur?.r.page !== 'chats') return;
    const m = current(), ids = docIds(), q = new URLSearchParams();
    if (m !== 'ask') { q.set('mode', m); if (ids.length) q.set('doc', ids.join(',')); }
    st().applied = q.get('doc') || '';
    const path = '/chat' + (q.toString() ? '?' + q.toString().replace(/%2C/g, ',') : '');
    if (location.hash.slice(1) !== path) history.replaceState(null, '', '#' + path);
  }
  /** An address with documents (a shared link, Back, an idea, Change setup) sets the selection; uploads in flight stay. */
  function sync(query) {
    const m = current(query), want = String(query.doc || '');
    if (!want || st().applied === want) return m;
    st().applied = want;
    const c = box(), docs = want.split(',').map(docById).filter(d => d && canDoc(d) && !d.archived).slice(0, MAX);
    c.files = [...c.files.filter(f => !f.doc && !f.error), ...docs.map(ref)].slice(0, MAX);
    return m;
  }

  /* ═══════════════ Selector: underline tabs; one menu button on narrow screens ═══════════════ */
  function selector(mode) {
    const list = available(); if (list.length < 2) return '';
    const tabs = list.map(m => `<button type="button" class="tabs__tab" id="chat-mode-${m}" aria-pressed="${m === mode}" data-act="chat-mode" data-value="${m}" data-tip="${esc(MODES[m].desc)}">${ic(MODES[m].icon, 'i-sm')}${esc(MODES[m].label())}</button>`).join('');
    const M = MODES[mode];
    return `<div class="chat-modes">
      <nav class="tabs tabs--secondary chat-modes__tabs" aria-label="What to do"><div class="tabs__list" role="group">${tabs}</div></nav>
      ${btn(M.label(), { v: 'secondary', size: 'sm', icon: M.icon, iconRight: 'chevron-down', menu: 'chat-mode', id: 'chat-mode-menu', cls: 'chat-modes__menu', aria: `aria-label="${esc('What to do: ' + M.label())}"` })}
    </div>`;
  }
  MENUS['chat-mode'] = () => available().map(m => ({ checked: m === current(), html: `${ic(MODES[m].icon)}<span class="chat-modes__item"><span class="truncate">${esc(MODES[m].label())}</span><span class="chat-modes__desc truncate">${esc(MODES[m].desc)}</span></span>`, run: () => A['chat-mode']({ dataset: { value: m } }) }));
  let resizeFrom = null;
  A['chat-mode'] = el => {
    const m = el.dataset.value; if (!isOn(m) || m === current()) return;
    resizeFrom = $('#chat-composer')?.offsetHeight || null;
    st().err = null; st().tried = false;
    const ids = docIds();
    go(m === 'ask' ? '/chat' : `/chat?mode=${m}${ids.length ? '&doc=' + ids.join(',') : ''}`);
  };
  /* Arrow keys move between the modes (Tab leaves the group). */
  document.addEventListener('keydown', e => {
    const t = e.target.closest?.('.chat-modes__tabs [data-act="chat-mode"]'); if (!t || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const all = [...t.parentNode.querySelectorAll('[data-act="chat-mode"]')], i = all.indexOf(t);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
    e.preventDefault(); all[n].focus();
  });

  /* ═══════════════ The job's composer ═══════════════
     Ask's composer with two controls in its bar: *Add documents* (chips above the box, × each) and one options button that
     says what's chosen ("Full guide · Self-check") and opens the options in a popover. Nothing else sits in it. Practice
     differs (practiceSetup below): its few options show in the box. With no document yet, what you just read waits under
     the composer, one click each. */
  /** Recently read documents that can still be added. */
  const recents = () => { const have = new Set(docIds()); return recentResources(10).map(x => x.doc).filter(d => d && canDoc(d) && !have.has(d.id) && d.status !== 'unsupported').slice(0, 3); };
  /** What to say is missing: once the primary was pressed, the check runs on every change, so the message follows the
      fix (and goes once it's fixed). Adding past the limit says so on its own. */
  const errNow = mode => { if (st().err?.limit && box().files.length < MAX) st().err = null; return st().err || (st().tried ? problem(mode) : null); };
  function chipsHtml() {
    const shown = chosen().filter(x => !x.s.gone);
    return shown.map(({ f, i, s }) => {
      const name = docById(f.doc) ? docTitle(docById(f.doc)) : bareName(f.name);
      return `<span class="${cx('cm-doc', s.busy && 'is-busy', s.bad && 'is-bad')}" data-tip="${esc(f.name)}">${s.bad ? ic('alert', 'i-sm cm-doc__warn') : fileIcon(f.type || f.name.split('.').pop(), 'sm')}<span class="cm-doc__name truncate" translate="no">${esc(name)}</span>${s.text ? `<span class="cm-doc__state num">${s.busy === 'prep' ? spinner('sm') : ''}${esc(s.text)}</span>` : ''}<button type="button" class="cm-doc__x" data-act="wk-unattach" data-i="${i}" aria-label="Remove ${esc(f.name)}" data-tip="Remove">${ic('x', 'i-xs')}</button>${s.busy === 'upload' ? `<span class="cm-doc__bar" style="width:${s.pct}%"></span>` : ''}</span>`;
    }).join('');
  }
  MENUS['cm-add'] = () => {
    const rec = recents();
    return [
      ...(rec.length ? [{ section: 'Recently read', icon: 'history' }, ...rec.map(d => ({ html: `${fileIcon(d.type, 'sm')}<span class="grow truncate" translate="no">${esc(docTitle(d))}</span>`, run: () => A['cm-add']({ dataset: { id: d.id } }) })), { sep: true }] : []),
      { label: 'From the library…', icon: 'library', run: () => A['cm-library']() },
      { label: 'Upload…', icon: 'upload', run: () => A['cm-upload']() },
    ];
  };
  const tooMany = () => ({ where: 'sources', limit: true, text: `Up to ${MAX} documents. Remove one to add another.` });
  A['cm-add'] = el => {
    const d = docById(el.dataset.id), c = box(); if (!d || !canDoc(d)) return;
    if (c.files.some(f => f.doc === d.id)) return;
    if (c.files.length >= MAX) { st().err = tooMany(); refresh(); return; }
    c.files.push(ref(d)); st().err = null; refresh(); refocus();
  };
  // A visitor sets the job up (browsing titles needs no account); uploading stores a file, so that asks them to sign in.
  A['cm-library'] = () => X.chatFiles?.openPicker({ forMode: true });
  A['cm-upload'] = () => requireMember(null, () => { if (box().files.length >= MAX) { st().err = tooMany(); refresh(); return; } $('#wk-file-in')?.click(); });
  /** After adding, the cursor goes to the box: the next useful thing is the note or the primary. */
  const refocus = () => requestAnimationFrame(() => $('#chat-input')?.focus({ preventScroll: true }));

  /* ── Options (a popover from the composer's bar). Icons name choices (depth, type); numbers and scales stay text and
     their group label carries the icon. Each group says what its choice means in one line. ── */
  const group = (label, control, icon = '', note = '') => `<div class="cm-opt" role="group" aria-label="${esc(label)}"><span class="cm-opt__label">${icon ? ic(icon, 'i-sm') : ''}${esc(label)}</span>${control}${note ? `<p class="cm-opt__note">${esc(note)}</p>` : ''}</div>`;
  const pick = (mode, key, value, options, label) => seg({ value, options, act: 'cm-opt', data: { mode, k: key }, label, full: true });
  const LABEL = { quick: 'Quick', full: 'Full', announcement: 'Announcement', email: 'Email', proposal: 'Proposal', decision: 'Decision', formal: 'Formal', neutral: 'Neutral', friendly: 'Friendly', short: 'Short', medium: 'Medium', long: 'Long' };
  function optionsBody(mode) {
    const o = opts(mode);
    if (mode === 'study') return group('Depth', pick('study', 'depth', o.depth, [['quick', 'Quick', 'zap'], ['full', 'Full', 'file-text']], 'Depth'), '', o.depth === 'quick' ? 'A paragraph and the key terms.' : 'Summary, key terms and a worked example.')
      + `<label class="cm-opt cm-opt--switch">${ic('help', 'i-sm')}<span class="cm-opt__label grow">Self-check questions</span>${switchCtl({ id: 'cm-check', on: o.check, act: 'cm-check', label: 'Self-check questions' })}</label>`;
    if (mode === 'compare') {
      const list = criteria(), sug = suggested();
      const chip = (l, on, mine) => `<button type="button" class="${cx('cm-crit', mine && 'cm-crit--own')}" aria-pressed="${on}" data-act="cm-crit" data-label="${esc(l)}" ${mine ? `aria-label="${esc(`Remove ${l}`)}"` : ''}>${on && !mine ? ic('check', 'i-xs') : ''}<span>${esc(l)}</span>${mine ? ic('x', 'i-xs') : ''}</button>`;
      const add = o.adding
        ? `<span class="cm-crit-add">${input({ id: 'cm-crit-in', bind: 'chatModes.opts.compare.text', value: o.text, placeholder: 'For example, Cost', size: 'sm', onEnter: 'cm-crit-add', attrs: 'data-esc="cm-crit-cancel" data-blur="cm-crit-cancel" aria-label="Your own criterion" maxlength="40"', autofocus: true })}</span>`
        : `<button type="button" class="cm-crit cm-crit--add" data-act="cm-crit-open">${ic('plus', 'i-xs')}<span>Add your own</span></button>`;
      return group('Suggested', `<span class="cm-crits">${sug.map(l => chip(l, list.includes(l), false)).join('')}${o.own.map(l => chip(l, true, true)).join('')}${add}</span>`, 'sparkles', 'Each criterion becomes a column.');
    }
    if (mode === 'draft') return group('Type', pick('draft', 'type', o.type, [['announcement', 'Announcement', 'megaphone'], ['email', 'Email', 'mail'], ['proposal', 'Proposal', 'briefcase'], ['decision', 'Decision', 'scale']], 'What you’re writing'))
      + group('Tone', pick('draft', 'tone', o.tone, [['formal', 'Formal'], ['neutral', 'Neutral'], ['friendly', 'Friendly']], 'Tone'), 'message')
      + group('Length', pick('draft', 'length', o.length, [['short', 'Short'], ['medium', 'Medium'], ['long', 'Long']], 'Length'), 'rows');
    return '';
  }
  /** The options button's words: what is chosen, short (each part its own text, so each is translated). */
  function summary(mode) {
    const o = opts(mode);
    if (mode === 'practice') return [];
    if (mode === 'study') return [o.depth === 'quick' ? inLang('Quick guide', 'Bản ngắn') : inLang('Full guide', 'Bản đầy đủ'), ...(o.check ? ['Self-check'] : [])];
    if (mode === 'compare') { const n = criteria().length; return [n ? plural(n, 'criterion', 'criteria') : 'No criteria']; }
    if (mode === 'draft') return [LABEL[o.type], LABEL[o.tone], LABEL[o.length]];
    return [];
  }
  PO['cm-opts'] = () => { const m = current(); return { title: m === 'compare' ? 'Compare on' : 'Options', width: 380, body: `<div class="cm-pop">${optionsBody(m)}</div>` }; };
  A['cm-opt'] = el => { const o = opts(el.dataset.mode); const k = el.dataset.k, v = el.dataset.value; o[k] = ['count', 'minutes'].includes(k) && v !== 'auto' ? +v : v; refresh(); refreshLayer(); };
  A['cm-check'] = () => { const o = opts('study'); o.check = !o.check; refresh(); refreshLayer(); };
  A['cm-crit'] = (el, e) => {
    e?.stopPropagation();
    const o = opts('compare'), l = el.dataset.label; criteria();
    if (o.own.includes(l)) o.own = o.own.filter(x => x !== l);
    else o.picked = o.picked.includes(l) ? o.picked.filter(x => x !== l) : [...o.picked, l];
    if (st().err?.where === 'criteria') st().err = null;
    refresh(); refreshLayer();
  };
  A['cm-crit-open'] = (el, e) => { e?.stopPropagation(); const o = opts('compare'); o.adding = true; o.text = ''; refresh(); refreshLayer(); requestAnimationFrame(() => $('#cm-crit-in')?.focus()); };
  A['cm-crit-cancel'] = () => { const o = opts('compare'); if (!o.adding) return; if ((o.text || '').trim()) return A['cm-crit-add'](); o.adding = false; refresh(); refreshLayer(); };
  A['cm-crit-add'] = () => {
    const o = opts('compare'), l = String(o.text || $('#cm-crit-in')?.value || '').trim().replace(/\s+/g, ' ');
    o.adding = false; o.text = '';
    if (l && ![...criteria()].some(x => x.toLowerCase() === l.toLowerCase())) { o.own.push(l); if (st().err?.where === 'criteria') st().err = null; }
    refresh(); refreshLayer(); requestAnimationFrame(() => $('[data-act="cm-crit-open"]')?.focus());
  };

  /* ── Practice sets up in the box itself (approved design), with nothing behind a popover: no document yet → the box is
     a drop zone with Upload and Choose from library (files dropped anywhere on the page land here too); with documents →
     the list, the options (one quiet labelled group each; Minutes only for a mock exam), the focus line, the primary. ── */
  function practiceSetup() {
    const o = opts('practice');
    const row = (label, key, options) => `<div class="cm-row" role="group" aria-label="${esc(label)}"><span class="cm-row__label">${esc(label)}</span>${seg({ value: o[key], options, act: 'cm-opt', data: { mode: 'practice', k: key }, size: 'sm' })}</div>`;
    return `<div class="cm-rows">
      ${row('Questions', 'count', [['auto', 'Auto'], [5, '5'], [10, '10'], [15, '15']])}
      ${row('Difficulty', 'mix', [['easy', 'Easy'], ['balanced', 'Balanced'], ['hard', 'Hard']])}
      ${row(inLang('Format', 'Hình thức'), 'format', [['practice', 'Practice'], ['exam', 'Mock exam']])}
      ${o.format === 'exam' ? row('Minutes', 'minutes', [[10, '10'], [15, '15'], [30, '30']]) : ''}
      <p class="cm-rows__note">${esc(o.format === 'exam' ? 'Timed. Answers and sources show after you submit.' : 'Each answer is checked right away, with its source.')}</p>
    </div>`;
  }
  const dropZone = () => `<div class="cm-drop" role="group" aria-labelledby="cm-drop-h">${ic('upload', 'cm-drop__icon')}<p class="cm-drop__title" id="cm-drop-h">Add the documents to practise from</p><p class="cm-drop__note">Drop files here · PDF, Office and text, up to 100 MB</p><div class="cm-drop__acts">${btn('Upload', { v: 'secondary', size: 'sm', icon: 'upload', act: 'cm-upload', id: 'cm-upload' })}${btn('Choose from library', { v: 'secondary', size: 'sm', icon: 'library', act: 'cm-library' })}</div></div>`;

  function composerHtml(mode) {
    const M = MODES[mode], c = box(), chips = chipsHtml(), err = errNow(mode), n = chosen().filter(x => !x.s.gone).length;
    const gone = chosen().length - n, practice = mode === 'practice';
    const add = n >= MAX || (practice && !n) ? '' : n
      ? btn('Add', { v: 'ghost', size: 'sm', icon: 'plus', menu: 'cm-add', id: 'cm-add-btn', cls: 'cm-add', tip: 'Add documents' })
      : btn('Add documents', { v: 'secondary', size: 'sm', icon: 'plus', menu: 'cm-add', id: 'cm-add-btn', cls: 'cm-add' });
    const parts = summary(mode);
    const set = parts.length ? `<button type="button" class="button button--ghost button--sm cm-set" id="cm-set" data-popover="cm-opts" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`Options: ${parts.join(', ')}`)}">${ic('sliders')}<span class="cm-set__text">${parts.map(p => `<span>${esc(p)}</span>`).join('<span class="cm-set__dot" aria-hidden="true">·</span>')}</span>${ic('chevron-down')}</button>` : '';
    const rec = !n ? recents() : [];
    const below = rec.length ? `<div class="chat-context cm-recents" role="group" aria-label="Recently read"><span class="chat-context__label">${ic('history', 'i-xs')}Use what you just read</span>${rec.map(d => `<button type="button" class="chat-context__doc" data-act="cm-add" data-id="${esc(d.id)}" data-tip="${esc(d.name)}">${fileIcon(d.type, 'sm')}<span class="truncate" translate="no">${esc(docTitle(d))}</span>${ic('plus', 'i-xs')}</button>`).join('')}</div>` : '';
    const errHtml = err ? `<p class="field-error cm-err" id="cm-err" role="alert">${ic('alert-circle')}<span>${esc(err.text)}</span></p>` : '';
    const goneHtml = gone ? `<p class="cm-gone">${ic('lock', 'i-xs')}<span>${gone === 1 ? 'A document you can no longer open was left out.' : `${plural(gone, 'document')} you can no longer open were left out.`}</span></p>` : '';
    const sources = chips ? `<div class="chat-composer__files cm-files" role="group" aria-label="Documents to use">${chips}</div>` : practice ? dropZone() : '';
    return `<div class="${cx('chat-composer', 'chat-composer--lg', 'chat-composer--mode', err && 'is-invalid')}" id="chat-composer" data-mode="${mode}">
      <div class="cm-body">
        ${sources}
        ${practice && chips ? practiceSetup() : ''}
        <textarea class="chat-composer__input" id="chat-input" rows="2" placeholder="${esc(M.placeholder)}" aria-label="${esc(M.placeholder)}" data-bind="composer.new.draft" data-input="chat-draft" data-enter="chat-send">${esc(c.draft)}</textarea>
        <div class="chat-composer__bar">${add}${set}<span class="grow"></span>${btn(M.primary(opts(mode)), { v: 'primary', act: 'chat-send', id: 'cm-go', cls: 'cm-go' })}</div>
      </div>
      <input type="file" id="wk-file-in" multiple hidden data-change="wk-file-picked" aria-label="Choose files to upload">
    </div>${errHtml}${goneHtml}${below}`;
  }
  const head = mode => ({ title: MODES[mode].title, lead: MODES[mode].lead });

  /* ═══════════════ Create ═══════════════ */
  /** What stops the mode from starting, said where it is missing; null when it can start. */
  function problem(mode) {
    const list = chosen().filter(x => !x.s.gone), min = MODES[mode].min;
    if (!list.length) return { where: 'sources', text: min > 1 ? 'Choose two or more documents to compare.' : 'Choose at least one document.', focus: '#cm-add-btn, #cm-upload' };
    const up = list.find(x => x.s.busy === 'upload'); if (up) return { where: 'sources', text: `Wait for ${up.f.name} to finish uploading.` };
    const prep = list.find(x => x.s.busy === 'prep'); if (prep) return { where: 'sources', text: `${prep.f.name} is still being prepared. It takes a moment.` };
    const bad = list.find(x => x.s.bad); if (bad) return { where: 'sources', text: `Remove ${bad.f.name} to continue (${bad.s.text}).` };
    if (list.length < min) return { where: 'sources', text: 'Add one more document to compare.', focus: '#cm-add-btn' };
    if (mode === 'compare' && !criteria().length) return { where: 'criteria', text: 'Choose at least one thing to compare on.', focus: '#cm-set' };
    return null;
  }
  function create() {
    const mode = current(), p = problem(mode);
    st().tried = true; st().err = null;
    if (p) { refresh(); requestAnimationFrame(() => ((p.focus && $(p.focus)) || $('#cm-err') || $('#chat-input'))?.focus?.()); return; }
    st().tried = false;
    const o = opts(mode), focus = box().draft.trim();
    const options = mode === 'practice' ? { count: o.count, mix: o.mix, format: o.format, ...(o.format === 'exam' ? { minutes: o.minutes } : {}) } : mode === 'study' ? { depth: o.depth, check: o.check } : mode === 'compare' ? { criteria: criteria(), critTouched: true } : { type: o.type, tone: o.tone, length: o.length };
    const snap = { mode, sources: chosenDocs().map(d => d.id), options: { ...options, ...(focus ? { focus } : {}) } };
    // A visitor sets everything up; creating asks them to sign in, then the same task starts.
    requireMember(mode, () => start(snap));
  }
  function start(s) {
    const wf = MODES[s.mode].workflow, kind = WORKFLOWS[wf]?.kind, k = WORK_KINDS[kind];
    const ctx = { workflow: wf, space: null, sources: s.sources, options: s.options };
    let title = '';
    try { title = k?.title?.(ctx) || ''; } catch (_) { /* default title */ }
    const c = box(); c.draft = ''; c.files = []; st().applied = null;
    X.work.create({ workflow: wf, kind, title: title || WORKFLOWS[wf].label, sources: s.sources, options: s.options });
  }
  /** Change setup / Start again: the work's documents and options back in its mode's composer. */
  function restore(w) {
    const mode = MODE_OF[w.workflow]; if (!mode || !isOn(mode)) { go('/chat'); return; }
    const o = opts(mode), wo = w.options || {};
    if (mode === 'practice') Object.assign(o, { count: wo.count || o.count, mix: wo.mix || o.mix, format: wo.format || o.format, minutes: wo.minutes || o.minutes });
    if (mode === 'study') Object.assign(o, { depth: wo.depth || o.depth, check: wo.check !== false });
    if (mode === 'compare' && wo.criteria) { o.picked = wo.criteria.filter(l => suggested().includes(l)); o.own = wo.criteria.filter(l => !o.picked.includes(l)); }
    if (mode === 'draft') Object.assign(o, { type: wo.type || o.type, tone: wo.tone || o.tone, length: wo.length || o.length });
    const c = box(), docs = (w.sources || []).map(docById).filter(d => d && canDoc(d)).slice(0, MAX);
    c.files = docs.map(ref); c.draft = wo.focus || ''; st().err = null;
    const ids = docs.map(d => d.id).join(',');
    st().applied = ids;
    go(`/chat?mode=${mode}${ids ? '&doc=' + ids : ''}`);
  }
  /** The other modes the same documents can go to next (a quiet line under a result). */
  function nextModes(w) {
    const here = MODE_OF[w.workflow], docs = (w.sources || []).filter(id => canDoc(docById(id)));
    if (!docs.length) return [];
    return ORDER.filter(m => m !== 'ask' && m !== here && isOn(m) && docs.length >= (MODES[m].min || 1)).map(m => ({ mode: m, icon: MODES[m].icon, label: MODES[m].label(), href: `/chat?mode=${m}&doc=${docs.slice(0, MAX).join(',')}` }));
  }

  /* ═══════════════ Ideas under Ask's composer: a job, from what you just read ═══════════════ */
  const labelsOf = d => (d.concepts || []).filter(a => a.state !== 'rejected').map(a => conceptById(a.id)).filter(Boolean)
    .flatMap(c => [c.pref?.vi, c.pref?.en, ...(c.alt || []).map(x => x[1])]).filter(Boolean).map(s => s.toLowerCase());
  const fits = (d, cap) => { const sig = CAPABILITIES[cap]?.signals || []; const ls = labelsOf(d); return ls.some(l => sig.some(s => l.includes(s))); };
  function ideas() {
    if (isVisitor()) return [];
    const rec = recentResources(8).map(x => x.doc).filter(d => d && canDoc(d) && ['ready', 'outdated'].includes(d.status));
    const out = [];
    const exam = isOn('practice') && rec.find(d => fits(d, 'practice'));
    if (exam) out.push({ mode: 'practice', doc: exam, label: `Practise with ${docTitle(exam)}` });
    const lecture = isOn('study') && rec.find(d => d !== exam && fits(d, 'study-guide'));
    if (lecture) out.push({ mode: 'study', doc: lecture, label: `Study guide for ${docTitle(lecture)}` });
    return out.map(x => ({ ...x, icon: MODES[x.mode].icon }));
  }
  A['chat-idea'] = el => {
    const d = docById(el.dataset.id), m = el.dataset.mode; if (!d || !isOn(m)) return;
    resizeFrom = $('#chat-composer')?.offsetHeight || null;
    go(`/chat?mode=${m}&doc=${d.id}`);
  };

  /* ═══════════════ After each render: the address, and the composer growing into its new contents ═══════════════ */
  function after() {
    writeAddress();
    const el = $('#chat-composer');
    if (resizeFrom && el) {
      const to = el.offsetHeight, from = resizeFrom;
      if (Math.abs(to - from) > 2 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        el.style.overflow = 'hidden';
        el.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }).onfinish = () => { el.style.overflow = ''; };
        el.querySelector('.cm-body, .chat-composer__input')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
      }
    }
    resizeFrom = null;
  }

  X.chatModes = { MODES, current, available, isOn, sync, selector, composer: composerHtml, head, create, restore, nextModes, ideas, after, modeOf: w => MODE_OF[w?.workflow] || null };
})();

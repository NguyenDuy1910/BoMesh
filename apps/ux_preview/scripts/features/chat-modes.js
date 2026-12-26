/* New chat's jobs (docs/NEW_CHAT.md › Jobs): one composer, three jobs. Ask answers from the documents you can read
   (features/chat.js). Practice writes a quiz — a practice round or a timed mock exam — on a topic or from the documents
   chosen here (features/work-learning.js). Report writes a course report, essay or thesis from a topic or an unfinished
   file, laid out to standard (features/work-report.js). Both results are pieces of Work.
   - One required input everywhere: one sentence or one file. Everything else is inferred or defaulted, the result is
     made at once, and what was chosen shows afterwards for the person to change.
   - The job lives in the address (/chat?mode=practice&doc=a,b): it can be shared, and Back returns to the previous job.
   - Switching keeps the chosen documents and the typed text; the composer stays where it is and only its contents change.
   - A job shows only while Work and its workflow are on (Settings › Workspace setup); with Ask alone there is no selector.
   - The primary stays enabled: pressed with something missing, it says exactly what, where it is missing. */
(() => {
  'use strict';
  const composer = key => X.chat.composer(key);
  const canDoc = d => X.chat.canDoc(d);
  const MAX = 5;
  /** One entry per job. workflow: what it makes (core/workspace.js WORKFLOWS). */
  const MODES = {
    ask: { icon: 'message', label: () => 'Ask', desc: 'Get an answer with its sources' },
    practice: {
      icon: 'check-circle', label: () => 'Practice', workflow: 'practice-quiz', desc: 'Practise with questions on a topic or from your documents',
      title: 'Practise a topic or your documents', lead: 'A complete paper with answers and explanations. Questions written from a document show the page they come from.',
      placeholder: 'Topic or what to practise, for example normalization', files: 'Documents to practise from', missing: 'Type a topic or add a document.',
      primary: o => (o.format === 'exam' ? 'Create mock exam' : 'Create practice'),
    },
    report: {
      icon: 'graduation', label: () => 'Report', workflow: 'draft', desc: 'A course report, essay or thesis, laid out to standard',
      title: 'Write a report or a thesis', lead: 'One sentence or one file is enough. You get a Word file laid out to standard.',
      placeholder: 'Your topic or what the report is about', files: 'Files for the report', missing: 'Type a topic or add a file.',
      primary: () => 'Write the report',
    },
  };
  const ORDER = ['ask', 'practice', 'report'];
  /** The job a piece of Work was made in (its setup can be reopened there): a quiz in Practice, a report in Report. */
  const modeOfWork = w => (w?.workflow === 'practice-quiz' ? 'practice' : w?.workflow === 'draft' && w.options?.report ? 'report' : null);

  const flows = () => curWs()?.workflows || wsTemplate().workflows;
  const isOn = m => m === 'ask' || (!!MODES[m]?.workflow && hasModule('work') && flows().includes(MODES[m].workflow));
  const available = () => ORDER.filter(isOn);
  const current = (query = S.cur?.query || {}) => (isOn(query.mode) ? query.mode : 'ask');
  const st = () => ui('chatModes', { opts: {}, err: null, applied: null });
  const box = () => composer('new');

  /* ═══════════════ Options (sensible defaults: a person in a hurry types one sentence) ═══════════════ */
  // Auto: the assistant writes as many questions as the material supports (up to 15) and picks the report's type.
  const DEFAULTS = { practice: { count: 'auto', mix: 'balanced', format: 'practice', minutes: 15 }, report: { type: 'auto' } };
  const opts = m => (st().opts[m] ??= clone(DEFAULTS[m]));
  /** Back to the defaults (a chosen Practice tile pressed again). */
  const resetOptions = m => { st().opts[m] = clone(DEFAULTS[m]); };
  /** A quiz template's options (ArtifactTemplate.options) as Practice keeps them: one with minutes is a mock exam. */
  const templateOptions = t => ({ format: t.options?.minutes ? 'exam' : 'practice', count: +t.options?.questions || 'auto', mix: t.options?.difficulty || 'balanced', ...(t.options?.minutes ? { minutes: +t.options.minutes } : {}) });
  /** `template=<key>` in the address (the Work page's "Make something new" row) chooses that template once: a report's
      type, a quiz's options. The address keeps it only until the selection is written back. */
  function preselect(mode, key) {
    const t = (D.templates || []).find(x => x.key === key && x.kind === (mode === 'report' ? 'DRAFT' : 'QUIZ'));
    if (!t) return;
    if (mode === 'report') opts('report').type = t.key; else Object.assign(opts('practice'), templateOptions(t));
  }

  /* ═══════════════ Files: the composer's own list (Ask's attachments are the same list) ═══════════════ */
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
  /** The documents to write from: the unfinished file is the author's own text, never a source to cite. */
  const chosenDocs = () => chosen().filter(x => !x.s.gone && !x.s.bad && !x.s.busy && !x.f.draft).map(x => docById(x.f.doc));
  const docIds = () => [...new Set(box().files.filter(f => f.doc && !f.draft && !stateOf(f).gone).map(f => f.doc))];

  /** The address follows the selection (replace: picking documents isn't a step Back should undo); switching jobs pushes. */
  function writeAddress() {
    if (S.cur?.r.page !== 'chats') return;
    const m = current(), ids = docIds(), q = new URLSearchParams();
    if (m !== 'ask') { q.set('mode', m); if (ids.length) q.set('doc', ids.join(',')); }
    st().applied = q.get('doc') || '';
    const path = '/chat' + (q.toString() ? '?' + q.toString().replace(/%2C/g, ',') : '');
    if (location.hash.slice(1) !== path) history.replaceState(null, '', '#' + path);
  }
  /** An address with documents (a shared link, Back, a start, Change setup) sets the selection; uploads in flight and
      the unfinished file stay. `q` (Work's "Practise this") puts what to focus on in the box, once; `template` picks a
      template, once. */
  function sync(query) {
    const m = current(query), want = String(query.doc || ''), focus = String(query.q || ''), tpl = String(query.template || '');
    if (!tpl) st().appliedT = '';
    else if (st().appliedT !== tpl) { st().appliedT = tpl; preselect(m, tpl); }
    if (!focus) st().appliedQ = '';
    else if (st().appliedQ !== focus) { st().appliedQ = focus; box().draft = focus; }
    if (!want || st().applied === want) return m;
    st().applied = want;
    const c = box(), docs = want.split(',').map(docById).filter(d => d && canDoc(d) && !d.archived).slice(0, MAX);
    c.files = [...c.files.filter(f => (!f.doc || f.draft) && !f.error), ...docs.map(ref)].slice(0, MAX);
    return m;
  }
  /** A quick start (features/chat-examples.js) set up in the composer: its options, documents and focus line. Nothing is
      created until the person presses the primary, which gets the focus. */
  function apply(mode, { options = {}, docs = [], focus = '' } = {}) {
    if (!isOn(mode)) return;
    Object.assign(opts(mode), options);
    const ids = docs.filter(id => { const d = docById(id); return d && canDoc(d) && !d.archived; }).slice(0, MAX);
    if (ids.length) box().files = [...box().files.filter(f => (!f.doc || f.draft) && !f.error), ...ids.map(id => ref(docById(id)))].slice(0, MAX);
    if (focus) box().draft = focus;
    st().err = null; st().tried = false;
    if (current() === mode) { refresh(); return; }
    resizeFrom = $('#chat-composer')?.offsetHeight || null;
    const all = docIds();
    st().applied = all.join(',');
    go(`/chat?mode=${mode}${all.length ? '&doc=' + all.join(',') : ''}`);
  }

  /* ═══════════════ Selector: underline tabs ═══════════════ */
  function selector(mode) {
    const list = available(); if (list.length < 2) return '';
    const tabs = list.map(m => `<button type="button" class="tabs__tab" id="chat-mode-${m}" aria-pressed="${m === mode}" data-act="chat-mode" data-value="${m}" data-tip="${esc(MODES[m].desc)}">${ic(MODES[m].icon, 'i-sm')}${esc(MODES[m].label())}</button>`).join('');
    return `<div class="chat-modes"><nav class="tabs tabs--secondary chat-modes__tabs" aria-label="What to do"><div class="tabs__list" role="group">${tabs}</div></nav></div>`;
  }
  let resizeFrom = null;
  A['chat-mode'] = el => {
    const m = el.dataset.value; if (!isOn(m) || m === current()) return;
    resizeFrom = $('#chat-composer')?.offsetHeight || null;
    st().err = null; st().tried = false;
    const ids = docIds();
    go(m === 'ask' ? '/chat' : `/chat?mode=${m}${ids.length ? '&doc=' + ids.join(',') : ''}`);
  };
  /* Arrow keys move between the jobs (Tab leaves the group). */
  document.addEventListener('keydown', e => {
    const t = e.target.closest?.('.chat-modes__tabs [data-act="chat-mode"]'); if (!t || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const all = [...t.parentNode.querySelectorAll('[data-act="chat-mode"]')], i = all.indexOf(t);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
    e.preventDefault(); all[n].focus();
  });

  /* ═══════════════ The job's composer (Practice and Report) ═══════════════
     Ask's composer, the same shape: the files as chips above the text (only once one is chosen), the text says the topic,
     under it the chosen template's example chips (Try: …, each fills the text, never sends), and one bar — Add (one menu:
     what you just read · the library · upload; Report adds *Continue from my unfinished file…* and *Use my department's
     sample layout…*; files dropped anywhere on the page land here too), the chip row (Report: the chosen type with its ×,
     the sample layout with its ×; Practice: format · count · difficulty, each a tiny picker in place) and the one
     primary. Under the bar, one muted caption while a type is chosen: its outline in a line. No popover and no page-layout
     choice: the standard layout is the silent default. No drop zone: the page shows its own overlay while files are
     dragged. */
  /** Recently read documents that can still be added. */
  const recents = () => { const have = new Set(docIds()); return recentResources(10).map(x => x.doc).filter(d => d && canDoc(d) && !have.has(d.id) && d.status !== 'unsupported').slice(0, 3); };
  /** What to say is missing: once the primary was pressed, the check runs on every change, so the message follows the
      fix (and goes once it's fixed). Adding past the limit says so on its own. */
  const errNow = mode => { if (st().err?.limit && box().files.length < MAX) st().err = null; return st().err || (st().tried ? problem(mode) : null); };
  /** The chosen files as cards (`X.chatFiles.fileCard`): the state while one isn't ready; the unfinished file says what it
      is — the author's own text, continued, never one of the sources. */
  function chipsHtml() {
    return chosen().filter(x => !x.s.gone).map(({ f, i, s }) => {
      const d = docById(f.doc), size = f.size || d?.size;
      const x = `<button type="button" class="file-card__x" data-act="wk-unattach" data-i="${i}" aria-label="Remove ${esc(f.name)}" data-tip="Remove">${ic('x', 'i-xs')}</button>`;
      const meta = f.draft ? 'Your draft' : d && f.kind === 'ref' ? kbById(d.kb)?.name || '' : size ? fmtSize(size) : '';
      return X.chatFiles.fileCard({ name: d ? docTitle(d) : f.name, type: f.type || d?.type, doc: s.busy ? null : d?.id, meta, state: s.text || '', busy: s.busy, pct: s.pct, bad: s.bad, draft: f.draft, ref: f.kind === 'ref', x, tip: s.bad ? s.text : f.name });
    }).join('');
  }
  MENUS['cm-add'] = () => {
    const rec = recents(), report = current() === 'report';
    return [
      ...(rec.length ? [{ section: 'Recently read', icon: 'history' }, ...rec.map(d => ({ html: `${fileIcon(d.type, 'sm')}<span class="grow truncate" translate="no">${esc(docTitle(d))}</span>`, run: () => A['cm-add']({ dataset: { id: d.id } }) })), { sep: true }] : []),
      { label: 'Choose from library…', icon: 'library', run: () => A['cm-library']() },
      { label: 'Upload from your computer…', icon: 'upload', run: () => A['cm-upload']() },
      ...(report ? [{ sep: true }, { label: 'Continue from my unfinished file…', icon: 'file-plus', run: () => A['cm-draft']() }, { label: 'Use my department’s sample layout…', icon: 'rows', run: () => A['cm-layout']() }] : []),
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
  /** After adding, the cursor goes to the box: the next useful thing is the topic or the primary. */
  const refocus = () => requestAnimationFrame(() => $('#chat-input')?.focus({ preventScroll: true }));

  /* ── Report: continue from my unfinished file. One file — Word or plain text — that is the author's own draft: it is
     kept as the report's text and only its empty sections are written. Choosing again replaces it. The prototype reads
     a .txt or .md file as it is; it can't read Word files, so a .docx stands for the sample unfinished report
     (features/work-report.js). A .doc, another type or a file over 20 MB shows its real failure on the chip. ── */
  const DRAFT_MAX = 20 * 1024 * 1024;
  const draftError = file => (/\.doc$/i.test(file.name) ? 'Save it as .docx first' : !/\.(docx|md|txt)$/i.test(file.name) ? 'Not a Word or text file' : file.size > DRAFT_MAX ? 'Larger than 20 MB' : '');
  A['cm-draft'] = () => requireMember(null, () => $('#cm-draft-in')?.click());
  A['cm-draft-picked'] = async el => {
    const file = el.files?.[0]; el.value = '';
    if (!file) return;
    const c = box(), type = file.name.split('.').pop().toLowerCase();
    c.files = c.files.filter(f => !f.draft);
    if (c.files.length >= MAX) { st().err = tooMany(); refresh(); return; }
    const f = { name: file.name, type, kind: 'upload', draft: true, ready: false, progress: 0, size: file.size };
    const error = draftError(file);
    if (error) { f.error = error; f.progress = null; }
    else if (type !== 'docx') f.text = (await file.text()).slice(0, 200000);
    c.files.push(f); st().err = null; refresh();
    if (error) return;
    const paint = () => { const row = $('.cm-files'); if (row && c.files.includes(f)) row.innerHTML = chipsHtml(); };
    for (let p = 20; p < 100; p += 26) { await sleep(150); f.progress = p; paint(); }
    f.progress = null; paint(); await sleep(350);
    if (!c.files.includes(f)) return;
    const mine = X.chat.mineKb(), had = D.docs.find(d => d.kb === mine && d.name === f.name);
    const d = had || mkDoc(mine, uid('d-me'), f.name, { addedBy: 'You', updated: Date.now(), pages: 6, size: f.size });
    if (!had) D.docs.push(d);
    f.doc = d.id; f.ready = true; refresh(); refocus();
  };

  /* ── Report: the department's sample layout. The Add menu's item runs the existing local read (features/report-layout.js:
     the .docx is read in the browser, never uploaded) and the result is one chip in the bar — reading, read, or the
     failure — with its × back to the standard layout. What the sample said shows under the bar; a header with fixed text
     asks what to show, as a tiny picker beside the chip. ── */
  A['cm-layout'] = () => X.reportLayout?.pick('new');
  A['cm-layout-clear'] = () => { X.reportLayout?.reset('new'); refresh(); refocus(); };
  const xBtn = (act, label) => `<button type="button" class="cm-doc__x" data-act="${act}" aria-label="${esc(label)}" data-tip="${esc(label)}">${ic('x', 'i-xs')}</button>`;
  function layoutChip() {
    const d = X.reportLayout?.describe('new'); if (!d) return '';
    if (d.phase === 'reading') return `<span class="cm-doc cm-chip is-busy"><span class="cm-doc__state num">${spinner('sm')}<span translate="no">${esc(`Reading ${d.file}…`)}</span></span>${xBtn('cm-layout-clear', 'Cancel')}</span>`;
    if (d.error) return `<span class="cm-doc cm-chip is-bad" data-tip="${esc(d.error[1])}">${ic('alert', 'i-sm cm-doc__warn')}<span class="cm-doc__name truncate" translate="no">${esc(d.file)}</span><span class="cm-doc__state">${esc(d.error[0])}</span>${xBtn('cm-layout-clear', 'Remove')}</span>`;
    const header = d.headerText == null ? '' : `<button type="button" class="cm-chip cm-chip--pick" data-menu="cm-pick" data-id="header" data-k="header" aria-haspopup="menu" aria-expanded="false" data-tip="${esc('The header has fixed text, which isn’t copied: choose what it shows.')}">${ic('rows', 'i-sm')}<span>${esc(HEADER[d.header])}</span>${ic('chevron-down', 'i-xs')}</button>`;
    return `<span class="cm-doc cm-chip" data-tip="${esc(d.file)}">${ic('rows', 'i-sm')}<span class="cm-doc__state">Layout:</span><span class="cm-doc__name truncate" translate="no">${esc(d.file)}</span>${xBtn('cm-layout-clear', 'Back to the standard layout')}</span>${header}`;
  }
  /** What the sample said, under the bar: the values read in one line, and what couldn't be taken as read, one line each. */
  function layoutNotes() {
    const d = X.reportLayout?.describe('new'); if (!d?.values) return '';
    return `<p class="cm-note"><span>From the sample:</span> ${d.values.map(v => `<span>${esc(v)}</span>`).join('<span aria-hidden="true"> · </span>')}</p>` + d.notes.map(n => `<p class="cm-note">${esc(n)}</p>`).join('');
  }

  /* ── The chip row. Report: the chosen type (icon · title · ×, × = Auto). Practice: the format, the count and the
     difficulty — the mock exam adds its minutes — each a chip that opens its tiny picker in place (a menu with the
     current value checked); no popover with sections. ── */
  const MIX = { easy: 'Easy', balanced: 'Balanced', hard: 'Hard' };
  const HEADER = { chapter: 'Header: chapter name', title: 'Header: report title', none: 'No header' };
  const PICK_LABEL = { format: 'Format', minutes: 'Minutes', count: 'Questions', mix: 'Difficulty' };
  const PICKS = {
    format: () => [['practice', 'Practice', 'check-circle'], ['exam', 'Mock exam', 'clock']],
    minutes: () => [10, 15, 30].map(m => [m, `${m} min`]),
    count: () => [['auto', 'Auto count'], ...[5, 10, 15].map(n => [n, plural(n, 'question')])],
    mix: () => [['easy', 'Easy'], ['balanced', 'Balanced'], ['hard', 'Hard']],
    header: () => Object.entries(HEADER),
  };
  MENUS['cm-pick'] = el => {
    const k = el.dataset.k, o = opts('practice');
    const cur = k === 'header' ? X.reportLayout?.describe('new')?.header : o[k];
    return PICKS[k]().map(([v, label, icon]) => ({ label, icon, checked: String(v) === String(cur), run: () => (k === 'header' ? A['rl-header']({ dataset: { key: 'new', value: v } }) : A['cm-opt']({ dataset: { k, value: v } })) }));
  };
  const pickChip = (k, label, icon) => `<button type="button" class="cm-chip cm-chip--pick" data-menu="cm-pick" data-id="${k}" data-k="${k}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(`${PICK_LABEL[k]}: ${label}`)}">${icon ? ic(icon, 'i-sm') : ''}<span>${esc(label)}</span>${ic('chevron-down', 'i-xs')}</button>`;
  function practiceChips() {
    const o = opts('practice'), exam = o.format === 'exam';
    return pickChip('format', exam ? 'Mock exam' : 'Practice', exam ? 'clock' : 'check-circle')
      + (exam ? pickChip('minutes', `${o.minutes} min`) : '')
      + pickChip('count', o.count === 'auto' ? 'Auto count' : plural(o.count, 'question'))
      + pickChip('mix', MIX[o.mix]);
  }
  A['cm-opt'] = el => { const o = opts('practice'); const k = el.dataset.k, v = el.dataset.value; o[k] = ['count', 'minutes'].includes(k) && v !== 'auto' ? +v : v; refresh(); };
  A['cm-type-clear'] = () => { opts('report').type = 'auto'; refresh(); refocus(); };
  /** Typing clears "Type a topic or add …" once it is fixed (the check follows every change after a press). */
  A['cm-draft-text'] = el => { A['chat-draft']?.(el); if (st().tried && $('#cm-err') && !problem(current())) refresh(); };

  /** The front parts' names in the interface language, for the outline caption. */
  const FRONT = { supervisor_comments: 'supervisor’s comments', declaration: 'declaration', acknowledgements: 'acknowledgements', summary: 'summary', assignments: 'task assignment', contents: 'contents', figures: 'list of figures', tables: 'list of tables', abbreviations: 'abbreviations' };
  /** One muted line while a report type is chosen: "4–6 chapters · declaration, acknowledgements, summary, contents, …". */
  function outlineCaption(o) {
    if (!o) return '';
    const front = (o.front || []).map(k => FRONT[k]).filter(Boolean), shown = front.slice(0, 4);
    return `<p class="cm-note"><span>${esc(`${o.chapters.min}–${o.chapters.max} chapters`)}</span>${shown.length ? `<span aria-hidden="true"> · </span>${shown.map(f => `<span>${esc(f)}</span>`).join(', ')}${front.length > shown.length ? ', …' : ''}` : ''}</p>`;
  }

  function composerHtml(mode) {
    const M = MODES[mode], report = mode === 'report', c = box(), chips = chipsHtml(), err = errNow(mode), n = chosen().filter(x => !x.s.gone).length;
    const gone = chosen().length - n, sel = X.chatExamples?.selected(mode) || null;
    // Practice with no document: adding one is a likely next step, so the button is labelled. Otherwise a quiet Add.
    const add = n >= MAX ? '' : !n && !report
      ? btn('Add documents', { v: 'secondary', size: 'sm', icon: 'plus', menu: 'cm-add', id: 'cm-add-btn', cls: 'cm-add' })
      : btn('Add', { v: n ? 'ghost' : 'secondary', size: 'sm', icon: 'plus', menu: 'cm-add', id: 'cm-add-btn', cls: 'cm-add', tip: report ? 'Add files' : 'Add documents' });
    const typeChip = report && sel ? `<span class="cm-doc cm-chip cm-chip--type" data-tip="${esc(sel.title)}">${ic(sel.icon, 'i-sm')}<span class="cm-doc__name truncate"${sel.own ? ' translate="no"' : ''}>${esc(sel.title)}</span>${xBtn('cm-type-clear', 'Back to Auto type')}</span>` : '';
    const row = report ? typeChip + layoutChip() : practiceChips();
    const tries = sel?.examples?.length ? `<div class="cm-try" role="group" aria-label="Examples">${sel.examples.slice(0, 3).map(e => `<button type="button" class="cm-try__chip" data-act="cx-fill" ${dataAttrs({ prompt: e })}><span class="cm-try__label">Try:</span><span class="cm-try__text"${sel.own ? ' translate="no"' : ''}>${esc(e)}</span></button>`).join('')}</div>` : '';
    const notes = report ? outlineCaption(sel?.outline) + layoutNotes() : '';
    // Under the composer: the job's template strip (features/chat-examples.js).
    const below = (report ? X.chatExamples?.report() : X.chatExamples?.practice()) || '';
    const errHtml = err ? `<p class="field-error cm-err" id="cm-err" role="alert">${ic('alert-circle')}<span>${esc(err.text)}</span></p>` : '';
    const goneHtml = gone ? `<p class="cm-gone">${ic('lock', 'i-xs')}<span>${gone === 1 ? 'A document you can no longer open was left out.' : `${plural(gone, 'document')} you can no longer open were left out.`}</span></p>` : '';
    return `<div class="${cx('chat-composer', 'chat-composer--lg', 'chat-composer--mode', err && 'is-invalid')}" id="chat-composer" data-mode="${mode}">
      <div class="cm-body">
        ${chips ? `<div class="chat-composer__files cm-files" role="group" aria-label="${esc(M.files)}">${chips}</div>` : ''}
        <textarea class="chat-composer__input" id="chat-input" rows="2" placeholder="${esc(M.placeholder)}" aria-label="${esc(M.placeholder)}" ${err?.where === 'input' ? 'aria-invalid="true" aria-describedby="cm-err"' : ''} maxlength="2000" data-bind="composer.new.draft" data-input="cm-draft-text" data-enter="chat-send">${esc(c.draft)}</textarea>
        ${tries}
        <div class="chat-composer__bar">${add}${row ? `<div class="cm-chips">${row}</div>` : ''}<span class="grow"></span>${btn(M.primary(opts(mode)), { v: 'primary', act: 'chat-send', id: 'cm-go', cls: 'cm-go' })}</div>
        ${notes ? `<div class="cm-notes">${notes}</div>` : ''}
      </div>
      <input type="file" id="wk-file-in" multiple hidden data-change="wk-file-picked" aria-label="Choose files to upload">
      ${report ? '<input type="file" id="cm-draft-in" hidden accept=".docx,.md,.txt,.doc" data-change="cm-draft-picked" aria-label="Choose your unfinished file">' : ''}
      ${report ? '<input type="file" id="rl-file-new" hidden accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" data-change="rl-file" data-key="new" aria-label="Choose the department’s sample Word file">' : ''}
    </div>${errHtml}${goneHtml}${below}`;
  }
  const head = mode => ({ title: MODES[mode].title, lead: MODES[mode].lead });

  /* ═══════════════ Create ═══════════════ */
  /** What stops the job from starting, said where it is missing; null when it can start. A job needs one sentence or
      one file — nothing else. */
  function problem(mode) {
    const list = chosen().filter(x => !x.s.gone);
    if (!list.length && !box().draft.trim()) return { where: 'input', text: MODES[mode].missing, focus: '#chat-input' };
    const up = list.find(x => x.s.busy === 'upload'); if (up) return { where: 'sources', text: `Wait for ${up.f.name} to finish uploading.` };
    const prep = list.find(x => x.s.busy === 'prep'); if (prep) return { where: 'sources', text: `${prep.f.name} is still being prepared. It takes a moment.` };
    const bad = list.find(x => x.s.bad); if (bad) return { where: 'sources', text: `Remove ${bad.f.name} to continue (${bad.s.text}).` };
    return null;
  }
  /** A topic as a title: its first line, at most 120 characters. */
  const topicTitle = text => { const line = text.split('\n').map(s => s.trim()).find(Boolean) || ''; return line.length > 120 ? line.slice(0, 120).replace(/\s+\S*$/, '') : line; };
  function create() {
    const mode = current(), p = problem(mode);
    st().tried = true; st().err = null;
    if (p) { refresh(); requestAnimationFrame(() => ((p.focus && $(p.focus)) || $('#cm-err') || $('#chat-input'))?.focus?.()); return; }
    st().tried = false;
    const o = opts(mode), text = box().draft.trim(), sources = chosenDocs().map(d => d.id);
    const draft = mode === 'report' ? chosen().find(x => x.f.draft && !x.s.gone)?.f : null;
    const options = mode === 'report'
      ? { report: { type: o.type, layout: X.reportLayout?.value('new') || null, draft: draft ? { doc: draft.doc, name: draft.name, text: draft.text ?? null } : null }, ...(text ? { focus: text } : {}) }
      : { count: o.count, mix: o.mix, format: o.format, ...(o.format === 'exam' ? { minutes: o.minutes } : {}), ...(text ? { focus: text } : {}) };
    // What the person typed names the result; with only files, the unfinished file's name or the documents' do.
    const typed = mode === 'report' || !sources.length ? topicTitle(text) : '';
    // The unfinished file travels with the sources (it is one of the request's files), marked as the text to continue.
    const snap = { mode, sources: draft ? [...sources, draft.doc] : sources, options, title: typed || (draft ? bareName(draft.name) : ''), typed: !!typed };
    // A visitor sets everything up; creating asks them to sign in, then the same task starts.
    requireMember(mode, () => start(snap));
  }
  function start(s) {
    const wf = MODES[s.mode].workflow, kind = WORKFLOWS[wf]?.kind, k = WORK_KINDS[kind];
    const ctx = { workflow: wf, space: null, sources: s.sources, options: s.options };
    let title = s.title;
    if (!title && s.mode === 'report') title = s.sources.length ? docTitle(docById(s.sources[0])) : '';
    try { title ||= k?.title?.(ctx) || ''; } catch (_) { /* default title */ }
    const c = box(); c.draft = ''; c.files = []; st().applied = null;
    if (s.mode === 'report') X.reportLayout?.reset('new');
    X.work.create({ workflow: wf, kind, title: title || WORKFLOWS[wf].label, sources: s.sources, options: s.options, autoTitle: !s.typed && s.mode !== 'report' });
  }
  /** Change setup / Add documents / New quiz: the work's files, text and options back in its job's composer. */
  function restore(w) {
    const mode = modeOfWork(w); if (!mode || !isOn(mode)) { go('/chat'); return; }
    const o = opts(mode), wo = w.options || {};
    if (mode === 'practice') Object.assign(o, { count: wo.count || o.count, mix: wo.mix || o.mix, format: wo.format || o.format, minutes: wo.minutes || o.minutes });
    if (mode === 'report') o.type = wo.report.type || 'auto';
    const kept = wo.report?.draft, keptDoc = kept && docById(kept.doc);
    const c = box(), docs = (w.sources || []).filter(id => id !== kept?.doc).map(docById).filter(d => d && canDoc(d)).slice(0, MAX);
    c.files = [...docs.map(ref), ...(keptDoc && canDoc(keptDoc) ? [{ ...ref(keptDoc), kind: 'upload', draft: true, text: kept.text }] : [])].slice(0, MAX);
    c.draft = wo.focus || wo.report?.topic || ''; st().err = null; st().tried = false;
    const ids = docs.map(d => d.id).join(',');
    st().applied = ids;
    go(`/chat?mode=${mode}${ids ? '&doc=' + ids : ''}`);
  }
  /** The other jobs the same documents can go to next (a quiet line under a result). */
  function nextModes(w) {
    const here = modeOfWork(w), docs = (w.sources || []).filter(id => canDoc(docById(id)));
    if (!docs.length) return [];
    return ORDER.filter(m => m !== 'ask' && m !== here && isOn(m)).map(m => ({ mode: m, icon: MODES[m].icon, label: MODES[m].label(), href: `/chat?mode=${m}&doc=${docs.slice(0, MAX).join(',')}` }));
  }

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

  X.chatModes = { MODES, current, available, isOn, sync, apply, selector, composer: composerHtml, head, create, restore, nextModes, after, modeOf: modeOfWork, options: opts, resetOptions, templateOptions };
})();

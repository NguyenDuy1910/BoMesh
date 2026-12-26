/* Learning work kinds: quizzes (staff quizzes published to a course, and
   private practice quizzes with instant feedback) and study guides.
   Content is generated from the chosen documents (names, subjects and pages),
   every item cited. Engine + shell: features/work.js. */
(() => {
  'use strict';

  /** A citation of one of the document's own passages: the one best matching `q`, else its n-th (generated items never
      invent a quote the document doesn't contain). */
  const passage = (d, q, n = 0) => { const cs = X.docModel(d)?.chunks || [], ch = X.cite.best(d, q) || cs[n] || cs[0]; return ch ? X.cite.fromChunk(d, ch) : null; };
  const KEYS = 'ABCD';
  const DIFF = { easy: ['Easy', 'success'], medium: ['Medium', 'default'], hard: ['Hard', 'warning'] };
  /* Written content for sample documents (data/campus.js STUDY_BANK): questions, guides and draft sentences, each citing an
     exact passage. Those passages are part of the documents' text (documents.js reads X.quotedSources once, at load). */
  const BANK = typeof STUDY_BANK === 'undefined' ? {} : STUDY_BANK;
  (X.quotedSources ??= []).push(() => [BANK.quiz, BANK.guide, BANK.draft]);

  /* ═══════════════ Document helpers ═══════════════ */
  const stripExt = n => String(n || '').replace(/\.[a-z0-9]+$/i, '');
  function docSubject(d) {
    const base = stripExt(d?.name);
    const m = base.match(/^(.{1,16}?)\s+—\s+(.+)$/);
    return m ? m[2] : base;
  }
  const shortSubject = d => docSubject(d).split(' & ')[0].replace(/\s*\(.*?\)\s*/g, ' ').trim();
  const weekOf = d => +(String(d?.name || '').match(/^W0?(\d+)\b/)?.[1] || 0);
  function subjectsLine(docs) {
    if (docs.length === 1) return docSubject(docs[0]);
    return docs.slice(0, 2).map(shortSubject).join(' & ') + (docs.length > 2 ? ` +${docs.length - 2}` : '');
  }
  function weeksLabel(docs) {
    const w = docs.map(weekOf);
    if (!w.length || w.some(x => !x)) return '';
    const s = [...new Set(w)].sort((a, b) => a - b);
    if (s.length === 1) return `Week ${s[0]}`;
    return s[s.length - 1] - s[0] === s.length - 1 ? `Weeks ${s[0]}–${s[s.length - 1]}` : `Weeks ${s.join(', ')}`;
  }
  const ctxDocs = ctx => (ctx.sources || []).map(docById).filter(Boolean);
  const isPractice = w => w.workflow === 'practice-quiz';
  const audit = (a, t) => X.work.audit(a, t);

  /** Questions for a document without a written bank, built from its name and its neighbours: two at most — a document
      that holds little gives few questions, never invented ones. */
  function fallbackQuestions(d) {
    const subject = docSubject(d), pos = hashOf(d.id) % 4;
    const siblings = docsIn(d.kb).filter(x => x.id !== d.id);
    const other = [...siblings.map(docSubject), 'Course logistics and grading', 'Exam regulations', 'Academic integrity'].filter((t, i, a) => t !== subject && a.indexOf(t) === i).slice(0, 3);
    const place = (right, wrong) => { const o = [...wrong]; o.splice(pos, 0, right); return o.slice(0, 4); };
    const names = [...siblings.map(x => stripExt(x.name)), 'Syllabus', 'Academic calendar', 'Lab handbook'].filter((n, i, a) => a.indexOf(n) === i && n !== stripExt(d.name)).slice(0, 3);
    return [
      { q: `Which subject does “${stripExt(d.name)}” cover?`, options: place(subject, other), answer: pos, difficulty: 'easy', topic: subject, focus: subject.toLowerCase(), explain: `This document is the material on ${subject.toLowerCase()}.`, cite: passage(d, '', 0) },
      { q: `You need to revise ${subject.toLowerCase()}. Which document should you start with?`, options: place(stripExt(d.name), names), answer: pos, difficulty: 'medium', topic: subject, focus: `where ${subject.toLowerCase()} is covered`, explain: `“${stripExt(d.name)}” is where ${subject.toLowerCase()} is introduced.`, cite: passage(d, subject, 1) },
    ];
  }
  /** Interleave per-document banks so a quiz covers every chosen document. */
  function pool(sources) {
    const banks = sources.map(docById).filter(Boolean).map(d => BANK.quiz?.[d.id] || fallbackQuestions(d));
    const out = [];
    for (let i = 0; banks.some(b => i < b.length); i++) banks.forEach(b => b[i] && out.push(b[i]));
    return out;
  }
  /** A quiz asked for by topic alone looks in the library the person can read: the written set of the document that
      best matches the topic (its title counts double), its questions keeping their source. When nothing matches (fewer
      than most of the topic's words), the closest set stands in without sources — shown as General knowledge. The
      prototype can't write new questions; the server writes those from the model's own knowledge. Null when there is
      no set to read at all. */
  function topicSet(topic) {
    const words = [...new Set(tokens(topic))];
    const sets = Object.keys(BANK.quiz || {}).map(docById).filter(d => d && X.work.readable(d.id)).map(d => {
      const title = new Set(tokens(docTitle(d))), hay = new Set(tokens([docTitle(d), d.summary || '', ...BANK.quiz[d.id].map(q => `${q.topic || ''} ${q.q}`)].join(' ')));
      const hits = words.filter(t => hay.has(t)).length;
      return { doc: d.id, hits, rank: hits + words.filter(t => title.has(t)).length };
    }).sort((a, b) => b.rank - a.rank);
    const top = sets[0]; if (!top) return null;
    return { doc: top.doc, grounded: top.hits > 0 && top.hits >= Math.ceil(words.length * 0.6) };
  }
  /** The questions a quiz draws on: its documents' sets, or the set found for its topic (unsourced when not grounded). */
  function poolOf(sources, from) {
    if ((sources || []).length || !from) return pool(sources || []);
    return (BANK.quiz[from.doc] || []).map(q => (from.grounded ? q : { ...q, cite: null }));
  }

  /* ═══════════════ Quiz kind ═══════════════
     Every question is single choice: four options (A–D), one right answer, a topic (the paper's parts) and the passage it
     comes from (data/campus.js STUDY_BANK). */
  const qb = w => ui('quiz:' + w.id, {});
  /** One person's round at a quiz. mode: null (the cover, or the graded paper once there is an attempt) | 'taking'.
      Answers and flags by question id; subset: the question ids of a "redo the missed ones" round (null: the whole
      quiz). The clock is time used (elapsed, ms) counted while the paper is on screen, so leaving pauses it (clockTick).
      format and minutes: what was chosen on the cover of a quiz without a stored recipe. */
  const takeKey = w => `quizTake:${w.id}:${me().id}`;
  const FRESH = { mode: null, answers: {}, flags: {}, subset: null, elapsed: 0, since: null, warned: false, hide: false, filter: 'all', format: null, minutes: null };
  const take = w => ui(takeKey(w), FRESH);
  const curWork = () => X.work.byId(S.cur?.params?.id);
  const scrollTop = () => $('#work-scroll')?.scrollTo({ top: 0 });
  const focusOf = q => q.focus || '';
  const citeRef = q => q.cite?.item ? `<span class="quiz-src">${X.work.cite(q.cite, 1)}<span class="truncate"><span translate="no">${esc(stripExt(docById(q.cite.item)?.name || ''))}</span> · ${X.cite.whereHtml(q.cite)}</span></span>` : '';
  const classSize = (sp, s) => Math.max(s.attempts || 0, (sp?.memberCount || 0) - (sp?.members || []).filter(m => spaceType(sp.type).staff.includes(m.role)).length);
  /** The caller's answer to question q in an attempt (attempts remember question ids, so edits don't shift answers). */
  const answerOf = (a, q) => { const i = (a.qids || []).indexOf(q.id); return i < 0 ? null : a.answers[i] ?? null; };
  /** Questions the viewer may see: one whose source they can no longer open is hidden (with its content). */
  const visibleQs = w => (w.data?.questions || []).filter(q => !q.cite?.item || X.work.readable(q.cite.item));
  const byQid = (w, id) => (w.data?.questions || []).find(q => q.id === id);
  /** The questions an attempt was taken on (a redo covers only the missed ones). */
  const attemptQs = (w, a) => (a.qids || []).map(id => byQid(w, id)).filter(q => q && visibleQs(w).includes(q));
  const isRight = (q, a) => a != null && a === q.answer;
  /** An answer in words ("B. Trong HAVING"). */
  const answerText = (q, a) => (a == null ? '' : `${KEYS[a]}. ${q.options[a]}`);
  const mine = w => w.owner === me().id;
  /** How the viewer takes the quiz. A practice quiz's owner: as set up in New chat (its recipe), else as chosen on the
      cover (Practice by default); redoing missed questions is always practice. Everyone else — a course quiz, a quiz
      shared to a space — takes it as a mock exam without a time limit. */
  const hasRecipe = w => !!w.options?.format;
  function formatOf(w, t = take(w)) {
    if (!isPractice(w) || !mine(w)) return 'exam';
    if (t.subset) return 'practice';
    return w.options?.format || t.format || 'practice';
  }
  function minutesOf(w, t = take(w)) {
    if (!isPractice(w) || !mine(w) || t.subset || formatOf(w, t) !== 'exam') return 0;
    return hasRecipe(w) ? w.data?.timeLimit || w.options.minutes || 15 : t.minutes || 15;
  }
  /** The paper's parts: questions grouped by topic, in the order the topics first appear (no topic: one part, no heading). */
  function partsOf(qs) {
    const parts = [];
    qs.forEach(q => { const k = q.topic || ''; let p = parts.find(x => x.topic === k); if (!p) parts.push(p = { topic: k, qs: [] }); p.qs.push(q); });
    return parts;
  }
  /** The round's questions in paper order (numbered straight through): the missed ones on a redo, else the whole quiz. */
  const roundQs = (w, t) => partsOf(t.subset ? t.subset.map(id => byQid(w, id)).filter(q => q && visibleQs(w).includes(q)) : visibleQs(w)).flatMap(p => p.qs);
  const MIX = { easy: 'Easy', balanced: 'Balanced', hard: 'Hard' };
  const formatLabel = f => (f === 'exam' ? 'Mock exam' : 'Practice');
  /** A score out of 10, one decimal at most ("7,5" in Vietnamese). */
  const outOf10 = (right, total) => (total ? Math.round((right / total) * 100) / 10 : 0);

  function quizOptions(f, ctx) {
    const staff = WORKFLOWS[ctx.workflow]?.audience === 'staff';
    f.opts.count ??= staff ? 8 : 5; f.opts.mix ??= 'balanced';
    return `<div class="field"><span class="label" id="qo-count">Number of questions</span>${seg({ value: f.opts.count, options: [[5, '5'], [8, '8'], [10, '10']], act: 'quiz-opt', data: { k: 'count' }, label: 'Number of questions' })}</div>
      <div class="field"><span class="label">Difficulty</span>${seg({ value: f.opts.mix, options: [['easy', 'Easy', 'leaf'], ['balanced', 'Balanced', 'scale'], ['hard', 'Hard', 'zap']], act: 'quiz-opt', data: { k: 'mix' }, label: 'Difficulty' })}</div>
      <div class="field"><span class="label">Question type</span><div class="t-sm">Multiple choice · 4 answers · one correct</div></div>
      <div class="field">${staff ? alertBox('accent', 'For students — publish when ready', 'You review and edit every question first. Students see nothing until you publish.') : alertBox('default', 'Private practice', 'Only you see it. Each answer is checked right away, with its source.')}</div>`;
  }
  A['quiz-opt'] = el => { const f = ui('workNew'); f.opts[el.dataset.k] = el.dataset.k === 'count' ? +el.dataset.value : el.dataset.value; refresh(); };
  function quizTitle(ctx) {
    const docs = ctxDocs(ctx); if (!docs.length) return 'Quiz';
    if (ctx.workflow === 'practice-quiz') { const s = subjectsLine(docs); return ctx.options?.format === 'exam' ? inLang(`Mock exam — ${s}`, `Thi thử — ${s}`) : inLang(`Practice — ${s}`, `Luyện tập — ${s}`); }
    const wk = weeksLabel(docs);
    return `${wk ? wk + ' quiz' : 'Quiz'} — ${subjectsLine(docs)}`;
  }
  function generateQuiz(ctx) {
    // Auto (no number asked): as many as the documents support, up to 15 — and no "fewer than asked" note.
    const o = ctx.options || {}, auto = o.count === 'auto', mix = o.mix || 'balanced';
    const from = (ctx.sources || []).length ? null : topicSet(o.focus || ctx.title || '');
    let p = poolOf(ctx.sources, from);
    if (mix !== 'balanced') { const order = mix === 'easy' ? ['easy', 'medium', 'hard'] : ['hard', 'medium', 'easy']; p = p.map((q, i) => [q, i]).sort((a, b) => order.indexOf(a[0].difficulty) - order.indexOf(b[0].difficulty) || a[1] - b[1]).map(x => x[0]); }
    // What the person asked to focus on comes first (matched against each question's topic and wording).
    const words = tokens(o.focus || '');
    if (words.length) { const hit = q => words.some(t => fold(`${q.topic || ''} ${q.q}`).includes(fold(t))); p = [...p.filter(hit), ...p.filter(q => !hit(q))]; }
    const n = auto ? Math.min(15, p.length) : o.count || 8;
    const picks = p.slice(0, n);
    const practice = ctx.workflow === 'practice-quiz';
    return {
      // Only a mock exam set up in New chat is timed; a course quiz has no time limit for its students.
      timeLimit: practice && o.format === 'exam' ? o.minutes || 15 : null, attemptsAllowed: practice ? 0 : 1, requested: auto ? null : n,
      questions: picks.map((q, i) => ({ id: 'q' + (i + 1), ...clone(q) })),
      // Every question was answered again without its key before it was kept (the run's last stage).
      solved: true, ...(from ? { from } : {}),
      stats: { attempts: 0, avg: 0, byQuestion: [] }, attempts: [],
    };
  }
  function quizSummary(w) {
    const n = w.data?.questions?.length || 0, base = plural(n, 'question');
    if (isPractice(w)) { const best = Math.max(-1, ...(w.data?.attempts || []).filter(a => !a.retry).map(a => a.score)); return best >= 0 ? `${base} · best ${best}/${n}` : `${base} · ${w.options?.format === 'exam' ? 'mock exam' : 'practice'}`; }
    if (w.status === 'published' && w.due) return `${base} · ${w.due < Date.now() ? 'closed' : 'due'} ${fmtDate(w.due)}`;
    return base;
  }

  function renderQuiz(w, ctx) {
    if (managing(w, ctx)) return manageView(w, ctx);
    return ctx.canEdit && !isPractice(w) ? staffView(w, ctx) : takeFlow(w, ctx);
  }
  /** A private quiz's journey: Set up · Generating · Take the quiz · Results (work.js journey). */
  function quizJourney(w, ctx) {
    if (!isPractice(w) || !ctx.isOwner) return '';
    const t = take(w), a = X.work.myAttempt(w);
    const cur = ['generating', 'failed'].includes(w.status) ? 1 : t.mode !== 'taking' && a ? 3 : 2;
    return X.work.journey([['sliders', 'Set up'], ['sparkles', 'Generating'], ['pencil', 'Take the quiz'], ['chart', 'Results']], cur);
  }

  /* ── Staff: questions + results ── */
  function staffView(w, ctx) {
    const d = w.data || {}, qs = d.questions || [], s = d.stats || {}, published = w.status === 'published';
    const hasResults = published || (s.attempts || 0) > 0;
    const u = qb(w);
    const tab = hasResults ? (u.tab || ctx.query?.tab || (published && s.attempts ? 'results' : 'questions')) : 'questions';
    const sp = ctx.sp;
    const line = published
      ? `<div class="quiz-status">${ic('calendar', 'i-sm')}<span>${w.due ? `${w.due < Date.now() ? 'Closed' : 'Due'} ${esc(fmtDateTime(w.due))}` : 'Published'}</span><span aria-hidden="true">·</span><span>${d.attemptsAllowed === 1 ? 'One attempt' : 'Unlimited attempts'}</span><span aria-hidden="true">·</span><span>${fmtNum(s.attempts || 0)} of ${fmtNum(classSize(sp, s))} submitted</span></div>`
      : `<div class="quiz-status">${ic('eye-off', 'i-sm')}<span>Draft — only the teaching team can see it. Check the questions, then publish.</span></div>`;
    const pubErr = !published && u.pubErr ? `<div class="field-error mb-16" role="alert">${ic('alert-circle')}<span>${esc(u.pubErr)}</span></div>` : '';
    const tabsHtml = hasResults ? `<div class="quiz-tabs">${tabs([{ id: 'questions', label: 'Questions', count: qs.length }, { id: 'results', label: 'Results' }], tab, '', { variant: 'primary', act: 'quiz-tab' })}</div>` : '';
    return `${line}${pubErr}${tabsHtml}${tab === 'results' ? resultsView(w, ctx) : questionsView(w, ctx)}`;
  }
  A['quiz-tab'] = el => { const w = curWork(); if (!w) return; qb(w).tab = el.dataset.value; refresh(); };
  function questionsView(w, ctx) {
    const qs = w.data?.questions || [], u = qb(w), s = w.data?.stats || {};
    const cards = qs.map((q, i) => (u.edit === q.id ? editCard(w, q, i) : u.busy?.id === q.id ? busyCard(q, i, u.busy.stage) : qCard(w, q, i, ctx, s.byQuestion?.[i])));
    if (!qs.length) return emptyState({ icon: 'list', title: 'No questions yet', desc: 'Add one by hand.', actions: ctx.canEdit ? btn('Add question', { v: 'primary', icon: 'plus', act: 'quiz-add', data: { id: w.id } }) : '', boxed: true });
    return `<div class="quiz-list">${cards.join('')}</div>${ctx.canEdit && !u.edit ? `<div class="quiz-add">${btn('Add question', { icon: 'plus', act: 'quiz-add', data: { id: w.id } })}</div>` : ''}`;
  }
  /** Where a question comes from: its passage, or — written without one — General knowledge (said in words). */
  const sourceOf = q => (q.cite?.item ? citeRef(q) : `<span class="quiz-src quiz-src--none">${ic('globe', 'i-xs')}<span>General knowledge</span></span>`);
  function qCard(w, q, i, ctx, rate) {
    const diff = DIFF[q.difficulty], data = { id: w.id, q: q.id };
    // The three things a person does to one question, named: a paper is edited here, so they are never hover-only.
    const acts = ctx.canEdit ? `<div class="quiz-q__acts" role="group" aria-label="${esc(`Question ${i + 1}`)}">${btn('Edit', { v: 'ghost', size: 'sm', icon: 'pencil', act: 'quiz-edit', data })}${btn('New question in its place', { v: 'ghost', size: 'sm', icon: 'refresh', act: 'quiz-regen', data })}${btn('Delete', { v: 'ghost', size: 'sm', icon: 'trash', act: 'quiz-remove', data })}</div>` : '';
    const key = `<ol class="quiz-key">${q.options.map((o, j) => `<li class="quiz-key__opt ${j === q.answer ? 'is-correct' : ''}"><span class="quiz-opt__key">${KEYS[j]}</span><span class="grow">${esc(o)}</span>${j === q.answer ? `<span class="quiz-key__tag">${ic('check', 'i-sm')}Correct</span>` : ''}</li>`).join('')}</ol>`;
    return `<div class="card quiz-q" id="quiz-q-${q.id}">
      <div class="quiz-q__head"><span class="quiz-q__n">${i + 1}</span><div class="quiz-q__text" translate="no">${esc(q.q)}</div></div>
      ${key}
      <div class="quiz-q__explain" translate="no">${esc(q.explain || '')}</div>
      <div class="quiz-q__foot">${sourceOf(q)}${diff ? chip(diff[0], { tone: diff[1], size: 'sm' }) : ''}${rate != null && w.status === 'published' ? chip(`${Math.round(rate * 100)}% correct`, { size: 'sm', variant: 'outline' }) : ''}<span class="grow"></span>${acts}</div>
    </div>`;
  }
  /** One question being written again: the others stay as they are. */
  const busyCard = (q, i, stage) => `<div class="card quiz-q quiz-q--busy" id="quiz-q-${q.id}" aria-busy="true">
      <div class="quiz-q__head"><span class="quiz-q__n">${i + 1}</span><p class="quiz-q__wait" role="status">${spinner('sm')}<span>${stage === 'solve' ? 'Solving it again to check the answer…' : 'Writing a new question…'}</span></p></div>
      <span class="skeleton skeleton--line" style="width:70%"></span><span class="skeleton skeleton--line" style="width:45%"></span><span class="skeleton skeleton--line" style="width:55%"></span>
    </div>`;
  function editCard(w, q, i) {
    const e = S.ui.quizEdit || {};
    const missing = e.err ? e.options.map(o => !o.trim()) : [];
    return `<div class="card quiz-q quiz-q--edit" id="quiz-q-${q.id}">
      <div class="t-subheading">${e.isNew ? 'New question' : `Edit question ${i + 1}`}</div>
      ${field({ id: 'qe-q', label: 'Question', required: true, control: textarea({ id: 'qe-q', bind: 'quizEdit.q', value: e.q, rows: 2, invalid: e.err && !e.q.trim() }) })}
      <div class="field"><span class="label">Answers<span class="label__req" aria-hidden="true">*</span></span><div class="quiz-edit__opts">${e.options.map((o, j) => `<div class="quiz-edit__opt"><button type="button" class="quiz-edit__key ${e.answer === j ? 'is-on' : ''}" data-act="quiz-edit-answer" data-value="${j}" aria-pressed="${e.answer === j}" aria-label="Mark answer ${KEYS[j]} as correct" data-tip="Mark as correct">${e.answer === j ? ic('check', 'i-sm') : KEYS[j]}</button>${input({ id: 'qe-o' + j, bind: 'quizEdit.options.' + j, value: o, placeholder: `Answer ${KEYS[j]}`, attrs: `aria-label="Answer ${KEYS[j]}"`, invalid: missing[j] })}</div>`).join('')}</div><div class="description">Select a letter to mark the correct answer.</div></div>
      ${field({ id: 'qe-x', label: 'Explanation', optional: true, desc: 'Shown after the question is answered.', control: textarea({ id: 'qe-x', bind: 'quizEdit.explain', value: e.explain, rows: 2 }) })}
      ${e.err ? `<div class="field-error" role="alert">${ic('alert-circle')}<span>${esc(e.err)}</span></div>` : ''}
      <div class="quiz-edit__foot">${e.isNew ? '' : sourceOf(q)}<span class="grow"></span>${btn('Cancel', { v: 'ghost', act: 'quiz-edit-cancel' })}${btn('Save', { v: 'primary', act: 'quiz-edit-save' })}</div>
    </div>`;
  }
  function openEdit(w, q, isNew) {
    S.ui.quizEdit = { wid: w.id, qid: q.id, q: q.q, options: [...q.options], answer: q.answer, explain: q.explain || '', isNew, err: '' };
    qb(w).edit = q.id; refresh();
    requestAnimationFrame(() => { $('#quiz-q-' + q.id)?.scrollIntoView({ block: 'nearest' }); $('#qe-q')?.focus(); });
  }
  A['quiz-edit'] = el => { const w = X.work.byId(el.dataset.id), q = w?.data.questions.find(x => x.id === el.dataset.q); if (q && X.work.canEdit(w)) openEdit(w, q, false); };
  A['quiz-edit-answer'] = el => { S.ui.quizEdit.answer = +el.dataset.value; refresh(); };
  A['quiz-edit-cancel'] = () => {
    const e = S.ui.quizEdit, w = X.work.byId(e?.wid); if (!w) return;
    if (e.isNew) { const i = w.data.questions.findIndex(q => q.id === e.qid); if (i >= 0) w.data.questions.splice(i, 1); }
    Object.assign(qb(w), { edit: null, pubErr: '' }); S.ui.quizEdit = null; refresh();
  };
  /** What stops an edited question from being saved, said under the form; '' when it can be. */
  function editProblem(e) {
    const opts = e.options.map(o => o.trim());
    if (!e.q.trim() || opts.some(o => !o)) return 'Write the question and all four answers.';
    return new Set(opts.map(fold)).size < opts.length ? 'Two answers are the same. Make each one different.' : '';
  }
  A['quiz-edit-save'] = () => {
    const e = S.ui.quizEdit, w = X.work.byId(e?.wid); if (!w) return;
    e.err = editProblem(e);
    if (e.err) { refresh(); requestAnimationFrame(() => (!e.q.trim() ? $('#qe-q') : $('.quiz-edit__opt .input[aria-invalid="true"]') || $('#qe-o0'))?.focus()); return; }
    const q = w.data.questions.find(x => x.id === e.qid); if (!q) return;
    // A question written or changed by hand is kept as written: it is no longer one the run solved again.
    Object.assign(q, { q: e.q.trim(), options: e.options.map(o => o.trim()), answer: e.answer, explain: e.explain.trim(), edited: true });
    delete q.focus;
    Object.assign(qb(w), { edit: null, pubErr: '' }); S.ui.quizEdit = null; X.work.save(w); refresh();
    toast(e.isNew ? 'Question added' : 'Question saved');
    requestAnimationFrame(() => $(`#quiz-q-${CSS.escape(q.id)} [data-act="quiz-edit"]`)?.focus());
  };
  A['quiz-add'] = el => {
    const w = X.work.byId(el.dataset.id); if (!w || !X.work.canEdit(w)) return;
    const q = { id: uid('q'), q: '', options: ['', '', '', ''], answer: 0, explain: '', cite: null };
    w.data.questions ??= []; w.data.questions.push(q); openEdit(w, q, true);
  };
  /* New question in its place: a run on that one question (written, then solved again); every other question stays as
     it is. The new one has its own id, so earlier attempts never grade it with an answer given to the old one. */
  A['quiz-regen'] = async el => {
    const w = X.work.byId(el.dataset.id); if (!w || !X.work.canEdit(w)) return;
    const qs = w.data.questions, u = qb(w), prev = qs.find(x => x.id === el.dataset.q); if (!prev || u.busy) return;
    const used = new Set(qs.map(q => q.q));
    const next = poolOf(w.sources, w.data.from).find(q => !used.has(q.q));
    if (!next) { toast('There is no other question to offer here. Edit this one instead.', { tone: 'warning' }); return; }
    const busy = (u.busy = { id: prev.id, stage: 'write' }); refresh();
    await sleep(900);
    if (u.busy !== busy) return;
    busy.stage = 'solve'; refresh();
    await sleep(800);
    if (u.busy !== busy) return;
    u.busy = null;
    const i = qs.indexOf(prev); if (i < 0) { refresh(); return; }
    const s = w.data.stats || {}, prevRate = s.byQuestion?.[i], fresh = { id: uid('q'), ...clone(next) };
    qs[i] = fresh;
    if (s.byQuestion && i < s.byQuestion.length) s.byQuestion[i] = null;
    X.work.save(w); refresh();
    requestAnimationFrame(() => $(`#quiz-q-${CSS.escape(fresh.id)} [data-act="quiz-regen"]`)?.focus());
    toast(`Question ${i + 1} replaced`, { action: { label: 'Undo', run: () => { const j = qs.indexOf(fresh); if (j >= 0) { qs[j] = prev; if (s.byQuestion && j < s.byQuestion.length) s.byQuestion[j] = prevRate; } X.work.save(w); refresh(); } } });
  };
  A['quiz-remove'] = el => {
    const w = X.work.byId(el.dataset.id); if (!w || !X.work.canEdit(w)) return;
    const qs = w.data.questions, i = qs.findIndex(x => x.id === el.dataset.q); if (i < 0) return;
    if (qs.length === 1) { toast('A quiz needs at least one question.', { tone: 'danger' }); return; }
    const [q] = qs.splice(i, 1), s = w.data.stats || {}, rate = s.byQuestion?.splice(i, 1);
    X.work.save(w); refresh();
    requestAnimationFrame(() => ($(`#quiz-q-${CSS.escape((qs[i] || qs[i - 1]).id)} [data-act="quiz-edit"]`) || $('[data-act="quiz-add"]'))?.focus());
    toast(`Deleted question ${i + 1}`, { action: { label: 'Undo', run: () => { qs.splice(Math.min(i, qs.length), 0, q); if (rate?.length) s.byQuestion.splice(i, 0, rate[0]); X.work.save(w); refresh(); } } });
  };

  /* ── View and edit (a practice quiz's owner): every question with its answer, explanation and source, and the three
     things done to one question — Edit, New question in its place, Delete — plus Add question. Each change is saved at
     once. Never mid-paper: the answers would show. ── */
  const managing = (w, ctx) => isPractice(w) && ctx.isOwner && !!qb(w).manage && take(w).mode !== 'taking';
  function manageView(w, ctx) {
    const qs = w.data?.questions || [], own = qs.filter(q => q.edited).length;
    const kept = own ? ` <span>${own === 1 ? 'The question you wrote or changed is kept as you wrote it.' : `The ${own} questions you wrote or changed are kept as you wrote them.`}</span>` : '';
    const note = w.data?.solved ? `<p class="quiz-note">${ic('shield-check', 'i-sm')}<span><span>The answers were checked by solving each question again.</span>${kept}</span></p>` : '';
    return `<section class="quiz-manage" aria-labelledby="quiz-manage-h">
      <header class="quiz-manage__head"><h2 class="quiz-manage__title" id="quiz-manage-h" tabindex="-1">View and edit</h2><span class="quiz-manage__count">${plural(qs.length, 'question')}</span><span class="grow"></span>${btn('Done', { v: 'secondary', size: 'sm', icon: 'check', act: 'quiz-manage', data: { id: w.id, off: 1 } })}</header>
      ${note}${questionsView(w, ctx)}
    </section>`;
  }
  A['quiz-manage'] = el => {
    const w = X.work.byId(el.dataset.id); if (!w || !isPractice(w) || !mine(w) || take(w).mode === 'taking') return;
    const u = qb(w), on = !el.dataset.off;
    // Leaving with a question still open in its form drops what wasn't saved, as Cancel does.
    if (!on && S.ui.quizEdit?.wid === w.id) A['quiz-edit-cancel']();
    u.manage = on; u.ask = null; refresh(); scrollTop();
    requestAnimationFrame(() => (on ? $('#quiz-manage-h') : $('#quiz-manage-open'))?.focus({ preventScroll: true }));
  };

  function resultsView(w, ctx) {
    const d = w.data, qs = d.questions || [], s = d.stats || { attempts: 0 };
    if (!s.attempts) return emptyState({ icon: 'chart', title: 'No answers yet', desc: w.due ? `Results show up here as students submit. The quiz closes ${esc(fmtDateTime(w.due))}.` : 'Results show up here as students submit.', boxed: true });
    const size = classSize(ctx.sp, s);
    const stats = `<div class="grid cols-2 quiz-stats">${statCard({ icon: 'users', label: 'Submitted', value: `${fmtNum(s.attempts)}<span class="quiz-stat__of"> of ${fmtNum(size)}</span>`, meta: `${pct(s.attempts, size)}% of the class` })}${statCard({ icon: 'target', label: 'Average score', value: `${(s.avg || 0).toFixed(1)}<span class="quiz-stat__of"> / ${qs.length}</span>`, meta: `${pct(s.avg || 0, qs.length)}%` })}</div>`;
    const rated = qs.map((q, i) => ({ q, i, r: s.byQuestion?.[i] })).filter(x => x.r != null).sort((a, b) => a.r - b.r);
    const hard = rated[0];
    const insight = hard && hard.r < 0.6 ? `<div class="mt-16">${alertBox('warning', `Q${hard.i + 1} — ${focusOf(hard.q) || `“${hard.q.q}”`} — only ${Math.round(hard.r * 100)}% correct`, `Correct answer: ${esc(hard.q.options[hard.q.answer])}. ${esc(hard.q.explain || '')}`, btn('Explain in class', { size: 'sm', v: 'secondary', icon: 'sparkles', act: 'quiz-explain', data: { id: w.id, q: hard.q.id } }), { icon: 'lightbulb' })}</div>` : '';
    const tone = r => (r < 0.5 ? 'danger' : r < 0.7 ? 'warning' : 'success');
    const barsHtml = rated.length ? `<div class="card quiz-bars">${rated.map(x => `<div class="quiz-bar"><span class="quiz-bar__n num">Q${x.i + 1}</span><span class="quiz-bar__q truncate" data-tip="${esc(x.q.q)}">${esc(x.q.q)}</span><span class="quiz-bar__track">${progress(x.r * 100, tone(x.r), `Q${x.i + 1} correct rate`)}</span><span class="quiz-bar__pct num">${Math.round(x.r * 100)}%</span></div>`).join('')}</div>` : emptyState({ icon: 'chart', title: 'No answers for these questions yet', compact: true, boxed: true });
    return `${stats}${insight}${section('By question', barsHtml, { desc: 'Share of students who answered correctly, hardest first.' })}`;
  }
  A['quiz-explain'] = el => {
    const w = X.work.byId(el.dataset.id), q = w?.data.questions.find(x => x.id === el.dataset.q); if (!q) return;
    const i = w.data.questions.indexOf(q), r = w.data.stats?.byQuestion?.[i];
    const prompt = `Help me explain this in class: “${q.q}” Only ${Math.round((r || 0) * 100)}% of students answered correctly (the answer is “${q.options[q.answer]}”). Give a short explanation, a worked example and the most likely misconception, from the course materials.`;
    if (A['chat-ask']) A['chat-ask']({ dataset: { q: prompt, space: w.space, doc: q.cite?.item } });
    else toast('The assistant isn’t available right now.', { tone: 'danger' });
  };

  /* ── Publish ── */
  const dueAt = days => { const d = new Date(Date.now() + days * DAY); d.setHours(23, 59, 0, 0); return d.getTime(); };
  A['quiz-publish'] = el => {
    const w = X.work.byId(el.dataset.id); if (!w) return;
    // The primary stays enabled; what's missing is said next to the questions instead.
    const u = qb(w), qs = w.data?.questions || [];
    if (u.edit) { const i = qs.findIndex(q => q.id === u.edit); u.pubErr = `Save or cancel question ${i + 1} first.`; refresh(); $('#quiz-q-' + u.edit)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    if (!qs.length) { u.pubErr = 'Add at least one question first.'; refresh(); return; }
    u.pubErr = '';
    S.ui.quizPub = { days: '5', attempts: '1', notify: true, busy: false };
    openModal('quiz-publish', { id: w.id });
  };
  const dueLabel = (days, o = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) => new Date(dueAt(days)).toLocaleString('en-US', o);
  M['quiz-publish'] = p => {
    const w = X.work.byId(p.id), sp = spaceById(w?.space), f = S.ui.quizPub || {};
    if (!w || !sp) return { title: 'Publish quiz', body: '' };
    const n = w.data.questions.length, dis = f.busy ? 'disabled' : '';
    // Students take a course quiz as a mock exam without a time limit: what's set here is when it closes and how often.
    return {
      title: `Publish to ${sp.code || sp.name}`, icon: 'send',
      desc: `${plural(n, 'question')} · students in ${esc(sp.name)} see it in the course.`,
      body: `<div class="quiz-pub">${field({ id: 'qp-due', label: 'Due', control: select({ id: 'qp-due', bind: 'quizPub.days', value: f.days, options: [3, 5, 7].map(dd => [String(dd), `In ${dd} days — ${dueLabel(dd)}`]), attrs: `data-autofocus ${dis}` }) })}
        <div class="field"><span class="label">Attempts</span>${seg({ value: f.attempts, options: [['1', 'One attempt'], ['0', 'Unlimited']], act: 'quiz-pub-attempts', label: 'Attempts' })}</div>
        ${switchRow({ id: 'qp-notify', title: 'Notify students', desc: 'Posts an announcement in the course.', on: f.notify, act: 'quiz-pub-notify', disabled: f.busy })}</div>`,
      footStart: 'Students see it as soon as you publish.',
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal', disabled: f.busy }) + btn('Publish', { v: 'primary', icon: 'send', act: 'quiz-pub-ok', data: { id: w.id }, loading: f.busy }),
    };
  };
  A['quiz-pub-attempts'] = el => { S.ui.quizPub.attempts = el.dataset.value; refreshLayer(); };
  A['quiz-pub-notify'] = () => { S.ui.quizPub.notify = !S.ui.quizPub.notify; refreshLayer(); };
  A['quiz-pub-ok'] = async el => {
    const w = X.work.byId(el.dataset.id), sp = spaceById(w?.space), f = S.ui.quizPub; if (!w || !sp || f.busy) return;
    f.busy = true; S.modal.props.guard = true; refreshLayer(); await sleep(500);
    const prev = { status: w.status, visibility: w.visibility, published: w.published, due: w.due, attemptsAllowed: w.data.attemptsAllowed };
    const due = dueAt(+f.days);
    Object.assign(w, { status: 'published', visibility: 'space', published: Date.now(), due });
    w.data.attemptsAllowed = +f.attempts;
    const evt = { id: uid('evt'), space: sp.id, kind: 'quiz', title: `${w.title.split(' — ')[0]} closes`, at: due, audience: 'members', work: w.id };
    (D.events ??= []).push(evt);
    let ann = null;
    if (f.notify) { ann = { id: uid('an'), by: me().id, at: Date.now(), title: `${w.title.split(' — ')[0]} is open`, text: `${plural(w.data.questions.length, 'question')}. It closes ${new Date(due).toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${+f.attempts === 1 ? '; you can take it once' : ''}.` }; (sp.announcements ??= []).unshift(ann); }
    audit('Published quiz', `${w.title} → ${sp.name}`);
    X.work.save(w); closeModal(); qb(w).tab = null; refresh();
    toast(`Published to ${sp.code || sp.name}${f.notify ? ' · students notified' : ''}`, { action: { label: 'Undo', run: () => {
      Object.assign(w, { status: prev.status, visibility: prev.visibility, published: prev.published, due: prev.due }); w.data.attemptsAllowed = prev.attemptsAllowed;
      D.events = (D.events || []).filter(e => e !== evt); if (ann) sp.announcements = sp.announcements.filter(a => a !== ann);
      X.work.save(w); refresh(); toast('Back to draft');
    } } });
  };

  /* ── Taking a quiz (docs/NEW_CHAT.md › Practice): the cover, the paper with its answer sheet, the graded paper. Students
     take a published course quiz; a practice quiz's owner takes it as Practice (choosing an answer locks it and shows
     right or wrong, why, and the source) or as a Mock exam (timed; answers change until submit). ── */
  function takeFlow(w, ctx) {
    const t = take(w), a = X.work.myAttempt(w);
    if (!visibleQs(w).length) return emptyState({ icon: 'list', title: 'This quiz has no questions', boxed: true });
    if (t.mode === 'taking') return paperView(w, t);
    if (a) return gradedView(w, a, ctx);
    if (!mine(w) && w.due && w.due < Date.now()) return emptyState({ icon: 'clock', title: 'This quiz is closed', desc: `It closed ${esc(fmtDateTime(w.due))}. Ask the teaching team if you missed it for a good reason.`, actions: A['rq-ask-staff'] ? btn('Ask the teaching team', { act: 'quiz-ask', data: { id: w.id } }) : '', boxed: true });
    return coverView(w, t);
  }

  /* ── Cover: what it is (questions, time, difficulty, format), three short rules, Start; its owner can also View and
     edit the paper. A quiz without a stored recipe lets its owner choose the format here; Practice can preview its
     questions (never the answers). ── */
  function rulesOf(w, t) {
    const why = visibleQs(w).every(q => q.cite?.item) ? 'Each answer shows why, with the page it comes from.' : 'Each answer shows why, with its source when it comes from a document.';
    if (formatOf(w, t) === 'practice') return ['Choose an answer to check it. It can’t be changed afterwards.', why, 'Answer in any order, on the paper or on the answer sheet.'];
    const m = minutesOf(w, t);
    return [m ? `${m} minutes. The clock pauses when you leave the page, and your answers are submitted at zero.` : 'No time limit. Take the time you need.',
      'Change any answer until you submit. Flag a question to come back to it.',
      w.data?.attemptsAllowed === 1 ? 'You can submit once. Your score and the answers show after that.' : 'Your score, the answers and their sources show after you submit.'];
  }
  function coverView(w, t) {
    const n = visibleQs(w).length, f = formatOf(w, t), m = minutesOf(w, t), own = isPractice(w) && mine(w), choose = own && !hasRecipe(w);
    const facts = [['Questions', fmtNum(n)], ['Time', m ? `${m} minutes` : 'No time limit'], w.options?.mix && ['Difficulty', MIX[w.options.mix]], !choose && [inLang('Format', 'Hình thức'), formatLabel(f)], !own && w.due && ['Due', fmtDateTime(w.due)]].filter(Boolean);
    const pickFormat = choose ? `<div class="quiz-cover__choose">
        <div class="field"><span class="label">${esc(inLang('Format', 'Hình thức'))}</span>${seg({ value: f, options: [['practice', 'Practice'], ['exam', 'Mock exam']], act: 'quiz-format', data: { id: w.id }, label: inLang('Format', 'Hình thức') })}</div>
        ${f === 'exam' ? `<div class="field"><span class="label">Minutes</span>${seg({ value: m, options: [[10, '10'], [15, '15'], [30, '30']], act: 'quiz-minutes', data: { id: w.id }, label: 'Minutes' })}</div>` : ''}
      </div>` : '';
    // Fewer questions than asked for: there was no more to write them from, and none is made up to reach the number.
    const want = w.data?.requested || 0, thin = own && want > n && (w.sources || []).every(id => X.work.readable(id));
    const enough = (w.sources || []).length ? `These documents hold enough for ${plural(n, 'question')}, not ${want}.` : `The library holds enough on this topic for ${plural(n, 'question')}, not ${want}.`;
    const thinHtml = thin ? `<div class="quiz-cover__note">${ic('info', 'i-sm')}<p><span class="medium">${esc(enough)}</span> <span>No question is made up to reach the number. Add documents to get more.</span></p>${linkBtn('Add documents', { act: 'work-setup', data: { id: w.id } })}</div>` : '';
    // Ready: what the run's last stage did, said once where the paper starts.
    const solved = own && w.data?.solved ? `<p class="quiz-note">${ic('shield-check', 'i-sm')}<span>The answers were checked by solving each question again.</span></p>` : '';
    const preview = f === 'practice' ? `<details class="quiz-cover__preview"><summary>${ic('eye', 'i-sm')}<span>Preview the questions</span>${ic('chevron-down', 'i-sm quiz-cover__chev')}</summary><ol class="quiz-cover__qs">${roundQs(w, t).map(q => `<li><p class="quiz-cover__q">${esc(q.q)}</p><ol class="quiz-cover__opts">${q.options.map((o, j) => `<li><span class="quiz-opt__key" aria-hidden="true">${KEYS[j]}</span><span>${esc(o)}</span></li>`).join('')}</ol></li>`).join('')}</ol></details>` : '';
    return `<section class="card card--lg quiz-cover" aria-labelledby="quiz-cover-h">
      <h2 class="sr-only" id="quiz-cover-h">${esc(formatLabel(f))}</h2>
      <dl class="quiz-cover__facts">${facts.map(([k, v]) => `<div class="quiz-cover__fact"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${pickFormat}${thinHtml}
      <ul class="quiz-cover__rules">${rulesOf(w, t).map(r => `<li>${ic('check', 'i-sm')}<span>${esc(r)}</span></li>`).join('')}</ul>
      ${preview}${solved}
      <div class="quiz-cover__go">${btn('Start', { v: 'primary', icon: 'play', act: 'quiz-start', data: { id: w.id }, id: 'quiz-start' })}${own ? btn('View and edit', { v: 'secondary', icon: 'pencil', act: 'quiz-manage', data: { id: w.id }, id: 'quiz-manage-open' }) : ''}</div>
    </section>`;
  }
  A['quiz-format'] = el => { const w = X.work.byId(el.dataset.id); if (!w) return; take(w).format = el.dataset.value; refresh(); };
  A['quiz-minutes'] = el => { const w = X.work.byId(el.dataset.id); if (!w) return; take(w).minutes = +el.dataset.value; refresh(); };

  /* ── The paper (left, scrolls with the page) and the answer sheet (right, stays in view; phones open it from a bottom
     bar). Both write the same answers. Practice locks an answer as it is chosen; a mock exam's answers change until
     submit, and its questions can be flagged. ── */
  const mark = (ok, text) => `<span class="quiz-opt__mark">${ic(ok ? 'check-circle' : 'x-circle', 'i-sm')}<span>${text}</span></span>`;
  const feedback = (q, ans) => {
    const ok = isRight(q, ans);
    return `<div class="${cx('quiz-feedback', ok ? 'is-right' : 'is-wrong')}"><p class="quiz-feedback__title">${ic(ok ? 'check-circle' : 'x-circle', 'i-sm')}<span>${ok ? inLang('Right', 'Chính xác') : `Not quite. The answer is ${KEYS[q.answer]}.`}</span></p>${q.explain ? `<p class="quiz-feedback__why">${esc(q.explain)}</p>` : ''}${X.work.sourceBtn(q.cite)}</div>`;
  };
  function paperQ(w, t, q, n, exam) {
    const ans = t.answers[q.id] ?? null, locked = !exam && ans != null, flagged = exam && !!t.flags[q.id];
    const opts = q.options.map((o, j) => {
      const isAns = j === q.answer, picked = ans === j;
      const state = locked ? (isAns ? 'is-correct' : picked ? 'is-wrong' : 'is-dim') : picked ? 'is-picked' : '';
      const m = locked && isAns ? mark(true, picked ? 'Your answer · right' : 'Right answer') : locked && picked ? mark(false, 'Your answer') : '';
      return `<label class="${cx('quiz-opt', state)}"><input type="radio" id="pq-${q.id}-${j}" name="pq-${q.id}" value="${j}" ${picked ? 'checked' : ''} ${locked ? 'aria-disabled="true"' : ''} data-change="quiz-pick" data-id="${w.id}" data-q="${q.id}"><span class="quiz-opt__key" aria-hidden="true">${KEYS[j]}</span><span class="quiz-opt__text">${esc(o)}</span>${m}</label>`;
    }).join('');
    // A toggle keeps one name ("Flag", pressed or not); its pressed state is a filled pill, and the sheet repeats the flag.
    const flag = exam ? `<button type="button" class="${cx('pq__flag', flagged && 'is-on')}" id="pq-${q.id}-flag" data-act="quiz-flag" data-id="${w.id}" data-q="${q.id}" aria-pressed="${flagged}">${ic('flag', 'i-sm')}<span>${inLang('Flag', 'Gắn cờ')}</span></button>` : '';
    return `<li class="${cx('pq', locked && (isRight(q, ans) ? 'is-right' : 'is-wrong'))}" id="pq-${q.id}">
      <div class="pq__head"><span class="pq__n num" id="pq-${q.id}-n"><span class="sr-only">Question </span>${n}</span><p class="pq__q" id="pq-${q.id}-q">${esc(q.q)}</p>${flag}</div>
      <div class="quiz-opts" role="radiogroup" aria-labelledby="pq-${q.id}-n pq-${q.id}-q">${opts}</div>
      ${locked ? feedback(q, ans) : ''}
    </li>`;
  }
  /** The parts of the paper; `item(q, n)` renders one question (taking or graded). */
  const partsHtml = (parts, item) => {
    let n = 0;
    return parts.map((p, k) => `<section class="paper__part" ${p.topic ? `aria-labelledby="pp-${k}"` : ''}>${p.topic ? `<h2 class="paper__part-title" id="pp-${k}"><span class="paper__part-n">Part ${k + 1}</span><span class="paper__part-name" translate="no">${esc(p.topic)}</span></h2>` : ''}<ol class="paper__qs">${p.qs.map(q => item(q, ++n)).join('')}</ol></section>`).join('');
  };
  /** Answer sheet rows: the number (goes to its question), A–D, and the row's state as an icon with words for screen readers.
      `where` keeps ids and radio names apart (the sheet beside the paper, the phone's bottom sheet). */
  function sheetRows(w, t, qs, exam, where) {
    return `<ol class="qs">${qs.map((q, i) => {
      const ans = t.answers[q.id] ?? null, locked = !exam && ans != null, ok = locked && isRight(q, ans), flagged = exam && !!t.flags[q.id];
      const state = locked ? (ok ? ['check-circle', ', right'] : ['x-circle', ', wrong']) : flagged ? ['flag', ', flagged'] : null;
      const bubbles = q.options.map((_, j) => {
        const picked = ans === j, cls = locked ? (j === q.answer ? (picked ? 'is-correct' : 'is-key') : picked ? 'is-wrong' : '') : picked ? 'is-picked' : '';
        return `<label class="${cx('qs__b', cls)}"><input type="radio" id="${where}-${q.id}-${j}" name="${where}-${q.id}" value="${j}" ${picked ? 'checked' : ''} ${locked ? 'aria-disabled="true"' : ''} aria-label="${KEYS[j]}" data-change="quiz-pick" data-id="${w.id}" data-q="${q.id}"><span aria-hidden="true">${KEYS[j]}</span></label>`;
      }).join('');
      return `<li class="${cx('qs__row', ans != null && 'is-done', ok && 'is-right', locked && !ok && 'is-wrong', flagged && 'is-flagged')}">
        <button type="button" class="qs__n num" data-act="quiz-jump" data-id="${w.id}" data-q="${q.id}"><span class="sr-only">Go to question </span>${i + 1}${state ? `<span class="sr-only">${state[1]}</span>` : ''}</button>
        <span class="qs__opts" role="radiogroup" aria-label="${esc(`Answer to question ${i + 1}`)}">${bubbles}</span>
        <span class="qs__state" aria-hidden="true">${state ? ic(state[0], 'i-sm') : ''}</span>
      </li>`;
    }).join('')}</ol>`;
  }
  /** Time left on the round's clock (ms). */
  const leftMs = (w, t) => minutesOf(w, t) * MIN - (t.elapsed || 0);
  const clockText = ms => { const s = Math.max(0, Math.ceil(ms / 1000)), c = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; return inLang(`${c} left`, `Còn ${c}`); };
  /** The countdown: it can be hidden until the last five minutes, then it stays (and says so in words, not only colour). */
  function timerHtml(w, t) {
    if (!minutesOf(w, t)) return '';
    const left = leftMs(w, t), last = left <= 5 * MIN, hidden = t.hide && !last;
    return `<div class="${cx('quiz-time', last && 'is-last')}">${ic('clock', 'i-sm')}${hidden ? '<span class="quiz-time__text">Time hidden</span>' : `<span class="quiz-time__text num" role="timer" translate="no">${clockText(left)}</span>`}${last ? '' : `<button type="button" class="link-button quiz-time__toggle" data-act="quiz-time-toggle" data-id="${w.id}" aria-label="${hidden ? 'Show the time left' : 'Hide the time left'}">${hidden ? 'Show' : 'Hide'}</button>`}</div>`;
  }
  const submitBtn = (w, exam, cls = '') => btn(exam ? inLang('Submit', 'Nộp bài') : 'See results', { v: 'primary', act: 'quiz-submit', data: { id: w.id }, cls });
  function paperView(w, t) {
    const qs = roundQs(w, t), exam = formatOf(w, t) === 'exam', done = qs.filter(q => t.answers[q.id] != null).length;
    const kind = t.subset ? 'Missed questions' : formatLabel(exam ? 'exam' : 'practice');
    const paper = `<article class="paper" aria-labelledby="paper-h">
      <header class="paper__head"><h2 class="paper__title" id="paper-h">${esc(kind)}</h2><span class="paper__meta">${plural(qs.length, 'question')}</span></header>
      ${partsHtml(partsOf(qs), (q, n) => paperQ(w, t, q, n, exam))}
    </article>`;
    const sheet = `<aside class="quiz-sheet" aria-labelledby="quiz-sheet-h">
      <div class="quiz-sheet__head"><h2 class="quiz-sheet__title" id="quiz-sheet-h">Answer sheet</h2><span class="quiz-sheet__count num">${done} of ${qs.length} answered</span></div>
      ${timerHtml(w, t)}
      ${sheetRows(w, t, qs, exam, 'ps')}
      <div class="quiz-sheet__foot">${submitBtn(w, exam, 'quiz-sheet__submit')}</div>
    </aside>`;
    const bar = `<div class="quiz-mbar" role="group" aria-label="Answer sheet">${timerHtml(w, t)}<button type="button" class="button button--secondary button--sm quiz-mbar__sheet" data-popover="quiz-sheet" data-id="${w.id}" aria-haspopup="dialog" aria-expanded="false">${ic('grid')}<span>Answer sheet</span><span class="num">${done}/${qs.length}</span></button>${submitBtn(w, exam, 'button--sm')}</div>`;
    return `<div class="quiz-paper">${paper}${sheet}</div>${bar}`;
  }
  PO['quiz-sheet'] = el => {
    const w = X.work.byId(el.dataset.id), t = w && take(w); if (!t || t.mode !== 'taking') return null;
    return { title: 'Answer sheet', width: 320, body: `<div class="quiz-sheet quiz-sheet--pop">${sheetRows(w, t, roundQs(w, t), formatOf(w, t) === 'exam', 'pm')}</div>` };
  };
  function begin(w, subset = null) {
    const t = take(w);
    Object.assign(t, clone(FRESH), { format: t.format, minutes: t.minutes, mode: 'taking', subset, since: Date.now() });
    qb(w).ask = null; refresh(); scrollTop();
    requestAnimationFrame(() => $('.pq input')?.focus({ preventScroll: true }));
  }
  A['quiz-start'] = el => {
    const w = X.work.byId(el.dataset.id); if (!w) return;
    if (!isPractice(w) && w.data.attemptsAllowed === 1 && X.work.myAttempt(w)) return;
    begin(w);
  };
  /** Redo only what was missed, checked as you go (a round of its own; the whole-quiz score stays as it was). */
  A['quiz-retry'] = el => {
    const w = X.work.byId(el.dataset.id), a = w && X.work.myAttempt(w); if (!a) return;
    const ids = missedOf(w, a).map(q => q.id); if (ids.length) begin(w, ids);
  };
  /** Nothing missed: a new quiz from the same documents, set up again in New chat. */
  A['quiz-new'] = el => { const w = X.work.byId(el.dataset.id); if (!w) return; if (X.chatModes) X.chatModes.restore(w); else go('/chat'); };
  A['quiz-pick'] = el => {
    const w = X.work.byId(el.dataset.id), q = w && byQid(w, el.dataset.q); if (!q) return;
    const t = take(w); if (t.mode !== 'taking') return;
    const exam = formatOf(w, t) === 'exam';
    // Practice: the first choice is final (another radio snaps back on the re-render).
    if (exam || t.answers[q.id] == null) {
      t.answers[q.id] = +el.value;
      if (!exam) srAnnounce(isRight(q, +el.value) ? inLang('Right', 'Chính xác') : `Not quite. The answer is ${KEYS[q.answer]}.`);
    }
    refresh();
  };
  A['quiz-flag'] = el => { const w = X.work.byId(el.dataset.id); if (!w) return; const t = take(w); t.flags[el.dataset.q] = !t.flags[el.dataset.q]; refresh(); };
  A['quiz-time-toggle'] = el => { const w = X.work.byId(el.dataset.id); if (!w) return; const t = take(w); t.hide = !t.hide; refresh(); };
  /** A question number (answer sheet, the submit list): to that question, focus on its answer. */
  A['quiz-jump'] = el => {
    const id = el.dataset.q;
    if (S.popover) closePopover(false);
    if (S.modal) closeModal();
    requestAnimationFrame(() => {
      const li = $('#pq-' + CSS.escape(id)); if (!li) return;
      li.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      (li.querySelector('input:checked') || li.querySelector('input, summary'))?.focus({ preventScroll: true });
    });
  };
  /** Submit: first the questions still open (and, in a mock exam, the flagged ones), each a link back; then confirm. A
      practice round with every question answered goes straight to its results. */
  A['quiz-submit'] = el => {
    const w = X.work.byId(el.dataset.id); if (!w) return;
    const t = take(w), exam = formatOf(w, t) === 'exam';
    if (S.popover) closePopover(false);
    if (!exam && roundQs(w, t).every(q => t.answers[q.id] != null)) { submit(w); return; }
    openModal('quiz-submit', { id: w.id });
  };
  M['quiz-submit'] = p => {
    const w = X.work.byId(p.id), t = w && take(w); if (!t || t.mode !== 'taking') return { title: 'Submit', body: '' };
    const qs = roundQs(w, t), exam = formatOf(w, t) === 'exam';
    const open = qs.filter(q => t.answers[q.id] == null), flagged = exam ? qs.filter(q => t.flags[q.id]) : [];
    const group = (label, items) => items.length ? `<div class="quiz-left"><p class="quiz-left__label">${esc(label)}<span class="quiz-left__count num">${items.length}</span></p><ul class="quiz-left__list">${items.map(q => `<li><button type="button" class="quiz-left__q" data-act="quiz-jump" data-id="${w.id}" data-q="${q.id}"><span class="quiz-left__n num">${qs.indexOf(q) + 1}</span><span class="quiz-left__text truncate">${esc(q.q)}</span>${ic('arrow-right', 'i-sm')}</button></li>`).join('')}</ul></div>` : '';
    return {
      title: exam ? 'Submit your answers?' : 'Finish and see your results?', icon: exam ? 'send' : 'check-circle',
      desc: open.length ? 'Questions left open count as wrong. Select one to go back to it.' : flagged.length ? 'You flagged these to come back to. Select one to go back to it.' : 'You can’t change your answers after you submit.',
      body: open.length || flagged.length ? `<div class="quiz-lefts">${group('Not answered', open)}${group('Flagged', flagged)}</div>` : '',
      foot: btn('Keep working', { v: 'ghost', act: 'close-modal' }) + btn(exam ? inLang('Submit', 'Nộp bài') : 'See results', { v: 'primary', act: 'quiz-submit-ok', data: { id: w.id } }),
    };
  };
  A['quiz-submit-ok'] = el => { const w = X.work.byId(el.dataset.id); closeModal(); if (w && take(w).mode === 'taking') submit(w); };
  function submit(w, timeUp = false) {
    const t = take(w), qs = roundQs(w, t), d = w.data, all = d.questions || [];
    const answers = qs.map(q => t.answers[q.id] ?? null);
    const score = qs.filter((q, i) => isRight(q, answers[i])).length;
    const att = { id: uid('at'), user: me().id, at: Date.now(), answers, qids: qs.map(q => q.id), score, total: qs.length, format: formatOf(w, t), ...(t.subset ? { retry: true } : {}), ...(timeUp ? { timeUp: true } : {}) };
    (d.attempts ??= []).push(att);
    if (!isPractice(w)) {
      const s = d.stats ??= { attempts: 0, avg: 0, byQuestion: [] }, n = s.attempts || 0;
      s.byQuestion = all.map((q, j) => { const k = att.qids.indexOf(q.id), prev = s.byQuestion?.[j] ?? 0; return k < 0 ? prev : (prev * n + (isRight(q, answers[k]) ? 1 : 0)) / (n + 1); });
      s.avg = ((s.avg || 0) * n + score) / (n + 1); s.attempts = n + 1;
      audit('Submitted quiz', w.title);
    }
    Object.assign(t, clone(FRESH), { format: t.format, minutes: t.minutes });
    qb(w).ask = null;
    X.work.save(w); refresh(); scrollTop();
  }
  /* The clock counts only while its paper is on screen and the tab is visible: leaving pauses it (self-study). Time comes
     from timestamps (elapsed + since), never from counting ticks. The countdown is not announced every second: only five
     minutes left and time up are said. At zero the answers are submitted. */
  function clockTick() {
    const now = Date.now(), w = S.cur?.r.page === 'workItem' ? curWork() : null, key = w && takeKey(w);
    Object.entries(S.ui || {}).forEach(([k, t]) => {
      if (!k.startsWith('quizTake:') || !t?.since) return;
      t.elapsed = (t.elapsed || 0) + (now - t.since);
      t.since = k === key && t.mode === 'taking' && !document.hidden ? now : null;
    });
    if (!w || document.hidden) return;
    const t = take(w); if (t.mode !== 'taking' || !minutesOf(w, t)) return;
    t.since ??= now;
    const left = leftMs(w, t);
    if (left <= 0) { if (S.modal?.name === 'quiz-submit') closeModal(); srAnnounce('Time is up. Your answers were submitted.'); submit(w, true); return; }
    if (left <= 5 * MIN && !t.warned) { t.warned = true; srAnnounce('5 minutes left'); refresh(); return; }
    $$('.quiz-time__text[role="timer"]').forEach(el => { const s = clockText(left); if (el.textContent !== s) el.textContent = s; });
  }
  setInterval(clockTick, 1000);
  document.addEventListener('visibilitychange', clockTick);
  window.addEventListener('hashchange', () => setTimeout(clockTick));
  /* Keys on the paper and the sheet. Practice: arrows move between options without choosing (a choice is final), Space or
     Enter chooses. A mock exam keeps the radios' own arrows (answers can change). Anywhere in a question, A–D chooses. */
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || S.modal || S.menu) return;
    const tg = e.target, row = tg.closest?.('.pq, .qs__row'); if (!row || !tg.closest('.quiz-paper, #popover')) return;
    const w = curWork(); if (!w || take(w).mode !== 'taking') return;
    const k = e.key.length === 1 ? 'abcd'.indexOf(e.key.toLowerCase()) : -1;
    if (k >= 0) { const inp = row.querySelectorAll('input[type="radio"]')[k]; if (inp) { e.preventDefault(); inp.focus(); if (!inp.checked) inp.click(); } return; }
    if (!tg.matches('input[type="radio"]')) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!tg.checked) tg.click(); return; }
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!d || formatOf(w) === 'exam') return;
    const group = [...row.querySelectorAll('input[type="radio"]')], i = group.indexOf(tg);
    e.preventDefault(); group[(i + d + group.length) % group.length].focus();
  });

  /* ── Graded paper: the score out of 10, one line on how it went, the result per part, then the same paper with every
     question marked. Wrong answers are open with their explanation and source; right ones open on demand. ── */
  const missedOf = (w, a) => attemptQs(w, a).filter(q => !isRight(q, answerOf(a, q)));
  const comment = p => (p === 100 ? 'Every answer right' : p >= 80 ? 'Strong result' : p >= 50 ? 'A good base, with a few things to review' : 'Worth another look at the material');
  function gradedQ(w, a, q, n, own) {
    const ans = answerOf(a, q), ok = isRight(q, ans), none = ans == null;
    // "Right"/"Wrong" here is the outcome, said in full in Vietnamese ("Đúng" alone also names an option).
    const state = ok ? ['check-circle', inLang('Right', 'Trả lời đúng')] : none ? ['circle-dashed', 'Not answered'] : ['x-circle', inLang('Wrong', 'Trả lời sai')];
    const opts = q.options.map((o, j) => {
      const isAns = j === q.answer, picked = ans === j;
      return `<li class="${cx('quiz-opt', isAns ? 'is-correct' : picked ? 'is-wrong' : 'is-dim')}"><span class="quiz-opt__key" aria-hidden="true">${KEYS[j]}</span><span class="quiz-opt__text">${esc(o)}</span>${isAns ? mark(true, picked ? 'Your answer · right' : 'Right answer') : picked ? mark(false, 'Your answer') : ''}</li>`;
    }).join('');
    return `<li class="${cx('pq', 'pq--graded', ok ? 'is-right' : 'is-wrong')}" id="pq-${q.id}"><details ${ok ? '' : 'open'}>
      <summary class="pq__sum"><span class="pq__n num">${n}</span><span class="pq__q">${esc(q.q)}</span><span class="pq__mark">${ic(state[0], 'i-sm')}<span>${state[1]}</span></span>${ic('chevron-down', 'i-sm pq__chev')}</summary>
      <div class="pq__body"><ol class="quiz-opts quiz-opts--static" aria-label="Answers">${opts}</ol>
        ${q.explain ? `<p class="pq__why">${esc(q.explain)}</p>` : ''}
        <div class="pq__foot">${X.work.sourceBtn(q.cite)}${own ? linkBtn('Ask about this', { act: 'quiz-ask-open', data: { id: w.id, q: q.id, n }, icon: 'message' }) : ''}</div>
      </div></details></li>`;
  }
  function gradedView(w, a, ctx) {
    const t = take(w), qs = partsOf(attemptQs(w, a)).flatMap(p => p.qs), total = qs.length, own = isPractice(w) && mine(w), sp = ctx.sp;
    const rightOf = list => list.filter(q => isRight(q, answerOf(a, q))).length;
    const right = rightOf(qs), missed = missedOf(w, a), parts = partsOf(qs);
    let actions;
    if (own) {
      actions = (missed.length ? btn(`Redo the ${plural(missed.length, 'missed question')}`, { v: 'primary', icon: 'retry', act: 'quiz-retry', data: { id: w.id } })
        : btn('New quiz', { v: 'primary', icon: 'plus', act: 'quiz-new', data: { id: w.id } }))
        + btn(a.retry ? 'Take the whole quiz' : 'Take it again', { icon: 'refresh', act: 'quiz-start', data: { id: w.id } });
    } else {
      const canGuide = workflowsFor(sp).some(f => f.id === 'study-guide');
      const canAsk = !!A['rq-ask-staff'] && !!sp && !isSpaceStaff(sp);
      actions = [canGuide && btn(missed.length ? 'Make a study guide on what I missed' : 'Make a study guide', { v: 'primary', icon: 'book', act: 'quiz-guide', data: { id: w.id } }),
        canAsk && btn('Ask the teaching team', { icon: 'message', act: 'quiz-ask', data: { id: w.id } }),
        w.data.attemptsAllowed !== 1 && btn('Try again', { icon: 'retry', act: 'quiz-start', data: { id: w.id } })].filter(Boolean).join('');
    }
    const meta = [`${right} of ${total} right`, a.retry ? 'Missed questions' : formatLabel(a.format || 'exam'), rel(a.at)].map(s => `<span>${esc(s)}</span>`).join('<span aria-hidden="true">·</span>');
    const perPart = parts.length > 1 ? `<ul class="quiz-parts" aria-label="Result per part">${parts.map(p => `<li class="quiz-parts__row"><span class="quiz-parts__name truncate" translate="no">${esc(p.topic || 'Other questions')}</span><span class="quiz-parts__n num">${rightOf(p.qs)}/${p.qs.length}</span></li>`).join('')}</ul>` : '';
    const filter = t.filter === 'missed' && missed.length ? 'missed' : 'all';
    const shown = filter === 'missed' ? parts.map(p => ({ ...p, qs: p.qs.filter(q => missed.includes(q)) })).filter(p => p.qs.length) : parts;
    const num = new Map(qs.map((q, i) => [q.id, i + 1]));
    const tools = missed.length && missed.length < total ? seg({ value: filter, options: [['all', 'All'], ['missed', `Only missed (${missed.length})`]], act: 'quiz-filter', data: { id: w.id }, label: 'Show', size: 'sm' }) : '';
    return `<section class="card card--lg quiz-score" aria-labelledby="qr-h">
        <div class="quiz-score__head"><p class="quiz-score__num num"><span class="sr-only">Score </span>${esc(fmtNum(outOf10(right, total)))}<span class="quiz-score__of">/10</span></p><div class="quiz-score__text"><h2 class="quiz-score__msg" id="qr-h">${comment(pct(right, total))}</h2><p class="quiz-score__meta">${meta}</p></div></div>
        ${a.timeUp ? `<p class="quiz-score__note">${ic('clock', 'i-sm')}<span>Time ran out, so your answers were submitted.</span></p>` : ''}
        ${perPart}
        ${actions ? `<div class="quiz-score__acts">${actions}</div>` : ''}
      </section>
      <article class="paper paper--graded" aria-labelledby="paper-h">
        <header class="paper__head"><h2 class="paper__title" id="paper-h">Your paper</h2><span class="grow"></span>${tools}</header>
        ${partsHtml(shown, q => gradedQ(w, a, q, num.get(q.id), own))}
      </article>`;
  }
  A['quiz-filter'] = el => { const w = X.work.byId(el.dataset.id); if (!w) return; take(w).filter = el.dataset.value; refresh(); };
  /** A student's study guide on what they missed goes through Work's setup in the course. */
  A['quiz-guide'] = el => {
    const w = X.work.byId(el.dataset.id), a = w && X.work.myAttempt(w); if (!w) return;
    const missed = a ? missedOf(w, a) : [];
    const docs = [...new Set(missed.map(q => q.cite?.item).filter(Boolean))];
    const short = w.title.split(' — ')[0];
    A['work-start']({ dataset: { workflow: 'study-guide', space: w.space, docs: (docs.length ? docs : w.sources).join(','), title: missed.length ? `${short} — what I missed` : `${short} — study guide`, from: missed.length ? w.id : '' } });
  };
  A['quiz-ask'] = el => {
    const w = X.work.byId(el.dataset.id), a = w && X.work.myAttempt(w); if (!w) return;
    const m = a ? missedOf(w, a)[0] : null, i = m ? w.data.questions.indexOf(m) : -1, chose = m ? answerOf(a, m) : null;
    const q = m ? `About ${w.title}, question ${i + 1}: “${m.q}” ${chose != null ? `I chose “${m.options[chose]}”` : 'I left it blank'}, but the answer is “${m.options[m.answer]}”. Could you explain why?` : `Question about ${w.title}: `;
    if (A['rq-ask-staff']) A['rq-ask-staff']({ dataset: { space: w.space, q } });
    else toast('Requests aren’t available right now.', { tone: 'danger' });
  };

  /* ── Ask the assistant about one question of the graded paper: a side panel, closed until asked for. It says what it
     is about, offers two questions that fit and answers only from that question's passage. ── */
  A['quiz-ask-open'] = el => {
    const w = X.work.byId(el.dataset.id); if (!w) return;
    const u = qb(w); u.ask = { qid: el.dataset.q, n: +el.dataset.n, msgs: [], text: '', busy: false }; refresh();
    requestAnimationFrame(() => $('#quiz-ask-in')?.focus());
  };
  A['quiz-ask-close'] = () => { const w = curWork(); if (!w) return; qb(w).ask = null; refresh(); };
  const askSuggestions = q => [['why', `Why is ${KEYS[q.answer]} the right answer?`], ['where', 'Where is this in the document?']];
  /** The assistant's reply, from this question's cited passage only, in the document's language. */
  function askReply(q, kind) {
    const d = docById(q.cite?.item), vi = d?.lang === 'vi', page = q.cite?.highlights?.[0]?.pageNumber, quote = q.cite?.quote || '';
    const at = page ? (vi ? `trang ${page}` : `page ${page}`) : '', name = d ? docTitle(d) : '';
    const key = answerText(q, q.answer);
    if (!d) return vi ? 'Mình không tìm thấy đoạn tài liệu của câu này.' : 'I can’t find the passage this question comes from.';
    if (kind === 'why') return vi ? `Đáp án đúng là **${key}**. ${q.explain || ''} [1]` : `The answer is **${key}**. ${q.explain || ''} [1]`;
    if (kind === 'where') return vi ? `Ở ${at} của *${name}*: “${quote}” [1]` : `On ${at} of *${name}*: “${quote}” [1]`;
    const said = q.explain ? ` ${q.explain}` : '';
    return vi ? `Mình chỉ trả lời từ đoạn tài liệu của câu này: “${quote}” [1]${said}\n\nCần đi xa hơn thì mở một cuộc trò chuyện mới với tài liệu này.` : `I answer only from this question’s passage: “${quote}” [1]${said}\n\nTo go further, start a new chat with this document.`;
  }
  A['quiz-ask-send'] = async el => {
    const w = curWork(); const u = w && qb(w); if (!u?.ask || u.ask.busy) return;
    const q = byQid(w, u.ask.qid); if (!q) return;
    const kind = el?.dataset?.kind || 'free', text = kind === 'free' ? String(u.ask.text || '').trim() : el.dataset.prompt;
    if (!text) { $('#quiz-ask-in')?.focus(); return; }
    const s = u.ask; s.msgs.push({ q: text, a: null }); s.text = ''; s.busy = true; refresh();
    await sleep(650);
    if (qb(w).ask !== s) return;
    s.msgs.at(-1).a = askReply(q, kind); s.busy = false; refresh();
    requestAnimationFrame(() => { const b = $('#quiz-ask-body'); if (b) b.scrollTop = b.scrollHeight; $('#quiz-ask-in')?.focus(); });
  };
  A['quiz-ask-chat'] = () => {
    const w = curWork(), u = w && qb(w), q = u?.ask && byQid(w, u.ask.qid); if (!q) return;
    A['chat-ask']?.({ dataset: { q: q.q, doc: q.cite?.item } });
  };
  function askPanel(w, ctx) {
    const u = qb(w), s = u.ask; if (!s || !ctx.isOwner || take(w).mode === 'taking') return '';
    const q = byQid(w, s.qid); if (!q || !visibleQs(w).includes(q)) { u.ask = null; return ''; }
    const cite = () => X.work.cite(q.cite, 1);
    const msgs = s.msgs.map(m => `<div class="quiz-ask__q">${esc(m.q)}</div>${m.a == null ? `<div class="quiz-ask__wait" role="status">${spinner('sm')}<span>Reading the passage…</span></div>` : `<div class="chat-answer quiz-ask__a">${X.answerHtml(m.a, { cite })}</div>`}`).join('');
    const sugg = askSuggestions(q).map(([kind, label]) => `<button type="button" class="quiz-ask__sugg" data-act="quiz-ask-send" data-kind="${kind}" data-prompt="${esc(label)}" ${s.busy ? 'disabled' : ''}>${ic('message', 'i-sm')}<span>${esc(label)}</span></button>`).join('');
    return `<aside class="split__panel quiz-ask" aria-labelledby="quiz-ask-h">
      <header class="panel__header"><span class="panel__title" id="quiz-ask-h">Ask the assistant</span>${iconBtn('x', 'Close', { size: 'sm', act: 'quiz-ask-close' })}</header>
      <div class="panel__body quiz-ask__body" id="quiz-ask-body" data-keep-scroll>
        <div class="quiz-ask__ctx"><p class="quiz-ask__about">About question ${s.n}</p><p class="quiz-ask__text">${esc(q.q)}</p>${X.work.sourceBtn(q.cite)}</div>
        ${msgs}
        ${s.msgs.length ? (s.msgs.at(-1).a != null ? `<div class="quiz-ask__more">${linkBtn('Continue in a new chat', { act: 'quiz-ask-chat', icon: 'arrow-right' })}</div>` : '') : `<div class="quiz-ask__suggs" role="group" aria-label="Suggested questions">${sugg}</div>`}
      </div>
      <footer class="quiz-ask__foot"><div class="quiz-ask__compose">${input({ id: 'quiz-ask-in', bind: `quiz:${w.id}.ask.text`, value: s.text, placeholder: 'Ask about this question', onEnter: 'quiz-ask-send', attrs: `aria-label="Ask about this question" ${s.busy ? 'disabled' : ''}` })}${btn('', { v: 'primary', size: 'sm', icon: 'arrow-up', act: 'quiz-ask-send', tip: 'Send', disabled: s.busy })}</div><p class="quiz-ask__note">${ic('lock', 'i-xs')}<span>Only you see this. Answers come from this question’s source.</span></p></footer>
    </aside>`;
  }
  A['esc-page'] = (prev => () => { const w = S.cur?.r.page === 'workItem' && curWork(); if (w && qb(w).ask) { qb(w).ask = null; refresh(); return true; } return prev ? prev() : false; })(A['esc-page']);

  /** Header actions: Download (Word · PDF) whenever the paper may be downloaded; a course quiz's team also publishes. */
  function quizActions(w, ctx) {
    const dl = WORK_KINDS.quiz.canDownload(w, ctx) ? X.work.downloadBtn(w) : '';
    if (isPractice(w) || !ctx.canEdit || w.status === 'published' || !ctx.sp) return dl;
    return dl + btn(`Publish to ${ctx.sp.code || ctx.sp.name}`, { v: 'primary', icon: 'send', act: 'quiz-publish', data: { id: w.id } });
  }
  /* The downloaded paper: a name line, the questions by part with their options, then — on a new page — the answer key
     with each explanation and source. */
  const keyLine = (q, i) => `${i + 1}. ${KEYS[q.answer]}${q.explain ? ` — ${q.explain}` : ''}`;
  /** A question's source as the downloaded key prints it, in the interface language (a file is plain text: nothing localizes it later). */
  const srcLine = q => { const at = q.cite?.item ? X.cite.where(q.cite) : 'General knowledge'; return q.cite?.item ? `${docById(q.cite.item)?.name || ''}, ${tr(at) ?? at}` : tr(at) ?? at; };
  function quizHtml(w) {
    const qs = partsOf(w.data.questions || []).flatMap(p => p.qs); let n = 0;
    const paper = partsOf(qs).map((p, k) => `${p.topic ? `<h2>${esc(`${inLang('Part', 'Phần')} ${k + 1}. ${p.topic}`)}</h2>` : ''}${p.qs.map(q => `<p><b>${++n}.</b> ${esc(q.q)}</p><ol type="A">${q.options.map(o => `<li>${esc(o)}</li>`).join('')}</ol>`).join('')}`).join('');
    const key = qs.map((q, i) => `<p>${esc(keyLine(q, i))}<br><small>${esc(srcLine(q))}</small></p>`).join('');
    return `<p>${esc(inLang('Name', 'Họ và tên'))}: ........................................</p>${paper}<br clear="all" style="page-break-before:always"><h2>${esc(inLang('Answer key', 'Đáp án'))}</h2>${key}`;
  }
  function quizLines(w) {
    const qs = partsOf(w.data.questions || []).flatMap(p => p.qs); let n = 0;
    const paper = partsOf(qs).flatMap((p, k) => [...(p.topic ? [`${inLang('Part', 'Phần')} ${k + 1}. ${p.topic}`, ''] : []), ...p.qs.flatMap(q => [`${++n}. ${q.q}`, ...q.options.map((o, j) => `   ${KEYS[j]}. ${o}`), ''])]);
    return [`${inLang('Name', 'Họ và tên')}: ........................................`, '', ...paper, '', inLang('Answer key', 'Đáp án'), ...qs.flatMap((q, i) => [keyLine(q, i), `   ${srcLine(q)}`])];
  }

  /* ═══════════════ What the results say (the Work page; New chat's Practice starts) ═══════════════ */
  /** My whole-quiz attempts, oldest first (a redo of the missed ones is a round of its own and doesn't count). */
  const wholeTries = w => (w.data?.attempts || []).filter(a => a.user === me().id && !a.retry);
  /** Topics I keep missing: every question of my latest whole try at each of my practice quizzes, by topic, weakest first.
      Only topics with a miss; the readable documents the missed questions cite are where to practise them. */
  function weakTopics() {
    const by = new Map(); let quizzes = 0;
    (D.works || []).filter(w => isPractice(w) && mine(w) && w.status === 'ready').forEach(w => {
      const a = wholeTries(w).at(-1); if (!a) return;
      quizzes++;
      attemptQs(w, a).forEach(q => {
        if (!q.topic) return;
        if (!by.has(q.topic)) by.set(q.topic, { topic: q.topic, right: 0, total: 0, docs: new Set(), from: new Set() });
        const t = by.get(q.topic);
        t.total++;
        if (isRight(q, answerOf(a, q))) t.right++; else { if (q.cite?.item) t.docs.add(q.cite.item); t.from.add(w.id); }
      });
    });
    const rows = [...by.values()].filter(t => t.right < t.total)
      .map(t => ({ topic: t.topic, right: t.right, total: t.total, missed: t.total - t.right, quizzes: t.from.size, docs: [...t.docs].filter(X.work.readable) }))
      .sort((a, b) => a.right / a.total - b.right / b.total || b.missed - a.missed);
    return { quizzes, rows };
  }
  /** For the people who teach a course: the most-missed question of each published quiz they can edit, under 60% correct. */
  function classMisses() {
    return (D.works || []).filter(w => w.kind === 'quiz' && !isPractice(w) && w.status === 'published' && X.work.canEdit(w) && w.data?.stats?.attempts).map(w => {
      const by = w.data.stats.byQuestion || [], qs = w.data.questions || [], i = by.length ? by.indexOf(Math.min(...by)) : -1;
      return i >= 0 && qs[i] && by[i] < 0.6 ? { w, q: qs[i], n: i + 1, rate: by[i] } : null;
    }).filter(Boolean).sort((a, b) => a.rate - b.rate);
  }
  X.quizReview = { weakTopics, classMisses };
  /** A quiz on its Work card (core/sketch.js thumb): the paper's first question with its first two options. */
  function quizSheet(w) {
    const q = visibleQs(w)[0]; if (!q) return {};
    return { heading: `1. ${q.q}`, lines: (q.options || []).slice(0, 2).map((o, i) => `${'ABCD'[i]}. ${o}`) };
  }
  /** The tone behind it: the template's it was set up from — a mock exam red, hard questions green, the rest amber. */
  const quizTone = w => (w.options?.format === 'exam' ? 'red' : w.options?.mix === 'hard' ? 'green' : 'amber');
  /** What a quiz waits on from me (the Work page's Continue): a paper I left halfway, a practice quiz I made but haven't
      taken, a course quiz still open for me. */
  function quizWaiting(w) {
    const n = visibleQs(w).length; if (!n) return null;
    if (isPractice(w) && mine(w) && w.status === 'ready') {
      const t = take(w);
      if (t.mode === 'taking') {
        const round = roundQs(w, t), done = round.filter(q => t.answers[q.id] != null).length, mins = minutesOf(w, t);
        const left = mins ? Math.max(1, Math.ceil((mins * 60000 - (t.elapsed || 0)) / 60000)) : 0;
        return { state: inLang('In progress', 'Đang làm dở'), detail: [`${done} of ${round.length} answered`, left ? `${left} min left` : ''].filter(Boolean), action: 'Continue', pct: round.length ? done / round.length : 0 };
      }
      if (!wholeTries(w).length) return { state: 'Not taken yet', detail: [plural(n, 'question'), formatOf(w) === 'exam' ? `Mock exam ${minutesOf(w)} min` : 'Practice'], action: 'Start' };
      return null;
    }
    if (w.status === 'published' && !X.work.canEdit(w) && !X.work.myAttempt(w) && !(w.due && w.due < Date.now())) return { state: 'To do', detail: [plural(n, 'question'), w.due ? `Due ${fmtDateTime(w.due)}` : ''].filter(Boolean), action: 'Take quiz' };
    return null;
  }

  WORK_KINDS.quiz = {
    label: 'Quiz', icon: 'check-circle', noun: 'questions', what: 'quiz', making: 'Making your quiz', quietReady: true,
    // A topic alone: the run's SEARCH step names the library document its questions are taken from (none when nothing matches).
    library: w => { const s = topicSet(w.options?.focus || w.title || ''); return s?.grounded ? [s.doc] : []; },
    // The request as the person made it (its run shows it as their message): count, difficulty, and how it's taken.
    request: w => { const o = w.options || {}; return [o.count === 'auto' ? '' : plural(o.count || 8, 'question'), MIX[o.mix], hasRecipe(w) ? (o.format === 'exam' ? `Mock exam ${o.minutes || 15} min` : 'Practice') : ''].filter(Boolean); },
    options: quizOptions, title: quizTitle, generate: generateQuiz, render: renderQuiz, actions: quizActions, summary: quizSummary, sheet: quizSheet, tone: quizTone, waiting: quizWaiting,
    cardLabel: w => (isPractice(w) ? formatLabel(w.options?.format || 'practice') : 'Quiz'),
    journey: quizJourney, panel: askPanel, isEmpty: data => !data.questions?.length,
    // The paper and its answer sheet take a wider page; a private quiz's cover and graded paper are one focused column.
    // The quiet way on to other jobs shows with the graded paper, never mid-paper.
    layout: w => (take(w).mode === 'taking' ? 'paper' : isPractice(w) ? 'focus' : ''),
    showNext: (w, ctx) => isPractice(w) && ctx.isOwner && !!X.work.myAttempt(w) && take(w).mode !== 'taking' && !qb(w).manage,
    exportHtml: quizHtml, exportLines: quizLines, ownDownload: true,
    // No answer key mid-paper.
    canDownload: (w, ctx) => take(w).mode !== 'taking' && (ctx.canEdit || isPractice(w) || !!X.work.myAttempt(w)),
    menu: (w, ctx) => (isPractice(w) && ctx.isOwner && take(w).mode !== 'taking' && !qb(w).manage ? [{ label: 'View and edit', icon: 'pencil', run: () => A['quiz-manage']({ dataset: { id: w.id } }) }] : []),
  };

  /* ═══════════════ Study guide kind ═══════════════ */
  const gb = w => ui('guide:' + w.id, {});
  /** Generic guide content for a document without a written bank — in the document's own language (an answer follows its sources). */
  function fallbackGuide(d) {
    const subject = docSubject(d), t = subject.toLowerCase(), name = stripExt(d.name);
    if (d.lang === 'vi') return {
      summary: [`<p><i>${esc(name)}</i> giới thiệu ${esc(t)}: các ý chính, những thuật ngữ được dùng và cách chúng nối với phần còn lại của học phần [1].</p>`, `<p>Phần này của học phần nói về ${esc(t)} — đó là gì, vì sao quan trọng và những thuật ngữ cần nắm để theo kịp nội dung sau [1].</p>`],
      simple: `<p>Tài liệu này giải thích ${esc(t)} và những từ bạn cần biết [1].</p>`,
      cites: [passage(d, '', 0)].filter(Boolean), terms: [[subject, 'chủ đề chính của tài liệu; định nghĩa nằm ở những trang đầu', passage(d, subject, 1)]],
      example: null, check: [`Hai ý quan trọng nhất của “${subject}” là gì?`, `${subject} liên hệ thế nào với nội dung đã học trước đó?`],
    };
    const c = passage(d, '', 0);
    return {
      summary: [`<p><i>${esc(name)}</i> introduces ${esc(t)}: the main ideas, the terms used and how they connect to the rest of the course [1].</p>`, `<p>This part of the course is about ${esc(t)} — what it is, why it matters and the terms you need to follow later material [1].</p>`],
      simple: `<p>This document explains ${esc(t)} and the words you need to know [1].</p>`,
      cites: [c].filter(Boolean), terms: [[subject, 'the main subject of this document; its definitions are on the first pages', passage(d, subject, 1)]],
      example: null, check: [`What are the two most important ideas in “${subject}”?`, `How does ${t} connect to earlier material?`],
    };
  }
  const banksFor = sources => sources.map(docById).filter(Boolean).map(d => [d, BANK.guide?.[d.id] || fallbackGuide(d)]);
  const firstSentence = html => html.replace(/<p>(.*?)<\/p>/s, (m, t) => `<p>${(t.match(/^.*?[.!?](\s*\[\d+\])?(?=\s|$)/s) || [t])[0]}</p>`);
  const KEY_BY_TITLE = { 'In one paragraph': 'summary', 'Key terms': 'terms', 'Worked example': 'example', 'Check yourself': 'check', 'What you missed': 'missed' };
  const TITLE = { summary: 'In one paragraph', terms: 'Key terms', example: 'Worked example', check: 'Check yourself', missed: 'What you missed' };
  /** Build one section from the banks. o = { v (variant), mode: short|simple, depth, from (quiz id) }. Terms and self-check
      questions also come back as `items` (the page shows them as cards and as questions with a hidden answer). */
  function buildSection(key, banks, o = {}) {
    const v = o.v || 0, short = o.mode === 'short', simple = o.mode === 'simple', quick = o.depth === 'quick';
    if (key === 'summary') {
      const parts = banks.slice(0, quick ? 2 : 3).map(([, g]) => ({ html: simple ? g.simple : g.summary[v % g.summary.length], cites: g.cites }));
      let off = 0; const cs = [];
      const text = parts.map(p => { const h = (short ? firstSentence(p.html) : p.html).replace(/\[(\d+)\]/g, (m, n) => `[${+n + off}]`); off += p.cites.length; cs.push(...p.cites); return h.replace(/<\/?p>/g, ''); }).join(' ');
      return { html: `<p>${text}</p>`, cites: cs };
    }
    if (key === 'terms') {
      // One card per term: two documents defining the same term give the first definition.
      let all = banks.flatMap(([, g]) => g.terms).filter((x, i, a) => a.findIndex(y => String(y[0]).toLowerCase() === String(x[0]).toLowerCase()) === i);
      if (!all.length) return null;
      const k = v % all.length; all = [...all.slice(k), ...all.slice(0, k)];
      const terms = all.slice(0, short ? 3 : quick ? 4 : 8), defOf = def => (simple ? def.split(/[;(—]/)[0].trim() : def);
      return { html: `<ul>${terms.map(([t, def, c], i) => `<li><b>${esc(t)}</b> — ${esc(defOf(def))}${c ? ` [${i + 1}]` : ''}</li>`).join('')}</ul>`, cites: terms.map(t => t[2]), items: terms.map(([t, def, c], i) => ({ t, d: defOf(def), n: c ? i + 1 : 0 })) };
    }
    if (key === 'example') {
      const ex = banks.map(([, g]) => g.example).filter(Boolean);
      if (!ex.length) return null;
      const e = ex[v % ex.length];
      return { html: short || simple ? firstSentence(e.html) : e.html, cites: [e.cite] };
    }
    if (key === 'check') {
      // A bank question carries its answer and source ([q, a, cite]); a generic one is just the question.
      let qs = banks.flatMap(([, g]) => g.check).map(x => (Array.isArray(x) ? { q: x[0], a: x[1], cite: x[2] } : { q: x }));
      if (!qs.length) return null;
      const k = v % qs.length; qs = [...qs.slice(k), ...qs.slice(0, k)].slice(0, short ? 3 : 5);
      const cites = []; const items = qs.map(x => { if (x.cite) cites.push(x.cite); return { q: x.q, a: x.a || '', n: x.cite ? cites.length : 0 }; });
      return { html: `<ol>${qs.map(x => `<li>${esc(x.q)}</li>`).join('')}</ol>`, cites, items };
    }
    if (key === 'missed') {
      const quiz = X.work.byId(o.from), a = quiz && X.work.myAttempt(quiz);
      const missed = a ? missedOf(quiz, a) : [];
      if (!missed.length) return null;
      const list = short ? missed.slice(0, 2) : missed;
      return { html: `<ul>${list.map((q, i) => `<li><b>${esc(q.q)}</b> The answer is “${esc(q.options[q.answer])}”.${simple ? '' : ` ${esc(q.explain || '')}`} [${i + 1}]</li>`).join('')}</ul>`, cites: list.map(q => q.cite).filter(Boolean) };
    }
    return null;
  }
  function generateGuide(ctx) {
    const banks = banksFor(ctx.sources || []), o = ctx.options || {};
    const depth = o.depth || 'full', check = o.check !== false;
    const keys = [o.from && 'missed', 'summary', 'terms', depth === 'full' && 'example', check && 'check'].filter(Boolean);
    const sections = keys.map(k => [k, buildSection(k, banks, { depth, from: o.from })]).filter(([, s]) => s).map(([k, s], i) => ({ id: 's' + (i + 1), key: k, title: TITLE[k], html: s.html, cites: s.cites, ...(s.items ? { items: s.items } : {}), v: 0 }));
    return { depth, check, sections };
  }
  function guideOptions(f) {
    f.opts.depth ??= 'full'; f.opts.check ??= true;
    const from = f.opts.from && X.work.byId(f.opts.from);
    return `${from ? `<div class="field">${alertBox('accent', 'Focused on what you missed', `Starts with the questions you got wrong in ${esc(from.title)}.`)}</div>` : ''}
      <div class="field"><span class="label">Depth</span>${seg({ value: f.opts.depth, options: [['quick', 'Quick summary'], ['full', 'Full guide']], act: 'guide-opt', data: { k: 'depth' }, label: 'Depth' })}<div class="description">${f.opts.depth === 'quick' ? 'A paragraph and the key terms.' : 'Summary, key terms and a worked example.'}</div></div>
      <div class="field">${switchRow({ title: 'Include check-yourself questions', desc: 'A few open questions to test your understanding.', on: f.opts.check, act: 'guide-opt-check' })}</div>`;
  }
  A['guide-opt'] = el => { ui('workNew').opts[el.dataset.k] = el.dataset.value; refresh(); };
  A['guide-opt-check'] = () => { const f = ui('workNew'); f.opts.check = !f.opts.check; refresh(); };
  const guideTitle = ctx => { const docs = ctxDocs(ctx); return docs.length ? `${subjectsLine(docs)} — study guide` : 'Study guide'; };
  /** Sections as written; key terms as cards (term, definition, source) and self-check questions whose answer opens on demand. */
  function sectionBody(s) {
    const cite = n => (n && s.cites?.[n - 1] ? ' ' + X.work.cite(s.cites[n - 1], n) : '');
    if (s.key === 'terms' && s.items) return `<dl class="guide-terms">${s.items.map(it => `<div class="guide-term"><dt translate="no">${esc(it.t)}</dt><dd>${esc(it.d)}${cite(it.n)}</dd></div>`).join('')}</dl>`;
    if (s.key === 'check' && s.items) return `<ol class="guide-checks">${s.items.map((it, i) => it.a
      ? `<li class="guide-check"><details><summary><span class="guide-check__n num">${i + 1}</span><span class="guide-check__q">${esc(it.q)}</span><span class="guide-check__show">Show answer</span></summary><p class="guide-check__a">${esc(it.a)}${cite(it.n)}</p></details></li>`
      : `<li class="guide-check"><div class="guide-check__plain"><span class="guide-check__n num">${i + 1}</span><span class="guide-check__q">${esc(it.q)}</span></div></li>`).join('')}</ol>`;
    return X.work.cites(s.html, s.cites);
  }
  /** A section whose every source the viewer can no longer open is left out (work.js says so once, at the top). */
  const sectionShown = s => !s.cites?.length || s.cites.some(c => !c?.item || X.work.readable(c.item));
  function renderGuide(w, ctx) {
    const secs = (w.data?.sections || []).filter(sectionShown), u = gb(w);
    if (!secs.length) return emptyState({ icon: 'book', title: 'This guide is empty', boxed: true });
    return `<article class="guide">${secs.map(s => {
      // One control per section: Rewrite ▾ (Regenerate · Shorter · Simpler), shown on hover/focus (always on touch).
      const acts = ctx.canEdit ? `<div class="guide-sec__acts">${btn('Rewrite', { v: 'ghost', size: 'sm', icon: 'sparkles', iconRight: 'chevron-down', menu: 'guide-rw', data: { id: w.id + ':' + s.id }, disabled: !!u.busy })}</div>` : '';
      const body = u.busy === s.id ? `<div class="stack gap-8" aria-busy="true"><span class="skeleton skeleton--line" style="width:92%"></span><span class="skeleton skeleton--line" style="width:85%"></span><span class="skeleton skeleton--line" style="width:60%"></span></div>` : sectionBody(s);
      return `<section class="${cx('guide-sec', 'guide-sec--' + (s.key || 'text'))}" aria-labelledby="gs-${s.id}"><div class="guide-sec__head"><h2 class="guide-sec__title" id="gs-${s.id}">${esc(s.title)}</h2>${s.mode ? chip(s.mode === 'short' ? 'Shorter' : 'Simpler', { size: 'sm' }) : ''}<span class="grow"></span>${acts}</div><div class="guide-sec__body">${body}</div></section>`;
    }).join('')}</article>`;
  }
  MENUS['guide-rw'] = el => {
    const [id, s] = el.dataset.id.split(':');
    return [{ label: 'Regenerate', icon: 'refresh', run: () => rewrite(id, s, 'regen') }, { label: 'Shorter', icon: 'sliders', run: () => rewrite(id, s, 'short') }, { label: 'Simpler', icon: 'lightbulb', run: () => rewrite(id, s, 'simple') }];
  };
  async function rewrite(id, sid, mode) {
    const w = X.work.byId(id), sec = w?.data.sections.find(s => s.id === sid); if (!sec || !X.work.canEdit(w)) return;
    const key = sec.key || KEY_BY_TITLE[sec.title]; if (!key) return;
    const u = gb(w); u.busy = sec.id; refresh();
    await sleep(800);
    const opts = { v: mode === 'regen' ? (sec.v || 0) + 1 : sec.v || 0, mode: mode === 'regen' ? null : mode, depth: w.data.depth || 'full', from: w.options?.from };
    const nu = buildSection(key, banksFor(w.sources), opts);
    u.busy = null;
    if (!nu) { refresh(); toast('Couldn’t rewrite this section from these materials.', { tone: 'danger' }); return; }
    const prev = { html: sec.html, cites: sec.cites, items: sec.items, v: sec.v, mode: sec.mode, key: sec.key };
    Object.assign(sec, { html: nu.html, cites: nu.cites, items: nu.items, v: opts.v, mode: opts.mode, key });
    X.work.save(w); refresh();
    toast(mode === 'regen' ? 'Section regenerated' : mode === 'short' ? 'Made shorter' : 'Made simpler', { action: { label: 'Undo', run: () => { Object.assign(sec, prev); X.work.save(w); refresh(); } } });
  }
  function guideActions(w, ctx) {
    // Made in New chat (no space): the quiet line under the guide offers Quiz and the other jobs instead.
    if (!w.space) return '';
    const flows = workflowsFor(ctx.sp).map(f => f.id);
    const wf = flows.includes('practice-quiz') ? ['practice-quiz', 'Practice quiz from this'] : flows.includes('quiz') && ctx.isStaff ? ['quiz', 'Make a quiz from this'] : null;
    // Downloads live in ⋯ with every other kind of work.
    return wf ? btn(wf[1], { icon: 'target', act: 'work-start', data: { workflow: wf[0], space: w.space || '', docs: w.sources.join(',') } }) : '';
  }
  const sup = (html, cs) => String(html).replace(/\[(\d+)\]/g, (m, n) => (cs[n - 1] ? `<sup>[${n}]</sup>` : ''));
  const guideHtml = w => (w.data.sections || []).map(s => `<h2>${esc(s.title)}</h2>${sup(s.html, s.cites || [])}${s.cites?.some(Boolean) ? `<p><small>${s.cites.map((c, i) => (c ? `[${i + 1}] ${esc(docById(c.item)?.name || '')}, ${esc(X.cite.where(c))} — “${esc(c.quote)}”` : '')).filter(Boolean).join('<br>')}</small></p>` : ''}`).join('');
  const toText = html => String(html).replace(/<li>/g, '\n• ').replace(/<\/(p|h\d|ul|ol)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const guideLines = w => (w.data.sections || []).flatMap(s => [s.title.toUpperCase(), ...toText(s.html.replace(/\s*\[(\d+)\]/g, ' [$1]')).split('\n').map(l => l.trim()).filter(Boolean), '']);

  WORK_KINDS.guide = {
    label: 'Study guide', icon: 'book', noun: 'study guide', making: 'Making your study guide', made: 'Wrote the study guide', isEmpty: data => !data.sections?.length,
    options: guideOptions, title: guideTitle, generate: generateGuide, render: renderGuide, actions: guideActions,
    summary: w => `${plural(w.data?.sections?.length || 0, 'section')}${w.data?.depth === 'quick' ? ' · quick summary' : ''}`,
    // On its Work card: the guide's first section — its heading and first lines.
    sheet: w => { const first = (w.data?.sections || [])[0]; return first ? { heading: first.title, lines: [X.work.textOf(first.html)] } : {}; },
    exportHtml: guideHtml, exportLines: guideLines,
  };
})();

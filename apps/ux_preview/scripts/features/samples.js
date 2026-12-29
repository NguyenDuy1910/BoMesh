'use strict';
/* Samples (docs/NEW_CHAT.md › First use, data/samples.js): finished examples of what the assistant makes, from documents
   written for them, so a person sees a real result before they have work or documents of their own. The server ships them
   (ListSamples, GetSample, ReadSampleFile: public, no workspace, no model); nothing here reads or writes a workspace.

   - New chat (`home`): nothing of one's own yet → three real results, a question answered right on its card; only samples
     tried → their own file next, with the sample's settings; own work → New chat as it is, with a quiet "See samples".
   - Empty member screens (`empty`): what the feature gives, one or two results, "Try a sample" and the own-file action.
   - `/samples` (every sample, by kind: a picture of the result in its kind's colour) and `/samples/:sample` (the result beside its document, the cited passage marked and
     following the question or citation in focus; on a small screen the document is a bottom sheet).
   - "Use my file": the file first (one press), then the sign-in gate, then New chat in the sample's mode with the file
     attached and the prompt ready to send. "Make it again": the document is copied to My files and the prompt sent.
     "Edit" (quiz, report): a private copy, opened in Work.
   What someone tried, their score and whether they hid the samples is kept per person on this device.
   Prefix: smp-. Exports X.samples. */
(() => {
  DATA_KEYS.push('sampleState');
  const L = (en, vi) => inLang(en, vi);
  const KEYS = 'ABCD';
  const KINDS = [['quiz', () => L('Practice', 'Luyện tập')], ['answer', () => L('Ask', 'Hỏi')], ['report', () => L('Report', 'Báo cáo')]];
  const kindLabel = k => KINDS.find(x => x[0] === k)[1]();
  const LEVEL = { EASY: () => L('easy', 'mức dễ'), BALANCED: () => L('balanced', 'mức vừa'), HARD: () => L('hard', 'mức khó') };
  const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
  const all = () => D.samples || [];
  const byId = id => all().find(s => s.id === id);
  const href = s => '/samples/' + s.id;

  /* ═══════════════ What this person did with them (this device) ═══════════════ */
  const who = () => me().id;
  const state = () => ((D.sampleState ??= {})[who()] ??= { tried: {}, hidden: false });
  const latest = () => Object.entries(state().tried).sort((a, b) => b[1].at - a[1].at).map(([id, t]) => ({ s: byId(id), ...t })).filter(x => x.s)[0];
  const markTried = (id, score) => { const t = state().tried; t[id] = { ...t[id], at: Date.now(), ...(score ? { score } : {}) }; persist(); };
  /** Signed in over a visitor's page: what they tried goes with them. */
  function adopt() {
    const v = D.sampleState?.['signed-out']; if (!S.signedIn || !v) return;
    const mine = state(); mine.tried = { ...v.tried, ...mine.tried }; mine.hidden ||= v.hidden; delete D.sampleState['signed-out']; persist();
  }

  /* ═══════════════ Does the person have anything of their own? ═══════════════ */
  /** Any conversation, work or file of theirs (the forced Empty state stands for a brand-new account). */
  const hasOwn = () => !isVisitor() && S.pageState !== 'empty' && (myConvs().some(c => c.messages?.length) || (D.works || []).some(w => w.owner === me().id) || D.docs.some(d => d.owner === me().id && !d.archived));
  /** Any document they may open in this workspace. */
  const hasKnowledge = () => S.pageState !== 'empty' && sharedPool().length > 0;
  /** 'new': nothing yet · 'tried': only samples · 'own': their own work. Taken when New chat opens, so a card just answered
      stays where it is. */
  const stage = here => (here ? 'own' : latest() ? 'tried' : 'new');

  /* ═══════════════ Cards ═══════════════ */
  const tag = () => chip(L('Sample', 'Mẫu'), { size: 'sm' });
  const own = s => `<span translate="no">${esc(s)}</span>`;
  const head = s => `<div class="smp-card__head"><span>${esc(kindLabel(s.kind))}</span>${tag()}</div>`;
  const openLink = (s, label) => `<a class="smp-open" href="#${href(s)}" aria-label="${esc(`${label}: ${s.title}`)}">${esc(label)}</a>`;
  const pickOf = s => ui('smpPick', {})[s.id];
  const feedback = (q, pick) => {
    const ok = pick === q.answer;
    return `<div class="${cx('smp-why', ok && 'is-right')}" role="status"><p class="smp-why__title">${ok ? L('That’s right', 'Đúng rồi') : L(`Not quite. The answer is ${KEYS[q.answer]}.`, `Chưa đúng. Đáp án là ${KEYS[q.answer]}.`)}</p><p translate="no">${esc(q.explain)}</p><p class="smp-why__at" translate="no">${esc(q.cite.where)}</p></div>`;
  };
  /** The question of a quiz, answered right here: one press shows right or wrong, why, and where it says so. */
  function tryCard(s) {
    const q = s.questions[0], pick = pickOf(s), done = pick != null;
    const opt = (o, i) => `<button type="button" class="${cx('smp-opt', done && (i === q.answer ? 'is-right' : i === pick && 'is-wrong'))}" ${done ? 'aria-disabled="true"' : `data-act="smp-pick" data-id="${s.id}" data-i="${i}"`}><span class="smp-opt__key">${done && i === q.answer ? ic('check', 'i-sm') : done && i === pick ? ic('x', 'i-sm') : KEYS[i]}</span><span class="smp-opt__text" translate="no">${esc(o)}</span></button>`;
    return `<article class="smp-card smp-card--try">${head(s)}<h3 class="smp-card__title" translate="no" id="smp-q">${esc(q.q)}</h3>
      <div class="smp-opts" role="group" aria-labelledby="smp-q">${q.options.map(opt).join('')}</div>
      ${done ? feedback(q, pick) : ''}
      <div class="smp-card__foot"><span>${esc(L(`Question 1 of ${s.questions.length}, from `, `Câu 1/${s.questions.length}, từ `))}${own(s.source.name)}</span>${openLink(s, L('Take it all', 'Làm cả đề'))}</div></article>`;
  }
  const answerCard = s => `<article class="smp-card">${head(s)}<h3 class="smp-card__title" translate="no">${esc(s.preview.prompt)}</h3><p class="smp-card__text" translate="no">${esc(s.preview.text)} <span class="cite cite--static" aria-hidden="true">1</span></p><div class="smp-card__foot">${own(`${s.source.name}, ${s.preview.location}`)}${openLink(s, L('Open', 'Mở'))}</div></article>`;
  const sheet = s => `<span class="smp-sheet" aria-hidden="true" translate="no"><b>${esc(s.title)}</b>${s.preview.text.split('\n').map(x => `<span>${esc(x)}</span>`).join('')}</span>`;
  const reportCard = s => `<article class="smp-card">${head(s)}<div class="smp-report">${sheet(s)}<div class="smp-report__body"><h3 class="smp-card__title" translate="no">${esc(s.title)}</h3><p class="smp-card__text smp-card__text--muted" translate="no">${esc(s.desc)}</p><div class="smp-card__foot"><span>Word, PDF</span>${openLink(s, L('Open', 'Mở'))}</div></div></div></article>`;
  const quizCard = s => `<article class="smp-card">${head(s)}<h3 class="smp-card__title" translate="no">${esc(s.title)}</h3><p class="smp-card__text smp-card__text--muted">${esc(setup(s))}</p><div class="smp-card__foot">${own(s.source.name)}${openLink(s, L('Take it', 'Làm thử'))}</div></article>`;
  const card = s => (s.kind === 'answer' ? answerCard : s.kind === 'report' ? reportCard : quizCard)(s);

  /* ═══════════════ A sample as a picture (/samples) ═══════════════ */
  /** One colour per kind, as Work and the quick starts wear them; a timed quiz is an exam. */
  const toneOf = s => (s.kind === 'answer' ? 'teal' : s.kind === 'report' ? 'blue' : s.outline.minutes ? 'purple' : 'amber');
  const lines = (widths, cited = []) => widths.map((w, i) => `<i style="width:${w}%"${cited.includes(i) ? ' class="is-cited"' : ''}></i>`).join('');
  /** The result itself, cropped: a quiz's first question, an answer over the page it comes from, a report's first pages. */
  function scene(s) {
    if (s.kind === 'quiz') {
      const q = s.questions[0], m = s.outline.minutes;
      return `<div class="smp-slip smp-slip--quiz"><div class="smp-slip__top"><span class="smp-slip__steps">${s.questions.map(() => '<i></i>').join('')}</span>${m ? `<span class="smp-slip__time">${m}:00</span>` : ''}</div><p class="smp-slip__q">${esc(q.q)}</p>${q.options.slice(0, 2).map((o, i) => `<div class="smp-slip__opt"><b>${KEYS[i]}</b><span>${esc(o)}</span></div>`).join('')}</div>`;
    }
    if (s.kind === 'answer') return `<div class="smp-leaf smp-leaf--source">${esc(cap(s.preview.location))}${lines([100, 100, 100, 100, 100, 100, 100, 100], [2, 3, 4])}</div><div class="smp-slip smp-slip--answer"><p>${esc(s.preview.text)}</p></div>`;
    return `<div class="smp-pages"><div class="smp-leaf">${s.preview.text.split('\n').map((x, i) => `<span class="smp-leaf__line"><b>${i + 1}</b><span>${esc(x)}</span></span>`).join('')}${lines([92, 100, 78])}</div><div class="smp-leaf smp-leaf--cover"><i style="width:54%"></i><b>${esc(s.title)}</b><i style="width:40%"></i><i style="width:48%"></i></div><div class="smp-leaf">${lines([60, 100, 94])}<div class="smp-leaf__table">${'<i></i>'.repeat(12)}</div>${lines([100, 82])}</div></div>`;
  }
  const facts = s => (s.kind === 'quiz' ? setup(s) : s.kind === 'answer' ? `${s.source.name}, ${s.preview.location}` : L(`${s.report.pages.length} pages, Word and PDF`, `${s.report.pages.length} trang, Word và PDF`));
  const tile = s => `<article class="smp-tile" style="--tone:var(--tone-${toneOf(s) === 'purple' ? 'violet' : toneOf(s)});--tone-bg:var(--tone-${toneOf(s)}-bg);--tone-fg:var(--tone-${toneOf(s)}-fg)"><div class="smp-cover" aria-hidden="true" translate="no">${scene(s)}</div><div class="smp-tile__body"><h3 class="smp-tile__title" translate="no"><a href="#${href(s)}">${esc(s.kind === 'answer' ? s.preview.prompt : s.title)}</a></h3><p class="smp-tile__facts">${esc(facts(s))}</p></div></article>`;
  /** How a sample was set up: "5 questions, easy", "15 questions, balanced, 30 minutes". */
  const setup = s => (s.kind === 'quiz' ? [L(`${s.questions.length} questions`, `${s.questions.length} câu`), LEVEL[s.outline.difficulty](), s.outline.minutes && L(`${s.outline.minutes} minutes`, `${s.outline.minutes} phút`)].filter(Boolean).join(', ') : '');
  A['smp-pick'] = el => {
    const s = byId(el.dataset.id), i = +el.dataset.i; ui('smpPick', {})[s.id] = i; refresh();
    requestAnimationFrame(() => $('.smp-card--try .smp-open')?.focus({ preventScroll: true }));
  };

  /* ═══════════════ New chat ═══════════════ */
  const ownFile = (label, o = {}) => btn(label, { v: 'ghost', size: 'sm', act: 'smp-own', ...o });
  const hideBtn = () => btn(L('Hide', 'Ẩn'), { v: 'ghost', size: 'sm', muted: true, act: 'smp-hide' });
  const entry = () => `<p class="smp-entry">${state().hidden ? linkBtn(L('See samples', 'Xem mẫu'), { act: 'smp-show' }) : `<a class="link-button" href="#/samples">${esc(L('See samples', 'Xem mẫu'))}</a>`}</p>`;
  /** Under New chat's composer: { html, quiet: the page keeps its own starters }. `mode` null: the default mode. */
  function home(mode, isDefault) {
    const list = all(), u = ui('smpHome', {});
    // Their own work, and something this mode can start from: its quick starts, or documents its example questions are about.
    const here = hasOwn() && (hasKnowledge() || !!(mode && X.chatModes?.templatesOf(mode).length));
    if (u.path !== S.arrivedAt + who()) { u.path = S.arrivedAt + who(); u.stage = stage(here); }
    const st = here ? 'own' : u.stage === 'own' ? stage(here) : u.stage;
    if (!list.length) return { html: '', stage: 'own' };
    if (st !== 'own' && !state().hidden && pageLoading()) return { stage: st, html: skeleton() };
    if (st === 'own' || state().hidden) return { html: entry(), stage: st, hidden: st !== 'own' };
    if (!isDefault) {
      const mine = list.filter(s => s.mode === mode?.key).slice(0, 4);
      return { stage: st, html: mine.length ? section(mine, mine.length === 3 ? 'smp-grid--three' : 'smp-grid--even') : '' };
    }
    if (st === 'new') {
      const [a, q, r] = ['answer', 'quiz', 'report'].map(k => list.find(s => s.featured && s.kind === k));
      return { stage: st, html: section([q && tryCard(q), a && card(a), r && card(r)].filter(Boolean)) };
    }
    const last = latest(), rest = list.filter(s => s.featured && s.id !== last.s.id).concat(list.filter(s => !s.featured && s.id !== last.s.id)).slice(0, 2);
    return { stage: st, html: nextCard(last) + section(rest, 'smp-grid--even', L('More samples', 'Mẫu khác'), hideBtn()) };
  }
  /** While the samples are read: their heading, and cards of their size. */
  const skeleton = () => `<section class="smp-home" aria-busy="true" aria-label="${esc(L('Samples', 'Mẫu'))}"><div class="smp-home__head"><h2 class="smp-home__title">${esc(L('Try it with a sample document', 'Xem thử với tài liệu mẫu'))}</h2></div><div class="smp-grid"><span class="skeleton smp-card smp-card--try smp-skel"></span><span class="skeleton smp-card smp-skel"></span><span class="skeleton smp-card smp-skel"></span></div></section>`;
  const section = (items, cls = '', title = L('Try it with a sample document', 'Xem thử với tài liệu mẫu'), acts = ownFile(L('Use my own document', 'Dùng tài liệu của tôi')) + hideBtn()) =>
    `<section class="${cx('smp-home', arrival())}" id="home-samples" aria-labelledby="smp-h"><div class="smp-home__head"><h2 class="smp-home__title" id="smp-h">${esc(title)}</h2><div class="smp-home__acts">${acts}</div></div><div class="${cx('smp-grid', cls)}">${items.map(x => (typeof x === 'string' ? x : card(x))).join('')}</div></section>`;
  /** Only samples tried: the same thing from their own file, the sample's settings kept. */
  function nextCard({ s, score }) {
    const [title, desc, again] = s.kind === 'quiz'
      ? [L('Make a quiz like that from your document', 'Tạo đề như vậy từ tài liệu của bạn'), `${score ? L(`You got ${score.right} of ${score.total} on the sample.`, `Bạn vừa làm đề mẫu, đúng ${score.right}/${score.total} câu.`) : L('You just looked at the sample quiz.', 'Bạn vừa xem đề mẫu.')} ${L(`Same setup: ${setup(s)}.`, `Giữ nguyên cấu hình: ${setup(s)}.`)}`, L('See the sample again', 'Xem lại đề mẫu')]
      : s.kind === 'report'
        ? [L('Write a report like that from your document', 'Viết báo cáo như vậy từ tài liệu của bạn'), L('You just read the sample report. Your file keeps the same kind of report.', 'Bạn vừa xem báo cáo mẫu. Tệp của bạn được viết theo cùng loại báo cáo.'), L('See the sample again', 'Xem lại báo cáo mẫu')]
        : [L('Ask that about your own document', 'Hỏi như vậy trên tài liệu của bạn'), L('You just read the sample answer. Answers from your file also show the page they come from.', 'Bạn vừa xem câu trả lời mẫu. Câu trả lời từ tệp của bạn cũng ghi rõ lấy từ trang nào.'), L('See the sample again', 'Xem lại mẫu')];
    return `<section class="${cx('smp-next', arrival())}" id="home-samples" aria-labelledby="smp-next-h"><div class="smp-next__text"><h2 class="smp-next__title" id="smp-next-h">${esc(title)}</h2><p class="smp-next__desc">${esc(desc)}</p></div><div class="smp-next__acts">${btn(again, { v: 'tertiary', href: href(s) })}${btn(L('Choose a file', 'Chọn tệp'), { v: 'primary', act: 'smp-own', data: { id: s.id } })}</div></section>`;
  }
  A['smp-hide'] = () => { state().hidden = true; persist(); refresh(); toast(L('Samples hidden', 'Đã ẩn mẫu'), { action: { label: 'Undo', run: A['smp-show'] } }); };
  A['smp-show'] = () => { state().hidden = false; persist(); refresh(); };

  /* ═══════════════ Using one: my file · again · a copy to change ═══════════════ */
  /** The file first (a file picker needs the press that asked for it), then the account, then New chat with both. */
  A['smp-own'] = el => {
    const s = byId(el.dataset.id || ''), pick = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
    pick.onchange = () => { const files = [...pick.files].map(f => ({ name: f.name, size: f.size })); if (files.length) requireMember('file', () => useFiles(s, files)); };
    pick.click();
  };
  function useFiles(s, files) {
    adopt();
    const m = s ? s.mode : X.chatModes.current(), c = X.chat.composer('new');
    if (s) c.draft = s.ownPrompt;
    goThen(X.chatModes.href(m), () => { X.chatFiles.addFiles(files, 'new'); refresh(); X.chat.focusComposer(); });
  }
  /** The sample's document, copied to the caller's My files (CopySample; the copy they still have is used again). */
  function copySource(s) {
    const kb = D.kbs.find(k => k.personal && k.ownerId === me().id) || X.chat.mineKb(), had = D.docs.find(d => d.sample === s.id && d.owner === me().id && !d.archived);
    if (had) return had;
    const d = { id: uid('d'), kb: kb?.id, name: s.source.name + '.pdf', type: 'pdf', owner: me().id, sample: s.id, pages: s.doc.length, size: 180e3, updated: Date.now(), status: 'ready', stage: 'published' };
    D.docs.unshift(d); return d;
  }
  /** What a quick start sends for a template: the sample made with it, else one whose document fits it; `own` is the same
      request for the person's own file. */
  function startOf(key, title) {
    const s = all().find(x => x.template === key) || all().find(x => x.starts?.some(t => t.template === key)); if (!s) return null;
    const own = s.kind === 'quiz' ? L(`Make a quiz from the attached file: ${setup(s)}.`, `Tạo đề ${setup(s)}, từ tệp đính kèm.`) : L(`Write a ${title.toLowerCase()} from the attached file.`, `Viết ${title.toLowerCase()} từ tệp đính kèm.`);
    return { sample: s.id, name: s.source.name + '.pdf', own, prompt: s.template === key ? s.prompt : s.starts.find(t => t.template === key).prompt };
  }
  A['smp-again'] = el => { const s = byId(el.dataset.id); requireMember('sample', () => { adopt(); const d = copySource(s); X.chat.start(s.prompt, { mode: X.chatModes.isDefault(s.mode) ? '' : s.mode, files: [{ name: d.name, type: 'pdf', kind: 'ref', doc: d.id }] }); }); };
  A['smp-edit'] = el => {
    const s = byId(el.dataset.id);
    requireMember('sample', () => {
      adopt(); const d = copySource(s);
      let w = (D.works ??= []).find(x => x.sample === s.id && x.owner === me().id);
      if (!w) {
        const quiz = s.kind === 'quiz', data = quiz ? { questions: clone(s.questions).map(q => ({ ...q, cite: null })), attempts: [] } : { html: s.report.html };
        w = { id: uid('w'), sample: s.id, kind: quiz ? 'quiz' : 'draft', workflow: quiz ? 'practice-quiz' : 'draft', title: s.title, owner: me().id, space: null, sources: [d.id], options: {}, status: quiz ? 'ready' : 'draft', created: Date.now(), updated: Date.now(), data };
        D.works.unshift(w);
      }
      persist(); go('/work/' + w.id);
    });
  };
  MENUS['smp-more'] = el => { const s = byId(el.dataset.id); return [
    { label: L('Make it again', 'Tạo lại'), icon: 'refresh', run: () => A['smp-again'](el) },
    s.kind !== 'answer' && { label: L('Edit a copy', 'Chỉnh sửa'), icon: 'pencil', run: () => A['smp-edit'](el) },
    ...(s.kind === 'report' ? downloads(s) : []),
  ].filter(Boolean); };
  const downloads = s => [{ label: L('Download PDF', 'Tải PDF'), icon: 'download', run: () => savePdf(withExt(s.title, '.pdf'), s.title, s.report.lines) }, { label: L('Download Word', 'Tải Word'), icon: 'download', run: () => saveWord(withExt(s.title, '.doc'), s.title, s.report.html) }];
  MENUS['smp-download'] = el => downloads(byId(el.dataset.id));

  /* ═══════════════ The document beside the result ═══════════════ */
  /** What the page looks at: `cite` the passage in focus (null: none yet). */
  const view = () => ui('smpView', { id: '', cite: null });
  /** The passages of a sample, in the order they are read. */
  const citesOf = s => (s.kind === 'quiz' ? s.questions.map(q => q.cite) : s.kind === 'answer' ? s.answer.cites : s.report.cites);
  function pageHtml(s, blocks, n, cites, focus) {
    const text = x => { let out = esc(x); cites.forEach((c, i) => { const q = esc(c.quote); if (c.page === n && out.includes(q)) out = out.replace(q, `<mark class="${cx('evidence', i === focus && 'is-focus')}">${q}</mark>`); }); return out; };
    const body = blocks.map(([t, x]) => (t === 'table' ? `<table>${x.map(r => `<tr>${r.map(c => `<td>${text(c)}</td>`).join('')}</tr>`).join('')}</table>` : t === 'li' ? `<ul><li>${text(x)}</li></ul>` : `<${t}>${text(x)}</${t}>`)).join('').replace(/<\/ul><ul>/g, '');
    return `<article class="doc-page doc-page--pdf" data-page="${n}" translate="no">${body}</article>`;
  }
  function sourcePane(s) {
    const v = view(), cites = citesOf(s), i = v.cite, c = i == null ? null : cites[i];
    // A quiz marks only what has been answered: the passage would give the answer away.
    const shown = s.kind === 'quiz' ? cites.map((x, k) => (k === i ? x : { ...x, page: 0 })) : cites;
    const at = c ? L(`Page ${c.page} of ${s.doc.length}`, `Trang ${c.page}/${s.doc.length}`) : L(plural(s.doc.length, 'page'), `${s.doc.length} trang`);
    const steps = s.kind !== 'quiz' && cites.length > 1 ? `<div class="smp-source__steps" role="group" aria-label="${esc(L('Cited passages', 'Các đoạn được trích'))}">${iconBtn('chevron-left', L('Previous passage', 'Đoạn trước'), { size: 'sm', act: 'smp-step', data: { d: -1 }, disabled: !i })}<span class="num">${(i ?? 0) + 1}/${cites.length}</span>${iconBtn('chevron-right', L('Next passage', 'Đoạn sau'), { size: 'sm', act: 'smp-step', data: { d: 1 }, disabled: i === cites.length - 1 })}</div>` : '';
    return `<section class="smp-source" aria-label="${esc(L('Source document', 'Tài liệu nguồn'))}"><header class="smp-source__head"><h2 class="smp-source__name" translate="no">${esc(s.source.name)}</h2>${steps}<span class="smp-source__at num">${esc(at)}</span></header>
      ${s.kind === 'quiz' && i == null ? `<p class="smp-source__hint">${esc(L('Answer the question and the passage it comes from is marked here.', 'Trả lời xong, đoạn chứa đáp án được đánh dấu tại đây.'))}</p>` : ''}
      <div class="smp-source__scroll" data-keep-scroll>${s.doc.map((b, k) => pageHtml(s, b, k + 1, shown, i)).join('')}</div></section>`;
  }
  /** Brings the passage in focus into view in the document (beside the result, or in the open sheet). */
  function reveal() { requestAnimationFrame(() => $$('.smp-source__scroll').forEach(sc => { const m = $('mark.is-focus', sc) || (view().cite == null ? null : $(`[data-page="${citesOf(byId(view().id))[view().cite].page}"]`, sc)); if (m) sc.scrollTo({ top: sc.scrollTop + m.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); })); }
  function focusCite(i, { sheet: open = true } = {}) {
    view().cite = i; refresh();
    if (open && !$('.smp-panes > .smp-source')?.offsetParent) A['smp-source']();
    reveal();
  }
  A['smp-cite'] = el => focusCite(+el.dataset.i);
  A['smp-step'] = el => { focusCite(Math.max(0, (view().cite ?? 0) + +el.dataset.d), { sheet: false }); if (S.drawer || S.modal) refreshLayer(); };
  A['smp-source'] = () => openDrawer('smp-source', { id: view().id });
  DR['smp-source'] = p => ({ title: L('Source document', 'Tài liệu nguồn'), cls: 'smp-source-sheet', body: sourcePane(byId(p.id)) });

  /* ═══════════════ /samples/:sample ═══════════════ */
  function answerHtml(s) {
    const n = view().cite;
    const cite = k => `<button type="button" class="${cx('cite cite--go', k - 1 === n && 'is-current')}" data-act="smp-cite" data-i="${k - 1}" aria-label="${esc(L(`Source ${k}: ${s.answer.cites[k - 1].where}`, `Nguồn ${k}: ${s.answer.cites[k - 1].where}`))}">${k}</button>`;
    return `<div class="chat-thread"><div class="chat-msg chat-msg--user"><div class="chat-user"><div class="chat-bubble">${esc(s.preview.prompt)}</div></div></div>
      <div class="chat-msg chat-msg--ai"><div class="chat-answer">${X.chat.textHtml(s.answer.text, { cite })}</div><div class="chat-sources" role="list" aria-label="Sources">${s.answer.cites.map((c, i) => `<button type="button" class="chat-source" data-act="smp-cite" data-i="${i}"><span class="chat-source__n">${i + 1}</span><span class="truncate" translate="no">${esc(c.where)}</span></button>`).join('')}</div></div></div>`;
  }
  const reportHtml = s => `<div class="smp-doc">${s.report.pages.map(h => `<article class="doc-page doc-page--pdf" translate="no">${h}</article>`).join('')}</div>`;
  /** The quiz as Practice, on this page (features/work-learning.js `X.quiz.shared`): scored here, nothing sent or kept. */
  function quizHtml(s) {
    const pick = pickOf(s), u = view();
    return X.quiz.shared('smp:' + s.id, s.questions, {
      first: u.first === undefined && pick != null ? pick : null,
      onAt: i => { if (u.cite !== i) { u.cite = i; setTimeout(() => { refresh(); setTimeout(reveal, 60); }); } },
      onScore: (right, total) => markTried(s.id, { right, total }),
    });
  }
  P.sample = ({ params }) => {
    const s = byId(params.id), v = view();
    if (!s) return `<div class="page">${emptyState({ icon: 'file-text', title: L('This sample isn’t available', 'Không có mẫu này'), desc: L('It may have been replaced by another one.', 'Có thể mẫu đã được thay bằng mẫu khác.'), actions: btn(L('See all samples', 'Xem tất cả mẫu'), { v: 'primary', href: '/samples' }), boxed: true })}</div>`;
    if (v.id !== s.id) { Object.assign(v, { id: s.id, cite: s.kind === 'quiz' ? null : 0, first: undefined }); markTried(s.id); }
    pageHeader({ title: s.title, inPage: true });
    if (S.pageState === 'error') return `<div class="page">${errorState({})}</div>`;
    const more = s.kind === 'answer' ? '' : btn(L('Edit a copy', 'Chỉnh sửa'), { v: 'tertiary', act: 'smp-edit', data: { id: s.id }, cls: 'smp-wide' });
    const down = s.kind === 'report' ? btn(L('Download', 'Tải xuống'), { v: 'tertiary', icon: 'download', menu: 'smp-download', data: { id: s.id }, cls: 'smp-wide' }) : '';
    const acts = `${btn(L('Source document', 'Tài liệu nguồn'), { v: 'tertiary', icon: 'file-text', act: 'smp-source', cls: 'smp-show-source' })}${down}${more}${btn(L('Make it again', 'Tạo lại'), { v: 'tertiary', act: 'smp-again', data: { id: s.id }, cls: 'smp-wide' })}${btn(L('Use my file', 'Làm với tệp của tôi'), { v: 'primary', act: 'smp-own', data: { id: s.id } })}${iconBtn('more', L('More', 'Thêm'), { menu: 'smp-more', data: { id: s.id }, cls: 'smp-narrow' })}`;
    const body = pageLoading() ? `<div aria-busy="true">${skelRows(5)}</div>` : s.kind === 'quiz' ? quizHtml(s) : s.kind === 'answer' ? answerHtml(s) : reportHtml(s);
    return `<div class="smp-page"><header class="smp-head"><a class="smp-back" href="#/chat">${ic('chevron-left', 'i-sm')}${esc(L('Home', 'Trang chủ'))}</a><div class="smp-head__title"><h1 translate="no">${esc(s.title)}</h1>${tag()}</div><div class="smp-head__acts">${acts}</div></header>
      <div class="smp-panes"><div class="${cx('smp-result', 'smp-result--' + s.kind)}" id="work-scroll" data-keep-scroll><div class="smp-result__in">${body}</div></div>${sourcePane(s)}</div></div>`;
  };
  AFTER.sample = ({ changed }) => { if (changed) reveal(); };

  /* ═══════════════ /samples ═══════════════ */
  P.samples = () => {
    pageHeader({ title: L('Samples', 'Mẫu'), actions: btn(L('Use my own document', 'Dùng tài liệu của tôi'), { v: 'primary', size: 'sm', act: 'smp-own' }) });
    return `<div class="page">${gate({
      loading: () => `<div class="smp-tiles" aria-busy="true">${'<div class="smp-tile"><span class="skeleton smp-tile__skel"></span><span class="skeleton"></span></div>'.repeat(6)}</div>`,
      empty: () => emptyState({ icon: 'file-text', title: L('No samples here', 'Chưa có mẫu nào'), desc: L('Start with your own document in New chat.', 'Bạn có thể bắt đầu với tài liệu của mình trong Trò chuyện mới.'), actions: btn('New chat', { v: 'primary', act: 'chat-new' }), boxed: true }),
      ok: () => `<div class="smp-kinds">${KINDS.map(([k]) => { const items = all().filter(s => s.kind === k); return items.length ? `<section class="section" aria-labelledby="smp-k-${k}"><div class="section__header"><h2 class="section__title" id="smp-k-${k}">${esc(kindLabel(k))}</h2></div><div class="${cx('smp-tiles', items.length === 2 && 'smp-tiles--wide')}">${items.map(tile).join('')}</div></section>` : ''; }).join('')}</div>`,
    })}</div>`;
  };

  /* ═══════════════ An empty member screen ═══════════════ */
  /** What the feature gives, one or two real results, then "Try a sample" and the own-file action. `ids`: the samples shown.
      `lead`: the screen's own action comes first (there is something of the workspace's to open). */
  function empty({ icon, title, desc, ids = [], action = '', ownFirst = false }) {
    const list = ids.map(byId).filter(Boolean), first = list[0];
    const tryIt = first ? btn(L('Try a sample', 'Thử với mẫu'), { v: ownFirst ? 'secondary' : 'primary', href: href(first) }) : '';
    return `<section class="smp-empty">${emptyState({ icon, title, desc, actions: ownFirst ? action + tryIt : tryIt + action })}${list.length ? `<div class="smp-empty__samples">${list.map(s => card(s)).join('')}</div>` : ''}</section>`;
  }
  X.samples = { all, byId, startOf, copySource, home, empty, hasOwn, hasKnowledge, adopt, show: () => { state().hidden = false; persist(); go('/samples'); }, ownFile: (label, o) => btn(label, { act: 'smp-own', ...o }) };
})();

/* Learning community — the Learning template's experience (docs/COMMUNITY.md). Admin provides knowledge, AI organizes the
   learning experience, members learn, practise and contribute. Every community gets the same page and the same unit; only
   the content (the documents and what the assistant organized from them) and the available actions differ.
   - Home (/space/:id): three sections only — Continue learning (one recommendation from the member's own activity),
     Learning content (the units, where they come from, the member's own state) and Learn together (a few contributions
     worth reading). While the assistant prepares the community, setup replaces them (features/space-learning-setup.js).
   - A unit (/space/:id?unit=…[&step=understand|practice|review][&q=n]): Understand (key ideas, each cited; worked examples
     only when a source has them; the sources in reading order; what members shared about it) → Practice (one question at a
     time: attempt before the answer, hint on request, original vs AI-generated said on every question) → Review (what the
     member did, what to look at again, one next step). Completion is never mastery: the record says what was done.
   - Progress is the member's own and never aggregated: sp.progress[userId] { last, units: { [unitId]: { opened, seen,
     understood, attempts: { [practiceId]: { result, hint, at, tries } } } } }.
   - "New" and "Updated" marks are personal: changes since the member last opened the unit (knowledge updates add items
     with addedAt; the unit gets updatedAt).
   Data: sp.learning { basis, organizedAt, reviewed, findings, units, more, setup, changes } (data/communities.js header).
   Exports: X.learnHome(sp, ctx), X.learnUnit(sp, ctx), X.learnView(sp), X.learnUnitTitle(sp, id), X.learnAnswer(sp, unitId, r),
   X.learnStarters(sp, unitId), X.learnPostsFor(sp, unitId). Prefix: ln-. */
(() => {
  'use strict';
  const H = () => X.sp;
  const isMember = sp => !!spaceRole(sp) || canManageSpace(sp);
  const href = (sp, q = {}) => { const s = new URLSearchParams(q).toString(); return `/space/${sp.id}${s ? '?' + s : ''}`; };
  const unitHref = (sp, u, q = {}) => href(sp, { unit: u.id, ...q });
  const relLow = ts => rel(ts).replace(/^(Just now|Yesterday|Vừa xong|Hôm qua)$/, m => m.toLowerCase());
  const minutes = m => (!m ? '' : m >= 60 ? inLang(`About ${Math.round(m / 30) / 2} h`, `Khoảng ${String(Math.round(m / 30) / 2).replace('.', ',')} giờ`) : inLang(`About ${m} min`, `Khoảng ${m} phút`));
  const metaLine = (parts, cls = '') => `<span class="${cx('ln-meta', cls)}">${parts.filter(Boolean).map(x => `<span>${x}</span>`).join('')}</span>`;
  const cite1 = c => [{ n: 1, item: c.item, highlights: c.page ? [{ pageNumber: c.page }] : [], quote: c.quote || '' }];
  const short = (s, n = 90) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
  const norm = s => String(s || '').toLowerCase().normalize('NFC').replace(/[\s.,;:]+/g, '');

  /* ═══════════════ Model ═══════════════ */
  /** The community's learning structure: the stored one (none to show when setup found too little), else one organized now
      from the documents' classification (a space the template met with documents but no stored structure). */
  const learningOf = sp => (sp.learning ? (sp.learning.units?.length ? sp.learning : null) : X.lnDerived?.(sp) || null);
  /** What the caller sees: units, sources, key ideas, examples and questions limited to documents they can open now; units
      left without a readable source, and units the organisers hid, aren't shown (organisers see hidden ones, marked). */
  function view(sp) {
    const L = learningOf(sp); if (!L?.units?.length) return null;
    const docs = X.spaceDocs(sp), ids = new Set(docs.map(d => d.id)), ok = id => ids.has(id), staff = canManageSpace(sp);
    const units = L.units.filter(u => staff || !u.hidden).map(u => {
      const more = L.more?.[u.id] ? u.more || [] : [];
      return { ...u, docs: u.docs.filter(x => ok(x.doc)), points: u.points.map((p, k) => ({ ...p, k })).filter(p => ok(p.cite.item)),
        examples: (u.examples || []).filter(e => ok(e.cite.item)),
        ...(u.lesson ? { lesson: u.lesson.filter(c => ok(c.source.item)) } : {}),
        practice: [...u.practice, ...more].filter(q => (!q.from || ok(q.from.doc)) && (!q.basis || ok(q.basis.doc))),
        canMore: !L.more?.[u.id] && !!(u.more || []).length && !L.auto };
    }).filter(u => u.docs.length);
    return units.length ? { ...L, units, docs } : null;
  }
  X.learnView = view;
  X.learnUnitTitle = (sp, id) => learningOf(sp)?.units.find(u => u.id === id)?.title || '';

  const prog = sp => sp.progress?.[me().id] || { units: {} };
  const progW = sp => { const p = ((sp.progress ??= {})[me().id] ??= { units: {} }); p.units ??= {}; return p; };
  const upOf = (sp, u) => (isMember(sp) && prog(sp).units?.[u.id]) || null;
  const upW = (sp, u) => { const x = (progW(sp).units[u.id] ??= {}); x.attempts ??= {}; return x; };
  const WRONG = ['incorrect', 'missed'];
  /** The member's evidence in a unit: what they tried and how it went. Opening or reading is never counted as understanding. */
  function evidence(sp, u) {
    const p = upOf(sp, u), at = p?.attempts || {};
    const tried = u.practice.filter(q => at[q.id]);
    const of = r => tried.filter(q => r.includes(at[q.id].result));
    const wrong = of(WRONG), partly = of(['partly']), right = of(['correct', 'got']);
    const checked = of(['correct', 'incorrect']), self = of(['got', 'partly', 'missed']);
    const state = !p ? 'new' : !tried.length ? 'explored' : wrong.length || partly.length ? 'revisit' : 'practised';
    return { p, at, tried, wrong, partly, right, checked, self, state };
  }
  const STATE = { explored: ['Explored', 'default'], practised: ['Practised', 'success'], revisit: ['Worth revisiting', 'warning'] };
  /** Opening a unit: first visit, the moment "New" is measured from (kept for this visit), and where to continue. */
  function visit(sp, u) {
    if (!isMember(sp) || isVisitor()) return 0;
    const key = sp.id + ':' + u.id, memo = (S.ui.lnSince ??= {});
    if (!(key in memo)) { const x = upW(sp, u); memo[key] = x.seen || 0; x.opened ??= Date.now(); x.seen = Date.now(); progW(sp).last = u.id; persist(); }
    return memo[key];
  }
  const fresh = (o, since) => !!(o?.addedAt && since && o.addedAt > since);
  const newChip = () => chip('New', { tone: 'accent', size: 'sm' });

  /** The one recommendation: continue what was started, look again at what didn't go well, else the next unit in order. A
      new member gets the first unit, with no claim about what they already know. */
  function nextStep(sp, v) {
    const us = v.units.filter(u => !u.hidden), first = us[0];
    if (!isMember(sp)) return { u: first, kind: 'start' };
    const ev = u => evidence(sp, u), p = prog(sp), last = us.find(u => u.id === p.last);
    if (last && ev(last).state === 'explored') return { u: last, kind: 'continue' };
    if (last && ev(last).state === 'revisit') return { u: last, kind: 'revisit' };
    const miss = us.find(u => ev(u).state === 'revisit');
    if (miss) return { u: miss, kind: 'revisit' };
    const open = us.find(u => ev(u).state === 'explored');
    if (open) return { u: open, kind: 'continue' };
    const todo = us.find(u => ev(u).state === 'new');
    if (todo) return { u: todo, kind: Object.keys(p.units || {}).length ? 'next' : 'start' };
    const oldest = [...us].sort((a, b) => Math.max(0, ...Object.values(ev(a).at).map(x => x.at)) - Math.max(0, ...Object.values(ev(b).at).map(x => x.at)))[0];
    return { u: oldest, kind: 'again' };
  }

  /* ═══════════════ Home ═══════════════ */
  function hero(sp, ctx) {
    const n = Math.max(sp.memberCount || 0, sp.members.length);
    const admins = sp.members.filter(m => H().isStaffRole(sp, m.role)).map(m => H().personName(m.user));
    const join = ctx.visitor && H().joinMode(sp) === 'open' ? btn('Join', { v: 'primary', icon: 'user-plus', act: 'sp-join-now', data: { id: sp.id } }) : '';
    const about = sp.purpose || sp.desc;
    return `<header class="ln-hero" id="page-hero">
      <span class="ln-hero__mark">${X.spaceMark(sp, 48)}</span>
      <div class="ln-hero__body">
        <h1 class="ln-hero__name" translate="no">${esc(sp.name)}</h1>
        ${about ? `<p class="ln-hero__desc" translate="no">${esc(about)}</p>` : ''}
        ${metaLine([esc('Learning community'), `<a href="#${href(sp, { tab: 'people' })}">${esc(plural(n, 'member'))}</a>`, admins.length ? `<span translate="no">${esc(inLang(`Run by ${admins.slice(0, 2).join(', ')}`, `Quản lý: ${admins.slice(0, 2).join(', ')}`))}</span>` : ''])}
      </div>
      ${join ? `<div class="ln-hero__acts">${join}</div>` : ''}
    </header>`;
  }
  /** Continue learning: one recommendation, why, and the one way in. */
  function continueSec(sp, ctx, v) {
    const r = nextStep(sp, v); if (!r?.u) return '';
    const u = r.u, i = v.units.indexOf(u), e = evidence(sp, u), basis = v.basis?.kind;
    const K = {
      start: ['Start here', ctx.visitor ? inLang('Look around first: every unit is open to read. Join to practise and keep your place.', 'Xem trước thoải mái: mọi phần đều đọc được. Tham gia để luyện tập và lưu tiến độ.')
        : basis === 'syllabus' || basis === 'guide' ? inLang(`The first unit in the order of ${v.basis.label || 'the course outline'}. There’s no placement test: skip ahead whenever you like.`, `Phần đầu tiên theo thứ tự của ${v.basis.label || 'đề cương'}. Không có bài kiểm tra đầu vào: bạn có thể học phần khác bất cứ lúc nào.`)
          : inLang('The first unit in the order the assistant organized. There’s no placement test: skip ahead whenever you like.', 'Phần đầu tiên theo thứ tự trợ lý sắp xếp. Không có bài kiểm tra đầu vào: bạn có thể học phần khác bất cứ lúc nào.'), 'Start learning', {}],
      continue: ['Continue', (() => { const at = u.lesson?.length ? lessonAt(sp, u) : -1;
        if (at > 0 && at < u.lesson.length) return inLang(`You’re at concept ${at + 1} of ${u.lesson.length}: ${u.lesson[at].title}.`, `Bạn đang ở khái niệm ${at + 1}/${u.lesson.length}: ${u.lesson[at].title}.`);
        return inLang(`You opened it ${relLow(e.p?.seen || e.p?.opened || NOW)} and haven’t practised yet. ${plural(u.practice.length, 'question')} check what you read.`, `Bạn đã mở phần này ${relLow(e.p?.seen || e.p?.opened || NOW)} nhưng chưa luyện tập. ${u.practice.length} câu hỏi giúp bạn kiểm tra điều đã đọc.`); })(), 'Continue', {}],
      revisit: ['Look again', inLang(`${plural(e.wrong.length + e.partly.length, 'question')} didn’t go well last time. Each one points to the idea to reread.`, `${e.wrong.length + e.partly.length} câu lần trước chưa ổn. Mỗi câu chỉ ra ý cần đọc lại.`), 'See what to revisit', { step: 'review' }],
      next: ['Next', inLang(`Next in order after ${short(v.units[i - 1]?.title || '', 60)}.`, `Phần tiếp theo sau ${short(v.units[i - 1]?.title || '', 60)}.`), 'Start', {}],
      again: ['Practise again', inLang('You’ve practised every unit. This is the one you practised longest ago.', 'Bạn đã luyện mọi phần. Đây là phần bạn luyện lâu nhất rồi.'), 'Practise', { step: 'practice' }],
    }[r.kind];
    const go = r.kind === 'continue' ? { step: e.p?.understood ? 'practice' : 'understand' } : K[3];
    return `<section class="ln-sec ln-next" aria-labelledby="ln-next-title">
      <h2 class="ln-sec__title" id="ln-next-title">${esc('Continue learning')}</h2>
      <div class="ln-next__card">
        <div class="ln-next__body">
          <p class="ln-kicker">${esc(K[0])} · ${esc(inLang(`Unit ${i + 1}`, `Phần ${i + 1}`))}</p>
          <h3 class="ln-next__title" translate="no">${esc(u.title)}</h3>
          <p class="ln-next__why">${esc(K[1])}</p>
        </div>
        <div class="ln-next__act">${btn(K[2], { v: ctx.visitor ? 'secondary' : 'primary', iconRight: 'arrow-right', href: unitHref(sp, u, go) })}</div>
      </div>
    </section>`;
  }
  /** Where the order comes from, said plainly: the document it follows, or organized by the assistant; a person's review only
      when one happened. */
  function provenance(sp, v) {
    const b = v.basis || {}, d = b.doc && docById(b.doc);
    const lead = d && (b.kind === 'syllabus' || b.kind === 'guide')
      ? `<span>${esc(inLang('Organized by AI, following', 'AI sắp xếp theo'))} <button type="button" class="ln-link" data-act="sk-doc" ${dataAttrs({ id: d.id, space: sp.id })} translate="no">${esc(b.label || docTitle(d))}</button></span>`
      : `<span>${esc(inLang(`Organized by AI from ${plural(v.docs.length, 'document')}`, `AI sắp xếp từ ${v.docs.length} tài liệu`))}</span>`;
    const by = v.reviewed && `<span translate="no">${esc(inLang(`Reviewed by ${H().personName(v.reviewed.by)}`, `${H().personName(v.reviewed.by)} đã xem lại`))}</span>`;
    const updated = Math.max(v.organizedAt || 0, ...v.units.map(u => u.updatedAt || u.addedAt || 0));
    return `<p class="ln-prov">${ic('sparkles', 'i-xs')}${lead}${by || ''}<span>${esc(inLang(`Updated ${relLow(updated || NOW)}`, `Cập nhật ${relLow(updated || NOW)}`))}</span></p>`;
  }
  function unitRow(sp, ctx, v, u, i) {
    const e = evidence(sp, u), st = STATE[e.state], since = e.p?.seen || 0;
    const isNew = u.addedAt && (!e.p || u.addedAt > since), upd = !isNew && u.updatedAt && e.p && u.updatedAt > since;
    const tags = [u.hidden ? chip('Hidden from members', { size: 'sm', icon: 'eye-off' }) : '', isNew ? newChip() : '', upd ? chip('Updated', { tone: 'accent', size: 'sm', tip: 'New material since you last opened it' }) : ''].join('');
    const meta = [esc(plural(u.docs.length, 'source')), u.practice.length ? esc(plural(u.practice.length, 'practice question')) : '', esc(minutes(u.minutes))];
    const mine = e.tried.length ? esc(inLang(`Answered ${e.tried.length} of ${u.practice.length}`, `Đã làm ${e.tried.length}/${u.practice.length} câu`)) : '';
    return `<li class="${cx('ln-unit', 'is-' + e.state, u.hidden && 'is-hidden')}">
      <span class="ln-unit__n" aria-hidden="true">${e.state === 'practised' ? ic('check', 'i-sm') : i + 1}</span>
      <div class="ln-unit__body">
        <a class="ln-unit__title" href="#${unitHref(sp, u)}"><span class="sr-only">${esc(inLang(`Unit ${i + 1}: `, `Phần ${i + 1}: `))}</span><span translate="no">${esc(u.title)}</span></a>${tags ? `<span class="ln-unit__tags">${tags}</span>` : ''}
        ${u.summary ? `<p class="ln-unit__sum" translate="no">${esc(u.summary)}</p>` : ''}
        ${metaLine(meta)}
      </div>
      <div class="ln-unit__state">${st ? chip(st[0], { size: 'sm', tone: st[1] }) : ''}${mine ? `<span class="ln-unit__mine">${mine}</span>` : ''}</div>
    </li>`;
  }
  /** What the assistant found in the documents: the structure it followed, practice available, gaps and conflicts. */
  function findingsList(v) {
    const F = { structure: 'route', practice: 'check-circle', gap: 'circle-dashed', conflict: 'alert', outdated: 'clock', scope: 'ban' };
    return `<ul class="ln-findings">${(v.findings || []).map(f => `<li>${ic(F[f.kind] || 'info', 'i-sm')}<span translate="no">${esc(f.text)}</span></li>`).join('')}</ul>`;
  }
  function contentSec(sp, ctx, v) {
    const menu = ctx.manage && !v.auto ? iconBtn('more', 'Learning content options', { menu: 'ln-menu', data: { space: sp.id } }) : '';
    const mine = isMember(sp) ? v.units.filter(u => evidence(sp, u).state !== 'new').length : 0;
    const about = (v.findings || []).length ? disclosure({ path: `lnAbout.${sp.id}`, icon: 'info', title: 'What the assistant found in the documents', body: findingsList(v) }) : '';
    return `<section class="ln-sec" aria-labelledby="ln-units-title">
      <div class="ln-sec__head"><div class="grow"><h2 class="ln-sec__title" id="ln-units-title">${esc('Learning content')}</h2>${provenance(sp, v)}</div>${mine ? `<span class="ln-sec__aside">${esc(inLang(`You’ve opened ${mine} of ${v.units.length}`, `Bạn đã mở ${mine}/${v.units.length} phần`))}</span>` : ''}${menu}</div>
      <ol class="ln-units">${v.units.map((u, i) => unitRow(sp, ctx, v, u, i)).join('')}</ol>
      ${about}
    </section>`;
  }

  /* ── Learn together: contributions worth reading, never a feed ── */
  /** A post's kind, as Discussion names it (features/space-discussions.js). */
  const kindOf = p => X.spacePostKind?.(p) || { label: 'Note', icon: 'note' };
  /** Trust, said once and only when it happened: who checked it, an accepted answer; otherwise what it is. */
  function trustOf(sp, p) {
    const n = (p.confirms || []).length;
    if (n) return { label: inLang(`Confirmed by ${n === 1 ? H().personName(p.confirms[0].by) : plural(n, 'member')}`, `${n === 1 ? H().personName(p.confirms[0].by) : n + ' thành viên'} đã xác nhận`), tone: 'success', icon: 'check' };
    if (p.kind === 'question') return p.accepted ? { label: 'Answered', tone: 'success', icon: 'check' } : null;
    if (p.kind === 'answer') return { label: 'AI-generated · nobody has confirmed it yet', tone: 'default', icon: 'sparkles' };
    if (p.kind === 'correction') return { label: 'Not reviewed yet', tone: 'warning' };
    return null;
  }
  const postsOf = sp => (X.spaceDiscussionItems?.(sp) || []).filter(p => p.kind !== 'announcement');
  /** Posts about a unit: linked to it, or (older posts) about its documents. */
  function postsFor(sp, u) {
    const ids = new Set(u.docs.map(x => x.doc));
    return postsOf(sp).filter(p => p.unit === u.id || (!p.unit && (p.docs || []).some(d => ids.has(d))));
  }
  X.learnPostsFor = (sp, unitId) => { const u = view(sp)?.units.find(x => x.id === unitId); return u ? postsFor(sp, u) : []; };
  /** Value first: checked or answered contributions, then the ones people discussed, then the rest. */
  const score = p => (p.confirms || []).length * 3 + (p.accepted ? 3 : 0) + Math.min((p.replies || []).length, 3) + (p.kind === 'solution' || p.kind === 'answer' ? 1 : 0) + (p.unit ? 1 : 0) - (p.kind === 'question' && !(p.replies || []).length ? 3 : 0);
  function postRow(sp, p, { unit = true } = {}) {
    const k = kindOf(p), t = trustOf(sp, p), ut = unit && p.unit && X.learnUnitTitle(sp, p.unit);
    const desc = metaLine([esc(k.label), `<span translate="no">${esc(H().personName(p.by))}</span>`, ut ? `<span translate="no">${esc(short(ut, 48))}</span>` : '', t ? `<span class="${cx('ln-trust', 'is-' + t.tone)}">${t.icon ? ic(t.icon, 'i-xs') : ''}${esc(t.label)}</span>` : '']);
    return item({ lead: itemIcon(k.icon, '', 'sm'), title: `<span translate="no">${esc(p.title)}</span>`, desc, href: `/space/${sp.id}?tab=discussions&post=${p.id}`, lines: 2 });
  }
  function togetherSec(sp, ctx, v) {
    const rows = postsOf(sp).filter(p => score(p) > 0).sort((a, b) => score(b) - score(a) || b.lastAt - a.lastAt).slice(0, 3);
    const body = rows.length
      ? list(rows.map(p => postRow(sp, p)), 'ln-list') + linkBtn('All discussion', { href: href(sp, { tab: 'discussions' }) })
      : `<p class="ln-quiet">${esc('Nothing shared yet. When members share an explanation, a solution or a question while they learn, the most useful ones show up here.')}</p>`;
    return `<section class="ln-sec" aria-labelledby="ln-together-title"><div class="ln-sec__head"><div class="grow"><h2 class="ln-sec__title" id="ln-together-title">${esc('Learn together')}</h2></div></div>${body}</section>`;
  }
  X.learnHome = (sp, ctx) => {
    const run = X.lnRunning?.(sp);
    const v = run ? null : view(sp);
    const body = run ? X.lnSetupView(sp, ctx) : !v ? X.lnNotReady(sp, ctx)
      : `${ctx.manage ? X.lnAdminNotice?.(sp, v) || '' : ''}${continueSec(sp, ctx, v)}${contentSec(sp, ctx, v)}${ctx.visitor ? '' : togetherSec(sp, ctx, v)}`;
    return hero(sp, ctx) + gate({ loading: () => skelRows(6), ok: () => `<div class="ln-home">${body}</div>` });
  };

  /* ═══════════════ A unit ═══════════════ */
  const STEPS = [['understand', 'Understand'], ['practice', 'Practice'], ['review', 'Review']];
  function stepper(sp, u, cur, e) {
    const wrongChecks = u.lesson ? u.lesson.filter(c => checksOf(sp, u)[c.id]?.result === 'incorrect').length : 0;
    const n = { practice: u.practice.length ? u.practice.length : '', review: e.wrong.length + e.partly.length + wrongChecks || '' };
    return `<nav class="ln-steps" aria-label="${esc('Learning steps')}">${STEPS.map(([id, label], k) => `<a class="${cx('ln-steps__step', id === cur && 'is-current')}" href="#${unitHref(sp, u, id === 'understand' ? {} : { step: id })}" ${id === cur ? 'aria-current="step"' : ''}><span class="ln-steps__n num">${k + 1}</span><span>${esc(id === 'review' ? inLang('Review', 'Ôn lại') : label)}</span>${n[id] ? `<span class="ln-steps__count num">${n[id]}</span>` : ''}</a>`).join('')}</nav>`;
  }
  const citeBtn = (sp, u, kind, k, label) => `<button type="button" class="sd-cite" data-act="ln-cite" ${dataAttrs({ space: sp.id, unit: u.id, kind, k })} aria-label="${esc(label)}">${kind === 'point' ? k + 1 : ic('quote', 'i-xs')}</button>`;
  /* ── A lesson: the unit taught concept by concept. Each concept starts from the source passage (verbatim), then the
     assistant's explanation (a simpler one on request), a worked example from the documents opened step by step after the
     member has thought about it, the common mistake, and a quick check before the next concept. Members can skip ahead;
     quick-check answers are recorded as evidence, never as understanding. ── */
  const checksOf = (sp, u) => (isMember(sp) && !isVisitor() ? upOf(sp, u)?.checks : (S.ui.lnTry ??= {})[u.id]) || {};
  const lessonAt = (sp, u) => { const c = checksOf(sp, u), i = u.lesson.findIndex(x => !c[x.id]); return i < 0 ? u.lesson.length : i; };
  const openConcept = (sp, u) => { const m = S.ui.lnOpenC?.[sp.id + ':' + u.id]; return m !== undefined ? m : u.lesson[lessonAt(sp, u)]?.id || null; };
  const cState = id => ((S.ui.lnC ??= {})[id] ??= { pick: null, simpler: false, steps: 0 });
  function conceptBody(sp, ctx, u, c, k) {
    const f = cState(c.id), res = checksOf(sp, u)[c.id]?.result, data = { space: sp.id, unit: u.id, c: c.id };
    const d = docById(c.source.item), page = p => (p ? inLang(`, p. ${p}`, `, tr. ${p}`) : '');
    const source = `<figure class="ln-srcq"><figcaption>${fileIcon(d.type, 'sm')}<span>${esc('From the documents')}</span><button type="button" class="ln-link" data-act="ln-cite" ${dataAttrs({ ...data, kind: 'csource', k })} translate="no">${esc(docTitle(d) + page(c.source.page))}</button></figcaption><blockquote translate="no">${esc(c.source.quote)}</blockquote></figure>`;
    const askBtn = X.spaceAssistButton?.(sp) ? linkBtn('Still unclear? Ask the assistant', { act: 'sa-open', data: { space: sp.id, unit: u.id, concept: c.id, q: inLang(`Help me understand: ${c.title}`, `Giúp mình hiểu: ${c.title}`) } }) : '';
    const explain = `<div class="ln-explain"><p class="ln-tag">${ic('sparkles', 'i-xs')}<span>${esc('The assistant explains, from the passage above')}</span></p><p translate="no">${esc(c.explain)}</p>
      ${f.simpler ? `<div class="ln-simpler"><p class="ln-tag">${ic('lightbulb', 'i-xs')}<span>${esc('Said more simply')}</span></p><p translate="no">${esc(c.simpler)}</p></div>` : ''}
      <div class="ln-explain__acts">${f.simpler || !c.simpler ? '' : linkBtn('Explain it more simply', { act: 'ln-simpler', data })}${askBtn}${isMember(sp) && !ctx.visitor ? linkBtn('Suggest a correction', { act: 'ln-correct', data: { space: sp.id, unit: u.id, k: c.point } }) : ''}</div></div>`;
    const ex = c.example, steps = ex?.steps || [], shown = Math.min(f.steps, steps.length), xd = ex && docById(ex.cite.item);
    const example = ex ? `<div class="ln-wex"><div class="ln-wex__head"><h3 class="ln-wex__title" translate="no">${esc(ex.title)}</h3><button type="button" class="ln-src" data-act="ln-cite" ${dataAttrs({ ...data, kind: 'cexample', k })}>${fileIcon(xd.type, 'sm')}<span translate="no">${esc(inLang(`From ${docTitle(xd)}${page(ex.cite.page)}`, `Từ ${docTitle(xd)}${page(ex.cite.page)}`))}</span></button></div>
      ${shown ? `<ol class="ln-wex__steps">${steps.slice(0, shown).map(s => `<li translate="no">${esc(s.text)}</li>`).join('')}</ol>` : ''}
      ${shown < steps.length ? `<div class="ln-wex__next">${steps[shown].ask ? `<p class="ln-wex__ask">${ic('lightbulb', 'i-sm')}<span><b>${esc('Think first:')}</b> <span translate="no">${esc(steps[shown].ask)}</span></span></p>` : ''}<div class="ln-wex__acts">${btn(shown ? inLang(`Show step ${shown + 1}`, `Xem bước ${shown + 1}`) : 'Show the first step', { size: 'sm', act: 'ln-wstep', data })}${linkBtn('Show the whole solution', { act: 'ln-wall', data })}</div></div>` : ''}
      <p class="ln-note">${ic('info', 'i-xs')}<span>${esc('The solution follows the document; the assistant split it into steps and wrote the prompts.')}</span></p></div>` : '';
    const pitfall = c.pitfall ? `<p class="ln-pitfall">${ic('alert', 'i-sm')}<span><b>${esc('Common mistake')}</b> <span translate="no">${esc(c.pitfall)}</span></span></p>` : '';
    const q = c.check, answered = res === 'correct' || res === 'incorrect', next = u.lesson[k + 1];
    const choices = `<div class="ln-choices" role="radiogroup" aria-label="${esc('Answer')}">${q.choices.map((t, j) => {
      const picked = f.pick === j, right = answered && j === q.correct, wrong = answered && picked && j !== q.correct;
      return `<button type="button" role="radio" aria-checked="${picked}" class="${cx('ln-choice', picked && 'is-picked', right && 'is-right', wrong && 'is-wrong')}" data-act="ln-cpick" ${dataAttrs({ ...data, k: j })} ${answered ? 'disabled' : ''}><span class="ln-choice__key">${'ABCD'[j]}</span><span class="grow" translate="no">${esc(t)}</span>${right ? ic('check', 'i-sm') : wrong ? ic('x', 'i-sm') : ''}</button>`;
    }).join('')}</div>`;
    const go = next ? btn(inLang(`Next: ${next.title}`, `Tiếp: ${next.title}`), { v: 'primary', iconRight: 'arrow-right', act: 'ln-cnext', data: { ...data, to: next.id } }) : btn('See the summary', { v: 'primary', iconRight: 'arrow-down', act: 'ln-cnext', data: { ...data, to: '' } });
    const fb = answered ? `<div class="${cx('ln-fb', res === 'correct' ? 'is-right' : 'is-wrong')}" role="status"><p class="ln-fb__verdict">${ic(res === 'correct' ? 'check-circle' : 'alert-circle', 'i-sm')}<span>${esc(res === 'correct' ? 'Correct' : 'Not quite')}</span></p><p translate="no">${esc(q.explain)}</p></div>` : '';
    const check = `<div class="ln-check"><p class="ln-tag">${ic('check-circle', 'i-xs')}<span>${esc('Quick check · written by the assistant from the passage')}</span></p><p class="ln-check__q" translate="no">${esc(q.q)}</p>${choices}${fb}
      <div class="ln-q__foot">${answered ? (res === 'incorrect' ? linkBtn('Try again', { act: 'ln-cretry', data }) : '') : res === 'skipped' ? '' : linkBtn('Skip, I know this', { act: 'ln-cskip', data })}<span class="grow"></span>${answered || res === 'skipped' ? go : btn('Check answer', { v: 'primary', act: 'ln-ccheck', data })}</div></div>`;
    return `<div class="ln-concept__body">${c.why ? `<p class="ln-concept__why" translate="no">${esc(c.why)}</p>` : ''}${source}${explain}${example}${pitfall}${check}</div>`;
  }
  function lessonView(sp, ctx, u) {
    const at = lessonAt(sp, u), open = openConcept(sp, u), checks = checksOf(sp, u), n = u.lesson.length;
    const rows = u.lesson.map((c, k) => {
      const r = checks[c.id]?.result, isOpen = open === c.id;
      const st = r === 'correct' ? ['Quick check correct', 'success'] : r === 'incorrect' ? ['Worth another look', 'warning'] : r === 'skipped' ? ['Skipped', 'default'] : k === at ? ['You are here', 'accent'] : null;
      return `<li class="${cx('ln-concept', isOpen && 'is-open', r && 'is-' + r, k > at && !isOpen && 'is-later')}" id="ln-c-${c.id}">
        <button type="button" class="ln-concept__head" data-act="ln-copen" ${dataAttrs({ space: sp.id, unit: u.id, c: c.id })} aria-expanded="${isOpen}">
          <span class="ln-concept__n num" aria-hidden="true">${r === 'correct' ? ic('check', 'i-sm') : k + 1}</span>
          <span class="ln-concept__title"><span class="ln-concept__kicker">${esc(inLang(`Concept ${k + 1} of ${n}`, `Khái niệm ${k + 1}/${n}`))}</span><span translate="no">${esc(c.title)}</span></span>
          ${st ? chip(st[0], { size: 'sm', tone: st[1] }) : ''}${ic('chevron-down', 'ln-concept__chev')}</button>
        ${isOpen ? conceptBody(sp, ctx, u, c, k) : ''}</li>`;
    }).join('');
    return `<section class="ln-block ln-lesson"><p class="ln-lesson__intro">${esc(inLang(`${n} concepts. Each starts from the document’s own words, then an explanation, a worked example to try step by step, and a quick check.`, `${n} khái niệm. Mỗi khái niệm bắt đầu từ chính lời của tài liệu, rồi đến phần giải thích, một ví dụ để thử làm từng bước và một câu kiểm tra nhanh.`))}</p><ol class="ln-concepts-list">${rows}</ol></section>`;
  }
  /** Understand: with a lesson, the concepts in order, then (once all are reached) the summary; otherwise the key ideas and
      worked examples. Then the sources in reading order, the background the documents don't give (labelled), and what
      members shared about it. */
  function understand(sp, ctx, v, u, i, since) {
    const lesson = u.lesson?.length ? u.lesson : null, done = !lesson || lessonAt(sp, u) >= lesson.length;
    const corrections = postsFor(sp, u).filter(p => p.kind === 'correction');
    const points = u.points.length && done ? `<section class="ln-block" id="ln-recap"><h2 class="ln-block__title">${esc(lesson ? 'Summary of this unit' : 'Key ideas')}</h2>
      <ol class="ln-points">${u.points.map(pt => {
        const corr = corrections.filter(c => c.point === pt.k);
        return `<li id="ln-pt-${pt.k}" class="${cx(S.ui.lnFocus === `${u.id}:${pt.k}` && 'is-focus')}"><span translate="no">${esc(pt.text)}</span> ${citeBtn(sp, u, 'point', pt.k, inLang(`Source ${pt.k + 1}`, `Nguồn ${pt.k + 1}`))}${pt.updatedAt && fresh({ addedAt: pt.updatedAt }, since) ? ' ' + chip('Updated', { tone: 'accent', size: 'sm', tip: 'Changed by a newer document' }) : ''}
          <span class="ln-points__acts">${corr.length ? `<a class="ln-points__corr" href="#/space/${sp.id}?tab=discussions&post=${corr[0].id}">${ic('pencil', 'i-xs')}${esc(plural(corr.length, 'suggested correction'))}</a>` : ''}${isMember(sp) && !ctx.visitor ? `<button type="button" class="ln-points__fix" data-act="ln-correct" ${dataAttrs({ space: sp.id, unit: u.id, k: pt.k })} aria-label="${esc('Suggest a correction')}" data-tip="${esc('Suggest a correction')}">${ic('pencil', 'i-xs')}</button>` : ''}</span></li>`;
      }).join('')}</ol>
      <p class="ln-note">${ic('sparkles', 'i-xs')}<span>${esc('Written by the assistant from the sources below. Each idea cites its passage: open it before relying on it.')}</span></p></section>` : '';
    // With a lesson, the examples it already walks through aren't repeated; the others stay one click away.
    const used = new Set((lesson || []).filter(c => c.example).map(c => `${c.example.cite.item}:${c.example.cite.page}`));
    const exRows = u.examples.map((x, k) => ({ x, k })).filter(({ x }) => !used.has(`${x.cite.item}:${x.cite.page}`));
    const exHtml = exRows.map(({ x, k }) => { const d = docById(x.cite.item); return `<article class="ln-example">
        <h3 class="ln-example__title" translate="no">${esc(x.title)}${fresh(x, since) ? ' ' + newChip() : ''}</h3><p class="ln-example__text" translate="no">${esc(x.text)}</p>
        <button type="button" class="ln-src" data-act="ln-cite" ${dataAttrs({ space: sp.id, unit: u.id, kind: 'example', k })}>${fileIcon(d.type, 'sm')}<span translate="no">${esc(inLang(`From ${docTitle(d)}${x.cite.page ? ', p. ' + x.cite.page : ''}`, `Từ ${docTitle(d)}${x.cite.page ? ', tr. ' + x.cite.page : ''}`))}</span></button></article>`; }).join('');
    const examples = !exRows.length ? '' : lesson ? `<section class="ln-block">${disclosure({ path: `lnEx.${u.id}`, icon: 'file-text', title: inLang(`More worked examples in the documents (${exRows.length})`, `Thêm ví dụ có lời giải trong tài liệu (${exRows.length})`), body: exHtml })}</section>`
      : `<section class="ln-block"><h2 class="ln-block__title">${esc('Worked examples')}</h2>${exHtml}</section>`;
    const docRows = list(u.docs.map((x, k) => {
      const d = docById(x.doc), by = d.contributed ? inLang(`Added by ${H().personName(d.contributed.by)}`, `${H().personName(d.contributed.by)} thêm`) : '';
      const parts = [x.pages, x.why, by].filter(Boolean).map(s => `<span translate="no">${esc(s)}</span>`);
      return item({ lead: `<span class="ln-order num">${k + 1}</span>${fileIcon(d.type)}`, title: `<span translate="no">${esc(docTitle(d))}</span>`, titleExtra: fresh(x, since) ? newChip() : '', desc: metaLine(parts.length ? parts : [esc(typeMeta(d).label)]), act: 'sk-doc', data: { id: d.id, space: sp.id }, lines: 2 });
    }), 'ln-docs');
    const sources = lesson ? `<section class="ln-block">${disclosure({ path: `lnDocs.${u.id}`, icon: 'files', title: inLang(`The unit’s documents, in reading order (${u.docs.length})`, `Tài liệu của phần này, theo thứ tự đọc (${u.docs.length})`), body: docRows })}</section>`
      : `<section class="ln-block"><h2 class="ln-block__title">${esc('Read in the sources')}</h2>${docRows}</section>`;
    const background = u.background ? `<section class="ln-block">${disclosure({ path: `lnBg.${u.id}`, icon: 'globe', title: 'Background — not from this community’s documents', body: `<p class="ln-bg" translate="no">${esc(u.background)}</p><p class="ln-note">${ic('info', 'i-xs')}<span>${esc('General knowledge the assistant adds for context. The course documents above are what counts.')}</span></p>` })}</section>` : '';
    const posts = postsFor(sp, u).filter(p => p.kind !== 'correction').sort((a, b) => score(b) - score(a)).slice(0, 3);
    const community = ctx.visitor ? '' : `<section class="ln-block"><div class="ln-block__head"><h2 class="ln-block__title">${esc('From the community')}</h2>${isMember(sp) ? linkBtn('Ask the group', { act: 'sd-new', data: { space: sp.id, unit: u.id, docs: u.docs.map(x => x.doc).join(',') } }) : ''}</div>
      ${posts.length ? list(posts.map(p => postRow(sp, p, { unit: false })), 'ln-list') : `<p class="ln-quiet">${esc('No one has shared anything about this unit yet.')}</p>`}</section>`;
    // Practice is the next step once the lesson is done; before that it stays available, quietly.
    const next = u.practice.length
      ? btn(inLang(`Practise · ${plural(u.practice.length, 'question')}`, `Luyện tập · ${u.practice.length} câu`), { v: done ? 'primary' : 'secondary', iconRight: 'arrow-right', act: 'ln-understood', data: { space: sp.id, unit: u.id } })
      : nextUnitLink(sp, v, i);
    return `${lesson ? lessonView(sp, ctx, u) : ''}${points}${examples}${sources}${background}${community}<div class="ln-finish"><span class="grow"></span>${next}</div>`;
  }
  const nextUnitLink = (sp, v, i) => { const n = v.units[i + 1]; return n ? `<a class="ln-nextunit" href="#${unitHref(sp, n)}"><span class="ln-nextunit__label">${esc(inLang(`Next · Unit ${i + 2}`, `Tiếp theo · Phần ${i + 2}`))}</span><span class="ln-nextunit__title" translate="no">${esc(n.title)}</span>${ic('arrow-right', 'i-sm')}</a>` : btn('Back to learning', { href: href(sp) }); };

  /* ── Practice: one question at a time; attempt first, the answer after ── */
  const qState = id => ((S.ui.lnQ ??= {})[id] ??= { choice: null, text: '', hint: false, open: false, done: false });
  function originOf(sp, u, q, since) {
    const fr = fresh(q, since) ? newChip() : '';
    if (q.origin === 'source' && q.from) { const d = docById(q.from.doc); return `<button type="button" class="ln-origin" data-act="ln-qsrc" ${dataAttrs({ space: sp.id, unit: u.id, q: q.id })}>${fileIcon(d.type, 'sm')}<span>${esc(inLang('From the documents', 'Từ tài liệu'))}</span><span class="ln-origin__what" translate="no">${esc(q.from.label || docTitle(d))}</span></button>${fr}`; }
    const d = q.basis && docById(q.basis.doc);
    return `<span class="ln-origin is-ai">${ic('sparkles', 'i-xs')}<span>${esc('AI-generated practice')}</span>${d ? `<button type="button" class="ln-origin__what" data-act="ln-qsrc" ${dataAttrs({ space: sp.id, unit: u.id, q: q.id })} translate="no">${esc(inLang(`based on ${docTitle(d)}${q.basis.page ? ', p. ' + q.basis.page : ''}`, `dựa trên ${docTitle(d)}${q.basis.page ? ', tr. ' + q.basis.page : ''}`))}</button>` : ''}</span>${fr}`;
  }
  function answerArea(sp, u, q, f, done) {
    const data = { space: sp.id, unit: u.id, q: q.id };
    if (q.type === 'choice') return `<div class="ln-choices" role="radiogroup" aria-label="${esc('Answer')}">${q.choices.map((c, k) => {
      const picked = f.choice === k, right = done && k === q.correct, wrongPick = done && picked && k !== q.correct;
      return `<button type="button" role="radio" aria-checked="${picked}" class="${cx('ln-choice', picked && 'is-picked', right && 'is-right', wrongPick && 'is-wrong')}" data-act="ln-pick" ${dataAttrs({ ...data, k })} ${done ? 'disabled' : ''}><span class="ln-choice__key">${'ABCDEF'[k]}</span><span class="grow" translate="no">${esc(c)}</span>${right ? ic('check', 'i-sm') : wrongPick ? ic('x', 'i-sm') : ''}</button>`;
    }).join('')}</div>`;
    if (q.type === 'short') return `<div class="ln-short">${input({ id: 'ln-a-' + q.id, bind: `lnQ.${q.id}.text`, value: f.text, placeholder: 'Your answer', onEnter: done ? '' : 'ln-check', attrs: `${dataAttrs(data)} aria-label="${esc('Your answer')}" ${done ? 'disabled' : ''}` })}</div>`;
    return `<div class="ln-open">${textarea({ id: 'ln-a-' + q.id, bind: `lnQ.${q.id}.text`, value: f.text, rows: 4, placeholder: 'Work it out here before you look at the solution. Only you see this.', attrs: `aria-label="${esc('Your working')}"` })}</div>`;
  }
  /** After an answer: was it right (checked answers) or how did it go (self-check), the solution, why, and the idea to reread. */
  function feedback(sp, u, q, f, a) {
    const pt = q.revisit != null && u.points.find(p => p.k === q.revisit);
    const lc = pt && u.lesson?.find(c => c.point === pt.k);
    const revisit = pt ? `<a class="ln-revisit" href="#${unitHref(sp, u)}" data-act="ln-goto-point" ${dataAttrs({ space: sp.id, unit: u.id, k: pt.k })}>${ic('arrow-left', 'i-xs')}<span>${lc ? esc(inLang('Go back to the concept', 'Quay lại khái niệm')) + ':' : `${esc(inLang('Reread key idea', 'Đọc lại ý chính'))} ${pt.k + 1}:`}</span><span class="ln-revisit__text" translate="no">${esc(lc ? lc.title : short(pt.text, 80))}</span></a>` : '';
    const why = q.explain ? `<p class="ln-fb__label">${esc('Why')}</p><p translate="no">${esc(q.explain)}</p>` : '';
    if (q.type === 'open') {
      const self = isMember(sp) ? `<div class="ln-self"><span class="ln-self__q">${esc('Compare with your working. How did it go?')}</span>${seg({ value: a?.result || '', options: [['got', 'Got it'], ['partly', 'Partly'], ['missed', 'Missed it']], act: 'ln-self', data: { space: sp.id, unit: u.id, q: q.id }, label: 'How did it go?', size: 'sm' })}</div>` : '';
      return `<div class="ln-fb"><p class="ln-fb__label">${esc('Solution')}</p><p translate="no">${esc(q.answer)}</p>${why}${revisit}</div>${self}`;
    }
    const ok = a?.result === 'correct', shown = q.type === 'choice' ? q.choices[q.correct] : (q.accept || [q.answer])[0];
    return `<div class="${cx('ln-fb', ok ? 'is-right' : 'is-wrong')}" role="status"><p class="ln-fb__verdict">${ic(ok ? 'check-circle' : 'alert-circle', 'i-sm')}<span>${esc(ok ? 'Correct' : 'Not quite')}</span></p>
      ${ok ? '' : `<p><span class="ln-fb__label">${esc(inLang('Answer', 'Đáp án'))}</span> <span translate="no">${esc(shown)}</span></p>`}
      ${q.answer && q.answer !== shown ? `<p translate="no">${esc(q.answer)}</p>` : ''}${why}${revisit}</div>`;
  }
  function memberSolutions(sp, u, q) {
    const sols = postsOf(sp).filter(p => p.kind === 'solution' && p.practice === q.id);
    if (!sols.length) return '';
    return `<div class="ln-sols">${disclosure({ path: `lnSol.${q.id}`, icon: 'users', title: plural(sols.length, 'member solution'), body: sols.map(p => `<article class="ln-sol"><p class="ln-sol__by">${avatar(H().personName(p.by), 'xs')}<span translate="no">${esc(H().personName(p.by))}</span><span>${esc(relLow(p.at))}</span>${(p.confirms || []).length ? `<span class="ln-trust is-success">${ic('check', 'i-xs')}${esc(trustOf(sp, p).label)}</span>` : ''}</p><p class="ln-sol__text" translate="no">${esc(p.text)}</p></article>`).join('') })}</div>`;
  }
  function qCard(sp, ctx, u, q, k, n, since) {
    const f = qState(q.id), a = upOf(sp, u)?.attempts?.[q.id], done = f.done || (!!a && !f.retry);
    const data = { space: sp.id, unit: u.id, q: q.id };
    const visitor = ctx.visitor || !isMember(sp);
    const hint = f.hint ? `<div class="ln-hint">${ic('lightbulb', 'i-sm')}<p><b>${esc('Hint')}</b> <span translate="no">${esc(q.hint)}</span></p></div>` : '';
    const open = q.type === 'open' && (f.open || done);
    const before = [
      !f.hint && q.hint ? btn('Hint', { v: 'ghost', size: 'sm', icon: 'lightbulb', act: 'ln-hint', data }) : '',
      X.spaceAssistButton?.(sp) ? btn('Ask about this question', { v: 'ghost', size: 'sm', icon: 'sparkles', act: 'sa-open', data: { space: sp.id, unit: u.id, practice: q.id, docs: u.docs.map(x => x.doc).join(','), q: inLang('Help me with this question without giving me the answer.', 'Gợi ý giúp mình câu này, đừng cho đáp án.') } }) : '',
    ].join('');
    const primary = visitor ? btn('Join to practise', { v: 'primary', icon: 'user-plus', act: 'sp-join-now', data: { id: sp.id } })
      : q.type === 'open' ? (open ? '' : btn('Show the solution', { v: 'primary', act: 'ln-reveal', data }))
        : btn('Check answer', { v: 'primary', act: 'ln-check', data });
    const last = k === n - 1;
    const after = [
      linkBtn('Try again', { act: 'ln-retry', data }),
      !visitor ? linkBtn('Share your solution', { act: 'ln-solution', data }) : '',
    ].join('');
    const nextBtn = last ? btn('See your review', { v: 'primary', iconRight: 'arrow-right', href: unitHref(sp, u, { step: 'review' }) }) : btn('Next question', { v: 'primary', iconRight: 'arrow-right', act: 'ln-goq', data: { ...data, k: k + 1 } });
    const showNext = done && (q.type !== 'open' || a);
    return `<article class="ln-q" aria-labelledby="ln-q-${q.id}">
      <div class="ln-q__head"><span class="ln-q__n">${esc(inLang(`Question ${k + 1} of ${n}`, `Câu ${k + 1}/${n}`))}</span>${originOf(sp, u, q, since)}</div>
      <p class="ln-q__text" id="ln-q-${q.id}" translate="no">${esc(q.q)}</p>
      ${answerArea(sp, u, q, f, done && q.type !== 'open')}
      ${hint}
      ${done || open ? feedback(sp, u, q, f, a) : ''}
      ${done || open ? memberSolutions(sp, u, q) : ''}
      <div class="ln-q__foot">${done ? after : before}<span class="grow"></span>${showNext ? nextBtn : done ? '' : primary}</div>
    </article>`;
  }
  function practice(sp, ctx, v, u, i, since) {
    const busy = S.ui.lnMore === u.id;
    const more = u.canMore && !ctx.visitor && isMember(sp) ? `<div class="ln-more">${ic('sparkles', 'i-sm')}<div class="grow"><p class="ln-more__title">${esc('Want more practice?')}</p><p class="ln-more__desc">${esc('The assistant writes 2 more questions from this unit’s sources. They’re marked as AI-generated and kept for everyone here, so they’re only written once.')}</p></div>${btn('More practice', { size: 'sm', act: 'ln-more', data: { space: sp.id, unit: u.id }, loading: busy, disabled: busy })}</div>` : '';
    if (!u.practice.length) return emptyState({ icon: 'check-circle', title: 'No practice questions for this unit yet', desc: 'Its sources have no exercises.', boxed: true }) + more;
    const at = upOf(sp, u)?.attempts || {}, n = u.practice.length;
    // The question in view: the one asked for (?q=), else the one already in view this visit, else the first not tried.
    const want = ctx.query.q === undefined || ctx.query.q === '' ? NaN : +ctx.query.q, pos = (S.ui.lnQi ??= {}), key = sp.id + ':' + u.id;
    const k = Number.isInteger(want) && want >= 0 && want < n ? want : pos[key] != null && pos[key] < n ? pos[key] : Math.max(0, u.practice.findIndex(q => !at[q.id]));
    pos[key] = k;
    const q = u.practice[k];
    const dots = `<div class="ln-dots" role="group" aria-label="${esc('Questions')}">${u.practice.map((x, j) => { const r = at[x.id]?.result; return `<button type="button" class="${cx('ln-dot', j === k && 'is-current', r && 'is-' + (['correct', 'got'].includes(r) ? 'right' : r === 'partly' ? 'partly' : 'wrong'))}" data-act="ln-goq" ${dataAttrs({ space: sp.id, unit: u.id, k: j })} aria-label="${esc(inLang(`Question ${j + 1}`, `Câu ${j + 1}`))}" ${j === k ? 'aria-current="true"' : ''}>${j + 1}</button>`; }).join('')}</div>`;
    const honest = u.practice.some(x => x.origin === 'source') ? `<p class="ln-note">${ic('info', 'i-xs')}<span>${esc('Questions from the documents show what was asked before, not what will be asked next.')}</span></p>` : '';
    // More practice is offered once every question has been tried: the moment it helps, not a standing invitation.
    return `${dots}${qCard(sp, ctx, u, q, k, n, since)}${honest}${u.practice.every(x => at[x.id]) ? more : ''}`;
  }

  /* ── Review: what the member did, what to look at again, one next step ── */
  const RESULT = { correct: ['Correct', 'success'], incorrect: ['Incorrect', 'danger'], got: ['Got it', 'success'], partly: ['Partly', 'warning'], missed: ['Missed it', 'danger'] };
  function review(sp, ctx, v, u, i) {
    if (ctx.visitor || !isMember(sp)) return emptyState({ icon: 'lock', title: 'Join to keep a record of your learning', desc: 'Members see what they practised and what to look at again. Only they see it.', actions: btn('Join', { v: 'primary', icon: 'user-plus', act: 'sp-join-now', data: { id: sp.id } }), boxed: true });
    const e = evidence(sp, u), n = u.practice.length, again = [...e.wrong, ...e.partly];
    const rows = [
      [ic('book', 'i-sm'), e.p?.understood ? inLang(`Read the key ideas ${relLow(e.p.understood)}`, `Đã đọc ý chính ${relLow(e.p.understood)}`) : e.p?.opened ? inLang(`Opened ${relLow(e.p.opened)}`, `Đã mở ${relLow(e.p.opened)}`) : 'Not opened yet'],
      [ic('check-circle', 'i-sm'), n ? inLang(`Answered ${e.tried.length} of ${n} questions`, `Đã làm ${e.tried.length}/${n} câu`) : 'No practice questions in this unit'],
      e.checked.length ? [ic('check', 'i-sm'), inLang(`Checked answers: ${e.checked.filter(q => e.at[q.id].result === 'correct').length} of ${e.checked.length} correct`, `Câu được chấm: đúng ${e.checked.filter(q => e.at[q.id].result === 'correct').length}/${e.checked.length}`)] : null,
      e.self.length ? [ic('hand', 'i-sm'), inLang(`Self-checked: ${e.self.filter(q => e.at[q.id].result === 'got').length} got it, ${e.self.filter(q => e.at[q.id].result === 'partly').length} partly, ${e.self.filter(q => e.at[q.id].result === 'missed').length} missed`, `Tự đánh giá: ${e.self.filter(q => e.at[q.id].result === 'got').length} làm được, ${e.self.filter(q => e.at[q.id].result === 'partly').length} một phần, ${e.self.filter(q => e.at[q.id].result === 'missed').length} chưa làm được`)] : null,
      e.tried.some(q => e.at[q.id].hint) ? [ic('lightbulb', 'i-sm'), inLang(`Used a hint on ${plural(e.tried.filter(q => e.at[q.id].hint).length, 'question')}`, `Dùng gợi ý ở ${e.tried.filter(q => e.at[q.id].hint).length} câu`)] : null,
      (() => { if (!u.lesson) return null; const c = checksOf(sp, u), ans = u.lesson.filter(x => ['correct', 'incorrect'].includes(c[x.id]?.result)), ok = ans.filter(x => c[x.id].result === 'correct').length, skip = u.lesson.filter(x => c[x.id]?.result === 'skipped').length;
        return ans.length || skip ? [ic('check-circle', 'i-sm'), inLang(`Quick checks in the lesson: ${ok} of ${ans.length} correct${skip ? `, ${skip} skipped` : ''}`, `Câu kiểm tra nhanh trong bài: đúng ${ok}/${ans.length}${skip ? `, bỏ qua ${skip}` : ''}`)] : null; })(),
    ].filter(Boolean);
    const record = `<section class="ln-block"><h2 class="ln-block__title">${esc('What you did here')}</h2><ul class="ln-record">${rows.map(([icn, t]) => `<li>${icn}<span>${esc(t)}</span></li>`).join('')}</ul>
      <p class="ln-note">${ic('lock', 'i-xs')}<span>${esc('A record of what you did, not a measure of what you know. Only you see it.')}</span></p></section>`;
    // Quick checks the member got wrong come first: they point back to the concept, not to a practice question.
    const cks = u.lesson ? checksOf(sp, u) : {}, wrongChecks = (u.lesson || []).filter(c => cks[c.id]?.result === 'incorrect');
    const checkCards = wrongChecks.map(c => `<article class="ln-again__item"><div class="ln-again__head">${chip('Incorrect', { tone: 'danger', size: 'sm' })}<span class="ln-again__n">${esc('Quick check')}</span></div>
        <p class="ln-again__q" translate="no">${esc(c.check.q)}</p><p class="ln-again__why" translate="no">${esc(c.check.explain)}</p>
        <div class="ln-again__acts"><a class="ln-revisit" href="#${unitHref(sp, u)}" data-act="ln-goto-concept" ${dataAttrs({ space: sp.id, unit: u.id, c: c.id })}>${ic('arrow-left', 'i-xs')}<span>${esc(inLang('Go back to the concept', 'Quay lại khái niệm'))}</span><span class="ln-revisit__text" translate="no">${esc(c.title)}</span></a></div></article>`).join('');
    const lookAgain = `<section class="ln-block"><h2 class="ln-block__title">${esc('Look at again')}</h2>${again.length || checkCards ? `<div class="ln-again">${checkCards}${again.map(q => {
      const r = RESULT[e.at[q.id].result], pt = q.revisit != null && u.points.find(p => p.k === q.revisit), j = u.practice.indexOf(q);
      return `<article class="ln-again__item"><div class="ln-again__head">${chip(r[0], { tone: r[1], size: 'sm' })}<span class="ln-again__n">${esc(inLang(`Question ${j + 1}`, `Câu ${j + 1}`))}</span></div>
        <p class="ln-again__q" translate="no">${esc(short(q.q, 160))}</p>${q.explain ? `<p class="ln-again__why" translate="no">${esc(q.explain)}</p>` : ''}
        <div class="ln-again__acts">${pt ? (() => { const lc = u.lesson?.find(c => c.point === pt.k); return `<a class="ln-revisit" href="#${unitHref(sp, u)}" data-act="ln-goto-point" ${dataAttrs({ space: sp.id, unit: u.id, k: pt.k })}>${ic('arrow-left', 'i-xs')}<span>${lc ? esc(inLang('Go back to the concept', 'Quay lại khái niệm')) : `${esc(inLang('Reread key idea', 'Đọc lại ý chính'))} ${pt.k + 1}`}</span>${lc ? `<span class="ln-revisit__text" translate="no">${esc(lc.title)}</span>` : ''}</a>`; })() : ''}<span class="grow"></span>${btn('Try again', { size: 'sm', act: 'ln-retry', data: { space: sp.id, unit: u.id, q: q.id, go: 1 } })}</div></article>`;
    }).join('')}</div>` : `<p class="ln-quiet">${esc(e.tried.length ? 'Nothing to look at again from your answers so far.' : 'Practise first: what didn’t go well shows up here, with the idea to reread.')}</p>`}</section>`;
    const left = n - e.tried.length;
    const nextU = v.units[i + 1];
    const primary = again.length ? btn(inLang(`Try ${plural(again.length, 'question')} again`, `Làm lại ${again.length} câu`), { v: 'primary', icon: 'retry', act: 'ln-retry-all', data: { space: sp.id, unit: u.id } })
      : left ? btn(inLang(`Practise ${plural(left, 'more question')}`, `Luyện thêm ${left} câu`), { v: 'primary', iconRight: 'arrow-right', href: unitHref(sp, u, { step: 'practice' }) })
        : nextU ? btn(inLang(`Continue to Unit ${i + 2}`, `Sang phần ${i + 2}`), { v: 'primary', iconRight: 'arrow-right', href: unitHref(sp, nextU) }) : btn('Back to learning', { v: 'primary', href: href(sp) });
    const share = linkBtn('Share a note about this unit', { act: 'sd-new', data: { space: sp.id, unit: u.id, kind: 'note', docs: u.docs.map(x => x.doc).join(',') } });
    const moreBtn = !left && !again.length && u.canMore ? btn('More practice', { icon: 'sparkles', act: 'ln-more', data: { space: sp.id, unit: u.id }, loading: S.ui.lnMore === u.id }) : '';
    return `${record}${lookAgain}<div class="ln-finish">${share}<span class="grow"></span>${moreBtn}${primary}</div>`;
  }

  X.learnUnit = (sp, ctx) => {
    const v = view(sp), i = v ? v.units.findIndex(u => u.id === ctx.query.unit) : -1, u = v?.units[i];
    crumbs([{ label: sp.name, to: href(sp) }, { label: u ? u.title : 'Learning' }]);
    if (!u) { pageHeader({ title: 'Learning' }); return `<div class="page">${emptyState({ icon: 'route', title: 'This unit isn’t available', desc: 'The learning content may have changed, or its sources aren’t shared with you.', actions: btn('Back to learning', { href: href(sp) }), boxed: true })}</div>`; }
    const since = visit(sp, u), step = STEPS.some(s => s[0] === ctx.query.step) ? ctx.query.step : 'understand';
    const e = evidence(sp, u), st = STATE[e.state];
    const ask = X.spaceAssistButton?.(sp) ? btn('Ask about this unit', { icon: 'sparkles', act: 'sa-open', data: { space: sp.id, unit: u.id, docs: u.docs.map(x => x.doc).join(',') } }) : '';
    pageHeader({ title: u.title, actions: ask });
    const body = step === 'practice' ? practice(sp, ctx, v, u, i, since) : step === 'review' ? review(sp, ctx, v, u, i) : understand(sp, ctx, v, u, i, since);
    return `<div class="page ln-page">
      <header class="ln-unit-head">
        <p class="ln-kicker">${esc(inLang(`Unit ${i + 1} of ${v.units.length}`, `Phần ${i + 1}/${v.units.length}`))}${st ? ' ' + chip(st[0], { size: 'sm', tone: st[1] }) : ''}${u.hidden ? ' ' + chip('Hidden from members', { size: 'sm', icon: 'eye-off' }) : ''}</p>
        <h1 class="ln-unit-head__title" translate="no">${esc(u.title)}</h1>
        ${u.summary ? `<p class="ln-unit-head__sum" translate="no">${esc(u.summary)}</p>` : ''}
        ${(u.concepts || []).length ? `<p class="ln-concepts"><span class="ln-concepts__label">${esc('Concepts')}</span>${u.concepts.map(c => `<span class="ln-concepts__chip" translate="no">${esc(c)}</span>`).join('')}</p>` : ''}
      </header>
      ${stepper(sp, u, step, e)}
      ${gate({ loading: () => skelRows(5), ok: () => `<div class="ln-step-body">${body}</div>` })}
    </div>`;
  };

  /* ═══════════════ The assistant, in a unit: grounded, and guiding rather than answering ═══════════════ */
  function cites() { const list = []; return { list, ref: c => { list.push({ n: list.length + 1, item: c.item, highlights: c.page ? [{ pageNumber: c.page }] : [], quote: c.quote || '' }); return ` [${list.length}]`; } }; }
  X.learnStarters = (sp, unitId) => {
    const u = view(sp)?.units.find(x => x.id === unitId); if (!u) return [];
    return [
      { mode: 'explain', icon: 'lightbulb', label: inLang('Explain the key ideas simply', 'Giải thích các ý chính cho dễ hiểu') },
      { mode: 'example', icon: 'file-text', label: inLang('Walk me through an example from the sources', 'Cho mình một ví dụ có lời giải trong tài liệu') },
      { mode: 'mistakes', icon: 'alert', label: inLang('What do people often get wrong here?', 'Phần này hay sai ở đâu?') },
      u.background ? { mode: 'background', icon: 'globe', label: inLang('Where is this used outside the course?', 'Kiến thức này dùng ở đâu ngoài môn học?') } : null,
    ].filter(Boolean);
  };
  /** The assistant's answer inside a unit. The preview has no model: the shape is real, the words are the unit's own (its cited
      ideas, examples, hints and explanations). Returns null when the unit has nothing to say (the space-wide answer takes over). */
  X.learnAnswer = (sp, unitId, r) => {
    const u = view(sp)?.units.find(x => x.id === unitId); if (!u) return null;
    const c = cites(), mode = r.mode || '';
    if (mode === 'explain') return { text: `**${u.title}**\n${u.points.map(p => `- ${p.text}${c.ref(p.cite)}`).join('\n')}\n\n${inLang('Want to check yourself? Try the practice: I’ll give hints rather than answers.', 'Muốn tự kiểm tra? Hãy thử phần luyện tập: mình sẽ gợi ý thay vì đưa đáp án.')}`, citations: c.list };
    if (mode === 'example') {
      if (!u.examples.length) return { none: true, text: inLang('The sources for this unit have no worked example, and I won’t write one as if it came from them. You can ask the group, or practise: every question I write is marked as AI-generated.', 'Tài liệu của phần này không có ví dụ có lời giải, và mình sẽ không tự viết rồi coi như từ tài liệu. Bạn có thể hỏi nhóm, hoặc luyện tập: câu nào mình soạn đều được đánh dấu do AI tạo.'), citations: [], next: [{ label: 'Ask the group', act: 'sd-new', data: { space: sp.id, unit: u.id } }] };
      return { text: u.examples.map(x => `**${x.title}**\n${x.text}${c.ref(x.cite)}`).join('\n\n'), citations: c.list };
    }
    if (mode === 'mistakes') {
      const qs = u.practice.filter(q => q.explain).slice(0, 4);
      if (!qs.length) return null;
      return { text: `${inLang('What the explanations in this unit warn about:', 'Những lỗi mà lời giải trong phần này lưu ý:')}\n${qs.map(q => `- ${q.explain}${q.from ? c.ref({ item: q.from.doc, page: q.from.page, quote: q.q }) : q.basis ? c.ref({ item: q.basis.doc, page: q.basis.page, quote: '' }) : ''}`).join('\n')}`, citations: c.list };
    }
    if (mode === 'background') return u.background ? { text: u.background, background: true, citations: [] } : null;
    if (r.concept) {
      // A concept the member is stuck on: the document's words, the explanation said another way, the trap, then a question
      // that makes them think — not a longer lecture.
      const lc = u.lesson?.find(x => x.id === r.concept); if (!lc) return null;
      const ask = lc.example?.steps.find(s => s.ask)?.ask;
      return { text: `**${lc.title}**\n${inLang('The document says:', 'Tài liệu viết:')} “${lc.source.quote}”${c.ref(lc.source)}\n\n${inLang('Another way to see it:', 'Nói cách khác:')} ${lc.simpler || lc.explain}${lc.pitfall ? `\n\n**${inLang('Watch out', 'Cẩn thận')}:** ${lc.pitfall}` : ''}${ask ? `\n\n${inLang('Try this before reading on:', 'Thử trả lời trước khi đọc tiếp:')} ${ask}` : ''}`, citations: c.list, guide: true };
    }
    if (r.practice) {
      const q = u.practice.find(x => x.id === r.practice); if (!q) return null;
      const pt = q.revisit != null && u.points.find(p => p.k === q.revisit);
      return { text: `${inLang('Let’s work it out rather than jump to the answer.', 'Mình cùng làm từng bước thay vì xem đáp án ngay nhé.')}\n\n**${inLang('Hint', 'Gợi ý')}:** ${q.hint}${pt ? `\n\n${inLang('The idea it rests on:', 'Ý chính cần dùng:')} ${pt.text}${c.ref(pt.cite)}` : ''}\n\n${inLang('Try it in the question, then check your answer. The full solution is there when you’re ready.', 'Hãy thử làm trong câu hỏi rồi kiểm tra đáp án. Lời giải đầy đủ luôn ở đó khi bạn cần.')}`, citations: c.list, guide: true };
    }
    // A free question: the unit's ideas and examples that share its words, cited; nothing found → null.
    const words = String(r.text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2);
    if (!words.length) return null;
    const hit = s => words.filter(w => String(s).toLowerCase().includes(w)).length;
    const pts = [...u.points.map(p => ({ t: p.text, cite: p.cite, s: hit(p.text) })), ...u.examples.map(x => ({ t: `${x.title}: ${x.text}`, cite: x.cite, s: hit(x.title + ' ' + x.text) }))].filter(x => x.s >= 2 || (x.s && words.length <= 2)).sort((a, b) => b.s - a.s).slice(0, 3);
    if (!pts.length) return null;
    return { text: pts.map(x => `- ${x.t}${c.ref(x.cite)}`).join('\n'), citations: c.list };
  };

  /* ═══════════════ Actions ═══════════════ */
  const ctxOf = el => { const sp = spaceById(el.dataset.space), v = sp && view(sp), u = v?.units.find(x => x.id === el.dataset.unit); return { sp, v, u, q: u?.practice.find(x => x.id === el.dataset.q) }; };
  const mustJoin = sp => { if (isMember(sp) && !isVisitor()) return false; A['sp-join-now']({ dataset: { id: sp.id } }); return true; };
  A['ln-cite'] = el => {
    const { u } = ctxOf(el); if (!u) return;
    const k = +el.dataset.k, kind = el.dataset.kind, lc = u.lesson?.[k];
    const c = kind === 'example' ? u.examples[k]?.cite : kind === 'csource' ? lc?.source : kind === 'cexample' ? lc?.example?.cite : u.points.find(p => p.k === k)?.cite;
    if (c) X.openCitation(cite1(c), { n: 1 });
  };
  A['ln-qsrc'] = el => { const { q } = ctxOf(el); const s = q?.from ? { item: q.from.doc, page: q.from.page, quote: q.q } : q?.basis ? { item: q.basis.doc, page: q.basis.page, quote: '' } : null; if (s) X.openCitation(cite1(s), { n: 1 }); };
  /** Done reading: recorded as read (never as understood), then practice. */
  A['ln-understood'] = el => {
    const { sp, u } = ctxOf(el); if (!u) return;
    if (isMember(sp) && !isVisitor()) { const x = upW(sp, u); x.understood ??= Date.now(); persist(); }
    go(unitHref(sp, u, { step: 'practice' }));
  };
  A['ln-goq'] = el => { const { sp, u } = ctxOf(el); if (u) go(unitHref(sp, u, { step: 'practice', q: el.dataset.k })); };
  /** Back to a concept in the lesson: Understand, with that concept open and in view. */
  function gotoConcept(sp, u, cid) {
    (S.ui.lnOpenC ??= {})[sp.id + ':' + u.id] = cid;
    goThen(unitHref(sp, u), () => document.getElementById('ln-c-' + cid)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }
  A['ln-goto-concept'] = (el, ev) => { ev?.preventDefault?.(); const { sp, u } = ctxOf(el); if (u) gotoConcept(sp, u, el.dataset.c); };
  /** Reread a key idea: in a unit with a lesson, the concept that teaches it; otherwise the idea itself. */
  A['ln-goto-point'] = (el, ev) => {
    ev?.preventDefault?.(); const { sp, u } = ctxOf(el); if (!u) return;
    const c = u.lesson?.find(x => x.point === +el.dataset.k); if (c) { gotoConcept(sp, u, c.id); return; }
    S.ui.lnFocus = `${u.id}:${el.dataset.k}`; goThen(unitHref(sp, u), () => document.getElementById('ln-pt-' + el.dataset.k)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };
  A['ln-pick'] = el => { const f = qState(el.dataset.q); if (f.done) return; f.choice = +el.dataset.k; refresh(); };
  A['ln-hint'] = el => { const { sp, u, q } = ctxOf(el); if (!q) return; qState(q.id).hint = true; refresh(); };
  /** Record one attempt: the latest result counts, earlier tries are counted, a hint is remembered. */
  function record(sp, u, q, result) {
    const f = qState(q.id), x = upW(sp, u), prev = x.attempts[q.id];
    x.attempts[q.id] = { result, hint: !!f.hint, at: Date.now(), tries: (prev?.tries || 0) + 1 };
    x.opened ??= Date.now(); progW(sp).last = u.id; f.done = true; f.retry = false; persist();
  }
  A['ln-check'] = el => {
    const { sp, u, q } = ctxOf(el); if (!q || mustJoin(sp)) return;
    const f = qState(q.id);
    if (q.type === 'choice' && f.choice == null) { toast('Choose an answer first', { tone: 'danger' }); return; }
    if (q.type === 'short' && !String(f.text || '').trim()) { $('#ln-a-' + q.id)?.focus(); toast('Type an answer first', { tone: 'danger' }); return; }
    const ok = q.type === 'choice' ? f.choice === q.correct : (q.accept || []).some(a => norm(a) === norm(f.text));
    record(sp, u, q, ok ? 'correct' : 'incorrect'); refresh();
  };
  A['ln-reveal'] = el => { const { sp, q } = ctxOf(el); if (!q || mustJoin(sp)) return; qState(q.id).open = true; refresh(); };
  A['ln-self'] = el => { const { sp, u, q } = ctxOf(el); if (!q || mustJoin(sp)) return; record(sp, u, q, el.dataset.value); refresh(); };
  A['ln-retry'] = el => {
    const { sp, u, q } = ctxOf(el); if (!q) return;
    Object.assign(qState(q.id), { choice: null, text: q.type === 'open' ? qState(q.id).text : '', hint: false, open: false, done: false, retry: true });
    if (el.dataset.go) go(unitHref(sp, u, { step: 'practice', q: u.practice.indexOf(q) })); else refresh();
  };
  A['ln-retry-all'] = el => {
    const { sp, u } = ctxOf(el); if (!u) return;
    const e = evidence(sp, u), again = [...e.wrong, ...e.partly];
    again.forEach(q => Object.assign(qState(q.id), { choice: null, hint: false, open: false, done: false, retry: true }));
    go(unitHref(sp, u, { step: 'practice', q: u.practice.indexOf(again[0]) }));
  };
  /** More practice: written once from the unit's sources (prototype: the unit's prepared AI questions), kept for everyone. */
  A['ln-more'] = async el => {
    const { sp, u } = ctxOf(el); if (!u || S.ui.lnMore) return;
    S.ui.lnMore = u.id; refresh(); await sleep(1100);
    S.ui.lnMore = null; (sp.learning.more ??= {})[u.id] = { at: Date.now(), by: me().id };
    H().audit('Generated practice questions', `${sp.name}: ${u.title}`); persist();
    go(unitHref(sp, u, { step: 'practice', q: u.practice.length }));
    toast(inLang('Added 2 AI-generated questions for everyone here', 'Đã thêm 2 câu do AI tạo cho mọi người trong cộng đồng'));
  };

  /* ── The lesson inside Understand ── */
  const conceptOf = el => { const r = ctxOf(el), c = r.u?.lesson?.find(x => x.id === el.dataset.c); return { ...r, c }; };
  const keyOf = (sp, u) => sp.id + ':' + u.id;
  /** A quick-check result: the member's evidence (prototype for visitors: kept for the visit only). The concept stays open so
      the feedback is read before moving on. */
  function recordCheck(sp, u, c, result) {
    (S.ui.lnOpenC ??= {})[keyOf(sp, u)] = c.id;
    if (isMember(sp) && !isVisitor()) {
      const x = upW(sp, u); x.checks ??= {}; x.checks[c.id] = { result, at: Date.now() }; x.opened ??= Date.now(); progW(sp).last = u.id;
      if (u.lesson.every(y => x.checks[y.id])) x.understood ??= Date.now();
      persist();
    } else ((S.ui.lnTry ??= {})[u.id] ??= {})[c.id] = { result, at: Date.now() };
  }
  A['ln-copen'] = el => { const { sp, u, c } = conceptOf(el); if (!c) return; const m = (S.ui.lnOpenC ??= {}), open = openConcept(sp, u); m[keyOf(sp, u)] = open === c.id ? null : c.id; refresh(); };
  A['ln-simpler'] = el => { const { c } = conceptOf(el); if (c) { cState(c.id).simpler = true; refresh(); } };
  A['ln-wstep'] = el => { const { c } = conceptOf(el); if (c) { cState(c.id).steps++; refresh(); } };
  A['ln-wall'] = el => { const { c } = conceptOf(el); if (c) { cState(c.id).steps = c.example.steps.length; refresh(); } };
  A['ln-cpick'] = el => { const { c } = conceptOf(el); if (c) { cState(c.id).pick = +el.dataset.k; refresh(); } };
  A['ln-ccheck'] = el => {
    const { sp, u, c } = conceptOf(el); if (!c) return;
    const f = cState(c.id); if (f.pick == null) { toast('Choose an answer first', { tone: 'danger' }); return; }
    recordCheck(sp, u, c, f.pick === c.check.correct ? 'correct' : 'incorrect'); refresh();
  };
  A['ln-cskip'] = el => { const { sp, u, c } = conceptOf(el); if (c) { recordCheck(sp, u, c, 'skipped'); refresh(); } };
  A['ln-cretry'] = el => {
    const { sp, u, c } = conceptOf(el); if (!c) return;
    cState(c.id).pick = null;
    const x = isMember(sp) && !isVisitor() ? upOf(sp, u)?.checks : S.ui.lnTry?.[u.id];
    if (x) delete x[c.id]; persist(); refresh();
  };
  /** On to the next concept (or the summary), keeping the place in view. */
  A['ln-cnext'] = el => {
    const { sp, u } = conceptOf(el); if (!u) return;
    (S.ui.lnOpenC ??= {})[keyOf(sp, u)] = el.dataset.to || null; refresh();
    requestAnimationFrame(() => document.getElementById(el.dataset.to ? 'ln-c-' + el.dataset.to : 'ln-recap')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  /* ── Contributions from where the learning happens: a solution, a correction. Nothing is shared without the member's say. ── */
  A['ln-solution'] = el => {
    const { sp, u, q } = ctxOf(el); if (!q || mustJoin(sp)) return;
    S.ui.lnSol = { space: sp.id, unit: u.id, q: q.id, title: inLang(`Solution: ${short(q.q, 80)}`, `Lời giải: ${short(q.q, 80)}`), text: q.type === 'open' ? qState(q.id).text || '' : '', busy: false, tried: false };
    openModal('ln-solution', {});
  };
  M['ln-solution'] = () => {
    const f = ui('lnSol'), sp = spaceById(f.space), u = view(sp)?.units.find(x => x.id === f.unit), q = u?.practice.find(x => x.id === f.q);
    if (!q) return { title: 'Not available', body: '' };
    const err = f.tried && !f.text.trim() ? 'Write your solution first.' : '';
    return {
      title: 'Share your solution', icon: 'share', size: 'lg',
      desc: esc('Members see it under this question and in Discussion, with your name. Your answers and results stay private.'),
      body: `<div class="ln-quote"><p class="ln-quote__label">${esc(inLang(`Question in ${u.title}`, `Câu hỏi trong ${u.title}`))}</p><p translate="no">${esc(q.q)}</p></div>
        ${field({ id: 'lns-text', label: 'Your solution', required: true, error: err, desc: 'Show the steps. Say where it differs from the given solution, if it does.', control: textarea({ id: 'lns-text', bind: 'lnSol.text', value: f.text, rows: 6, attrs: `maxlength="4000" data-autofocus ${err ? 'aria-invalid="true"' : ''}` }) })}`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn('Share', { v: 'primary', icon: 'share', act: 'ln-solution-go', loading: f.busy }),
    };
  };
  A['ln-solution-go'] = async () => {
    const f = ui('lnSol'), sp = spaceById(f.space); if (!sp || f.busy) return;
    f.tried = true; if (!f.text.trim()) { refreshLayer(); $('#lns-text')?.focus(); return; }
    f.busy = true; refreshLayer(); await sleep(350);
    const u = view(sp)?.units.find(x => x.id === f.unit);
    const p = { id: uid('po'), kind: 'solution', unit: f.unit, practice: f.q, by: me().id, at: Date.now(), title: f.title, text: f.text.trim(), docs: u ? u.docs.map(x => x.doc).slice(0, 2) : [], replies: [], confirms: [] };
    (sp.posts ??= []).unshift(p);
    H().audit('Shared a solution', `${sp.name}: ${f.title}`); persist(); closeModal(); refresh();
    toast('Shared with the community', { action: { label: 'Undo', run: () => { sp.posts = sp.posts.filter(x => x !== p); persist(); refresh(); } } });
  };
  A['ln-correct'] = el => {
    const { sp, u } = ctxOf(el); if (!u || mustJoin(sp)) return;
    S.ui.lnFix = { space: sp.id, unit: u.id, k: +el.dataset.k, text: '', doc: '', busy: false, tried: false };
    openModal('ln-correct', {});
  };
  M['ln-correct'] = () => {
    const f = ui('lnFix'), sp = spaceById(f.space), u = view(sp)?.units.find(x => x.id === f.unit), pt = u?.points.find(p => p.k === f.k);
    if (!pt) return { title: 'Not available', body: '' };
    const err = f.tried && !f.text.trim() ? 'Say what should change.' : '';
    const docs = X.spaceDocs(sp);
    return {
      title: 'Suggest a correction', icon: 'pencil', size: 'lg',
      desc: esc('The organisers decide. Until they do, members see it as a suggestion, not a change.'),
      body: `<div class="ln-quote"><p class="ln-quote__label">${esc(inLang(`Key idea ${f.k + 1} in ${u.title}`, `Ý chính ${f.k + 1} trong ${u.title}`))}</p><p translate="no">${esc(pt.text)}</p></div>
        ${field({ id: 'lnf-text', label: 'What should it say?', required: true, error: err, control: textarea({ id: 'lnf-text', bind: 'lnFix.text', value: f.text, rows: 4, attrs: 'maxlength="2000" data-autofocus' }) })}
        ${field({ id: 'lnf-doc', label: 'Source that backs it', optional: true, control: select({ id: 'lnf-doc', bind: 'lnFix.doc', value: f.doc, options: [['', 'None'], ...docs.map(d => [d.id, docTitle(d)])] }) })}`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn('Send suggestion', { v: 'primary', icon: 'send', act: 'ln-correct-go', loading: f.busy }),
    };
  };
  A['ln-correct-go'] = async () => {
    const f = ui('lnFix'), sp = spaceById(f.space); if (!sp || f.busy) return;
    f.tried = true; if (!f.text.trim()) { refreshLayer(); $('#lnf-text')?.focus(); return; }
    f.busy = true; refreshLayer(); await sleep(350);
    const u = learningOf(sp)?.units.find(x => x.id === f.unit);
    const p = { id: uid('po'), kind: 'correction', unit: f.unit, point: f.k, by: me().id, at: Date.now(), title: inLang(`Correction to key idea ${f.k + 1}: ${short(u?.title, 60)}`, `Sửa ý chính ${f.k + 1}: ${short(u?.title, 60)}`), text: f.text.trim(), docs: f.doc ? [f.doc] : [], replies: [] };
    (sp.posts ??= []).unshift(p);
    H().audit('Suggested a correction', `${sp.name}: ${p.title}`); persist(); closeModal(); refresh();
    toast('Sent to the organisers', { action: { label: 'Undo', run: () => { sp.posts = sp.posts.filter(x => x !== p); persist(); refresh(); } } });
  };
})();

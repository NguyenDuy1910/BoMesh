/* Space path: the community's main component (docs/COMMUNITY.md). From the documents the admin added, the assistant builds
   one path — stages in order, what to read in each (pages, why), its key points (each cited) and review questions (each
   with where it comes from) — and the space's home page (/space/:id) is that path. The same component for every space; only
   its name follows the space's type (study path, reading path, onboarding path, guide) and its content the documents.
   - A space without a stored path gets one built now from the workspace's classification of its documents (one stage per
     topic): any pile of documents becomes a path. No documents: the page says how the path appears.
   - Documents members add later join the stage they belong to; a stage shows only documents the caller can open, and a
     stage left with none isn't shown. The preview's lifecycle journeys show the path on day one (the admin's seed only).
   - Progress is the member's own: stages done and how each review question went (Got it · Not sure · Couldn't do it). Only
     they see it; nothing is graded.
   - Stage page (/space/:id?stage=…[&view=learn|review|discuss]): Learn (key points, documents in order, Mark as done),
     Review (questions, solution on demand, the member's own mark), Discussions (posts about its documents).
   Data: sp.guide { title, intro, builtAt, reviewed { by, at }, stages [{ id, title, goal, minutes, docs [{ doc, pages, why }],
   points [{ text, cite { item, page, quote } }], review [{ id, q, answer, from? { doc, page, label } }] }] } (data/communities.js);
   sp.progress[userId] { done: [stageId], marks: { questionId: ok | unsure | no } }.
   Exports: X.spaceOverview(sp, ctx), X.spaceStage(sp, ctx), X.pathNavLabel(sp), X.spacePathBuild(id). Prefix: pa-. */
(() => {
  'use strict';
  const H = () => X.sp;
  const KIND = { course: 'Learning path', study: 'Study path', research: 'Reading path', practice: 'Onboarding path', team: 'Onboarding path', project: 'Onboarding path', office: 'Guide' };
  const kindLabel = sp => KIND[sp.type] || 'Path';
  X.pathNavLabel = sp => (sp.type === 'office' ? 'Guide' : 'Path');
  const isMember = sp => !!spaceRole(sp) || canManageSpace(sp);
  const href = (sp, q = {}) => { const s = new URLSearchParams(q).toString(); return `/space/${sp.id}${s ? '?' + s : ''}`; };
  const relLow = ts => rel(ts).replace(/^(Just now|Yesterday)$/, m => m.toLowerCase());
  const hours = m => (m >= 60 ? inLang(`About ${Math.round(m / 30) / 2} h`, `Khoảng ${String(Math.round(m / 30) / 2).replace('.', ',')} giờ`) : inLang(`About ${m} min`, `Khoảng ${m} phút`));

  /* ═══════════════ Model ═══════════════ */
  /** A path built now from the documents: one stage per topic of the classification that files most of them, the most-read
      documents first, their summaries as points and one self-check question per document (written by the assistant). */
  function build(sp, docs) {
    if (!docs.length) return null;
    const t = X.spaceTopics?.(docs), taken = new Set();
    const groups = t ? t.items.slice(0, 6).map(x => ({ title: conceptName(x.id), docs: docs.filter(d => resConcepts(d).includes(x.id)) })) : [{ title: inLang('The documents', 'Các tài liệu'), docs }];
    const stages = groups.map((g, i) => {
      const ds = g.docs.filter(d => !taken.has(d.id)).sort((a, b) => (b.views || 0) - (a.views || 0) || b.updated - a.updated).slice(0, 4);
      ds.forEach(d => taken.add(d.id));
      const told = ds.filter(d => d.summary).slice(0, 3);
      return { id: `a${i + 1}`, title: g.title, goal: '', minutes: Math.max(30, Math.round(ds.reduce((n, d) => n + (d.pages || 4), 0) * 3 / 30) * 30),
        docs: ds.map(d => ({ doc: d.id, pages: '', why: '' })),
        points: told.map(d => ({ text: d.summary, cite: { item: d.id, page: 1, quote: d.summary } })),
        review: told.map((d, j) => ({ id: `a${i + 1}-q${j + 1}`, q: inLang(`What are the main points of “${docTitle(d)}”?`, `Ý chính của “${docTitle(d)}” là gì?`), answer: d.summary })) };
    }).filter(s => s.docs.length);
    return { title: '', intro: '', builtAt: sp.created || NOW, stages };
  }
  /** The path as the caller sees it: stage documents, points and questions limited to the documents they can open now. */
  function path(sp) {
    const docs = X.spaceDocs(sp), ids = new Set(docs.map(d => d.id)), g = sp.guide || build(sp, docs);
    if (!g) return null;
    const stages = g.stages.map(s => ({ ...s, docs: s.docs.filter(x => ids.has(x.doc)), points: s.points.filter(p => ids.has(p.cite.item)), review: s.review.filter(r => !r.from || ids.has(r.from.doc)) })).filter(s => s.docs.length);
    return stages.length ? { ...g, stages, docs, auto: !sp.guide } : null;
  }
  const prog = sp => sp.progress?.[me().id] || { done: [], marks: {} };
  const progW = sp => ((sp.progress ??= {})[me().id] ??= { done: [], marks: {} });
  const isDone = (sp, s) => isMember(sp) && prog(sp).done.includes(s.id);
  const current = (sp, p) => (isMember(sp) ? p.stages.find(s => !isDone(sp, s)) : p.stages[0]) || null;
  const gotIt = (sp, s) => s.review.filter(r => prog(sp).marks[r.id] === 'ok').length;
  const stageMeta = s => [plural(s.docs.length, 'document'), s.review.length ? inLang(`${s.review.length} review ${s.review.length === 1 ? 'question' : 'questions'}`, `${s.review.length} câu ôn`) : '', s.minutes ? hours(s.minutes) : ''].filter(Boolean);
  const metaLine = parts => `<span class="pa-meta">${parts.map(x => `<span>${x}</span>`).join('')}</span>`;
  const cite1 = c => [{ n: 1, item: c.item, highlights: c.page ? [{ pageNumber: c.page }] : [], quote: c.quote || '' }];

  /* ═══════════════ Home: the space and its path ═══════════════ */
  function hero(sp, ctx) {
    const t = spaceType(sp.type), first = X.spaceShown && S.ui.spAsOf?.[sp.id];
    const n = first ? sp.members.filter(m => H().isStaffRole(sp, m.role)).length : Math.max(sp.memberCount || 0, sp.members.length);
    const admins = sp.members.filter(m => H().isStaffRole(sp, m.role)).map(m => H().personName(m.user));
    const join = ctx.visitor && H().joinMode(sp) === 'open' && sp.type !== 'office' ? btn('Join', { v: 'primary', icon: 'user-plus', act: 'sp-join-now', data: { id: sp.id } }) : '';
    return `<header class="pa-hero" id="page-hero">
      <span class="pa-hero__mark">${X.spaceMark(sp, 52)}</span>
      <div class="pa-hero__body">
        <h1 class="pa-hero__name" translate="no">${esc(sp.name)}</h1>
        ${sp.desc ? `<p class="pa-hero__desc" translate="no">${esc(sp.desc)}</p>` : ''}
        <p class="pa-meta pa-hero__meta"><span>${esc(t.label)}</span><a href="#/space/${sp.id}?tab=people">${esc(plural(n, 'member'))}</a>${admins.length ? `<span translate="no">${esc(inLang(`Run by ${admins.slice(0, 2).join(', ')}`, `Quản lý: ${admins.slice(0, 2).join(', ')}`))}</span>` : ''}</p>
      </div>
      ${join ? `<div class="pa-hero__acts">${join}</div>` : ''}
    </header>`;
  }
  /** One stage on the path. The current one opens: what it covers, its documents, and the one way in. */
  function step(sp, ctx, p, s, i, cur) {
    const done = isDone(sp, s), open = cur && s.id === cur.id;
    const to = href(sp, { stage: s.id });
    const focus = open ? `<div class="pa-focus">
        ${s.points.length ? `<ul class="pa-focus__points" translate="no">${s.points.slice(0, 3).map(pt => `<li>${esc(pt.text)}</li>`).join('')}</ul>` : ''}
        <div class="pa-focus__docs">${s.docs.slice(0, 4).map(x => { const d = docById(x.doc); return `<button type="button" class="pa-doc" data-act="sk-doc" ${dataAttrs({ id: d.id, space: sp.id })}>${fileIcon(d.type, 'sm')}<span class="truncate" translate="no">${esc(docTitle(d))}</span></button>`; }).join('')}</div>
        <div class="pa-focus__acts">${btn(done ? 'Open' : isMember(sp) && (prog(sp).done.length || Object.keys(prog(sp).marks).length) ? 'Continue' : 'Start this stage', { v: isMember(sp) ? 'primary' : 'secondary', iconRight: 'arrow-right', href: to })}${s.review.length ? btn(inLang(`Review · ${s.review.length} questions`, `Ôn tập · ${s.review.length} câu`), { v: 'ghost', icon: 'check-circle', href: href(sp, { stage: s.id, view: 'review' }) }) : ''}</div>
      </div>` : '';
    return `<li class="${cx('pa-step', done && 'is-done', open && 'is-current')}">
      <span class="pa-step__marker" aria-hidden="true">${done ? ic('check', 'i-sm') : i + 1}</span>
      <div class="pa-step__body">
        <a class="pa-step__title" href="#${to}"><span class="sr-only">${esc(inLang(`Stage ${i + 1}: `, `Chặng ${i + 1}: `))}</span><span translate="no">${esc(s.title)}</span></a>
        ${s.goal ? `<p class="pa-step__goal" translate="no">${esc(s.goal)}</p>` : ''}
        ${metaLine([...stageMeta(s).map(esc), done ? `<span class="pa-done">${ic('check', 'i-xs')}${esc('Done')}</span>` : ''].filter(Boolean))}
        ${focus}
      </div>
    </li>`;
  }
  function provenance(sp, p) {
    const by = p.reviewed && `<span translate="no">${esc(inLang(`Reviewed by ${H().personName(p.reviewed.by)}`, `${H().personName(p.reviewed.by)} đã xem lại`))}</span>`;
    return `<p class="pa-prov">${ic('sparkles', 'i-xs')}<span>${esc(inLang(`Built by the assistant from ${plural(p.docs.length, 'document')}`, `Trợ lý dựng từ ${p.docs.length} tài liệu`))}</span><span>${esc(`Updated ${relLow(Math.max(p.builtAt || 0, ...p.docs.map(d => d.contributed?.at || 0)))}`)}</span>${by || ''}</p>`;
  }
  function pathView(sp, ctx, p) {
    const cur = current(sp, p), title = p.title || inLang(`${p.stages.length} stages from ${plural(p.docs.length, 'document')}`, `${p.stages.length} chặng từ ${p.docs.length} tài liệu`);
    const menu = ctx.manage ? iconBtn('more', 'Path options', { menu: 'pa-menu', data: { space: sp.id } }) : '';
    return `<section class="pa-path" aria-labelledby="pa-title">
      <div class="pa-path__head"><div class="grow"><p class="pa-kicker">${esc(kindLabel(sp))}</p><h2 class="pa-path__title" id="pa-title" ${p.title ? 'translate="no"' : ''}>${esc(title)}</h2>${provenance(sp, p)}</div>${menu}</div>
      ${p.intro ? `<p class="pa-intro" translate="no">${esc(p.intro)}</p>` : ''}
      <ol class="pa-steps">${p.stages.map((s, i) => step(sp, ctx, p, s, i, cur)).join('')}</ol>
    </section>`;
  }
  function emptyPath(sp, ctx) {
    return `<section class="pa-path pa-empty"><p class="pa-kicker">${esc(kindLabel(sp))}</p><h2 class="pa-path__title">${esc('The path appears once there are documents')}</h2>
      <p class="pa-intro">${esc('Add a syllabus, papers, handbooks — whatever members should learn from. The assistant reads them and builds the path: stages in order, what to read in each, the key points and review questions.')}</p>
      ${ctx.visitor ? '' : `<div class="pa-focus__acts">${H().addMaterials(sp, ctx.manage ? 'primary' : 'secondary')}</div>`}</section>`;
  }
  /** While the assistant builds the path: what it is doing, step by step (Prototype: a few seconds). */
  const BUILD = ['Reading the documents', 'Grouping them by topic', 'Putting the stages in order', 'Writing key points and review questions'];
  function buildingView(sp, b) {
    const n = X.spaceDocs(sp).length;
    return `<section class="pa-path pa-building" role="status" aria-live="polite"><p class="pa-kicker">${esc(kindLabel(sp))}</p><h2 class="pa-path__title">${esc(inLang(`Building the path from ${plural(n, 'document')}`, `Đang dựng lộ trình từ ${n} tài liệu`))}</h2>
      <ol class="pa-build">${BUILD.map((l, i) => `<li class="${cx(i < b.step && 'is-done', i === b.step && 'is-now')}">${i < b.step ? ic('check', 'i-sm') : i === b.step ? spinner() : '<span class="pa-build__dot"></span>'}<span>${esc(l)}</span></li>`).join('')}</ol>
      <div class="pa-build__skel">${skelRows(4)}</div></section>`;
  }
  function side(sp, ctx, p) {
    const out = [];
    if (p && isMember(sp)) {
      const n = p.stages.filter(s => isDone(sp, s)).length;
      out.push(`<div class="pa-card"><p class="pa-card__label">${esc('Your progress')}</p><p class="pa-card__big"><b class="num">${n}</b><span>${esc(inLang(` of ${p.stages.length} stages`, ` / ${p.stages.length} chặng`))}</span></p>${progress(p.stages.length ? n / p.stages.length * 100 : 0, '', 'Your progress')}<p class="pa-card__note">${ic('lock', 'i-xs')}<span>${esc('Only you see your progress.')}</span></p></div>`);
    }
    const docs = X.spaceDocs(sp);
    if (docs.length) {
      // What kinds of documents: the workspace's single-label classification (document type) when it files them, else the format.
      const kindScheme = classSchemes().find(s => s.maxLabels === 1 && docs.some(d => resConcepts(d).some(id => conceptById(id)?.scheme === s.id)));
      const kindOf = d => { const id = kindScheme && resConcepts(d).find(c => conceptById(c)?.scheme === kindScheme.id); return id ? [conceptName(id), true] : [typeMeta(d).label, false]; };
      const types = {}; docs.forEach(d => { const [l, own] = kindOf(d); (types[l] ??= { n: 0, own }).n++; });
      const members = docs.filter(d => d.contributed).length;
      out.push(`<div class="pa-block"><p class="pa-card__label">${esc(inLang('Built from', 'Dựng từ'))}</p><ul class="pa-types">${Object.entries(types).sort((a, b) => b[1].n - a[1].n).slice(0, 5).map(([l, t]) => `<li><span ${t.own ? 'translate="no"' : ''}>${esc(l)}</span><span class="num">${t.n}</span></li>`).join('')}</ul>${members ? `<p class="pa-card__note">${esc(inLang(`${members} added by members`, `${members} tài liệu do thành viên thêm`))}</p>` : ''}${linkBtn(`All ${plural(docs.length, 'document')}`, { href: href(sp, { tab: 'documents' }) })}</div>`);
    }
    if (!ctx.visitor) {
      const rows = (X.spaceDiscussionItems?.(sp) || []).slice(0, 3);
      out.push(`<div class="pa-block"><p class="pa-card__label">${esc('In the community')}</p>${rows.length ? list(rows.map(r => X.spaceDiscussionRow(sp, r)), 'list--plain pa-list') + linkBtn('All discussions', { href: href(sp, { tab: 'discussions' }) }) : `<p class="pa-card__note">${esc('Questions, notes and what members make with the assistant appear here.')}</p>${btn('New post', { v: 'ghost', size: 'sm', icon: 'plus', act: 'sd-new', data: { space: sp.id } })}`}</div>`);
    }
    return out.join('');
  }
  X.spaceOverview = (sp, ctx) => {
    const b = S.ui.paBuild?.[sp.id], p = b ? null : path(sp);
    const main = b ? buildingView(sp, b) : p ? pathView(sp, ctx, p) : emptyPath(sp, ctx);
    return hero(sp, ctx) + gate({ loading: () => skelRows(6), ok: () => `<div class="pa-layout"><div class="pa-main">${main}</div><aside class="pa-side" aria-label="${esc('About this path')}">${b ? '' : side(sp, ctx, p)}</aside></div>` });
  };

  /* ═══════════════ A stage ═══════════════ */
  const VIEWS = ['learn', 'review', 'discuss'];
  function learn(sp, p, s, i) {
    const points = s.points.length ? `<section class="pa-sec"><h2 class="pa-sec__title">${esc('Key points')}</h2>
      <ol class="pa-points">${s.points.map((pt, k) => `<li><span translate="no">${esc(pt.text)}</span> <button type="button" class="sd-cite" data-act="pa-cite" ${dataAttrs({ space: sp.id, stage: s.id, k })} aria-label="${esc(`Source ${k + 1}`)}">${k + 1}</button></li>`).join('')}</ol>
      <p class="pa-note">${ic('sparkles', 'i-xs')}<span>${esc('Written by the assistant from the documents below. Open a source before relying on it.')}</span></p></section>` : '';
    const docs = `<section class="pa-sec"><h2 class="pa-sec__title">${esc('Read, in this order')}</h2>${list(s.docs.map((x, k) => {
      const d = docById(x.doc), by = d.contributed ? inLang(`Added by ${H().personName(d.contributed.by)}`, `${H().personName(d.contributed.by)} thêm`) : '';
      const parts = [x.pages && `<span translate="no">${esc(x.pages)}</span>`, x.why && `<span translate="no">${esc(x.why)}</span>`, by && `<span translate="no">${esc(by)}</span>`].filter(Boolean);
      return item({ lead: `<span class="pa-order num">${k + 1}</span>${fileIcon(d.type)}`, title: `<span translate="no">${esc(docTitle(d))}</span>`, desc: metaLine(parts.length ? parts : [esc(typeMeta(d).label)]), act: 'sk-doc', data: { id: d.id, space: sp.id }, lines: 2 });
    }), 'pa-docs')}</section>`;
    return points + docs + finish(sp, p, s, i);
  }
  /** The end of a stage: Mark as done (members), and the next stage. */
  function finish(sp, p, s, i) {
    const next = p.stages[i + 1], done = isDone(sp, s);
    const mark = isMember(sp) ? btn(done ? 'Done' : 'Mark as done', { v: done ? 'secondary' : 'primary', icon: 'check', act: 'pa-done', data: { space: sp.id, stage: s.id }, aria: `aria-pressed="${done}"`, tip: done ? 'Mark as not done' : '' }) : '';
    const nx = next ? `<a class="pa-next" href="#${href(sp, { stage: next.id })}"><span class="pa-next__label">${esc(inLang(`Next · Stage ${i + 2}`, `Tiếp theo · Chặng ${i + 2}`))}</span><span class="pa-next__title" translate="no">${esc(next.title)}</span>${ic('arrow-right', 'i-sm')}</a>` : '';
    return mark || nx ? `<div class="pa-finish">${mark}<span class="grow"></span>${nx}</div>` : '';
  }
  function review(sp, p, s, i) {
    if (!s.review.length) return emptyState({ icon: 'check-circle', title: 'No review questions for this stage', desc: 'Ask the assistant for practice questions from its documents.', boxed: true }) + finish(sp, p, s, i);
    const shown = ui('paShow', {}), member = isMember(sp), marks = prog(sp).marks;
    const head = member ? `<p class="pa-review__head"><b class="num">${gotIt(sp, s)}</b><span>${esc(inLang(` of ${s.review.length} got it`, ` / ${s.review.length} câu làm được`))}</span><span class="pa-card__note">${ic('lock', 'i-xs')}<span>${esc('Only you see your answers.')}</span></span></p>` : '';
    const card = (r, k) => {
      const d = r.from && docById(r.from.doc), open = shown[r.id];
      const src = d ? `<button type="button" class="pa-src" data-act="pa-src" ${dataAttrs({ space: sp.id, stage: s.id, q: r.id })}>${fileIcon(d.type, 'sm')}<span translate="no">${esc(r.from.label || docTitle(d))}</span></button>` : `<span class="pa-src pa-src--ai">${ic('sparkles', 'i-xs')}<span>${esc('Written by the assistant')}</span></span>`;
      const mark = member ? seg({ value: marks[r.id] || '', options: [['ok', 'Got it'], ['unsure', 'Not sure'], ['no', 'Couldn’t do it']], act: 'pa-mark', data: { space: sp.id, q: r.id }, label: 'How did it go?', size: 'sm' }) : '';
      return `<article class="${cx('pa-q', marks[r.id] && 'is-' + marks[r.id])}">
        <div class="pa-q__head"><span class="pa-q__n">${esc(inLang(`Question ${k + 1}`, `Câu ${k + 1}`))}</span>${src}</div>
        <p class="pa-q__text" translate="no">${esc(r.q)}</p>
        ${open ? `<div class="pa-q__answer"><p class="pa-q__label">${esc('Solution')}</p><p translate="no">${esc(r.answer)}</p><p class="pa-note">${ic('sparkles', 'i-xs')}<span>${esc(d ? 'Written by the assistant. Check it against the paper and its answer key.' : 'Written by the assistant from this stage’s documents.')}</span></p></div>
          <div class="pa-q__foot">${mark}<span class="grow"></span>${linkBtn('Hide the solution', { act: 'pa-reveal', data: { q: r.id } })}</div>`
        : `<div class="pa-q__foot">${btn('Show the solution', { size: 'sm', act: 'pa-reveal', data: { q: r.id } })}</div>`}
      </article>`;
    };
    return `${head}<div class="pa-qs">${s.review.map(card).join('')}</div>${finish(sp, p, s, i)}`;
  }
  function discuss(sp, s) {
    const rows = X.spacePostsAbout?.(sp, s.docs.map(x => x.doc)) || [];
    const ask = isMember(sp) ? btn('Ask the group', { v: rows.length ? 'secondary' : 'primary', icon: 'plus', act: 'sd-new', data: { space: sp.id, docs: s.docs.map(x => x.doc).join(',') } }) : '';
    if (!rows.length) return emptyState({ icon: 'message', title: 'No discussions about this stage yet', desc: 'Ask the group what its documents don’t answer.', actions: ask, boxed: true });
    return `${ask ? `<div class="toolbar"><span class="grow"></span>${ask}</div>` : ''}${list(rows.map(r => item({ lead: itemIcon(r.icon, '', 'sm'), title: `<span translate="no">${esc(r.title)}</span>`, desc: r.meta, href: r.href, lines: 2 })), 'sd-list')}`;
  }
  X.spaceStage = (sp, ctx) => {
    const p = path(sp), i = p ? p.stages.findIndex(s => s.id === ctx.query.stage) : -1, s = p?.stages[i];
    crumbs([{ label: sp.name, to: href(sp) }, { label: s ? s.title : kindLabel(sp) }]);
    if (!s) { pageHeader({ title: kindLabel(sp) }); return `<div class="page">${emptyState({ icon: 'route', title: 'This stage isn’t available', desc: 'The path may have been rebuilt, or its documents aren’t shared with you.', actions: btn('Back to the path', { href: href(sp) }), boxed: true })}</div>`; }
    const view = VIEWS.includes(ctx.query.view) ? ctx.query.view : 'learn';
    const ids = s.docs.map(x => x.doc).join(',');
    const ask = X.spaceAssistButton?.(sp) ? btn('Ask about this stage', { icon: 'sparkles', act: 'sa-open', data: { space: sp.id, docs: ids, about: 'docs', q: inLang(`What do I need to know for ${s.title}?`, `Cần nắm gì ở chặng ${s.title}?`) } }) : '';
    pageHeader({ title: s.title, actions: ask });
    const nDisc = (X.spacePostsAbout?.(sp, s.docs.map(x => x.doc)) || []).length;
    // "Review" is a homograph (reviewing a draft elsewhere): its Vietnamese is chosen here (localization-standards §3).
    const tabsHtml = tabs([{ id: 'learn', label: 'Learn' }, { id: 'review', label: inLang('Review', 'Ôn tập'), count: s.review.length || '' }, { id: 'discuss', label: 'Discussions', count: nDisc || '' }], view, '', { act: 'pa-view', label: 'Stage' });
    const body = view === 'review' ? review(sp, p, s, i) : view === 'discuss' ? discuss(sp, s) : learn(sp, p, s, i);
    return `<div class="page pa-stage">
      <header class="pa-stage__head">
        <p class="pa-kicker">${esc(inLang(`Stage ${i + 1} of ${p.stages.length}`, `Chặng ${i + 1} / ${p.stages.length}`))}${isDone(sp, s) ? ` · <span class="pa-done">${ic('check', 'i-xs')}${esc('Done')}</span>` : ''}</p>
        <h1 class="pa-stage__title" translate="no">${esc(s.title)}</h1>
        ${s.goal ? `<p class="pa-stage__goal" translate="no">${esc(s.goal)}</p>` : ''}
        ${metaLine(stageMeta(s).map(esc))}
      </header>
      <div class="pa-stage__tabs" data-space="${esc(sp.id)}" data-stage="${esc(s.id)}">${tabsHtml}</div>
      ${gate({ loading: () => skelRows(5), ok: () => body })}
    </div>`;
  };

  /* ═══════════════ Actions ═══════════════ */
  const stageOf = el => { const sp = spaceById(el.dataset.space), p = sp && path(sp); return { sp, p, s: p?.stages.find(x => x.id === el.dataset.stage) }; };
  A['pa-view'] = el => { const box = el.closest('.pa-stage__tabs'), sp = spaceById(box?.dataset.space); if (sp) go(href(sp, { stage: box.dataset.stage, ...(el.dataset.value === 'learn' ? {} : { view: el.dataset.value }) })); };
  A['pa-cite'] = el => { const { s } = stageOf(el), pt = s?.points[+el.dataset.k]; if (pt) X.openCitation(cite1(pt.cite), { n: 1 }); };
  A['pa-src'] = el => { const { s } = stageOf(el), r = s?.review.find(x => x.id === el.dataset.q); if (r?.from) X.openCitation(cite1({ item: r.from.doc, page: r.from.page, quote: r.q }), { n: 1 }); };
  A['pa-reveal'] = el => { const m = ui('paShow', {}); m[el.dataset.q] = !m[el.dataset.q]; refresh(); };
  A['pa-mark'] = el => {
    const sp = spaceById(el.dataset.space); if (!sp || !isMember(sp)) return;
    const marks = progW(sp).marks, q = el.dataset.q;
    if (marks[q] === el.dataset.value) delete marks[q]; else marks[q] = el.dataset.value;
    persist(); refresh();
  };
  A['pa-done'] = el => {
    const { sp, p, s } = stageOf(el); if (!s || !isMember(sp)) return;
    const pr = progW(sp), was = pr.done.includes(s.id), i = p.stages.indexOf(s), next = p.stages[i + 1];
    pr.done = was ? pr.done.filter(x => x !== s.id) : [...pr.done, s.id];
    persist(); refresh();
    const undo = { label: 'Undo', run: () => { pr.done = was ? [...pr.done, s.id] : pr.done.filter(x => x !== s.id); persist(); refresh(); } };
    if (was) toast('Marked as not done', { action: undo });
    else toast(next ? inLang(`Stage ${i + 1} done`, `Đã xong chặng ${i + 1}`) : 'You finished the path', { action: next ? { label: 'Next stage', run: () => go(href(sp, { stage: next.id })) } : undo });
  };
  /** Rebuild the path from the documents the space has now (its admins). Prototype: the build runs for a few seconds. */
  X.spacePathBuild = id => {
    const sp = spaceById(id); if (!sp) return;
    S.ui.paBuild = { ...(S.ui.paBuild || {}), [id]: { step: 0 } };
    refresh();
    const tick = () => {
      const b = S.ui.paBuild?.[id]; if (!b) return;
      if (b.step < BUILD.length - 1) { b.step++; refresh(); setTimeout(tick, 650); return; }
      delete S.ui.paBuild[id];
      if (sp.guide) sp.guide.builtAt = Date.now();
      persist(); refresh();
    };
    setTimeout(tick, 650);
  };
  MENUS['pa-menu'] = el => {
    const sp = spaceById(el.dataset.space); if (!sp || !canManageSpace(sp)) return [];
    const g = sp.guide, mine = g?.reviewed?.by === me().id;
    return [
      { label: 'Rebuild from the documents', icon: 'refresh', run: () => { H().audit('Rebuilt the path', sp.name); X.spacePathBuild(sp.id); } },
      g && { label: mine ? 'Withdraw my review' : 'Mark as reviewed', icon: 'check-circle', run: () => {
        const prev = g.reviewed; g.reviewed = mine ? null : { by: me().id, at: Date.now() };
        H().audit(mine ? 'Withdrew a path review' : 'Reviewed the path', sp.name); persist(); refresh();
        toast(mine ? 'Review withdrawn' : 'Marked as reviewed', { action: { label: 'Undo', run: () => { g.reviewed = prev; persist(); refresh(); } } });
      } },
    ].filter(Boolean);
  };
})();

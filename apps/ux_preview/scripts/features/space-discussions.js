/* Space discussion (docs/COMMUNITY.md §8): what members add on top of the documents and the learning content, in one list
   (/space/:id?tab=discussions[&post=]): questions, notes, solutions, suggested corrections, announcements and answers
   members shared from the assistant. Posts made while learning carry the unit they belong to (unit; a solution its
   practice question, a correction its key idea) and show there too (features/space-learning.js).
   - Made with the assistant: an answer a member chose to share — an explanation, a study guide, practice questions… Its kind
     is the capability that made it (CAPABILITIES: reusable, domain-neutral). Each keeps its question, its sources and who
     made it; members confirm it after comparing it with the sources (confirms [{ by, at }], never its author). A
     conversation stays private: only the answer someone shares arrives (the space assistant's Share with the community, or a
     chat answer's ⋯ → Share to …). An answer citing someone's private files can't be shared; one citing a document a reader
     can't open is withheld for that reader.
   - Questions: the asker marks the answer. Corrections stay "Not reviewed yet" until the organisers act. Nothing implies an
     expert's or an institution's approval that didn't happen.
   Exports: X.spaceDiscussions(sp, ctx), X.spaceDiscussionItems(sp), X.spacePostKind(p), X.spacePostsAbout(sp, docIds),
   X.spaceShareAnswer(conv, msg), X.spaceShareAnswerOf(sp, { q, text, citations, cap, unit }), X.canShareToSpace(conv, msg).
   Prefix: sd-. */
(() => {
  'use strict';
  const H = () => X.sp;
  const KIND = {
    question: { label: 'Question', plural: 'Questions', icon: 'help' },
    answer: { label: 'Made with the assistant', plural: 'Made with the assistant', icon: 'sparkles' },
    solution: { label: 'Solution', plural: 'Solutions', icon: 'check-circle' },
    note: { label: 'Note', plural: 'Notes', icon: 'note' },
    correction: { label: 'Suggested correction', plural: 'Corrections', icon: 'pencil' },
    announcement: { label: 'Announcement', plural: 'Announcements', icon: 'megaphone' },
  };
  /** What a piece of content is: the capability that made it, else a shared answer. */
  const capOf = p => (p.cap && CAPABILITIES[p.cap]) || { label: 'Shared answer', icon: 'sparkles' };
  const kindOf = p => (p.kind === 'answer' ? { label: capOf(p).label, icon: capOf(p).icon } : KIND[p.kind] || KIND.note);
  X.spacePostKind = kindOf;
  /** The learning unit a post belongs to, as a link back into it. */
  const unitLink = (sp, p) => { const t = p.unit && X.learnUnitTitle?.(sp, p.unit); return t ? `<a class="sd-unit" href="#/space/${sp.id}?unit=${esc(p.unit)}">${ic('graduation', 'i-xs')}<span translate="no">${esc(t)}</span></a>` : ''; };
  const posts = sp => sp.posts || (sp.posts = []);
  const lastAt = p => Math.max(p.at, ...(p.replies || []).map(r => r.at));
  const href = (sp, p) => `/space/${sp.id}?tab=discussions${p ? '&post=' + p.id : ''}`;
  const listHref = sp => `/space/${sp.id}?tab=discussions`;
  const relLow = ts => rel(ts).replace(/^(Just now|Yesterday)$/, m => m.toLowerCase());
  const isStaffOf = (sp, userId) => { const m = sp.members.find(x => x.user === userId); return !!m && H().isStaffRole(sp, m.role); };
  const roleOf = (sp, userId) => { const m = sp.members.find(x => x.user === userId); return m ? H().roleLabel(sp, m.role) : ''; };
  const isMember = sp => !!spaceRole(sp) || canManageSpace(sp);
  /** Everything members added, as one list: announcements, questions, notes and saved assistant answers; pinned
      announcements first, then the latest activity. */
  function discussions(sp) {
    const ann = (sp.announcements || []).map(a => ({ id: a.id, kind: 'announcement', by: a.by, at: a.at, title: a.title, text: a.text, pinned: a.pinned, replies: [], docs: [] }));
    return [...ann, ...posts(sp)].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || lastAt(b) - lastAt(a));
  }
  /** Saved content derives from all its sources together: one the reader can't open withholds it for them. */
  const withheld = p => p.kind === 'answer' && (p.answer?.citations || []).some(c => !canOpenRes(docById(c.item)));
  const paras = s => String(s || '').split(/\n{2,}/).map(x => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('');
  const sourceCount = p => new Set((p.answer?.citations || []).map(c => c.item)).size;
  /** A post's state, said once: a question's answer, content's confirmations, a correction nobody has acted on yet, a
      pinned announcement. Never an approval that didn't happen. */
  function state(sp, p) {
    if (p.kind === 'question') return p.accepted ? { label: 'Answered', tone: 'success', icon: 'check' } : !(p.replies || []).length ? { label: 'No replies yet', tone: 'default' } : null;
    const n = (p.confirms || []).length, confirmed = n && { label: inLang(`Confirmed by ${n}`, `${n} người xác nhận`), tone: 'success', icon: 'check', tip: (p.confirms || []).map(c => H().personName(c.by)).join(', ') };
    if (p.kind === 'answer') return confirmed || { label: 'AI-generated', tone: 'default', icon: 'sparkles' };
    if (p.kind === 'solution') return confirmed || null;
    if (p.kind === 'correction') return { label: 'Not reviewed yet', tone: 'warning' };
    if (p.kind === 'announcement' && p.pinned) return { label: 'Pinned', tone: 'accent' };
    return null;
  }
  const stateChip = (sp, p) => { const s = state(sp, p); return s ? chip(s.label, { size: 'sm', tone: s.tone, icon: s.icon, tip: s.tip }) : ''; };
  /** "Question · Đặng Quốc Huy · Logic và chứng minh · yesterday · 2 replies": each part its own node, so each is localized
      on its own; the learning unit (content) is never translated. */
  function meta(sp, p, extra = '') {
    const ut = p.unit && X.learnUnitTitle?.(sp, p.unit), unit = ut ? `<span translate="no">${esc(ut)}</span>` : '';
    const parts = p.kind === 'answer'
      ? [`<span>${esc(capOf(p).label)}</span>`, `<span translate="no">${esc(H().personName(p.by))}</span>`, unit, `<span>${esc(plural(sourceCount(p), 'source'))}</span>`, `<span>${esc(relLow(p.at))}</span>`]
      : [`<span>${esc(kindOf(p).label)}</span>`, `<span translate="no">${esc(H().personName(p.by))}</span>`, unit, `<span>${esc(relLow(lastAt(p)))}</span>`, (p.replies || []).length ? `<span>${esc(plural(p.replies.length, 'reply', 'replies'))}</span>` : ''];
    return `<span class="sd-meta">${parts.filter(Boolean).join('')}${extra ? `<span>${esc(extra)}</span>` : ''}</span>`;
  }
  function row(sp, p, { compact = false } = {}) {
    const s = compact ? state(sp, p) : null;
    return item({ lead: itemIcon(kindOf(p).icon, '', 'sm'), title: `<span translate="no">${esc(p.title)}</span>`, desc: meta(sp, p, s?.label), trail: compact ? '' : stateChip(sp, p), href: href(sp, p), lines: compact ? 1 : 2 });
  }
  /** Documents a post links to, as chips that open the space's document panel. Ones the reader can't open aren't there. */
  const docChips = (sp, ids) => { const ds = (ids || []).map(docById).filter(d => d && canOpenRes(d)); return ds.length ? `<div class="sd-docs">${ds.map(d => `<button type="button" class="sd-doc" data-act="sk-doc" ${dataAttrs({ id: d.id, space: sp.id })}>${fileIcon(d.type, 'sm')}<span class="truncate" translate="no">${esc(docTitle(d))}</span></button>`).join('')}</div>` : ''; };
  const newBtn = (sp, v = 'primary') => btn('New post', { v, icon: 'plus', act: 'sd-new', data: { space: sp.id } });

  /* ═══════════════ For the learning pages ═══════════════ */
  X.spaceDiscussionItems = sp => discussions(sp).map(p => ({ ...p, lastAt: lastAt(p) }));

  /* ═══════════════ The list ═══════════════ */
  /** One list: a kind filter (only kinds present), search with 7+, rows. */
  function listView(sp) {
    const all = discussions(sp), uk = `sd_${sp.id}`, u = ui(uk, { kind: 'all' });
    const kinds = Object.keys(KIND).filter(k => all.some(p => p.kind === k));
    const kind = kinds.includes(u.kind) ? u.kind : 'all';
    const rows = all.filter(p => (kind === 'all' || p.kind === kind) && matchesQ(uk, p.title, p.text, p.answer?.q));
    const empty = emptyState({ icon: 'message', title: 'No discussions yet', desc: 'Ask something the documents don’t answer, share a tip that helped you, or save a useful answer from the assistant.', actions: isMember(sp) ? newBtn(sp) : '', boxed: true });
    if (!all.length) return gate({ loading: () => skelRows(4), ok: () => empty });
    const filter = kinds.length > 1 ? seg({ value: kind, options: [['all', 'All'], ...kinds.map(k => [k, KIND[k].plural])], act: 'sd-kind', data: { ui: uk }, label: 'Show', size: 'sm' }) : '';
    const search = needsTools(all.length, uk) ? searchField({ uiKey: uk, placeholder: 'Search discussions' }) : '';
    const end = isMember(sp) ? `<div class="toolbar__end">${newBtn(sp)}</div>` : '';
    const body = gate({ loading: () => skelRows(5), empty: () => empty, ok: () => (rows.length ? list(rows.map(p => row(sp, p)), 'sd-list') : noMatches(uk, [], 'discussions')) });
    return `${filter || search || end ? `<div class="toolbar">${filter}${search}${end}</div>` : ''}${body}`;
  }
  A['sd-kind'] = el => { ui(el.dataset.ui).kind = el.dataset.value; refresh(); };

  /* ═══════════════ A post ═══════════════ */
  function byline(sp, userId, at) {
    const role = isStaffOf(sp, userId) ? roleOf(sp, userId) : '';
    return `<span class="sd-by">${avatar(H().personName(userId), 'sm')}<span class="sd-by__name" translate="no">${esc(H().personName(userId))}</span>${role ? chip(role, { size: 'sm', tone: 'accent' }) : ''}<span class="sd-by__at">${esc(relLow(at))}</span></span>`;
  }
  /** Saved content reads like a document: its text with numbered citations, its sources, who confirmed it. */
  function contentBody(sp, p) {
    if (withheld(p)) return `<div class="sd-ai sd-ai--withheld">${ic('lock')}<div><p class="sd-ai__label">${esc('This isn’t shown to you')}</p><p class="sd-ai__note">${esc('It cites a document you can’t open, so its text is withheld for you.')}</p></div></div>`;
    const a = p.answer, cites = a.citations || [], has = n => cites.some(c => c.n === n);
    const cite = n => (has(n) ? `<button type="button" class="sd-cite" data-act="sd-cite" ${dataAttrs({ space: sp.id, post: p.id, n })} aria-label="${esc(`Source ${n}`)}">${n}</button>` : '');
    const confirms = p.confirms || [], mine = confirms.some(c => c.by === me().id), canConfirm = p.by !== me().id && isMember(sp);
    const act = canConfirm ? (mine ? linkBtn('Withdraw my confirmation', { act: 'sd-confirm', data: { space: sp.id, post: p.id } }) : btn('I checked the sources: correct', { size: 'sm', icon: 'check', act: 'sd-confirm', data: { space: sp.id, post: p.id }, tip: 'Only after you compared it with its sources' })) : '';
    const check = confirms.length
      ? `<p class="sd-ai__check">${ic('check-circle', 'i-sm')}<span class="sd-ai__checkby"><b translate="no">${esc(inLang(`Confirmed by ${confirms.map(c => H().personName(c.by)).join(', ')}`, `${confirms.map(c => H().personName(c.by)).join(', ')} đã xác nhận`))}</b><span>${esc('They compared it with its sources.')}</span></span>${act}</p>`
      : `<p class="sd-ai__check sd-ai__check--none">${ic('sparkles', 'i-sm')}<span>${esc('Written with the assistant and nobody has confirmed it yet. Open the sources before relying on it.')}</span>${act}</p>`;
    return `<div class="cm-content">
      <p class="cm-content__ask"><span class="sd-ai__qlabel">${esc('Asked')}</span><span translate="no">${esc(a.q)}</span></p>
      <div class="cm-content__text chat-answer">${X.answerHtml ? X.answerHtml(a.text, { cite }) : paras(a.text)}</div>
      <div class="sd-ai__sources"><span class="sd-ai__qlabel">${esc('Sources')}</span><ol>${cites.map(c => { const d = docById(c.item); return d ? `<li><button type="button" class="sd-src" data-act="sd-cite" ${dataAttrs({ space: sp.id, post: p.id, n: c.n })}><span class="sd-src__n num">${c.n}</span>${fileIcon(d.type, 'sm')}<span class="truncate" translate="no">${esc(docTitle(d))}</span></button></li>` : ''; }).join('')}</ol></div>
      ${check}
    </div>`;
  }
  function replyView(sp, p, r) {
    const accepted = p.accepted === r.id, mine = p.by === me().id && p.kind === 'question';
    const mark = accepted ? chip('Answer', { size: 'sm', tone: 'success', icon: 'check', tip: `${H().personName(p.by)} marked this as the answer` }) : mine ? linkBtn('Mark as the answer', { act: 'sd-accept', data: { space: sp.id, post: p.id, reply: r.id } }) : '';
    return `<article class="${cx('sd-reply', accepted && 'is-accepted')}"><div class="sd-reply__head">${byline(sp, r.by, r.at)}<span class="sd-reply__mark">${mark}${accepted && mine ? linkBtn('Undo', { act: 'sd-accept', data: { space: sp.id, post: p.id, reply: r.id } }) : ''}</span></div><div class="sd-reply__text" translate="no">${paras(r.text)}</div>${docChips(sp, r.docs)}</article>`;
  }
  function composer(sp, p) {
    const f = ui('sdReply', { post: '', text: '', doc: '' });
    if (f.post !== p.id) Object.assign(f, { post: p.id, text: '', doc: '' });
    const docs = X.spaceDocs(sp);
    return `<div class="sd-compose">
      ${textarea({ id: 'sd-reply', bind: 'sdReply.text', value: f.text, rows: 3, placeholder: p.kind === 'question' ? 'Write an answer. Point to the document that backs it.' : p.kind === 'answer' ? 'Add a correction or what helped you' : 'Reply', attrs: `aria-label="${esc('Reply')}" maxlength="2000"` })}
      <div class="sd-compose__bar">${docs.length ? select({ id: 'sd-reply-doc', bind: 'sdReply.doc', value: f.doc, size: 'sm', label: 'Link a document', options: [['', 'Link a document (optional)'], ...docs.map(d => [d.id, docTitle(d)])] }) : ''}<span class="grow"></span>${btn('Reply', { v: 'primary', icon: 'send', act: 'sd-reply-go', data: { space: sp.id, post: p.id } })}</div>
    </div>`;
  }
  /** What a solution or a correction is about, quoted from the learning unit: the question, or the key idea. */
  function aboutQuote(sp, p) {
    const u = p.unit && X.learnView?.(sp)?.units.find(x => x.id === p.unit); if (!u) return '';
    const q = p.kind === 'solution' && u.practice.find(x => x.id === p.practice), pt = p.kind === 'correction' && u.points.find(x => x.k === p.point);
    if (!q && !pt) return '';
    return `<div class="sd-quote"><p class="sd-ai__qlabel">${esc(q ? 'Question' : inLang(`Key idea ${p.point + 1}`, `Ý chính ${p.point + 1}`))}</p><p translate="no">${esc(q ? q.q : pt.text)}</p></div>`;
  }
  function threadView(sp, p) {
    const k = kindOf(p), manage = canManageSpace(sp), staff = manage || isSpaceStaff(sp), mine = p.by === me().id;
    const menu = p.kind === 'announcement' ? (manage ? iconBtn('more', 'Announcement options', { menu: 'sp-ann', data: { id: sp.id, ann: p.id } }) : '') : (mine || staff ? iconBtn('more', 'Post options', { menu: 'sd-post', data: { space: sp.id, post: p.id } }) : '');
    const replies = p.replies || [];
    const made = p.kind === 'answer' ? `<p class="cm-content__made">${ic('sparkles', 'i-xs')}<span>${esc(inLang(`Made with the assistant by ${H().personName(p.by)} · from ${plural(sourceCount(p), 'document')}`, `${H().personName(p.by)} tạo cùng trợ lý · từ ${plural(sourceCount(p), 'document')}`))}</span></p>` : '';
    return gate({ loading: () => skelRows(4), ok: () => `<div class="sd-thread">
      <a class="sd-back" href="#${listHref(sp)}">${ic('arrow-left', 'i-sm')}<span>${esc('All discussion')}</span></a>
      <header class="sd-head">
        <div class="sd-head__kind"><span class="row gap-6">${ic(k.icon, 'i-sm')}${esc(k.label)}</span>${stateChip(sp, p)}<span class="grow"></span>${menu}</div>
        <h2 class="sd-head__title" translate="no">${esc(p.title)}</h2>
        ${byline(sp, p.by, p.at)}${made}${unitLink(sp, p)}
      </header>
      ${aboutQuote(sp, p)}
      ${p.text ? `<div class="sd-text" translate="no">${paras(p.text)}</div>` : ''}
      ${p.kind === 'answer' ? contentBody(sp, p) : docChips(sp, p.docs)}
      ${p.kind === 'announcement' ? '' : `<section class="sd-replies" aria-label="${esc('Replies')}"><h3 class="sd-replies__title">${esc(replies.length ? plural(replies.length, 'reply', 'replies') : 'No replies yet')}</h3>${replies.map(r => replyView(sp, p, r)).join('')}${isMember(sp) ? composer(sp, p) : ''}</section>`}
    </div>` });
  }
  X.spaceDiscussions = (sp, ctx) => {
    const id = ctx.query.post, p = id && discussions(sp).find(x => x.id === id);
    if (id && !p) return emptyState({ icon: 'message', title: 'This isn’t available', desc: 'It may have been deleted.', actions: btn('Back', { href: listHref(sp) }), boxed: true });
    return p ? threadView(sp, p) : listView(sp);
  };
  /** Discussions that point at any of these documents (the document panel's "Used in this community"). */
  X.spacePostsAbout = (sp, docIds) => {
    const ids = new Set([].concat(docIds)), hit = id => ids.has(id);
    return posts(sp).filter(p => (p.docs || []).some(hit) || (p.answer?.citations || []).some(c => hit(c.item)) || (p.replies || []).some(r => (r.docs || []).some(hit)))
      .map(p => ({ title: p.title, icon: kindOf(p).icon, meta: meta(sp, p), href: href(sp, p) }));
  };

  /* ═══════════════ Actions ═══════════════ */
  const findPost = el => { const sp = spaceById(el.dataset.space), p = sp && posts(sp).find(x => x.id === el.dataset.post); return { sp, p }; };
  A['sd-cite'] = el => { const { p } = findPost(el); if (p?.answer && !withheld(p)) X.openCitation(p.answer.citations, { n: +el.dataset.n }); };
  A['sd-accept'] = el => {
    const { sp, p } = findPost(el); if (!p || p.by !== me().id) return;
    const prev = p.accepted || null; p.accepted = prev === el.dataset.reply ? null : el.dataset.reply; persist(); refresh();
    toast(p.accepted ? 'Marked as the answer' : 'Unmarked', { action: { label: 'Undo', run: () => { p.accepted = prev; persist(); refresh(); } } });
    H().audit(p.accepted ? 'Marked a reply as the answer' : 'Unmarked an answer', `${sp.name}: ${p.title}`);
  };
  /** Confirm: a member (not the one who saved it) compared the content with its sources. Recorded with who and when. */
  A['sd-confirm'] = el => {
    const { sp, p } = findPost(el); if (!p || p.by === me().id || !isMember(sp)) return;
    const prev = [...(p.confirms || [])], had = prev.some(c => c.by === me().id);
    p.confirms = had ? prev.filter(c => c.by !== me().id) : [...prev, { by: me().id, at: Date.now() }];
    H().audit(had ? 'Withdrew a confirmation' : 'Confirmed a shared answer', `${sp.name}: ${p.title}`); persist(); refresh();
    toast(had ? 'Confirmation withdrawn' : 'Confirmed', { action: { label: 'Undo', run: () => { p.confirms = prev; persist(); refresh(); } } });
  };
  A['sd-reply-go'] = el => {
    const { sp, p } = findPost(el), f = ui('sdReply'); if (!p) return;
    const text = (f.text || '').trim();
    if (!text) { $('#sd-reply')?.focus(); toast('Write a reply first', { tone: 'danger' }); return; }
    const r = { id: uid('re'), by: me().id, at: Date.now(), text, docs: f.doc ? [f.doc] : [] };
    (p.replies ??= []).push(r); f.text = ''; f.doc = '';
    H().audit('Replied in a discussion', `${sp.name}: ${p.title}`); persist(); refresh();
    toast('Reply posted', { action: { label: 'Undo', run: () => { p.replies = p.replies.filter(x => x !== r); persist(); refresh(); } } });
  };
  MENUS['sd-post'] = el => {
    const { sp, p } = findPost(el); if (!p) return [];
    const staff = canManageSpace(sp) || isSpaceStaff(sp);
    if (p.by !== me().id && !staff) return [];
    return [{ label: 'Delete', icon: 'trash', danger: true, run: () => {
      const all = posts(sp), i = all.indexOf(p); all.splice(i, 1);
      H().audit('Deleted a discussion', `${sp.name}: ${p.title}`); persist(); go(listHref(sp));
      toast('Deleted', { action: { label: 'Undo', run: () => { all.splice(i, 0, p); persist(); refresh(); } } });
    } }];
  };

  /* ── New post: a question or a note (managers can also announce) ── */
  A['sd-new'] = el => {
    const sp = spaceById(el.dataset.space); if (!sp) return;
    const docs = String(el.dataset.docs || '').split(',').filter(Boolean);
    requireMember(null, () => { S.ui.sdNew = { space: sp.id, kind: el.dataset.kind === 'note' ? 'note' : 'question', unit: el.dataset.unit || '', title: el.dataset.title || '', text: '', docs, showDocs: docs.length > 0, q: '', tried: false, busy: false }; openModal('sd-new', {}); });
  };
  M['sd-new'] = () => {
    const f = ui('sdNew'), sp = spaceById(f.space); if (!sp) return { title: 'Space not found', body: '' };
    const h = H(), dis = f.busy ? 'disabled' : '', err = f.tried && !f.title.trim() ? 'Enter a title.' : '';
    const kinds = [['question', 'Question'], ['note', 'Note'], ...(canManageSpace(sp) ? [['announcement', 'Announcement']] : [])];
    const hint = { question: 'Ask what the documents don’t answer. Point to the document you’re stuck on.', note: 'Share an explanation, a tip or a summary that helped you.', announcement: 'Everyone in the space sees it first, in Discussions and on the space’s home page.' }[f.kind];
    const docs = X.spaceDocs(sp), list2 = docs.filter(d => f.docs.includes(d.id) || matchesQ('sdNew', docTitle(d)));
    const picker = f.kind === 'announcement' || !docs.length ? '' : disclosure({ path: 'sdNew.showDocs', icon: 'link-2', title: 'Link documents', summary: f.docs.length ? plural(f.docs.length, 'document') : 'Optional', body: `${docs.length >= TOOLS_MIN ? h.dlgSearch('sdn-q', 'sdNew.q', f.q, 'Search these documents').replace('data-autofocus', '') : ''}<div class="option-list sp-options mt-8" id="sdn-list" data-keep-scroll role="group" aria-label="${esc('Documents')}">${list2.map(d => h.pickRow({ id: 'sdn-' + d.id, lead: fileIcon(d.type, 'sm'), title: `<span translate="no">${esc(docTitle(d))}</span>`, meta: `<span translate="no">${esc(kbById(d.kb)?.name || '')}</span>`, checked: f.docs.includes(d.id), act: 'sd-new-doc', data: { id: d.id } })).join('')}</div>` });
    return {
      title: 'New post', icon: 'message-plus', size: 'lg',
      desc: esc(f.unit && X.learnUnitTitle?.(sp, f.unit) ? inLang(`Members of ${sp.name} can read it. It shows in “${X.learnUnitTitle(sp, f.unit)}” and in Discussion.`, `Thành viên của ${sp.name} đều đọc được. Bài hiện trong “${X.learnUnitTitle(sp, f.unit)}” và mục Thảo luận.`) : `Members of ${sp.name} can read it.`),
      body: `<div class="field"><span class="label" id="sdn-kind">${esc('Type')}</span>${seg({ value: f.kind, options: kinds, act: 'sd-new-kind', label: 'Type' })}<div class="description">${esc(hint)}</div></div>
        ${field({ id: 'sdn-title', label: 'Title', required: true, error: err, control: input({ id: 'sdn-title', bind: 'sdNew.title', value: f.title, autofocus: true, invalid: !!err, placeholder: f.kind === 'question' ? 'e.g. When do I need strong induction?' : 'A short, specific title', attrs: `maxlength="140" ${dis}` }) })}
        ${field({ id: 'sdn-text', label: 'Details', optional: true, control: textarea({ id: 'sdn-text', bind: 'sdNew.text', value: f.text, rows: 4, attrs: `maxlength="4000" ${dis}` }) })}
        <div class="mt-16">${picker}</div>`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal', disabled: f.busy }) + btn(f.kind === 'announcement' ? 'Post announcement' : 'Post', { v: 'primary', icon: 'send', act: 'sd-new-go', loading: f.busy }),
    };
  };
  A['sd-new-kind'] = el => { ui('sdNew').kind = el.dataset.value; refreshLayer(); };
  A['sd-new-doc'] = el => { const f = ui('sdNew'), id = el.dataset.id; f.docs = f.docs.includes(id) ? f.docs.filter(x => x !== id) : [...f.docs, id]; refreshLayer(); };
  A['sd-new-go'] = async () => {
    const f = ui('sdNew'), sp = spaceById(f.space); if (!sp || f.busy) return;
    f.tried = true;
    if (!f.title.trim()) { refreshLayer(); $('#sdn-title')?.focus(); return; }
    f.busy = true; refreshLayer(); await sleep(350);
    const title = f.title.trim(), text = f.text.trim();
    if (f.kind === 'announcement') {
      const a = { id: uid('an'), by: me().id, at: Date.now(), title, text, pinned: false };
      (sp.announcements ??= []).unshift(a);
      H().audit('Posted announcement', `${sp.name}: ${title}`); persist(); closeModal(); go(href(sp, { ...a, kind: 'announcement' }));
      toast(`Posted to ${sp.code || sp.name}`);
      return;
    }
    const p = { id: uid('po'), kind: f.kind, ...(f.unit ? { unit: f.unit } : {}), by: me().id, at: Date.now(), title, text, docs: [...f.docs], replies: [], accepted: null };
    posts(sp).unshift(p);
    H().audit(f.kind === 'question' ? 'Asked a question' : 'Posted a note', `${sp.name}: ${title}`); persist(); closeModal(); go(href(sp, p));
    toast('Posted', { action: { label: 'Undo', run: () => { sp.posts = posts(sp).filter(x => x !== p); persist(); go(listHref(sp)); } } });
  };

  /* ── Save an assistant answer for the community: from the space assistant, or a chat answer (⋯ → Share to <space>) ── */
  /** The question an answer replies to: the user message before it. */
  const questionOf = (conv, m) => { const i = conv.messages.indexOf(m); return [...conv.messages.slice(0, i)].reverse().find(x => x.role === 'user')?.text || m.q || ''; };
  /** Can this answer go to the space? Not when it cites the person's private files; members who can't open another source
      won't see it (warned before saving). */
  function shareCheck(sp, a) {
    const docs = [...new Set((a.citations || []).map(c => c.item))].map(docById).filter(Boolean);
    const priv = docs.filter(d => kbById(d.kb)?.personal), inSpace = new Set(X.spaceDocs(sp).map(d => d.id));
    return { docs, priv, outside: docs.filter(d => !priv.includes(d) && !inSpace.has(d.id)) };
  }
  /** Open the dialog for one answer { q, text, citations, cap }. */
  X.spaceShareAnswerOf = (sp, a) => {
    if (!sp || !a?.text) return;
    const c = a.cap && CAPABILITIES[a.cap];
    S.ui.sdShare = { space: sp.id, a: { q: a.q || '', text: a.text, cap: a.cap || '', unit: a.unit || '', citations: clone(a.citations || []).map(({ n, item, highlights, quote }) => ({ n, item, highlights, quote })) }, title: (a.title || (c ? tr(c.label) || c.label : a.q) || '').slice(0, 140), note: '', busy: false };
    openModal('sd-share', {});
  };
  X.spaceShareAnswer = (conv, m) => { const sp = conv?.space && spaceById(conv.space); if (sp && m) X.spaceShareAnswerOf(sp, { q: questionOf(conv, m), text: m.text, citations: m.citations }); };
  /** Members who may share into a space: its members and managers, when the answer has sources. */
  X.canShareToSpace = (conv, m) => { const sp = conv?.space && hasModule('spaces') && spaceById(conv.space); return !!sp && !sp.archived && (!!spaceRole(sp) || canManageSpace(sp)) && !!(m?.citations || []).length && !isVisitor(); };
  M['sd-share'] = () => {
    const f = ui('sdShare'), sp = spaceById(f.space), a = f.a;
    if (!sp || !a) return { title: 'Not available', body: '' };
    const c = shareCheck(sp, a), cap = a.cap && CAPABILITIES[a.cap];
    const excerpt = String(a.text || '').replace(/^#+ /gm, '').replace(/\*\*|\*/g, '').replace(/\s?\[\d+\]/g, '').replace(/(^|\n)\s*[-•]\s+/g, '$1').replace(/\n+/g, ' ').slice(0, 260);
    const warn = c.priv.length
      ? alertBox('danger', 'This answer uses your private files', `It cites ${esc(c.priv.map(d => docTitle(d)).join(', '))}. Ask again without them to share it.`)
      : c.outside.length ? alertBox('warning', 'Some sources aren’t in this space', `Members who can’t open ${esc(c.outside.map(d => docTitle(d)).join(', '))} won’t see this answer.`) : '';
    const ut = a.unit && X.learnUnitTitle?.(sp, a.unit);
    return {
      title: inLang(`Share with ${sp.name}`, `Chia sẻ với ${sp.name}`), icon: 'share', size: 'lg',
      desc: esc(ut ? inLang(`Members see it in “${ut}” and in Discussion: your question, the answer and its sources, labelled as made with the assistant. The rest of the conversation stays private.`, `Thành viên thấy nội dung này trong “${ut}” và mục Thảo luận: câu hỏi, câu trả lời và nguồn, ghi rõ tạo cùng trợ lý. Phần còn lại của cuộc trò chuyện vẫn riêng tư.`) : 'Members see it in Discussion: your question, the answer and its sources, labelled as made with the assistant. The rest of the conversation stays private.'),
      body: `${warn ? `<div class="mb-16">${warn}</div>` : ''}
        ${field({ id: 'sds-title', label: 'Title', required: true, control: input({ id: 'sds-title', bind: 'sdShare.title', value: f.title, attrs: 'maxlength="140"' }) })}
        ${field({ id: 'sds-note', label: 'Note for members', optional: true, control: textarea({ id: 'sds-note', bind: 'sdShare.note', value: f.note, rows: 2, placeholder: 'Why it helped, or what to double-check', attrs: 'maxlength="600"' }) })}
        <div class="sd-preview"><p class="sd-ai__qlabel">${esc('What members will see')}</p>${cap ? `<p class="sd-preview__kind">${ic(cap.icon, 'i-xs')}${esc(cap.label)}</p>` : `<p class="sd-preview__kind">${ic('sparkles', 'i-xs')}${esc('Made with the assistant')}</p>`}<p class="sd-preview__q" translate="no">${esc(a.q)}</p><p class="sd-preview__a" translate="no">${esc(excerpt)}${excerpt.length >= 260 ? '…' : ''}</p><p class="sd-preview__src">${ic('quote', 'i-xs')}${esc(plural(c.docs.length, 'source'))}</p></div>`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn('Share', { v: 'primary', icon: 'share', act: 'sd-share-go', disabled: !!c.priv.length, loading: f.busy }),
    };
  };
  A['sd-share-go'] = async () => {
    const f = ui('sdShare'), sp = spaceById(f.space), a = f.a; if (!sp || !a || f.busy) return;
    const c = shareCheck(sp, a); if (c.priv.length) return;
    const title = (f.title || '').trim() || String(a.q || '').slice(0, 140);
    f.busy = true; refreshLayer(); await sleep(350);
    const p = { id: uid('po'), kind: 'answer', ...(a.cap ? { cap: a.cap } : {}), ...(a.unit ? { unit: a.unit } : {}), by: me().id, at: Date.now(), title, text: (f.note || '').trim(), docs: c.docs.map(d => d.id), answer: { q: a.q, text: a.text, citations: a.citations }, confirms: [], replies: [] };
    posts(sp).unshift(p);
    H().audit('Shared an assistant answer', `${sp.name}: ${title}`); persist(); closeModal(); refresh();
    toast(inLang(`Shared with ${sp.code || sp.name}`, `Đã chia sẻ với ${sp.code || sp.name}`), { action: { label: 'Open', run: () => go(href(sp, p)) } });
  };
})();

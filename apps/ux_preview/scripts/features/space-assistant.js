/* Space assistant: BoMesh inside a space — a pane beside the page (S.aside), never New chat (docs/COMMUNITY.md §7). The same
   assistant for every community; what it can make depends only on the space's documents.
   - Scope: the space's documents the member can open (its readable collections and linked documents); every answer cites
     them. Nothing found: it says so (it won't answer as if from the documents) and offers to ask the group.
   - In a learning unit (the page under the pane: S.cur.query.unit) it keeps to the unit: its starters, its cited ideas and
     examples first (X.learnAnswer); on a practice question a hint and the idea it rests on, never the answer; general
     knowledge only when asked for background, labelled "Background — not from this community's documents".
   - Opened from the top row (Assistant), a unit (Ask about this unit, Ask about this question), a document's panel (Ask
     about it, Make from this document) and Documents' Use selected. A capability (CAPABILITIES) answers in its own shape —
     a study guide, practice questions, an overview, a comparison — always from the chosen documents' text.
   - Private to the member, kept for the session. An answer reaches the space only when the member shares it (Share with
     the community), labelled as made with the assistant, with its question, its sources and the unit it was asked in.
   State: ui('sa_' + space) { open, msgs: [{ id, role: me|ai, text, about?, citations?, next?, none?, cap?, unit?,
   background?, guide? }], q, busy }. Exports: X.spaceAssistant(sp) → the pane or '', X.spaceAssistButton(sp). Prefix: sa-. */
(() => {
  'use strict';
  const st = sp => ui('sa_' + sp.id, { open: false, msgs: [], q: '', busy: false });
  /** The learning unit the member is in (the page under the pane), if any: the assistant keeps to it. */
  const curUnit = sp => (S.cur?.params?.id === sp.id && S.cur.query?.unit) || '';
  const docsOf = sp => (X.spaceDocs ? X.spaceDocs(sp) : []);
  const H = () => X.sp;
  const may = sp => !!sp && !sp.archived && !isVisitor() && (!!spaceRole(sp) || canManageSpace(sp) || H().joinMode(sp) === 'open');
  /** Numbered citations, in the order the text refers to them. */
  function cites() {
    const list = [];
    return { list, ref: (item, page, quote) => { list.push({ n: list.length + 1, item, highlights: page ? [{ pageNumber: page }] : [], quote: quote || '' }); return ` [${list.length}]`; } };
  }

  /* ═══════════════ Answers ═══════════════ */
  /** Nothing in the community's documents: say so rather than answer course-specific questions from general knowledge. */
  function nothing(sp, text) {
    return { none: true, text: inLang('I couldn’t find this in this community’s documents, so I won’t answer it as if it came from them. The group may know, or an organiser can add a document that covers it.', 'Mình không tìm thấy điều này trong tài liệu của cộng đồng, nên sẽ không trả lời như thể nó đến từ tài liệu. Hãy hỏi nhóm, hoặc người quản lý có thể bổ sung tài liệu.'), citations: [], next: [{ label: 'Ask the group', act: 'sd-new', data: { space: sp.id, title: String(text || '').slice(0, 140), unit: curUnit(sp) } }] };
  }
  /** A capability's answer, in its own shape, from the chosen documents' summaries (each cited at its opening page). The
      preview has no model: the shape is real, the wording is the documents' own. */
  function capability(sp, cap, ids, focus) {
    const c = cites(), ds = ids.map(docById).filter(d => d && docsOf(sp).includes(d) && d.summary);
    if (!ds.length) return nothing(sp, CAPABILITIES[cap]?.label);
    const t = (en, vi) => inLang(en, vi), line = d => `${d.summary}${c.ref(d.id, 1, d.summary)}`;
    const name = d => docTitle(d);
    const shapes = {
      'study-guide': () => `${ds.map((d, i) => `## ${i + 1}. ${name(d)}\n- ${line(d)}`).join('\n')}\n\n${t('Read each section with its source open; terms and worked examples are in the pages cited.', 'Đọc từng mục cùng nguồn; thuật ngữ và ví dụ có lời giải nằm ở các trang được dẫn.')}`,
      practice: () => `${ds.map(d => `- **${name(d)}** — ${t('practise the questions it contains', 'luyện các câu có trong tài liệu này')}: ${line(d)}`).join('\n')}\n\n${t('Questions written by the assistant are practice, not a forecast of any exam.', 'Câu do trợ lý soạn chỉ để luyện tập, không phải dự đoán đề thi.')}`,
      'exam-analysis': () => `${ds.map(d => `- **${name(d)}**: ${line(d)}`).join('\n')}\n\n${t('This describes what these papers asked, not what the next exam will ask.', 'Đây là những gì các đề đã hỏi, không phải dự đoán đề sắp tới.')}`,
      literature: () => `## ${t('Paper by paper', 'Từng bài')}\n${ds.map(d => `- **${name(d)}**: ${line(d)}`).join('\n')}`,
      compare: () => `| ${t('Document', 'Tài liệu')} | ${t('What it says', 'Nội dung')} |\n|---|---|\n${ds.map(d => `| ${name(d)} | ${line(d)} |`).join('\n')}`,
      lessons: () => ds.map(d => `- **${name(d)}**: ${line(d)}`).join('\n'),
      decisions: () => ds.map(d => `- **${name(d)}**: ${line(d)}`).join('\n'),
      summarize: () => ds.map(d => `- **${name(d)}**: ${line(d)}`).join('\n'),
    };
    const body = (shapes[cap] || shapes.summarize)();
    return { text: (focus ? `**${conceptName(focus)}**\n\n` : '') + body, citations: c.list, cap, next: [] };
  }
  /** What one or more documents cover: each one's summary, cited at its opening page. */
  function aboutDocs(sp, ids, text) {
    const c = cites(), ds = ids.map(docById).filter(d => d && docsOf(sp).includes(d) && d.summary);
    if (!ds.length) return nothing(sp, text);
    return { text: ds.map(d => `**${docTitle(d)}**\n${d.summary}${c.ref(d.id, 1, d.summary)}`).join('\n\n'), citations: c.list, next: [] };
  }
  /** Anything else: the workspace's answer engine, scoped to the space (its readable collections and linked documents). */
  function general(sp, text, docIds = []) {
    const files = docIds.map(docById).filter(Boolean).map(d => d.name);
    const a = X.chat?.answer(text, H().readableKbs(sp).map(k => k.id), files, sp.id);
    if (!a || !(a.citations || []).length) return nothing(sp, text);
    return { text: a.text, citations: a.citations.map(({ n, item, highlights, quote }) => ({ n, item, highlights, quote })), next: [] };
  }
  /** What a request is about, shown above the member's message. */
  function aboutOf(r) {
    const ds = (r.docs || []).map(docById).filter(Boolean);
    return ds.length === 1 ? docTitle(ds[0]) : ds.length ? plural(ds.length, 'document') : '';
  }
  /** In a learning unit, the unit answers first (its cited ideas, examples, hints): a question about an exercise gets a hint
      and the idea it rests on, never the answer. Otherwise, or when the unit has nothing, the space-wide answer. */
  function compose(sp, r) {
    if (r.cap && CAPABILITIES[r.cap]) return capability(sp, r.cap, r.docs || [], r.focus);
    const unit = r.unit || curUnit(sp), inUnit = unit && X.learnAnswer?.(sp, unit, r);
    if (inUnit) return inUnit;
    if (r.about === 'docs' && (r.docs || []).length && !unit) return aboutDocs(sp, r.docs, r.text);
    return general(sp, r.prompt || r.text, r.docs || []);
  }
  /** Ask: the member's message now, the answer after the assistant has read (a short wait, as in New chat). */
  async function ask(sp, r) {
    const s = st(sp); if (s.busy) return;
    s.open = true; s.busy = true;
    s.msgs.push({ id: uid('sam'), role: 'me', text: r.text, about: aboutOf(r) });
    refresh(); toEnd();
    await sleep(700);
    const a = compose(sp, r);
    s.msgs.push({ id: uid('sam'), role: 'ai', q: r.text, unit: r.unit || curUnit(sp), ...a });
    s.busy = false; refresh(); toEnd();
  }
  const toEnd = () => requestAnimationFrame(() => { const b = $('#sa-body'); if (b) b.scrollTop = b.scrollHeight; });

  /* ═══════════════ Pane ═══════════════ */
  function message(sp, m) {
    if (m.role === 'me') return `<div class="sa-msg sa-msg--me">${m.about ? `<span class="sa-about" translate="no">${ic('link', 'i-xs')}${esc(m.about)}</span>` : ''}<p translate="no">${esc(m.text)}</p></div>`;
    const has = n => (m.citations || []).some(c => c.n === n);
    const cite = n => (has(n) ? `<button type="button" class="sd-cite" data-act="sa-cite" ${dataAttrs({ space: sp.id, msg: m.id, n })} aria-label="${esc(`Source ${n}`)}">${n}</button>` : '');
    const sources = (m.citations || []).map(c => { const d = docById(c.item), pg = c.highlights?.[0]?.pageNumber; return d ? `<li><button type="button" class="sd-src" data-act="sa-cite" ${dataAttrs({ space: sp.id, msg: m.id, n: c.n })}><span class="sd-src__n num">${c.n}</span>${fileIcon(d.type, 'sm')}<span class="truncate" translate="no">${esc(docTitle(d))}</span>${pg ? `<span class="sd-src__page">${esc(inLang(`p. ${pg}`, `tr. ${pg}`))}</span>` : ''}</button></li>` : ''; }).join('');
    const next = (m.next || []).map(x => btn(x.label, { size: 'sm', act: x.act, data: x.data })).join('');
    const save = m.citations?.length && !m.guide && (spaceRole(sp) || canManageSpace(sp)) ? btn('Share with the community', { v: m.cap ? 'secondary' : 'ghost', size: 'sm', icon: 'share', act: 'sa-post', data: { space: sp.id, msg: m.id }, tip: 'You choose what members see: the question, the answer and its sources' }) : '';
    const kind = m.cap && CAPABILITIES[m.cap] ? `<span class="sa-kind">${ic(CAPABILITIES[m.cap].icon, 'i-xs')}${esc(CAPABILITIES[m.cap].label)}</span>`
      : m.background ? `<span class="sa-kind sa-kind--bg">${ic('globe', 'i-xs')}${esc('Background — not from this community’s documents')}</span>` : '';
    return `<div class="${cx('sa-msg sa-msg--ai', m.none && 'is-none', m.background && 'is-background')}">${kind}<div class="chat-answer sa-msg__text" translate="no">${X.answerHtml ? X.answerHtml(m.text, { cite }) : esc(m.text)}</div>${sources ? `<ol class="sa-msg__src">${sources}</ol>` : ''}${next || save ? `<div class="sa-msg__acts">${save}${next}</div>` : ''}</div>`;
  }
  /** Before the first question: what it answers from, and what it can help with here (in a unit: the unit's own starters). */
  function intro(sp) {
    const docs = docsOf(sp), unit = curUnit(sp), title = unit && X.learnUnitTitle?.(sp, unit);
    if (title) {
      const starts = X.learnStarters?.(sp, unit) || [];
      return `<div class="sa-intro">${ic('sparkles', 'sa-intro__icon')}<p class="sa-intro__title">${esc(inLang('Ask about this unit', 'Hỏi về phần này'))}</p><p class="sa-intro__desc">${esc('Answers come from this unit’s sources first, with citations. On a practice question you get a hint, not the answer.')}</p>
        ${starts.length ? `<div class="sa-starts">${starts.map(c => `<button type="button" class="sa-start" data-act="sa-open" ${dataAttrs({ space: sp.id, unit, mode: c.mode, q: c.label })}>${ic(c.icon, 'i-sm')}<span>${esc(c.label)}</span></button>`).join('')}</div>` : ''}</div>`;
    }
    const caps = (X.spaceCapabilities?.(sp, docs) || []).filter(c => c.signal || c.id === 'summarize').slice(0, 3);
    return `<div class="sa-intro">${ic('sparkles', 'sa-intro__icon')}<p class="sa-intro__title">${esc(inLang(`Ask about ${sp.name}`, `Hỏi về ${sp.name}`))}</p><p class="sa-intro__desc">${esc(`Answers come only from the ${plural(docs.length, 'document')} you can open here, with their sources.`)}</p>
      ${caps.length ? `<div class="sa-starts">${caps.map(c => `<button type="button" class="sa-start" data-act="sk-cap" ${dataAttrs({ space: sp.id, cap: c.id })}>${ic(c.icon, 'i-sm')}<span>${esc(c.label)}</span></button>`).join('')}</div>` : ''}</div>`;
  }
  X.spaceAssistant = sp => {
    const s = st(sp); if (!s.open || !may(sp)) return '';
    const body = s.msgs.length ? s.msgs.map(m => message(sp, m)).join('') + (s.busy ? `<div class="sa-msg sa-msg--ai sa-busy" role="status">${spinner()}<span>${esc('Reading this space’s documents…')}</span></div>` : '') : intro(sp);
    const unit = curUnit(sp), ut = unit && X.learnUnitTitle?.(sp, unit);
    const head = `<header class="panel__header">${ic('sparkles', 'i-sm sa-head__icon')}<span class="panel__title">${esc('Assistant')}</span>${s.msgs.length ? iconBtn('message-plus', 'New conversation', { act: 'sa-clear', data: { space: sp.id }, size: 'sm' }) : ''}${iconBtn('x', 'Close', { act: 'sa-close', data: { space: sp.id }, size: 'sm' })}</header>${ut ? `<p class="sa-ctx">${ic('graduation', 'i-xs')}<span class="truncate" translate="no">${esc(ut)}</span></p>` : ''}`;
    const composer = `<div class="sa-compose">${input({ id: 'sa-q', bind: `sa_${sp.id}.q`, value: s.q, placeholder: inLang(`Ask about ${sp.name}`, `Hỏi về ${sp.name}`), onEnter: 'sa-send', cls: 'sa-compose__input', attrs: `data-space="${esc(sp.id)}" aria-label="${esc('Ask a question')}" ${s.busy ? 'disabled' : ''}` })}${btn('', { v: 'primary', size: 'sm', icon: 'arrow-up', act: 'sa-send', data: { space: sp.id }, tip: 'Send', disabled: s.busy })}</div>`;
    return `<aside class="split__panel sa" id="sa" aria-label="${esc('Assistant')}">${head}<div class="panel__body sa-body" id="sa-body" data-keep-scroll>${body}</div><footer class="sa-foot">${composer}<p class="sa-foot__note">${ic('lock', 'i-xs')}<span>${esc('Only you see this conversation.')}</span></p></footer></aside>`;
  };
  X.spaceAssistButton = sp => (may(sp) ? btn('Assistant', { v: st(sp).open ? 'secondary' : 'tertiary', icon: 'sparkles', act: 'sa-toggle', data: { space: sp.id }, aria: `aria-pressed="${st(sp).open}"` }) : '');

  /* ═══════════════ Actions ═══════════════ */
  const spOf = el => spaceById(el?.dataset?.space);
  /** Open the pane, and ask when the opener carries a request: q (text), docs (documents to answer from; about=docs: what
      they cover), cap + prompt + label (a capability), focus (a topic). */
  A['sa-open'] = el => {
    const sp = spOf(el); if (!sp) return;
    requireMember('ask', () => {
      const s = st(sp), d = el.dataset || {};
      s.open = true;
      const docs = String(d.docs || '').split(',').filter(Boolean);
      if ((d.q || '').trim() || d.prompt) { ask(sp, { text: (d.label || d.q || '').trim(), prompt: d.prompt || d.q, docs, cap: d.cap, focus: d.focus, about: d.about, unit: d.unit, mode: d.mode, practice: d.practice, concept: d.concept }); return; }
      refresh(); requestAnimationFrame(() => $('#sa-q')?.focus());
    });
  };
  A['sa-toggle'] = el => { const sp = spOf(el); if (!sp) return; const s = st(sp); if (s.open) { s.open = false; refresh(); } else A['sa-open'](el); };
  A['sa-close'] = el => { const sp = spOf(el); if (!sp) return; st(sp).open = false; refresh(); };
  A['sa-clear'] = el => { const sp = spOf(el); if (!sp) return; const s = st(sp), prev = s.msgs; s.msgs = []; refresh(); toast('New conversation', { action: { label: 'Undo', run: () => { s.msgs = prev; refresh(); } } }); };
  A['sa-send'] = el => {
    const sp = spOf(el); if (!sp) return;
    const s = st(sp), text = (s.q || '').trim();
    if (!text) { $('#sa-q')?.focus(); return; }
    s.q = ''; ask(sp, { text, unit: curUnit(sp) });
  };
  const msgOf = el => { const sp = spOf(el); return { sp, m: sp && st(sp).msgs.find(x => x.id === el.dataset.msg) }; };
  A['sa-cite'] = el => { const { m } = msgOf(el); if (m?.citations?.length) X.openCitation(m.citations, { n: +el.dataset.n }); };
  /** Save one answer for the community: the same dialog as sharing from a chat (title, note, what members will see). */
  A['sa-post'] = el => { const { sp, m } = msgOf(el); if (!sp || !m) return; const ut = m.unit && X.learnUnitTitle?.(sp, m.unit); X.spaceShareAnswerOf?.(sp, { q: m.q, text: m.text, citations: m.citations, cap: m.cap, unit: m.unit, title: ut ? `${m.q} — ${ut}` : undefined }); };
})();

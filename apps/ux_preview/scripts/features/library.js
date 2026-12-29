/* My library sections (/knowledge/library?tab=saved|files) and My contributions (/contributions): the personal side of
   Knowledge — Saved and My files, each listed in the sidebar under Knowledge; and, under Your work, what you contributed and
   where it stands. Recent conversations are the sidebar's Recent list; saved views are in Browse's Views. Each section's one
   action sits in its header, like My contributions' Contribute (My files → Upload). Uses X.res (resources.js), X.ctb +
   DR['ctb'] and the direct upload (contribute.js), core/catalog.js and core/lifecycle.js. Prefix: lib-. */
(() => {
  'use strict';

  const personalKb = () => visibleKbs().find(k => k.personal);
  const dot = '<span class="res-dot" aria-hidden="true">·</span>';
  /** Search, sort, filters and bulk selection appear once a list is long enough to need them (core TOOLS_MIN), or while one is in use. */
  const longOr = (n, active) => n >= TOOLS_MIN || !!active;
  const relLow = ts => rel(ts).replace(/^(Just now|Yesterday)$/, m => m.toLowerCase());

  /* ═══════════════ My library sections ═══════════════
     Saved and My files are galleries, not tables: people recognise a file by how it looks (its first page) more than by a
     name in a row. One tile per file — a soft frame with the first page standing in it, the title and one quiet line under it,
     Save and ⋯ on hover — in as many ~260 px columns as fit. Views of the one list (All · Documents · Slides · Spreadsheets ·
     Other) sit as underline tabs with the list's tools at their end; they appear only when the list holds more than one kind. */
  const SAVED_SORTS = { saved: 'Recently saved', updated: 'Recently updated', title: 'Title A–Z' };
  /** File kinds people tell apart at a glance (the views); each document class falls in one. */
  const KINDS = [['docs', 'Documents', ['pdf', 'word', 'markdown', 'html', 'plain_text', 'data']], ['slides', 'Slides', ['presentation']], ['sheets', 'Spreadsheets', ['spreadsheet']]];
  const kindOf = d => KINDS.find(([, , types]) => types.includes(docType(d)))?.[0] || 'other';
  const inKind = (uk, d) => !ui(uk).kind || ui(uk).kind === 'all' || kindOf(d) === ui(uk).kind;
  /** The views of a list: All plus each kind it holds, only when it holds more than one. */
  function kindTabs(uk, docs) {
    const present = new Set(docs.map(kindOf));
    if (present.size < 2) return '';
    const items = [{ id: 'all', label: 'All' }, ...KINDS.filter(([id]) => present.has(id)).map(([id, label]) => ({ id, label })), ...(present.has('other') ? [{ id: 'other', label: 'Other' }] : [])];
    return tabs(items, ui(uk).kind || 'all', '', { act: 'lib-kind', label: 'File types' });
  }
  A['lib-kind'] = el => { const uk = el.closest('[data-lib]')?.dataset.lib; if (uk) { ui(uk).kind = el.dataset.value; refresh(); } };
  /** The list's views and tools in one row (tabs left, tools right); nothing when neither is needed. */
  function viewBar(uk, docs, tools) {
    const t = kindTabs(uk, docs);
    return t || tools ? `<div class="lib-views" data-lib="${uk}">${t || '<span class="grow"></span>'}${tools ? `<div class="lib-views__tools">${tools}</div>` : ''}</div>` : '';
  }
  const gallery = tiles => `<div class="lib-gallery">${tiles}</div>`;
  const skelGallery = n => gallery(Array.from({ length: n }, () => '<div class="lib-tile" aria-hidden="true"><span class="skeleton lib-tile__media"></span><div class="lib-tile__text"><span class="skeleton skeleton--line" style="width:70%"></span><span class="skeleton skeleton--line" style="width:30%;height:10px"></span></div></div>').join(''));

  P.library = ({ query }) => {
    const kb = personalKb(), tab = X.res.libraryTab(query);
    const files = tab === 'files' && !!kb;
    if (files) syncMade();
    // Each section is its own page (the sidebar lists it under Knowledge); its one action sits in the header, once there is
    // something listed (an empty section's empty state carries it instead). My files says who sees them in the top row.
    const has = files && (docsIn(kb.id).length > 0 || (S.uploads || []).some(u => u.kb === kb.id)) && S.pageState !== 'empty';
    const action = has ? btn('Upload', { v: 'primary', icon: 'upload', act: 'lib-upload' }) : '';
    const meta = has ? `<span class="row gap-4">${ic('lock', 'i-sm')}Only you can see these</span>` : '';
    const head = X.res.hubHeader(tab, { actions: action, meta });
    const body = { saved: savedTab, files: filesTab }[tab](kb);
    return `<div class="page page--wide lib" ${files ? 'data-drop="my-files"' : ''}>${head}${body}${files ? dropVeil() : ''}</div>`;
  };
  /** What files dragged over My files see: the whole page takes them. */
  const dropVeil = () => `<div class="lib-veil" aria-hidden="true"><div class="lib-veil__box">${ic('upload', 'i-lg')}<span class="lib-veil__title">Drop to add to My files</span><span class="t-sm muted">Only you can see them</span></div></div>`;
  /** The system prepares what's uploaded on its own (the page only shows how far it is): files waiting from before are picked
      up as soon as My files opens, as the ingestion worker would have. */
  AFTER.library = ({ query }) => {
    const kb = personalKb(); if (!kb || X.res.libraryTab(query) !== 'files') return;
    const waiting = docsIn(kb.id).filter(d => ['pending', 'outdated'].includes(d.status));
    if (waiting.length) X.processDocs?.(waiting, { quiet: true, notify: false });
  };

  /* ═══════════════ What the assistant made for you ═══════════════
     Everything the assistant makes for you also sits in My files (item_model.md §4.5): a file from chat, a report, a
     draft, a study guide, a quiz, a comparison. Its copy is an ordinary document there, named once as you would download
     it (a chat file in its own type, the rest as Word; renaming either later leaves the other), waiting to be prepared like
     an upload, and back to waiting with each new version. The artifact remembers its copy (`copy`, the API's
     Artifact.libraryItem): a copy you delete is not made again. Pictures and archives get none (My files refuses them). */
  const NO_COPY = /^(png|jpe?g|gif|webp|svg|zip)$/;
  function keepCopy(x, { name, updated, size, pages }) {
    const kb = personalKb(); if (!kb || NO_COPY.test(name.split('.').pop().toLowerCase())) return;
    if (x.copy) {
      const d = docById(x.copy);
      if (!d || d.archived || d.updated >= updated) return;
      Object.assign(d, { updated, size, pages, status: d.status === 'processing' ? d.status : d.status === 'ready' ? 'outdated' : 'pending' });
      return;
    }
    const d = mkDoc(kb.id, uid('d-me'), name, { addedBy: 'You', updated, size, pages, status: 'pending' });
    D.docs.push(d); x.copy = d.id;
  }
  /** A file the assistant made in one of your chats, on its latest version. */
  function copyArt(a) {
    const l = a?.revs?.at(-1); if (!l || !X.chat?.isMine(convById(a.conv))) return;
    keepCopy(a, { name: a.file, updated: l.at, size: l.size, pages: l.sheets ? 1 : Math.max(1, Math.round((l.html || '').length / 2500)) });
  }
  /** Your Work item once it has content (a report from its saved outline on), as a Word document. */
  function copyWork(w) {
    if (!w || w.owner !== me().id || w.status === 'failed' || !Object.keys(w.data || {}).length) return;
    const n = JSON.stringify(w.data).length;
    keepCopy(w, { name: fileNameSafe(w.title) + '.docx', updated: w.updated, size: 14e3 + n * 2, pages: Math.max(1, Math.round(n / 3000)) });
  }
  /** Everything made before (seeded samples, another session) gets its copy when My files is listed. Idempotent. */
  function syncMade() { Object.values(D.artifacts || {}).forEach(copyArt); (D.works || []).forEach(copyWork); }
  X.myFiles = { art: copyArt, work: copyWork };

  /* ═══════════════ My contributions: what you shared, where it stands, what to do next ═══════════════ */
  const CTB_GROUPS = [['all', 'All', null], ['changes', 'Needs your action', ['changes']], ['review', 'In review', ['analyzing', 'review']],
    ['published', 'Published', ['published', 'publishing', 'queued', 'versioned', 'failed', 'update', 'stored']], ['rejected', LIFECYCLE.rejected.label, ['rejected']]];
  /** The one row action, only when the contribution waits on you. Everything else (Withdraw, Remove, Open) is in its panel. */
  const ctbAction = d => (lifecycleOf(d).key === 'changes' ? btn('Revise', { v: 'secondary', size: 'sm', icon: 'pencil', act: 'ctb-revise', data: { id: d.id } }) : '');
  P.contributions = () => {
    const uk = 'libCtb', u = ui(uk, { seg: 'all' });
    const all = myContributions();
    const group = CTB_GROUPS.find(g => g[0] === u.seg) || CTB_GROUPS[0];
    const inGroup = (d, g) => !g[2] || g[2].includes(lifecycleOf(d).key);
    const rows = all.filter(d => inGroup(d, group) && matchesQ(uk, d.name, kbById(d.kb)?.name));
    const contribute = canContribute() && all.length && S.pageState !== 'empty' ? btn('Contribute', { v: 'primary', icon: 'upload', act: 'contribute' }) : '';
    const empty = () => emptyState({ icon: 'upload', title: inLang('Share a document with everyone here', 'Chia sẻ tài liệu với mọi người'), desc: canContribute() ? inLang('Send lecture notes, forms or guides. A reviewer checks them, then everyone can find and ask about them. You follow each step here.', 'Gửi bài giảng, biểu mẫu hoặc hướng dẫn. Người duyệt kiểm tra, sau đó mọi người tìm và hỏi được. Bạn theo dõi từng bước ở đây.') : 'Documents you share with your team show up here, with where they stand.', actions: canContribute() ? btn(inLang('Send a document', 'Gửi tài liệu'), { v: 'primary', icon: 'upload', act: 'contribute' }) : btn('Browse knowledge', { v: 'primary', href: '/knowledge' }), boxed: true });
    const head = pageHeader({ title: 'My contributions', actions: contribute });
    const body = gate({
      loading: () => skelRows(4), empty,
      ok: () => {
        if (!all.length) return empty();
        // One view per state a contribution can be in; only what waits on you is counted. Search earns its place on a long list.
        const n = g => all.filter(d => inGroup(d, g)).length;
        const views = CTB_GROUPS.map(g => ({ id: g[0], label: g[1], count: g[0] === 'changes' ? n(g) : 0 }));
        const search = longOr(all.length, u.q) ? searchField({ uiKey: uk, placeholder: 'Search contributions' }) : '';
        const toolbar = contextBar(tabs(views, group[0], '', { act: 'lib-ctb-view', label: 'Show' }), search);
        if (!rows.length) return toolbar + noMatches(uk, ['seg'], 'contributions');
        return toolbar + list(rows.map(d => item({
          lead: fileIcon(d.type), title: esc(docTitle(d)), titleExtra: lifeChip(d, 'sm'),
          desc: `<span class="lib-ctb__desc"><span class="lib-ctb__kb">${esc(kbById(d.kb)?.name || '—')}</span>${dot}<span class="truncate">${esc(X.ctb.eventLine(d))}</span></span>`,
          trail: ctbAction(d), act: 'ctb-open', data: { id: d.id }, cls: 'lib-ctb',
        })), 'lib-list');
      },
    });
    return `<div class="page page--wide lib">${head}${body}</div>`;
  };
  /** ?open=<id> (Inbox, the Reader's Track, the submit toast) opens that contribution once, then leaves the address clean. */
  AFTER.contributions = ({ query }) => {
    if (!query.open) return;
    const id = query.open, q = { ...query }; delete q.open;
    const qs = new URLSearchParams(q).toString();
    history.replaceState(null, '', '#' + S.cur.path + (qs ? '?' + qs : ''));
    S.cur.query = q;
    const d = docById(id);
    if (d && canSeeDoc(d)) openDrawer('ctb', { id }); else toast('This contribution isn’t available', { tone: 'danger' });
  };
  A['lib-ctb-view'] = el => { ui('libCtb').seg = el.dataset.value; refresh(); };

  /* ── Saved ── */
  function savedTab() {
    const uk = 'libSaved', u = ui(uk, { sort: 'saved' });
    const all = savedResources();
    const toks = tokens(u.q || '');
    let shown = all.filter(d => (!toks.length || scoreRes(d, toks) > 0) && inKind(uk, d));
    if (u.sort === 'updated') shown = [...shown].sort((a, b) => b.updated - a.updated);
    else if (u.sort === 'title') shown = [...shown].sort((a, b) => a.name.localeCompare(b.name));
    const docs = X.samples.hasKnowledge();
    const empty = () => X.samples.empty({
      icon: 'bookmark', title: inLang('Keep the documents you come back to', 'Giữ lại tài liệu bạn hay mở'),
      desc: inLang('Select the bookmark on a document and it stays here.', 'Chọn biểu tượng dấu trang trên một tài liệu để giữ tài liệu đó ở đây.'),
      ids: ['academic-warning'], ownFirst: docs, action: docs ? btn(inLang('Find a document', 'Tìm tài liệu'), { v: 'primary', href: '/knowledge' }) : X.samples.ownFile(inLang('Use my file', 'Dùng tệp của tôi')),
    });
    const sortLabel = SAVED_SORTS[u.sort] || SAVED_SORTS.saved;
    const tools = longOr(all.length, u.q) ? searchField({ uiKey: uk, placeholder: 'Search saved' }) + btn(sortLabel, { v: 'ghost', size: 'sm', icon: 'sort', menu: 'lib-sort' }) : '';
    return gate({
      loading: () => skelGallery(6), empty,
      ok: () => {
        if (!all.length) return empty();
        // The bookmark on a tile removes it (with Undo); ⋯ has the rest. The line under a title: when it changed, then where it lives.
        const tile = d => X.libTile(d, { meta: [relLow(d.updated), kbById(d.kb)?.name], save: true, q: u.q || '' });
        return viewBar(uk, all, tools) + (shown.length ? gallery(shown.map(tile).join('')) : noMatches(uk, ['kind'], 'saved resources'));
      },
    });
  }
  MENUS['lib-sort'] = () => [{ section: 'Sort by' }, ...Object.entries(SAVED_SORTS).map(([v, l]) => ({ label: l, checked: ui('libSaved').sort === v, run: () => { ui('libSaved').sort = v; refresh(); } }))];

  /* ── My files ── */
  function filesTab(kb) {
    const uk = 'libFiles', u = ui(uk);
    const all = kb ? docsIn(kb.id).sort((a, b) => b.updated - a.updated) : [];
    const ups = (S.uploads || []).filter(x => x.kb === kb?.id);
    // Empty: what one's own files are for, over two finished results; the whole page still takes dropped files.
    const empty = () => X.samples.empty({
      icon: 'upload', title: inLang('Ask and practise on your own files', 'Hỏi và luyện tập trên tệp của bạn'),
      desc: inLang('Upload lecture notes, outlines or drafts to ask about them, make quizzes and write reports. Only you can see them.', 'Tải lên bài giảng, đề cương hoặc bản nháp để hỏi, tạo đề luyện tập và viết báo cáo. Chỉ bạn xem được.'),
      ids: ['academic-warning', 'normalization-quick'], action: btn('Upload', { v: 'secondary', icon: 'upload', act: 'lib-upload' }),
    });
    return gate({
      loading: () => skelGallery(8), empty,
      ok: () => {
        if (!all.length && !ups.length) return empty();
        const shown = all.filter(d => matchesQ(uk, d.name) && inKind(uk, d));
        const tools = longOr(all.length, u.q) ? searchField({ uiKey: uk, placeholder: 'Search my files' }) : '';
        // Files still uploading come first, then every file newest first. The line under a title: when, and the kind of file.
        const tiles = [...ups.map(upTile), ...shown.map(d => X.libTile(d, { meta: [relLow(d.updated), typeMeta(d)?.label] }))].join('');
        return viewBar(uk, all, tools) + (tiles ? gallery(tiles) : noMatches(uk, ['kind'], 'files'));
      },
    });
  }
  /** A file still on its way up: its kind's tile and how far it is. */
  const upTile = x => `<article class="lib-tile is-busy" aria-busy="true">
    <div class="lib-tile__media"><div class="doc-thumb doc-thumb--blank">${fileIcon(x.type, 'lg')}</div>${tileState('up', x.pct)}</div>
    <div class="lib-tile__text"><h3 class="lib-tile__title" translate="no">${esc(x.name)}</h3><p class="lib-tile__meta">${esc(fmtSize(x.size))}</p></div>
  </article>`;
  /** How far a file is, over its picture: uploading (with %), being prepared (how far its run is), couldn't be prepared
      (Try again), or a kind the assistant can't read (it still opens). A ready file shows nothing. */
  function tileState(kind, pct = 0, d = null) {
    const bar = `<span class="lib-tile__bar" style="--p:${Math.round(pct)}%"></span>`;
    if (kind === 'up') return `<span class="lib-tile__state">${spinner()}<span>Uploading ${Math.round(pct)}%</span></span>${bar}`;
    if (kind === 'prep') return `<span class="lib-tile__state">${spinner()}<span>Preparing…</span></span>${bar}`;
    if (kind === 'failed') return `<span class="lib-tile__state lib-tile__state--danger">${ic('alert-circle', 'i-sm')}<span class="lib-tile__state-text">Couldn’t prepare</span>${btn('Try again', { v: 'ghost', size: 'sm', act: 'lib-retry', data: { id: d.id }, cls: 'lib-tile__retry' })}</span>`;
    if (kind === 'unsupported') return `<span class="lib-tile__state" data-tip="${esc('The assistant can’t read this kind of file. You can still open it.')}">${ic('eye', 'i-sm')}<span>Open only</span></span>`;
    return '';
  }
  /** How far a running preparation is: the share of its steps done. */
  function runPct(d) {
    const t = d.task; if (!t?.phases?.length) return 6;
    const steps = Math.max(t.plan?.length || 5, t.phases.length + 1);
    return Math.min(96, Math.round(((t.phases.length - 0.5) / steps) * 100));
  }
  /** One tile (Saved, My files): the frame with the file's first page, its title (the link; the whole tile opens the quick
      preview), one quiet line, and — on hover or keyboard focus — Save (Saved) and ⋯. My files' tiles carry the file's state. */
  X.libTile = (d, { meta = [], save = false, q = '' } = {}) => {
    const personal = !!kbById(d.kb)?.personal;
    const waiting = ['processing', 'pending', 'outdated'].includes(d.status);
    const state = !personal ? '' : d.status === 'processing' ? tileState('prep', runPct(d)) : waiting ? tileState('prep', 4)
      : d.status === 'failed' ? tileState('failed', 0, d) : d.status === 'unsupported' ? tileState('unsupported') : '';
    const busy = personal && waiting;
    // Each part of the line in its own span: the last one (a collection name, a kind) gives way first, with an ellipsis.
    const line = meta.filter(Boolean).map(m => `<span>${esc(m)}</span>`).join(dot);
    return `<article class="${cx('lib-tile', busy && 'is-busy', personal && d.status === 'failed' && 'is-failed')}" ${busy ? 'aria-busy="true"' : ''}>
      <div class="lib-tile__media">${X.res.media(d, { q })}${state}</div>
      <div class="lib-tile__text">
        <h3 class="lib-tile__title" translate="no"><a class="lib-tile__link" href="#/doc/${esc(d.id)}" data-act="res-open" data-id="${esc(d.id)}">${markTokens(docTitle(d), tokens(q))}</a></h3>
        ${line ? `<p class="lib-tile__meta">${line}</p>` : ''}
      </div>
      <div class="lib-tile__tools">${save ? X.res.saveBtn(d) : ''}${X.res.moreBtn(d)}</div>
    </article>`;
  };
  A['lib-retry'] = el => { const d = docById(el.dataset.id); if (d && !X.processDocs([d], { quiet: true, notify: false })) toast('This file can’t be prepared', { tone: 'danger' }); };
})();

/* Space knowledge (docs/COMMUNITY.md): the space's documents — Documents (?tab=documents), the document panel (DR['sk-doc'])
   and capabilities (M['sk-cap']: what can be made from chosen documents, answered by the space's assistant). The home page
   is the path the assistant built from these documents (features/space-path.js).
   - Documents are references (materials): the published documents of the space's collections plus single documents linked to
     it, only those the caller can open. Joining never grants access (backend item_model.md §6).
   - The preview can show a space as on its first day (S.ui.spAsOf[space], Prototype bar → Journeys → Community lifecycle):
     member contributions and discussions after that moment are left out; anything made in this session still shows.
   Exports: X.spaceDocs(sp), X.spaceShown(sp, ts), X.spaceTopics(docs), X.spaceCapabilities(sp, docs), X.spaceDocuments(sp, ctx),
   X.spaceAsOf(id, firstDay). Prefix: sk-. */
(() => {
  'use strict';
  const H = () => X.sp;

  /* ═══════════════ Model ═══════════════ */
  /** The moment the preview shows a space as of (0 = now). Items made in this session (after the seed's NOW) always show. */
  const asOf = sp => S.ui.spAsOf?.[sp?.id] || 0;
  const shown = (sp, ts) => { const t = asOf(sp); return !t || !ts || ts <= t || ts > NOW; };
  X.spaceShown = shown;
  /** Every document the caller can open in the space: its collections' published, readable documents, then linked ones. */
  function spaceDocs(sp) {
    if (!sp) return [];
    const own = H().readableKbs(sp).flatMap(k => docsIn(k.id)).filter(d => canOpenRes(d) && isReaderVisible(d));
    const seen = new Set(own.map(d => d.id));
    return [...own, ...H().linkedDocs(sp).filter(d => !seen.has(d.id))].filter(d => shown(sp, d.contributed?.at));
  }
  X.spaceDocs = spaceDocs;
  /** Linked collections the caller can see but not read: shown locked, never opened. */
  const lockedKbs = sp => H().linkedKbs(sp).filter(k => kbRole(k) === 'none');
  const byNew = (a, b) => b.updated - a.updated;
  const href = (sp, q = {}) => `/space/${sp.id}?${new URLSearchParams(q)}`;
  const isPerson = name => name === 'You' || (D.members || []).some(m => m.name === name);
  const relLow = ts => rel(ts).replace(/^(Just now|Yesterday)$/, m => m.toLowerCase());
  /** Where a document comes from, in a space's lists: the person who shared it, or the collection that holds it. */
  function originOf(d) {
    // "Shared by {0}" means "common to" elsewhere in the dictionary: this sense is chosen here (localization-standards §3).
    if (isPerson(d.addedBy)) { const n = d.addedBy === 'You' ? me().name : d.addedBy, you = n === me().name; return `<span translate="no">${esc(you ? inLang('Shared by you', 'Do bạn chia sẻ') : inLang(`Shared by ${n}`, `Do ${n} chia sẻ`))}</span>`; }
    return `<span translate="no">${esc(kbById(d.kb)?.name || '')}</span>`;
  }
  const rowOpts = (sp, extra = {}) => d => ({ act: 'sk-doc', data: { space: sp.id }, origin: originOf(d), hide: ['concepts'], ...(typeof extra === 'function' ? extra(d) : extra) });
  /** Document filters: the classification schemes with two or more values among these documents, then the collection. */
  function facetsOf(docs) {
    const out = [];
    classSchemes().forEach(s => {
      const vals = [...new Set(docs.flatMap(d => resConcepts(d).filter(id => conceptById(id)?.scheme === s.id)))];
      if (vals.length > 1) out.push({ key: 'f_' + s.id, label: s.name, opts: [['', 'Any'], ...vals.sort((a, b) => conceptName(a).localeCompare(conceptName(b))).map(id => [id, conceptName(id)])], has: (d, v) => resConcepts(d).includes(v) });
    });
    const kbs = [...new Set(docs.map(d => d.kb))].map(kbById).filter(Boolean);
    if (kbs.length > 1) out.push({ key: 'kb', label: 'Collection', opts: [['', 'Any'], ...kbs.map(k => [k.id, k.name])], has: (d, v) => d.kb === v });
    return out;
  }
  /** Topics: the multi-label scheme that files most of these documents (subject areas, not document types), each concept with
      how many documents it files. The workspace's classification, not a taxonomy of the space. */
  function topicsOf(docs) {
    const schemes = classSchemes().filter(s => s.maxLabels !== 1).map(s => {
      const counts = {};
      docs.forEach(d => resConcepts(d).filter(id => conceptById(id)?.scheme === s.id).forEach(id => { counts[id] = (counts[id] || 0) + 1; }));
      const covered = docs.filter(d => resConcepts(d).some(id => counts[id])).length;
      return { s, counts, covered };
    }).filter(x => Object.keys(x.counts).length > 1).sort((a, b) => b.covered - a.covered);
    const best = schemes[0]; if (!best) return null;
    const items = Object.entries(best.counts).map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n || conceptName(a.id).localeCompare(conceptName(b.id)));
    return { scheme: best.s, items };
  }

  /* ── Capabilities ── */
  const padded = s => ` ${fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const labels = id => { const c = conceptById(id); return c ? [...Object.values(c.pref || {}), ...(c.alt || []).map(a => a[1])].map(padded) : []; };
  /** The concepts of a document that carry one of the signals (labels in any language, preferred and alternative). */
  const signalConcepts = (d, signals) => resConcepts(d).filter(id => signals.some(s => labels(id).some(l => l.includes(padded(s)))));
  const hits = (d, signals) => signalConcepts(d, signals).length > 0;
  /** The capabilities these documents support, most specific first: [{ id, label, desc, icon, fit, signal, why }]. */
  function capabilities(sp, docs) {
    return Object.entries(CAPABILITIES).map(([id, c]) => {
      const fit = c.signals ? docs.filter(d => hits(d, c.signals)) : docs;
      if (fit.length < c.min) return null;
      const names = c.signals ? [...new Set(fit.flatMap(d => signalConcepts(d, c.signals)))].map(conceptName) : [];
      // Why it's offered, in the space's own terms: how many documents fit and the concepts that made them fit (content, untranslated).
      const why = c.signals ? `${esc(plural(fit.length, 'document'))} · <span translate="no">${esc(names.slice(0, 2).join(', '))}</span>` : esc(c.min > 1 ? 'Pick two or more documents' : 'Pick any documents');
      return { id, ...c, fit, signal: !!c.signals, purpose: (c.purposes || []).includes(sp.type), why };
    }).filter(Boolean).sort((a, b) => b.signal - a.signal || b.purpose - a.purpose || b.fit.length - a.fit.length);
  }
  X.spaceTopics = topicsOf;
  X.spaceCapabilities = capabilities;
  const capRow = (sp, c, data = {}) => item({ lead: `<span class="sk-cap__icon">${ic(c.icon)}</span>`, title: esc(c.label), desc: `<span class="sk-cap__why">${c.why}</span>`, act: 'sk-cap', data: { space: sp.id, cap: c.id, ...data } });

  /* ═══════════════ Documents: one list, search and filters ═══════════════ */
  const uiKey = sp => 'skDocs_' + sp.id;
  function documentsTab(sp, ctx) {
    const uk = uiKey(sp), u = ui(uk, {}), all = spaceDocs(sp), locked = lockedKbs(sp);
    if (!all.length && !locked.length) return gate({ ok: () => emptyState({ icon: 'files', title: 'No documents yet', desc: ctx.manage ? 'Add the documents this community starts from.' : 'Once documents are added, they’re listed here.', actions: ctx.visitor ? '' : H().addMaterials(sp, 'primary'), boxed: true }) });
    const facets = facetsOf(all), keys = facets.map(f => f.key);
    const pinned = new Set((sp.pinned || []).map(p => p.doc));
    const rows = all.filter(d => facets.every(f => !u[f.key] || f.has(d, u[f.key])) && matchesQ(uk, docTitle(d), d.summary, d.addedBy))
      .sort((a, b) => pinned.has(b.id) - pinned.has(a.id) || byNew(a, b));
    const toolbar = selCount(uk)
      ? selectionBar(uk, btn('Use selected', { v: 'secondary', size: 'sm', icon: 'sparkles', iconRight: 'chevron-down', menu: 'sk-use', data: { space: sp.id } }))
      : `<div class="toolbar">${searchField({ uiKey: uk, placeholder: 'Search these documents' })}${facets.map(f => filterButton(f.label, uk, f.key, f.opts)).join('')}${clearFilters(uk, keys)}</div>`;
    const lockedRows = locked.map(k => `<div class="sk-locked">${ic('lock', 'i-sm')}<span class="grow"><b translate="no">${esc(k.name)}</b> · ${esc('You can’t open these documents. Being a member doesn’t change that.')}</span>${btn('Request access', { v: 'ghost', size: 'sm', act: 'kb-request', data: { kb: k.id } })}</div>`).join('');
    const page = paginate(rows, uk, 20);
    const listHtml = rows.length ? `${X.res.rows(page, rowOpts(sp, { select: uk }))}${pager(rows.length, uk, 20)}` : all.length ? noMatches(uk, keys, 'documents') : '';
    return gate({ loading: () => skelRows(6), ok: () => `${toolbar}<div class="${cx('sk-doclist', selCount(uk) && 'has-sel')}">${listHtml}</div>${lockedRows}` });
  }
  X.spaceDocuments = documentsTab;

  /* ═══════════════ Document panel ═══════════════ */
  A['sk-doc'] = el => { const { id, space } = el.dataset; if (docById(id)) openDrawer('sk-doc', { id, space }); };
  DR['sk-doc'] = ({ id, space }) => {
    const sp = spaceById(space), d = docById(id);
    if (!sp || !d || !canOpenRes(d)) return { title: 'Document unavailable', body: emptyState({ icon: 'lock', title: 'This document isn’t available', desc: 'It was removed, or it isn’t shared with you.', compact: true }) };
    const docs = spaceDocs(sp), manage = canManageSpace(sp);
    const pin = (sp.pinned || []).find(p => p.doc === d.id);
    const caps = capabilities(sp, [d]).filter(c => c.min <= 1);
    const compare = docs.length > 1 ? capabilities(sp, docs).find(c => c.id === 'compare') : null;
    const posts = X.spacePostsAbout ? X.spacePostsAbout(sp, d.id) : [];
    const who = X.whoCanSee && kbById(d.kb) ? X.whoCanSee(kbById(d.kb), docFolder(d)) : null;
    const r = res(d);
    const body = `${pin?.note ? `<div class="sk-pin">${ic('bookmark', 'i-sm')}<span><b>${esc(`Pinned by ${H().personName(pin.by)}`)}</b><span translate="no"> · ${esc(pin.note)}</span></span></div>` : ''}
      ${r.summary ? `<p class="sk-panel__summary" translate="no">${esc(r.summary)}</p>` : ''}
      ${caps.length || compare ? section('Make from this document', list([...caps.map(c => capRow(sp, { ...c, why: esc(c.desc) }, { docs: d.id })), ...(compare ? [capRow(sp, { ...compare, label: 'Compare with other documents', why: esc('Pick documents to compare with this one') }, { docs: d.id })] : [])], 'sp-side-list sk-caps')) : ''}
      ${posts.length ? section('Used in this community', list(posts.map(p => item({ lead: itemIcon(p.icon, '', 'sm'), title: `<span translate="no">${esc(p.title)}</span>`, desc: p.meta, href: p.href })), 'sp-side-list')) : ''}
      ${section('About', kv([
        ['Type', esc(typeMeta(d).label)],
        ['Collection', `<a class="link" href="#${kbHref(r.kb)}" translate="no">${esc(r.kb?.name || '')}</a>`],
        ['Added by', `<span translate="no">${esc(d.addedBy === 'You' ? me().name : d.addedBy || '—')}</span>`],
        who && ['Who can open it', `<span class="row gap-6">${ic(who.icon, 'i-sm muted')}${esc(who.label)}</span>`],
        ['Trust', X.res.trustChip(d) || esc(trustOf(d).label)],
      ]))}`;
    const linkedHere = (d.contexts || []).includes(sp.id);
    return {
      size: 'lg', lead: fileIcon(d.type), title: docTitle(d),
      desc: `<span class="row gap-6">${originOf(d)}<span aria-hidden="true">·</span>${esc(`Updated ${relLow(d.updated)}`)}</span>`,
      body,
      footStart: manage ? btn(pin ? 'Unpin' : 'Pin', { v: 'ghost', icon: pin ? 'x' : 'bookmark', act: 'sk-pin', data: { space: sp.id, id: d.id }, tip: pin ? '' : 'Show it first in Documents' }) + (linkedHere ? btn('Remove from space', { v: 'ghost', icon: 'x', act: 'sk-unlink', data: { space: sp.id, id: d.id } }) : '') : '',
      // "Read" is a homograph (a read message elsewhere): its Vietnamese is chosen here (localization-standards §3).
      foot: (isSearchable(d) ? btn('Ask about it', { icon: 'sparkles', act: 'sk-doc-ask', data: { id: d.id, space: sp.id } }) : '') + btn(inLang('Read', 'Đọc'), { v: 'primary', icon: 'book', act: 'sk-read', data: { id: d.id } }),
    };
  };
  A['sk-read'] = el => X.preview.open({ id: el.dataset.id });
  /** Ask about one document: the space's assistant beside the page, answering from that document. */
  A['sk-doc-ask'] = el => { const d = docById(el.dataset.id); closeDrawer(); if (d) A['sa-open']?.({ dataset: { space: el.dataset.space, docs: d.id, about: 'docs', q: inLang(`What does ${docTitle(d)} cover?`, `${docTitle(d)} có những nội dung gì?`) } }); };
  A['sk-pin'] = el => {
    const sp = spaceById(el.dataset.space), id = el.dataset.id; if (!sp || !canManageSpace(sp)) return;
    const prev = [...(sp.pinned || [])], on = prev.some(p => p.doc === id);
    sp.pinned = on ? prev.filter(p => p.doc !== id) : [...prev, { doc: id, note: '', by: me().id }];
    H().audit(on ? 'Unpinned a document' : 'Pinned a document', `${sp.name}: ${docTitle(docById(id))}`); persist(); refreshLayer(); refresh();
    toast(on ? 'Unpinned' : 'Pinned', { action: { label: 'Undo', run: () => { sp.pinned = prev; persist(); refreshLayer(); refresh(); } } });
  };
  A['sk-unlink'] = el => { closeDrawer(); A['sp-unlink-res']?.({ dataset: { id: el.dataset.space, doc: el.dataset.id } }); };

  /* ═══════════════ Ask and capabilities ═══════════════ */
  /** A capability opens a small dialog: which documents (the ones that fit, preselected), then the space's assistant. */
  A['sk-cap'] = el => {
    const { space, cap, docs = '', focus = '' } = el.dataset, sp = spaceById(space), all = spaceDocs(sp), c = sp && capabilities(sp, all).find(x => x.id === cap);
    if (!c) return;
    const given = docs.split(',').filter(id => all.some(d => d.id === id));
    const picked = given.length ? given : c.signal ? c.fit.slice().sort(byNew).slice(0, 6).map(d => d.id) : [];
    S.ui.skCap = { space, cap, picked, focus, q: '', err: '' };
    closeDrawer(); openModal('sk-cap', {});
  };
  M['sk-cap'] = () => {
    const f = ui('skCap'), sp = spaceById(f.space), all = spaceDocs(sp), c = sp && CAPABILITIES[f.cap];
    if (!c) return { title: 'Not available', body: '' };
    const fit = c.signals ? all.filter(d => hits(d, c.signals)) : [];
    const order = [...fit, ...all.filter(d => !fit.includes(d))].filter(d => matchesQ('skCap', docTitle(d)) || f.picked.includes(d.id));
    const h = H();
    const rows = order.map(d => h.pickRow({ id: 'skc-' + d.id, lead: fileIcon(d.type, 'sm'), title: `<span translate="no">${esc(docTitle(d))}</span>`, meta: originOf(d), checked: f.picked.includes(d.id), act: 'sk-cap-pick', data: { id: d.id } })).join('');
    return {
      size: 'lg', title: f.focus ? `${c.label} · ${conceptName(f.focus)}` : c.label, icon: c.icon, desc: esc(c.desc),
      body: `<div class="field"><span class="label">${esc(f.picked.length ? `Documents · ${f.picked.length} selected` : 'Documents')}</span>
        ${all.length >= TOOLS_MIN ? h.dlgSearch('skc-q', 'skCap.q', f.q, 'Search these documents') : ''}
        <div class="option-list sp-options mt-8" id="skc-list" data-keep-scroll role="group" aria-label="${esc('Documents')}">${rows || `<p class="t-sm muted sp-options__empty">${esc('No documents match.')}</p>`}</div>${h.pickError(f.err)}</div>`,
      footStart: `<span class="sk-cap__note">${ic('lock', 'i-xs')}${esc('The assistant answers beside the page. Only you see it until you save it for the community.')}</span>`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn('Ask the assistant', { v: 'primary', icon: 'sparkles', act: 'sk-cap-go' }),
    };
  };
  A['sk-cap-pick'] = el => { const f = ui('skCap'), id = el.dataset.id; f.picked = f.picked.includes(id) ? f.picked.filter(x => x !== id) : [...f.picked, id]; f.err = ''; refreshLayer(); };
  A['sk-cap-go'] = () => {
    const f = ui('skCap'), c = CAPABILITIES[f.cap], sp = spaceById(f.space); if (!c || !sp) return;
    if (f.picked.length < c.min) { f.err = c.min > 1 ? 'Pick at least two documents.' : 'Pick at least one document.'; refreshLayer(); return; }
    if (f.picked.length > 10) { f.err = 'Pick up to 10 documents.'; refreshLayer(); return; }
    closeModal();
    const label = tr(c.label) || c.label;
    A['sa-open']?.({ dataset: { space: sp.id, cap: f.cap, label: f.focus ? `${label} · ${conceptName(f.focus)}` : label, prompt: c.prompt(f.focus ? conceptName(f.focus) : ''), docs: f.picked.join(','), focus: f.focus } });
  };
  /** Use selected ▾ (Documents): the capabilities that fit the selected documents. */
  MENUS['sk-use'] = el => {
    const sp = spaceById(el.dataset.space); if (!sp) return [];
    const ids = selIds(uiKey(sp)), docs = spaceDocs(sp).filter(d => ids.includes(d.id));
    const caps = capabilities(sp, docs).filter(c => docs.length >= c.min);
    return caps.length ? [{ section: 'Make from these documents' }, ...caps.map(c => ({ label: c.label, icon: c.icon, run: () => A['sk-cap']({ dataset: { space: sp.id, cap: c.id, docs: (c.signal ? c.fit : docs).slice(0, 10).map(d => d.id).join(',') } }) }))] : [{ section: 'Nothing fits these documents yet' }];
  };

  /* ═══════════════ Lifecycle (preview only) ═══════════════ */
  /** Show a space as on its first day (the admin's seed only), or as it is today. Prototype tooling, not a product control. */
  X.spaceAsOf = (id, firstDay) => {
    const sp = spaceById(id); if (!sp) return;
    S.ui.spAsOf = { ...(S.ui.spAsOf || {}), [id]: firstDay ? (sp.created || NOW) + 2 * HOUR : 0 };
    refresh();
  };
})();

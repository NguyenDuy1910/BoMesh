/* Learning community — setup and knowledge updates (docs/COMMUNITY.md §3–4). The admin only provides documents; the
   assistant reads them, understands what they hold, organizes learning units and prepares the community. Later documents
   are fitted in incrementally: additions apply at once, structural changes and conflicts wait for the admin, nothing a
   member did is touched.
   - Setup (X.lnSetup): Reading the documents → Understanding the knowledge → Organizing learning units → Preparing the
     learning space; then Ready, Partially ready (some files couldn't be read) or Not enough to organize. No percentages:
     the page says what it is doing and what it found. Members see only that the community is being prepared.
   - Organizing (organize): a syllabus or study guide among the documents sets the order; otherwise the units are grouped
     by the workspace's classification and labelled AI-organized. Units draw on several documents and a document can serve
     several units. Prototype: the assistant has no model here — when the chosen documents are ones another community
     already organized, their units are reused (filtered to these documents); otherwise units come from the classification.
   - Updates (X.lnUpdate): each new document is classified as more practice, an enrichment, a new subject (proposed unit), a
     conflict with a key idea (the admin picks), or outside the community's scope (stays in Documents). Prototype: the
     outcome of the sample documents is prepared in D.learningSamples.updates.
   - Adjust units (optional, never required): rename, reorder, hide. Units keep their identity, so progress stays.
   State: S.ui.lnRun[space] (setup in progress), S.ui.lnUpd[space] (update in progress); results persist on sp.learning
   { setup { state, at, skipped, notUsed, seen }, changes [{ id, batch, at, doc, kind, unit, note, state }], batch }.
   Exports: X.lnDerived(sp), X.lnRunning(sp), X.lnSetup(id, { failed }), X.lnSetupView(sp, ctx), X.lnNotReady(sp, ctx),
   X.lnAdminNotice(sp, v), X.lnDocsBody(bucket), X.lnAddDocs(bucket, sp?) → { docs, failed }. Prefix: ln-. */
(() => {
  'use strict';
  const H = () => X.sp;
  const short = (s, n = 80) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
  const samples = () => D.learningSamples || {};
  const NO_TEXT = 'This file has no readable text. It may be a scanned image.';

  /* ═══════════════ Organizing ═══════════════ */
  /** Units from the workspace's classification: one per topic that files most of the documents, the most-read documents first,
      their summaries as key ideas and one open question per document (AI-generated, from that document). */
  function derived(docs) {
    const t = X.spaceTopics?.(docs), taken = new Set();
    const groups = t ? t.items.slice(0, 6).map(x => ({ title: conceptName(x.id), concept: x.id, docs: docs.filter(d => resConcepts(d).includes(x.id)) })) : [{ title: inLang('The documents', 'Các tài liệu'), docs }];
    return groups.map((g, i) => {
      const ds = g.docs.filter(d => !taken.has(d.id)).sort((a, b) => (b.views || 0) - (a.views || 0) || b.updated - a.updated).slice(0, 4);
      ds.forEach(d => taken.add(d.id));
      const told = ds.filter(d => d.summary).slice(0, 3), id = `a${i + 1}`;
      return { id, title: g.title, summary: '', concepts: [], minutes: Math.max(30, Math.round(ds.reduce((n, d) => n + (d.pages || 4), 0) * 3 / 30) * 30),
        docs: ds.map(d => ({ doc: d.id, pages: '', why: '' })), examples: [], more: [],
        points: told.map(d => ({ text: d.summary, cite: { item: d.id, page: 1, quote: d.summary } })),
        practice: told.map((d, j) => ({ id: `${id}-p${j + 1}`, origin: 'ai', type: 'open', q: inLang(`In your own words: what does “${docTitle(d)}” cover, and why does it matter here?`, `Bằng lời của bạn: “${docTitle(d)}” nói về điều gì và vì sao quan trọng ở đây?`), hint: inLang('Start from its first page: what problem does it address?', 'Bắt đầu từ trang đầu: tài liệu giải quyết vấn đề gì?'), answer: d.summary, explain: '', basis: { doc: d.id, page: 1 }, revisit: j })) };
    }).filter(u => u.docs.length);
  }
  /** A structure built now for a community the template met with documents but no stored structure (not saved). */
  X.lnDerived = sp => {
    const docs = X.spaceDocs(sp).filter(d => d.learnable !== false); if (!docs.length) return null;
    const units = derived(docs); if (!units.length) return null;
    return { basis: { kind: 'derived' }, organizedAt: sp.created || NOW, reviewed: null, auto: true, units, findings: [{ kind: 'structure', text: inLang('No syllabus or study guide among the documents: units are grouped by topic.', 'Không có đề cương hay hướng dẫn học trong tài liệu: các phần được nhóm theo chủ đề.'), docs: [] }] };
  };
  const primaryConcept = d => (d.concepts || []).find(c => c.primary)?.id || resConcepts(d)[0];
  /** Organize the documents (usable ones) into learning units; report what couldn't be used and why. */
  function organize(sp, docs, failed) {
    const usable = docs.filter(d => d.learnable !== false), notUsed = docs.filter(d => d.learnable === false);
    const lost = [...failed.map(d => ({ kind: 'gap', text: inLang(`Couldn’t read “${docTitle(d)}”: it has no readable text (it looks like a scanned image).`, `Không đọc được “${docTitle(d)}”: tệp không có chữ đọc được (có vẻ là ảnh chụp).`), docs: [d.id] })),
      ...notUsed.map(d => ({ kind: 'scope', text: inLang(`“${docTitle(d)}” has nothing to learn from (no explanations or exercises). It stays in Documents.`, `“${docTitle(d)}” không có nội dung để học (không có giải thích hay bài tập). Tài liệu vẫn nằm trong mục Tài liệu.`), docs: [d.id] }))];
    const base = { skipped: failed.map(d => d.id), notUsed: notUsed.map(d => d.id) };
    if (usable.length < 2) return { ...base, state: 'insufficient', learning: { units: [], findings: lost, organizedAt: Date.now(), reviewed: null } };
    const ids = new Set(usable.map(d => d.id));
    // Prototype stand-in for the model: the community that already organized most of these documents.
    const bp = (D.spaces || []).filter(s => s.id !== sp.id && s.learning?.units?.length).map(s => ({ s, n: new Set(s.learning.units.flatMap(u => u.docs.map(x => x.doc)).filter(id => ids.has(id))).size })).sort((a, b) => b.n - a.n)[0];
    let L;
    if (bp && bp.n >= 2) {
      const src = clone(bp.s.learning);
      const units = src.units.map(u => {
        const ok = id => ids.has(id);
        delete u.addedAt; delete u.updatedAt; delete u.hidden;
        return { ...u, docs: u.docs.filter(x => ok(x.doc)).map(({ doc, pages, why }) => ({ doc, pages, why })), points: u.points.filter(p => ok(p.cite.item)).map(({ text, cite }) => ({ text, cite })), examples: (u.examples || []).filter(e => ok(e.cite.item)).map(({ title, text, cite }) => ({ title, text, cite })),
          practice: u.practice.filter(q => (!q.from || ok(q.from.doc)) && (!q.basis || ok(q.basis.doc))).map(q => { const c = { ...q }; delete c.addedAt; return c; }), more: (u.more || []).filter(q => !q.basis || ok(q.basis.doc)) };
      }).filter(u => u.docs.length);
      // Documents the other community didn't have join the unit whose documents share their main subject.
      const used = new Set(units.flatMap(u => u.docs.map(x => x.doc)));
      usable.filter(d => !used.has(d.id)).forEach(d => {
        const c = primaryConcept(d), u = c && units.find(x => x.docs.some(y => primaryConcept(docById(y.doc)) === c));
        if (u) u.docs.push({ doc: d.id, pages: '', why: d.summary ? short(d.summary, 70) : '' });
      });
      const basis = src.basis?.doc && ids.has(src.basis.doc) ? src.basis : { kind: 'derived' };
      const findings = (src.findings || []).filter(f => (f.docs || []).every(id => ids.has(id)) && (f.kind !== 'structure' || basis.kind !== 'derived'));
      if (basis.kind === 'derived') findings.unshift({ kind: 'structure', text: inLang('No syllabus or study guide among the documents: units are grouped by topic.', 'Không có đề cương hay hướng dẫn học trong tài liệu: các phần được nhóm theo chủ đề.'), docs: [] });
      L = { basis, units, findings };
    } else {
      L = { basis: { kind: 'derived' }, units: derived(usable), findings: [{ kind: 'structure', text: inLang('No syllabus or study guide among the documents: units are grouped by topic.', 'Không có đề cương hay hướng dẫn học trong tài liệu: các phần được nhóm theo chủ đề.'), docs: [] }] };
    }
    if (!L.units.length) return { ...base, state: 'insufficient', learning: { units: [], findings: lost, organizedAt: Date.now(), reviewed: null } };
    return { ...base, state: failed.length ? 'partial' : 'ready', learning: { ...L, findings: [...L.findings, ...lost], organizedAt: Date.now(), reviewed: null } };
  }

  /* ═══════════════ Setup ═══════════════ */
  const PHASES = [
    ['Reading the documents', 'Text, tables and formulas, file by file'],
    ['Understanding the knowledge', 'The subjects, how they connect, and which parts explain, show examples or ask questions'],
    ['Organizing learning units', 'Related material from several documents grouped into units, in a sensible order'],
    ['Preparing the learning space', 'A starting point, the sources behind every unit, practice where the documents have it'],
  ];
  const runs = () => (S.ui.lnRun ??= {});
  X.lnRunning = sp => runs()[sp.id] || null;
  /** Start setup over the community's documents now (failed: uploads that couldn't be read). Prototype: a few seconds;
      instant commits at once (prototype journeys that start from a ready community). */
  X.lnSetup = (id, { failed = [], instant = false } = {}) => {
    const sp = spaceById(id); if (!sp) return;
    const docs = X.spaceDocs(sp), bad = failed.map(docById).filter(Boolean);
    const result = organize(sp, docs, bad);
    const commit = () => {
      sp.learning = { ...result.learning, more: {}, changes: [], setup: { state: result.state, at: Date.now(), skipped: result.skipped, notUsed: result.notUsed, seen: false } };
      H().audit(result.state === 'insufficient' ? 'Setup found too little to organize' : 'Organized the learning content', sp.name);
      persist();
    };
    if (instant) { commit(); return; }
    const run = runs()[id] = { phase: 0, docs: [...docs.map(d => d.id), ...bad.map(d => d.id)], read: 0, found: 0, units: 0, result };
    refresh();
    const step = () => {
      if (runs()[id] !== run) return;
      if (run.phase === 0 && run.read < run.docs.length) { run.read++; refresh(); return setTimeout(step, run.docs.length > 10 ? 160 : 260); }
      if (run.phase === 0) { run.phase = 1; refresh(); return setTimeout(step, 500); }
      if (run.phase === 1 && run.found < result.learning.findings.length) { run.found++; refresh(); return setTimeout(step, 520); }
      if (run.phase === 1) { run.phase = 2; refresh(); return setTimeout(step, 400); }
      if (run.phase === 2 && run.units < result.learning.units.length) { run.units++; refresh(); return setTimeout(step, 380); }
      if (run.phase === 2) { run.phase = 3; refresh(); return setTimeout(step, 1100); }
      delete runs()[id];
      commit(); refresh();
      if (canManageSpace(sp)) toast(result.state === 'insufficient' ? inLang('Not enough to organize learning yet', 'Chưa đủ tài liệu để sắp xếp nội dung học') : inLang(`${sp.name} is ready`, `${sp.name} đã sẵn sàng`));
    };
    setTimeout(step, 400);
  };
  function phaseDetail(sp, run, k) {
    const r = run.result;
    if (k === 0) {
      const rows = run.docs.slice(0, Math.min(run.read + 1, run.docs.length)).slice(-8).map(id => {
        const d = docById(id), done = run.docs.indexOf(id) < run.read, bad = r.skipped.includes(id);
        const st = !done ? `${spinner()}<span>${esc('Reading')}</span>` : bad ? `${ic('alert-circle', 'i-sm')}<span>${esc('Couldn’t read')}</span>` : `${ic('check', 'i-sm')}<span>${esc('Read')}</span>`;
        return `<li class="${cx(bad && done && 'is-bad', done && !bad && 'is-done')}">${fileIcon(d.type, 'sm')}<span class="grow truncate" translate="no">${esc(docTitle(d))}</span><span class="ln-run__st">${st}</span></li>`;
      });
      const more = run.docs.length > 8 && run.read > 8 ? `<p class="ln-run__more">${esc(inLang(`${run.read} of ${run.docs.length} documents`, `${run.read}/${run.docs.length} tài liệu`))}</p>` : '';
      return `<ul class="ln-run__docs">${rows.join('')}</ul>${more}`;
    }
    if (k === 1) return run.found ? findingsHtml(r.learning.findings.slice(0, run.found)) : '';
    if (k === 2) return run.units ? `<ol class="ln-run__units">${r.learning.units.slice(0, run.units).map(u => `<li><span translate="no">${esc(u.title)}</span><span class="ln-run__from">${esc(inLang(`from ${plural(u.docs.length, 'document')}`, `từ ${u.docs.length} tài liệu`))}</span></li>`).join('')}</ol>` : '';
    return '';
  }
  const FIND_ICON = { structure: 'route', practice: 'check-circle', gap: 'circle-dashed', conflict: 'alert', outdated: 'clock', scope: 'ban' };
  const findingsHtml = fs => `<ul class="ln-findings">${fs.map(f => `<li>${ic(FIND_ICON[f.kind] || 'info', 'i-sm')}<span translate="no">${esc(f.text)}</span></li>`).join('')}</ul>`;
  X.lnSetupView = (sp, ctx) => {
    const run = X.lnRunning(sp);
    if (!ctx.manage) return `<section class="ln-sec ln-wait">${emptyState({ icon: 'sparkles', title: 'This community is being prepared', desc: esc('Its learning content appears here in a moment. Discussion is already open.'), compact: true })}</section>`;
    return `<section class="ln-sec ln-setup" role="status" aria-live="polite">
      <p class="ln-kicker">${esc('Setting up')}</p>
      <h2 class="ln-setup__title">${esc(inLang(`Preparing the learning space from ${plural(run.docs.length, 'document')}`, `Đang chuẩn bị không gian học từ ${run.docs.length} tài liệu`))}</h2>
      <p class="ln-setup__desc">${esc('You don’t need to stay here. Nothing is published to members until it’s ready, and you can adjust it afterwards.')}</p>
      <ol class="ln-phases">${PHASES.map(([t, d], k) => `<li class="${cx('ln-phase', k < run.phase && 'is-done', k === run.phase && 'is-now')}">
        <span class="ln-phase__mark">${k < run.phase ? ic('check', 'i-sm') : k === run.phase ? spinner() : ''}</span>
        <div class="ln-phase__body"><p class="ln-phase__title">${esc(t)}</p>${k === run.phase ? `<p class="ln-phase__desc">${esc(d)}</p>` : ''}${k <= run.phase ? phaseDetail(sp, run, k) : ''}</div></li>`).join('')}</ol>
    </section>`;
  };
  /** No structure: waiting for documents, or the documents weren't enough. */
  X.lnNotReady = (sp, ctx) => {
    const st = sp.learning?.setup;
    if (!ctx.manage) return `<section class="ln-sec ln-wait">${emptyState({ icon: 'book', title: 'This community is being prepared', desc: esc('Learning content appears here once the organisers have added the documents to learn from. Discussion is already open.'), compact: true })}</section>`;
    const add = btn('Add documents', { v: 'primary', icon: 'upload', act: 'ln-add', data: { space: sp.id } });
    if (st?.state === 'insufficient') return `<section class="ln-sec ln-start">
      <div class="ln-start__icon">${ic('circle-dashed', 'i-lg')}</div>
      <h2 class="ln-start__title">${esc('Not enough to organize learning yet')}</h2>
      <p class="ln-start__desc">${esc('BoMesh needs material that explains the subject or practises it. It won’t invent a course from general knowledge.')}</p>
      ${(sp.learning.findings || []).length ? `<div class="ln-start__found"><p class="ln-label">${esc('What it found')}</p>${findingsHtml(sp.learning.findings)}</div>` : ''}
      <div class="ln-start__found"><p class="ln-label">${esc('What helps')}</p><ul class="ln-helps"><li>${esc('Lecture notes, handbooks or guides that explain the subject')}</li><li>${esc('Exercise sets or past questions, ideally with solutions')}</li><li>${esc('A syllabus or study guide, if there is one: its order is followed')}</li></ul></div>
      <div class="ln-start__acts">${add}</div></section>`;
    return `<section class="ln-sec ln-start">
      <div class="ln-start__icon">${ic('upload', 'i-lg')}</div>
      <h2 class="ln-start__title">${esc('Add the documents members will learn from')}</h2>
      <p class="ln-start__desc">${esc('BoMesh reads them and organizes learning units with their sources and practice. You don’t design lessons or write questions; you can adjust what it organizes afterwards.')}</p>
      <ul class="ln-helps"><li>${esc('Lecture notes, handbooks or guides that explain the subject')}</li><li>${esc('Exercise sets or past questions, ideally with solutions')}</li><li>${esc('A syllabus or study guide, if there is one: its order is followed')}</li></ul>
      <div class="ln-start__acts">${add}</div></section>`;
  };

  /* ═══════════════ Admin notice on the home page: setup outcome, knowledge updates ═══════════════ */
  X.lnAdminNotice = (sp, v) => {
    const L = sp.learning; if (!L) return '';
    const out = [];
    const upd = S.ui.lnUpd?.[sp.id];
    if (upd) out.push(`<div class="ln-notice" role="status" aria-live="polite">${spinner()}<div class="grow"><p class="ln-notice__title">${esc(inLang(`Checking how ${plural(upd.n, 'new document')} fit`, `Đang xem ${upd.n} tài liệu mới khớp với nội dung học thế nào`))}</p><p class="ln-notice__desc">${esc(upd.phase ? 'Comparing them with the learning units' : 'Reading the new documents')}</p></div></div>`);
    const changes = (L.changes || []).filter(c => c.batch === L.batch?.id);
    const pending = (L.changes || []).filter(c => c.state === 'pending');
    if (pending.length || (L.batch && !L.batch.seen && changes.length)) out.push(updatePanel(sp, L, changes, pending));
    const st = L.setup;
    if (st && !st.seen && st.state !== 'insufficient') {
      const lost = [...(st.skipped || []), ...(st.notUsed || [])].map(docById).filter(Boolean);
      const b = v.basis || {}, follows = b.kind !== 'derived' && b.label ? inLang(`, following ${b.label}`, `, theo ${b.label}`) : '';
      const head = inLang(`Organized ${plural(v.units.length, 'learning unit')} from ${plural(v.docs.length, 'document')}${follows}. Members can start now.`, `Đã sắp xếp ${v.units.length} phần học từ ${v.docs.length} tài liệu${follows}. Thành viên có thể bắt đầu ngay.`);
      const acts = btn('Adjust units', { act: 'ln-adjust', data: { space: sp.id } }) + btn('Dismiss', { v: 'ghost', act: 'ln-setup-seen', data: { space: sp.id } });
      out.push(st.state === 'partial'
        ? alertBox('warning', inLang(`Ready, with ${plural(lost.length, 'document')} left out`, `Đã sẵn sàng, ${lost.length} tài liệu chưa dùng được`), `${esc(head)}<ul class="ln-lost">${lost.map(d => `<li><span translate="no">${esc(docTitle(d))}</span> — ${esc(d.status === 'failed' ? NO_TEXT : 'Nothing to learn from; it stays in Documents.')}</li>`).join('')}</ul>`, btn('Replace file', { act: 'ln-replace', data: { space: sp.id } }) + acts)
        : alertBox('success', 'Ready', `${esc(head)} ${esc('Nothing needs your review: adjust the units any time.')}`, acts));
    }
    return out.length ? `<div class="ln-notices">${out.join('')}</div>` : '';
  };
  const KINDS = { practice: ['check-circle', 'More practice'], enrich: ['plus', 'Enriched'], 'new-unit': ['list-plus', 'New subject'], conflict: ['alert', 'Conflict'], 'out-of-scope': ['ban', 'Not used for learning'], source: ['file-plus', 'New source'] };
  function changeRow(sp, c) {
    const d = docById(c.doc), u = c.unit && X.learnView(sp)?.units.find(x => x.id === c.unit);
    const k = KINDS[c.kind] || KINDS.enrich;
    const acts = c.state !== 'pending' ? (u && ['applied', 'accepted'].includes(c.state) ? linkBtn('Open unit', { href: `/space/${sp.id}?unit=${u.id}` }) : '')
      : c.kind === 'new-unit' ? btn('Add unit', { size: 'sm', v: 'secondary', act: 'ln-decide', data: { space: sp.id, change: c.id, choice: 'accept' } }) + btn('Not now', { size: 'sm', v: 'ghost', act: 'ln-decide', data: { space: sp.id, change: c.id, choice: 'decline' } })
        : btn('Use the newer document', { size: 'sm', v: 'secondary', act: 'ln-decide', data: { space: sp.id, change: c.id, choice: 'accept' } }) + btn('Keep current', { size: 'sm', v: 'ghost', act: 'ln-decide', data: { space: sp.id, change: c.id, choice: 'decline' } });
    const outcome = { accepted: c.kind === 'new-unit' ? 'Added as a unit' : 'Updated from the newer document', declined: c.kind === 'new-unit' ? 'Not added. The document stays in Documents.' : 'Kept the current text' }[c.state];
    return `<li class="${cx('ln-change', 'is-' + c.state)}">${ic(k[0], 'i-sm')}<div class="grow"><p class="ln-change__note" translate="no">${esc(c.note)}</p><p class="ln-change__doc">${fileIcon(d?.type || 'pdf', 'sm')}<span translate="no">${esc(d ? docTitle(d) : '')}</span>${outcome ? `<span class="ln-change__out">· ${esc(outcome)}</span>` : ''}</p></div><div class="ln-change__acts">${acts}</div></li>`;
  }
  function updatePanel(sp, L, changes, pending) {
    const rest = changes.filter(c => c.state !== 'pending');
    const group = (title, rows) => (rows.length ? `<div class="ln-changes__group"><p class="ln-label">${esc(title)}</p><ul class="ln-changes">${rows.map(c => changeRow(sp, c)).join('')}</ul></div>` : '');
    const added = rest.filter(c => ['applied', 'accepted'].includes(c.state)), other = rest.filter(c => !['applied', 'accepted'].includes(c.state));
    return `<section class="ln-update" aria-labelledby="ln-upd-title">
      <div class="ln-update__head"><div class="grow"><h2 class="ln-update__title" id="ln-upd-title">${esc('Knowledge update')}</h2><p class="ln-update__desc">${esc(inLang(`${plural(L.batch?.n || changes.length, 'new document')} checked ${L.batch ? rel(L.batch.at).toLowerCase() : ''}. Members’ progress and contributions are unchanged; new material is marked for them.`, `Đã xem ${L.batch?.n || changes.length} tài liệu mới. Tiến độ và đóng góp của thành viên giữ nguyên; nội dung mới được đánh dấu cho họ.`))}</p></div>
        ${pending.length ? chip(inLang(`${pending.length} to decide`, `${pending.length} cần quyết định`), { tone: 'warning', size: 'sm' }) : btn('Done', { size: 'sm', v: 'ghost', act: 'ln-batch-seen', data: { space: sp.id } })}</div>
      ${group('Needs your decision', pending)}${group('Added to the learning content', added)}${group('Not used for learning', other)}
    </section>`;
  }
  A['ln-setup-seen'] = el => { const sp = spaceById(el.dataset.space); if (sp?.learning?.setup) { sp.learning.setup.seen = true; persist(); refresh(); } };
  A['ln-batch-seen'] = el => { const sp = spaceById(el.dataset.space); if (sp?.learning?.batch) { sp.learning.batch.seen = true; persist(); refresh(); } };
  /** Replace a file that couldn't be read: the preview drops it (a real upload would read the new file). */
  A['ln-replace'] = el => {
    const sp = spaceById(el.dataset.space), st = sp?.learning?.setup; if (!st) return;
    const gone = (st.skipped || []).map(docById).filter(Boolean);
    gone.forEach(d => { d.archived = true; });
    st.skipped = []; st.state = st.notUsed?.length ? 'partial' : 'ready'; sp.learning.findings = (sp.learning.findings || []).filter(f => !(f.docs || []).some(id => gone.some(d => d.id === id)));
    persist(); refresh(); toast(inLang('Removed the unreadable file. Upload a text version to add it.', 'Đã gỡ tệp không đọc được. Tải lên bản có chữ để thêm lại.'));
  };

  /* ═══════════════ Adding documents: upload, or choose from Knowledge ═══════════════ */
  /** Sample files "on this computer" for the prototype's drop zone: the space's prepared update documents, else the workspace's
      sample uploads (the create wizard). */
  const sampleFiles = sp => (sp && samples().updates?.[sp.id]?.map(e => e.doc)) || samples().uploads || [];
  /** Documents the person can choose from Knowledge: published, readable, not personal, not in the space already. */
  function candidates(f, sp) {
    const inSpace = new Set(sp ? X.spaceDocs(sp).map(d => d.id) : []);
    return D.docs.filter(d => !d.archived && canOpenRes(d) && isReaderVisible(d) && !kbById(d.kb)?.personal && !inSpace.has(d.id) && (!d.stage || d.stage === 'published'));
  }
  X.lnDocsBody = (bucket, sp) => {
    const f = ui(bucket), all = candidates(f, sp), kbs = [...new Set(all.map(d => d.kb))].map(kbById).filter(Boolean);
    const kb = f.kb && kbs.some(k => k.id === f.kb) ? f.kb : '';
    const q = fold(f.q || '').trim(), shown = all.filter(d => (!kb || d.kb === kb) && (!q || fold(d.name).includes(q))).slice(0, 60);
    const files = sampleFiles(sp).filter(s => (f.uploads || []).includes(s.id));
    const drop = `<div class="ln-drop">${ic('upload', 'i-md')}<div class="grow"><p class="ln-drop__title">${esc('Drop files here')}</p><p class="ln-drop__desc">${esc('PDF, Word, PowerPoint, Markdown, spreadsheets. Each file is read before anything is organized.')}</p></div>${btn('Browse files', { size: 'sm', act: 'ln-browse', data: { bucket, space: sp?.id || '' } })}</div>
      ${files.length ? `<ul class="ln-files">${files.map(s => `<li>${fileIcon(s.name.split('.').pop(), 'sm')}<span class="grow truncate" translate="no">${esc(s.name)}</span><span class="ln-files__size">${esc(fmtSize(s.size || 380e3))}</span>${iconBtn('x', 'Remove', { act: 'ln-unbrowse', data: { bucket, id: s.id }, size: 'sm' })}</li>`).join('')}</ul>` : ''}`;
    const picked = (f.picked || []).length;
    const pick = `<div class="ln-pick">
      <div class="ln-pick__bar">${searchField({ id: `${bucket}-q`, bind: `${bucket}.q`, value: f.q || '', placeholder: 'Search Knowledge', size: 'md', live: true, label: 'Search Knowledge' })}${kbs.length > 1 ? select({ id: `${bucket}-kb`, bind: `${bucket}.kb`, value: kb, size: 'md', label: 'Collection', change: 'ln-kb', options: [['', 'All collections'], ...kbs.map(k => [k.id, k.name])] }) : ''}</div>
      <div class="row between gap-8 mt-8"><span class="t-sm muted">${esc(picked ? plural(picked, 'document') + ' ' + inLang('selected', 'đã chọn') : 'Only documents you can open are listed. Who can open them doesn’t change.')}</span>${shown.length && (kb || q) ? linkBtn(shown.every(d => (f.picked || []).includes(d.id)) ? 'Clear these' : inLang(`Select all ${shown.length}`, `Chọn cả ${shown.length}`), { act: 'ln-pick-all', data: { bucket, space: sp?.id || '' } }) : ''}</div>
      <div class="option-list sp-options ln-pick__list" id="${bucket}-list" data-keep-scroll role="group" aria-label="${esc('Documents in Knowledge')}">${shown.length ? shown.map(d => H().pickRow({ id: `${bucket}-${d.id}`, lead: fileIcon(d.type, 'sm'), title: `<span translate="no">${esc(docTitle(d))}</span>`, meta: `<span translate="no">${esc(kbById(d.kb)?.name || '')}</span>`, checked: (f.picked || []).includes(d.id), act: 'ln-pick-doc', data: { bucket, id: d.id } })).join('') : `<p class="t-sm muted sp-options__empty">${esc('No documents match.')}</p>`}</div></div>`;
    return `<div class="ln-add"><p class="ln-label">${esc('Upload files')}</p>${drop}<p class="ln-label mt-16">${esc('Or choose from Knowledge')}</p>${pick}</div>`;
  };
  A['ln-browse'] = el => {
    const f = ui(el.dataset.bucket), sp = spaceById(el.dataset.space), have = new Set(f.uploads || []);
    const inSpace = d => !!sp && !!d && (sp.kbs || []).includes(d.kb) || (d?.contexts || []).includes(sp?.id);
    f.uploads = [...have, ...sampleFiles(sp).filter(s => !have.has(s.id) && !inSpace(docById(s.id))).map(s => s.id)];
    if (f.uploads.length === have.size) toast('No more sample files in the prototype');
    refreshLayer();
  };
  A['ln-unbrowse'] = el => { const f = ui(el.dataset.bucket); f.uploads = (f.uploads || []).filter(x => x !== el.dataset.id); refreshLayer(); };
  A['ln-pick-doc'] = el => { const f = ui(el.dataset.bucket), id = el.dataset.id; f.picked = (f.picked || []).includes(id) ? f.picked.filter(x => x !== id) : [...(f.picked || []), id]; refreshLayer(); };
  A['ln-kb'] = el => { ui(el.id.replace(/-kb$/, '')).kb = el.value; refreshLayer(); };
  A['ln-pick-all'] = el => {
    const f = ui(el.dataset.bucket), sp = spaceById(el.dataset.space), q = fold(f.q || '').trim();
    const shown = candidates(f, sp).filter(d => (!f.kb || d.kb === f.kb) && (!q || fold(d.name).includes(q))).slice(0, 60).map(d => d.id);
    const all = shown.every(id => (f.picked || []).includes(id));
    f.picked = all ? (f.picked || []).filter(id => !shown.includes(id)) : [...new Set([...(f.picked || []), ...shown])];
    refreshLayer();
  };
  /** Turn a sample file into a document of the space's own collection (an upload by the person). */
  function materialize(spec, kbId) {
    const have = docById(spec.id); if (have) return have;
    const failed = spec.fails === 'no-text';
    const d = Object.assign(mkDoc(kbId, spec.id, spec.name, { addedBy: me().name, updated: Date.now(), pages: spec.pages || 6, size: spec.size || 380e3, passages: failed ? 0 : 40, status: failed ? 'failed' : 'ready', error: failed ? NO_TEXT : '' }),
      { concepts: clone(spec.concepts || []), lang: spec.lang || 'vi', summary: spec.summary || '', views: 0, ...(spec.learnable === false ? { learnable: false } : {}) });
    D.docs.push(d); return d;
  }
  /** Add the chosen documents to a space: uploads into its own collection (made when it has none), Knowledge documents linked
      (access unchanged). Returns the new documents and the uploads that couldn't be read. */
  X.lnAddDocs = (bucket, sp) => {
    const f = ui(bucket), pool = [...sampleFiles(sp), ...(samples().thin || [])], specs = pool.filter(s => (f.uploads || []).includes(s.id));
    let kb = H().linkedKbs(sp).find(k => canEditKb(k));
    if (specs.length && !kb) { kb = H().makeSpaceKb(sp); sp.kbs = [kb.id, ...(sp.kbs || [])]; }
    // A sample uploaded before (another demo community) is linked rather than uploaded twice.
    const ups = specs.map(s => { const d = materialize(s, kb.id); if (d.kb !== kb.id) d.contexts = [...new Set([...(d.contexts || []), sp.id])]; return d; });
    const linked = (f.picked || []).map(docById).filter(Boolean);
    linked.forEach(d => { d.contexts = [...new Set([...(d.contexts || []), sp.id])]; });
    return { docs: [...ups.filter(d => d.status !== 'failed'), ...linked], failed: ups.filter(d => d.status === 'failed') };
  };
  A['ln-add'] = el => {
    const sp = spaceById(el.dataset.space); if (!sp || !canManageSpace(sp)) return;
    S.ui.lnAdd = { space: sp.id, uploads: [], picked: [], q: '', kb: '', busy: false, err: '' };
    openModal('ln-add', {});
  };
  M['ln-add'] = () => {
    const f = ui('lnAdd'), sp = spaceById(f.space); if (!sp) return { title: 'Not available', body: '' };
    const n = (f.uploads || []).length + (f.picked || []).length, has = !!X.learnView(sp) && !!sp.learning?.units?.length;
    return {
      title: 'Add documents', icon: 'upload', size: 'lg',
      desc: esc(has ? 'BoMesh checks how each new document fits: more practice, a richer unit, a new subject or a conflict. Members’ progress stays as it is.' : 'BoMesh reads them and organizes the learning units. Members see the result when it’s ready.'),
      body: X.lnDocsBody('lnAdd', sp) + (f.err ? H().pickError(f.err) : ''),
      footStart: 'Prototype: “Browse files” adds sample files.',
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn(n ? inLang(`Add ${plural(n, 'document')}`, `Thêm ${n} tài liệu`) : 'Add', { v: 'primary', icon: 'plus', act: 'ln-add-go', loading: f.busy }),
    };
  };
  A['ln-add-go'] = async () => {
    const f = ui('lnAdd'), sp = spaceById(f.space); if (!sp || f.busy) return;
    if (!(f.uploads || []).length && !(f.picked || []).length) { f.err = 'Upload a file or choose a document first.'; refreshLayer(); return; }
    f.busy = true; refreshLayer(); await sleep(400);
    const { docs, failed } = X.lnAddDocs('lnAdd', sp);
    H().audit('Added documents to a community', `${sp.name}: ${[...docs, ...failed].map(d => d.name).join(', ')}`);
    persist(); closeModal();
    if (sp.learning?.units?.length) X.lnUpdate(sp.id, [...docs, ...failed].map(d => d.id));
    else X.lnSetup(sp.id, { failed: failed.map(d => d.id) });
  };

  /* ═══════════════ Knowledge updates ═══════════════ */
  const unitOf = (L, id) => L.units.find(u => u.id === id);
  const stamp = (arr, at) => (arr || []).map(x => ({ ...clone(x), addedAt: at }));
  function addDoc(u, docId, why, at) { if (!u.docs.some(x => x.doc === docId)) u.docs.push({ doc: docId, pages: '', why: why || '', addedAt: at }); }
  /** Apply what can be applied without a decision; structure changes and conflicts wait. */
  function fit(sp, L, d, batch, at) {
    const e = (samples().updates?.[sp.id] || []).find(x => x.doc.id === d.id);
    const base = { id: uid('ch'), batch, at, doc: d.id };
    if (d.status === 'failed') return { ...base, kind: 'out-of-scope', note: inLang(`Couldn’t read it: ${NO_TEXT}`, 'Không đọc được: tệp không có chữ đọc được, có thể là ảnh chụp.'), state: 'info' };
    if (!e) {
      // Not prepared: a document joins the unit whose documents share its main subject, else it isn't used for learning.
      const c = primaryConcept(d), u = c && L.units.find(x => x.docs.some(y => primaryConcept(docById(y.doc) || {}) === c));
      if (!u) return { ...base, kind: 'out-of-scope', note: inLang('No learning unit covers its subject. It stays in Documents.', 'Không phần học nào có chủ đề này. Tài liệu vẫn nằm trong mục Tài liệu.'), state: 'info' };
      addDoc(u, d.id, d.summary ? short(d.summary, 70) : '', at); u.updatedAt = at;
      return { ...base, kind: 'source', unit: u.id, note: inLang(`Added as a source to “${u.title}”`, `Thêm làm nguồn cho “${u.title}”`), state: 'applied' };
    }
    const u = e.unit && unitOf(L, e.unit), note = e.note;
    if ((e.kind === 'practice' || e.kind === 'enrich') && u) {
      u.practice.push(...stamp(e.add?.practice, at)); u.points.push(...stamp(e.add?.points, at)); (u.examples ??= []).push(...stamp(e.add?.examples, at));
      (e.add?.docs || [{ doc: d.id, pages: '', why: '' }]).forEach(x => addDoc(u, x.doc, x.why, at)); addDoc(u, d.id, '', at);
      u.updatedAt = at;
      return { ...base, kind: e.kind, unit: u.id, note, state: 'applied' };
    }
    if (e.kind === 'new-unit' || e.kind === 'conflict') return { ...base, kind: e.kind, unit: e.kind === 'conflict' ? e.conflict?.unit : e.after, note, state: 'pending' };
    return { ...base, kind: 'out-of-scope', note, state: 'info' };
  }
  /** Check new documents against the learning content (prototype: a few seconds). */
  X.lnUpdate = (id, ids) => {
    const sp = spaceById(id); if (!sp?.learning) return;
    (S.ui.lnUpd ??= {})[id] = { phase: 0, n: ids.length };
    refresh();
    setTimeout(() => { if (S.ui.lnUpd?.[id]) { S.ui.lnUpd[id].phase = 1; refresh(); } }, 1300);
    setTimeout(() => {
      delete S.ui.lnUpd[id];
      const L = sp.learning, at = Date.now(), batch = uid('b');
      const changes = ids.map(docById).filter(Boolean).map(d => fit(sp, L, d, batch, at));
      L.changes = [...(L.changes || []), ...changes]; L.batch = { id: batch, at, n: changes.length, seen: false };
      H().audit('Checked new documents against the learning content', sp.name); persist(); refresh();
      const pend = changes.filter(c => c.state === 'pending').length;
      toast(pend ? inLang(`${plural(pend, 'change')} need your decision`, `${pend} thay đổi cần bạn quyết định`) : inLang('Learning content updated', 'Đã cập nhật nội dung học'));
    }, 2800);
  };
  A['ln-decide'] = el => {
    const sp = spaceById(el.dataset.space), L = sp?.learning, c = L?.changes?.find(x => x.id === el.dataset.change); if (!c || c.state !== 'pending' || !canManageSpace(sp)) return;
    const e = (samples().updates?.[sp.id] || []).find(x => x.doc.id === c.doc), at = Date.now(), accept = el.dataset.choice === 'accept';
    const before = clone(L);
    if (accept && c.kind === 'new-unit' && e?.newUnit) {
      const u = { ...clone(e.newUnit), addedAt: at }, i = L.units.findIndex(x => x.id === e.after);
      if (!u.docs.some(x => x.doc === c.doc)) u.docs.push({ doc: c.doc, pages: '', why: '' });
      L.units.splice(i < 0 ? L.units.length : i + 1, 0, u);
    }
    if (accept && c.kind === 'conflict' && e?.conflict) {
      const u = unitOf(L, e.conflict.unit), old = u?.points[e.conflict.point];
      if (u && old) { u.points[e.conflict.point] = { ...clone(e.conflict.newer), updatedAt: at, was: old.text }; addDoc(u, c.doc, '', at); u.updatedAt = at; }
    }
    c.state = accept ? 'accepted' : 'declined'; c.decidedAt = at; c.by = me().id;
    H().audit(accept ? (c.kind === 'new-unit' ? 'Added a learning unit' : 'Updated a key idea from a newer document') : 'Kept the learning content as it was', `${sp.name}: ${c.note}`);
    persist(); refresh();
    toast(accept ? (c.kind === 'new-unit' ? inLang('Unit added', 'Đã thêm phần học') : inLang('Key idea updated', 'Đã cập nhật ý chính')) : inLang('Kept as it was', 'Đã giữ nguyên'), { action: { label: 'Undo', run: () => { sp.learning = before; persist(); refresh(); } } });
  };

  /* ═══════════════ Adjust units (optional) and review ═══════════════ */
  MENUS['ln-menu'] = el => {
    const sp = spaceById(el.dataset.space); if (!sp || !canManageSpace(sp) || !sp.learning) return [];
    const L = sp.learning, mine = L.reviewed?.by === me().id;
    return [
      { label: 'Add documents', icon: 'upload', run: () => A['ln-add']({ dataset: { space: sp.id } }) },
      { label: 'Adjust units', icon: 'sliders', run: () => A['ln-adjust']({ dataset: { space: sp.id } }) },
      { label: mine ? 'Withdraw my review' : 'Mark as reviewed', icon: 'check-circle', run: () => {
        const prev = L.reviewed; L.reviewed = mine ? null : { by: me().id, at: Date.now() };
        H().audit(mine ? 'Withdrew a review of the learning content' : 'Reviewed the learning content', sp.name); persist(); refresh();
        toast(mine ? 'Review withdrawn' : 'Marked as reviewed', { action: { label: 'Undo', run: () => { L.reviewed = prev; persist(); refresh(); } } });
      } },
    ];
  };
  A['ln-adjust'] = el => {
    const sp = spaceById(el.dataset.space); if (!sp?.learning || !canManageSpace(sp)) return;
    const us = sp.learning.units;
    S.ui.lnAdj = { space: sp.id, order: us.map(u => u.id), titles: Object.fromEntries(us.map(u => [u.id, u.title])), hidden: Object.fromEntries(us.map(u => [u.id, !!u.hidden])) };
    openModal('ln-adjust', {});
  };
  M['ln-adjust'] = () => {
    const f = ui('lnAdj'), sp = spaceById(f.space); if (!sp?.learning) return { title: 'Not available', body: '' };
    const rows = f.order.map((id, i) => `<li class="${cx('ln-adj', f.hidden[id] && 'is-hidden')}"><span class="ln-adj__n num">${i + 1}</span>
      ${input({ id: `lna-${id}`, bind: `lnAdj.titles.${id}`, value: f.titles[id], attrs: `aria-label="${esc(inLang(`Title of unit ${i + 1}`, `Tên phần ${i + 1}`))}" maxlength="120" translate="no"` })}
      ${iconBtn('arrow-up', 'Move up', { act: 'ln-adj-move', data: { id, d: -1 }, size: 'sm', disabled: i === 0 })}${iconBtn('arrow-down', 'Move down', { act: 'ln-adj-move', data: { id, d: 1 }, size: 'sm', disabled: i === f.order.length - 1 })}
      ${iconBtn(f.hidden[id] ? 'eye-off' : 'eye', f.hidden[id] ? 'Show to members' : 'Hide from members', { act: 'ln-adj-hide', data: { id }, size: 'sm', aria: `aria-pressed="${!!f.hidden[id]}"` })}</li>`).join('');
    return {
      title: 'Adjust units', icon: 'sliders', size: 'lg',
      desc: esc('Rename, reorder or hide units. Their sources and practice stay with them, and members keep their progress.'),
      body: `<ol class="ln-adjs">${rows}</ol>`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn('Save', { v: 'primary', act: 'ln-adj-save' }),
    };
  };
  A['ln-adj-move'] = el => { const f = ui('lnAdj'), i = f.order.indexOf(el.dataset.id), j = i + +el.dataset.d; if (j < 0 || j >= f.order.length) return; [f.order[i], f.order[j]] = [f.order[j], f.order[i]]; refreshLayer(); };
  A['ln-adj-hide'] = el => { const f = ui('lnAdj'); f.hidden[el.dataset.id] = !f.hidden[el.dataset.id]; refreshLayer(); };
  A['ln-adj-save'] = () => {
    const f = ui('lnAdj'), sp = spaceById(f.space), L = sp?.learning; if (!L) return;
    const before = clone(L.units);
    L.units = f.order.map(id => L.units.find(u => u.id === id)).filter(Boolean).map(u => { const t = String(f.titles[u.id] || '').trim(); return { ...u, title: t || u.title, hidden: !!f.hidden[u.id] }; });
    H().audit('Adjusted the learning units', sp.name); persist(); closeModal(); refresh();
    toast('Units saved', { action: { label: 'Undo', run: () => { L.units = before; persist(); refresh(); } } });
  };
})();

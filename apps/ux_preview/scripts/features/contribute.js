/* Contribute — the contributor side of the document lifecycle: pick files, Send; that is all. A reviewer files them
   (collection, concepts, summary) in Knowledge Studio and the contributor has nothing to follow: they hear back in the
   Inbox only when a reviewer answers.
   A['contribute']({dataset:{kb?, folder?, versionOf?, private?}}) opens the file picker, then the dialog (M['contribute']).
   DR['ctb'] is one contribution opened from a notification: the reviewer's answer, and Revise when they asked for changes.
   M['ctb-share'] sends a private file to review; A['lib-upload'] adds files to My files without a dialog. Inbox:
   X.contribNotices(). Shared with library.js and reader.js: X.ctb = { eventLine, timeline, href }.
   Lifecycle model and mutations: core/lifecycle.js. Prefix: ctb-. */
(() => {
  'use strict';

  const MB = 1048576;
  const OK_TYPES = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'txt', 'md', 'html', 'htm', 'zip'];
  const MAX_BYTES = 100 * MB;
  /** One send takes at most this many files; a bigger folder or ZIP keeps the first ones and says so. */
  const MAX_FILES = 100;
  /** Never documents: archiver and OS debris, hidden files. Left out without a word. */
  const SYSTEM_RE = /(^|\/)(__MACOSX|Thumbs\.db|desktop\.ini|\.[^/]*)(\/|$)/i;
  /** Sample files per workspace template (one unsupported file shows the per-file error; the ZIP opens into its documents). */
  const SAMPLES = {
    campus: [
      { name: 'Thesis writing guide — FIT.pdf', size: 2.6 * MB }, { name: 'Internship placement list 2026.xlsx', size: 184e3 },
      { name: 'Biểu mẫu sinh viên.zip', size: 3.1 * MB, members: [
        { path: 'Đơn xin bảo lưu.docx', size: 48e3 }, { path: 'Học vụ/Đơn xin rút học phần.docx', size: 52e3 },
        { path: 'Học vụ/Đơn phúc khảo.pdf', size: 210e3 }, { path: 'Học vụ/Ảnh minh họa.png', size: 820e3 }, { path: '__MACOSX/._Đơn xin bảo lưu.docx', size: 4e3 },
      ] },
      { name: 'Lecture recording — Week 4.mp4', size: 412 * MB },
    ],
    enterprise: [
      { name: 'Q4 Sales Kickoff.pptx', size: 8.4 * MB }, { name: 'Pricing FAQ.docx', size: 214e3 },
      { name: 'Onboarding pack.zip', size: 4.2 * MB, members: [
        { path: 'Welcome guide.pdf', size: 1.2 * MB }, { path: 'IT/Laptop setup.docx', size: 96e3 }, { path: 'IT/VPN how-to.md', size: 7e3 },
        { path: 'IT/screenshot.png', size: 640e3 }, { path: '.DS_Store', size: 6e3 },
      ] },
      { name: 'Product demo.mov', size: 182 * MB },
    ],
  };
  const samples = () => SAMPLES[curWs().template] || SAMPLES.enterprise;

  function audit(action, target) {
    D.audit.unshift({ id: uid('ev'), at: Date.now(), actor: me().id, action, type: 'Knowledge', target, outcome: 'success', ip: '10.4.12.30', device: 'Chrome on macOS' });
  }
  const personalKb = () => visibleKbs().find(k => k.personal);
  const canShare = () => canContribute() && contributionTargets().length > 0;
  /** Where a contribution opens: over My files (Inbox, the Reader). */
  const href = id => '/knowledge/library?tab=files' + (id ? '&open=' + id : '');
  const relLow = ts => rel(ts).replace(/^(Just now|Yesterday)$/, m => m.toLowerCase());
  const extOf = name => (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
  const stemOf = name => name.replace(/\.[^.]+$/, '');
  const dirOf = path => path.split('/').slice(0, -1).join('/');
  const isZip = name => extOf(name) === 'zip';
  /** `where`: the folder it came from inside a picked folder or ZIP ("Biểu mẫu sinh viên.zip/Học vụ"), shown on its row. */
  function fileEntry(name, size, where = '') {
    const ext = extOf(name);
    const err = !OK_TYPES.includes(ext) ? 'This file type isn’t supported' : size > MAX_BYTES ? 'Larger than 100 MB' : !size ? 'This file is empty' : '';
    return { id: uid('f'), name, size, type: ext || 'file', err, pct: 0, where };
  }

  /** The files of a ZIP from its central directory: path and size (the preview keeps no bytes). */
  async function zipMembers(file) {
    const tail = new DataView(await file.slice(Math.max(0, file.size - 65557)).arrayBuffer());
    let at = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { at = i; break; }
    if (at < 0) throw new Error('not a ZIP');
    const count = tail.getUint16(at + 10, true), size = tail.getUint32(at + 12, true), offset = tail.getUint32(at + 16, true);
    const dir = new DataView(await file.slice(offset, offset + size).arrayBuffer()), out = [];
    for (let i = 0, p = 0; i < count && p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50; i++) {
      const nameLen = dir.getUint16(p + 28, true);
      const path = new TextDecoder().decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLen));
      if (!path.endsWith('/')) out.push({ path, size: dir.getUint32(p + 24, true) });
      p += 46 + nameLen + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    }
    return out;
  }
  /** Every file under dropped folders, with its path from the top folder ("Thesis 2026/Chapter 1/a.pdf"). */
  async function walkEntries(entries, out = []) {
    for (const entry of entries) {
      if (out.length >= 5000) break;
      if (entry.isFile) {
        const file = await new Promise(res => entry.file(res, () => res(null)));
        if (file) out.push({ name: file.name, size: file.size, path: entry.fullPath.replace(/^\//, ''), file });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (let batch; (batch = await new Promise(res => reader.readEntries(res, () => res([])))).length;) await walkEntries(batch, out);
      }
    }
    return out;
  }

  /* ═══════════════ Contribute dialog ═══════════════
     One step: the files, then Send. No destination, title, concepts, summary or note to fill in: the assistant suggests them
     and the reviewer decides. Only people who review collections can also choose the collection. A new version of a document
     adds the one thing a reviewer can't see from the file: what changed. */
  const MAX_PICK = 'PDF, Word, Excel, PowerPoint, text or ZIP · up to 100 MB';
  /** The system file picker. Browsers open it only while a click is being handled. */
  function pickFiles({ multiple = true, folder = false, zip = true }, done) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.hidden = true; inp.multiple = multiple; inp.webkitdirectory = folder;
    if (!folder) inp.accept = OK_TYPES.filter(x => zip || x !== 'zip').map(x => '.' + x).join(',');
    inp.addEventListener('change', () => { const files = fromFiles(inp.files || []); inp.remove(); if (files.length) done(files); });
    inp.addEventListener('cancel', () => inp.remove());
    document.body.appendChild(inp); inp.click();
  }
  /** A['contribute']({dataset:{kb?, folder?, versionOf?, private?}}). kb preselects a base (a personal base means My files);
      folder (a collection's Contents) is where its files land when they stay in that collection. A visitor signs in first. */
  A['contribute'] = el => requireMember(el?.dataset?.private === '1' ? null : 'contribute', () => contribute(el));
  function contribute(el) {
    const ds = el?.dataset || {}, kb = kbById(ds.kb), base = ds.versionOf ? docById(ds.versionOf) : null;
    if (base && (!canShare() || !canSeeDoc(base))) { toast('You can’t submit a new version of this document', { tone: 'danger' }); return; }
    if (!base && (!canShare() || ds.private === '1' || kb?.personal)) { A['lib-upload'](); return; }
    const open = files => {
      S.ui.ctb = { kb: kb && contributionTargets().includes(kb) ? kb.id : '', folder: kb && folderById(ds.folder)?.kb === kb.id ? ds.folder : '', note: '', files: [], notes: [], capped: false, reading: false, busy: false, versionOf: base?.id || '', touched: false };
      openModal('contribute', {});
      if (files) addInputs(files);
    };
    // From a click the picker comes first and the dialog opens with the files in it; without one (after signing in, a
    // journey) the dialog opens with its drop zone.
    if (!base && navigator.userActivation?.isActive) pickFiles({}, open); else open();
  }
  M['contribute'] = () => {
    const f = ui('ctb'), base = f.versionOf ? docById(f.versionOf) : null, kb = kbById(f.kb);
    const curator = !base && can('knowledge.manage') && reviewableKbs().length > 0;
    const valid = f.files.filter(x => !x.err), n = valid.length;
    const have = new Set(f.files.flatMap(x => [x.name, x.where.split('/')[0]]));
    const current = base ? `<div class="ctb-current">${fileIcon(base.type)}<div class="grow"><div class="medium truncate">${esc(docTitle(base))}</div><div class="t-xs muted">Current version v${res(base).version} · ${esc(kbById(base.kb)?.name || '')}</div></div></div>` : '';
    const drop = f.busy || f.files.length ? '' : `<button type="button" class="ctb-drop" id="ctb-drop" data-act="ctb-browse" aria-describedby="ctb-drop-hint"><span class="medium">${ic('upload')}${base ? 'Choose the new file' : 'Choose files or drop them here'}</span><span class="description" id="ctb-drop-hint">${MAX_PICK}</span></button>`;
    const row = x => item({
      lead: fileIcon(x.type), title: esc(x.name),
      desc: x.err ? `<span class="field-error">${ic('alert-circle')}<span>${esc(x.err)}</span></span>`
        : f.busy ? progress(x.pct, x.pct >= 100 ? 'success' : '', 'Upload progress')
          : PERSONAL_RE.test(x.name) ? `<span class="ctb-warn">${ic('alert', 'i-sm')}<span>May contain personal data</span></span>`
            : `${x.where ? `<span class="truncate" translate="no">${esc(x.where)}</span> · ` : ''}${fmtSize(x.size)}`,
      trail: f.busy ? '' : iconBtn('x', 'Remove ' + x.name, { size: 'sm', act: 'ctb-remove', data: { id: x.id } }),
    });
    const files = f.files.length ? `<div class="ctb-files">${list(f.files.map(row))}</div>` : '';
    // More files, and for curators a whole folder (a picker opens files or a folder, never both).
    const more = base || f.busy ? '' : f.reading ? `<div class="ctb-more"><span class="t-sm muted" role="status">${spinner()} Reading files…</span></div>`
      : f.files.length || curator ? `<div class="ctb-more">${f.files.length ? linkBtn('Add files', { icon: 'plus', act: 'ctb-browse' }) : ''}${curator ? linkBtn('Choose a folder', { icon: 'folder', act: 'ctb-folder' }) : ''}</div>` : '';
    // What a folder or ZIP held that can't be sent: one line per source, never one error row per file.
    const leftOut = f.busy ? [] : [
      ...f.notes.map(x => `Left out ${plural(x.left, 'file')} from “${x.source}”: types this can’t read, empty files or files over 100 MB.`),
      ...(f.capped ? [`Only the first ${MAX_FILES} files were added. Send the rest in another batch.`] : []),
    ];
    const notes = leftOut.length ? `<ul class="ctb-left" role="status">${leftOut.map(t => `<li>${ic('info', 'i-sm')}<span>${esc(t)}</span></li>`).join('')}</ul>` : '';
    const pool = base ? [{ name: `${stemOf(base.name)} (v${res(base).version + 1}).${base.type}`, size: Math.max(base.size || 0, 180e3) }] : samples();
    const sampleList = pool.filter(s => !have.has(s.name));
    const sampleHtml = f.busy || f.files.length || !sampleList.length ? '' : `<div class="ctb-samples"><span class="t-xs muted">Or try a sample:</span>${sampleList.map(s => btn(s.name, { v: 'outline', size: 'sm', icon: 'plus', act: 'ctb-sample', data: { name: s.name, size: Math.round(s.size) } })).join('')}</div>`;
    const where = curator ? `<div class="ctb-fields">${field({ id: 'ctb-kb', label: 'Collection', control: select({ id: 'ctb-kb', bind: 'ctb.kb', value: f.kb, options: [['', 'Let the assistant suggest'], ...contributionTargets().map(k => [k.id, k.name])], attrs: f.busy ? 'disabled' : '' }) })}</div>` : '';
    const noteErr = base && f.touched && !f.note.trim() ? 'Say what changed.' : '';
    const versionFields = base && !f.busy ? `<div class="ctb-fields">${field({ id: 'ctb-note', label: 'What changed?', required: true, error: noteErr, control: textarea({ id: 'ctb-note', bind: 'ctb.note', value: f.note, rows: 2, placeholder: 'e.g. Corrected section 2 and updated the dates', invalid: !!noteErr, attrs: 'maxlength="400" data-input="kn-revalidate" data-form="ctb"' }) })}</div>` : '';
    return {
      size: 'md', guard: f.busy,
      title: base ? 'Submit a new version' : 'Contribute documents',
      desc: base ? 'A reviewer checks it before it replaces the current version.' : kb && !curator ? `For ${esc(kb.name)}. A reviewer checks it first.` : 'A reviewer checks them, then everyone can find them.',
      body: current + drop + files + more + notes + sampleHtml + where + versionFields,
      foot: btn(!base && n > 1 ? `Send ${n} files` : 'Send', { v: 'primary', icon: 'send', act: 'ctb-go', loading: f.busy, disabled: !n || f.reading }),
    };
  };
  /** Add picked or dropped files. Loose files are listed as they are (an unsupported one shows its error); a folder or
      a ZIP (not for a new version) adds the documents inside it, flat, each with where it came from; what it held
      that can't be sent is counted in one note per folder or ZIP. ZIPs inside a ZIP aren't opened. */
  async function addInputs(list) {
    const f = ui('ctb'), left = new Map();
    const leave = source => left.set(source, (left.get(source) || 0) + 1);
    const take = (name, size, path, source) => {
      if (SYSTEM_RE.test(path)) return;
      const entry = fileEntry(name, size, dirOf(path));
      if (entry.err || isZip(name)) return leave(source);
      f.files.push(entry);
    };
    f.reading = true; refreshLayer();
    for (const x of list) {
      const path = x.path || x.name, inFolder = path.includes('/');
      if (f.versionOf) {
        f.files.push(isZip(x.name) ? { ...fileEntry(x.name, x.size), err: 'Choose the file itself, not a ZIP' } : fileEntry(x.name, x.size));
      } else if (isZip(x.name)) {
        const members = x.members || (x.file ? await zipMembers(x.file).catch(() => null) : null);
        if (!members) { f.files.push({ ...fileEntry(x.name, x.size), err: 'This ZIP can’t be opened' }); continue; }
        members.forEach(m => isZip(m.path) ? (SYSTEM_RE.test(m.path) || leave(path)) : take(m.path.split('/').pop(), m.size, `${path}/${m.path}`, path));
      } else if (inFolder) {
        take(x.name, x.size, path, path.split('/')[0]);
      } else {
        f.files.push(fileEntry(x.name, x.size));
      }
    }
    f.reading = false;
    const valid = f.files.filter(x => !x.err);
    if (!f.versionOf && valid.length > MAX_FILES) {
      const extra = new Set(valid.slice(MAX_FILES).map(x => x.id));
      f.files = f.files.filter(x => !extra.has(x.id));
      f.capped = true;
    }
    f.notes.push(...[...left].map(([source, n]) => ({ source, left: n })));
    if (f.files.some(x => !x.err)) f.touched = false;
    // A new version takes one file: keep the latest valid one.
    if (f.versionOf) { const ok = f.files.filter(x => !x.err); if (ok.length > 1) f.files = f.files.filter(x => x.err || x === ok.at(-1)); }
    refreshLayer();
  }
  const fromFiles = files => [...files].map(file => ({ name: file.name, size: file.size, path: file.webkitRelativePath || '', file }));
  A['ctb-browse'] = () => { const one = !!ui('ctb').versionOf; pickFiles({ multiple: !one, zip: !one }, addInputs); };
  A['ctb-folder'] = () => pickFiles({ folder: true }, addInputs);
  A['ctb-sample'] = el => addInputs([samples().find(s => s.name === el.dataset.name) || { name: el.dataset.name, size: +el.dataset.size }]);
  A['ctb-remove'] = el => { const f = ui('ctb'); f.files = f.files.filter(x => x.id !== el.dataset.id); refreshLayer(); $('#ctb-drop')?.focus(); };
  /** The whole dialog takes dropped files; the drop zone shows it. */
  const ctbZone = e => (S.modal?.name === 'contribute' && !ui('ctb').busy ? e.target.closest?.('.modal__dialog') : null);
  document.addEventListener('dragover', e => { const z = ctbZone(e); if (!z) return; e.preventDefault(); z.classList.add('is-drag'); });
  document.addEventListener('dragleave', e => { const z = ctbZone(e); if (z && !z.contains(e.relatedTarget)) z.classList.remove('is-drag'); });
  document.addEventListener('drop', e => {
    const z = ctbZone(e); if (!z) return; e.preventDefault(); z.classList.remove('is-drag');
    // Entries are only readable during the event: take them now, walk the folders after.
    const entries = [...(e.dataTransfer?.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
    if (!ui('ctb').versionOf && entries.some(x => x.isDirectory)) walkEntries(entries).then(addInputs);
    else { const files = fromFiles(e.dataTransfer?.files || []); if (files.length) addInputs(files); }
  });
  A['ctb-go'] = () => {
    const f = ui('ctb'); if (f.busy) return;
    const valid = f.files.filter(x => !x.err);
    if (!valid.length) return;
    if (f.versionOf && !f.note.trim()) { f.touched = true; refreshLayer(); $('#ctb-note')?.focus(); return; }
    f.busy = true; refreshLayer();
    const timer = setInterval(() => {
      if (S.modal?.name !== 'contribute') { clearInterval(timer); return; }
      valid.forEach(x => { x.pct = Math.min(100, x.pct + 8 + Math.random() * (x.size > 2e7 ? 8 : 26)); });
      refreshLayer();
      if (valid.every(x => x.pct >= 100)) { clearInterval(timer); setTimeout(() => sent(f, valid), 300); }
    }, 140);
  };
  function sent(f, valid) {
    closeModal();
    const docs = submitFiles(valid.map(x => ({ name: x.name, size: x.size, type: x.type, kb: f.kb || undefined, folder: f.folder || undefined })), { note: f.note, versionOf: f.versionOf || undefined });
    refresh();
    sentToast(docs);
  }
  /** Contributing ends here: a thank-you with Undo, nothing to follow. People who can decide it themselves go on to it
      instead: Process (a new document is processed before it's reviewed), or Review now (a new version). */
  function sentToast(docs) {
    const review = can('knowledge.manage') && docs.every(d => canReviewKb(kbById(d.kb)));
    const next = docs.every(readyToReview) ? { label: 'Review now', run: () => go(docsHref('review', { sel: docs[0].id })) } : { label: 'Process', run: () => go(docsHref('processing')) };
    toast('Sent. Thank you for contributing.', { action: review ? next : { label: 'Undo', run: () => { docs.forEach(withdraw); refresh(); } } });
  }
  /** A file in My files, as the upload creates it: waiting for the system to prepare it. */
  const privateDoc = (x, kb) => ({
    id: uid('d'), kb: kb.id, name: x.name, type: x.type, size: Math.round(x.size), status: 'pending', source: 'upload', updated: Date.now(),
    addedBy: me().name, pages: Math.max(1, Math.round(x.size / 9e4) % 60 || 4), passages: Math.round(18 + (x.size % 240)), error: '',
  });

  /* ── Upload straight into My files (its Upload button, or files dropped anywhere on the page): no dialog, no Process.
     Each file shows on the page at once with its upload progress; once it's in, the system prepares it on its own (the
     upload starts its ingestion run), so the page only ever shows Uploading → Preparing → ready. What can't be added
     (type, size, empty) is said once, in one toast. A ZIP adds the documents inside it. ── */
  async function uploadToMyFiles(inputs) {
    const kb = personalKb(); if (!kb) return;
    const ok = [], refused = [];
    for (const x of inputs) {
      if (SYSTEM_RE.test(x.path || x.name)) continue;
      if (isZip(x.name)) {
        const members = x.members || (x.file ? await zipMembers(x.file).catch(() => null) : null);
        if (!members) { refused.push(x.name); continue; }
        members.filter(m => !SYSTEM_RE.test(m.path) && !isZip(m.path)).forEach(m => { const e = fileEntry(m.path.split('/').pop(), m.size); (e.err ? refused : ok).push(e.err ? e.name : e); });
        continue;
      }
      const e = fileEntry(x.name, x.size);
      (e.err ? refused : ok).push(e.err ? x.name : e);
    }
    if (refused.length) toast(refused.length === 1 ? `Couldn’t add ${refused[0]}. Only documents up to 100 MB can be added.` : `Couldn’t add ${plural(refused.length, 'file')}. Only documents up to 100 MB can be added.`, { tone: 'danger' });
    const ups = ok.slice(0, MAX_FILES).map(e => ({ ...e, kb: kb.id, at: Date.now() }));
    if (!ups.length) return;
    (S.uploads ??= []).unshift(...ups);
    refresh();
    const timer = setInterval(() => {
      ups.forEach(u => { if (!u.done) u.pct = Math.min(100, u.pct + 9 + Math.random() * (u.size > 2e7 ? 6 : 24)); });
      const arrived = ups.filter(u => u.pct >= 100 && !u.done);
      if (arrived.length) {
        arrived.forEach(u => { u.done = true; });
        const docs = arrived.map(u => privateDoc(u, kb));
        D.docs.push(...docs); kb.updated = Date.now();
        S.uploads = S.uploads.filter(u => !arrived.includes(u));
        audit(docs.length === 1 ? 'Uploaded a document' : `Uploaded ${plural(docs.length, 'document')}`, kb.name);
        persist();
        X.processDocs?.(docs, { quiet: true, notify: false });
      }
      refresh();
      if (ups.every(u => u.done)) clearInterval(timer);
    }, 160);
  }
  /** My files → Upload: the file picker straight away (a visitor signs in first). */
  A['lib-upload'] = () => requireMember(null, () => pickFiles({}, uploadToMyFiles));
  /** Files dragged over My files: the whole page takes them (its veil says so); folders add the files inside them. */
  const dropZone = e => e.target.closest?.('[data-drop="my-files"]');
  const carriesFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  document.addEventListener('dragover', e => { const z = dropZone(e); if (!z || !carriesFiles(e)) return; e.preventDefault(); z.classList.add('is-drag'); });
  document.addEventListener('dragleave', e => { const z = dropZone(e); if (z && !z.contains(e.relatedTarget)) z.classList.remove('is-drag'); });
  document.addEventListener('drop', e => {
    const z = dropZone(e); if (!z) return; e.preventDefault(); z.classList.remove('is-drag');
    const entries = [...(e.dataTransfer?.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some(x => x.isDirectory)) walkEntries(entries).then(uploadToMyFiles);
    else uploadToMyFiles(fromFiles(e.dataTransfer?.files || []));
  });

  /* ═══════════════ How a contribution reads ═══════════════ */
  const who = (by, d) => (by === me().id ? 'You' : by ? actorName(by) : contributorName(d));
  const VERB = { submitted: 'submitted it', resubmitted: 'resubmitted it', changes: 'asked for changes', rejected: 'declined it', approved: 'approved it', published: 'published it again', unpublished: 'unpublished it', withdrawn: 'withdrew it' };
  const STEP = { submitted: ['upload', ''], resubmitted: ['refresh', ''], changes: ['pencil', 'warning'], rejected: ['x-circle', 'danger'], approved: ['check', 'success'], published: ['check-circle', 'success'], unpublished: ['eye-off', ''], withdrawn: ['undo', ''] };
  const lastBy = (d, kind) => [...(d.submission?.events || [])].reverse().find(e => e.kind === kind);
  /** One line for lists: the latest thing that happened, in plain language. */
  function eventLine(d) {
    const l = lifecycleOf(d), e = lastEvent(d), ok = lastBy(d, 'approved');
    const by = ok && ok.by !== me().id ? ` by ${actorName(ok.by)}` : '';
    switch (l.key) {
      case 'published': case 'update': case 'stored': return `Published · ${fmtDate(Math.max(d.updated || 0, e.at || 0))}`;
      case 'versioned': return `Published as a new version · ${fmtDate(versionTarget(d)?.updated || e.at)}`;
      case 'publishing': return `Approved${by} · being processed`;
      case 'queued': return `Approved${by} · not processed yet`;
      case 'failed': return `Approved${by} · processing failed`;
      case 'analyzing': return `${e.kind === 'resubmitted' ? 'Resubmitted' : 'Submitted'} · ${relLow(e.at)} · the assistant is reading it`;
    }
    if (!e.kind || e.kind === 'submitted' && e.by === me().id) return `Submitted · ${relLow(e.at)}`;
    if (e.by === me().id) return `${VERB[e.kind].replace(/ it$/, '').replace(/^./, c => c.toUpperCase())} · ${relLow(e.at)}`;
    return `${who(e.by, d)} ${VERB[e.kind] || 'updated it'} · ${relLow(e.at)}`;
  }
  /** What happens next (or what happened last) beyond the stored events. */
  function tail(d) {
    const l = lifecycleOf(d), kb = kbById(d.kb)?.name || 'the collection', e = lastEvent(d);
    switch (l.key) {
      case 'analyzing': return { icon: 'bot', tone: 'accent', title: 'The assistant is reading it', desc: 'It suggests concepts and a collection for the reviewer.', live: true };
      case 'review': return { icon: 'clock', title: 'Waiting for a reviewer', desc: `The reviewers of ${kb} check it before it’s published.`, next: true };
      case 'changes': return { icon: 'pencil', title: isMine(d) ? 'Waiting for your revision' : 'Waiting for a revision', next: true };
      case 'queued': return { icon: 'clock', title: 'Waiting to be processed', desc: 'A reviewer chooses when it’s processed. Until then search and the assistant can’t use it.', next: true };
      case 'publishing': return { icon: 'loader', tone: 'accent', title: 'Processing', desc: 'It will be searchable in a few minutes.', live: true };
      case 'published': case 'update': return e.kind === 'published' ? null : { icon: 'check-circle', tone: 'success', title: 'Published', desc: `Searchable in ${kb}.`, at: d.updated };
      case 'stored': return { icon: 'check-circle', tone: 'success', title: 'Published', desc: 'People can download it. This file type can’t be searched.', at: d.updated };
      case 'versioned': { const o = versionTarget(d); return { icon: 'check-circle', tone: 'success', title: 'Published as a new version', desc: o ? `It replaced the earlier version of “${o.name}”.` : '', at: o?.updated }; }
      case 'failed': return { icon: 'alert-circle', tone: 'danger', title: 'Processing failed', desc: 'The reviewers have been told.' };
      default: return null;
    }
  }
  /** Vertical history: who did what, when, and what reviewers wrote. quoted: the event whose message is already shown above (its alert). */
  function timeline(d, { compact = false, quoted = null } = {}) {
    const steps = (d.submission?.events || []).map(e => {
      const [icon, tone] = STEP[e.kind] || ['circle-dashed', ''];
      return { icon, tone, title: `${who(e.by, d)} ${VERB[e.kind] || 'updated it'}`, at: e.at, quote: e === quoted ? '' : e.text };
    });
    const t = tail(d); if (t) steps.push(t);
    if (!steps.length) return '<p class="t-sm muted">No history yet.</p>';
    return `<ol class="${cx('ctb-tl', compact && 'ctb-tl--compact')}">${steps.map(s => `<li class="${cx('ctb-tl__step', s.tone && 'ctb-tl__step--' + s.tone, s.next && 'is-next')}">
      <span class="ctb-tl__dot" aria-hidden="true">${s.live ? spinner('sm') : ic(s.icon)}</span>
      <div class="ctb-tl__body"><div class="ctb-tl__title">${esc(s.title)}</div>${s.desc ? `<div class="ctb-tl__desc">${esc(s.desc)}</div>` : ''}${s.at ? `<div class="ctb-tl__meta" data-tip="${esc(fmtDateTime(s.at))}">${esc(rel(s.at))}</div>` : ''}${s.quote ? `<blockquote class="ctb-quote">${esc(s.quote)}</blockquote>` : ''}</div></li>`).join('')}</ol>`;
  }
  X.ctb = { eventLine, timeline, href };

  const revKey = id => 'ctbRev-' + id;
  function reviseForm(d) {
    const r = ui(revKey(d.id), { note: '', file: null, touched: false });
    const err = r.touched && !r.note.trim() ? 'Say what you changed.' : '';
    const file = r.file
      ? `<div class="ctb-revfile">${fileIcon(r.file.type)}<span class="grow stack gap-2"><span class="medium truncate">${esc(r.file.name)}</span>${r.file.err ? `<span class="field-error">${ic('alert-circle')}<span>${esc(r.file.err)}</span></span>` : `<span class="t-xs muted">${fmtSize(r.file.size)}</span>`}</span>${iconBtn('x', 'Remove file', { size: 'sm', act: 'ctb-rev-clear', data: { id: d.id } })}</div>`
      : `<div class="row wrap gap-8">${btn('Choose a file', { size: 'sm', icon: 'upload', act: 'ctb-rev-browse', data: { id: d.id } })}${btn('Use a sample revision', { v: 'ghost', size: 'sm', icon: 'plus', act: 'ctb-rev-sample', data: { id: d.id } })}</div>`;
    return `<section class="ctb-revise" aria-label="Revise and resubmit"><h3 class="ctb-sec__title">Revise and resubmit</h3>
      <div class="field"><span class="label">Replacement file<span class="label__opt">(optional)</span></span>${file}${r.file ? '' : '<div class="description">Keep the current file if you only need to explain something.</div>'}</div>
      ${field({ id: 'ctb-rev-note', label: 'What did you change?', required: true, error: err, control: textarea({ id: 'ctb-rev-note', bind: revKey(d.id) + '.note', value: r.note, rows: 3, placeholder: 'e.g. Removed the full answers and kept my approach', invalid: !!err, attrs: 'maxlength="400"' }) })}</section>`;
  }
  /** What the panel says: the reviewer's answer with their message, else where it stands in one sentence. */
  function stateBlock(d) {
    const l = lifecycleOf(d), st = stageOf(d);
    const quote = e => (e?.text ? `<blockquote class="ctb-quote">${esc(e.text)}</blockquote>` : '');
    if (st === 'changes') { const e = lastBy(d, 'changes'); return alertBox('warning', `${who(e?.by, d)} asked for changes`, quote(e)); }
    if (st === 'rejected') { const e = lastBy(d, 'rejected'); return alertBox('danger', `${who(e?.by, d)} declined it`, quote(e) || 'It won’t be published.'); }
    if (st === 'unpublished') { const e = lastBy(d, 'unpublished'); return alertBox('default', `${who(e?.by, d)} unpublished it`, quote(e)); }
    if (['published', 'publishing', 'queued', 'update', 'stored', 'versioned', 'failed'].includes(l.key)) return alertBox('success', 'Approved', 'Thank you for contributing.');
    return alertBox('default', 'With the reviewers', 'You hear back only if they need something from you.');
  }
  /** One contribution, opened from a notification: the reviewer's answer, and the revise form when they asked for changes.
      How it is processed, classified or indexed is the reviewers' business and isn't told here. */
  DR['ctb'] = ({ id }) => {
    const d = docById(id);
    if (!d || !canSeeDoc(d)) return { title: 'Contribution not available', body: emptyState({ icon: 'file', title: 'This contribution isn’t available', desc: 'It may have been withdrawn.', compact: true }) };
    const l = lifecycleOf(d), mine = isMine(d), orig = d.submission?.versionOf ? docById(d.submission.versionOf) : null;
    const desc = [
      `${esc((d.type || 'file').toUpperCase())} · ${fmtSize(d.size || 0)}`,
      !mine && `Contributed by ${esc(contributorName(d))}`,
      orig && `New version of <a class="link" href="#/doc/${orig.id}">${esc(docTitle(orig))}</a>`,
    ].filter(Boolean).join(' · ');
    const body = `<div class="ctb-panel">${stateBlock(d)}${l.key === 'changes' && mine ? reviseForm(d) : ''}</div>`;
    const did = { id: d.id }, openId = versionTarget(d)?.id || d.id;
    const withdrawBtn = btn('Withdraw', { v: 'ghost', icon: 'undo', act: 'ctb-withdraw', data: did });
    let foot = btn('Open', { v: 'primary', icon: 'file-text', act: 'ctb-doc', data: { id: openId } }), footStart = '';
    if (mine && l.key === 'changes') { footStart = withdrawBtn; foot = btn('Resubmit', { v: 'primary', icon: 'send', act: 'ctb-resubmit', data: did }); }
    else if (mine && ['analyzing', 'review'].includes(l.key)) { footStart = withdrawBtn; foot = btn('Open', { v: 'secondary', icon: 'file-text', act: 'ctb-doc', data: did }); }
    return { size: 'md', title: docTitle(d), lead: fileIcon(d.type), desc, body, foot, footStart };
  };

  /* ═══════════════ Actions ═══════════════ */
  A['ctb-open'] = el => openDrawer('ctb', { id: el.dataset.id });
  A['ctb-doc'] = el => go('/doc/' + el.dataset.id);
  /** Withdraw (in review / changes requested) or remove (not approved). Cheap to reverse: a tombstone with Undo, no confirmation. */
  A['ctb-withdraw'] = el => {
    const d = docById(el.dataset.id); if (!d || !isMine(d) || d.archived) return;
    const removing = stageOf(d) === 'rejected', snap = snapDoc(d);
    withdraw(d);
    if (S.drawer?.name === 'ctb' && S.drawer.props?.id === d.id) S.drawer = null;
    refresh();
    toast(removing ? `Removed “${docTitle(d)}”` : `Withdrew “${docTitle(d)}”`, { action: { label: 'Undo', run: () => { restoreDoc(d, snap); refresh(); } } });
  };
  const revDoc = el => { const d = docById(el.dataset.id); return d && isMine(d) && stageOf(d) === 'changes' ? d : null; };
  A['ctb-rev-browse'] = el => {
    const d = revDoc(el); if (!d) return;
    const inp = document.createElement('input'); inp.type = 'file'; inp.hidden = true; inp.accept = OK_TYPES.map(x => '.' + x).join(',');
    inp.addEventListener('change', () => { const f = inp.files?.[0]; inp.remove(); if (!f) return; ui(revKey(d.id)).file = fileEntry(f.name, f.size); refreshLayer(); });
    document.body.appendChild(inp); inp.click();
  };
  A['ctb-rev-sample'] = el => {
    const d = revDoc(el); if (!d) return;
    const name = /\(revised\)/.test(d.name) ? d.name.replace(/\(revised\)/, '(revised 2)') : `${stemOf(d.name)} (revised).${d.type}`;
    ui(revKey(d.id)).file = fileEntry(name, Math.max(40e3, Math.round((d.size || 120e3) * 0.9))); refreshLayer();
  };
  A['ctb-rev-clear'] = el => { const d = revDoc(el); if (d) { ui(revKey(d.id)).file = null; refreshLayer(); } };
  A['ctb-resubmit'] = el => {
    const d = revDoc(el); if (!d) return;
    const r = ui(revKey(d.id), { note: '', file: null, touched: false }); r.touched = true;
    if (!r.note.trim() || r.file?.err) { refreshLayer(); requestAnimationFrame(() => $('#ctb-rev-note')?.focus()); return; }
    const snap = snapDoc(d);
    resubmit(d, { note: r.note.trim(), file: r.file ? { name: r.file.name, size: r.file.size } : undefined });
    delete S.ui[revKey(d.id)];
    refresh();
    toast('Resubmitted for review', { action: { label: 'Undo', run: () => { restoreDoc(d, snap); refresh(); } } });
  };

  /* ── Contribute a file from My files: the same document goes to review, no copy ── */
  A['ctb-share'] = el => {
    const d = docById(el.dataset.id); if (!d || !kbById(d.kb)?.personal || !canShare()) return;
    S.ui.ctbShare = { id: d.id, busy: false };
    openModal('ctb-share', {});
  };
  M['ctb-share'] = () => {
    const f = ui('ctbShare'), d = docById(f.id);
    if (!d) return { title: 'Contribute this file?', body: '', foot: btn('Close', { act: 'close-modal' }) };
    return {
      size: 'sm', title: 'Contribute this file?',
      desc: 'A reviewer checks it, then everyone can find it. It leaves My files once it’s published.',
      body: `<div class="ctb-current">${fileIcon(d.type)}<div class="grow medium truncate" translate="no">${esc(docTitle(d))}</div></div>`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal', disabled: f.busy }) + btn('Send', { v: 'primary', icon: 'send', act: 'ctb-share-go', loading: f.busy }),
    };
  };
  A['ctb-share-go'] = async () => {
    const f = ui('ctbShare'), d = docById(f.id), kb = d && (suggestKb(d.name) || contributionTargets()[0]);
    if (f.busy || !kb) return;
    f.busy = true; S.modal.props.guard = true; refreshLayer(); await sleep(500);
    const snap = snapDoc(d);
    submitPrivate(d, kb.id);
    closeModal(); refresh();
    toast('Sent. Thank you for contributing.', { action: { label: 'Undo', run: () => { restoreDoc(d, snap); refresh(); } } });
  };

  /* ═══════════════ Inbox ═══════════════ */
  const NOTICE = { changes: ['pencil', 'warn'], rejected: ['x-circle', 'neu'], approved: ['check-circle', 'ok'] };
  /** Decisions on the caller's contributions; stable ids per event so read/dismissed state sticks. */
  X.contribNotices = () => myContributions().flatMap(d => {
    const evs = d.submission?.events || [], to = href(d.id), out = [];
    let i = evs.length - 1; while (i >= 0 && !(evs[i].by !== me().id && NOTICE[evs[i].kind])) i--;
    const e = evs[i], name = docTitle(d);
    const live = stageOf(d) === 'versioned' ? versionTarget(d) : d;
    const ready = e?.kind === 'approved' && live && isPublishedStage(live) && live.status === 'ready';
    if (ready) {
      out.push({ id: `ctb-${d.id}-pub`, icon: 'check-circle', tone: 'ok', title: `${name} is published`, body: e.text ? `${actorName(e.by)}: “${e.text}”` : `Searchable in ${kbById(live.kb)?.name || 'its collection'}.`, at: Math.max(e.at, live.updated || 0), to });
    } else if (e) {
      const [icon, tone] = NOTICE[e.kind], by = actorName(e.by);
      const title = e.kind === 'changes' ? `${by} asked for changes to ${name}` : e.kind === 'rejected' ? `${name} was declined` : `${by} approved ${name}`;
      const body = e.text ? `“${e.text}”` : e.kind === 'approved' ? (live?.status === 'failed' ? 'It couldn’t be published. The reviewers have been told.' : 'It’s being published now.') : '';
      out.push({ id: `ctb-${d.id}-${i}`, icon, tone, title, body, at: e.at, to, ...(e.kind === 'changes' && stageOf(d) === 'changes' ? { cta: 'Revise' } : {}) });
    }
    return out;
  });
})();

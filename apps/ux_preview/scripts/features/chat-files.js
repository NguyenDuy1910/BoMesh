(() => {
'use strict';
/* File work in chat: files the assistant makes (artifacts with revisions —
   nothing is overwritten), the file workspace panel (Preview, then Changes ·
   History once there is a second version; edit, restore, download, save to
   knowledge), message attachments with validation, and the knowledge file picker.
   Changes are asked for in the thread composer: while a file is open it carries
   a removable "Editing …" chip, so there is one composer and one send.
   Plugs into chat.js through X.chatFiles; uses X.chat for chat internals. */

const C = () => X.chat;
const KIND = t => ['xlsx', 'csv'].includes(t) ? 'sheet' : 'doc';
const FMT = { xlsx: 'Excel workbook', csv: 'CSV', docx: 'Word document', md: 'Markdown', pdf: 'PDF' };
const usd = n => typeof n === 'number' ? '$' + fmtNum(n) : n;
const art = id => D.artifacts[id];
const latest = a => a.revs[a.revs.length - 1];
const revOf = (a, n) => a.revs.find(r => r.n === +n) || latest(a);
const sizeOf = rev => rev.sheets ? 6000 + rev.sheets.reduce((s, sh) => s + sh.rows.length * sh.cols.length * 22, 0) : 9000 + (rev.html || '').length * 2;
/** Every version also lands in the file's copy in My files (features/library.js). */
function addRev(a, rev) { const r = { n: a.revs.length + 1, at: Date.now(), by: 'assistant', summary: 'First version', ...rev }; r.size = sizeOf(r); a.revs.push(r); X.myFiles?.art(a); return r; }
function newArt({ id, conv, title, file, type, rev, sources = [] }) {
  id = id || uid('art'); const a = { id, conv, title, file, type, revs: [], published: [], sources };
  D.artifacts[id] = a; addRev(a, rev); return a;
}
const panelState = () => { const p = C().cui().panel; return p?.kind === 'file' ? p : null; };

/* ═══════════════ Data for generated files ═══════════════ */
const VENDORS = [
  ['CloudHost', 'Hosting', 184000, 'Nov 30', 'Expired Jun 2026', 'Tuan Le'], ['Payroll Co', 'HR software', 96000, 'Mar 31', 'Missing', 'Mai Hoang'],
  ['DataSafe Backup', 'Storage', 42000, 'Dec 15', 'Missing', 'Tuan Le'], ['TravelDesk', 'Travel booking', 64000, 'Jan 31', 'Missing', 'An Nguyen'],
  ['LegalVault', 'Contract storage', 31000, 'Dec 31', 'Missing', 'Sara Lopez'], ['Insightly Analytics', 'Analytics', 27500, 'Nov 15', 'Expired Aug 2026', 'Ben Walker'],
  ['MailWave', 'Email delivery', 22000, 'Oct 15', 'Expired Jul 2026', 'Priya Shah'], ['SignFlow', 'E-signature', 18500, 'Oct 31', 'Renewal due', 'Sara Lopez'],
  ['ChatOps Pro', 'Collaboration', 12900, 'Feb 28', 'Missing', 'David Kim'], ['FleetCare', 'Vehicles', 8800, 'Nov 1', 'Missing', 'James Carter'],
  ['PrintPoint', 'Printing', 4200, 'Dec 1', 'Renewal due', 'Chi Bui'],
];
function vendorSheet() {
  const total = VENDORS.reduce((s, v) => s + v[2], 0);
  return { sheets: [
    { name: 'Needs review', cols: [{ n: 'Vendor' }, { n: 'Category' }, { n: 'Annual spend', f: 'usd' }, { n: 'Contract ends' }, { n: 'Security review' }, { n: 'Owner' }], rows: clone(VENDORS) },
    { name: 'Summary', cols: [{ n: 'Measure' }, { n: 'Value' }], rows: [['Vendors checked', 48], ['Need attention', 11], ['No current security review', 9], ['Contracts ending by Dec 31', 7], ['Annual spend at risk', usd(total)]] },
  ] };
}
function claimsSheet() {
  const rows = C().CLAIMS.map(r => [r[0], r[1], r[2], r[3], r[4]]);
  const by = {}; rows.forEach(r => { by[r[1]] ??= [0, 0]; by[r[1]][0]++; by[r[1]][1] += r[3]; });
  return { sheets: [
    { name: 'Claims over $500', cols: [{ n: 'Employee' }, { n: 'Department' }, { n: 'Category' }, { n: 'Amount', f: 'usd' }, { n: 'Submitted' }], rows },
    { name: 'By department', cols: [{ n: 'Department' }, { n: 'Claims' }, { n: 'Total', f: 'usd' }], rows: Object.entries(by).map(([d, [n, t]]) => [d, n, t]) },
  ] };
}
function docFromAnswer(title, text) {
  const body = C().plain(text).split('\n').filter(l => l.trim());
  let h = `<h2>${esc(title)}</h2><p class="meta">Drafted by the assistant from ${esc(curWs().name)} knowledge · ${fmtDate(Date.now())}</p>`; let inList = false;
  body.forEach(l => { const li = /^\s*[-*] /.test(l); if (li && !inList) { h += '<ul>'; inList = true; } if (!li && inList) { h += '</ul>'; inList = false; } h += li ? `<li>${esc(l.replace(/^\s*[-*] /, ''))}</li>` : `<p>${esc(l)}</p>`; });
  if (inList) h += '</ul>';
  return h + '<h3>Next steps</h3><ol><li>Review the details with the document owner.</li><li>Share with the people who need it.</li></ol>';
}

/* Seed: c2's spreadsheet is a real file with a revision history. */
(function seed() {
  const m4 = convById('c2')?.messages.find(m => m.artifact);
  if (!m4) return;
  const a = newArt({ id: m4.artifact.id, conv: 'c2', title: m4.artifact.title, file: m4.artifact.file, type: m4.artifact.type, rev: { ...claimsSheet(), summary: 'First version — 14 claims and a total by department' }, sources: ['d-fin-reimb'] });
  a.revs[0].at = ago(3 * HOUR);
  m4.artifacts = [{ id: a.id, rev: 1 }]; delete m4.artifact;
  m4.work = [
    { k: 'search', label: 'Searched Finance & Procurement' },
    { k: 'prepare', label: 'Opened Pending reimbursements Q3.xlsx in a secure workspace' },
    { k: 'skill', label: 'Read the instructions' },
    { k: 'code', label: 'Ran code', runs: [
      { cmd: 'import pandas as pd\ndf = pd.read_csv("pending-reimb-q3/Claims.csv")\nbig = df[df["Amount (USD)"] > 500]\nprint(len(big), big["Amount (USD)"].sum())', out: '14 18940', exit: 0 },
      { cmd: 'big.groupby("Department")["Amount (USD)"].agg(["count", "sum"]).to_excel("claims_over_500_q3.xlsx")', out: 'Saved claims_over_500_q3.xlsx', exit: 0 },
    ] },
    { k: 'view', label: 'Viewed a file' },
    { k: 'export', label: 'Created claims_over_500_q3.xlsx', d: 'Version 1' },
  ];
  delete m4.activity; m4.state = 'done';
})();
/** Older saved messages may carry a plain `artifact`; turn it into a versioned file. */
function migrate(conv, m) {
  if (!m.artifact || m.artifacts) return;
  const x = m.artifact;
  const a = art(x.id) || newArt({ id: x.id, conv: conv.id, title: x.title, file: x.file, type: x.type, rev: KIND(x.type) === 'sheet' ? { ...claimsSheet(), summary: 'First version' } : { html: docFromAnswer(x.title, m.text || ''), summary: 'First version' } });
  m.artifacts = [{ id: a.id, rev: 1 }]; delete m.artifact;
}

/* ═══════════════ Revisions: transforms ═══════════════ */
const approver = x => x <= 5000 ? 'Budget owner' : x <= 25000 ? 'Department VP' : x <= 100000 ? 'CFO' : 'CEO and CFO';
function sheetTransform(rev, instr) {
  const s = instr.toLowerCase(); const sh = rev.sheets[0]; const numCol = sh.cols.findIndex(c => c.f === 'usd');
  const has = n => sh.cols.some(c => c.n === n); let summary;
  if (/approv/.test(s) && numCol >= 0 && !has('Required approver')) { sh.cols.push({ n: 'Required approver' }); sh.rows.forEach(r => r.push(approver(r[numCol]))); summary = 'Added a Required approver column'; }
  else if (/sort|largest|biggest|highest|order/.test(s) && numCol >= 0) { sh.rows.sort((a, b) => (+b[numCol] || 0) - (+a[numCol] || 0)); summary = `Sorted by ${sh.cols[numCol].n.toLowerCase()}, largest first`; }
  else if (/total|sum/.test(s) && numCol >= 0 && !sh.rows.some(r => r[0] === 'Total')) { const t = sh.rows.reduce((a, r) => a + (+r[numCol] || 0), 0); sh.rows.push(sh.cols.map((_, i) => i === 0 ? 'Total' : i === numCol ? t : '')); summary = 'Added a total row'; }
  else if (/status/.test(s) && !has('Status')) { sh.cols.push({ n: 'Status' }); sh.rows.forEach(r => r.push('Not started')); summary = 'Added a Status column'; }
  else if (/remove|delete|drop/.test(s) && sh.cols.length > 1) { const i = sh.cols.findIndex((c, k) => k > 0 && s.includes(c.n.toLowerCase())); const k = i > 0 ? i : sh.cols.length - 1; const name = sh.cols[k].n; sh.cols.splice(k, 1); sh.rows.forEach(r => r.splice(k, 1)); summary = `Removed the ${name} column`; }
  else if (/owner|email|contact/.test(s) && !has('Owner email')) { const oc = sh.cols.findIndex(c => /owner|employee/i.test(c.n)); sh.cols.push({ n: 'Owner email' }); sh.rows.forEach(r => r.push(String(r[oc >= 0 ? oc : 0]).toLowerCase().replace(/\s+/g, '.') + '@northwind.com')); summary = 'Added an Owner email column'; }
  else { if (!has('Notes')) { sh.cols.push({ n: 'Notes' }); sh.rows.forEach(r => r.push('')); } sh.rows[0][sh.cols.length - 1] = instr.slice(0, 60); summary = 'Added a Notes column with your note'; }
  return { rev: { sheets: rev.sheets }, summary };
}
function docTransform(rev, instr) {
  const s = instr.toLowerCase(); const doc = new DOMParser().parseFromString(`<div id="r">${rev.html}</div>`, 'text/html'); const root = doc.getElementById('r'); let summary;
  if (/short|concise|brief|trim/.test(s)) { const t = root.querySelector('table'); if (t) { const h = t.previousElementSibling; t.remove(); if (h?.tagName === 'H3') h.remove(); } root.querySelectorAll('ul li:nth-child(n+3)').forEach(li => li.remove()); summary = 'Shortened — removed the table and kept the top two points'; }
  else if (/formal|tone|executive/.test(s)) { const p = root.querySelector('p:not(.meta)'); if (p) p.textContent = 'This memo summarises the findings below. The details and recommended next steps follow, with sources for each point.'; summary = 'Rewrote the opening in a more formal tone'; }
  else if (/table|glance|overview/.test(s) && !root.querySelector('.glance')) { const p = root.querySelector('p:not(.meta)'); p?.insertAdjacentHTML('afterend', `<table class="glance"><tr><th>Item</th><th>Detail</th></tr>${[...root.querySelectorAll('li')].slice(0, 3).map((li, i) => `<tr><td>Point ${i + 1}</td><td>${esc(li.textContent.slice(0, 80))}</td></tr>`).join('')}</table>`); summary = 'Added an at-a-glance table'; }
  else { const ol = root.querySelector('ol') || root.appendChild(doc.createElement('ol')); const li = doc.createElement('li'); li.textContent = instr.replace(/^./, c => c.toUpperCase()).replace(/\.?$/, '.'); ol.appendChild(li); summary = `Added “${instr.slice(0, 48)}” to next steps`; }
  return { rev: { html: root.innerHTML }, summary };
}
const transform = (a, instr) => { const base = clone(latest(a)); return KIND(a.type) === 'sheet' ? sheetTransform(base, instr) : docTransform(base, instr); };

/* ═══════════════ Planning a turn (canned, permission-aware) ═══════════════ */
const SHEET_RX = /spreadsheet|excel|xlsx|csv|table of|filter|totals?\b|sum of|count|list (every|all)|analy[sz]e|clean/i;
const DOC_RX = /\b(draft|write|memo|one.?pager|report|proposal|document|docx|letter|brief)\b/i;
const QUIZ_RX = /\b(quiz|mock exam|test me|practi[cs]e questions)\b|trắc nghiệm|bài kiểm tra|bài luyện tập|thi thử/i;
function targetArt(conv, q) {
  const arts = Object.values(D.artifacts).filter(a => a.conv === conv.id);
  const named = arts.find(a => q.includes(`“${a.title}”`) || q.toLowerCase().includes(a.title.toLowerCase()) || q.includes(a.file));
  if (named) return named;
  if (arts.length && /^(now |please |can you |also )?(add|remove|delete|change|update|rename|sort|make it|shorten|shorter|formal|include)/i.test(q.trim())) return arts[arts.length - 1];
  return null;
}
const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
/** edit: the file the question was asked about (the composer's "Editing …" chip). */
function plan(q, conv, files, mod, edit) {
  const target = (edit && art(edit)) || targetArt(conv, q);
  if (target) {
    const instr = q.replace(/^Update “[^”]+”:\s*/, '');
    const t = transform(target, instr); const next = target.revs.length + 1;
    return { text: `Done — **${target.title}** is now on version ${next}. ${t.summary}. Every earlier version stays in History.`, citations: [], noResults: null, partial: false,
      work: [{ k: 'prepare', label: 'Reused the files already open in this conversation' }, { k: 'code', label: 'Ran code', runs: [{ cmd: KIND(target.type) === 'sheet' ? `df = pd.read_excel("${target.file}")\n# ${instr}\ndf.to_excel("${target.file}", index=False)` : `doc = Document("${target.file}")\n# ${instr}\ndoc.save("${target.file}")`, out: `Saved ${target.file}`, exit: 0 }] }, { k: 'export', label: `Updated ${target.file}`, d: `Version ${next}` }],
      apply: () => { const r = addRev(target, { ...t.rev, summary: t.summary }); return [{ id: target.id, rev: r.n }]; }, editOf: target.id };
  }
  const base = C().answer(q, conv.scope || [], files.map(f => f.name), conv.space || null);
  // base.files: undefined = any file work; true = documents only; false = answer only (no generated files).
  const sheetOk = base.files === undefined, docOk = base.files !== false;
  let text = base.text;
  if (mod === 'shorter' && !base.noResults) text = text.split('\n\n').slice(0, 2).join('\n\n');
  if (mod === 'detail' && !base.noResults) text += '\n\nIn more detail: the documents above are the current versions. If your situation is unusual, the document owner listed in each one can confirm the details.';
  const seen = new Set();
  const work = C().flowOf(q, base).filter(s => s.k !== 'code').filter(s => { if (s.k !== 'read') return true; if (seen.has(s.label)) return false; seen.add(s.label); return true; });
  const sheetFile = files.find(f => ['xlsx', 'csv'].includes(f.type));
  // Asking for a quiz (create_quiz): a Work quiz from this turn's documents (attached first, then what it found), started
  // here without leaving the chat. Its card under the answer opens it; the format is chosen on its cover.
  const quizDocs = [...new Set([...files.map(f => f.doc), ...base.citations.map(c => c.item)])].filter(id => id && docById(id) && X.work?.readable(id)).slice(0, 5);
  if (!base.noResults && QUIZ_RX.test(q) && quizDocs.length && hasModule('work')) {
    const ctx = { workflow: 'practice-quiz', space: null, sources: quizDocs, options: { count: 10, mix: 'balanced' } };
    let title = '';
    try { title = WORK_KINDS.quiz?.title?.(ctx) || ''; } catch (_) { /* default title */ }
    const names = quizDocs.map(id => docTitle(docById(id)));
    work.push({ k: 'skill', label: 'Read the instructions' }, { k: 'export', label: 'Created a quiz', d: plural(quizDocs.length, 'document') });
    text = `I started a practice quiz from ${names.join(', ')}: 10 questions, each with the passage it comes from. It takes a moment; open it below when it’s ready.`;
    const apply = () => [{ work: X.work.create({ ...ctx, title: title || WORKFLOWS['practice-quiz'].label, quiet: true, conv: conv.id }).id }];
    return { text, citations: base.citations, noResults: null, partial: base.partial, next: null, gap: null, lowConf: false, work, apply };
  }
  let apply = null;
  if (!base.noResults && sheetOk && (base.artifact || sheetFile || SHEET_RX.test(q))) {
    const claims = !!base.artifact || /reimburse|claim/i.test(q);
    const title = claims ? 'Claims over $500 — Q3' : sheetFile ? `${sheetFile.name.replace(/\.[^.]+$/, '')} — reviewed` : C().makeTitle(q).replace(/…$/, '');
    const file = slug(title) + '.xlsx';
    work.push({ k: 'prepare', label: 'Started a secure workspace', d: 'Python · no internet' }, { k: 'skill', label: 'Read the instructions' },
      { k: 'code', label: 'Ran code', runs: claims ? [
        { cmd: 'import pandas as pd\ndf = pd.read_csv("pending-reimb-q3/Claims.csv")\nbig = df[df["Amount (USD)"] > 500]\nprint(len(big), big["Amount (USD)"].sum())', out: '14 18940', exit: 0 },
        { cmd: `big.groupby("Department")["Amount (USD)"].agg(["count", "sum"]).to_excel("${file}")`, out: `Saved ${file}`, exit: 0 },
      ] : [
        { cmd: `import pandas as pd\ndf = pd.read_csv("${slug(sheetFile?.name || 'source')}.csv")\nprint(df.shape)`, out: '(212, 5)', exit: 0 },
        { cmd: `result.to_excel("${file}", index=False)`, out: `Saved ${file}`, exit: 0 },
      ] },
      { k: 'view', label: 'Viewed a file' },
      { k: 'export', label: `Created ${file}`, d: 'Version 1' });
    if (!base.artifact) text = (text ? text + '\n\n' : '') + `I put the results in **${title}** so you can filter and share them.`;
    apply = () => [{ id: newArt({ conv: conv.id, title, file, type: 'xlsx', rev: { ...(claims ? claimsSheet() : vendorSheet()), summary: 'First version' }, sources: base.citations.map(c => c.item) }).id, rev: 1 }];
  } else if (!base.noResults && docOk && DOC_RX.test(q)) {
    const t0 = q.replace(/\s+/g, ' ').trim().replace(/[?.!]+$/, '').replace(/^(please\s+)?(draft|write|create|make|prepare)\s+(me\s+)?(a|an|the)?\s*/i, '');
    const title = (t0.length > 60 ? t0.slice(0, 57).replace(/\s\S*$/, '') + '…' : t0).replace(/^./, c => c.toUpperCase());
    const file = slug(title).slice(0, 40) + '.docx';
    work.push({ k: 'prepare', label: 'Started a secure workspace', d: 'Python · no internet' }, { k: 'skill', label: 'Read the instructions' }, { k: 'code', label: 'Ran code', runs: [{ cmd: `from docx import Document\ndoc = Document()\ndoc.add_heading("${title}", 1)\n# sections from the cited passages\ndoc.save("${file}")`, out: `Saved ${file}`, exit: 0 }] }, { k: 'view', label: 'Viewed a file' }, { k: 'export', label: `Created ${file}`, d: 'Version 1' });
    const html = docFromAnswer(title, text);
    text += `\n\nI also saved this as **${title}** — a Word document you can edit and share.`;
    apply = () => [{ id: newArt({ conv: conv.id, title, file, type: 'docx', rev: { html, summary: 'First version' }, sources: base.citations.map(c => c.item) }).id, rev: 1 }];
  }
  return { text, citations: base.citations, noResults: base.noResults || null, partial: base.partial, next: base.next || null, gap: base.gap || null, lowConf: !!base.lowConf, work, apply };
}
function afterStream(am, pl) {
  if (am.state !== 'done' || !am.artifacts?.length) return;
  const ref = am.artifacts[0], a = art(ref.id); if (!a) return;
  if (pl.editOf) {
    // Panel already on this file: it switches to Changes itself, so the toast only confirms.
    const p = panelState();
    if (p?.art === a.id) { Object.assign(p, { rev: ref.rev, tab: 'changes', cell: null }); refresh(); toast(`Saved as version ${ref.rev}`); }
    else toast(`${a.title} is on version ${ref.rev}`, { action: { label: 'Review changes', run: () => openFile(a.id, ref.rev, 'changes') } });
  } else toast(am.artifacts.length > 1 ? `Created ${am.artifacts.length} files` : `Created ${a.file}`, { action: { label: 'Open', run: () => openFile(a.id, ref.rev) } });
}

/* ═══════════════ Answer cards ═══════════════ */
function cards(m) {
  const refs = (m.artifacts || []).filter(r => (r.work ? X.work?.byId(r.work) : art(r.id))); if (!refs.length) return '';
  const p = panelState();
  return `<div class="wk-cards" role="group" aria-label="Files from this answer">${refs.map(r => {
    if (r.work) return workCard(X.work.byId(r.work));
    const a = art(r.id), rev = revOf(a, r.rev), last = latest(a);
    return `<div class="${cx('wk-card', p?.art === a.id && p.rev === rev.n && 'is-on')}" role="button" tabindex="0" data-act="wk-open" data-id="${a.id}" data-rev="${rev.n}" aria-label="Open ${esc(a.title)}${a.revs.length > 1 ? `, version ${rev.n}` : ''}">${fileIcon(a.type, 'lg')}<div class="grow"><div class="wk-card__title truncate">${esc(a.title)}</div><div class="t-xs muted truncate">${a.revs.length > 1 ? `Version ${rev.n} · ` : ''}${FMT[a.type] || a.type.toUpperCase()} · ${fmtSize(rev.size)}${last.n > rev.n ? ` · <span class="text-accent">Version ${last.n} available</span>` : ''}</div></div>${iconBtn('download', 'Download', { size: 'sm', menu: 'wk-dl', data: { id: a.id, rev: rev.n } })}</div>`;
  }).join('')}</div>`;
}
/** A piece of Work a turn made or changed (create_quiz, create_report, revise_artifact): one card, the same object
    wherever it shows in the thread, opening its Work page — never the file panel. While it is made: the run's live step
    and its progress; while a change is applied: Updating; then what it is, its state (a quiz for students: Draft) and,
    after a change asked for in the conversation, when it was changed. Never a revision number: a report counts every
    chapter it saves as one, so a new report is already on its fifth or eighth. */
function workCard(w) {
  const updating = !!X.modeAgent?.updating(w), gen = w.status === 'generating', busy = gen || updating, step = gen ? X.flow.current(w.gen?.steps) : null;
  const now = gen ? (step ? X.flow.labelHtml(step) + (w.kind === 'quiz' ? '' : X.flow.countHtml(step)) : `<span>${esc(X.work.kindOf(w).making || 'Generating')}</span>`)
    : updating ? `<span>Updating</span>` : `<span>${esc(w.status === 'failed' ? 'Not created' : X.work.summary(w))}</span>${w.changed && w.status !== 'failed' ? ` · <span>${esc(`Updated ${rel(w.changed).replace(/^(Just now|Yesterday)$/, s => s.toLowerCase())}`)}</span>` : ''}`;
  const chip = busy || w.status === 'failed' ? '' : X.work.statusChip(w);
  const bar = gen ? `<span class="wk-card__bar" aria-hidden="true"><span style="width:${Math.max(4, Math.round(w.gen?.pct || 0))}%"></span></span>` : '';
  return `<a class="${cx('wk-card wk-card--work', busy && 'is-busy')}" href="#/work/${w.id}" data-work="${w.id}" aria-label="Open ${esc(w.title)}"${busy ? ' aria-busy="true"' : ''}>${X.work.tile(w, 'lg')}<div class="grow"><div class="wk-card__title truncate" translate="no">${esc(w.title)}</div><div class="wk-card__meta t-xs muted">${busy ? spinner('sm') : ''}<span class="truncate">${now}</span></div>${bar}</div>${chip}${ic('arrow-right', 'i-sm wk-card__go')}</a>`;
}

/* ═══════════════ A document revision's Structured Document (GetItemContent, mock) ═══════════════
   A Word, PDF or slide revision is parsed once, on its first read, into its Structured Document; its snapshot's
   structureVersion is then read with GetItemContent on the artifact's item and drawn by the Content View (content.js) —
   the one place blocks are drawn (knowledge documents are read in their Original). Markdown and text are their own view;
   sheets keep their grid. */
const parsedRevs = new WeakMap();
function runsOfEl(el, style = {}) {
  return [...el.childNodes].flatMap(n => {
    if (n.nodeType === 3) return n.textContent ? [{ text: n.textContent, ...style }] : [];
    if (n.nodeType !== 1) return [];
    const tag = n.tagName;
    return runsOfEl(n, { ...style, ...(tag === 'B' || tag === 'STRONG' ? { bold: true } : {}), ...(tag === 'I' || tag === 'EM' ? { italic: true } : {}) });
  });
}
function revContent(a, rev) {
  if (parsedRevs.has(rev)) return parsedRevs.get(rev);
  const root = new DOMParser().parseFromString(`<body>${rev.html || ''}</body>`, 'text/html').body;
  const seq = { texts: 0, groups: 0, tables: 0 };
  const ref = k => `${k}/${seq[k]++}`;
  const nodes = [];
  [...root.children].forEach(el => {
    const tag = el.tagName;
    if (/^H[1-6]$/.test(tag)) nodes.push({ id: ref('texts'), kind: 'HEADING', level: Math.max(1, +tag[1] - 1), runs: runsOfEl(el) });
    else if (tag === 'UL' || tag === 'OL') {
      const ordered = tag === 'OL', id = ref('groups');
      nodes.push({ id, kind: 'LIST', ordered, children: [...el.querySelectorAll(':scope > li')].map((li, i) => ({ id: ref('texts'), kind: 'LIST_ITEM', marker: ordered ? `${i + 1}.` : '•', runs: runsOfEl(li) })) });
    } else if (tag === 'TABLE') {
      const rows = [...el.querySelectorAll('tr')].map(tr => ({ cells: [...tr.children].map(c => ({ text: c.textContent.trim(), ...(c.tagName === 'TH' ? { header: true } : {}) })) }));
      nodes.push({ id: ref('tables'), kind: 'TABLE', rows, totalRows: rows.length });
    } else if (el.textContent.trim()) nodes.push({ id: ref('texts'), kind: 'PARAGRAPH', runs: runsOfEl(el) });
  });
  const content = { name: `workspaces/${S.ws}/items/${a.id}/content`, revision: rev.n, structureVersion: X.docFingerprint({ id: a.id }, rev.n), totalNodes: nodes.length, startIndex: 0, nodes };
  parsedRevs.set(rev, content);
  return content;
}

/* ═══════════════ Sheet, document and diffs ═══════════════ */
const COL = i => String.fromCharCode(65 + i);
const cellHtml = (v, col) => col?.f === 'usd' && typeof v === 'number' ? usd(v) : esc(v);
function sheetHtml(a, rev, p, prev) {
  const si = Math.min(p.sheet || 0, rev.sheets.length - 1), sh = rev.sheets[si];
  const psh = prev?.sheets?.find(x => x.name === sh.name);
  const pcols = psh ? psh.cols.map(c => c.n) : null;
  const pmap = psh ? new Map(psh.rows.map(r => [String(r[0]), r])) : null;
  const sel = !prev && p.cell && p.cell.s === si ? p.cell : null;
  const newCol = c => pcols && !pcols.includes(c.n);
  const head = `<thead><tr><th class="wk-grid__corner"></th>${sh.cols.map((c, i) => `<th class="${cx(newCol(c) && 'is-add')}">${COL(i)}</th>`).join('')}</tr></thead>`;
  const hdr = `<tr class="wk-grid__hdr"><th>1</th>${sh.cols.map((c, i) => `<td class="${cx(newCol(c) && 'is-add', sel && sel.r === 0 && sel.c === i && 'is-sel')}" ${prev ? '' : `data-act="wk-cell" data-r="0" data-c="${i}"`}>${esc(c.n)}</td>`).join('')}</tr>`;
  const rows = sh.rows.map((r, ri) => {
    const pr = pmap?.get(String(r[0])), rowAdd = pmap && !pr;
    return `<tr><th>${ri + 2}</th>${r.map((v, ci) => {
      const c = sh.cols[ci], pi = pcols ? pcols.indexOf(c.n) : -1;
      const moved = ci === 0 && pr && psh.rows.indexOf(pr) !== ri;
      const chg = (pr && pi >= 0 && String(pr[pi]) !== String(v)) || moved;
      return `<td class="${cx(typeof v === 'number' && 'num', (rowAdd || (pcols && pi < 0)) && 'is-add', chg && 'is-chg', sel && sel.r === ri + 1 && sel.c === ci && 'is-sel')}" ${prev ? '' : `data-act="wk-cell" data-r="${ri + 1}" data-c="${ci}"`}>${cellHtml(v, c)}</td>`;
    }).join('')}</tr>`;
  }).join('');
  const gone = pmap ? psh.rows.filter(r => !sh.rows.some(x => String(x[0]) === String(r[0]))).map(r => `<tr><th>–</th>${sh.cols.map(c => { const pi = pcols.indexOf(c.n); return `<td class="is-del">${pi >= 0 ? cellHtml(r[pi], c) : ''}</td>`; }).join('')}</tr>`).join('') : '';
  const sheetTabs = rev.sheets.length > 1 ? `<div class="wk-sheet-tabs" role="tablist" aria-label="Sheets">${rev.sheets.map((s, i) => `<button type="button" role="tab" aria-selected="${i === si}" data-act="wk-sheet" data-i="${i}">${esc(s.name)}</button>`).join('')}</div>` : '';
  let fbar = '';
  if (!prev) {
    const editable = rev.n === latest(a).n && !C().streamingIn(a.conv);
    const v = sel ? (sel.r === 0 ? sh.cols[sel.c]?.n : sh.rows[sel.r - 1]?.[sel.c]) : null;
    const val = !sel ? '<span class="muted">Select a cell to see or edit its value</span>'
      : editable ? input({ id: 'wk-cell-in', value: v ?? '', size: 'sm', onEnter: 'wk-cell-save', cls: 'wk-fbar__input', attrs: `aria-label="Value of ${COL(sel.c)}${sel.r + 1}"` })
        : `<span class="truncate">${cellHtml(v, sel.r ? sh.cols[sel.c] : null)}</span>`;
    fbar = `<div class="wk-fbar"><span class="wk-fbar__ref mono">${sel ? COL(sel.c) + (sel.r + 1) : ''}</span><span class="wk-fbar__val">${val}</span>${sel && editable ? btn('Save', { size: 'sm', act: 'wk-cell-save' }) : `<span class="t-xs muted num none">${plural(sh.rows.length, 'row')} · ${plural(sh.cols.length, 'column')}</span>`}</div>`;
  }
  return `${sheetTabs}${fbar}<div class="wk-grid" id="wk-grid"><table>${head}<tbody>${hdr}${rows}${gone}</tbody></table></div>`;
}
function blocks(html) { const d = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html'); return [...d.body.firstChild.children].map(el => el.outerHTML); }
const tagBlock = (html, cls, tag) => html.replace(/^<(\w+)([^>]*)>/, (m, t, at) => `<${t}${at.replace(/\sclass="[^"]*"/, '')} class="${cls}">${tag ? `<span class="wk-d-tag">${tag}</span>` : ''}`);
function docDiffHtml(prevHtml, html) {
  const a = blocks(prevHtml), b = blocks(html), norm = x => x.replace(/\s+/g, ' ').trim();
  const aSet = new Set(a.map(norm)), bSet = new Set(b.map(norm)); let out = '', i = 0;
  b.forEach(blk => {
    while (i < a.length && !bSet.has(norm(a[i]))) { out += tagBlock(a[i], 'wk-d-del', 'Removed'); i++; }
    if (aSet.has(norm(blk))) { out += blk; i = Math.max(i, a.findIndex((x, k) => k >= i && norm(x) === norm(blk)) + 1); } else out += tagBlock(blk, 'wk-d-add', 'Added');
  });
  while (i < a.length) { if (!bSet.has(norm(a[i]))) out += tagBlock(a[i], 'wk-d-del', 'Removed'); i++; }
  return out;
}

/* ═══════════════ File workspace panel ═══════════════ */
function openFile(id, rev, tab = 'preview') {
  const a = art(id); if (!a) return; const u = C().cui();
  if (u.panel?.kind === 'file' && u.panel.edit && !leaveEdit(() => openFile(id, rev, tab))) return;
  u.panel = { conv: a.conv, kind: 'file', art: id, rev: +rev || latest(a).n, tab, sheet: 0, cell: null, edit: false, draft: null, full: u.panel?.full || false };
  if (S.cur?.path !== '/chat/' + a.conv) go('/chat/' + a.conv); else refresh();
}
/** The file the thread composer is editing: the open file panel's file, unless its chip was removed. */
function editTarget(key) {
  const p = panelState(); if (!p || p.conv !== key || p.ctxOff) return null;
  return art(p.art) || null;
}
/** "Editing …" chip: removable in the composer, a plain label on the question it was sent with. */
function ctxChip(target) {
  const a = typeof target === 'string' ? art(target) : target; if (!a) return '';
  const live = typeof target !== 'string';
  return `<span class="wk-chip wk-chip--ctx" ${live ? 'data-tip="Your message asks for changes to this file"' : ''}>${fileIcon(a.type, 'sm')}<span class="wk-chip__meta">Editing</span><span class="wk-chip__name truncate">${esc(a.title)}</span>${live ? `<button type="button" class="wk-chip__x" data-act="wk-ctx-off" aria-label="Stop editing ${esc(a.title)}" data-tip="Ask about something else">${ic('x', 'i-xs')}</button>` : ''}</span>`;
}
/** Suggested changes for the open file, above the thread composer (one click asks for it). */
function quickAsks(key) {
  const a = editTarget(key); if (!a || panelState()?.edit) return '';
  const quick = KIND(a.type) === 'sheet' ? ['Sort by largest amount', 'Add a total row', 'Add a status column'] : ['Make it shorter', 'More formal tone', 'Add an at-a-glance table'];
  return `<div class="wk-quick" role="group" aria-label="${esc(`Suggested changes to ${a.title}`)}">${quick.map(q => btn(q, { v: 'tertiary', size: 'sm', act: 'wk-ask-quick', data: { q } })).join('')}</div>`;
}
function historyHtml(a, cur) {
  const last = latest(a);
  const revs = list([...a.revs].reverse().map(r => item({
    lead: `<span class="wk-rev-n num">v${r.n}</span>`, title: esc(r.summary),
    titleExtra: (r.n === last.n ? chip('Latest', { tone: 'accent', size: 'sm' }) : '') + (a.published.some(x => x.rev === r.n) ? chip('Saved to knowledge', { tone: 'success', size: 'sm' }) : ''),
    desc: `${r.by === 'you' ? 'Edited by you' : 'By the assistant'} · ${fmtDateTime(r.at)} · ${fmtSize(r.size)}`,
    trail: (r.n !== cur.n ? btn('View', { v: 'ghost', size: 'sm', act: 'wk-goto', data: { rev: r.n } }) : '') + (r.n !== last.n ? btn('Restore', { v: 'ghost', size: 'sm', act: 'wk-restore', data: { rev: r.n } }) : ''),
    cls: cx('wk-rev', r.n === cur.n && 'is-on'),
  })));
  const pub = a.published.map(x => { const k = kbById(x.kb); return item({ lead: itemIcon('book', '', 'sm'), title: esc(k?.name || 'Collection'), desc: `Version ${x.rev} · ${rel(x.at)}`, trail: x.rev < last.n ? btn(`Update to v${last.n}`, { size: 'sm', act: 'wk-publish', data: { id: a.id, kb: x.kb } }) : chip('Up to date', { tone: 'success', variant: 'tertiary', size: 'sm' }) }); });
  const src = (a.sources || []).map(docById).filter(d => d && C().canDoc(d));
  return `<div class="stack gap-24">
    <div><div class="t-label mb-8">Versions</div>${revs}<p class="t-xs muted mt-8">Restoring makes a new version. Nothing is overwritten.</p></div>
    ${pub.length ? `<div><div class="t-label mb-8">Saved to knowledge</div>${list(pub)}</div>` : ''}
    ${src.length ? `<div><div class="t-label mb-8">Built from</div><div class="row gap-6 wrap">${src.map(d => `<a class="chat-source" href="#/doc/${d.id}?from=${a.conv}">${fileIcon(d.type, 'sm')}<span class="truncate">${esc(d.name)}</span></a>`).join('')}</div></div>` : ''}
  </div>`;
}
function panel(conv, p) {
  const a = art(p.art); if (!a) return '';
  // Changes and History only mean something once there is a second version.
  const versions = a.revs.length > 1; if (!versions && p.tab !== 'preview') p.tab = 'preview';
  const rev = revOf(a, p.rev), last = latest(a), prev = a.revs.find(r => r.n === rev.n - 1);
  const sheet = KIND(a.type) === 'sheet', streaming = C().streamingIn(conv.id);
  const canEdit = !sheet && p.tab === 'preview' && !p.edit && rev.n === last.n;
  // The header keeps the file's name (click it to rename), Edit (documents), Download, ⋯ and Close; versions live in History once there are two.
  const title = editableTitle({ id: 'wk-title', value: p.ren ? p.renVal : a.title, editing: !!p.ren, edit: 'wk-ren', commit: 'wk-ren-done', cancel: 'wk-ren-cancel', tag: 'h2', cls: 'panel__title', label: 'Rename file', maxlength: 80, data: { id: a.id } });
  const head = `<div class="panel__header wk-head">${fileIcon(a.type)}<div class="grow wk-head__main">${title}<div class="t-xs muted truncate">${versions ? `Version ${rev.n}${rev.n === last.n ? ' · Latest' : ''} · ` : ''}${FMT[a.type] || a.type.toUpperCase()} · ${fmtSize(rev.size)}</div></div>
    ${canEdit ? btn('Edit', { v: 'ghost', size: 'sm', icon: 'pencil', act: 'wk-edit', disabled: streaming, tip: streaming ? 'Wait for the answer to finish to edit' : 'Edit the document' }) : ''}${dlBtn(a, rev)}${iconBtn('more', 'More', { size: 'sm', menu: 'wk-file-more', data: { id: a.id } })}${iconBtn('x', 'Close', { size: 'sm', act: 'chat-panel-close' })}</div>`;
  const tabsH = versions ? `<div class="wk-tabs">${tabs([{ id: 'preview', label: 'Preview' }, { id: 'changes', label: 'Changes' }, { id: 'history', label: 'History' }], p.tab, '', { act: 'wk-tab' })}</div>` : '';
  const old = rev.n !== last.n && p.tab !== 'history' ? `<div class="mb-12">${alertBox('default', `You’re viewing version ${rev.n} of ${a.revs.length}`, '', btn('View latest', { v: 'secondary', size: 'sm', act: 'wk-goto', data: { rev: last.n } }) + btn('Restore', { v: 'ghost', size: 'sm', act: 'wk-restore', data: { rev: rev.n } }), { icon: 'history' })}</div>` : '';
  let body;
  if (p.tab === 'history') body = historyHtml(a, rev);
  else if (p.tab === 'changes' && prev) body = `<div class="wk-legend"><span><i class="wk-legend__add"></i>Added</span>${sheet ? '<span><i class="wk-legend__chg"></i>Changed</span>' : ''}<span><i class="wk-legend__del"></i>Removed</span><span class="grow"></span><span class="medium truncate">v${prev.n} → v${rev.n} · ${esc(rev.summary)}</span></div>` + (sheet ? sheetHtml(a, rev, p, prev) : `<div class="wk-doc"><article class="wk-page wk-page--diff">${docDiffHtml(prev.html, rev.html)}</article></div>`);
  else if (p.tab === 'changes') body = `<p class="muted">Version 1 is where this file starts. Pick a later version in History to compare.</p>`;
  else if (sheet) body = sheetHtml(a, rev, p, null);
  else if (p.edit) body = `<div class="wk-etb" role="toolbar" aria-label="Formatting">${[['bold', '<b>B</b>', 'Bold'], ['italic', '<i>I</i>', 'Italic'], ['formatBlock:h3', '<b>H</b>', 'Heading'], ['insertUnorderedList', ic('list', 'i-sm'), 'Bulleted list'], ['undo', ic('undo', 'i-sm'), 'Undo']].map(([c, l, t]) => `<button type="button" class="button button--ghost button--sm button--icon-only button--muted" data-wk-cmd="${c}" aria-label="${t}" data-tip="${t}">${l}</button>`).join('')}<span class="grow"></span><span class="t-xs muted">Saving makes version ${a.revs.length + 1}</span></div><div class="wk-doc"><article class="wk-page is-editing" contenteditable="true" id="wk-editor" data-input="wk-edit-input" role="textbox" aria-multiline="true" aria-label="Edit ${esc(a.title)}">${p.draft ?? rev.html}</article></div>`;
  else body = X.content.pane(revContent(a, rev), {});
  const foot = p.edit ? editFoot(a, rev, p)
    : streaming && editTarget(conv.id) ? `<div class="panel__footer wk-status" role="status">${spinner('sm')}<span>Working on version ${a.revs.length + 1}… you can keep reviewing.</span></div>` : '';
  return `<aside class="${cx('split__panel split__panel--wide wk-panel', p.full && 'wk-panel--full')}" aria-label="${esc(a.title)}">${head}${tabsH}<div class="panel__body wk-body" id="chat-panel-body" data-keep-scroll>${old}${body}</div>${foot}</aside>`;
}
/** Save stays enabled; pressing it with nothing changed explains why instead. */
function editFoot(a, rev, p) {
  const dirty = p.draft != null && p.draft !== rev.html;
  const hint = !dirty && p.saveTried ? `<span class="grow wk-edit-state is-err" id="wk-edit-state" role="alert">${ic('alert-circle', 'i-xs')}<span>Change something first, or Cancel.</span></span>` : `<span class="grow wk-edit-state" id="wk-edit-state">${dirty ? 'Unsaved changes' : 'No changes yet'}</span>`;
  return `<div class="panel__footer wk-edit-foot">${hint}${btn('Cancel', { v: 'ghost', size: 'sm', act: 'wk-edit-cancel' })}${btn(`Save as version ${a.revs.length + 1}`, { v: 'primary', size: 'sm', act: 'wk-edit-save', id: 'wk-edit-save' })}</div>`;
}
/* The thread's composer height, for what must sit above it: the file sheet below 1024 px and toasts (chat.css). */
const dockObs = new ResizeObserver(([e]) => $('#frame')?.style.setProperty('--dock-h', Math.ceil(e.target.getBoundingClientRect().height) + 'px'));
/** Keep the dock measured; bring the first added/changed spreadsheet column into view once per version. */
function after() {
  const dock = $('.chat-dock'); dockObs.disconnect(); if (dock) dockObs.observe(dock);
  const p = panelState(); if (!p) return; const key = `${p.art}:${p.rev}:${p.tab}`; if (p.scrolled === key) return; p.scrolled = key;
  const g = $('#wk-grid'); const c = g && (g.querySelector('thead th.is-add') || g.querySelector('td.is-chg'));
  if (g && c) g.scrollLeft = Math.max(0, c.offsetLeft - g.clientWidth + c.offsetWidth + 24);
}
/** True when there are no unsaved edits (and leaves edit mode); otherwise asks first and returns false. */
function leaveEdit(then) {
  const p = panelState(); if (!p?.edit) return true;
  const a = art(p.art);
  if (p.draft == null || p.draft === revOf(a, p.rev).html) { p.edit = false; p.draft = null; return true; }
  confirmAction({ title: 'Discard your edits?', body: 'Your changes haven’t been saved as a version.', confirm: 'Discard edits', danger: true, delay: 0, onConfirm: () => { p.edit = false; p.draft = null; if (then) then(); else refresh(); } });
  return false;
}

/* Panel actions */
A['wk-open'] = el => openFile(el.dataset.id, el.dataset.rev);
A['wk-tab'] = el => { const p = panelState(); if (!p) return; const go_ = () => { p.tab = el.dataset.value; p.cell = null; refresh(); }; if (leaveEdit(go_)) go_(); };
A['wk-goto'] = el => { const p = panelState(); if (!p) return; p.rev = +el.dataset.rev; if (p.tab === 'history') p.tab = 'preview'; p.cell = null; refresh(); };
A['wk-wide'] = () => { const p = panelState(); if (p) { p.full = !p.full; refresh(); } };
A['wk-sheet'] = el => { const p = panelState(); if (p) { p.sheet = +el.dataset.i; p.cell = null; refresh(); } };
A['wk-cell'] = el => {
  const p = panelState(); if (!p || p.tab !== 'preview') return;
  p.cell = { s: p.sheet || 0, r: +el.dataset.r, c: +el.dataset.c }; refresh();
  requestAnimationFrame(() => { const i = $('#wk-cell-in'); if (i) { i.focus(); i.select(); } });
};
A['wk-cell-save'] = () => {
  const p = panelState(); const inp = $('#wk-cell-in'); if (!p?.cell || !inp) return;
  const a = art(p.art); const base = latest(a); const sheets = clone(base.sheets); const sh = sheets[p.cell.s]; const { r, c } = p.cell;
  const ref = COL(c) + (r + 1); let v = inp.value;
  if (r === 0) { if (!v.trim() || v === sh.cols[c].n) { p.cell = null; refresh(); return; } sh.cols[c].n = v.trim(); }
  else {
    const old = sh.rows[r - 1][c];
    if ((sh.cols[c].f === 'usd' || typeof old === 'number') && v.trim() !== '') { const num = Number(v.replace(/[$,\s]/g, '')); if (!Number.isNaN(num)) v = num; }
    if (String(old) === String(v)) { p.cell = null; refresh(); return; }
    sh.rows[r - 1][c] = v;
  }
  const rv = addRev(a, { sheets, by: 'you', summary: `Edited ${ref}${sh.name !== base.sheets[0].name ? ` in ${sh.name}` : ''}` });
  Object.assign(p, { rev: rv.n, cell: null }); refresh();
  toast(`Saved as version ${rv.n}`, { action: { label: 'Undo', run: () => { if (latest(a) === rv) { a.revs.pop(); p.rev = latest(a).n; refresh(); } } } });
};

function rowsOf(rev, si = 0) { const sh = rev?.sheets?.[si] || rev?.sheets?.[0]; return sh ? [sh.cols.map(c => c.n), ...sh.rows] : [['Content'], [String(rev?.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]]; }
function htmlToMd(html) {
  const d = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  return [...d.body.firstChild.children].map(el => { const t = el.tagName; const tx = el.textContent.trim();
    if (t === 'H2') return '## ' + tx; if (t === 'H3') return '### ' + tx;
    if (t === 'UL') return [...el.children].map(li => '- ' + li.textContent.trim()).join('\n');
    if (t === 'OL') return [...el.children].map((li, i) => `${i + 1}. ${li.textContent.trim()}`).join('\n');
    if (t === 'TABLE') { const rows = [...el.querySelectorAll('tr')].map(tr => [...tr.children].map(c => c.textContent.trim())); return rows.map((r, i) => `| ${r.join(' | ')} |` + (i === 0 ? `\n|${r.map(() => '---').join('|')}|` : '')).join('\n'); }
    return tx; }).join('\n\n');
}
/* Native formats: a minimal Office Open XML package (stored zip), so .xlsx and .docx downloads are the real file type. */
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
  const le = (n, size) => { const a = new Uint8Array(size); for (let i = 0; i < size; i++) a[i] = (n >>> (8 * i)) & 255; return a; };
  files.forEach(([name, text]) => {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const common = [le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(data.length, 4), le(data.length, 4), le(nb.length, 2), le(0, 2)];
    const head = [le(0x04034b50, 4), ...common, nb];
    dir.push([le(0x02014b50, 4), le(20, 2), ...common, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(off, 4), nb]);
    head.forEach(x => parts.push(x)); parts.push(data);
    off += head.reduce((s, x) => s + x.length, 0) + data.length;
  });
  const cd = dir.flat(), cdSize = cd.reduce((s, x) => s + x.length, 0);
  return new Blob([...parts, ...cd, le(0x06054b50, 4), le(0, 4), le(files.length, 2), le(files.length, 2), le(cdSize, 4), le(off, 4), le(0, 2)]);
}
const xmlEsc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function xlsxBlob(rev) {
  const sheets = rev.sheets.map((sh, i) => {
    const rows = [sh.cols.map(c => c.n), ...sh.rows].map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => { const ref = COL(ci) + (ri + 1); return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`; }).join('')}</row>`).join('');
    return [`xl/worksheets/sheet${i + 1}.xml`, `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`, sh.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31)];
  });
  return zipStore([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map(s => `<Override PartName="/${s[0]}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELS}"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s[2])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...sheets.map(s => [s[0], s[1]]),
  ]);
}
function docxBlob(title, html) {
  const d = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const para = (text, { bold, size, bullet } = {}) => `<w:p>${bullet ? '<w:pPr><w:ind w:left="360"/></w:pPr>' : ''}<w:r>${bold || size ? `<w:rPr>${bold ? '<w:b/>' : ''}${size ? `<w:sz w:val="${size}"/>` : ''}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc((bullet ? bullet + ' ' : '') + text)}</w:t></w:r></w:p>`;
  const body = [...d.body.firstChild.children].map(el => {
    const t = el.tagName, tx = el.textContent.trim();
    if (t === 'H2') return para(tx, { bold: true, size: 32 }); if (t === 'H3') return para(tx, { bold: true, size: 26 });
    if (t === 'UL') return [...el.children].map(li => para(li.textContent.trim(), { bullet: '•' })).join('');
    if (t === 'OL') return [...el.children].map((li, i) => para(li.textContent.trim(), { bullet: `${i + 1}.` })).join('');
    if (t === 'TABLE') return [...el.querySelectorAll('tr')].map((tr, i) => para([...tr.children].map(c => c.textContent.trim()).join('  |  '), { bold: i === 0 })).join('');
    return para(tx);
  }).join('');
  return zipStore([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body || para(title)}</w:body></w:document>`],
  ]);
}
function download(a, rev, format) {
  const base = a.file.replace(/\.[^.]+$/, ''); const p = panelState(); const si = p?.art === a.id ? p.sheet || 0 : 0;
  const rows = rowsOf(rev, si); const msg = name => `Downloaded ${name}${a.revs.length > 1 ? ` (version ${rev.n})` : ''}`;
  if (format === 'xlsx') return saveLocalFile(base + '.xlsx', xlsxBlob(rev), '', msg(base + '.xlsx'));
  if (format === 'docx') return saveLocalFile(base + '.docx', docxBlob(a.title, rev.html || ''), '', msg(base + '.docx'));
  if (format === 'csv') return saveCsv(base + '.csv', rows, msg(base + '.csv'));
  if (format === 'pdf') return savePdf(base + '.pdf', a.title, rev.html ? htmlToMd(rev.html).split('\n').filter(Boolean).slice(0, 44) : rows.slice(0, 44).map(r => r.map(v => typeof v === 'number' ? usd(v) : v).join(' | ')), msg(base + '.pdf'));
  if (format === 'md') return saveLocalFile(base + '.md', rev.html ? htmlToMd(rev.html) : rows.map(r => `| ${r.join(' | ')} |`).join('\n'), 'text/markdown;charset=utf-8', msg(base + '.md'));
}
/** The file's own format first, then the conversions. */
const dlFormats = a => KIND(a.type) === 'sheet'
  ? [['xlsx', 'Excel workbook', 'table', '.xlsx'], ['csv', 'CSV (current sheet)', 'file', '.csv'], ['pdf', 'PDF', 'file', '.pdf']]
  : [['docx', 'Word document', 'file-text', '.docx'], ['pdf', 'PDF', 'file', '.pdf'], ['md', 'Markdown', 'file', '.md']];
const dlBtn = (a, rev) => iconBtn('download', 'Download', { size: 'sm', menu: 'wk-dl', data: { id: a.id, rev: rev.n } });
MENUS['wk-dl'] = el => {
  const a = art(el.dataset.id); if (!a) return []; const rev = revOf(a, el.dataset.rev);
  return [a.revs.length > 1 && { section: `Version ${rev.n}` }, ...dlFormats(a).map(([f, label, icon, meta]) => ({ label, icon, meta, run: () => download(a, rev, f) }))].filter(Boolean);
};
MENUS['wk-file-more'] = el => {
  const a = art(el.dataset.id); if (!a) return []; const p = panelState();
  // Wider/Narrower only where the panel can grow (it fills the screen below 1024 px).
  const wide = p?.art === a.id && ($('#frame')?.clientWidth || 0) > 1023;
  const save = pubKbs().length > 0;
  return [save && { label: 'Save to knowledge…', icon: 'book', run: () => A['wk-publish']({ dataset: { id: a.id } }) },
    save && { sep: true },
    wide && { label: p.full ? 'Narrower panel' : 'Wider panel', icon: p.full ? 'chevron-right' : 'maximize', run: () => A['wk-wide']() },
    { label: 'Show in conversation', icon: 'message', run: () => { const m = convById(a.conv)?.messages.find(x => (x.artifacts || []).some(r => r.id === a.id)); document.getElementById('msg-' + m?.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }].filter(Boolean);
};
/* Rename a file the assistant made from the panel's title: the name shown in the answer card and the panel (versions
   are untouched). Enter or leaving the field applies at once (Undo); an empty or unchanged name just closes. Idempotent. */
A['wk-ren'] = el => { const p = panelState(), a = art(el.dataset.id); if (!p || !a || p.art !== a.id) return; Object.assign(p, { ren: true, renVal: a.title }); refresh(); };
A['wk-ren-cancel'] = () => { const p = panelState(); if (!p?.ren) return; p.ren = false; refresh(); };
A['wk-ren-done'] = el => {
  const p = panelState(), a = art(el.dataset.id); if (!p?.ren || !a) return;
  const v = el.value.trim(); p.ren = false;
  if (!v || v === a.title) { refresh(); return; }
  const before = a.title; a.title = v; refresh();
  toast(`Renamed to “${v}”`, { action: { label: 'Undo', run: () => { a.title = before; refresh(); } } });
};
/** Restoring is reversible (it adds a version; nothing is overwritten): act at once, Undo removes the new version. */
A['wk-restore'] = el => {
  const p = panelState(); const a = p && art(p.art); if (!a) return; const from = revOf(a, el.dataset.rev);
  const r = addRev(a, { ...(from.sheets ? { sheets: clone(from.sheets) } : { html: from.html }), by: 'you', summary: `Restored version ${from.n}` });
  Object.assign(p, { rev: r.n, tab: 'preview', cell: null }); refresh();
  toast(`Restored version ${from.n} as version ${r.n}`, { action: { label: 'Undo', run: () => { if (latest(a) === r) { a.revs.pop(); const q = panelState(); if (q?.art === a.id) q.rev = latest(a).n; refresh(); } } } });
};
/* Ask for changes: the thread composer (with its "Editing …" chip) is the one place to type; suggestions send at once. */
A['wk-ctx-off'] = () => { const p = panelState(); if (p) { p.ctxOff = true; refresh(); C().focusComposer(); } };
A['wk-ask-quick'] = el => {
  const p = panelState(); const a = p && art(p.art); if (!a) return;
  if (C().busy()) { toast('Wait for the current answer to finish.', { tone: 'accent' }); return; }
  const conv = convById(a.conv); if (conv) C().ask(conv, el.dataset.q, [], { edit: a.id });
};
/* Edit in place (documents) */
A['wk-edit'] = () => { const p = panelState(); if (!p) return; Object.assign(p, { edit: true, tab: 'preview', draft: null, saveTried: false }); refresh(); requestAnimationFrame(() => $('#wk-editor')?.focus()); };
A['wk-edit-input'] = el => { const p = panelState(); if (!p) return; p.draft = el.innerHTML; p.saveTried = false; const dirty = p.draft !== revOf(art(p.art), p.rev).html; const s = $('#wk-edit-state'); if (s) { s.className = 'grow wk-edit-state'; s.removeAttribute('role'); s.textContent = dirty ? 'Unsaved changes' : 'No changes yet'; } };
A['wk-edit-cancel'] = () => { if (leaveEdit()) refresh(); };
A['wk-edit-save'] = () => {
  const p = panelState(); if (!p) return; const a = art(p.art); const html = $('#wk-editor')?.innerHTML ?? p.draft;
  if (html == null || html === revOf(a, p.rev).html) { p.draft = html; p.saveTried = true; refresh(); requestAnimationFrame(() => $('#wk-editor')?.focus()); return; }
  const r = addRev(a, { html, by: 'you', summary: 'Edited by you' });
  Object.assign(p, { edit: false, draft: null, saveTried: false, rev: r.n, tab: 'changes' }); refresh();
  toast(`Saved as version ${r.n}`, { action: { label: 'Undo', run: () => { if (latest(a) === r) { a.revs.pop(); p.rev = latest(a).n; p.tab = 'preview'; refresh(); } } } });
};
document.addEventListener('mousedown', e => {
  const b = e.target.closest?.('[data-wk-cmd]'); if (!b) return; e.preventDefault();
  const [cmd, arg] = b.dataset.wkCmd.split(':'); document.execCommand(cmd, false, arg ? `<${arg}>` : null);
  const ed = $('#wk-editor'); if (ed) A['wk-edit-input'](ed);
});
document.addEventListener('keydown', e => { const b = e.target.closest?.('[data-wk-cmd]'); if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); } });

/* Save to knowledge: publish a version into a shared collection you can edit (My files already holds its copy). */
const pubKbs = () => visibleKbs().filter(k => canEditKb(k) && !k.personal);
/** Default target: where it was saved before, else the collection its sources came from, else the first one you can edit. */
A['wk-publish'] = el => {
  const a = art(el.dataset.id); const kbs = pubKbs(); if (!a || !kbs.length) return;
  const ok = id => kbs.some(k => k.id === id) && id;
  const fromSources = (a.sources || []).map(id => docById(id)?.kb).find(ok);
  S.ui.wkPub = { id: a.id, kb: ok(el.dataset.kb) || ok(a.published[0]?.kb) || fromSources || kbs[0].id, name: a.published[0] ? docById(a.published[0].doc)?.name || a.file : `${a.title}.${a.type}`, touched: false, busy: false };
  openModal('wk-publish');
};
M['wk-publish'] = () => {
  const f = ui('wkPub'); const a = art(f.id); const l = latest(a); const kbs = pubKbs(); const kb = kbById(f.kb); const existing = a.published.find(x => x.kb === f.kb);
  const dis = f.busy ? 'disabled' : '', err = f.touched && !f.name.trim() ? 'Enter a document name.' : '';
  const [whoIcon, who] = kb?.general === 'workspace' ? ['building', `All members of ${curWs().name} can find and cite it.`] : ['users', `People with access to ${kb?.name} can find and cite it.`];
  const file = `<div class="chat-ctx">${fileIcon(a.type)}<div class="grow"><div class="chat-ctx__title truncate" translate="no">${esc(a.title)}</div><div class="t-xs muted truncate">Version ${l.n} · ${FMT[a.type] || a.type.toUpperCase()} · ${fmtSize(l.size)}</div></div></div>`;
  return { title: existing ? 'Update saved copy' : 'Save to knowledge', icon: existing ? 'refresh' : 'book',
    desc: existing ? `Replace version ${existing.rev} in ${esc(kb.name)} with version ${l.n}.` : 'Turn this file into a document people can find, read and ask about.',
    body: file
      + field({ id: 'wk-pub-kb', label: 'Collection', desc: `<span class="wk-pub__who">${ic(whoIcon, 'i-xs')}<span>${esc(who)}</span></span>`, control: select({ id: 'wk-pub-kb', bind: 'wkPub.kb', value: f.kb, change: 'wk-pub-kb', options: kbs.map(k => [k.id, k.name]), attrs: dis }) })
      + field({ id: 'wk-pub-name', label: 'Document name', error: err, control: input({ id: 'wk-pub-name', bind: 'wkPub.name', value: f.name, onEnter: 'wk-pub-save', invalid: !!err, attrs: `maxlength="120" data-live ${dis}` }) }),
    foot: btn('Cancel', { v: 'ghost', act: 'close-modal', disabled: f.busy }) + btn(existing ? `Update to version ${l.n}` : 'Save to knowledge', { v: 'primary', icon: existing ? 'refresh' : 'book', act: 'wk-pub-save', loading: f.busy }) };
};
A['wk-pub-kb'] = () => refreshLayer();
A['wk-pub-save'] = async () => {
  const f = ui('wkPub'); if (f.busy) return; const a = art(f.id); const l = latest(a); const kb = kbById(f.kb); const name = f.name.trim();
  f.touched = true;
  if (!name) { refreshLayer(); $('#wk-pub-name')?.focus(); return; }
  f.busy = true; S.modal.props.guard = true; refreshLayer(); await sleep(800);
  const ex = a.published.find(x => x.kb === f.kb); let doc = ex && docById(ex.doc);
  if (doc) Object.assign(doc, { status: 'processing', updated: Date.now(), name });
  else { doc = mkDoc(f.kb, uid('d-pub'), name, { addedBy: me().name, updated: Date.now(), status: 'processing', size: l.size, pages: 2 }); D.docs.push(doc); }
  if (ex) Object.assign(ex, { rev: l.n, at: Date.now() }); else a.published.push({ kb: f.kb, rev: l.n, at: Date.now(), doc: doc.id });
  D.audit.unshift({ id: uid('ev'), at: Date.now(), actor: me().id, action: ex ? 'Updated a saved file' : 'Saved a file from chat', type: 'Knowledge', target: `${name} → ${kb.name}`, outcome: 'success', ip: '10.4.12.30', device: 'Chrome on macOS' });
  closeModal(); refresh();
  toast(ex ? `Updated in ${kb.name}` : `Saved to ${kb.name}`, { action: { label: 'Open', run: () => go('/doc/' + doc.id) } });
  setTimeout(() => { doc.status = 'ready'; persist(); }, 3500);
};

/* ═══════════════ Attachments ═══════════════ */
const BLOCKED = /\.(mp4|mov|avi|mkv|exe|dmg|iso|app|msi)$/i;
const MAX = 5, MAXB = 100 * 1048576;
/** File card (`.file-card`): one small box per attached file — on top the document itself (`X.res.media`: its cover, the
    first page, slide, sheet or picture, made when the content arrives; the type tile until then), under it the name (the
    full name in its tooltip) and one muted line (the state while it isn't ready, else the type · the collection of a
    reference or the size); × in the corner while it can be removed (`x`); selecting it opens the document preview once
    the file is stored (`doc`). Shared by Ask's composer, the job composer, sent messages and a run's request. */
function fileCard({ name, type, doc, meta = '', state = '', busy, pct = 0, bad, err, locked, ref, draft, x = '', tip = '', sample }) {
  const t = type || name.split('.').pop().toLowerCase();
  const shown = name.toLowerCase().endsWith('.' + t) ? bareName(name) : name;
  const open = doc && !locked && !busy && !err;
  const d = doc && docById(doc);
  const tile = (tone, icon) => `<div class="${cx('doc-thumb doc-thumb--blank', tone && 'doc-thumb--' + tone)}" aria-hidden="true">${icon}</div>`;
  const media = err ? tile('danger', ic('alert-circle', 'file-card__warn')) : locked ? tile('', ic('lock')) : d && !busy ? X.res.media(d) : sample ? `<div class="doc-thumb doc-thumb--page" aria-hidden="true"><div class="doc-cover__paper"><img class="doc-cover__img" src="assets/samples/${X.samples.byId(sample).source.doc}.webp" alt=""></div></div>` : tile('', fileIcon(t, 'lg'));
  const lead = busy === 'prep' ? spinner('sm') : bad ? ic('alert', 'i-xs file-card__warn') : '';
  const line = state ? `<span class="truncate">${esc(state)}</span>` : `<span class="truncate" translate="no">${esc([t.toUpperCase().slice(0, 4), meta].filter(Boolean).join(' · '))}</span>`;
  const cls = cx('file-card', open && 'is-open', busy && 'is-busy', bad && 'is-bad', err && 'is-err', locked && 'is-locked', ref && 'is-ref', draft && 'is-draft');
  return `<div class="${cls}" role="group" aria-label="${esc([name, meta, state].filter(Boolean).join(', '))}" ${tip ? `data-tip="${esc(tip)}"` : ''}><div class="file-card__media">${media}</div><span class="file-card__body"><span class="file-card__name truncate" translate="no">${esc(shown)}</span><span class="file-card__meta num">${lead}${line}</span></span>${open ? `<button type="button" class="file-card__open" data-act="doc-preview" data-id="${esc(doc)}" aria-label="Open ${esc(name)}"></button>` : ''}${x}${busy === 'upload' ? `<span class="file-card__bar" style="width:${pct}%"></span>` : ''}</div>`;
}
/** An attachment as its card. f.proj: a project document pre-attached to a new chat in the project (its × leaves it out of this chat only). */
function chipHtml(f, i, inComposer) {
  const doc = f.doc && docById(f.doc); const locked = f.kind === 'ref' && doc && !C().canDoc(doc);
  const x = !inComposer || !(f.ready || f.error) ? ''
    : f.proj ? `<button type="button" class="file-card__x" data-act="wk-unref" data-doc="${esc(f.doc)}" aria-label="Leave ${esc(f.name)} out of this chat" data-tip="Leave out of this chat">${ic('x', 'i-xs')}</button>`
    : `<button type="button" class="file-card__x" data-act="wk-unattach" data-i="${i}" aria-label="Remove ${esc(f.name)}" data-tip="Remove">${ic('x', 'i-xs')}</button>`;
  if (f.error) return fileCard({ name: f.name, type: f.type, err: true, state: 'Can’t attach', x, tip: f.error });
  const uploading = f.progress != null && f.progress < 100;
  const state = uploading ? `Uploading ${Math.round(f.progress)}%` : !f.ready && inComposer ? 'Reading…' : '';
  const size = f.size || doc?.size;
  const meta = f.sample ? inLang('Sample', 'Mẫu') : f.proj ? 'Project' : f.kind === 'ref' ? (locked ? 'No access' : kbById(doc?.kb)?.name || 'Knowledge') : size ? fmtSize(size) : '';
  return fileCard({ name: f.name, type: f.type, doc: f.ready || !inComposer ? doc?.id : null, meta, state, busy: uploading ? 'upload' : state ? 'prep' : null, pct: f.progress, locked, ref: f.kind === 'ref', x, tip: f.name, sample: f.sample });
}
function paintFiles(key) {
  if (C().composerKey() !== key) return;
  const box = $('#chat-files'); if (!box) return;
  box.innerHTML = C().composerFiles(key); box.hidden = !box.innerHTML;
}
/** Takes a quick start's sample document off a composer: the person's own files, or another mode, take its place. The
    request that came with it, if untouched, is said for their file instead (`own`), or cleared. */
function dropSample(c, own = false) {
  const s = c.files.find(f => f.sample); if (!s) return;
  c.files = c.files.filter(f => !f.sample);
  if (c.draft === s.prompt) c.draft = own ? s.own : '';
}
async function addFiles(list, key = C().composerKey()) {
  const c = C().composer(key); const fresh = [];
  if (list.length) dropSample(c, true);
  for (const raw of list) {
    if (c.files.length >= MAX) { toast(`You can add up to ${MAX} files to one message.`, { tone: 'accent' }); break; }
    const name = raw.name, type = name.split('.').pop().toLowerCase();
    const f = { name, type, kind: 'upload', ready: false, progress: 0, size: raw.size || 120e3 };
    if (BLOCKED.test(name)) { f.error = 'Video and app files can’t be attached'; f.progress = null; }
    else if (f.size > MAXB) { f.error = 'Larger than 100 MB'; f.progress = null; }
    else fresh.push(f);
    c.files.push(f);
  }
  refresh();
  await Promise.all(fresh.map(async f => {
    for (let p = 0; p < 100; p += 18 + Math.random() * 20) { f.progress = p; paintFiles(key); await sleep(140); }
    f.progress = null; paintFiles(key); await sleep(400);
    f.ready = true;
    const mine = C().mineKb();
    const ex = D.docs.find(d => d.kb === mine && d.name === f.name);
    if (ex) f.doc = ex.id;
    else { const d = mkDoc(mine, uid('d-me'), f.name, { addedBy: 'You', updated: Date.now(), pages: 4, size: f.size, status: ['png', 'jpg', 'jpeg', 'gif'].includes(f.type) ? 'unsupported' : 'ready' }); D.docs.push(d); f.doc = d.id; }
  }));
  if (fresh.length) { refresh(); C().focusComposer(); toast(fresh.length > 1 ? `Added ${fresh.length} files to My files` : `Added ${fresh[0].name} to My files`); }
}
A['wk-unattach'] = el => { const c = C().composer(C().composerKey()); if (c.files[+el.dataset.i]?.sample) dropSample(c); else c.files.splice(+el.dataset.i, 1); refresh(); C().focusComposer(); };
A['wk-unref'] = el => { const c = C().composer(C().composerKey()); if (!c.off.includes(el.dataset.doc)) c.off.push(el.dataset.doc); refresh(); C().focusComposer(); };
A['wk-file-picked'] = el => { const fs = [...el.files].map(f => ({ name: f.name, size: f.size })); el.value = ''; if (fs.length) addFiles(fs); };
MENUS['wk-attach'] = () => [
  { section: 'Add to this message' },
  { label: 'Upload from computer…', icon: 'upload', meta: 'To My files', run: () => $('#wk-file-in')?.click() },
  { label: 'Add from knowledge…', icon: 'book', meta: 'Read in place', run: () => openPicker() },
];
/* Drag and drop onto the chat */
document.addEventListener('dragover', e => {
  const zone = e.target.closest?.('.chat-drop'); if (!zone || !e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  if (!zone.querySelector('.wk-drop')) zone.insertAdjacentHTML('beforeend', `<div class="wk-drop" aria-hidden="true">${ic('upload', 'i-lg')}<span class="medium">Drop files to attach</span><span class="t-xs muted">PDF, Office, text and CSV · up to 100 MB</span></div>`);
});
document.addEventListener('dragleave', e => { const zone = e.target.closest?.('.chat-drop'); if (zone && !zone.contains(e.relatedTarget)) zone.querySelector('.wk-drop')?.remove(); });
document.addEventListener('drop', e => {
  const zone = e.target.closest?.('.chat-drop'); $$('.wk-drop').forEach(x => x.remove()); if (!zone) return;
  e.preventDefault(); const fs = [...(e.dataTransfer?.files || [])].map(f => ({ name: f.name, size: f.size })); if (fs.length) addFiles(fs, zone.dataset.drop);
});

/* Add from knowledge: reference documents instead of re-uploading — to this message or (wkPick.project) to a project.
   One scrollable option list grouped by collection; long groups show the newest few until expanded or searched. */
const PICK_FEW = 5;
function openPicker() { S.ui.wkPick = { q: '', sel: {}, more: {} }; openModal('wk-pick'); }
M['wk-pick'] = () => {
  const p = ui('wkPick', { q: '', sel: {}, more: {} }); p.more ??= {}; const q = p.q.trim().toLowerCase(), toks = tokens(p.q);
  const proj = p.project && X.projects?.byId(p.project), c = proj ? null : C().composer(C().composerKey());
  const have = proj ? X.projects.docIds(proj.id) : c.files.map(f => f.doc);
  const room = proj ? X.projects.room(proj.id) : MAX - c.files.length; const n = Object.values(p.sel).filter(Boolean).length;
  // A project keeps only documents people can open (published and readable), the same rule addDocs applies.
  const addable = d => proj ? canOpenRes(d) : C().canDoc(d);
  const docs = D.docs.filter(d => !d.archived && d.status !== 'unsupported' && addable(d) && !have.includes(d.id) && (!q || d.name.toLowerCase().includes(q))).sort((a, b) => b.updated - a.updated);
  const groups = visibleKbs().filter(canReadKb).map(k => [k, docs.filter(d => d.kb === k.id)]).filter(([, l]) => l.length);
  const row = d => checkbox({ checked: !!p.sel[d.id], act: 'wk-pick-t', data: { id: d.id }, disabled: !p.sel[d.id] && n >= room, label: `${fileIcon(d.type, 'sm')}<span class="grow truncate">${q ? markTokens(d.name, toks) : esc(d.name)}</span><span class="t-xs muted none">${rel(d.updated)}</span>` });
  const group = ([k, l]) => {
    const all = q || p.more[k.id] || l.length <= PICK_FEW + 1, shown = all ? l : l.slice(0, PICK_FEW);
    return `<div class="wk-pick__kb" role="presentation">${esc(k.name)}<span class="num">${fmtNum(l.length)}</span></div>${shown.map(row).join('')}${all ? '' : `<button type="button" class="wk-pick__more" data-act="wk-pick-more" data-kb="${esc(k.id)}">${ic('chevron-down', 'i-sm')}<span>Show ${fmtNum(l.length - PICK_FEW)} more</span></button>`}`;
  };
  const empty = q
    ? emptyState({ icon: 'search', title: 'No documents match', desc: 'Try another word, or clear the search to browse by collection.', actions: btn('Clear search', { v: 'ghost', size: 'sm', act: 'wk-pick-clear' }), compact: true })
    : emptyState({ icon: 'check-circle', title: 'Nothing left to add', desc: 'Every document you can access is already here.', compact: true });
  const body = `<div class="wk-pick">${searchField({ id: 'wk-pick-q', bind: 'wkPick.q', live: true, size: 'md', full: true, autofocus: true, placeholder: 'Search documents you can access', label: 'Search documents' })}
    ${groups.length ? `<div class="option-list wk-pick__list" role="group" aria-label="Documents">${groups.map(group).join('')}</div>` : empty}</div>`;
  const left = Math.max(0, room - n);
  const footStart = p.tried && !n ? `<span class="field-error" role="alert">${ic('alert-circle')}<span>Select at least one document.</span></span>`
    : room <= 0 ? `<span class="muted">${proj ? `This project already has ${X.projects.max} documents.` : `This message already has ${MAX} files.`}</span>`
    : `<span class="muted">${n ? `${n} selected · ${left ? `you can add ${left} more` : 'that’s the limit'}` : `You can add ${room} more`}</span>`;
  return { size: 'lg', icon: 'book', title: proj ? `Add documents to ${proj.name}` : 'Add from knowledge',
    desc: proj ? 'New chats in this project start with these. Nothing is copied; access rules still apply.' : 'The assistant reads these where they are. Nothing is copied; access rules still apply.', body, footStart,
    foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn(n ? `Add ${plural(n, 'document')}` : 'Add documents', { v: 'primary', icon: 'plus', act: 'wk-pick-add' }) };
};
A['wk-pick-more'] = el => { ui('wkPick').more[el.dataset.kb] = true; refreshLayer(); };
A['wk-pick-clear'] = () => { ui('wkPick').q = ''; refreshLayer(); $('#wk-pick-q')?.focus(); };
A['wk-pick-t'] = (el, e) => { e?.stopPropagation(); const p = ui('wkPick'); p.sel[el.dataset.id] = !p.sel[el.dataset.id]; p.tried = false; refreshLayer(); };
A['wk-pick-add'] = () => {
  const p = ui('wkPick'), ids = Object.entries(p.sel).filter(([, v]) => v).map(([id]) => id);
  if (!ids.length) { p.tried = true; refreshLayer(); $('.wk-pick__list input:not(:disabled)')?.focus(); return; }
  if (p.project) { const n = X.projects?.addDocs(p.project, ids) || 0; closeModal(); refresh(); if (n) toast(`Added ${plural(n, 'document')} to the project. New chats here start with them.`); return; }
  const c = C().composer(C().composerKey());
  if (ids.length) dropSample(c, true);
  ids.forEach(id => { const d = docById(id); if (d && c.files.length < MAX && !c.files.some(f => f.doc === id)) c.files.push({ name: d.name, type: d.type, kind: 'ref', doc: id, ready: true }); });
  closeModal(); refresh(); C().focusComposer();
};

X.chatFiles = { addFiles, dropSample, plan, afterStream, migrate, cards, panel, chip: chipHtml, fileCard, after, leaveEdit, openFile, editTarget, ctxChip, quickAsks, openPicker };
})();

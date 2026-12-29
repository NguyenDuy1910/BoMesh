/* A report's page layout (design/02): the standard layout, or the layout read from a department's sample .docx. Chosen in
   New chat's Report composer (features/chat-modes.js: the Add menu's *Use my department's sample layout…*, then one chip)
   and, afterwards, from the report's Layout panel (features/work-report.js). The web client reads the file in the browser
   (apps/web modules/work/docx-layout.ts): nothing is uploaded and the sample is not a source. The prototype can't read
   Word files, so a .docx shows the department sample from the design; a .doc, a file over 20 MB or another type shows its
   real failure. One block per `key` (state at
   S.ui.reportLayout[key]).
   Rules shown here, owned by the reader: what can't be read keeps the standard value and is named; a value outside what
   the report offers (Times New Roman or Arial, size 12–14, spacing 1–2, margins 1–5 cm) shows the file's value and the
   one used; a fixed header text is never copied — the student chooses chapter name, report title or no header; a failed
   read keeps the previous layout; going back to Standard restores the standard layout and keeps the read result. */
(() => {
  'use strict';

  const MAX_BYTES = 20 * 1024 * 1024;
  const STANDARD = { font: 'Times New Roman', size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3, right: 2, page_number: 'bottom-center', header: 'chapter' };
  const FONTS = ['Times New Roman', 'Arial'];
  const LIMITS = { size: [12, 14], line: [1, 2], top: [1, 5], bottom: [1, 5], left: [1, 5], right: [1, 5] };
  /** What the prototype reads from any .docx: the department sample in the design. */
  const DESIGN_SAMPLE = { font: 'Times New Roman', size: 13, line: 1.2, top: 3, bottom: 3.5, left: 3.5, right: 2, pageNumber: 'bottom-right', header: { kind: 'none' } };
  const POSITION = { 'bottom-center': 'centred, bottom of the page', 'bottom-right': 'right, bottom of the page', 'top-center': 'centred, top of the page', 'top-right': 'right, top of the page' };
  const FIELD = { font: 'font', size: 'font size', line: 'line spacing', top: 'top margin', bottom: 'bottom margin', left: 'left margin', right: 'right margin', page_number: 'page number' };
  const FAILED = {
    legacy: ['This is a .doc or a password-protected file', 'In Word, save it as a .docx without a password, then choose it again.'],
    'not-docx': ['This file isn’t a Word document, or it’s damaged', 'Choose another .docx file.'],
    'too-large': ['This file is over 20 MB', 'Choose a smaller sample. Only its layout is needed.'],
    'no-text': ['This file has no paragraphs to read a layout from', 'Choose a sample that contains paragraphs.'],
  };

  const st = (key, init) => { const all = ui('reportLayout', {}); return (all[key] ||= { mode: 'standard', phase: 'idle', file: '', sample: null, error: null, header: STANDARD.header, seq: 0, ...init }); };
  const cm = n => `${fmtNum(n)} cm`;
  const value = (field, v) => (field === 'page_number' ? POSITION[v] : ['top', 'bottom', 'left', 'right'].includes(field) ? cm(v) : typeof v === 'number' ? fmtNum(v) : v);

  /** The report layout a sample gives, and what it says about values not taken as read (the web reader's layoutFromSample). */
  function fromSample(s) {
    const layout = { ...STANDARD }, notes = [];
    const font = s.font && FONTS.find(f => f.toLowerCase() === s.font.toLowerCase());
    const read = { font: font || s.font, size: s.size, line: s.line, top: s.top, bottom: s.bottom, left: s.left, right: s.right, page_number: s.pageNumber };
    for (const [field, v] of Object.entries(read)) {
      const used = v == null ? null : field === 'font' ? font || null : LIMITS[field] ? Math.min(LIMITS[field][1], Math.max(LIMITS[field][0], v)) : v;
      if (used != null) layout[field] = used;
      if (used == null || used !== v) notes.push({ field, read: v ?? null, used: layout[field] });
    }
    if (s.header.kind !== 'text') layout.header = s.header.kind;
    return { layout, notes, headerText: s.header.kind === 'text' ? s.header.text : null };
  }

  /** The values read from the file as short labels, each marked when the report doesn't offer it. */
  function valueLabels(s, notes) {
    const tone = (...fields) => (notes.some(n => fields.includes(n.field) && n.read != null) ? 'warning' : 'default');
    const sides = (a, b, first, second) => (a != null && b != null ? `${first} margin ${cm(a)}, ${second.toLowerCase()} ${cm(b)}` : a != null ? `${first} margin ${cm(a)}` : b != null ? `${second} margin ${cm(b)}` : '');
    return [
      [[s.font, s.size && fmtNum(s.size)].filter(Boolean).join(' '), tone('font', 'size')],
      [s.line != null ? `Line spacing ${fmtNum(s.line)}` : '', tone('line')],
      [sides(s.left, s.right, 'Left', 'Right'), tone('left', 'right')],
      [sides(s.top, s.bottom, 'Top', 'Bottom'), tone('top', 'bottom')],
      [s.pageNumber ? `Page number: ${POSITION[s.pageNumber]}` : '', 'default'],
      [{ none: 'No header', chapter: 'Header: chapter name' }[s.header.kind] || '', 'default'],
    ].filter(([label]) => label);
  }
  /** One chip per value read from the file; a value the report doesn't offer is marked. */
  const chips = (s, notes) => `<div class="row gap-6 wrap">${valueLabels(s, notes).map(([l, t]) => chip(l, { tone: t, variant: t === 'default' ? 'outline' : 'soft' })).join('')}</div>`;
  /** What couldn't be taken as read, one sentence each. */
  const noteLines = notes => notes.map(n => (n.read == null ? `Couldn’t read the ${FIELD[n.field]}; using ${value(n.field, n.used)}.` : `In the file, the ${FIELD[n.field]} is ${value(n.field, n.read)}; the report uses ${value(n.field, n.used)}.`));

  function panel(key, s) {
    const pick = (label, v = 'ghost') => btn(label, { size: 'sm', v, icon: v === 'ghost' ? '' : 'upload', act: 'rl-pick', data: { key } });
    const input = `<input type="file" id="rl-file-${key}" class="sr-only" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" data-change="rl-file" data-key="${key}" tabindex="-1" aria-hidden="true">`;
    const note = `<p class="t-xs muted">${esc('Only the layout is read. The sample isn’t a source for the report.')}</p>`;
    let body;
    if (s.phase === 'reading') {
      body = `<div class="row gap-8" role="status">${spinner('sm')}<span class="grow truncate">${esc(`Reading ${s.file}…`)}</span></div>`;
    } else if (s.error) {
      const [title, next] = FAILED[s.error];
      const kept = s.sample ? `The layout read from ${s.sample.file} is kept.` : 'The standard layout is used.';
      body = alertBox('danger', title, `<span>${esc(next)}</span> <span>${esc(kept)}</span>`, pick('Choose another file', 'secondary'));
    } else if (s.sample) {
      const { notes, headerText } = fromSample(s.sample.read);
      const lines = noteLines(notes);
      const header = headerText == null ? '' : `<div class="stack gap-6"><p class="t-sm">${esc('The header has fixed text, which isn’t copied:')} <span class="medium" translate="no">“${esc(headerText)}”</span></p>
        <div class="field"><span class="label">${esc('What the header shows')}</span>${seg({ value: s.header, act: 'rl-header', data: { key }, label: 'What the header shows', options: [['chapter', 'Chapter name'], ['title', 'Report title'], ['none', 'No header']] })}</div></div>`;
      body = `<div class="stack gap-8" role="status"><div class="row gap-8">${ic('check', 'i-sm')}<span class="grow truncate medium">${esc(`Read ${s.sample.file}`)}</span>${pick('Choose another file')}</div>
        ${chips(s.sample.read, notes)}
        ${lines.length ? `<ul class="rl-notes t-sm">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}</div>${header}`;
    } else {
      body = `<div class="row gap-8 wrap"><span class="grow t-sm">${esc('Choose the department’s Word file. .docx, up to 20 MB.')}</span>${pick('Choose Word file', 'secondary')}</div>`;
    }
    return `<div class="rl-panel stack gap-8">${body}${note}${input}</div>`;
  }

  /** The Layout choice (New chat's Report options, the design system page): Standard, or From a department sample… with
      what was read from the file. `init` sets an example's state. */
  function html(key, init) {
    const s = st(key, init), label = inLang('Layout', 'Định dạng trình bày');
    const options = [['standard', inLang('Standard', 'Mẫu chuẩn')], ['sample', 'From a department sample…']];
    return `<div class="cm-opt rl" role="group" aria-label="${esc(label)}" data-key="${key}"><span class="cm-opt__label">${esc(label)}</span>${seg({ value: s.mode, act: 'rl-mode', data: { key }, label, full: true, options })}
      ${s.mode === 'sample' ? panel(key, s) : `<p class="cm-opt__note">${esc('Times New Roman 13, line spacing 1.5, left margin 3 cm, page number centred.')}</p>`}</div>`;
  }
  /** The reader alone, for a report that already exists (its Layout panel): choose the file, see what was read. */
  const reader = key => panel(key, st(key, { mode: 'sample' }));

  /** Who uses the layout read under a key (a report applies it as soon as it is read or its header choice changes). */
  const heard = new Map();
  const tell = key => heard.get(key)?.(layoutOf(key));
  /** Choosing the sample shows its panel (Choose Word file); moving through the choices never opens a file dialog. */
  A['rl-mode'] = el => { st(el.dataset.key).mode = el.dataset.value; refresh(); };
  A['rl-pick'] = el => $(`#rl-file-${el.dataset.key}`)?.click();
  A['rl-header'] = el => { st(el.dataset.key).header = el.dataset.value; tell(el.dataset.key); refresh(); };
  /** Picking again replaces the first read; a slower earlier read never overwrites a newer one. */
  A['rl-file'] = async el => {
    const key = el.dataset.key, file = el.files?.[0]; el.value = '';
    if (!file) return;
    const s = st(key), mine = ++s.seq;
    s.phase = 'reading'; s.file = file.name; s.error = null; refresh();
    await sleep(900);
    if (mine !== s.seq) return;
    s.phase = 'idle';
    const error = /\.doc$/i.test(file.name) ? 'legacy' : !/\.docx$/i.test(file.name) ? 'not-docx' : file.size > MAX_BYTES ? 'too-large' : null;
    if (error) s.error = error;
    else { s.sample = { file: file.name, read: DESIGN_SAMPLE }; s.header = STANDARD.header; tell(key); }
    refresh();
  };

  /** Fixed states for review (design system page). */
  const PARTLY = { font: 'Calibri', size: 11, line: null, top: 2, bottom: 2, left: 2.5, right: 1.5, pageNumber: null, header: { kind: 'text', text: 'TRƯỜNG ĐẠI HỌC CÔNG NGHỆ KỸ THUẬT TP.HCM' } };
  const EXAMPLES = {
    reading: { mode: 'sample', phase: 'reading', file: 'Mau bao cao mon hoc.docx' },
    partly: { mode: 'sample', sample: { file: 'Mau bao cao khoa Dien.docx', read: PARTLY } },
    failed: { mode: 'sample', error: 'legacy', sample: { file: 'Mau bao cao mon hoc.docx', read: DESIGN_SAMPLE } },
  };
  /** The sample read under a key as the composer's chip shows it: null while the standard layout is in use (nothing was
      asked for); else `{ file, phase, error: [title, next] | null, values, notes, headerText, header }` — values and
      notes only once a file was read. */
  function describe(key) {
    const s = ui('reportLayout', {})[key]; if (!s || s.mode !== 'sample' || (s.phase !== 'reading' && !s.error && !s.sample)) return null;
    const out = { file: s.phase === 'reading' ? s.file : s.error ? s.file : s.sample.file, phase: s.phase, error: s.error ? FAILED[s.error] : null, header: s.header };
    if (!s.error && s.sample && s.phase !== 'reading') {
      const { notes, headerText } = fromSample(s.sample.read);
      Object.assign(out, { values: valueLabels(s.sample.read, notes).map(([l]) => l), notes: noteLines(notes), headerText });
    }
    return out;
  }
  /** Choose the department's file from the composer: the sample is wanted, so a read result shows (the `rl-file-<key>`
      input is the caller's). */
  const pick = key => { st(key).mode = 'sample'; $(`#rl-file-${key}`)?.click(); };
  /** The layout a report is made with: the standard one, or what was read from the sample. The header follows the file
      unless it holds fixed text, which is never copied: then it is what the student chose. */
  function layoutOf(key) {
    const s = st(key); if (s.mode !== 'sample' || !s.sample) return { ...STANDARD };
    const { layout, headerText } = fromSample(s.sample.read);
    return { ...layout, header: headerText == null ? layout.header : s.header, from: s.sample.file };
  }
  X.reportLayout = {
    html, reader, value: layoutOf, describe, pick, STANDARD, FONTS, LIMITS, POSITION,
    example: name => html(`ex-${name}`, EXAMPLES[name]),
    listen: (key, fn) => heard.set(key, fn),
    reset: key => { delete ui('reportLayout', {})[key]; },
  };
})();

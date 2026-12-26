/* Work — artifacts made with AI workflows (study guides, quizzes, reviews,
   drafts). This file is the kind-agnostic engine: the Work list, the
   "new work" flow (what → from which materials → options → generate), the
   item page shell (title, meta, status, more menu, generating state) and the
   shared citation drawer. Each kind registers its behaviour in WORK_KINDS
   (features/work-learning.js: quiz, guide · features/work-research.js:
   review, draft). Helpers other modules use live on X.work. */
(() => {
  'use strict';

  /* Drafts used to say "ready" while waiting for a reviewer; that state is "in_review" now. */
  const works = () => { const list = (D.works ??= []); list.forEach(w => { if (w.kind === 'draft' && w.status === 'ready') w.status = 'in_review'; }); return list; };
  const workById = id => works().find(w => w.id === id);
  /** A kind may hand one of its items to a variant with its own page (a draft whose text is a report:
      features/work-report.js). Asked by kind name alone, the kind itself answers. */
  const kindOf = w => { const k = WORK_KINDS[w?.kind || w]; return (w && typeof w === 'object' && k?.variant?.(w)) || k || { label: 'Work', icon: 'sparkles', noun: 'work' }; };
  /** A kind's run words (making, writing, wrote, made): text, or the text for one item (a report's outline vs its writing). */
  const said = (w, key) => { const v = kindOf(w)[key]; return typeof v === 'function' ? v(w) : v; };
  const KIND_TONE = { quiz: 'accent', guide: 'success', review: 'warning', draft: 'accent' };
  /* The tone behind a Work card's page (tokens.css `--tone-<name>-bg`): the kind's, unless the kind names one for the item
     (a report's type, a quiz's format) — the same tones its template tile wears on New chat. */
  const KIND_LOOK = { quiz: 'amber', guide: 'green', review: 'teal', draft: 'blue' };
  /* "ready" (generated, nothing to do) carries no chip; drafts move draft → in review → changes requested | approved. */
  STATUS.work = { generating: ['accent', 'Generating', 'soft', 1], failed: ['danger', 'Not created'], draft: ['default', 'Draft'], in_review: ['accent', 'In review'], changes: ['warning', 'Changes requested'], approved: ['success', 'Approved', 'tertiary'], published: ['accent', 'Published'] };
  /** Can the viewer still open this source? A work item keeps its sources; one the viewer lost access to is never named. */
  const readable = id => { const d = docById(id); return !!d && !d.archived && canReadKb(kbById(d.kb)); };
  /** A title made from the sources' names is rebuilt from the readable ones once the viewer loses one (a title they typed
      themselves stays as typed). */
  function shownTitle(w) {
    if (!w.autoTitle || (w.sources || []).every(readable)) return w.title;
    const k = kindOf(w), sources = w.sources.filter(readable);
    try { return (sources.length && k?.title?.({ workflow: w.workflow, space: w.space, sources, options: w.options || {} })) || k?.label || 'Work'; } catch (_) { return k?.label || 'Work'; }
  }

  function audit(action, target) {
    D.audit?.unshift({ id: uid('ev'), at: Date.now(), actor: me().id, action, type: 'Work', target, outcome: 'success', ip: '10.4.12.30', device: 'Chrome on macOS' });
  }

  /* ═══════════════ Permissions ═══════════════ */
  const isOwner = w => w.owner === me().id;
  /** Own work; space-shared work where I'm a member — staff-only workflows (quizzes) reach students once published. */
  function canSee(w) {
    if (!w) return false;
    if (isOwner(w)) return true;
    if (w.status === 'generating' || w.visibility !== 'space') return false;
    const sp = spaceById(w.space);
    if (!sp || !spaceRole(sp)) return false;
    if (isSpaceStaff(sp)) return true;
    return WORKFLOWS[w.workflow]?.audience !== 'staff' || w.status === 'published';
  }
  /** Owner edits; the space's staff also edit staff work shared to the space (e.g. a quiz). Someone else's draft is reviewed, never edited. */
  function canEdit(w) {
    if (!w) return false;
    if (isOwner(w)) return true;
    const sp = spaceById(w.space);
    return !!sp && w.visibility === 'space' && isSpaceStaff(sp) && WORKFLOWS[w.workflow]?.audience === 'staff';
  }
  function ctxFor(w, query = S.cur?.query || {}) {
    const sp = spaceById(w.space);
    // Reviewers: the space's staff, for someone else's draft shared with the space.
    return { query, isOwner: isOwner(w), isStaff: !!sp && isSpaceStaff(sp), isReviewer: !!sp && !isOwner(w) && w.visibility === 'space' && isSpaceStaff(sp), canEdit: canEdit(w), space: w.space, sp };
  }
  function worksVisible({ space } = {}) {
    return works().filter(w => canSee(w) && (!space || w.space === space)).sort((a, b) => b.updated - a.updated);
  }
  const myAttempt = w => (w?.data?.attempts || []).filter(a => a.user === me().id).at(-1) || null;

  /* ═══════════════ Small shared pieces ═══════════════ */
  const workIcon = kind => WORK_KINDS[kind]?.icon || 'sparkles';
  const tile = (w, size = '') => itemIcon(kindOf(w).icon || 'sparkles', KIND_TONE[w.kind] || 'accent', size);
  const summary = w => { try { return kindOf(w).summary?.(w) || kindOf(w).label; } catch (_) { return kindOf(w).label; } };
  /** Status as the viewer needs it: students see a published quiz as To do / Done. */
  function statusChip(w) {
    if (w.kind === 'quiz' && w.status === 'published' && !canEdit(w)) {
      const a = myAttempt(w);
      if (a) return chip(`Done · ${a.score}/${a.total}`, { tone: 'success', variant: 'tertiary', dot: true });
      if (w.due && w.due < Date.now()) return chip('Closed', { dot: true });
      return chip('To do', { tone: 'warning', dot: true });
    }
    return STATUS.work[w.status] ? status('work', w.status) : '';
  }
  const spaceTag = sp => sp ? `<span class="work-space"><span class="space-dot" style="background:${esc(sp.color || 'var(--accent)')}" aria-hidden="true"></span><span class="truncate">${esc(sp.code || sp.name)}</span></span>` : '';
  /** Generated HTML as one line of plain text, without its [n] markers (a card's preview). */
  const textOf = html => { const t = document.createElement('div'); t.innerHTML = String(html || ''); return (t.textContent || '').replace(/\s?\[\d+\]/g, '').replace(/\s+/g, ' ').trim(); };
  /** The one Work card (Work page, a space's Work tab): a picture of the result — the document's first page as a white
      sheet over the kind's tone (core/sketch.js thumb: serif title, when it changed, then what the kind puts on its first
      page, `sheet(w)` → { heading, lines }: a report's first heading and lines, a quiz's first question) — then its title,
      status and what it is. o.hideSpace inside a space; o.owner adds "by …" for work shared with you; o.from comes back to
      the space. */
  function workCard(w, o = {}) {
    if (w.status === 'generating') return liveCard(w, o);
    const k = kindOf(w);
    let pic = '', tone = '';
    if (w.status === 'failed') pic = `<span class="wl-thumb__state is-bad">${ic('alert-circle', 'i-sm')}<span>Not created</span></span>`;
    else {
      try {
        const s = k.sheet?.(w) || {};
        tone = k.tone?.(w) || KIND_LOOK[w.kind] || 'blue';
        pic = X.sketch.thumb({ title: s.title || shownTitle(w), date: fmtDate(w.updated), heading: s.heading, lines: s.lines || [] });
      } catch (e) { console.error(e); }
    }
    return `<a class="card card--action wl-card" href="#/work/${esc(w.id)}${o.from ? '?from=' + esc(o.from) : ''}">
      <span class="${cx('wl-card__thumb', tone && 'tt--' + tone)}">${pic}</span>
      <span class="wl-card__body"><span class="wl-card__title">${esc(shownTitle(w))}</span>
      <span class="wl-card__meta">${cardMeta(w, o)}${statusChip(w)}</span></span>
    </a>`;
  }
  /** Kind · space · by whom · updated, under a card's title. */
  function cardMeta(w, o = {}) {
    const sp = !o.hideSpace && spaceById(w.space), k = kindOf(w);
    const label = (() => { try { return k.cardLabel?.(w) || k.label; } catch (_) { return k.label; } })();
    const meta = [esc(label), sp && esc(sp.code || sp.name), o.owner && !isOwner(w) && esc(`by ${actorName(w.owner)}`), esc(rel(w.updated))].filter(Boolean).join('<span aria-hidden="true">·</span>');
    return `${ic(k.icon || 'sparkles', 'i-xs')}${meta}`;
  }
  /** A card for work still being made: in place of the picture, the run's live step (features/flow.js, compact: the
      step and the dots) and the owner's Stop; the title opens the page. */
  function liveCard(w, o = {}) {
    const stop = isOwner(w) ? btn('Stop', { v: 'ghost', size: 'sm', icon: 'stop', act: 'work-stop', data: { id: w.id } }) : '';
    return `<div class="card wl-card wl-card--live" data-id="${esc(w.id)}">
      <div class="wl-card__thumb wl-card__thumb--live">${X.flow.rail(w.gen?.steps, { compact: true, fallback: said(w, 'making') || 'Generating' })}${stop}</div>
      <a class="wl-card__body" href="#/work/${esc(w.id)}${o.from ? '?from=' + esc(o.from) : ''}"><span class="wl-card__title">${esc(shownTitle(w))}</span>
      <span class="wl-card__meta">${cardMeta(w, o)}</span></a>
    </div>`;
  }
  const workGrid = (list, o) => `<div class="wl-grid">${list.map(w => workCard(w, o)).join('')}</div>`;
  /** What a piece of my work waits on from me: a draft sent back, or the kind's own (a quiz left halfway, made but not
      taken, or still open for me). A run still going is not waiting: it shows in In progress. */
  function waitingOf(w) {
    if (w.status === 'generating') return null;
    if (w.status === 'changes' && isOwner(w)) return { state: 'Changes requested', detail: ['A reviewer asked for changes'], action: 'Revise' };
    try { return kindOf(w).waiting?.(w) || null; } catch (_) { return null; }
  }
  function nextCard(w, x) {
    return `<a class="card card--action wl-next" href="#/work/${esc(w.id)}">
      <span class="wl-next__head">${tile(w, 'sm')}<span class="wl-next__state">${esc(x.state)}</span></span>
      <span class="wl-next__title">${esc(shownTitle(w))}</span>
      <span class="wl-next__detail">${x.detail.map(p => `<span>${esc(p)}</span>`).join('<span aria-hidden="true"> · </span>')}</span>
      ${x.pct != null ? `<span class="wl-bar" aria-hidden="true"><span style="width:${Math.round(x.pct * 100)}%"></span></span>` : ''}
      <span class="wl-next__go">${esc(x.action)}${ic('arrow-right', 'i-sm')}</span>
    </a>`;
  }

  /* ═══════════════ Citations (shared drawer) ═══════════════ */
  function cite(c, n) {
    if (!c?.item) return '';
    if (!readable(c.item)) return `<span class="cite cite--locked" role="img" aria-label="A source you can’t open" data-tip="A source you can’t open">${ic('lock', 'i-xs')}</span>`;
    const d = docById(c.item), at = X.cite.where(c);
    return `<button type="button" class="cite" data-act="work-cite" ${dataAttrs({ cite: X.cite.data(c), n })} aria-label="Source ${n}: ${esc(d?.name || 'document')}${at ? ', ' + esc(at) : ''}">${n}</button>`;
  }
  /** A citation as a source line: the quote mark, the document and where in it; opens on the cited passage. */
  function sourceBtn(c) {
    if (!c?.item || !readable(c.item)) return '';
    const d = docById(c.item);
    return `<button type="button" class="work-source" data-act="work-cite" ${dataAttrs({ cite: X.cite.data(c) })} aria-label="${esc(`Open the source: ${d.name}, ${X.cite.where(c)}`)}">${ic('quote', 'i-sm')}<span class="work-source__name truncate" translate="no">${esc(docTitle(d))}</span><span class="work-source__at">${X.cite.whereHtml(c)}</span>${ic('arrow-up-right', 'i-xs work-source__go')}</button>`;
  }
  /** Replace [n] markers in generated HTML with citation buttons. */
  const cites = (html, list = []) => String(html || '').replace(/\[(\d+)\]/g, (m, n) => (list[n - 1] ? cite(list[n - 1], +n) : m));
  /* Kinds with their own panel (draft rail, review evidence panel) show the citation there: one side panel at a time.
     Everywhere else a citation opens the shared document preview, the passage marked on the Original. */
  A['work-cite'] = el => {
    const c = X.cite.parse(el.dataset.cite); if (!c) return;
    const w = S.cur?.r.page === 'workItem' && workById(S.cur.params.id), k = w && kindOf(w);
    if (k?.onCite) { k.onCite(w, c, el); return; }
    X.openCitation(c);
  };
  A['work-sources'] = el => openDrawer('work-sources', { id: el.dataset.id });
  DR['work-sources'] = p => {
    const w = workById(p.id); if (!w) return { title: 'Sources', body: '' };
    const k = kindOf(w), groups = k.sourceGroups?.(w) || [{ ids: w.sources }];
    const row = id => {
      const d = docById(id), kb = d && kbById(d.kb), ok = readable(id);
      // A source the viewer can no longer open shows neither its name nor where it lives.
      return ok ? item({ lead: fileIcon(d.type), title: esc(d.name), desc: esc(kb?.name || ''), trail: ic('chevron-right', 'muted'), href: '/doc/' + id })
        : item({ lead: itemIcon('lock', '', 'sm'), title: esc(d ? 'A document you can’t open' : 'Removed document') });
    };
    return {
      title: 'Sources', desc: esc(sourceLine(w)),
      body: groups.filter(g => g.ids.length).map(g => `${g.title ? `<div class="t-label mt-16 mb-8">${esc(g.title)}</div>` : ''}${list(g.ids.map(row), 'list--plain')}`).join(''),
    };
  };
  /** One count per kind, said the same way in the header and the Sources panel. */
  const sourceLine = w => kindOf(w).sourceLine?.(w) || plural((w.sources || []).length, 'source');

  /* ═══════════════ Materials ═══════════════ */
  const usable = d => d.status === 'ready' || d.status === 'outdated';
  /** Documents grouped by collection: the space's materials (its bases, then documents linked from other bases), plus My files for private work. */
  function docGroups(sp, mine) {
    const kbs = sp ? (sp.kbs || []).map(kbById) : visibleKbs().filter(k => !k.personal);
    if (mine || !sp) kbs.push(...visibleKbs().filter(k => k.personal));
    const groups = [...new Set(kbs)].filter(k => k && !k.archived && canReadKb(k)).map(kb => ({ name: kb.name, docs: docsIn(kb.id) }));
    const linked = sp && X.spaceLinkedDocs ? X.spaceLinkedDocs(sp) : [];
    if (linked.length) groups.push({ name: 'Linked from other collections', docs: linked });
    return groups.filter(g => g.docs.length);
  }
  const docsForSpace = (sp, o = {}) => docGroups(sp, o.mine).flatMap(g => g.docs);
  const privateFlow = wf => WORKFLOWS[wf]?.audience === 'member';
  /** Checklist of documents for f.space (f = a view-state bucket with docs:{id:true}, q). o.max: how many the workflow can use (the counter says so). */
  function sourcePicker(f, o = {}) {
    const sp = spaceById(f.space), uiKey = o.uiKey || 'workNew';
    const groups = docGroups(sp, o.mine ?? privateFlow(f.workflow));
    if (!groups.length) return emptyState({ icon: 'files', title: 'No materials here yet', desc: sp ? `${esc(sp.name)} has no documents you can read.` : 'Add documents to a collection first.', boxed: true, compact: true });
    const q = (f.q || '').trim().toLowerCase();
    const shown = groups.map(g => ({ ...g, docs: g.docs.filter(d => !q || d.name.toLowerCase().includes(q)) })).filter(g => g.docs.length);
    const pickable = shown.flatMap(g => g.docs).filter(usable);
    const on = pickable.filter(d => f.docs[d.id]).length;
    const all = groups.flatMap(g => g.docs), n = all.filter(d => f.docs[d.id]).length, over = o.max && n > o.max;
    const count = o.max ? `${n ? `${fmtNum(n)} selected` : 'None selected'} · up to ${fmtNum(o.max)}` : n ? `${fmtNum(n)} selected` : 'None selected';
    const head = `<div class="work-pick__bar">${needsTools(all.length, uiKey) ? searchField({ uiKey, placeholder: 'Search documents' }) : ''}<span class="grow"></span><span class="${cx('t-sm num', over ? 'work-pick__over' : 'muted')}" aria-live="polite">${count}</span></div>
      ${pickable.length ? `<div class="work-pick__all">${checkbox({ label: q ? 'Select all matches' : 'Select all', checked: on && on === pickable.length, indeterminate: on && on < pickable.length, act: 'work-doc-all', data: { ids: pickable.map(d => d.id).join(','), ui: uiKey } })}</div>` : ''}`;
    const body = shown.length ? shown.map(g => `<div class="work-pick__group"><div class="t-label">${esc(g.name)}</div><div class="work-pick__list">${g.docs.map(d => {
      const ok = usable(d);
      return `<div class="work-pick__doc ${f.docs[d.id] ? 'is-on' : ''}">${checkbox({ label: `<span class="work-pick__name">${fileIcon(d.type, 'sm')}<span class="truncate">${esc(d.name)}</span></span>`, checked: !!f.docs[d.id], disabled: !ok, act: 'work-doc-toggle', data: { id: d.id, ui: uiKey } })}<span class="work-pick__meta">${ok ? `${plural(d.pages, 'page')}` : status('doc', d.status)}</span></div>`;
    }).join('')}</div></div>`).join('') : `<div class="t-sm muted work-pick__none">No documents match “${esc(f.q)}”.</div>`;
    return `<div class="work-pick">${head}${body}</div>`;
  }
  A['work-doc-toggle'] = el => { const f = ui(el.dataset.ui || 'workNew'); f.docs ??= {}; f.docs[el.dataset.id] = !f.docs[el.dataset.id]; if (!f.docs[el.dataset.id]) delete f.docs[el.dataset.id]; f.err = ''; refresh(); };
  A['work-doc-all'] = el => {
    const f = ui(el.dataset.ui || 'workNew'); f.docs ??= {}; const ids = el.dataset.ids.split(',').filter(Boolean);
    const all = ids.every(id => f.docs[id]); ids.forEach(id => { if (all) delete f.docs[id]; else f.docs[id] = true; }); f.err = ''; refresh();
  };

  /* ═══════════════ Exports ═══════════════ */
  const srcNames = w => (w.sources || []).map(id => docById(id)?.name).filter(Boolean);
  function exportWord(w, html) {
    const src = srcNames(w);
    saveWord(withExt(w.title, '.doc'), w.title, html + (src.length ? `<h3>Sources</h3><ul>${src.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''));
  }
  function exportPdf(w, lines) {
    const src = srcNames(w);
    savePdf(withExt(w.title, '.pdf'), w.title, [...lines, ...(src.length ? ['', 'Sources', ...src.map(n => '- ' + n)] : [])]);
  }
  function download(w, format) {
    const k = kindOf(w);
    if (format === 'word') exportWord(w, k.exportHtml?.(w) || `<p>${esc(summary(w))}</p>`);
    else exportPdf(w, k.exportLines?.(w) || [summary(w)]);
  }
  /** Download as a named action with one menu (Word · PDF), for kinds whose download is a page action (`ownDownload`). */
  const downloadBtn = w => btn('Download', { v: 'secondary', icon: 'download', menu: 'work-dl', data: { id: w.id } });
  MENUS['work-dl'] = el => { const w = workById(el.dataset.id); return w ? [{ label: 'Word', icon: 'file-text', run: () => download(w, 'word') }, { label: 'PDF', icon: 'file', run: () => download(w, 'pdf') }] : []; };
  const save = w => { w.updated = Date.now(); persist(); };

  /* ═══════════════ Generation (simulated) ═══════════════
     A run is what WatchOperation streams (api_design.md › Operations): its steps — READ each document, SEARCH the
     library for a topic, WRITE (questions with a count, a chapter), CHECK, SAVE — each RUNNING then DONE, with the
     operation's progressPercent beside them. core/ops.js plays a plan built here from the job; the steps it sends are
     kept on w.gen.steps and drawn by features/flow.js, the chat's rail. generating → ready (or the kind's initial
     status) | failed (w.fail: 'error' | 'thin' | 'stopped'). A failure or a stop keeps the work and its setup: Try
     again, Change setup. A kind may run itself (`run`) and show its result while it fills in (`live`): a report saves
     its outline, then each chapter (features/work-report.js).
     In the prototype a page set to Error (prototype bar) when it is created makes the run fail. */
  const running = new Map();
  const viewing = w => S.cur?.path === '/work/' + w.id;
  const readSources = w => (w.sources || []).filter(readable);
  const cellsOf = w => Math.max(1, (w.sources || []).length * Math.max(1, (w.options?.criteria || []).length));
  /** The steps every run starts with: one READ per document chosen (its title), or — a topic alone — one SEARCH for
      the topic with the library documents the kind adopts (`library`). */
  function readSteps(w) {
    const docs = readSources(w).map(docById);
    if (docs.length) return docs.map(d => ({ kind: 'READ', subject: docTitle(d), items: [d.id] }));
    let items = []; try { items = kindOf(w).library?.(w) || []; } catch (e) { console.error(e); }
    return [{ kind: 'SEARCH', subject: w.options?.focus || w.title, items }];
  }
  /** The run's plan from the job: the reads, then a quiz writes its questions (k of the count asked) and checks each
      answer again; a review fills its cells, then writes the summary; other text is written; then everything is saved. */
  function genPlan(w) {
    const steps = readSteps(w);
    if (w.kind === 'quiz') { const q = Number.isInteger(w.options?.count) ? w.options.count : 8; steps.push({ kind: 'WRITE', total: q }, { kind: 'CHECK', total: q }); }
    else if (w.kind === 'review') steps.push({ kind: 'WRITE', total: cellsOf(w) }, { kind: 'WRITE', subject: 'Summary' });
    else steps.push({ kind: 'WRITE' });
    steps.push({ kind: 'SAVE' });
    return steps;
  }
  /** Plays a plan for `w`: the steps land on w.gen.steps (replaced by name), the percent on w.gen.pct; a step that
      starts is announced; `onDone(error)` ends the run. The prototype's Error page state fails the first step after the
      reads. A page reopened mid-run skips the steps already done; a kind that plans only what is left (`o.fresh`, a
      report's chapters) goes on from the steps kept. `o.onStep(step, planItem)` sees every step event. */
  function play(w, steps, onDone, o = {}) {
    const g = w.gen; g.op ??= uid('op'); g.steps ??= [];
    if (o.fresh) g.steps = g.steps.filter(s => s.state !== 'RUNNING');
    const from = o.fresh ? 0 : Math.min(steps.length, g.steps.filter(s => s.state === 'DONE').length);
    const failAt = g.fail ? steps.findIndex(s => s.kind !== 'READ' && s.kind !== 'SEARCH') : -1;
    const handle = X.ops.run({ op: g.op, steps, from, offset: o.fresh ? g.steps.length : 0, failAt }, ev => {
      if (w.status !== 'generating' || !works().includes(w)) { running.delete(w.id); handle.stop(); return; }
      if (ev.type === 'progress') g.pct = Math.max(g.pct || 0, ev.pct);
      else if (ev.type === 'step') {
        const was = g.steps.find(s => s.name === ev.step.name);
        X.ops.upsert(g.steps, ev.step);
        o.onStep?.(ev.step, steps[ev.index]);
        if (!was && viewing(w)) srAnnounce(X.flow.stepLabel(ev.step));
      } else { running.delete(w.id); onDone(ev.error); return; }
      persist(); if (viewing(w) || $(`.wl-card--live[data-id="${w.id}"]`)) refresh();
    });
    running.set(w.id, handle);
  }
  /** Starts a piece of work and opens it; `quiet` keeps the page (the chat's create_quiz: its card opens it). `autoTitle`:
      the title was made from the sources' names (false: the person's own words, kept as typed). */
  function create({ kind, workflow, title, space, sources = [], options = {}, quiet = false, autoTitle = true }) {
    const wf = WORKFLOWS[workflow];
    kind = kind || wf?.kind;
    const w = {
      id: uid('w'), kind, workflow, title: title || kindOf(kind).label, autoTitle, space: space || null, owner: me().id, status: 'generating',
      visibility: wf?.audience === 'staff' && space ? 'space' : 'private', created: Date.now(), updated: Date.now(), sources: [...sources], options: { ...options }, data: {}, gen: { pct: 0, started: Date.now(), fail: S.pageState === 'error' },
    };
    works().unshift(w);
    if (!quiet) go('/work/' + w.id);
    runGen(w);
    return w;
  }
  function runGen(w) {
    if (running.has(w.id)) return;
    if (kindOf(w).run) { kindOf(w).run(w); return; }
    w.gen = { pct: 0, started: w.updated || Date.now(), steps: [], ...w.gen };
    play(w, genPlan(w), error => { if (error) fail(w, error === 'CANCELLED' ? 'stopped' : 'error'); else finish(w); });
  }
  const nounOf = w => kindOf(w).noun || 'work';
  /** What the page calls the thing being made ("the quiz", "the comparison"). */
  const whatOf = w => kindOf(w).what || nounOf(w);
  function fail(w, why) {
    Object.assign(w, { status: 'failed', fail: why, updated: Date.now() }); delete w.gen; running.delete(w.id);
    audit(why === 'stopped' ? `Stopped making ${nounOf(w)}` : why === 'thin' ? `Couldn’t create ${nounOf(w)}: not enough in the documents` : `Couldn’t create ${nounOf(w)}`, w.title);
    persist();
    if (viewing(w)) { refresh(); srAnnounce(failTitle(w)); }
    else if (why !== 'stopped') toast(`Couldn’t create “${w.title}”`, { tone: 'danger', action: { label: 'Open', run: () => go('/work/' + w.id) } });
  }
  /** Runs finished on the open page: id → how long it took and when. Not stored, so a later visit shows the result only. */
  const made = new Map();
  window.addEventListener('hashchange', () => { for (const id of made.keys()) if (!location.hash.startsWith('#/work/' + id)) made.delete(id); });
  function finish(w) {
    const k = kindOf(w), ctx = { workflow: w.workflow, space: w.space, sources: w.sources, options: w.options || {}, title: w.title };
    try { w.data = k.generate?.(ctx) || {}; } catch (e) { console.error(e); w.data = {}; }
    // Too little in the documents for what was asked: say so; never invent content to reach it.
    if (k.isEmpty?.(w.data)) { w.data = {}; fail(w, 'thin'); return; }
    const init = typeof k.initialStatus === 'function' ? k.initialStatus(ctx) : k.initialStatus;
    w.status = init || (WORKFLOWS[w.workflow]?.audience === 'staff' ? 'draft' : 'ready');
    if (viewing(w)) made.set(w.id, { ms: Date.now() - (w.gen?.started || w.created), at: Date.now(), steps: w.gen?.steps || [] });
    delete w.gen; delete w.fail; w.updated = Date.now(); running.delete(w.id);
    audit(`Created ${k.noun || 'work'}`, w.title);
    persist();
    if (viewing(w)) { refresh(); srAnnounce(madeLine(w)); if (!k.quietReady) toast(w.status === 'draft' && w.kind === 'quiz' ? 'Quiz ready — review it before you publish' : `${k.label || 'Work'} ready`); }
    else toast(`“${w.title}” is ready`, { action: { label: 'Open', run: () => go('/work/' + w.id) } });
  }

  /* ═══════════════ The run, as a chat turn ═══════════════
     While it's made the page reads like a question and its answer being written: the request as the person's message
     (the setup and the documents), then what the assistant does now on the chat's rail (features/flow.js) — done steps
     quiet, the current one live with its count. A step is announced when it starts, counts never. When it finishes
     the steps fold into one line and the result fades in below it. */
  /** The run in one line once it's done: what was made, from what (a quiz says how many questions; one made from a topic
      alone names no document). */
  function madeLine(w) {
    const n = readSources(w).length, what = w.kind === 'quiz' ? `Made ${plural(w.data?.questions?.length || 0, 'question')}` : said(w, 'made') || `Made the ${whatOf(w)}`;
    return n ? `${what} from ${plural(n, 'document')}` : what;
  }
  /** Why nothing was made: stopped, too little to work from (in the chosen documents, or in the library for a topic
      alone), or an error. */
  const failTitle = w => (w.fail === 'stopped' ? 'Stopped. Your setup is kept.' : w.fail === 'thin' ? ((w.sources || []).length ? 'Not enough in these documents' : 'Not enough on this topic in the library') : `Couldn’t create the ${whatOf(w)}`);
  const runTime = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60} s`; };
  /** A one-time entrance although the page re-renders: a negative delay resumes the fade where it stands. */
  const appear = at => { const age = Date.now() - (at || 0); return at && age < 900 ? { cls: ' is-fresh', style: ` style="animation-delay:${-age}ms"` } : { cls: '', style: '' }; };
  const runUi = () => ui('workRun', { open: {} });
  /** The request as the person's message: the setup (the kind's words; a quiz's from its recipe), the focus, the
      documents. The setup is interface copy, so it is translated here (a chat bubble's text is the person's own). */
  function requestHtml(w) {
    const k = kindOf(w), setup = (k.request?.(w) || [k.label]).filter(Boolean).map(p => tr(p) ?? p).join(' · '), focus = w.options?.focus;
    const chips = readSources(w).map(docById).map(d => X.chatFiles?.chip({ name: d.name, type: d.type, kind: 'ref', doc: d.id, ready: true }, 0, false) || '').join('');
    return `<div class="chat-msg chat-msg--user"><div class="chat-user">${chips ? `<div class="chat-user__files">${chips}</div>` : ''}<div class="chat-bubble">${esc(setup)}${focus ? `\n${esc(focus)}` : ''}</div></div></div>`;
  }
  /** While it's made: the request, then the steps so far on the rail (the live one last; before the first arrives, what
      is being made). Nothing else: the run keeps going if the person leaves. */
  function genState(w, ctx) {
    return `<section class="work-run" aria-label="${esc(makingOf(w))}">${requestHtml(w)}
      ${X.flow.rail(w.gen?.steps, { live: true, fallback: makingOf(w), cls: 'work-run__flow' })}
    </section>`;
  }
  const makingOf = w => said(w, 'making') || `Making your ${nounOf(w)}`;
  /** Just finished on this page: the request, the run folded into one line (it opens to its steps), then the result. */
  function doneState(w, body) {
    const m = made.get(w.id), open = !!runUi().open[w.id], f = appear(m.at);
    const rows = open ? m.steps.map(s => X.flow.stepRow(s)).join('') : '';
    return `<section class="work-run" aria-label="${esc(madeLine(w))}">${requestHtml(w)}
      <div class="chat-flow work-run__flow"><div class="chat-flow__item chat-steps"><button type="button" class="chat-steps__toggle" data-act="work-run-open" data-id="${w.id}" aria-expanded="${open}">${ic(open ? 'chevron-down' : 'chevron-right', 'i-sm')}<span class="truncate"><span>${esc(madeLine(w))}</span> · <span class="num">${esc(runTime(m.ms))}</span></span></button></div>${rows}</div>
    </section><div class="work-run__result${f.cls}"${f.style}>${body}</div>`;
  }
  A['work-run-open'] = el => { const u = runUi(); u.open[el.dataset.id] = !u.open[el.dataset.id]; refresh(); };
  /* The time so far, a second at a time, in place (never announced). */
  /** Not created: the request, then the assistant's line says why — an error or a stop (Try again keeps everything) or
      too little to work from (add documents first). */
  function failState(w, ctx) {
    const thin = w.fail === 'thin', stopped = w.fail === 'stopped', mine = ctx.isOwner;
    const why = stopped ? '' : !thin ? 'Something went wrong on our side. Your setup is kept: try again, or change it first.'
      : (w.sources || []).length ? 'They don’t hold enough to work from. Add documents with more on the topic, then try again.' : 'Add a document on it, or try another topic.';
    const again = mine && !thin ? btn('Try again', { v: 'primary', size: 'sm', icon: 'retry', act: 'work-retry', data: { id: w.id } }) : '';
    const setup = mine ? btn(thin ? 'Add documents' : 'Change setup', { v: thin ? 'primary' : 'secondary', size: 'sm', icon: thin ? 'plus' : 'sliders', act: 'work-setup', data: { id: w.id } }) : '';
    return `<section class="work-run" aria-label="${esc(failTitle(w))}">${requestHtml(w)}
      <div class="chat-flow work-run__flow"><div class="${cx('chat-flow__item is-work chat-step', !stopped && 'is-bad')}" role="${stopped ? 'status' : 'alert'}">${ic(stopped ? 'stop' : thin ? 'files' : 'alert-circle', 'i-sm')}<div class="grow"><span class="medium">${esc(failTitle(w))}</span>${why ? `<p class="work-run__why">${esc(why)}</p>` : ''}</div></div></div>
      ${again || setup ? `<div class="work-run__acts">${again}${setup}</div>` : ''}
    </section>`;
  }
  /** Where the work was set up (New chat's job), with its documents and options back in place. */
  const backToSetup = w => (X.chatModes?.modeOf(w) && X.chatModes.isOn(X.chatModes.modeOf(w)) ? X.chatModes.restore(w) : go('/work'));
  /* Stop: the run ends where it is (the server cancels its operation); the work stays, Stopped, with its setup. A kind
     that saves as it goes keeps what is written instead (`stop`: a report with its outline saved). */
  A['work-stop'] = el => {
    const w = workById(el.dataset.id); if (!w || w.status !== 'generating' || !isOwner(w)) return;
    if (kindOf(w).stop?.(w)) return;
    const h = running.get(w.id);
    if (h) h.stop(); else fail(w, 'stopped');
  };
  A['work-retry'] = el => { const w = workById(el.dataset.id); if (!w || w.status !== 'failed') return; Object.assign(w, { status: 'generating', gen: { pct: 0, started: Date.now(), steps: [], fail: S.pageState === 'error' }, updated: Date.now() }); delete w.fail; refresh(); runGen(w); };
  A['work-setup'] = el => { const w = workById(el.dataset.id); if (!w) return; backToSetup(w); };
  /** Steps of a journey as one compact line (icons; done steps turn to a check, the current one stands out, later ones are
      quiet). Phones show only the current step: its icon, name and "Step n of N". */
  function journey(steps, cur) {
    const line = '<li class="work-steps__line" aria-hidden="true"></li>';
    return `<div class="work-journey"><ol class="work-steps work-steps--icons" aria-label="Progress">${steps.map(([icon, label], i) => `<li class="work-steps__item ${i < cur ? 'is-done' : i === cur ? 'is-current' : ''}" ${i === cur ? 'aria-current="step"' : ''}><span class="work-steps__btn"><span class="work-steps__dot">${ic(i < cur ? 'check' : icon)}</span><span class="work-steps__label">${esc(label)}</span></span></li>`).join(line)}</ol>
      <p class="work-journey__now" aria-hidden="true">${ic(steps[cur][0], 'i-sm')}<span class="medium">${esc(steps[cur][1])}</span><span class="muted">Step ${cur + 1} of ${steps.length}</span></p></div>`;
  }
  /** A quiet way on, under a result: the same documents in New chat's other jobs. Never competes with the page's primary. */
  function continueLine(w) {
    // A job the page's primary already offers (a comparison's "Draft from this review") isn't repeated here.
    const skip = kindOf(w).nextSkip || [], next = isOwner(w) ? (X.chatModes?.nextModes(w) || []).filter(x => !skip.includes(x.mode)) : [];
    if (!next.length) return '';
    return `<nav class="work-next" aria-label="Use these documents"><span class="work-next__label">Use these documents to</span>${next.map(x => `<a class="work-next__link" href="#${esc(x.href)}">${ic(x.icon, 'i-sm')}<span>${esc(x.label)}</span></a>`).join('')}</nav>`;
  }

  /* ═══════════════ Start a workflow ═══════════════ */
  let wnStale = true;
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/work/new')) wnStale = true; });
  A['work-start'] = el => {
    const d = el?.dataset || {};
    const q = Object.fromEntries(Object.entries({ workflow: d.workflow, space: d.space, docs: d.docs, title: d.title, from: d.from }).filter(([, v]) => v));
    wnStale = true;
    const qs = new URLSearchParams(q).toString();
    go('/work/new' + (qs ? '?' + qs : ''));
  };
  MENUS['work-new'] = el => workflowsFor(spaceById(el.dataset.space)).map(f => ({ label: f.label, icon: f.icon, run: () => A['work-start']({ dataset: { workflow: f.id, space: el.dataset.space } }) }));
  function flowCards(flows, act, data = {}) {
    return `<div class="work-flows">${flows.map(f => `<button type="button" class="card card--action work-flow" data-act="${act}" ${dataAttrs({ workflow: f.id, ...data })}>${itemIcon(f.icon, 'accent')}<span class="work-flow__body"><span class="work-flow__title">${esc(f.label)}</span><span class="work-flow__desc">${esc(f.desc)}</span></span></button>`).join('')}</div>`;
  }

  /* ═══════════════ /work ═══════════════ */
  function firstRun(flows) {
    if (!flows.length) return emptyState({ icon: 'sparkles', title: 'Nothing to make here yet', desc: hasModule('spaces') ? 'Work starts from a space’s materials. Join a course, group or team to begin.' : 'Ask an admin to turn on workflows for this workspace.', actions: hasModule('spaces') ? btn('Browse spaces', { v: 'primary', href: '/spaces' }) : '', boxed: true });
    return `<div class="work-intro"><div class="t-heading">Turn your materials into finished work</div><p class="t-sm muted mt-4">Pick what you need and the documents to use. Every part cites the page it came from.</p></div>${flowCards(flows, 'work-start')}`;
  }
  /** New: one workflow is a direct button; several open a menu. */
  const newButton = (flows, space) => flows.length === 1
    ? btn(flows[0].label, { v: 'primary', icon: flows[0].icon, act: 'work-start', data: { workflow: flows[0].id, space } })
    : btn('New', { v: 'primary', icon: 'plus', iconRight: 'chevron-down', menu: 'work-new', data: { space } });
  /** "Worth reviewing": what the results say, one row each, at most three — topics I keep missing in my practice (from my
      latest try at each quiz) with Practise this, and for those who teach, a question their class keeps missing. */
  function reviewSection() {
    const R = X.quizReview; if (!R) return '';
    const weak = R.weakTopics(), practice = X.chatModes?.isOn('practice');
    const bar = r => `<span class="wl-weak__bar" aria-hidden="true"><span style="width:${Math.round(r * 100)}%"></span></span>`;
    const row = (name, r, num, note, action) => `<li class="wl-weak__row"><span class="wl-weak__main"><span class="wl-weak__name">${name}</span><span class="wl-weak__note">${note}</span></span>${bar(r)}<span class="wl-weak__num num">${esc(num)}</span><span class="wl-weak__act">${action}</span></li>`;
    const rows = [
      ...weak.rows.map(t => row(`<span translate="no">${esc(t.topic)}</span>`, t.right / t.total, `${t.right}/${t.total} right`, esc(`${plural(t.missed, 'question')} missed in ${plural(t.quizzes, 'quiz', 'quizzes')}`),
        practice && t.docs.length ? btn('Practise this', { v: 'secondary', size: 'sm', icon: 'target', href: `/chat?mode=practice&doc=${t.docs.slice(0, 5).join(',')}&q=${encodeURIComponent(t.topic)}` }) : '')),
      ...R.classMisses().map(x => row(`<span>${esc(`Question ${x.n}`)}</span> · <span translate="no">${esc(shownTitle(x.w))}</span>`, x.rate, `${Math.round(x.rate * 100)}% right`, `<span translate="no">${esc(x.q.q)}</span>`,
        btn('See results', { v: 'secondary', size: 'sm', href: `/work/${x.w.id}?tab=results` }))),
    ].slice(0, 3);
    if (!rows.length) return '';
    const desc = weak.rows.length ? `From your latest try at ${plural(weak.quizzes, 'quiz', 'quizzes')}` : 'From your class’s answers';
    return `<section class="${cx('section', arrival())}" aria-labelledby="wl-weak-h"><div class="section__header"><div><h2 class="section__title" id="wl-weak-h">Worth reviewing</h2><p class="section__description">${esc(desc)}</p></div></div><ul class="card wl-weak">${rows.join('')}</ul></section>`;
  }
  /** Make something new: every template the server lists whose job is on here (the report types in Report, the quiz
      templates in Practice), as compact tiles in one row that scrolls sideways; each opens New chat with that template
      chosen (`template=<key>`). Nothing when neither job is on or the server lists none. It shows once the work list is
      known and has work (the first-run screen has no row), so the page's loading state holds only the cards' skeleton.
      The prototype's reads land together; the web reserves the row with skeleton tiles if the templates are still
      loading when the list lands (DESIGN_SYSTEM.md › Loading and arrival). */
  function makeRow() {
    const C = X.chatExamples, M = X.chatModes; if (!C || !M) return '';
    const mode = t => (t.kind === 'DRAFT' ? 'report' : 'practice');
    const list = (D.templates || []).filter(t => M.isOn(mode(t)));
    if (!list.length) return '';
    const tiles = list.map((t, i) => `<a class="tt-link" href="#/chat?mode=${mode(t)}&template=${esc(t.key)}">${C.templateTile(C.templateLook(t, i))}<span class="tt-link__label" translate="no">${esc(C.txt(t.title))}</span></a>`).join('');
    return `<section class="${cx('section', 'wl-make', arrival())}" aria-labelledby="wl-make-h"><h2 class="wl-make__title" id="wl-make-h">Make something new</h2><div class="wl-make__row">${tiles}</div></section>`;
  }
  /** /work — come back to what you made: Make something new (the templates, each a way into New chat), then cards grouped
      by state, a section only when it has something. In progress (runs still going, each with its live step and Stop) ·
      Continue (what waits on you, at most three) · Worth reviewing (what your results say) · Ready (my work, done or not
      created) · Shared with me. The toolbar (search, type, space) only with seven items or more; searching or filtering
      shows only the grouped cards. */
  P.work = () => {
    const u = ui('workList');
    const flows = workflowsFor();
    const vis = worksVisible();
    const head = pageHeader({ title: 'Work', actions: flows.length ? newButton(flows) : '' });
    const kindOpts = [...new Set(vis.map(w => w.kind))].map(k => [k, kindOf(k).label]);
    const spaceOpts = [...new Set(vis.map(w => w.space).filter(Boolean))].map(id => [id, spaceById(id)?.name || id]);
    const tools = needsTools(vis.length, 'workList', ['kind', 'space']);
    // worksVisible() is newest first, the order people come back to work in.
    const rows = vis.filter(w => matchesQ('workList', w.title, summary(w), spaceById(w.space)?.name) && (!u.kind || w.kind === u.kind) && (!u.space || w.space === u.space));
    // The sections already show how many there are; a count only helps while filtering.
    const filtering = !!u.q || !!u.kind || !!u.space;
    const toolbar = tools ? `<div class="${cx('toolbar', arrival())}">${searchField({ uiKey: 'workList', placeholder: 'Search work' })}${kindOpts.length > 1 ? filterButton('Type', 'workList', 'kind', kindOpts) : ''}${spaceOpts.length > 1 ? filterButton('Space', 'workList', 'space', spaceOpts) : ''}${clearFilters('workList', ['kind', 'space'])}${filtering ? `<span class="toolbar__end t-sm muted num">${plural(rows.length, 'item')}</span>` : ''}</div>` : '';
    const section = (id, title, inner, desc = '') => (inner ? `<section class="${cx('section', 'wl-group', arrival())}" aria-labelledby="wl-${id}-h"><div class="section__header"><div><h2 class="section__title" id="wl-${id}-h">${esc(title)}</h2>${desc ? `<p class="section__description">${esc(desc)}</p>` : ''}</div></div>${inner}</section>` : '');
    /** The grouped cards: In progress (mine, still being made) · Ready (the rest of mine) · Shared with me. */
    const groups = list => {
      const live = list.filter(w => w.status === 'generating' && isOwner(w)), ready = list.filter(w => w.status !== 'generating' && isOwner(w)), shared = list.filter(w => !isOwner(w));
      return section('live', 'In progress', live.length ? workGrid(live) : '') + section('ready', 'Ready', ready.length ? workGrid(ready) : '') + section('shared', 'Shared with me', shared.length ? workGrid(shared, { owner: true }) : '');
    };
    const body = gate({
      loading: () => `<div class="wl-grid">${Array.from({ length: 6 }, () => '<span class="card wl-card wl-card--skel"><span class="skeleton wl-card__thumb"></span><span class="wl-card__body"><span class="skeleton skeleton--line" style="width:80%"></span><span class="skeleton skeleton--line" style="width:45%"></span></span></span>').join('')}</div>`,
      empty: () => firstRun(flows),
      ok: () => {
        if (!vis.length) return firstRun(flows);
        if (!rows.length) return toolbar + noMatches('workList', ['kind', 'space'], 'work');
        if (filtering) return toolbar + groups(rows);
        const waiting = vis.map(w => ({ w, x: waitingOf(w) })).filter(o => o.x).slice(0, 3);
        const next = section('next', 'Continue', waiting.length ? `<div class="wl-nexts">${waiting.map(o => nextCard(o.w, o.x)).join('')}</div>` : '');
        const [live, rest] = [rows.filter(w => w.status === 'generating' && isOwner(w)), rows.filter(w => !(w.status === 'generating' && isOwner(w)))];
        return makeRow() + section('live', 'In progress', live.length ? workGrid(live) : '') + next + reviewSection() + toolbar + groups(rest);
      },
    });
    return `<div class="page page--wide wl-page">${head}${body}</div>`;
  };

  /* ═══════════════ /work/new ═══════════════ */
  /** Spaces where the caller can run this workflow. */
  const wnSpaces = wf => mySpaces().filter(sp => workflowsFor(sp).some(x => x.id === wf));
  const allowsNoSpace = wf => WORKFLOWS[wf] && !WORKFLOWS[wf].spaceTypes;
  const wnDocs = f => docsForSpace(spaceById(f.space), { mine: privateFlow(f.workflow) }).filter(d => f.docs[d.id] && usable(d));
  function wnInit(query) {
    const wf = workflowsFor().some(x => x.id === query.workflow) ? query.workflow : '';
    const f = S.ui.workNew = { workflow: wf, space: '', docs: {}, q: '', opts: query.from ? { from: query.from } : {}, title: query.title || '', titleTouched: !!query.title, step: 1, err: '' };
    if (!wf) return f;
    const spaces = wnSpaces(wf);
    f.space = spaces.some(s => s.id === query.space) ? query.space : spaces[0]?.id || '';
    const ok = new Set(docsForSpace(spaceById(f.space), { mine: privateFlow(wf) }).filter(usable).map(d => d.id));
    (query.docs || '').split(',').filter(id => ok.has(id)).forEach(id => (f.docs[id] = true));
    // Arriving with picked documents skips to options, unless the pick needs fixing first (then step 2 says why).
    f.err = Object.keys(f.docs).length ? docsError(f) : '';
    f.step = Object.keys(f.docs).length && query.space && !f.err ? 3 : 2;
    if (f.step === 3) wnDefaultTitle(f);
    return f;
  }
  const wnCtx = f => ({ workflow: f.workflow, space: f.space || null, sources: wnDocs(f).map(d => d.id), options: f.opts });
  function wnDefaultTitle(f) {
    if (f.titleTouched) return;
    const k = kindOf(WORKFLOWS[f.workflow]?.kind);
    try { f.title = k.title?.(wnCtx(f)) || WORKFLOWS[f.workflow].label; } catch (_) { f.title = WORKFLOWS[f.workflow].label; }
  }
  function stepper(f) {
    const wf = WORKFLOWS[f.workflow];
    const steps = [['Type', wf?.label || ''], ['Documents', f.step > 2 ? plural(wnDocs(f).length, 'document') : ''], ['Options', '']];
    return `<ol class="work-steps" aria-label="Steps">${steps.map(([label, meta], i) => {
      const s = i + 1, st = s < f.step ? 'is-done' : s === f.step ? 'is-current' : '';
      const inner = `<span class="work-steps__dot">${s < f.step ? ic('check') : s}</span><span class="work-steps__text"><span class="work-steps__label">${label}</span>${meta ? `<span class="work-steps__meta truncate">${esc(meta)}</span>` : ''}</span>`;
      return `<li class="work-steps__item ${st}" ${s === f.step ? 'aria-current="step"' : ''}>${s < f.step ? `<button type="button" class="work-steps__btn" data-act="wn-step" data-step="${s}">${inner}</button>` : `<span class="work-steps__btn">${inner}</span>`}</li>`;
    }).join('<li class="work-steps__line" aria-hidden="true"></li>')}</ol>`;
  }
  P.workNew = ({ query }) => {
    if (wnStale || !S.ui.workNew) { wnInit(query); wnStale = false; }
    const f = S.ui.workNew, wf = WORKFLOWS[f.workflow];
    crumbs([{ label: 'Work', to: '/work' }, { label: 'New' }]);
    const flows = workflowsFor();
    const head = pageHeader({ title: wf ? wf.label : 'New work' });
    let body = '', foot = '';
    const cancel = btn('Cancel', { v: 'ghost', act: 'wn-cancel' });
    if (f.step === 1 || !wf) {
      body = `<h2 class="work-q">What do you want to make?</h2>${flows.length ? flowCards(flows, 'wn-flow') : firstRun(flows)}`;
      foot = `<div class="work-new__foot">${cancel}</div>`;
    } else if (f.step === 2) {
      const spaces = wnSpaces(f.workflow);
      const opts = [...(allowsNoSpace(f.workflow) ? [['', 'No space — any knowledge I can read']] : []), ...spaces.map(s => [s.id, s.name + (s.code ? ` · ${s.code}` : '')])];
      const spaceField = opts.length ? field({ id: 'wn-space', label: 'Space', control: select({ id: 'wn-space', value: f.space, options: opts, change: 'wn-space' }) }) : '';
      const pick = (!opts.length) ? emptyState({ icon: 'layers', title: `No space where you can make a ${wf.label.toLowerCase()}`, desc: 'Join a space first. Its materials are what the assistant works from.', actions: btn('Browse spaces', { href: '/spaces' }), boxed: true, compact: true }) : sourcePicker(f, { max: maxFor(f) });
      body = `<h2 class="work-q">From which materials?</h2>${spaceField}<div class="field mt-16"><span class="label">Documents<span class="label__req" aria-hidden="true">*</span></span>${pick}${f.err ? `<div class="field-error" role="alert">${ic('alert-circle')}<span>${esc(f.err)}</span></div>` : ''}</div>`;
      foot = `<div class="work-new__foot">${btn('Back', { icon: 'arrow-left', act: 'wn-step', data: { step: 1 } })}<span class="grow"></span>${cancel}${opts.length ? btn('Continue', { v: 'primary', act: 'wn-next' }) : ''}</div>`;
    } else {
      const k = WORK_KINDS[wf.kind], ctx = wnCtx(f), sp = spaceById(f.space);
      let optsHtml = '';
      try { optsHtml = k?.options?.(f, ctx) || ''; } catch (e) { console.error(e); }
      const docs = wnDocs(f);
      body = `<h2 class="work-q">Set it up</h2>
        <div class="work-new__picked"><span class="t-sm">${plural(docs.length, 'document')}${sp ? ` from ${esc(sp.name)}` : ''}</span>${linkBtn('Change', { act: 'wn-step', data: { step: 2 } })}</div>
        ${k ? '' : `<div class="mb-16">${alertBox('default', `${esc(wf.label)} isn’t available yet`, 'It will be generated with default settings.')}</div>`}
        <div class="work-new__opts">${optsHtml}</div>
        ${field({ id: 'wn-title', label: 'Title', required: true, error: f.titleErr || '', control: input({ id: 'wn-title', bind: 'workNew.title', value: f.title, attrs: 'data-input="wn-title"', onEnter: 'wn-generate', invalid: !!f.titleErr }) })}`;
      foot = `<div class="work-new__foot">${btn('Back', { icon: 'arrow-left', act: 'wn-step', data: { step: 2 } })}<span class="grow"></span>${cancel}${btn('Generate', { v: 'primary', icon: 'sparkles', act: 'wn-generate' })}</div>`;
    }
    return `<div class="page page--narrow work-new">${head}${stepper(wf ? f : { ...f, step: 1 })}<div class="card card--lg work-new__card">${body}${foot}</div></div>`;
  };
  A['wn-flow'] = el => {
    const f = ui('workNew'), id = el.dataset.workflow;
    if (f.workflow !== id) {
      f.workflow = id; f.opts = f.opts?.from ? { from: f.opts.from } : {}; if (!f.titleTouched) f.title = '';
      const spaces = wnSpaces(id);
      if (!spaces.some(s => s.id === f.space)) { f.space = spaces[0]?.id || ''; f.docs = {}; }
    }
    f.step = 2; f.err = ''; refresh();
  };
  A['wn-space'] = el => { const f = ui('workNew'); f.space = el.value; f.docs = {}; f.q = ''; f.err = ''; refresh(); };
  A['wn-step'] = el => { const f = ui('workNew'); f.step = +el.dataset.step; f.err = ''; f.titleErr = ''; refresh(); };
  /** How many sources the workflow can use at once (a comparison stays readable); nothing is ever dropped silently. */
  const maxFor = f => kindOf(WORKFLOWS[f.workflow]?.kind).maxSources || 0;
  function docsError(f) {
    const n = wnDocs(f).length, max = maxFor(f);
    if (!n) return 'Pick at least one document.';
    return max && n > max ? `Pick up to ${max} sources to compare. You picked ${n}.` : '';
  }
  A['wn-next'] = () => {
    const f = ui('workNew'), err = docsError(f);
    if (err) { f.err = err; refresh(); return; }
    f.step = 3; f.err = ''; wnDefaultTitle(f); refresh();
  };
  A['wn-title'] = () => { const f = ui('workNew'); f.titleTouched = true; if (f.titleErr) { f.titleErr = ''; refresh(); } };
  A['wn-cancel'] = () => { wnStale = true; if (history.length > 1) history.back(); else go('/work'); };
  A['wn-generate'] = () => {
    const f = ui('workNew'), wf = WORKFLOWS[f.workflow]; if (!wf) return;
    const title = (f.title || '').trim();
    if (!title) { f.titleErr = 'Give it a title.'; refresh(); $('#wn-title')?.focus(); return; }
    const sources = wnDocs(f).map(d => d.id), err = docsError(f);
    if (err) { f.step = 2; f.err = err; refresh(); return; }
    wnStale = true;
    create({ kind: wf.kind, workflow: f.workflow, title, space: f.space || null, sources, options: { ...f.opts } });
  };

  /* ═══════════════ /work/:id ═══════════════ */
  const scroller = inner => `<div class="work-scroll" id="work-scroll" data-keep-scroll>${inner}</div>`;
  function header(w, k, ctx, live) {
    const u = ui('workItem'), editing = u.renaming === w.id;
    // People who can edit rename from the title itself (click to edit, applies at once with Undo); others read it.
    const titleHtml = ctx.canEdit
      ? editableTitle({ id: 'work-title', value: editing ? u.name : shownTitle(w), editing, edit: 'work-rename', commit: 'work-rename-done', cancel: 'work-rename-cancel', tag: 'h1', cls: 'page-hero__title work-title', label: 'Rename', maxlength: 120, data: { id: w.id } })
      : `<h1 class="page-hero__title work-title">${esc(shownTitle(w))}</h1>`;
    const sp = ctx.sp, n = (w.sources || []).length;
    const meta = [
      sp && `<a class="work-meta__space" href="#/space/${sp.id}">${spaceTag(sp)}</a>`,
      // Kinds with their own sources panel (drafts) open it; the rest list the documents in a drawer. Same words as that panel.
      n && `<button type="button" class="link-button work-meta__src" data-act="${k.sourcesAct || 'work-sources'}" data-id="${w.id}">${esc(sourceLine(w))}</button>`,
      `<span>Updated ${esc(rel(w.updated))}</span>`,
      !ctx.isOwner && `<span>by ${esc(actorName(w.owner))}</span>`,
      ctx.isOwner && w.space && `<span class="work-meta__vis">${ic(w.visibility === 'space' ? 'users' : 'lock', 'i-sm')}${w.visibility === 'space' ? 'Shared with the space' : 'Only you'}</span>`,
    ].filter(Boolean).join('<span class="work-meta__dot" aria-hidden="true">·</span>');
    let actions = '';
    if (w.status !== 'generating' || live) { try { actions = k.actions?.(w, ctx) || ''; } catch (e) { console.error(e); } }
    const more = moreItems(w).length ? iconBtn('more', 'More', { menu: 'work-more', data: { id: w.id } }) : '';
    // The identity block opens the page; its actions live in the top row with the trail (the title joins them once scrolled).
    return pageHeader({ title: shownTitle(w), lead: tile(w), heading: titleHtml, extra: editing ? '' : statusChip(w), desc: `<div class="work-meta">${meta}</div>`, actions: actions + more });
  }
  P.workItem = ({ params, query }) => {
    const w = workById(params.id);
    if (!w || !canSee(w)) {
      crumbs([{ label: 'Work', to: '/work' }, { label: 'Not available' }]);
      return scroller(`<div class="page page--narrow">${emptyState({ icon: w ? 'lock' : 'search', title: w ? 'You don’t have access to this' : 'This work doesn’t exist', desc: w ? 'It’s private, or only the teaching team of its space can see it. Ask the owner to share it.' : 'It may have been deleted.', actions: btn('Back to Work', { v: 'primary', href: '/work' }) })}</div>`);
    }
    const k = kindOf(w), ctx = ctxFor(w, query), sp = ctx.sp;
    crumbs(query.from === 'space' && sp ? [{ label: sp.name, to: '/space/' + sp.id }, { label: 'Work', to: `/space/${sp.id}?tab=work` }, { label: shownTitle(w) }] : [{ label: 'Work', to: '/work' }, { label: shownTitle(w) }]);
    // Sources the viewer can no longer open: all of them → nothing of it is shown; some → what came from them is hidden.
    const srcs = w.sources || [], lost = srcs.filter(id => !readable(id)).length;
    // A kind that saves as it goes shows its result while the run fills it in (`live`), in place of the chat turn.
    let body, live = '';
    if (w.status === 'generating') { runGen(w); try { live = k.live?.(w, ctx) || ''; } catch (e) { console.error(e); } }
    if (srcs.length && lost === srcs.length && w.status !== 'generating') body = emptyState({ icon: 'lock', title: 'You can no longer open the documents this was made from', desc: 'So none of it is shown here. Make a new one from documents you can open.', actions: btn('New chat', { v: 'primary', icon: 'message-plus', href: '/chat' }), boxed: true });
    else if (w.status === 'generating') body = live || genState(w, ctx);
    else if (w.status === 'failed') body = failState(w, ctx);
    else {
      try { body = k.render ? k.render(w, ctx) : emptyState({ icon: 'sparkles', title: 'This can’t be shown here yet', desc: `${esc(k.label)} needs a newer version of BoMesh.`, boxed: true }); }
      catch (e) { console.error(e); body = errorState({ title: 'This didn’t load', desc: String(e.message || e) }); }
      if (lost) body = `<div class="mb-16">${alertBox('default', 'Made partly from documents you can no longer open', 'What came from them is hidden.', '', { icon: 'lock' })}</div>${body}`;
      if (k.showNext?.(w, ctx) !== false) body += continueLine(w);
      if (made.has(w.id)) body = doneState(w, body);
    }
    let journeyHtml = '';
    try { journeyHtml = k.journey?.(w, ctx) || ''; } catch (e) { console.error(e); }
    const lay = typeof k.layout === 'function' ? k.layout(w, ctx) : k.layout;
    const layout = lay === 'wide' ? 'page--wide work-page--wide' : lay === 'doc' ? 'page--wide work-page--doc' : lay === 'focus' ? 'work-page work-page--focus' : lay === 'paper' ? 'work-page work-page--paper' : 'work-page';
    // A kind's side panel (the review's evidence) sits beside the page, non-modal, so the work stays usable while it's open.
    let panel = '';
    if ((live || !['generating', 'failed'].includes(w.status)) && (!srcs.length || lost < srcs.length)) { try { panel = k.panel?.(w, ctx) || ''; } catch (e) { console.error(e); } }
    return `<div class="split work-split"><div class="split__main">${scroller(`<div class="page ${layout}">${header(w, k, ctx, live)}${journeyHtml}${body}</div>`)}</div>${panel}</div>`;
  };
  AFTER.workItem = ({ params }) => {
    const w = workById(params.id); if (!w || !canSee(w)) return;
    const k = kindOf(w);
    if (w.status !== 'generating' || k.live) { try { k.after?.(w, ctxFor(w)); } catch (e) { console.error(e); } }
  };

  /* Rename: the title is the control. Enter or leaving it applies at once (Undo); an empty or unchanged title just closes.
     Idempotent (Enter re-renders, then the field loses focus). */
  A['work-rename'] = el => { const w = workById(el.dataset.id); if (!w || !canEdit(w)) return; S.ui.workItem = { renaming: w.id, name: w.title }; refresh(); };
  A['work-rename-cancel'] = () => { const u = ui('workItem'); if (!u.renaming) return; S.ui.workItem = {}; refresh(); };
  A['work-rename-done'] = el => {
    const u = ui('workItem'), w = workById(el.dataset.id); if (!w || u.renaming !== w.id) return;
    const name = el.value.trim(), prev = w.title;
    S.ui.workItem = {};
    if (!name || name === prev) { refresh(); return; }
    const evs = (D.events || []).filter(e => e.work === w.id), prevEv = evs.map(e => e.title);
    w.title = name; delete w.autoTitle; save(w); evs.forEach(e => (e.title = `${name.split(' — ')[0]} closes`)); refresh();
    toast(`Renamed to “${name}”`, { action: { label: 'Undo', run: () => { w.title = prev; evs.forEach((e, i) => (e.title = prevEv[i])); save(w); refresh(); } } });
  };

  /* More menu */
  function moreItems(w) {
    const k = kindOf(w), ctx = ctxFor(w), gen = w.status === 'generating' || w.status === 'failed', sp = ctx.sp, items = [];
    if (!gen) { try { items.push(...(k.menu?.(w, ctx) || [])); } catch (e) { console.error(e); } }
    if (!gen && ctx.canEdit) items.push({ label: 'Duplicate', icon: 'copy', run: () => duplicate(w) });
    if (!gen && !k.ownDownload && k.canDownload?.(w, ctx) !== false) {
      items.push({ label: 'Download as Word', icon: 'file-text', run: () => download(w, 'word') }, { label: 'Download as PDF', icon: 'download', run: () => download(w, 'pdf') });
      try { items.push(...(k.downloads?.(w, ctx) || [])); } catch (e) { console.error(e); }
    }
    if (!gen && ctx.isOwner && sp && w.status !== 'published') items.push(w.visibility === 'space' ? { label: 'Make private', icon: 'lock', run: () => setVisibility(w, 'private') } : { label: `Share to ${sp.name}`, icon: 'share', run: () => setVisibility(w, 'space') });
    if (ctx.isOwner) items.push(...(items.length ? [{ sep: true }] : []), { label: 'Delete', icon: 'trash', danger: true, run: () => remove(w) });
    return items;
  }
  MENUS['work-more'] = el => { const w = workById(el.dataset.id); return w ? moreItems(w) : []; };
  function duplicate(w) {
    const c = clone(w);
    Object.assign(c, { id: uid('w'), title: `${w.title} (copy)`, owner: me().id, status: ['published', 'in_review', 'changes', 'approved'].includes(w.status) ? 'draft' : w.status, visibility: 'private', created: Date.now(), updated: Date.now() });
    delete c.published; delete c.due; delete c.reviews;
    if (c.data?.attempts) c.data.attempts = [];
    if (c.data?.stats) c.data.stats = { attempts: 0, avg: 0, byQuestion: [] };
    works().unshift(c); audit('Duplicated work', w.title); go('/work/' + c.id);
    toast('Duplicated — this copy is private', { action: { label: 'Undo', run: () => { const i = works().indexOf(c); if (i >= 0) works().splice(i, 1); go('/work/' + w.id); } } });
  }
  function setVisibility(w, v) {
    const prev = w.visibility; w.visibility = v; save(w); audit(v === 'space' ? 'Shared work to space' : 'Made work private', w.title); refresh();
    toast(v === 'space' ? `Shared to ${spaceById(w.space)?.name || 'the space'}` : 'Now only you can see it', { action: { label: 'Undo', run: () => { w.visibility = prev; save(w); refresh(); } } });
  }
  /** Unpublished work goes at once (Undo brings it back); published work takes students' results with it, so that asks first. */
  function remove(w) {
    const run = () => {
      const i = works().indexOf(w); if (i < 0) return;
      works().splice(i, 1);
      const evs = (D.events || []).filter(e => e.work === w.id);
      if (evs.length) D.events = D.events.filter(e => e.work !== w.id);
      audit('Deleted work', w.title);
      go('/work');
      toast(`Deleted “${w.title}”`, { action: { label: 'Undo', run: () => { works().splice(Math.min(i, works().length), 0, w); if (evs.length) (D.events ??= []).push(...evs); refresh(); } } });
    };
    if (w.status !== 'published') { run(); return; }
    confirmAction({ title: `Delete “${w.title}”?`, body: 'Students lose access and their results are deleted.', confirm: 'Delete', danger: true, onConfirm: run });
  }

  /* ═══════════════ Exports ═══════════════ */
  X.worksVisible = worksVisible;
  X.workIcon = workIcon;
  X.work = { create, cite, cites, sourceBtn, readable, journey, continueLine, sourcePicker, docsForSpace, save, exportWord, exportPdf, download, downloadBtn, canEdit, canSee, ctxFor, myAttempt, statusChip, tile, byId: workById, audit, newButton, sourceLine, grid: workGrid, textOf, fail, viewing, play };
})();

/* Work — artifacts made with AI (study guides, quizzes, reviews, drafts). Work is where they are viewed and managed;
   they are made in New chat's conversations (features/chat-agent.js: a mode's turns) and changed there by saying so. This file is the kind-agnostic engine: the
   Work list, the item page shell (title, meta, status, more menu, generating state) and the shared citation drawer.
   Each kind registers its behaviour in WORK_KINDS (features/work-learning.js: quiz, guide · features/work-research.js:
   review, draft). Helpers other modules use live on X.work. */
(() => {
  'use strict';

  /* Drafts used to say "ready" while waiting for a reviewer; that state is "in_review" now. */
  const works = () => { const list = (D.works ??= []); list.forEach(w => { if (w.kind === 'draft' && w.status === 'ready') w.status = 'in_review'; }); return list; };
  const workById = id => works().find(w => w.id === id);
  /** A kind may hand one of its items to a variant with its own page (a draft whose text is a report:
      features/work-report.js). Asked by kind name alone, the kind itself answers. */
  const kindOf = w => { const k = WORK_KINDS[w?.kind || w]; return (w && typeof w === 'object' && k?.variant?.(w)) || k || { label: 'Work', icon: 'work', noun: 'work' }; };
  /** A kind's run words (making, writing, wrote, made): text, or the text for one item (a report's outline vs its writing). */
  const said = (w, key) => { const v = kindOf(w)[key]; return typeof v === 'function' ? v(w) : v; };
  const KIND_TONE = { quiz: 'accent', guide: 'success', review: 'warning', draft: 'accent' };
  /* A kind's accent on a Work card's icon square (tokens.css `--tone-<name>-bg/-fg`, the same as the web's `kindTone`). */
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
  const workIcon = kind => WORK_KINDS[kind]?.icon || 'work';
  const tile = (w, size = '') => itemIcon(kindOf(w).icon || 'work', KIND_TONE[w.kind] || 'accent', size);
  const summary = w => { try { return kindOf(w).summary?.(w) || kindOf(w).label; } catch (_) { return kindOf(w).label; } };
  /** Status as the viewer needs it: students see a published quiz as To do / Done. */
  function statusChip(w) {
    if (w.kind === 'quiz' && w.status === 'published' && !canEdit(w)) {
      const a = myAttempt(w);
      if (a) return chip(`Done · ${a.score}/${a.total}`, { tone: 'success', variant: 'tertiary', dot: true });
      if (w.due && w.due < Date.now()) return chip('Closed', { dot: true });
      return chip('To do', { tone: 'warning', dot: true });
    }
    // Stopped with questions written: they are kept, and the writing goes on from them.
    if (w.status === 'failed' && kindOf(w).held?.(w, ctxFor(w))) return chip('Stopped', { dot: true });
    return STATUS.work[w.status] ? status('work', w.status) : '';
  }
  const spaceTag = sp => sp ? `<span class="work-space"><span class="space-dot" style="background:${esc(sp.color || 'var(--accent)')}" aria-hidden="true"></span><span class="truncate">${esc(sp.code || sp.name)}</span></span>` : '';
  /** What a card says about a work (web `cardFace`): how a quiz is taken, or what it is, on top (a quiz's made name starts
      with it: that part is dropped from the title); what is inside — a quiz's topics, a report's own title (else the kind
      of report); and how long it is. */
  const MADE_NAME = /^(?:(Practice|Luyện tập)|Mock exam|Thi thử)\s+[—–-]\s+(?=\S)/;
  const LOOKS = { practice: ['Practice', 'check-circle', 'amber'], exam: ['Mock exam', 'clock', 'purple'], report: ['Report', 'file-text', 'blue'] };
  const isReport = w => !!X.report?.isReport(w);
  function cardFace(w) {
    const name = shownTitle(w), k = WORK_KINDS[w.kind] || kindOf(w);
    const kind = { look: 'kind', label: k.label || 'Work', icon: k.icon || 'work', tone: KIND_LOOK[w.kind] || 'purple', title: name, detail: '', size: '' };
    const as = look => { const [label, icon, tone] = LOOKS[look]; return { look, label, icon, tone }; };
    if (w.kind === 'quiz') {
      const made = MADE_NAME.exec(name), look = made ? (made[1] ? 'practice' : 'exam') : kindOf(w).standing?.(w)?.format, qs = w.data?.questions || [];
      return { ...kind, ...(LOOKS[look] ? as(look) : {}), title: name.replace(MADE_NAME, ''), detail: [...new Set(qs.map(q => q.topic).filter(Boolean))].join(', '), size: qs.length ? plural(qs.length, 'question') : '' };
    }
    if (isReport(w)) {
      const r = w.data?.report, own = r?.cover?.title?.trim() || '', n = (r?.sections || []).filter(s => s.level === 1 && s.numbered).length;
      return { ...kind, ...as('report'), detail: own && fold(own) !== fold(name) ? own : r?.cover?.kind_label || '', size: n ? plural(n, 'chapter') : '' };
    }
    return kind;
  }
  /** The card's top line: what it is and how long. `headed`: the section's heading already says what it is, so only a mock
      exam (its section holds practice too) still does. */
  const cardLine = (f, headed) => [headed && f.look !== 'exam' && f.size ? '' : f.label, f.size].filter(Boolean);
  const cardLabel = (f, words = [f.label]) => `<span class="wl-label tt--${f.tone}">${ic(f.icon)}<span>${words.map(t => `<span>${esc(t)}</span>`).join('<span aria-hidden="true"> · </span>')}</span></span>`;
  /** The other quizzes of a card's name (web `WorkMore`), in a menu: a document practised again and again is one card. */
  const moreOf = (w, more) => { const n = more?.get(w.id)?.length; return n ? btn(`${fmtNum(n)} more`, { v: 'ghost', size: 'sm', iconRight: 'chevron-down', cls: 'wl-more', menu: 'work-card-set', data: { ids: more.get(w.id).map(x => x.id).join(' ') } }) : ''; };
  MENUS['work-card-set'] = el => el.dataset.ids.split(' ').map(workById).filter(Boolean).map(w => {
    const f = cardFace(w), s = kindOf(w).standing?.(w);
    return { label: cardLine(f, true).join(' · '), icon: f.icon, meta: [s ? (s.taking ? `Question ${s.at}/${s.total}` : `${s.correct}/${s.total}`) : '', rel(w.updated)].filter(Boolean).join(' · '), run: () => go('/work/' + w.id) };
  });
  /** The one Work grid card (Work page, a space's Work tab; docs/DESIGN_SYSTEM.md › Work grid card): on top what it is
      and how long, in its accent (`cardLine`); the title (two lines at most) — the link, stretched over the card; what is
      inside, two lines; at the foot when it changed and, on the right, only a state worth saying and the other quizzes of
      its name. Icon-only actions on the top-right, the owner's only, on hover or focus (always on touch): Stop while it is
      made, else ⋯ (Open the conversation · Delete). o.from comes back to the space; o.headed: the section says what the
      cards are; o.more: the quizzes folded under each card. */
  function gridCard(w, o = {}) {
    const live = w.status === 'generating', mine = isOwner(w), f = cardFace(w), others = moreOf(w, o.more);
    const act = !mine ? '' : live ? iconBtn('stop', 'Stop', { size: 'sm', act: 'work-stop', data: { id: w.id } }) : iconBtn('more', 'More', { size: 'sm', menu: 'work-card-more', data: { id: w.id } });
    return `<li class="${cx('wl-card', others && 'wl-card--set')}" data-reveal-root${live ? ` data-work="${esc(w.id)}"` : ''}>
      ${cardLabel(f, cardLine(f, o.headed))}
      <a class="wl-card__title" href="#/work/${esc(w.id)}${o.from ? '?from=' + esc(o.from) : ''}" translate="no">${esc(f.title)}</a>
      ${f.detail ? `<p class="wl-card__detail" translate="no">${esc(f.detail)}</p>` : ''}
      <div class="wl-card__foot">${live ? '' : `<span class="wl-card__meta">${esc(rel(w.updated))}</span>`}${cardStatus(w)}${others}</div>
      ${act ? `<span class="wl-card__acts reveal-on-hover">${act}</span>` : ''}
    </li>`;
  }
  /** The state at the card's foot, only when there is one worth saying: the run's live step (the chat's orbiting dots and
      sweeping label); Not created; a quiz: Draft / Published for its space's staff, else where the viewer stands once
      they started it (the question they are on, their score); a draft in review, changes requested, approved. */
  function cardStatus(w) {
    if (w.status === 'generating') {
      const step = X.flow.current(w.gen?.steps);
      return `<span class="wl-pill--live chat-steps__live">${X.flow.THINK}<span class="chat-steps__label truncate">${step ? X.flow.labelHtml(step) + (step.count ? ' ' + X.flow.countHtml(step) : '') : `<span>${esc(said(w, 'making') || 'Generating')}</span>`}</span></span>`;
    }
    if (w.status === 'failed') return chip('Not created', { tone: 'danger', icon: 'alert-circle' });
    if (w.kind === 'quiz' && !isSpaceStaff(spaceById(w.space))) return ring(kindOf(w).standing?.(w));
    const s = STATUS.work[w.status];
    return s && s[1] !== WORK_KINDS[w.kind]?.label ? status('work', w.status) : '';
  }
  /** Where the viewer stands on a quiz: the part done as a ring, then the words. */
  function ring(s) {
    if (!s) return '';
    const part = s.taking ? (s.at - 1) / s.total : s.correct / s.total;
    const words = s.taking ? `<span>Question ${s.at}/${s.total}</span>` : `<span>${s.correct}/${s.total}</span>`;
    return `<span class="${cx('wl-ring', !s.taking && 'is-done')}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/>${part > 0 ? `<circle cx="12" cy="12" r="9" pathLength="100" stroke-dasharray="${part * 100} 100"/>` : ''}</svg>${words}</span>`;
  }
  /** Quizzes in the middle (web `GoOn`): each a wide card with where the viewer is and the words that lead back in (the
      title is the link, stretched over the card). No heading: *Keep going* on the card says it. */
  const goOn = (list, more) => `<ul class="wl-goon" aria-label="Keep going">${list.map(w => {
    const f = cardFace(w), s = kindOf(w).standing(w);
    return `<li class="wl-go tt--${f.tone}"><div class="wl-go__top">${cardLabel(f)}${moreOf(w, more)}</div>
      <a class="wl-go__title" href="#/work/${esc(w.id)}" translate="no">${esc(f.title)}</a>
      ${f.detail ? `<p class="wl-go__detail" translate="no">${esc(f.detail)}</p>` : ''}
      <div class="wl-go__foot"><span class="wl-go__track" aria-hidden="true"><span style="width:${(s.at - 1) / s.total * 100}%"></span></span><span class="num">Question ${s.at}/${s.total}</span><span class="wl-go__on" aria-hidden="true"><span>Keep going</span>${ic('arrow-right')}</span></div>
    </li>`;
  }).join('')}</ul>`;
  /** My work that couldn't be made (web `FailedWork`): one line, folded; each opens its page (Try again) or is deleted. */
  const failedLine = list => `<details class="wl-failed"><summary>${ic('alert-circle', 'i-sm')}<span>${fmtNum(list.length)} couldn’t be made</span>${ic('chevron-down', 'i-sm wl-failed__chev')}</summary><ul>${list.map(w => `<li class="wl-failed__row"><a class="wl-failed__title truncate" href="#/work/${esc(w.id)}" translate="no">${esc(shownTitle(w))}</a><span class="wl-failed__meta"><span>${esc((WORK_KINDS[w.kind] || kindOf(w)).label)}</span><span aria-hidden="true"> · </span><span>${esc(rel(w.updated))}</span></span>${iconBtn('trash', 'Delete', { size: 'sm', act: 'work-card-delete', data: { id: w.id } })}</li>`).join('')}</ul></details>`;
  A['work-card-delete'] = el => { const w = workById(el.dataset.id); if (w && isOwner(w)) remove(w, { leave: false }); };
  /* The card's ⋯: what its owner does to a work without opening it. */
  MENUS['work-card-more'] = el => {
    const w = workById(el.dataset.id); if (!w || !isOwner(w)) return [];
    const chat = w.conv && convById(w.conv) ? [{ label: 'Open the conversation', icon: 'message', run: () => go('/chat/' + w.conv) }, { sep: true }] : [];
    return [...chat, { label: 'Delete', icon: 'trash', danger: true, run: () => remove(w, { leave: false }) }];
  };
  const workGrid = (list, o) => `<ul class="wl-grid">${list.map(w => gridCard(w, o)).join('')}</ul>`;
  /** The cards while the list loads: the same cards (the top line, the title, what is inside, the foot), so nothing moves when they land. */
  const gridSkeleton = (n = 8) => { const bar = w => `<span class="skeleton skeleton--text" style="width:${w}"></span>`; return `<ul class="wl-grid" aria-busy="true" aria-label="Loading">${Array.from({ length: n }, (_, i) => `<li class="wl-card wl-card--skel"><span class="wl-label">${bar('84px')}</span><span class="wl-card__title">${bar(70 + (i * 7) % 24 + '%')}</span><span class="wl-card__detail">${bar(48 + (i * 13) % 30 + '%')}</span><span class="wl-card__foot">${bar(34 + (i * 11) % 16 + '%')}</span></li>`).join('')}</ul>`; };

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
  /** Documents grouped by collection: the space's materials (its bases, then documents linked from other bases); without a space, every collection I can read, My files included. */
  function docGroups(sp) {
    const kbs = sp ? (sp.kbs || []).map(kbById) : [...visibleKbs().filter(k => !k.personal), ...visibleKbs().filter(k => k.personal)];
    const groups = [...new Set(kbs)].filter(k => k && !k.archived && canReadKb(k)).map(kb => ({ name: kb.name, docs: docsIn(kb.id) }));
    const linked = sp && X.spaceLinkedDocs ? X.spaceLinkedDocs(sp) : [];
    if (linked.length) groups.push({ name: 'Linked from other collections', docs: linked });
    return groups.filter(g => g.docs.length);
  }
  const docsForSpace = sp => docGroups(sp).flatMap(g => g.docs);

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
  /** A change is saved at once, and lands in the work's copy in My files (features/library.js). */
  const save = w => { w.updated = Date.now(); X.myFiles?.work(w); persist(); };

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
  /** Is the work on screen — its page, or a card that shows its run (a Work list card, a chat thread's card)? */
  const onScreen = w => viewing(w) || !!document.querySelector(`[data-work="${CSS.escape(w.id)}"]`);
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
      } else { running.delete(w.id); const shown = onScreen(w); onDone(ev.error); if (shown && !viewing(w)) refresh(); return; }
      persist(); if (onScreen(w)) refresh();
    });
    running.set(w.id, handle);
  }
  /** Starts a piece of work and opens it; `quiet` keeps the page (a chat turn's create_quiz / create_report: its card in
      the thread opens it). `autoTitle`: the title was made from the sources' names (false: the person's own words, kept
      as typed). `conv`: the conversation that made it — where it is changed by saying so. */
  function create({ kind, workflow, title, space, sources = [], options = {}, quiet = false, autoTitle = true, conv = null }) {
    const wf = WORKFLOWS[workflow];
    kind = kind || wf?.kind;
    const w = {
      id: uid('w'), kind, workflow, title: title || kindOf(kind).label, autoTitle, space: space || null, owner: me().id, status: 'generating', ...(conv ? { conv } : {}),
      visibility: wf?.audience === 'staff' && space ? 'space' : 'private', created: Date.now(), updated: Date.now(), sources: [...sources], options: { ...options }, data: {}, gen: { pct: 0, started: Date.now(), fail: S.pageState === 'error' },
    };
    works().unshift(w);
    if (!quiet) go('/work/' + w.id);
    // Asked for in a conversation: its questions open beside the thread as they are written, never over an open panel.
    else if (kind === 'quiz' && conv && kindOf(w).beside) { const u = ui('chat', { panel: null, open: {}, edit: null, editText: '' }); u.panel ??= { conv, kind: 'quiz', work: w.id }; }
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
    try { w.data = k.settle?.(w, ctx) || k.generate?.(ctx) || {}; } catch (e) { console.error(e); w.data = {}; }
    // Too little in the documents for what was asked: say so; never invent content to reach it.
    if (k.isEmpty?.(w.data)) { w.data = {}; fail(w, 'thin'); return; }
    const init = typeof k.initialStatus === 'function' ? k.initialStatus(ctx) : k.initialStatus;
    w.status = init || (WORKFLOWS[w.workflow]?.audience === 'staff' ? 'draft' : 'ready');
    if (viewing(w)) made.set(w.id, { ms: Date.now() - (w.gen?.started || w.created), at: Date.now(), steps: w.gen?.steps || [] });
    delete w.gen; delete w.fail; w.updated = Date.now(); running.delete(w.id);
    X.myFiles?.work(w);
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
  function requestHtml(w, docs = false) {
    const k = kindOf(w), setup = (k.request?.(w) || [k.label]).filter(Boolean).map(p => tr(p) ?? p).join(' · '), focus = w.options?.focus;
    const chips = !docs ? '' : readSources(w).map(docById).map(d => X.chatFiles?.chip({ name: d.name, type: d.type, kind: 'ref', doc: d.id, ready: true }, 0, false) || '').join('');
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
  /** Just finished on this page: the run folded into one line (it opens to its steps), then the result. */
  function doneState(w, body) {
    const m = made.get(w.id), open = !!runUi().open[w.id], f = appear(m.at);
    const rows = open ? X.flow.rows(m.steps) : '';
    return `<section class="work-run" aria-label="${esc(madeLine(w))}">
      <div class="chat-flow work-run__flow"><div class="chat-flow__item chat-steps"><button type="button" class="chat-steps__toggle" data-act="work-run-open" data-id="${w.id}" aria-expanded="${open}">${ic(open ? 'chevron-down' : 'chevron-right', 'i-sm')}<span class="truncate"><span>${esc(madeLine(w))}</span> · <span class="num">${esc(runTime(m.ms))}</span></span></button></div>${rows}</div>
    </section><div class="work-run__result${f.cls}"${f.style}>${body}</div>`;
  }
  A['work-run-open'] = el => { const u = runUi(); u.open[el.dataset.id] = !u.open[el.dataset.id]; refresh(); };
  /* The time so far, a second at a time, in place (never announced). */
  /** Not created: the request, then the assistant's line says why — an error or a stop (Try again keeps everything) or
      too little to work from (add documents first). Work made in a conversation goes back to it (*Back to the
      conversation*: say what to change); older work in a mode's kind goes back to New chat in that mode (*Change setup* /
      *Add documents*); work no mode makes (a review, a study guide) only tries again. */
  function failState(w, ctx) {
    const thin = w.fail === 'thin', stopped = w.fail === 'stopped', mine = ctx.isOwner, M = X.chatModes, chat = !!(w.conv && convById(w.conv)), back = chat || !!M?.forKind(M.kindOfWork(w));
    const why = stopped ? '' : !thin ? 'Something went wrong on our side. Your setup is kept: try again, or change it first.'
      : (w.sources || []).length ? 'They don’t hold enough to work from. Add documents with more on the topic, then try again.' : 'Add a document on it, or try another topic.';
    const again = mine && !thin ? btn('Try again', { v: 'primary', size: 'sm', icon: 'retry', act: 'work-retry', data: { id: w.id } }) : '';
    const setup = !mine || !back ? '' : chat ? btn('Back to the conversation', { v: thin ? 'primary' : 'secondary', size: 'sm', icon: 'message', act: 'work-setup', data: { id: w.id } })
      : btn(thin ? 'Add documents' : 'Change setup', { v: thin ? 'primary' : 'secondary', size: 'sm', icon: thin ? 'plus' : 'sliders', act: 'work-setup', data: { id: w.id } });
    return `<section class="work-run" aria-label="${esc(failTitle(w))}">${requestHtml(w, true)}
      <div class="chat-flow work-run__flow"><div class="${cx('chat-flow__item is-work chat-step', !stopped && 'is-bad')}" role="${stopped ? 'status' : 'alert'}">${ic(stopped ? 'stop' : thin ? 'files' : 'alert-circle', 'i-sm')}<div class="grow"><span class="medium">${esc(failTitle(w))}</span>${why ? `<p class="work-run__why">${esc(why)}</p>` : ''}</div></div></div>
      ${again || setup ? `<div class="work-run__acts">${again}${setup}</div>` : ''}
    </section>`;
  }
  /** Where the work is changed: the conversation that made it, else New chat in its mode with its documents and space. */
  const backToSetup = w => X.chatModes.restore(w);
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
  /** A quiet way on, under a result: the same documents in New chat's other modes that make work. Never competes with the page's primary. */
  function continueLine(w) {
    // A kind the page's primary already offers (a comparison's "Draft from this review") isn't repeated here.
    const skip = kindOf(w).nextSkip || [], next = isOwner(w) ? (X.chatModes?.nextModes(w) || []).filter(x => !skip.includes(x.kind)) : [];
    if (!next.length) return '';
    return `<nav class="work-next" aria-label="Use these documents"><span class="work-next__label">Use these documents to</span>${next.map(x => `<a class="work-next__link" href="#${esc(x.href)}">${ic('message-plus', 'i-sm')}<span translate="no">${esc(x.label)}</span></a>`).join('')}</nav>`;
  }

  /* ═══════════════ /work ═══════════════ */
  /** /work — come back to what you made: one header row (the title; search and *Create new*, which opens New chat —
      where work is made), then what to go on with first: quizzes in the middle (*Keep going* on each, two at most, not
      while searching). The rest are cards, newest first, by what they are: In progress (my runs still going) · Practice
      and mock exams · Reports · Other · Shared with me; one group alone has no heading. My quizzes of one name show once:
      the one in the middle, else the newest, with the others in its menu. What couldn't be made is one folded line at
      the end. Search shows once there is work and matches titles. No work yet: one line saying what is made in New chat
      shows up here. */
  P.work = () => {
    const u = ui('workList'), vis = worksVisible();
    const search = vis.length || u.q ? searchField({ uiKey: 'workList', placeholder: 'Search work', cls: 'wl-search' }) : '';
    const head = pageHeader({ title: 'Work', actions: search + btn('Create new', { v: 'primary', icon: 'plus', act: 'chat-new' }) });
    // worksVisible() is newest first, the order people come back to work in.
    const rows = vis.filter(w => matchesQ('workList', shownTitle(w)));
    const groups = list => {
      const own = list.filter(isOwner), ready = own.filter(w => w.status !== 'generating' && w.status !== 'failed');
      const failed = own.filter(w => w.status === 'failed');
      // One card per quiz name (a space's quiz stands alone: it has its own publishing).
      const stacks = new Map(), more = new Map(), going = [], quizzes = [];
      ready.filter(w => w.kind === 'quiz').forEach(w => { const key = (!w.space && fold(cardFace(w).title)) || w.id; stacks.set(key, [...(stacks.get(key) || []), w]); });
      stacks.forEach(stack => {
        const taking = u.q ? null : stack.find(w => kindOf(w).standing?.(w)?.taking), lead = taking || stack[0];
        (taking && going.length < 2 ? going : quizzes).push(lead);
        if (stack.length > 1) more.set(lead.id, stack.filter(w => w !== lead));
      });
      const sets = [
        ['live', 'In progress', own.filter(w => w.status === 'generating')],
        ['quizzes', 'Practice and mock exams', quizzes, { headed: true }],
        ['reports', 'Reports', ready.filter(isReport), { headed: true }],
        ['other', 'Other', ready.filter(w => w.kind !== 'quiz' && !isReport(w))],
        ['shared', 'Shared with me', list.filter(w => !isOwner(w))],
      ].filter(s => s[2].length);
      const alone = sets.length === 1 && !going.length;
      return `<div class="${cx('wl-sections', arrival())}">${going.length ? goOn(going, more) : ''}${sets.map(([id, title, cards, o]) => (alone ? workGrid(cards, { more }) : `<section class="section" aria-labelledby="wl-${id}-h"><div class="section__header"><h2 class="section__title" id="wl-${id}-h">${esc(title)}</h2></div>${workGrid(cards, { ...o, more })}</section>`)).join('')}${failed.length ? failedLine(failed) : ''}</div>`;
    };
    const firstRun = () => `<p class="${cx('wl-first', arrival())}">Nothing here yet. What you make in New chat shows up here.</p>`;
    const body = gate({
      loading: () => gridSkeleton(),
      empty: firstRun,
      ok: () => (!vis.length ? firstRun() : rows.length ? groups(rows) : noMatches('workList', [], 'work')),
    });
    return `<div class="page page--wide wl-page">${head}${body}</div>`;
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
      // Made in a conversation: that is where it is changed by saying so.
      ctx.isOwner && w.conv && convById(w.conv) && `<a class="work-meta__chat" href="#/chat/${esc(w.conv)}">${ic('message', 'i-sm')}<span>Open the conversation</span></a>`,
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
    else if (w.status === 'failed') body = k.held?.(w, ctx) || failState(w, ctx);
    else {
      try { body = k.render ? k.render(w, ctx) : emptyState({ icon: 'work', title: 'This can’t be shown here yet', desc: `${esc(k.label)} needs a newer version of BoMesh.`, boxed: true }); }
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
  const SHAREABLE = ['quiz', 'draft', 'guide'];
  function moreItems(w) {
    const k = kindOf(w), ctx = ctxFor(w), gen = w.status === 'generating' || w.status === 'failed', sp = ctx.sp, items = [];
    if (!gen) { try { items.push(...(k.menu?.(w, ctx) || [])); } catch (e) { console.error(e); } }
    if (!gen && ctx.canEdit) items.push({ label: 'Duplicate', icon: 'copy', run: () => duplicate(w) });
    if (!gen && !k.ownDownload && k.canDownload?.(w, ctx) !== false) {
      items.push({ label: 'Download as Word', icon: 'file-text', run: () => download(w, 'word') }, { label: 'Download as PDF', icon: 'download', run: () => download(w, 'pdf') });
      try { items.push(...(k.downloads?.(w, ctx) || [])); } catch (e) { console.error(e); }
    }
    // A link that shows it to anyone, or to people invited by email (features/shares.js); the space is asked for apart.
    if (!gen && ctx.isOwner && SHAREABLE.includes(w.kind)) items.push(X.shares.menuItem('work', w.id));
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
  /** Unpublished work goes at once (Undo brings it back); published work takes students' results with it, so that asks
      first. From its page it goes back to Work; from a card (`leave: false`) the list stays where it is. */
  function remove(w, { leave = true } = {}) {
    const run = () => {
      const i = works().indexOf(w); if (i < 0) return;
      works().splice(i, 1);
      const evs = (D.events || []).filter(e => e.work === w.id);
      if (evs.length) D.events = D.events.filter(e => e.work !== w.id);
      audit('Deleted work', w.title);
      if (leave) go('/work'); else refresh();
      toast(`Deleted “${w.title}”`, { action: { label: 'Undo', run: () => { works().splice(Math.min(i, works().length), 0, w); if (evs.length) (D.events ??= []).push(...evs); refresh(); } } });
    };
    if (w.status !== 'published') { run(); return; }
    confirmAction({ title: `Delete “${w.title}”?`, body: 'Students lose access and their results are deleted.', confirm: 'Delete', danger: true, onConfirm: run });
  }

  /* ═══════════════ Exports ═══════════════ */
  X.worksVisible = worksVisible;
  X.workIcon = workIcon;
  X.work = { makingIn: conv => works().find(w => w.conv === conv && w.kind === 'quiz' && w.status === 'generating' && isOwner(w)) || null, create, cite, cites, sourceBtn, readable, journey, continueLine, docsForSpace, save, exportWord, exportPdf, download, downloadBtn, canEdit, canSee, ctxFor, myAttempt, statusChip, tile, byId: workById, audit, sourceLine, grid: workGrid, gridSkeleton, fail, viewing, play, kindOf, summary };
})();

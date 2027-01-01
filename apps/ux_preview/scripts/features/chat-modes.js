/* New chat's assistant modes (docs/NEW_CHAT.md › Modes): the modes the server lists for the caller (data/modes.js,
   WorkspaceAssistant.modes) as tabs over the one composer — Ask's: attach, Search in (everything, a space or chosen
   collections), send. Nothing here names a mode; the list is rendered as it comes. A mode changes the lead line, the
   composer's hint and the starters under it: a mode with a template kind shows that kind's templates as tiles, and a
   tile fills the composer with an editable request that names the template; the others show the assistant's examples.
   Sending starts a conversation in that mode (Conversation.mode) exactly like Ask — the thread, its notes, its sources
   and the cards of what it makes (features/chat.js, features/chat-agent.js) — and the conversation keeps the mode.
   - The mode lives in the address (/chat?mode=<key>&doc=a,b&space=s): it can be shared and Back returns to the previous
     one. Every way into a mode is such an address; `template=<key>` fills the composer with that template's request once,
     `q=` puts text in it once (a space's quiz, a study guide's quiz).
   - Switching keeps the composer as it is: the text, the files and Search in. The first mode is the default and keeps a
     plain address; with one mode there is no selector. */
(() => {
  'use strict';
  const MAX = 5;
  /** A server string in the interface language (data/modes.js keeps the server's Vietnamese with an English twin). */
  const txt = m => (m && (m[S.lang] || m.en || m.vi)) || '';
  const box = () => X.chat.composer('new');
  const st = () => ui('chatModes', { applied: null, appliedT: '', appliedQ: '', appliedS: '' });
  const ordered = () => [...(D.modes || [])].sort((a, b) => a.order - b.order);

  /* ═══════════════ The list (what the server answers) ═══════════════ */
  /** Is a kind's workflow on in this workspace (Settings › Workspace setup)? */
  const kindOn = kind => (curWs()?.workflows || wsTemplate().workflows).some(id => WORKFLOWS[id]?.kind === kind.toLowerCase());
  /** WorkspaceAssistant.modes: every mode whose `requires` modules are on and, with a template kind, whose kind's workflow
      is on — in order. CreateConversation refuses any other (FAILED_PRECONDITION). */
  const available = () => ordered().filter(m => m.requires.every(x => hasModule(x)) && (!m.templateKind || kindOn(m.templateKind)));
  const byKey = key => (D.modes || []).find(m => m.key === key) || null;
  const isOn = key => available().some(m => m.key === key);
  const current = (query = S.cur?.query || {}) => (isOn(query.mode) ? query.mode : available()[0]?.key || '');
  /** The default mode (the registry's first): a conversation in it shows no mode chip, New chat in it a plain address. */
  const isDefault = key => !key || key === ordered()[0]?.key;
  /** The mode whose templates are of this artifact kind (QUIZ, DRAFT): where work of that kind is made and continued. */
  const forKind = kind => available().find(m => m.templateKind === kind)?.key || null;
  /** A piece of Work as the artifact kind it is on the server (a report is a DRAFT; other drafts aren't a mode's). */
  const kindOfWork = w => (w?.kind === 'quiz' ? 'QUIZ' : X.report?.isReport(w) ? 'DRAFT' : null);

  /** New chat in a mode, with documents, a space and text to start from (nothing is sent). */
  function href(key, { docs = [], space = '', q = '', template = '' } = {}) {
    const p = [!isDefault(key) && ['mode', key], docs.length && ['doc', docs.join(',')], space && ['space', space], template && ['template', template], q && ['q', q]].filter(Boolean);
    return '/chat' + (p.length ? '?' + p.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2C/g, ',')}`).join('&') : '');
  }
  /** A quiz in a space: where a mode makes quizzes and the caller belongs to the space. Its staff make the quiz for students
      (workflow `quiz`: a draft shared with the teaching team, published from its page), a member a practice kept in it. */
  function quizIn(sp) {
    const key = forKind('QUIZ');
    if (!sp || !key || !spaceRole(sp)) return null;
    const staff = isSpaceStaff(sp), workflow = staff ? 'quiz' : 'practice-quiz';
    return workflowsFor(sp).some(w => w.id === workflow) ? { sp, staff, workflow, mode: key } : null;
  }

  /* ═══════════════ The address ═══════════════ */
  const ref = d => ({ name: d.name, type: d.type, kind: 'ref', doc: d.id, ready: true });
  const docIds = () => [...new Set(box().files.filter(f => f.doc && f.kind === 'ref').map(f => f.doc))];
  /** The address follows the composer (replace: choosing documents isn't a step Back should undo); the default mode's
      address stays plain. */
  function writeAddress() {
    if (S.cur?.r.page !== 'chats') return;
    const key = current(), q = new URLSearchParams(), ids = docIds(), sp = X.chat.holderSpace(box());
    if (!isDefault(key)) { q.set('mode', key); if (ids.length) q.set('doc', ids.join(',')); if (sp) q.set('space', sp.id); }
    st().applied = q.get('doc') || '';
    const path = '/chat' + (q.toString() ? '?' + q.toString().replace(/%2C/g, ',') : '');
    if (location.hash.slice(1) !== path) history.replaceState(null, '', '#' + path);
  }
  /** An address applies once what it carries: `doc` the documents (uploads in flight stay), `space` Search in, `template`
      the template's request, `q` the text. Returns the mode. */
  function sync(query) {
    const key = current(query), want = String(query.doc || ''), text = String(query.q || ''), tpl = String(query.template || ''), space = String(query.space || '');
    if (!space) st().appliedS = '';
    else if (st().appliedS !== space) { st().appliedS = space; const sp = spaceById(space); if (sp && spaceRole(sp) && hasModule('spaces')) X.chat.setSpace(box(), sp); }
    if (!tpl) st().appliedT = '';
    else if (st().appliedT !== tpl) { st().appliedT = tpl; const t = templateOf(key, tpl); if (t) box().draft = request(t).text; }
    if (!text) st().appliedQ = '';
    else if (st().appliedQ !== text) { st().appliedQ = text; box().draft = text; }
    if (want && st().applied !== want) {
      st().applied = want;
      const c = box(), docs = want.split(',').map(docById).filter(d => d && X.chat.canDoc(d) && !d.archived).slice(0, MAX);
      c.files = [...c.files.filter(f => !f.doc || f.kind !== 'ref'), ...docs.map(ref)].slice(0, MAX);
    }
    return key;
  }

  /* ═══════════════ Tabs ═══════════════ */
  /** Underline tabs, one per mode, its title only; the chosen mode's description is the lead line above them. */
  function selector(key) {
    const list = available(); if (list.length < 2) return '';
    const tabs = list.map(m => `<button type="button" class="tabs__tab" id="chat-mode-${esc(m.key)}" aria-pressed="${m.key === key}" data-act="chat-mode" data-value="${esc(m.key)}">${esc(txt(m.title))}</button>`).join('');
    return `<div class="chat-modes"><nav class="tabs tabs--secondary chat-modes__tabs" aria-label="Mode"><div class="tabs__list" role="group">${tabs}</div></nav></div>`;
  }
  A['chat-mode'] = el => {
    const key = el.dataset.value; if (!isOn(key) || key === current()) return;
    X.chatFiles.dropSample(box()); // a quick start of this mode, untouched, stays behind
    go(href(key, { docs: docIds(), space: X.chat.holderSpace(box())?.id || '' }));
  };
  /* Arrow keys move between the modes (Tab leaves the group). */
  document.addEventListener('keydown', e => {
    const t = e.target.closest?.('.chat-modes__tabs [data-act="chat-mode"]'); if (!t || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const all = [...t.parentNode.querySelectorAll('[data-act="chat-mode"]')], i = all.indexOf(t);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
    e.preventDefault(); all[n].focus();
  });

  /* ═══════════════ Starters: the mode's templates ═══════════════ */
  const templatesOf = mode => (mode?.templateKind ? (D.templates || []).filter(t => t.kind === mode.templateKind) : []);
  const templateOf = (key, tkey) => templatesOf(byKey(key)).find(t => t.key === tkey) || null;
  /** A template as a request the person can edit: its title, then its first example (the server's own words). `pick`:
      the example, selected so typing replaces it. */
  function request(t) {
    const head = `${txt(t.title)}: `, example = txt(t.examples?.[0]);
    return { text: head + example, pick: [head.length, head.length + example.length] };
  }
  /** A tile makes the composer ready to send (it never sends): a sample document that fits the template, attached, and the
      request that goes with it. A file of the person's own stays instead, with the same request for it. Without a sample:
      the template's title and first example, the example selected to be replaced. */
  A['cm-template'] = el => {
    const t = templateOf(current(), el.dataset.key); if (!t) return;
    const st = X.samples.startOf(t.key, txt(t.title), el.dataset.id || box().files.find(f => f.sample)?.sample), c = box();
    ui('cxStart', {}).key = t.key;
    if (st) {
      const mine = c.files.some(f => !f.sample);
      if (!mine) c.files = [{ name: st.name, type: 'pdf', kind: 'ref', sample: st.sample, prompt: st.prompt, own: st.own, ready: true }];
      c.draft = mine ? st.own : st.prompt; refresh(); X.chat.focusComposer(); return;
    }
    const r = request(t); c.draft = r.text; refresh();
    requestAnimationFrame(() => { const i = $('#chat-input'); if (!i) return; i.focus({ preventScroll: true }); i.setSelectionRange(...r.pick); });
  };

  /** Another real document for the template that is open: it takes the attached one's place, with its own request. */
  /** Back to the templates: the sample leaves with the request it brought, unless the request was rewritten. */
  A['cm-back'] = () => { const c = box(), at = c.files.find(f => f.sample); c.files = c.files.filter(f => !f.sample); if (at && c.draft === at.prompt) c.draft = ''; refresh(); X.chat.focusComposer(); };
  A['cm-doc'] = el => A['cm-template']({ dataset: { key: ui('cxStart', {}).key, id: el.dataset.id } });

  /* ═══════════════ Back into a mode from a piece of Work ═══════════════ */
  /** Change setup / Add documents / New quiz: the conversation the work was made in (where it is changed by saying so);
      work made before conversations made it opens New chat in its mode, with its documents, space and topic. */
  function restore(w) {
    const conv = w.conv && convById(w.conv);
    if (conv && X.chat.isMine(conv)) { go('/chat/' + conv.id); return; }
    const key = forKind(kindOfWork(w)); if (!key) { go('/chat'); return; }
    const docs = (w.sources || []).filter(id => X.chat.canDoc(docById(id))).slice(0, MAX);
    go(href(key, { docs, space: w.space && quizIn(spaceById(w.space)) ? w.space : '', q: w.options?.focus || '' }));
  }
  /** The other modes that make work, for the same documents (a quiet line under a result). */
  function nextModes(w) {
    const docs = (w.sources || []).filter(id => X.chat.canDoc(docById(id))).slice(0, MAX), own = kindOfWork(w);
    if (!docs.length) return [];
    return available().filter(m => m.templateKind && m.templateKind !== own).map(m => ({ key: m.key, kind: m.templateKind, label: txt(m.title), href: href(m.key, { docs }) }));
  }
  /** A conversation's mode, quietly by its title (none for the default mode). */
  function chip(conv) {
    const m = byKey(conv?.mode); if (!m || isDefault(m.key)) return '';
    return `<span class="chat-mode-chip" translate="no">${esc(txt(m.title))}</span>`;
  }

  X.chatModes = { available, byKey, isOn, current, isDefault, forKind, kindOfWork, txt, href, quizIn, sync, selector, templatesOf, restore, nextModes, chip, after: writeAddress };
})();

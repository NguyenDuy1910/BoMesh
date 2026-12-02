'use strict';
/* Prototype controls — outside the product. Demo workspace, persona, forced
   page state, theme, device width, end-to-end journeys, design system and
   data reset. */
const DEMO_WORKSPACES = [['ws-northwind', 'Northwind'], ['ws-finx', 'Finx'], ['ws-campus', 'UTE']];
const JOURNEYS = [
  { ws: 'ws-northwind', who: 'member', title: 'Sign in and ask a question', run: () => { S.signedIn = false; persist(); goThen(landing(), () => A['au-signin-open']?.()); } },
  { ws: 'ws-northwind', who: 'member', title: 'Session expires while you work', run: () => goThen('/knowledge', () => X.expireSession?.()) },
  { ws: 'ws-northwind', who: 'admin', title: 'Admin signs in from /signin', run: () => { S.signedIn = false; persist(); go('/signin'); } },
  { ws: 'ws-northwind', who: 'member', title: 'Start a conversation: ask or pick up', run: () => go('/chat') },
  { ws: 'ws-northwind', who: 'member', title: 'Verify where an answer came from', run: () => goThen('/chat/c1', () => A['cite-open']?.({ dataset: { msg: 'm2', n: '1' } })) },
  { ws: 'ws-northwind', who: 'member', title: 'Find verified sales material', run: () => go('/knowledge?subject=d-sales&trust=verified') },
  { ws: 'ws-northwind', who: 'member', title: 'Request access to restricted knowledge', run: () => goThen('/knowledge', () => A['kb-locked']?.()) },
  { ws: 'ws-northwind', who: 'member', title: 'Contribute a document and track it', run: () => goThen('/knowledge', () => A['contribute']?.()) },
  { ws: 'ws-northwind', who: 'member', title: 'Track my contributions', run: () => go('/contributions') },
  { ws: 'ws-northwind', who: 'member', title: 'Revise a document a reviewer sent back', run: () => go('/contributions?open=d-sub-2') },
  { ws: 'ws-northwind', who: 'member', title: 'Pick up a recent conversation', run: () => go('/chat/' + (myConvs()[0]?.id || '')) },
  { ws: 'ws-northwind', who: 'member', title: 'First-run product tour', run: () => X.startTour?.() },
  { ws: 'ws-northwind', who: 'member', title: 'Share a conversation with a link', run: () => goThen('/chat/c1', () => A['chat-share']?.({ dataset: { id: 'c1' } })) },
  { ws: 'ws-northwind', who: 'member', title: 'Read a conversation Ben shared with you', run: () => go('/s/sh-nw-c9') },
  { ws: 'ws-northwind', who: 'member', title: 'Join Finx from an invite link (signed out)', run: () => { S.signedIn = false; go('/s/' + X.demoShares.invite); } },
  { ws: 'ws-northwind', who: 'admin', title: 'Finish setting up knowledge (collections → classification → sources)', run: () => go(taxonomyHref()) },
  { ws: 'ws-northwind', who: 'admin', title: 'Create a collection and add files', run: () => goThen(studioHref('collections'), () => A['kb-create']?.()) },
  { ws: 'ws-northwind', who: 'admin', title: 'Process submissions, then review and publish them', run: () => go(docsHref('processing')) },
  { ws: 'ws-northwind', who: 'admin', title: 'Import concepts and publish the scheme', run: () => go(taxonomyHref()) },
  { ws: 'ws-northwind', who: 'admin', title: 'Merge a duplicate document', run: () => go(docsHref('all', { quality: 'duplicates' })) },
  { ws: 'ws-northwind', who: 'admin', title: 'Add a source', run: () => goThen(studioHref('sources'), () => A['src-connect']?.()) },
  { ws: 'ws-northwind', who: 'admin', title: 'Reconnect an expired account', run: () => go(studioHref('sources')) },
  { ws: 'ws-northwind', who: 'admin', title: 'Fix a failed sync', run: () => go('/overview') },
  { ws: 'ws-northwind', who: 'admin', title: 'Approve an access request', run: () => go('/people?tab=requests') },
  { ws: 'ws-northwind', who: 'admin', title: 'Add people and set their role', run: () => goThen('/people', () => A['member-add']?.()) },
  { ws: 'ws-northwind', who: 'admin', title: 'Invite people with a link', run: () => goThen('/people', () => A['sh-invite']?.({ dataset: { type: 'workspace' } })) },
  { ws: 'ws-northwind', who: 'admin', title: 'Turn on Spaces for Northwind', run: () => go('/settings?tab=setup') },
  { ws: 'ws-finx', who: 'engineer', title: 'Start a conversation: ask or pick up', run: () => go('/chat') },
  { ws: 'ws-finx', who: 'engineer', title: 'Ask how to get production access, then request it', run: () => go('/chat/fx-c1') },
  { ws: 'ws-finx', who: 'engineer', title: 'Request production access (rules checked first)', run: () => go('/requests/new?type=rt-prod') },
  { ws: 'ws-finx', who: 'engineer', title: 'Read an architecture decision with AI beside it', run: () => go('/doc/fx-eng-adr031') },
  { ws: 'ws-finx', who: 'engineer', title: 'Browse Banking Operations procedures', run: () => go('/knowledge?subject=d-ops') },
  { ws: 'ws-finx', who: 'engineer', title: 'Share a guide for review', run: () => goThen('/chat', () => A['contribute']?.()) },
  { ws: 'ws-finx', who: 'engineer', title: 'Fix a contribution the lead sent back', run: () => go('/contributions?open=fx-sub-10') },
  { ws: 'ws-finx', who: 'engineer', title: 'Draft ADR-042 from earlier decisions', run: () => go('/work/w-draft-adr042') },
  { ws: 'ws-finx', who: 'engineer', title: 'Pick up what you just read', run: () => go('/chat') },
  { ws: 'ws-finx', who: 'engineer', title: 'Keep related chats in a project', run: () => go('/projects') },
  { ws: 'ws-finx', who: 'engineer', title: 'Community: the guild’s onboarding path', run: () => go('/space/sp-fx-guild') },
  { ws: 'ws-finx', who: 'engineer', title: 'Community: what the guild learned from incidents', run: () => go('/space/sp-fx-guild?stage=g3') },
  { ws: 'ws-finx', who: 'lead', title: 'Review contributions to Payments Platform', run: () => go(docsHref('review')) },
  { ws: 'ws-finx', who: 'lead', title: 'Compare event streaming platforms', run: () => go('/work/w-review-stream') },
  { ws: 'ws-finx', who: 'lead', title: 'Manage who can see Payments Platform', run: () => go('/studio/collections/kb-fx-pay') },
  { ws: 'ws-finx', who: 'analyst', title: 'Find how a metric is defined', run: () => go('/knowledge?subject=t-metrics') },
  { ws: 'ws-finx', who: 'analyst', title: 'Ask about active customers', run: () => go('/chat/fx-c3') },
  { ws: 'ws-finx', who: 'analyst', title: 'Request production access without the training', run: () => go('/requests/new?type=rt-prod') },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Publish an updated procedure as a new version', run: () => go(docsHref('review', { sel: 'fx-sub-4' })) },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Teach classification from reviewers’ corrections', run: () => go(taxonomyHref('suggestions')) },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Confirm concepts the classifier suggested', run: () => go(taxonomyHref('suggestions')) },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Follow every document from upload to searchable', run: () => go(docsHref('all')) },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Choose which of 1,200 uploaded documents to process', run: () => go(docsHref('processing', { state: 'pending' })) },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Fix a document that couldn’t be processed', run: () => go(docsHref('processing', { state: 'failed' })) },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Keep policies verified and tagged', run: () => go(docsHref('all', { quality: 'reverify' })) },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Work the Risk & Compliance queue', run: () => go('/requests?tab=queue') },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Close a knowledge gap people hit', run: () => go('/overview') },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Configure the workspace', run: () => go('/settings?tab=setup') },
  { ws: 'ws-finx', who: 'wsadmin', title: 'Manage the workspace’s invite links', run: () => goThen('/people', () => A['sh-invite']?.({ dataset: { type: 'workspace' } })) },
  { ws: 'ws-campus', who: 'newstudent', title: 'First week: what to ask, read and save', run: () => go('/chat') },
  { ws: 'ws-campus', who: 'student', title: 'Find a form on the university map (faculty › department › major)', run: () => go('/knowledge/map') },
  { ws: 'ws-campus', who: 'lecturer', title: 'Look after your department’s materials on the knowledge map', run: () => go('/knowledge/map') },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Check how faculties, offices and forms are organised', run: () => go('/knowledge/map') },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Choose which of 1,000 digitised records to process', run: () => go(docsHref('processing', { state: 'pending' })) },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Publish a change to the classification schemes', run: () => go(taxonomyHref('domain')) },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Confirm what the classifier left for review', run: () => go(taxonomyHref('suggestions')) },
  { ws: 'ws-campus', who: 'student', title: 'Search “khóa luận” and pick what you meant', run: () => go('/knowledge?q=kh%C3%B3a%20lu%E1%BA%ADn') },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Make UTE public so applicants can join', run: () => { utePublic(false); go('/settings'); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Browse UTE signed out, sign in to open a document', run: () => { visitUte(); go('/knowledge'); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Ask the assistant as a visitor', run: () => { visitUte(); go('/chat'); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Join UTE while signed in, then ask about admissions', run: () => { utePublic(true); leaveWorkspace('ws-campus'); go('/chat'); } },
  { ws: 'ws-campus', who: 'student', title: 'Community: a study path built from the course documents', run: () => { X.spaceAsOf?.('sp-ute-trr', false); go('/space/sp-ute-trr'); } },
  { ws: 'ws-campus', who: 'student', title: 'Community: learn one stage, then review it', run: () => { X.spaceAsOf?.('sp-ute-trr', false); go('/space/sp-ute-trr?stage=s4&view=review'); } },
  { ws: 'ws-campus', who: 'student', title: 'Community: a reading path for a research group', run: () => go('/space/sp-ute-nckh') },
  { ws: 'ws-campus', who: 'student', title: 'Community lifecycle 1: the assistant builds the path from the admin’s documents', run: () => { X.spaceAsOf?.('sp-ute-trr', true); goThen('/space/sp-ute-trr', () => X.spacePathBuild?.('sp-ute-trr')); } },
  { ws: 'ws-campus', who: 'student', title: 'Community lifecycle 2: today, with members’ documents and discussions', run: () => { X.spaceAsOf?.('sp-ute-trr', false); go('/space/sp-ute-trr'); } },
  { ws: 'ws-campus', who: 'student', title: 'Community: read a study guide members made', run: () => go('/space/sp-ute-trr?tab=discussions&post=po-trr-sg') },
  { ws: 'ws-campus', who: 'student', title: 'Community: stuck on a question, ask the group', run: () => go('/space/sp-ute-trr?tab=discussions&post=po-trr-4') },
  { ws: 'ws-campus', who: 'student', title: 'Community: share a useful answer from a private chat', run: () => goThen('/chat/ute-c6', () => { const c = convById('ute-c6'); X.spaceShareAnswer?.(c, c?.messages.find(m => m.role === 'assistant')); }) },
  { ws: 'ws-campus', who: 'newstudent', title: 'Community: look into an open study group and join', run: () => go('/space/sp-ute-trr') },
  { ws: 'ws-campus', who: 'lecturer', title: 'Community: create one with a name, a purpose and documents', run: () => goThen('/spaces', () => A['sp-create']?.({ dataset: {} })) },
  { ws: 'ws-northwind', who: 'operator', title: 'Create a workspace for a customer', run: () => goThen('/p/workspaces', () => A['pws-create']?.()) },
  { ws: 'ws-northwind', who: 'operator', title: 'Investigate degraded processing', run: () => go('/p/health') },
  { ws: 'ws-northwind', who: 'operator', title: 'Check indexing health without seeing content', run: () => go('/p/indexing') },
];
/** The demo's starting point for UTE: private (only invited people join) or public. People who already joined stay members. */
function utePublic(on) {
  D.workspaces.find(w => w.id === 'ws-campus').visibility = on ? 'public' : 'private';
  persist();
}
/** UTE as a signed-out visitor sees it: public, the applicant not (yet) a member. */
function visitUte() { utePublic(true); leaveWorkspace('ws-campus'); S.signedIn = false; persist(); }
const personaLabel = k => PERSONAS[k]?.label || k;
function setPersona(p) {
  S.persona = p; S.ui.prefs = null; S.signedIn = true; S.expired = false; S.modal = null; persist();
  if (S.cur.r.mode === 'platform' && !isOperator()) go(landingRoute()); else refresh();
}
function renderProto() {
  const root = $('#proto-root'); if (!root) return;
  document.body.classList.add('has-proto'); // the bar always owns its band below the product
  if (S.protoMin) { root.innerHTML = `<div class="proto proto--min"><button type="button" class="proto__btn" data-act="proto-max" aria-label="Show prototype controls"><span class="proto__dot"></span>Prototype</button></div>`; return; }
  const stateable = ['workspace', 'platform'].includes(S.cur?.r.mode);
  const pb = (label, act, o = {}) => `<button type="button" class="proto__btn ${o.icon && !label ? 'proto__btn--icon' : ''}" ${act ? `data-act="${act}"` : ''} ${o.menu ? `data-menu="${o.menu}" aria-haspopup="menu" aria-expanded="false"` : ''} ${o.value ? `data-value="${o.value}"` : ''} ${o.pressed != null ? `aria-pressed="${o.pressed}"` : ''} ${o.tip ? `aria-label="${esc(o.tip)}" data-tip="${esc(o.tip)}"` : ''}>${o.icon ? ic(o.icon, 'i-sm') : ''}${label ? esc(label) : ''}</button>`;
  root.innerHTML = `<div class="proto" role="toolbar" aria-label="Prototype controls">
    <span class="proto__label"><span class="proto__dot" style="display:inline-block;margin-right:6px"></span>Prototype</span>
    ${DEMO_WORKSPACES.map(([id, l]) => pb(l, 'proto-ws', { value: id, pressed: S.ws === id || (id === 'ws-northwind' && S.ws === 'ws-nwfin') })).join('')}
    <span class="proto__sep"></span>
    ${personasForWs(S.ws).map(v => pb(personaLabel(v), 'proto-persona', { value: v, pressed: S.persona === v })).join('')}
    <span class="proto__sep"></span>
    ${pb(stateable ? ({ live: 'Live', loading: 'Loading', empty: 'Empty', error: 'Error' })[S.navLoading ? 'loading' : S.pageState] : 'State', '', { menu: 'proto-state', icon: 'layers' })}
    ${pb('', '', { menu: 'proto-appearance', icon: 'palette', tip: 'Mode and theme' })}
    ${pb('', 'proto-device', { value: 'desktop', icon: 'monitor', pressed: S.device === 'desktop', tip: 'Desktop' })}
    ${pb('', 'proto-device', { value: 'tablet', icon: 'tablet', pressed: S.device === 'tablet', tip: 'Tablet (834 px)' })}
    ${pb('', 'proto-device', { value: 'phone', icon: 'smartphone', pressed: S.device === 'phone', tip: 'Phone (390 px)' })}
    <span class="proto__sep"></span>
    ${pb('Journeys', '', { menu: 'journeys', icon: 'route' })}
    ${pb('', 'proto-design', { icon: 'palette', tip: 'Design system' })}
    ${pb('', 'proto-reset', { icon: 'retry', tip: 'Reset demo data' })}
    ${pb('', 'proto-min', { icon: 'chevron-down', tip: 'Hide prototype controls' })}
  </div>`;
}
A['proto-persona'] = el => { setPersona(el.dataset.value); toast(`Viewing as ${personaLabel(S.persona)} · ${me().name}`, { tone: 'accent', duration: 1800 }); };
A['proto-ws'] = el => { if (S.cur.r.mode === 'platform' || S.ws !== el.dataset.value) enterWorkspace(el.dataset.value); };
MENUS['proto-state'] = () => {
  const stateable = ['workspace', 'platform'].includes(S.cur?.r.mode);
  if (!stateable) return [{ section: 'Page state applies to app screens' }];
  return [{ section: 'Force page state' }, ...[['live', 'Live data'], ['loading', 'Loading'], ['empty', 'Empty'], ['error', 'Error']].map(([v, l]) => ({ label: l, checked: S.pageState === v && !S.navLoading, run: () => { S.pageState = v; S.navLoading = false; refresh(); } }))];
};
MENUS['proto-appearance'] = () => [
  ...X.appearance.menuItems(),
  { section: 'Quick themes' },
  ...['ink', 'bomesh', 'heroui', 'ocean', 'forest', 'midnight', 'lavender', 'sunset', 'graphite'].map(themeById).map(t => ({ html: `<span class="i theme-dot" style="background:${accentColor(t)}" aria-hidden="true"></span><span class="grow">${esc(t.label)}</span>`, checked: S.look.theme === t.id, run: () => A['look-theme']({ dataset: { value: t.id } }) })),
];
A['proto-device'] = el => {
  S.device = el.dataset.value; const f = $('#frame');
  f.classList.toggle('is-device', S.device !== 'desktop'); f.classList.toggle('is-tablet', S.device === 'tablet'); f.classList.toggle('is-phone', S.device === 'phone');
  document.body.classList.toggle('is-device', S.device !== 'desktop');
  S.menu = null; refresh();
};
A['proto-design'] = () => go('/design');
A['proto-min'] = () => { S.protoMin = true; persist(); renderProto(); };
A['proto-max'] = () => { S.protoMin = false; persist(); renderProto(); };
A['proto-reset'] = () => confirmAction({ title: 'Reset demo data?', body: 'Clears chats, documents, people, sources and settings you changed, and restores the original data.', confirm: 'Reset', danger: true, delay: 0, onConfirm: resetPrototype });
MENUS.journeys = () => {
  const out = [];
  DEMO_WORKSPACES.forEach(([ws, wl]) => {
    [...new Set(JOURNEYS.filter(j => j.ws === ws).map(j => j.who))].forEach(who => {
      out.push({ section: `${wl} · ${personaLabel(who)}` });
      JOURNEYS.filter(j => j.ws === ws && j.who === who).forEach(j => out.push({ label: j.title, run: () => {
        S.persona = who; S.ui = {}; S.signedIn = true; S.expired = false; S.modal = null;
        if (S.ws !== ws && !(ws === 'ws-northwind' && S.ws === 'ws-nwfin')) { S.ws = ws; applyTheme(); }
        persist(); j.run();
      } }));
    });
  });
  return out;
};

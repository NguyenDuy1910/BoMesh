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
  { ws: 'ws-northwind', who: 'member', title: 'Share a conversation with a link', run: () => goThen('/chat/c1', () => A['sh-share']?.({ dataset: { type: 'conversation', id: 'c1' } })) },
  { ws: 'ws-northwind', who: 'member', title: 'Read a conversation Ben invited you to', run: () => go('/s/' + X.demoShares.conversation) },
  { ws: 'ws-northwind', who: 'admin', title: 'Open a link that invites someone else', run: () => go('/s/' + X.demoShares.conversation) },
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
  { ws: 'ws-finx', who: 'engineer', title: 'Keep related chats in a project', run: () => go('/projects') },
  { ws: 'ws-finx', who: 'engineer', title: 'Learning F · Switch to the AWS study group: same template, another subject', run: () => go('/space/sp-fx-aws') },
  { ws: 'ws-finx', who: 'engineer', title: 'Learning · AWS: practise a scenario question', run: () => goLearn('sp-fx-aws', 1, { step: 'practice' }) },
  { ws: 'ws-finx', who: 'engineer', title: 'Learning · The guild’s onboarding, organized from its documents', run: () => go('/space/sp-fx-guild') },
  { ws: 'ws-finx', who: 'lead', title: 'Learning E · AWS: add new documents, see what changes', run: () => goThen('/space/sp-fx-aws', () => A['ln-add']?.({ dataset: { space: 'sp-fx-aws' } })) },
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
  { ws: 'ws-campus', who: 'newstudent', title: 'First use: see it work with samples', run: () => go('/chat') },
  { ws: 'ws-campus', who: 'newstudent', title: 'First use: answer a sample quiz, then use your own file', run: () => go('/samples/normalization-quick') },
  { ws: 'ws-campus', who: 'applicant', title: 'First use: look at samples without signing in', run: () => { visitUte(); go('/chat'); } },
  { ws: 'ws-campus', who: 'newstudent', title: 'Empty screens: Work before anything is made', run: () => goThen('/work', () => { S.pageState = 'empty'; S.navLoading = false; refresh(); }) },
  { ws: 'ws-campus', who: 'student', title: 'AI allowance: 82 % used', run: () => { D.aiQuota = { percent: 82, scope: 'member' }; go('/chat'); } },
  { ws: 'ws-campus', who: 'student', title: 'AI allowance: used up', run: () => { D.aiQuota = { percent: 100, scope: 'member' }; go('/chat'); } },
  { ws: 'ws-campus', who: 'student', title: 'AI allowance: the school’s is used up', run: () => { D.aiQuota = { percent: 100, scope: 'workspace' }; go('/chat'); } },
  { ws: 'ws-campus', who: 'student', title: 'Practise from an exam paper', run: () => go('/chat?mode=practice') },
  { ws: 'ws-campus', who: 'student', title: 'Share a quiz with a link', run: () => goThen('/work/w-ute-pr-c5', () => A['sh-share']?.({ dataset: { type: 'work', id: 'w-ute-pr-c5' } })) },
  { ws: 'ws-campus', who: 'student', title: 'Find a form on the university map (faculty › department › major)', run: () => go('/knowledge/map') },
  { ws: 'ws-campus', who: 'lecturer', title: 'Look after your department’s materials on the knowledge map', run: () => go('/knowledge/map') },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Check how faculties, offices and forms are organised', run: () => go('/knowledge/map') },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Choose which of 1,000 digitised records to process', run: () => go(docsHref('processing', { state: 'pending' })) },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Publish a change to the classification schemes', run: () => go(taxonomyHref('domain')) },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Confirm what the classifier left for review', run: () => go(taxonomyHref('suggestions')) },
  { ws: 'ws-campus', who: 'student', title: 'Search “khóa luận” and pick what you meant', run: () => go('/knowledge?q=kh%C3%B3a%20lu%E1%BA%ADn') },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Make UTE public so applicants can join', run: () => { utePublic(false); go('/settings'); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Browse UTE signed out, sign in to open a document', run: () => { visitUte(); go('/knowledge'); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Open a document link signed out, sign in to read it', run: () => { visitUte(); go('/doc/' + (sharedPool()[0]?.id || '')); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Ask the assistant as a visitor', run: () => { visitUte(); go('/chat'); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Join UTE while signed in, then ask about admissions', run: () => { utePublic(true); leaveWorkspace('ws-campus'); go('/chat'); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Practise a shared quiz without signing in', run: () => { S.signedIn = false; go('/s/' + X.demoShares.quiz); } },
  { ws: 'ws-campus', who: 'applicant', title: 'Read a shared report without signing in', run: () => { S.signedIn = false; go('/s/' + X.demoShares.report); } },
  { ws: 'ws-campus', who: 'lecturer', title: 'Learning A · Create a learning community: template, documents, AI setup', run: () => goThen('/spaces', () => A['sp-create']?.({ dataset: {} })) },
  { ws: 'ws-campus', who: 'lecturer', title: 'Learning state 1 · New community, no documents yet', run: () => demoLearning({ name: 'Ôn thi Xác suất thống kê', purpose: 'Ôn thi cuối kỳ Xác suất thống kê từ bài giảng và đề các năm.' }) },
  { ws: 'ws-campus', who: 'lecturer', title: 'Learning state 2 · Documents added, AI setup in progress (one scan unreadable)', run: () => demoLearning({ name: 'Toán rời rạc – Lớp 23CLC', purpose: 'Hiểu chắc sáu chương và luyện dạng bài của đề cuối kỳ.', docs: TRR_SEED, uploads: ['ute-up-scan', 'ute-up-notes'] }) },
  { ws: 'ws-campus', who: 'lecturer', title: 'Learning state 3 · Ready, before anyone has learned or shared', run: () => demoLearning({ name: 'Toán rời rạc – Lớp 24CLC', purpose: 'Hiểu chắc sáu chương và luyện dạng bài của đề cuối kỳ.', docs: TRR_SEED, instant: true }) },
  { ws: 'ws-campus', who: 'lecturer', title: 'Learning · Setup when the documents aren’t enough', run: () => demoLearning({ name: 'Nhóm học Toán rời rạc – K25', purpose: 'Học nhóm hằng tuần.', uploads: ['ute-up-lich'] }) },
  { ws: 'ws-campus', who: 'student', title: 'Learning state 4 · An active community: continue where you left off', run: () => go('/space/sp-ute-trr') },
  { ws: 'ws-campus', who: 'newstudent', title: 'Learning B · New member: look around, join, start the first unit', run: () => go('/space/sp-ute-trr') },
  { ws: 'ws-campus', who: 'student', title: 'Learning B · Read a unit and ask a question about it', run: () => goThen('/space/sp-ute-trr?unit=s3', () => A['sa-open']?.({ dataset: { space: 'sp-ute-trr', unit: 's3' } })) },
  { ws: 'ws-campus', who: 'student', title: 'Learning C · Practise: attempt, hint, check, review', run: () => go('/space/sp-ute-trr?unit=s3&step=practice') },
  { ws: 'ws-campus', who: 'student', title: 'Learning C · Review what didn’t go well', run: () => go('/space/sp-ute-trr?unit=s1&step=review') },
  { ws: 'ws-campus', who: 'student', title: 'Learning D · Share a useful explanation with the community', run: () => goThen('/space/sp-ute-trr?unit=s4', () => A['sa-open']?.({ dataset: { space: 'sp-ute-trr', unit: 's4', mode: 'explain', q: inLang('Explain the key ideas simply', 'Giải thích các ý chính cho dễ hiểu') } })) },
  { ws: 'ws-campus', who: 'student', title: 'Learning D · Share a chat answer with the community', run: () => goThen('/chat/ute-c6', () => { const c = convById('ute-c6'); X.spaceShareAnswer?.(c, c?.messages.find(m => m.role === 'assistant')); }) },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Learning E · State 5: add new documents, decide what changes', run: () => goThen('/space/sp-ute-trr', () => A['ln-add']?.({ dataset: { space: 'sp-ute-trr' } })) },
  { ws: 'ws-campus', who: 'campusadmin', title: 'Learning · Adjust the AI-organized units (optional)', run: () => goThen('/space/sp-ute-trr', () => A['ln-adjust']?.({ dataset: { space: 'sp-ute-trr' } })) },
  { ws: 'ws-campus', who: 'student', title: 'Learning · A research group organized without a syllabus', run: () => go('/space/sp-ute-nckh') },
  { ws: 'ws-northwind', who: 'operator', title: 'Create a workspace for a customer', run: () => goThen('/p/workspaces', () => A['pws-create']?.()) },
  { ws: 'ws-northwind', who: 'operator', title: 'Investigate degraded processing', run: () => go('/p/health') },
  { ws: 'ws-northwind', who: 'operator', title: 'Check indexing health without seeing content', run: () => go('/p/indexing') },
];
/* ── Learning community journeys (prototype tooling, not product controls) ── */
/** The documents the study group's organiser added on day one (data/communities.js). */
const TRR_SEED = ['ute-trr-syl', 'ute-trr-c1', 'ute-trr-c2', 'ute-trr-c3', 'ute-trr-c4', 'ute-trr-c5', 'ute-trr-c6', 'ute-trr-bt', 'ute-trr-de-2023', 'ute-trr-de-2024', 'ute-trr-de-2025', 'ute-trr-gk-2025'];
/** A new learning community created as the current persona, from Knowledge documents and sample uploads; setup runs (or,
    instant, is already done) exactly as after Create. */
function demoLearning({ name, purpose, docs = [], uploads = [], instant = false }) {
  const type = spaceTypeIds().find(t => !['office', 'course'].includes(t)) || 'study';
  const sp = { id: uid('sp'), template: 'learning', type, name, code: '', term: '', desc: purpose, purpose, color: '#2F6FB5', schedule: '', memberCount: 1, visibility: 'discoverable', join: 'open', kbs: [], members: [{ user: me().id, role: spaceType(type).roles[0][0] }], announcements: [], joinRequests: [], posts: [], pinned: [], created: Date.now() };
  D.spaces.push(sp);
  S.ui.protoLn = { uploads, picked: docs };
  const { docs: added, failed } = X.lnAddDocs('protoLn', sp);
  persist();
  if (added.length || failed.length) {
    X.lnSetup(sp.id, { failed: failed.map(d => d.id), instant });
    if (instant) sp.learning.setup.seen = true;
  }
  go('/space/' + sp.id);
}
/** Open the n-th unit (0-based) of a community's learning content. */
function goLearn(id, n, q = {}) {
  const u = X.learnView?.(spaceById(id))?.units[n];
  go(`/space/${id}${u ? '?' + new URLSearchParams({ unit: u.id, ...q }) : ''}`);
}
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
    ${pb((S.revealMode || 'new') === 'new' ? 'Answers: new' : 'Answers: current', '', { menu: 'proto-reveal', icon: 'eye', tip: 'How an answer appears while it is written' })}
    ${pb('', '', { menu: 'proto-appearance', icon: 'palette', tip: 'Mode and theme' })}
    ${pb(S.lang.toUpperCase(), '', { menu: 'lang', icon: 'globe', tip: 'Interface language' })}
    ${pb('', 'proto-device', { value: 'desktop', icon: 'monitor', pressed: S.device === 'desktop', tip: 'Desktop' })}
    ${pb('', 'proto-device', { value: 'tablet', icon: 'tablet', pressed: S.device === 'tablet', tip: 'Tablet (834 px)' })}
    ${pb('', 'proto-device', { value: 'phone', icon: 'smartphone', pressed: S.device === 'phone', tip: 'Phone (390 px)' })}
    <span class="proto__sep"></span>
    ${pb('Journeys', '', { menu: 'journeys', icon: 'route' })}
    ${(() => { const sp = S.cur?.r?.page === 'space' && spaceById(S.cur.params?.id); return sp?.illustrative ? `<span class="proto__label" data-tip="${esc('Course, exam and certification content in this community is invented for the prototype, not taken from real sources.')}">${ic('info', 'i-sm')}Illustrative content</span>` : ''; })()}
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
/* Compare how an answer appears while it is written: the new display (ready units, a fade) against today's client. */
MENUS['proto-reveal'] = () => [
  { section: 'Answer display' },
  { label: 'New: ready units, fade in', checked: (S.revealMode || 'new') === 'new', run: () => { S.revealMode = 'new'; refresh(); renderProto(); } },
  { label: 'Current: word by word', checked: S.revealMode === 'current', run: () => { S.revealMode = 'current'; refresh(); renderProto(); } },
];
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
        S.persona = who; S.ui = {}; delete D.aiQuota; S.signedIn = true; S.expired = false; S.modal = null;
        if (S.ws !== ws && !(ws === 'ws-northwind' && S.ws === 'ws-nwfin')) { S.ws = ws; applyTheme(); }
        persist(); j.run();
      } }));
    });
  });
  return out;
};

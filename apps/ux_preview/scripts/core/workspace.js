'use strict';
/* Workspace configuration. One BoMesh platform; each workspace picks a
   template (Enterprise, Campus …) that decides which modules are on, the
   space types people organise work in, the AI workflows offered and the
   personas the demo shows. Admins can override modules per workspace
   (Settings → Workspace setup). Feature code asks hasModule(), spaceType(),
   workflowsFor() — never "is this UTE?". */

/** Space types, reusable across templates. roles: [key, label]; staff: roles that run the space (answer questions, publish work, handle requests). */
const SPACE_TYPES = {
  course: { label: 'Course', plural: 'Courses', icon: 'graduation', roles: [['lecturer', 'Lecturer'], ['ta', 'Teaching assistant'], ['student', 'Student']], staff: ['lecturer', 'ta'], join: 'enrolled', desc: 'Materials, assessments and Q&A for one class.' },
  research: { label: 'Research group', plural: 'Research', icon: 'flask', roles: [['pi', 'Principal investigator'], ['researcher', 'Researcher'], ['member', 'Member']], staff: ['pi', 'researcher'], join: 'request', desc: 'A shared paper library, reviews and drafts for a lab or project.' },
  office: { label: 'Office', plural: 'Offices', icon: 'building', roles: [['head', 'Head'], ['staff', 'Staff']], staff: ['head', 'staff'], join: 'open', desc: 'A service team people send requests to.' },
  team: { label: 'Team', plural: 'Teams', icon: 'users', roles: [['lead', 'Lead'], ['member', 'Member']], staff: ['lead'], join: 'request', desc: 'A group that works from shared knowledge.' },
  project: { label: 'Project', plural: 'Projects', icon: 'route', roles: [['owner', 'Owner'], ['member', 'Member']], staff: ['owner'], join: 'request', desc: 'Time-bound work with its own sources and outputs.' },
  study: { label: 'Study group', plural: 'Study groups', icon: 'book', roles: [['organiser', 'Organiser'], ['member', 'Member']], staff: ['organiser'], join: 'open', desc: 'People preparing together for one goal: practice, questions and the materials members share.' },
  practice: { label: 'Community of practice', plural: 'Communities of practice', icon: 'lightbulb', roles: [['steward', 'Steward'], ['member', 'Member']], staff: ['steward'], join: 'request', desc: 'People who share a craft across teams: decisions, lessons and how-tos.' },
};
/** Community templates: the experience a community is built on (docs/COMMUNITY.md). A template fixes the page, its sections
    and the interaction model; the content comes from the community's documents. Only Learning exists for now. */
const COMMUNITY_TEMPLATES = {
  learning: { label: 'Learning community', icon: 'graduation', desc: 'Members learn from shared documents. AI organizes them into learning units with sources and practice; members ask, practise and share what helps.' },
};

/** AI workflows: outcome-focused tasks that produce a saved piece of Work. Implemented by features/work*.js. */
const WORKFLOWS = {
  'study-guide': { label: 'Study guide', desc: 'A summary, key terms and self-check questions from the materials you pick.', icon: 'book', kind: 'guide', spaceTypes: ['course'], audience: 'member' },
  'practice-quiz': { label: 'Practice quiz', desc: 'Test yourself on chosen materials. Every answer explains itself with a source.', icon: 'check-circle', kind: 'quiz', spaceTypes: ['course'], audience: 'member' },
  'quiz': { label: 'Quiz for students', desc: 'Generate questions with an answer key and sources, edit, then publish to the course.', icon: 'list', kind: 'quiz', spaceTypes: ['course'], audience: 'staff' },
  'review': { label: 'Evidence review', desc: 'Compare papers, vendors or options side by side; every cell cites its evidence.', icon: 'table', kind: 'review', spaceTypes: ['research', 'project', 'team'], audience: 'any' },
  'draft': { label: 'Draft a document', desc: 'A first draft grounded in your sources — proposals, decision records, announcements.', icon: 'pencil', kind: 'draft', spaceTypes: null, audience: 'any' },
};

/** Capabilities: what members can make from a space's documents. Reusable and domain-neutral — a space never has an AI feature of
    its own. Each runs in an existing surface with the space as its scope: New chat today (the space's collections plus the picked
    documents as references), Work's workflow when that module returns. Where one is offered comes from the workspace's own
    classification, never from the space's name:
      signals   words matched against the labels (preferred and alternative, any language) of the documents' accepted concepts;
                with signals the capability needs `min` documents that carry one, without them `min` documents of any kind;
      purposes  space types it naturally follows from (ordering only, never a gate);
      prompt(f) the request as the person would type it, in the interface language; f = the focus topic's name or ''. */
const CAPABILITIES = {
  practice: { label: 'Practice questions', icon: 'check-circle', signals: ['exam', 'exercise', 'problem set', 'đề thi', 'bài tập'], min: 1, purposes: ['course', 'study'],
    desc: 'Questions taken from the shared exams and exercises, each with its source. Any new question is marked as AI-generated.',
    prompt: f => inLang(`Give me 5 practice questions${f ? ` on ${f}` : ''} from the selected documents. Use questions that appear in them first and cite the source of each; mark any question you write yourself as AI-generated practice. Don’t predict what the next exam will ask.`,
      `Cho mình 5 câu luyện tập${f ? ` về ${f}` : ''} từ các tài liệu đã chọn. Ưu tiên câu hỏi có sẵn trong tài liệu và ghi nguồn từng câu; câu nào bạn tự soạn thì đánh dấu “Luyện tập do AI tạo”. Đừng dự đoán đề thi sắp tới.`) },
  'study-guide': { label: 'Study guide', icon: 'book', signals: ['lecture', 'syllabus', 'slides', 'bài giảng', 'đề cương', 'giáo trình'], min: 1, purposes: ['course', 'study'],
    desc: 'Key ideas, terms and worked examples from the lectures and syllabus, in the order they are taught.',
    prompt: f => inLang(`Make a study guide${f ? ` for ${f}` : ''} from the selected documents: the key ideas in the order they are taught, the terms to know and one worked example each, with sources.`,
      `Soạn đề cương ôn tập${f ? ` cho phần ${f}` : ''} từ các tài liệu đã chọn: các ý chính theo thứ tự bài giảng, thuật ngữ cần nhớ và một ví dụ có lời giải cho mỗi ý, kèm nguồn.`) },
  'exam-analysis': { label: 'Exam analysis', icon: 'chart', signals: ['exam', 'đề thi'], min: 2, purposes: ['course', 'study'],
    desc: 'Which topics and question types past papers asked, paper by paper. What appeared before, never a forecast.',
    prompt: f => inLang(`Analyse the selected past papers${f ? ` for ${f}` : ''}: which topics and question types each one asked, and how often, with sources. Describe what appeared; don’t predict the next exam.`,
      `Phân tích các đề đã chọn${f ? ` cho phần ${f}` : ''}: mỗi đề hỏi chủ đề và dạng bài nào, xuất hiện bao nhiêu lần, kèm nguồn. Chỉ mô tả những gì đã ra, không dự đoán đề sắp tới.`) },
  literature: { label: 'Literature overview', icon: 'flask', signals: ['paper', 'research paper', 'bài báo'], min: 2, purposes: ['research'],
    desc: 'What the papers say about a question, paper by paper: method, data and results.',
    prompt: f => inLang(`Give me a literature overview${f ? ` on ${f}` : ''} from the selected papers: for each, the method, the data and the main result, then where they agree and disagree.`,
      `Tổng quan các bài báo đã chọn${f ? ` về ${f}` : ''}: với mỗi bài, phương pháp, dữ liệu và kết quả chính; sau đó các điểm thống nhất và khác biệt.`) },
  lessons: { label: 'Lessons from incidents', icon: 'shield', signals: ['postmortem', 'incident'], min: 1, purposes: ['team', 'project', 'practice'],
    desc: 'What went wrong, what changed afterwards and what still applies today.',
    prompt: f => inLang(`From the selected documents, what went wrong${f ? ` around ${f}` : ''}, what changed afterwards and which of those changes still apply?`,
      `Từ các tài liệu đã chọn, điều gì đã xảy ra${f ? ` liên quan đến ${f}` : ''}, sau đó đã thay đổi gì và thay đổi nào vẫn còn áp dụng?`) },
  decisions: { label: 'Decision brief', icon: 'scale', signals: ['architecture decision', 'adr', 'quyết định'], min: 1, purposes: ['team', 'project', 'practice'],
    desc: 'The decisions on record, the options they rejected and why, in one page.',
    prompt: f => inLang(`Summarize the decisions in the selected documents${f ? ` about ${f}` : ''}: what was decided, the options that were rejected and why, and what each decision means for new work.`,
      `Tóm tắt các quyết định trong tài liệu đã chọn${f ? ` về ${f}` : ''}: đã quyết định gì, phương án nào bị loại và vì sao, và mỗi quyết định ảnh hưởng gì đến việc mới.`) },
  compare: { label: 'Compare documents', icon: 'git-compare', min: 2,
    desc: 'Where the documents agree and differ, side by side, with sources.',
    prompt: f => inLang(`Compare the selected documents${f ? ` on ${f}` : ''}: where they agree, where they differ and which is the most current, with sources.`,
      `So sánh các tài liệu đã chọn${f ? ` về ${f}` : ''}: điểm giống, điểm khác và tài liệu nào mới nhất, kèm nguồn.`) },
  summarize: { label: 'Summarize', icon: 'list', min: 1,
    desc: 'The main points of the documents you pick, each with its source.',
    prompt: f => inLang(`Summarize the main points of the selected documents${f ? `, focusing on ${f}` : ''}, each with its source.`,
      `Tóm tắt các ý chính của tài liệu đã chọn${f ? `, tập trung vào ${f}` : ''}, mỗi ý kèm nguồn.`) },
};

/** levels: the knowledge map's level vocabulary (Knowledge › Map). The first four name depths 1–4 (root collection = 1);
    any entry can be picked by a collection or folder through its `level`. */
const TEMPLATES = {
  enterprise: {
    label: 'Enterprise', desc: 'Company knowledge with governed sources and access.',
    modules: { spaces: false, work: false, requests: false },
    spaceTypes: ['team', 'project', 'practice'], workflows: ['review', 'draft'],
    levels: ['Area', 'Section', 'Subsection', 'Folder'],
  },
  campus: {
    label: 'Campus', desc: 'Courses, research groups and offices: learning, research and student services in one workspace.',
    modules: { spaces: true, work: true, requests: true },
    spaceTypes: ['course', 'study', 'research', 'office'], workflows: ['study-guide', 'practice-quiz', 'quiz', 'review', 'draft'],
    levels: ['Faculty', 'Academic department', 'Program group', 'Major', 'Administrative office', 'Forms'],
  },
};
/** Optional modules. New chat, Knowledge, Inbox and Conversations are core: every workspace has them. */
const MODULES = {
  spaces: { label: 'Spaces', desc: 'Organise people, materials and work by team, project, office or course.' },
  work: { label: 'Work', desc: 'AI workflows that produce reviews, drafts, study guides and quizzes.' },
  requests: { label: 'Requests', desc: 'People send requests to service teams and offices; staff work a queue.' },
};

const wsTemplateId = (ws = curWs()) => (TEMPLATES[ws?.template] ? ws.template : 'enterprise');
const wsTemplate = (ws = curWs()) => TEMPLATES[wsTemplateId(ws)];
/** The knowledge map's level labels: the workspace's own (Settings → Workspace setup) or its template's. A copy. */
const mapLevels = (ws = curWs()) => [...(ws?.mapLevels || wsTemplate(ws).levels)];
/** Work kinds (artifact types) register their behaviour here — see features/work*.js:
    WORK_KINDS[kind] = { label, icon, noun,
      options(f, ctx) → HTML of kind-specific options in the "new work" flow (f = ui('workNew')),
      title(ctx) → default title, generate(ctx) → data (ctx = { workflow, space, sources, options }),
      render(work, ctx) → HTML of the work page body (ctx = { query, canEdit, isOwner }),
      summary(work) → one line for lists }. */
const WORK_KINDS = {};
/** Modules held back for a later phase: hidden everywhere as if the workspace had them off (nav, routes, entry points,
    Settings). Their code and data stay; add an id here to hold a module back. Empty: Work is back in the preview, where
    New chat's jobs (Quiz, Study, Compare, Draft) open its results; apps/web still holds it back. */
const LATER_PHASE_MODULES = new Set();
/** Is a module on in the active workspace? Workspace overrides win over template defaults. */
function hasModule(m, ws = curWs()) { return !LATER_PHASE_MODULES.has(m) && (ws?.modules?.[m] ?? wsTemplate(ws).modules[m] ?? false); }
const spaceTypeIds = (ws = curWs()) => ws?.spaceTypes || wsTemplate(ws).spaceTypes;
const spaceType = id => SPACE_TYPES[id] || SPACE_TYPES.team;
/** Where a signed-in person lands: New chat, in every workspace — asking is the main thing people come for; Knowledge (Browse) is
    one row below. */
const landingRoute = () => '/chat';

/* ── Spaces ── */
const spaceById = id => D.spaces?.find(s => s.id === id);
/** The caller's role key in a space, or null. Open spaces (offices) let everyone in as a visitor. */
function spaceRole(sp, userId = me().id) { if (!sp) return null; return sp.members?.find(m => m.user === userId)?.role || null; }
const isSpaceStaff = (sp, userId = me().id) => !!sp && (spaceType(sp.type).staff.includes(spaceRole(sp, userId)) || (isAdmin() && sp.type === 'office' && !!spaceRole(sp, userId)));
const canManageSpace = sp => isAdmin() || isSpaceStaff(sp);
/** Spaces the caller belongs to (not archived), in type order. */
function mySpaces() {
  const order = spaceTypeIds();
  return (D.spaces || []).filter(s => !s.archived && spaceRole(s)).sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.name.localeCompare(b.name));
}
/** Spaces the caller can see: their own, open ones (offices) and discoverable ones they could request to join. */
const visibleSpaces = () => (D.spaces || []).filter(s => !s.archived && (spaceRole(s) || s.visibility !== 'private' || isAdmin()));

/** Workflows the caller can start, optionally inside a space. */
function workflowsFor(sp) {
  const ids = curWs()?.workflows || wsTemplate().workflows;
  return ids.map(id => ({ id, ...WORKFLOWS[id] })).filter(w => {
    if (sp && w.spaceTypes && !w.spaceTypes.includes(sp.type)) return false;
    if (w.audience === 'staff') return sp ? isSpaceStaff(sp) : mySpaces().some(s => isSpaceStaff(s) && (!w.spaceTypes || w.spaceTypes.includes(s.type)));
    if (w.audience === 'member') return sp ? !isSpaceStaff(sp) : mySpaces().some(s => !isSpaceStaff(s) && (!w.spaceTypes || w.spaceTypes.includes(s.type)));
    return !w.spaceTypes || (sp ? true : mySpaces().some(s => w.spaceTypes.includes(s.type)) || !hasModule('spaces'));
  });
}

/* ── Workspaces & demo personas ── */
const workspacesForMe = () => D.workspaces.filter(w => me().workspaces?.includes(w.id));
const personasForWs = (wsId = S.ws) => Object.keys(PERSONAS).filter(k => PERSONAS[k].workspaces?.includes(wsId) || PERSONAS[k].joins?.includes(wsId)).sort((a, b) => (a === 'operator') - (b === 'operator'));
/** Equivalent demo persona when the prototype jumps between workspaces. */
const PERSONA_MAP = {
  'ws-finx': { member: 'engineer', admin: 'wsadmin', student: 'engineer', newstudent: 'engineer', lecturer: 'lead', campusadmin: 'wsadmin' },
  'ws-northwind': { engineer: 'member', lead: 'member', analyst: 'member', wsadmin: 'admin', student: 'member', newstudent: 'member', lecturer: 'member', campusadmin: 'admin' },
  'ws-campus': { member: 'student', admin: 'campusadmin', engineer: 'student', lead: 'lecturer', analyst: 'lecturer', wsadmin: 'campusadmin' },
};
/** Open a workspace (at `to`, else its landing). In the prototype, switching to a workspace the persona isn't in swaps to the
    matching persona there. */
function enterWorkspace(id, { quiet, to } = {}) {
  const w = D.workspaces.find(x => x.id === id); if (!w) return;
  if (!PERSONAS[S.persona].workspaces?.includes(id)) S.persona = (PERSONA_MAP[id] || PERSONA_MAP['ws-northwind'])[S.persona] || personasForWs(id)[0];
  const changed = S.ws !== id; S.ws = id; S.ui = {}; S.signedIn = true; S.modal = null; S.drawer = null; S.menu = null;
  (D.wsOpened ??= {})[id] = Date.now();
  persist(); applyTheme();
  if (changed && !quiet) toast(`Switched to ${w.name}`, { tone: 'accent' });
  go(to || landingRoute());
}

/* ── Public workspaces ──
   A public workspace (visibility 'public') is open to visitors and lets anyone signed in join by themselves (POST
   workspaces/{w}:join) as a member with the predefined Member role: they read every collection open to all members, contribute
   for review and use the assistant, like any member. Any member leaves by themselves, except the last workspace admin.
   A visitor (signed out, or signed in without membership — store.js isVisitor) sees the workspace as a brand-new Member would:
   the same sidebar and pages, what all members read, and none of their own data; every action — opening a document, asking,
   searching, contributing, starting a project or a request, joining or opening a space — asks them to sign in or join first
   (requireMember). */
const isPublicWs = (ws = curWs()) => ws?.visibility === 'public';
/** Open to visitors: public and active. */
const isPreviewable = ws => !!ws && isPublicWs(ws) && ws.status === 'active';
/** The directory order of public workspaces: most members, then name; the first one is where people land signed out. */
const byMembers = (a, b) => (b.members || 0) - (a.members || 0) || a.name.localeCompare(b.name);
/** Active public workspaces, most members first (ListWorkspaces, visibility = PUBLIC). */
const publicWorkspaces = () => D.workspaces.filter(isPreviewable).sort(byMembers);
/** Public workspaces an account isn't in (all of them for an account with no persona yet), most members first. */
const publicWorkspacesToJoin = (p = me()) => publicWorkspaces().filter(w => !p?.workspaces?.includes(w.id));
/** Where the app opens without an address: a member's workspace (the last one); otherwise — signed out, or in no workspace — the
    first public workspace as a visitor; with none, the workspace chooser (signed out it offers Sign in). People never land on a
    sign-in page: /signin is the administrators' entry, reached only by typing its address. */
function landing() {
  const mine = workspacesForMe();
  if (mine.length) { if (!mine.some(w => w.id === S.ws)) S.ws = mine[0].id; return landingRoute(); }
  const pub = publicWorkspaces()[0];
  if (pub) { previewWorkspace(pub.id); return landingRoute(); }
  return '/workspaces';
}
/** Sign out (account menu, workspace chooser, session-expired dialog): back to where BoMesh opens — the first public workspace
    as a visitor, or the workspace chooser when none is public. */
function signOut() {
  S.signedIn = false; S.expired = false; S.modal = null; S.drawer = null; S.menu = null;
  persist(); go(landing());
  toast('Signed out', { tone: 'accent' });
}
/** Show a public workspace to a visitor (no membership, nothing joined). */
function previewWorkspace(id) {
  if (S.ws === id) return;
  S.ws = id; S.ui = {}; applyTheme(); persist();
}
/** The pages a visitor opens as they are: the member sidebar's own pages (Browse without searched words, Saved · My files, the
    knowledge map, New chat, Work, Requests and its catalog of request types, Projects, Spaces, My contributions), a document
    (features/reader.js: its title and summary with Sign in) and Not found. */
const VISITOR_PAGES = new Set(['catalog', 'library', 'atlas', 'chats', 'work', 'requests', 'requestNew', 'projects', 'spaces', 'contributions', 'docViewer', 'notFound']);
const visitorMay = cur => VISITOR_PAGES.has(cur.r.page) && !(cur.r.page === 'catalog' && cur.query.q) && !(cur.r.page === 'requestNew' && cur.query.type);
/** Any other address a visitor opens shows the nearest page they may open — nothing asks them to sign in until they act: searched
    words wait in Browse's search field (Enter asks), a request form shows the request types, a space Spaces, a project Projects…,
    anything else Browse. Signing in from that page with the sidebar's Sign in then goes on to the address (visitorReturn). */
const VISITOR_BASE = { space: '/spaces', project: '/projects', requestNew: '/requests/new', requestItem: '/requests', workItem: '/work', workNew: '/work' };
let visitorReturn = null;   // { path: the address asked for, at: the page shown instead } — memory only
function visitorAddress(cur) {
  const q = ['catalog', 'search'].includes(cur.r.page) ? (cur.query.q || '').trim() : '';
  let at = VISITOR_BASE[cur.r.page] || '/knowledge';
  if (cur.r.page === 'catalog') { const rest = new URLSearchParams(Object.entries(cur.query).filter(([k, v]) => k !== 'q' && v)).toString(); if (rest) at += '?' + rest; }
  if (q) X.visitorWords?.(q);
  visitorReturn = q ? null : { path: cur.full, at };
  return at;
}
/** The address a visitor was sent away from, once they've signed in from the page shown instead (and nowhere else). */
function takeVisitorReturn(at) { const r = visitorReturn; visitorReturn = null; return r && r.at === at ? r.path : null; }
/** The one gate on a visitor's actions: a member goes ahead at once; a visitor is asked to sign in (or, signed in, to join) and
    the action then runs as asked. action — what the dialog's sentence names: { doc: id } | { space: id, verb: 'join' | 'open' }
    | 'ask' | 'search' | 'contribute' | 'project' | 'request' | null (any other step). */
function requireMember(action, resume) {
  if (!isVisitor()) { resume(); return; }
  X.signinGate(action, resume);
}
/** A persona's `workspaces` follows the workspaces' members (joined, left, removed by an admin). Platform operators keep the
    workspaces they open without a membership. */
function syncMemberships() {
  Object.values(PERSONAS).forEach(p => D.workspaces.forEach(w => {
    const m = wsData(w.id)?.members?.some(x => x.id === p.id), has = !!p.workspaces?.includes(w.id);
    if (m && !has) (p.workspaces ||= []).push(w.id);
    else if (!m && has && !p.perms.some(x => x.startsWith('platform.'))) p.workspaces = p.workspaces.filter(x => x !== w.id);
  }));
}
/** In the prototype a persona's collection roles are stored per workspace: give a new member what members read there. */
function syncNewMember(id, userId) { const prev = S.ws; S.ws = id; try { D.kbs.forEach(k => X.kbSyncPersonas?.(k, [userId])); } finally { S.ws = prev; } }
/** Join a public workspace as a member. False when it isn't public or you're already in. */
function joinWorkspace(id) {
  const w = D.workspaces.find(x => x.id === id), p = me(), store = DB.ws[id];
  if (!isPublicWs(w) || !store || p.workspaces?.includes(id)) return false;
  store.members.push({ id: p.id, name: p.name, email: p.email, roleId: 'r-member', groups: [], status: 'active', joined: Date.now(), lastActive: Date.now() });
  // An account made in the prototype (guest-…) holds its role's permissions, as when it accepts an invite (features/shares.js).
  if (S.persona.startsWith('guest-')) { p.perms = [...(store.roles.find(r => r.id === 'r-member')?.perms || [])]; X.shares?.save?.(); }
  store.audit?.unshift({ id: uid('ev'), at: Date.now(), actor: p.id, action: 'Joined the workspace', type: 'People', target: w.name, outcome: 'success', ip: '10.4.12.30', device: 'Chrome on macOS' });
  w.members = (w.members || 0) + 1;
  syncMemberships(); syncNewMember(id, p.id); persist();
  return true;
}
/** Can the caller leave this workspace? Any member, except the last active workspace admin. */
function canLeave(id = S.ws) {
  const ms = wsData(id)?.members || [], m = ms.find(x => x.id === me().id);
  return !!m && !(m.roleId === 'r-admin' && ms.filter(x => x.roleId === 'r-admin' && x.status === 'active').length <= 1);
}
function leaveWorkspace(id = S.ws) {
  const ms = wsData(id)?.members, i = ms?.findIndex(m => m.id === me().id) ?? -1, w = D.workspaces.find(x => x.id === id);
  if (i < 0 || !canLeave(id)) return false;
  ms.splice(i, 1); if (w) w.members = Math.max(0, (w.members || 1) - 1);
  syncMemberships(); persist();
  return true;
}

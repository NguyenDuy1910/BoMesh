'use strict';
/* Hash router. The route table below IS the information architecture:
   every screen, its mode (auth | workspace | platform | proto), its nav
   item, and the permission that gates it. Feature modules register the
   page renderer as P[page]. */
const P = {}, A = {}, M = {}, DR = {}, PO = {}, MENUS = {}, AFTER = {};
/** Cross-module functions (e.g. X.inboxUnread, X.openCitation). Features own their keys. */
const X = {};
const ROUTES = [];
function route(path, def) {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  ROUTES.push({ path, re, keys, ...def });
}
// Signed-out and workspace selection
route('/signin', { page: 'signin', mode: 'auth', title: 'Sign in' });
route('/signup', { page: 'signup', mode: 'auth', title: 'Create account' });
route('/password-reset', { page: 'passwordReset', mode: 'auth', title: 'Reset your password' });
route('/password-reset/:token', { page: 'passwordResetToken', mode: 'auth', title: 'Choose a new password' });
route('/workspaces', { page: 'workspaces', mode: 'auth', title: 'Choose a workspace' });
// A public workspace's own address (/w/{code}): opens it (as a visitor, or straight in for a member); a private, archived or
// unknown workspace answers "This link doesn't work" (features/auth.js).
route('/w/:code', { page: 'wsLink', mode: 'auth', title: 'Workspace link' });
// Member — Knowledge (/knowledge) is the landing in every workspace, New chat (/chat) second; `module` routes exist only where the workspace has that module on (core/workspace.js)
route('/spaces', { page: 'spaces', mode: 'workspace', nav: 'spaces', title: 'Spaces', module: 'spaces', simLoad: true });
route('/space/:id', { page: 'space', mode: 'workspace', nav: 'space', title: 'Space', module: 'spaces', simLoad: true });
route('/work', { page: 'work', mode: 'workspace', nav: 'work', title: 'Work', module: 'work', simLoad: true });
route('/work/:id', { page: 'workItem', mode: 'workspace', nav: 'work', title: 'Work', module: 'work', bare: true });
route('/requests', { page: 'requests', mode: 'workspace', nav: 'requests', title: 'Requests', module: 'requests', simLoad: true });
route('/requests/new', { page: 'requestNew', mode: 'workspace', nav: 'requests', title: 'New request', module: 'requests' });
route('/requests/:id', { page: 'requestItem', mode: 'workspace', nav: 'requests', title: 'Request', module: 'requests' });
// New chat (/chat) starts a conversation; an open one (/chat/:id) is marked in the sidebar's Recent list, not on New chat.
route('/chat', { page: 'chats', mode: 'workspace', nav: 'chat', title: 'New chat', bare: true, simLoad: true });
route('/chat/:id', { page: 'chatThread', mode: 'workspace', nav: 'conversation', title: 'Conversation', bare: true });
// Samples: finished examples shipped with BoMesh (features/samples.js); anyone may open them, signed in or not.
route('/samples', { page: 'samples', mode: 'workspace', nav: 'chat', title: 'Samples', simLoad: true });
route('/samples/:id', { page: 'sample', mode: 'workspace', nav: 'chat', title: 'Sample', bare: true, simLoad: true });
// A link someone was sent: a share (/s/{share id}, or its token when it shows the content by itself) or an invite (/s/{token}). Works signed out (features/shares.js).
route('/s/:token', { page: 'share', mode: 'auth', title: 'Shared link' });
// Your work: your project folders, your submissions (your conversations are the sidebar's Recent list).
route('/projects', { page: 'projects', mode: 'workspace', nav: 'projects', title: 'Projects', simLoad: true });
route('/project/:id', { page: 'project', mode: 'workspace', nav: 'projects', title: 'Project' });
route('/search', { page: 'search', mode: 'workspace', nav: 'search', title: 'Search' });
// Knowledge: Browse (the organization's knowledge: search, concepts by scheme, filters) → Reader; the Map draws the same knowledge as a tree; My library is personal.
route('/knowledge', { page: 'catalog', mode: 'workspace', nav: 'knowledge', title: 'Knowledge', simLoad: true });
route('/knowledge/map', { page: 'atlas', mode: 'workspace', nav: 'knowledge', title: 'Knowledge map', simLoad: true });
route('/knowledge/library', { page: 'library', mode: 'workspace', nav: 'knowledge', title: 'My library', simLoad: true });
route('/doc/:id', { page: 'docViewer', mode: 'workspace', nav: 'knowledge', title: 'Document', bare: true });
// Workspace admin
route('/ai-usage', { page: 'aiUsage', mode: 'workspace', nav: 'ai-usage', title: 'AI usage', perm: 'tenant.manage', simLoad: true });
route('/overview', { page: 'overview', mode: 'workspace', nav: 'overview', title: 'Overview', perm: 'tenant.manage', simLoad: true });
// Knowledge Studio: the one place knowledge is run, its sections listed under it in the sidebar —
//   Documents (every document: All · Processing · Review; publication and processing are separate states, nothing is
//   processed until someone chooses, and a submission is processed before it's reviewed) · Collections (where documents live, who reads them) · Classification (how
//   documents are filed: a tab per scheme, the suggestions awaiting people) · Sources (what comes in, with the accounts it signs in with).
// Each section shows only to the people who can use it; the page itself is open to anyone with one (P.studio decides).
route('/studio', { page: 'studio', mode: 'workspace', nav: 'studio', title: 'Knowledge Studio', simLoad: true });
// One collection: access, the sources that feed it, settings (its owners and editors).
route('/studio/collections/:id', { page: 'kbDetail', mode: 'workspace', nav: 'studio', title: 'Collection', simLoad: true });
route('/people', { page: 'people', mode: 'workspace', nav: 'people', title: 'People', perm: 'user.manage', simLoad: true });
route('/assistant', { page: 'assistant', mode: 'workspace', nav: 'assistant', title: 'Assistant', perm: 'tenant.manage' });
route('/activity', { page: 'activity', mode: 'workspace', nav: 'activity', title: 'Activity', perm: 'audit.read', simLoad: true });
route('/settings', { page: 'settings', mode: 'workspace', nav: 'settings', title: 'Settings', perm: 'tenant.manage' });
// Platform operator
route('/p/overview', { page: 'pOverview', mode: 'platform', nav: 'p-overview', title: 'Overview', perm: 'platform.tenant.read', simLoad: true });
route('/p/workspaces', { page: 'pWorkspaces', mode: 'platform', nav: 'p-workspaces', title: 'Workspaces', perm: 'platform.tenant.read', simLoad: true });
route('/p/users', { page: 'pUsers', mode: 'platform', nav: 'p-users', title: 'Users', perm: 'platform.user.read', simLoad: true });
route('/p/connectors', { page: 'pConnectors', mode: 'platform', nav: 'p-connectors', title: 'Connectors', perm: 'platform.tenant.read' });
route('/p/indexing', { page: 'pIndexing', mode: 'platform', nav: 'p-indexing', title: 'Indexing', perm: 'platform.health.read', simLoad: true });
route('/p/usage', { page: 'pUsage', mode: 'platform', nav: 'p-usage', title: 'AI usage', perm: 'platform.tenant.read', simLoad: true });
route('/p/audit', { page: 'pAudit', mode: 'platform', nav: 'p-audit', title: 'Audit log', perm: 'platform.audit.read', simLoad: true });
route('/p/health', { page: 'pHealth', mode: 'platform', nav: 'p-health', title: 'System health', perm: 'platform.health.read' });
// Prototype-only
route('/design', { page: 'design', mode: 'proto', title: 'Design system' });

/** Old addresses keep working. Each entry: [pattern, (match, query) → new address]. */
const REDIRECTS = [
  [/^\/access$/, () => '/people'], [/^\/p\/models$/, () => '/p/health'], [/^\/review$/, () => '/chat'], [/^\/knowledge\/browse$/, () => '/knowledge'],
  // All conversations and the Recent page became the sidebar's Recent list; My contributions was retired: what you sent is among
  // My files, and a contribution opens over it.
  [/^\/(chats|recent)$/, () => '/chat'],
  // Home was retired: its old address opens the landing (New chat).
  [/^\/home$/, () => '/chat'],
  [/^\/contributions$/, (m, q) => `/knowledge/library?tab=files${q.open ? '&open=' + encodeURIComponent(q.open) : ''}`],
  [/^\/knowledge\/library$/, (m, q) => (q.tab === 'contributions' ? `/knowledge/library?tab=files${q.open ? '&open=' + encodeURIComponent(q.open) : ''}` : q.tab === 'recent' ? '/chat' : null)],
  [/^\/(documents|knowledge-health)$/, () => '/studio'],
  // Old Studio sections (Review, Taxonomy, Library, Master data, Quality, Knowledge flow) and Documents views (Issues →
  // Processing; Quality → All with ?quality=) land in Documents or Classification: P.studio (features/curation.js legacyOf) renders
  // and rewrites ?tab=, ?view=, ?part=, ?mode=, ?queue=, ?life= and ?seg=.
  // Sources and Connections were pages of their own; now they are Knowledge Studio → Sources (accounts are one of its views).
  [/^\/sources$/, (m, q) => `/studio?${new URLSearchParams({ ...q, tab: 'sources', ...(q.tab === 'history' ? { view: 'history' } : {}) })}`],
  [/^\/connections$/, () => '/studio?tab=sources&view=accounts'],
  [/^\/bases$/, () => '/studio?tab=collections'],
  [/^\/bases\/([^/]+)$/, (m, q) => `/studio/collections/${m[1]}${Object.keys(q).length ? '?' + new URLSearchParams(q) : ''}`],
  // Work's "new work" flow was retired: work is made in New chat. A quiz opens Practice, a draft Report, anything else Ask —
  // with the documents (`docs` → `doc`) and the space; nothing else of the old address is kept.
  [/^\/work\/new$/, (m, q) => '/chat?' + new URLSearchParams(Object.entries({ mode: { quiz: 'practice', 'practice-quiz': 'practice', draft: 'report' }[q.workflow], doc: q.docs, space: q.space }).filter(([, v]) => v))],
];

function parseHash() {
  const h = decodeURI(location.hash.slice(1)) || landing();
  let [p, q = ''] = h.split('?');
  // Redirects apply in order and chain (e.g. /documents → /studio, then Knowledge Studio rewrites its old tab).
  for (const [re, to] of REDIRECTS) {
    const m = p.match(re); if (!m) continue;
    const next = to(m, Object.fromEntries(new URLSearchParams(q))); if (next == null) continue;
    const keep = q; [p, q = ''] = next.split('?'); if (!next.includes('?')) q = keep;
    history.replaceState(null, '', '#' + p + (q ? '?' + q : ''));
  }
  const query = Object.fromEntries(new URLSearchParams(q));
  for (const r of ROUTES) {
    const m = p.match(r.re);
    if (m) { const params = {}; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]))); return { r, params, query, path: p, full: h }; }
  }
  return { r: { page: 'notFound', mode: 'workspace', title: 'Not found' }, params: {}, query, path: p, full: h };
}
function go(path) { if (location.hash.slice(1) === path) render(); else location.hash = path; }
/** Patch query params of the current address without adding history (tabs, filters, selected record). */
function setQuery(patch) {
  const q = { ...S.cur.query, ...patch };
  Object.keys(q).forEach(k => (q[k] === '' || q[k] == null) && delete q[k]);
  const qs = new URLSearchParams(q).toString();
  history.replaceState(null, '', '#' + S.cur.path + (qs ? '?' + qs : ''));
  render();
}
/** Patch query params as a new history entry: a move people expect Back to undo (opening another concept's page). */
function pushQuery(patch) {
  const q = { ...S.cur.query, ...patch };
  Object.keys(q).forEach(k => (q[k] === '' || q[k] == null) && delete q[k]);
  const qs = new URLSearchParams(q).toString();
  go(S.cur.path + (qs ? '?' + qs : ''));
}
/** Run an action after navigation settles (e.g. open a dialog on the destination page). */
function goThen(path, fn) { go(path); setTimeout(fn, 60); }

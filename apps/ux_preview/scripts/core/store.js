'use strict';
/* UI state (S), view-state buckets (ui()), and local persistence.
   Durable mock data (D) and review context survive reloads; transient
   overlays and unsaved drafts do not. */
const S = {
  persona: 'member', ws: 'ws-northwind', signedIn: true,
  expired: false,                 // the session ended: the session-expired dialog stays over every page until they sign in or out
  theme: 'light',                 // light | dark | system (resolved on <html data-theme>)
  ui: {},                         // per-screen view state, see ui()
  modal: null, drawer: null, menu: null, palette: null, toasts: [],
  navOpen: false,                 // mobile sidebar
  collapsed: false,               // desktop sidebar as the 56 px icon rail
  pageState: 'live',              // prototype state: live | loading | empty | error
  navLoading: false, visited: new Set(),
  arrivedAt: 0,                   // when the current page's simulated reads landed (core/ui.js arrival)
  cur: null, lastPath: null, crumbs: null, head: null,   // head: the page's pageHeader() declaration for the top row
  device: 'desktop', protoMin: false,
  inbox: { read: new Set(), dismissed: new Set() },
};

/** A named view-state bucket, created from `init` on first use. */
function ui(key, init = {}) { if (!S.ui[key]) S.ui[key] = clone(init); return S.ui[key]; }
function getPath(path) { return path.split('.').reduce((o, k) => o?.[k], S.ui); }
function setPath(path, val) { const ks = path.split('.'); const last = ks.pop(); const o = ks.reduce((o, k) => (o[k] ??= {}), S.ui); o[last] = val; }

/* ── Personas & permissions ── */
/** Signed out, nobody is anyone: no name, no permissions, no workspace. */
const SIGNED_OUT = Object.freeze({ id: 'signed-out', name: '', email: '', role: '', perms: [], workspaces: [] });
const me = () => (S.signedIn ? PERSONAS[S.persona] : SIGNED_OUT);
/** A visitor: signed out, or signed in without being a member of the workspace on screen (an active public one — the guard in
    core/app.js sends everyone else away). A visitor reads what all members read and sees the workspace as a brand-new Member. */
const isVisitor = () => !me().workspaces?.includes(S.ws);
/** Platform permissions are the person's own. In a workspace, a visitor holds the predefined Member role's permissions — they
    decide which pages and entry points show, exactly as for a new member — while every action asks to sign in first
    (requireMember in core/workspace.js). */
const can = p => (p.startsWith('platform.') || !isVisitor() ? me().perms : roleById('r-member')?.perms || []).includes(p);
/** Workspace admin = may manage the workspace (permission-based, never persona-name based). */
const isAdmin = () => can('tenant.manage');
const isOperator = () => S.signedIn && S.persona === 'operator';

/* ── Persistence ── */
const STORE_KEY = 'bomesh-prototype-v8';
/** Persisted collections. Keys in WS_DATA_KEYS are saved per workspace, the rest globally.
    Feature modules may push extra keys (e.g. 'pAudit'); new workspace collections go in WS_DATA_KEYS too. */
const DATA_KEYS = ['workspaces', 'pWorkspaces', 'pUsers', 'pConnectors', 'pModels', 'pServices', ...WS_DATA_KEYS];
let _persistTimer = 0;
function snapshot() {
  const pick = (src, keys) => Object.fromEntries(keys.filter(k => src[k] !== undefined).map(k => [k, src[k]]));
  const globalKeys = DATA_KEYS.filter(k => !WS_DATA_KEYS.has(k)), wsKeys = DATA_KEYS.filter(k => WS_DATA_KEYS.has(k));
  return {
    version: 27, savedAt: Date.now(),   // 27: a conversation or a piece of work is shared by a link with its own token and content
    context: { persona: S.persona, ws: S.ws, signedIn: S.signedIn, expired: S.expired, theme: S.theme, look: S.look, lang: S.lang, collapsed: S.collapsed, protoMin: S.protoMin, read: [...S.inbox.read], dismissed: [...S.inbox.dismissed] },
    profiles: Object.fromEntries(Object.entries(PERSONAS).map(([id, p]) => [id, { name: p.name }])),
    data: { global: pick(DB.global, globalKeys), ws: Object.fromEntries(Object.entries(DB.ws).map(([id, store]) => [id, pick(store, wsKeys)])) },
  };
}
function persistNow() { clearTimeout(_persistTimer); try { localStorage.setItem(STORE_KEY, JSON.stringify(snapshot())); } catch (_) { } }
function persist() { clearTimeout(_persistTimer); _persistTimer = setTimeout(persistNow, 300); }
function hydrate() {
  let saved; try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (_) { return; }
  if (!saved || saved.version !== 27 || !saved.data?.global) return;
  const seeded = { workspaces: D.workspaces, pWorkspaces: D.pWorkspaces };
  Object.entries(saved.data.global).forEach(([k, v]) => { if (DATA_KEYS.includes(k)) DB.global[k] = v; });
  // Demo workspaces added to the seeds after this save (e.g. a new demo workspace) still appear, in seed order.
  Object.entries(seeded).forEach(([k, list]) => list.forEach((w, i) => { if (!D[k].some(x => x.id === w.id)) D[k].splice(Math.min(i, D[k].length), 0, w); }));
  Object.entries(saved.data.ws || {}).forEach(([id, store]) => { DB.ws[id] ??= {}; Object.entries(store).forEach(([k, v]) => { if (WS_DATA_KEYS.has(k)) DB.ws[id][k] = v; }); });
  // Member workspaces are the same records as the platform list.
  D.pWorkspaces = D.pWorkspaces.map(w => { const m = D.workspaces.find(x => x.id === w.id); if (!m) return w; Object.assign(m, w); return m; });
  Object.entries(saved.profiles || {}).forEach(([id, p]) => { if (PERSONAS[id] && p?.name) PERSONAS[id].name = p.name; });
  const c = saved.context || {};
  if (PERSONAS[c.persona]) S.persona = c.persona;
  if (D.pWorkspaces.some(w => w.id === c.ws)) S.ws = c.ws;
  if (typeof c.signedIn === 'boolean') S.signedIn = c.signedIn;
  S.expired = S.signedIn && !!c.expired;
  if (['vi', 'en'].includes(c.lang)) S.lang = c.lang;
  if (['light', 'dark', 'system'].includes(c.theme)) S.theme = c.theme;
  // A named theme is its bundle: a stored BoMesh look always follows the current default definition.
  if (validLook(c.look)) S.look = ['bomesh', DEFAULT_LOOK.theme].includes(c.look.theme) ? { ...DEFAULT_LOOK } : { ...DEFAULT_LOOK, ...c.look };
  S.collapsed = !!c.collapsed; S.protoMin = !!c.protoMin;
  S.inbox.read = new Set(c.read || []); S.inbox.dismissed = new Set(c.dismissed || []);
}
function resetPrototype() {
  clearTimeout(_persistTimer);
  window.removeEventListener('beforeunload', persistNow);
  localStorage.removeItem(STORE_KEY);
  location.hash = '';
  location.reload();
}
window.addEventListener('beforeunload', persistNow);

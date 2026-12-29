'use strict';
/* App shell: permission-aware sidebar, topbar, workspace switcher, account
   menu, preferences. One shell for every persona and every workspace
   template; destinations appear only when the workspace has the module on
   (core/workspace.js) and the caller has the permission. */

/** WORKSPACE: where the organisation's knowledge and work live, filtered by workspace modules. Inbox is the topbar bell (a popover).
    New chat comes first: it is where everyone lands; Knowledge is second. Conversations are the sidebar's last group, Recent (as
    ChatGPT lists chats); projects have their own page, never listed inline. Knowledge opens its personal sections (Saved · My
    files) as sub-rows while you're in it. */
/** Requests shows once someone takes requests here (or the caller sent one), Spaces once there is a space they could see;
    until then only the people who can set them up get the row. Their addresses keep working and say what they are for. */
const takesRequests = () => hasModule('requests') && (isAdmin() || (D.requestTypes || []).length > 0 || (D.svcRequests || []).some(r => r.requester === me().id));
const showsSpaces = () => hasModule('spaces') && (isAdmin() || visibleSpaces().length > 0);
function memberNav() {
  return [
    // Starting a conversation is a place of its own; the conversations themselves are listed under Recent, at the sidebar's end.
    { id: 'chat', label: 'New chat', icon: 'message-plus', to: '/chat' },
    { id: 'knowledge', label: 'Knowledge', icon: 'book', to: '/knowledge', home: 'Browse', children: () => X.res?.libraryNav?.() || [] },
    // Work is held back for a later phase: its row stays as "Coming soon" so people know it's on the way.
    (hasModule('work') || LATER_PHASE_MODULES.has('work')) && { id: 'work', label: 'Work', icon: 'work', to: '/work', soon: LATER_PHASE_MODULES.has('work') },
    takesRequests() && { id: 'requests', label: 'Requests', icon: 'clipboard', to: '/requests', count: () => X.requestsBadge?.() || 0 },
  ].filter(Boolean);
}
/** YOUR WORK: your project folders, your spaces, your submissions. My contributions counts only what waits on you (changes
    requested); it shows to contributors and to anyone who still has submissions to follow. */
function yourWorkNav() {
  return [
    { id: 'projects', label: 'Projects', icon: 'folder', to: '/projects' },
    showsSpaces() && { id: 'spaces', label: 'Spaces', icon: 'spaces', to: '/spaces' },
    (canContribute() || myContributions().length > 0) && { id: 'contributions', label: 'My contributions', icon: 'contributions', to: '/contributions', count: () => myContributions().filter(d => stageOf(d) === 'changes').length, tone: 'accent' },
  ].filter(Boolean);
}
/** Manage = run the workspace. Everything about knowledge — where it comes from (sources and their accounts), where it
    lives and who reads it (collections), how it's classified (taxonomy), and the review → publish work — is one
    destination, Knowledge Studio. The rest is people, the assistant, audit, settings. An area with sections (Knowledge
    Studio, People, Activity, Settings) lists them as sidebar sub-rows, so a new section is one more row, never a tab. */
const MANAGE_NAV = [
  { id: 'overview', label: 'Overview', icon: 'dashboard', to: '/overview', perm: 'tenant.manage' },
  // One badge, the landing section's: the review queue (accent), else broken sources or accounts (danger), else access requests
  // the owner decides. While the sub-rows show, each carries its own count instead.
  { id: 'studio', label: 'Knowledge Studio', icon: 'library', to: '/studio', show: () => X.studioTabs?.().length > 0, count: () => X.studioBadge?.().n || 0, tone: () => X.studioBadge?.().tone || 'accent', children: () => X.studioNav?.() || [] },
  { id: 'people', label: 'People', icon: 'users', to: '/people', perm: 'user.manage', count: () => pendingRequests().length, tone: 'accent', children: () => X.sections?.people?.() || [] },
  { id: 'assistant', label: 'Assistant', icon: 'bot', to: '/assistant', perm: 'tenant.manage' },
  { id: 'ai-usage', label: 'AI usage', icon: 'chart', to: '/ai-usage', perm: 'tenant.manage' },
  { id: 'activity', label: 'Activity', icon: 'activity', to: '/activity', perm: 'audit.read', children: () => X.sections?.activity?.() || [] },
  { id: 'settings', label: 'Settings', icon: 'settings', to: '/settings', perm: 'tenant.manage', children: () => X.sections?.settings?.() || [] },
];
/** MANAGE rows the caller may use (an editor who owns a base sees Knowledge Studio only). */
const manageNav = () => MANAGE_NAV.filter(n => (n.show ? n.show() : can(n.perm)));
const PLATFORM_NAV = [
  { id: 'p-overview', label: 'Overview', icon: 'dashboard', to: '/p/overview' },
  { id: 'p-workspaces', label: 'Workspaces', icon: 'building', to: '/p/workspaces', count: () => X.pWsAttention?.() || 0, tone: 'accent' },
  { id: 'p-users', label: 'Users', icon: 'users', to: '/p/users' },
  { id: 'p-connectors', label: 'Connectors', icon: 'plug', to: '/p/connectors' },
  { id: 'p-indexing', label: 'Indexing', icon: 'database', to: '/p/indexing', count: () => X.pIndexAlerts?.() || 0, tone: 'danger', children: () => X.sections?.indexing?.() || [] },
  { id: 'p-usage', label: 'AI usage', icon: 'chart', to: '/p/usage' },
  { id: 'p-audit', label: 'Audit log', icon: 'activity', to: '/p/audit' },
  { id: 'p-health', label: 'System health', icon: 'server', to: '/p/health', count: () => D.pServices.filter(s => s.status !== 'operational').length, tone: 'danger' },
];

/* Collapsible sidebar groups (Your work, Manage) remember their state per person; open until someone collapses them. */
DATA_KEYS.push('navGroups');
const navGroups = () => ((D.navGroups ??= {})[me().id] ??= {});
/** Routes whose row lives under another id: a space page is under Spaces. */
const NAV_OF = { space: 'spaces' };
const toneOf = n => (typeof n.tone === 'function' ? n.tone() : n.tone) || 'accent';
/** Below 1024 px the sidebar is off-canvas; above it, it is either expanded or a 56 px icon rail (S.collapsed). */
const narrowFrame = () => ($('#frame')?.clientWidth || innerWidth) < 1024;
const railMode = () => S.collapsed && !narrowFrame();
/** A row's sections ({ id, label, to, current, count, tone, gap }) — only when there are at least two to choose between. */
const navKids = n => { const k = n.children?.() || []; return k.length > 1 ? k : []; };
function navItem(n, active, rail = false) {
  const c = n.count ? n.count() : 0;
  // In the rail a row with sections opens them as a menu (the parent's own page first, when it has one of its own).
  if (rail && navKids(n).length) return `<button type="button" class="nav-item" id="nav-${esc(n.id)}" data-menu="nav-sub" data-menu-side="right" data-id="${esc(n.id)}" aria-haspopup="menu" aria-expanded="false" ${active ? 'aria-current="page"' : ''} data-tip="${esc(n.label)}" data-tip-side="right">${navIcon(n.icon, active)}<span class="nav-item__label">${esc(n.label)}</span>${badge(c, { tone: toneOf(n) })}</button>`;
  const soon = n.soon ? '<span class="nav-item__soon">Coming soon</span>' : '';
  // Sections show as sub-rows while you're in the row's area and the sidebar is expanded; they carry the counts then, and on a
  // sub-row the parent stays marked as its area. A new section is one more row, so the page itself never needs a tab bar.
  const kids = active && !rail ? navKids(n) : [], inKid = kids.some(k => k.current);
  // In the rail the label stays in the DOM (it names the link) and shows as a tooltip.
  const row = `<a class="${cx('nav-item', inKid && 'is-ancestor', n.soon && 'nav-item--soon')}" id="nav-${esc(n.id)}" href="#${n.to}" ${active && !inKid ? 'aria-current="page"' : ''} ${rail ? `data-tip="${esc(n.soon ? `${n.label} · Coming soon` : n.label)}" data-tip-side="right"` : ''}>${navIcon(n.icon, active)}<span class="nav-item__label">${esc(n.label)}</span>${soon}${kids.length ? '' : badge(c, { tone: toneOf(n) })}</a>`;
  const sub = kids.length ? `<div class="nav-sub" role="group" aria-label="${esc(n.label)}">${kids.map(k => `<a class="${cx('nav-item', 'nav-item--sub', k.gap && 'nav-item--gap')}" id="nav-${esc(n.id)}-${esc(k.id)}" href="#${k.to}" ${k.current ? 'aria-current="page"' : ''}><span class="nav-item__label">${esc(k.label)}</span>${badge(k.count || 0, { tone: k.tone || 'accent' })}</a>`).join('')}</div>` : '';
  return row + sub;
}
/** The rail's section menu for a row with sections (see navItem). */
MENUS['nav-sub'] = el => {
  const n = [...memberNav(), ...yourWorkNav(), ...manageNav(), ...PLATFORM_NAV].find(x => x.id === el.dataset.id); if (!n) return [];
  const kids = navKids(n), inKid = kids.some(k => k.current), here = (NAV_OF[S.cur.r.nav] || S.cur.r.nav) === n.id;
  const own = n.home ? [{ label: n.home, checked: here && !inKid, run: () => go(n.to) }, { sep: true }] : [];
  return [{ section: n.label }, ...own, ...kids.map(k => ({ label: k.label, meta: k.count ? fmtNum(k.count) : '', checked: !!k.current, run: () => go(k.to) }))];
};
/** A labelled group of rows. With `key` it collapses: it stays open while you're on one of its pages, and collapsed it shows
    a dot when something inside needs attention (red when something is broken) — the counts themselves live on the rows.
    In the rail every group is open and the label becomes a hairline. */
function navGroup({ key, label, items, active, rail }) {
  if (!items.length) return '';
  const rows = items.map(n => navItem(n, active === n.id, rail)).join('');
  if (!key || rail) return `<div class="sidebar__group" role="group" aria-label="${esc(label)}"><div class="sidebar__group-label" aria-hidden="true">${esc(label)}</div>${rows}</div>`;
  const here = items.some(n => n.id === active), open = here || navGroups()[key] !== false;
  const need = items.filter(n => n.count?.()), tone = need.some(n => toneOf(n) === 'danger') ? 'danger' : 'accent';
  const dot = open ? '' : badge(need.length, { tone, dot: true, label: tone === 'danger' ? 'Something needs fixing' : 'Something needs you' });
  return `<div class="sidebar__group" role="group" aria-label="${esc(label)}"><button type="button" class="sidebar__group-label sidebar__group-toggle" data-act="nav-group" data-group="${key}" aria-expanded="${open}" ${here ? 'aria-disabled="true"' : ''}><span class="sidebar__group-text">${esc(label)}</span>${dot}${here ? '' : ic('chevron-down', 'i-xs sidebar__group-chev')}</button>${open ? rows : ''}</div>`;
}
/** Recent: your conversations, newest first, as the sidebar's last group (the way ChatGPT lists chats) — the open one marked,
    ⋯ on hover, ⟳ when an answer relies on a document that changed since. Collapsible like Your work; not in the icon rail. */
function recentGroup() {
  const rows = X.conversations?.sidebarRows?.() || '';
  if (!rows) return '';
  const open = navGroups().recent !== false;
  return `<div class="sidebar__group sidebar__group--recent" role="group" aria-label="Recent"><button type="button" class="sidebar__group-label sidebar__group-toggle" data-act="nav-group" data-group="recent" aria-expanded="${open}"><span class="sidebar__group-text">Recent</span>${ic('chevron-down', 'i-xs sidebar__group-chev')}</button>${open ? rows : ''}</div>`;
}
/** The sidebar toggle: collapses to the rail / expands on desktop (⌘\), closes the off-canvas sidebar below 1024 px. */
function sidebarToggle() {
  const narrow = narrowFrame(), rail = railMode();
  const label = narrow ? 'Close sidebar' : rail ? 'Expand sidebar' : 'Collapse sidebar';
  return iconBtn(narrow ? 'x' : 'panel-left', label, { act: 'nav-toggle', size: 'sm', id: 'sidebar-toggle', cls: 'sidebar__toggle', aria: `aria-expanded="${!rail}" aria-controls="sidebar" ${narrow ? '' : 'aria-keyshortcuts="Meta+Backslash Control+Backslash"'}` });
}
function sidebar() {
  const cur = S.cur, platform = cur.r.mode === 'platform', ws = curWs(), p = me(), active = NAV_OF[cur.r.nav] || cur.r.nav, rail = railMode();
  const tip = label => (rail ? `data-tip="${esc(label)}" data-tip-side="right"` : '');
  // One workspace and no console: the header is a static identity row, not a switcher with a one-item menu.
  const switcher = platform || isOperator() || switchable().length > 1;
  const wsName = platform ? 'Platform console' : ws.name;
  const mark = platform ? `<span class="ws-mark ws-mark--console" aria-hidden="true">${ic('layers', 'i-sm')}</span>` : wsMark(ws, 24);
  /* The name alone (two lines before it ellipsizes): a "Workspace" caption under it only repeated the nav group below. */
  const ident = `${mark}<span class="grow ws-switch__text"><span class="ws-switch__name clamp-2">${esc(wsName)}</span></span>`;
  const head = switcher
    ? `<button type="button" class="ws-switch" data-menu="ws" aria-haspopup="menu" aria-expanded="false" aria-label="Switch workspace: ${esc(wsName)}" ${tip(wsName)}>${ident}${ic('chevrons', 'i-sm')}</button>`
    : `<div class="ws-switch ws-switch--static" ${tip(wsName)}>${ident}</div>`;
  // Search is the sidebar's first row (an icon in the rail); the top row offers it only while the sidebar is off-canvas.
  const search = `<div class="sidebar__search"><button type="button" class="side-search" id="side-search" data-act="palette" aria-label="Search anything (⌘K)" aria-keyshortcuts="Meta+K" ${tip('Search (⌘K)')}>${ic('search')}<span class="side-search__label">Search anything…</span>${kbd('⌘K')}</button></div>`;
  // A visitor gets the same groups as a new member: Manage needs a manage permission and Recent their own conversations, so
  // neither shows for them.
  const body = platform
    ? navGroup({ label: 'Console', items: PLATFORM_NAV, active, rail }) + navGroup({ label: 'Workspace', items: [{ id: 'back', label: `Back to ${ws.name}`, icon: 'arrow-left', to: landingRoute() }], rail })
    : navGroup({ label: 'Workspace', items: memberNav(), active, rail }) + navGroup({ key: 'work', label: 'Your work', items: yourWorkNav(), active, rail }) + navGroup({ key: 'manage', label: 'Manage', items: manageNav(), active, rail }) + (rail ? '' : recentGroup());
  // Signed out, the account footer is a sign-in row shaped like the account button (the plain sign-in dialog), so signing in never shifts the sidebar; signed in, the account menu.
  const foot = !S.signedIn
    ? `<div class="sidebar__footer"><button type="button" class="user-button sidebar__signin" data-act="au-signin-open" aria-label="Sign in" ${rail ? tip('Sign in') : ''}><span class="avatar sidebar__signin-mark" aria-hidden="true">${ic('user', 'i-sm')}</span><span class="grow stack user-button__text"><span class="user-button__name truncate">Sign in</span><span class="user-button__meta truncate">Ask AI and open documents</span></span>${ic('arrow-right', 'i-sm sidebar__signin-go')}</button></div>`
    : `<div class="sidebar__footer"><button type="button" class="user-button" data-menu="me" aria-haspopup="menu" aria-expanded="false" aria-label="Account and preferences" ${tip(p.name)}>${avatar(p.name)}<span class="grow stack user-button__text"><span class="user-button__name truncate">${esc(p.name)}</span><span class="user-button__meta truncate">${esc(p.role)}</span></span>${ic('chevrons', 'i-sm')}</button></div>`;
  if (S.room && !platform) return roomSidebar(S.room, rail, foot);
  return `<aside class="${cx('sidebar', rail && 'is-rail')}" id="sidebar" aria-label="Main navigation"><div class="sidebar__header">${head}${sidebarToggle()}</div>${search}<nav class="sidebar__content" aria-label="Pages">${body}</nav>${foot}</aside>`;
}
/** A room: a place of its own inside the workspace (a space). Its sidebar replaces the workspace's: its identity (a menu of
    its own), the way out, its sections, the account. No search, no conversations: the room's tools stay inside it.
    room = { label, ident(rail) → html, back: { label, to }, items: nav rows, active }. Neither group needs a heading. */
function roomSidebar(room, rail, foot) {
  const group = (label, rows) => `<div class="sidebar__group" role="group" aria-label="${esc(label)}">${rows}</div>`;
  const out = group(room.back.label, navItem({ id: 'room-back', label: room.back.label, icon: 'arrow-left', to: room.back.to }, false, rail));
  const rows = group(room.label, room.items.map(n => navItem(n, n.id === room.active, rail)).join(''));
  return `<aside class="${cx('sidebar', 'sidebar--room', rail && 'is-rail')}" id="sidebar" aria-label="${esc(room.label)}"><div class="sidebar__header">${room.ident(rail)}${sidebarToggle()}</div><nav class="sidebar__content" aria-label="${esc(room.label)}">${out}${rows}</nav>${foot}</aside>`;
}
/** CompactHeader: the app's one top row. Left: the menu button (off-canvas only), then the page's context — its parents as a
    quiet trail, its title (the page's H1 for index pages; for entity and reading pages, which carry their own H1, the title
    appears once that header scrolls away), its chip and a short status line. Centre (optional, `pageHeader({ center })`): the
    page's own tools, centred over the page. Right: the page's actions, then global controls (search while the sidebar is
    off-canvas, Inbox). Its inner row is aligned with the page's content column (--page-max). */
function topbar() {
  const cur = S.cur, inApp = cur.r.mode === 'workspace', member = !(inApp && isVisitor()), h = S.head || {}, list = S.crumbs || [];
  const parents = list.slice(0, -1), title = h.title || list.at(-1)?.label || '';
  const own = !!h.title && !h.hero;   // the top row holds the page's H1
  const near = [...parents].reverse().find(c => c.to);
  const back = near ? `<a class="button button--ghost button--icon-only button--sm button--muted topbar__back" href="#${near.to}" aria-label="Back to ${esc(near.label)}" data-tip="${esc(near.label)}">${ic('arrow-left')}</a>` : '';
  const trail = parents.length ? `<nav class="topbar__trail" aria-label="Breadcrumb">${parents.map(c => (c.to ? `<a class="topbar__crumb" href="#${c.to}">${esc(c.label)}</a>` : `<span class="topbar__crumb">${esc(c.label)}</span>`) + ic('chevron-right', 'i-xs topbar__chev')).join('')}</nav>` : '';
  const titleEl = !title ? '' : own ? (h.heading || `<h1 class="topbar__title truncate">${esc(title)}</h1>`) : `<span class="topbar__title topbar__title--peek truncate" aria-hidden="true">${esc(title)}</span>`;
  const context = `<div class="topbar__context">${back}${trail}${titleEl}${own && h.extra ? `<span class="topbar__extra">${h.extra}</span>` : ''}${own && h.meta ? `<span class="topbar__meta truncate">${h.meta}</span>` : ''}</div>`;
  const actions = (h.actions || '') + (S.topbarEnd || '');
  const unread = inApp && member ? X.inboxUnread?.() || 0 : 0;
  const menu = iconBtn('menu', 'Open sidebar', { act: 'nav-toggle', size: 'sm', id: 'topbar-menu', cls: 'topbar__menu', aria: 'aria-controls="sidebar" aria-expanded="false"' });
  const search = iconBtn('search', 'Search anything', { act: 'palette', id: 'topbar-search', size: 'sm', cls: 'topbar-search', aria: 'aria-keyshortcuts="Meta+K"' });
  // Inbox is a popover on the bell (features/inbox.js PO.inbox): reading notifications never leaves the page you're on. It is
  // personal, so a visitor gets it once they've signed in and joined.
  const bell = inApp && member ? `<button type="button" class="button button--ghost button--icon-only button--sm button--muted topbar-bell" id="topbar-inbox" data-popover="inbox" aria-haspopup="dialog" aria-expanded="false" data-tip="Inbox" aria-label="${unread ? `Inbox, ${unread} unread` : 'Inbox'}">${ic('bell')}${unread ? '<span class="topbar-bell__dot" aria-hidden="true"></span>' : ''}</button>` : '';
  const center = own && h.center ? `<div class="topbar__center">${h.center}</div>` : '';
  return `<header class="topbar"><div class="${cx('topbar__inner', center && 'has-center')}">${menu}${context}${center}<div class="topbar__end" id="topbar-end">${actions ? `<div class="topbar__actions">${actions}</div>` : ''}<div class="topbar__global">${search}${bell}</div></div></div></header>`;
}
A['nav-group'] = el => {
  if (el.getAttribute('aria-disabled') === 'true') return;
  const g = navGroups(), k = el.dataset.group; g[k] = g[k] === false;
  persist(); refresh(); $(`[data-act="nav-group"][data-group="${k}"]`)?.focus();
};

/** The switcher's workspaces: your own; a visitor also sees the public ones, most members first (core/workspace.js publicWorkspaces). */
const switchable = () => [...workspacesForMe(), ...(S.cur?.r.mode === 'workspace' && isVisitor() ? publicWorkspacesToJoin() : [])];
MENUS.ws = () => {
  const row = w => ({ html: `${wsMark(w, 22)}<span class="grow clamp-2">${esc(w.name)}</span>`, checked: S.cur.r.mode !== 'platform' && S.ws === w.id, run: () => switchWorkspace(w.id) });
  const mine = workspacesForMe(), pub = switchable().filter(w => !mine.includes(w));
  const items = [];
  if (mine.length) items.push({ section: 'Workspaces' }, ...mine.map(row));
  // Choosing a public workspace previews it: nothing is joined until the visitor acts.
  if (pub.length) items.push({ section: 'Public workspaces' }, ...pub.map(row));
  items.push({ sep: true });
  if (isOperator()) items.push(S.cur.r.mode === 'platform' ? { label: 'Back to workspace', icon: 'arrow-left', run: () => go(landingRoute()) } : { label: 'Platform console', icon: 'layers', run: () => go('/p/workspaces') });
  if (S.signedIn) items.push({ label: 'All workspaces', icon: 'grid', run: () => go('/workspaces') });
  return items.at(-1)?.sep ? items.slice(0, -1) : items;
};
function switchWorkspace(id) {
  if (S.ws === id && S.cur.r.mode === 'workspace') return refresh();
  if (!me().workspaces?.includes(id)) { previewWorkspace(id); go(landingRoute()); return; }
  enterWorkspace(id);
}
/** Conversations the caller can see: shared demo threads plus their own (a visitor has none). */
const myConvs = () => (isVisitor() ? [] : D.convs.filter(c => !c.owner || c.owner === me().id));
/** Account menu: who you are (opens Preferences), the two personal settings with their current value (appearance,
    language), Help, Sign out — seven rows at most, so Sign out is always visible. Mode/theme details live in the
    Appearance drawer; the console in the workspace switcher. */
MENUS.me = () => [
  { html: `${avatar(me().name, 'lg')}<span class="stack grow" style="min-width:0"><span class="medium truncate">${esc(me().name)}</span><span class="t-xs muted truncate">${esc(me().email)}</span></span>${ic('settings', 'menu-item__trail')}`, run: () => openPrefs() },
  { sep: true },
  X.appearance.menuItem(),
  { html: `${ic('globe')}<span class="grow">Language</span><span class="menu-item__meta" translate="no">${esc(langName(S.lang))}</span>`, run: () => { const tg = $('[data-menu="me"]'); if (tg) setTimeout(() => openMenu(tg, MENUS.lang(), 'lang'), 0); } },
  MENUS.help().length > 1 && { label: 'Help', icon: 'help', meta: '›', run: () => { const tg = $('[data-menu="me"]'); if (tg) setTimeout(() => openMenu(tg, MENUS.help(), 'help'), 0); } },
  { sep: true },
  // Any member leaves by themselves, except the last workspace admin (the workspace would have no one to run it).
  S.cur?.r.mode === 'workspace' && canLeave() && { label: `Leave ${curWs().name}`, icon: 'x-circle', run: confirmLeave },
  { label: 'Sign out', icon: 'logout', run: signOut },
].filter(Boolean);
/** The language picker (account menu, sign-in pages, prototype bar): each language named in itself. */
MENUS.lang = () => [{ section: 'Language' }, ...UI_LANGS.map(([c, name]) => ({ html: `<span class="grow" translate="no" lang="${c}">${esc(name)}</span>`, checked: S.lang === c, run: () => setLang(c) }))];
/** Leaving can take away private materials shared with you here, so it asks once. */
function confirmLeave() {
  const ws = curWs();
  confirmAction({
    title: `Leave ${ws.name}?`, danger: true, icon: 'x-circle', confirm: 'Leave',
    body: `<span>${esc('You lose access to its knowledge and your conversations there, including anything shared only with you.')}</span> <span>${esc(isPublicWs(ws) ? 'You can join again any time while it’s public.' : 'To come back, an admin has to add or invite you again.')}</span>`,
    onConfirm: () => {
      if (!leaveWorkspace(ws.id)) return;
      const next = workspacesForMe()[0];
      if (next) enterWorkspace(next.id, { quiet: true }); else go('/workspaces');
      toast(`You left ${ws.name}`, { tone: 'accent' });
    },
  });
}
/** Help: shortcuts only where there is a keyboard; the samples and the product tour inside a workspace. */
MENUS.help = () => [
  { section: 'Help' },
  !matchMedia('(hover: none), (pointer: coarse)').matches && { label: 'Keyboard shortcuts', icon: 'command', run: () => openModal('shortcuts') },
  X.samples && S.cur.r.mode !== 'platform' && { label: inLang('See samples', 'Xem mẫu'), icon: 'file-text', run: () => X.samples.show() },
  X.startTour && S.cur.r.mode !== 'platform' && { label: 'Product tour', icon: 'route', run: () => X.startTour() },
].filter(Boolean);

/* Preferences apply immediately, like Appearance: each switch flips at once with an Undo toast, the display name
   commits on Enter or when the field loses focus, and the footer is a single Done. Closing never leaves half-applied state:
   an uncommitted name draft is dropped, and the draft is rebuilt from the saved name every time the dialog opens. */
const PREF_DEFAULTS = { name: '', err: '', steps: true, notif: { syncs: true, requests: true, docs: true, digest: true } };
const prefs = () => ui('prefs', PREF_DEFAULTS);
function openPrefs(focus = '') {
  Object.assign(prefs(), { name: me().name, err: '' });
  openModal('prefs', { focus });
  if (focus) requestAnimationFrame(() => requestAnimationFrame(() => $('#pref-' + focus)?.scrollIntoView({ block: 'start', behavior: 'smooth' })));
}
M.prefs = () => {
  const f = prefs();
  if (!f.name && !f.err) f.name = me().name;
  const notif = (k, t, d) => switchRow({ title: t, desc: d, on: f.notif[k], act: 'pref-notif', data: { k, t } });
  return {
    title: 'Preferences', size: 'lg', icon: 'settings', desc: 'Changes apply right away and are saved for you.',
    body: `${field({ id: 'pref-name', label: 'Display name', error: f.err, desc: 'Press Enter to save.', control: input({ id: 'pref-name', bind: 'prefs.name', value: f.name, onEnter: 'pref-name', invalid: !!f.err, attrs: 'data-change="pref-name" autocomplete="name"' }) })}
      ${field({ id: 'pref-email', label: 'Email', desc: 'Managed by your sign-in provider.', control: input({ id: 'pref-email', value: me().email, attrs: 'readonly' }) })}
      <div class="field"><span class="label" id="pref-lang-label">Language</span><div translate="no" aria-labelledby="pref-lang-label" role="group">${seg({ value: S.lang, options: UI_LANGS, act: 'pref-lang' })}</div></div>
      <div class="field"><span class="label">Appearance</span><div class="pref-look">${X.appearance.dot()}<span class="grow"><span class="medium">${esc(themeLabel())}</span><span class="t-xs muted" style="display:block">${esc(X.appearance.detail())}</span></span>${btn('Change', { size: 'sm', icon: 'palette', act: 'look-open' })}</div></div>
      <div class="mt-16">${switchRow({ title: 'Show how answers were found', desc: 'Show the searches and analysis steps above each answer.', on: f.steps, act: 'pref-steps' })}</div>
      <h3 class="t-subheading mt-16" id="pref-notif">Email notifications</h3>
      ${isAdmin() ? notif('syncs', 'A source stops syncing', 'So knowledge doesn’t go stale unnoticed.') + notif('requests', 'Someone requests access', 'For collections you own.') : ''}
      ${notif('docs', 'Documents I rely on change', 'When a source cited in your chats is updated.')}
      ${notif('digest', 'Weekly summary', isAdmin() ? 'Questions, knowledge gaps and sync health.' : 'New knowledge shared with you.')}`,
    foot: btn('Done', { v: 'primary', act: 'close-modal' }),
  };
};
A['pref-lang'] = el => setLang(el.dataset.value);
A['pref-name'] = el => {
  const f = prefs(), name = String(el?.value ?? f.name).trim(), before = me().name;
  if (!name) { f.err = 'Enter a display name.'; refreshLayer(); $('#pref-name')?.focus(); return; }
  if (f.err) f.err = '';
  if (name === before) { refreshLayer(); return; }
  f.name = name; PERSONAS[S.persona].name = name; persist(); refresh();
  toast('Display name updated', { action: { label: 'Undo', run: () => { PERSONAS[S.persona].name = before; if (S.modal?.name === 'prefs') prefs().name = before; persist(); refresh(); } } });
};
A['pref-steps'] = () => {
  const f = prefs(); f.steps = !f.steps; refreshLayer();
  toast(f.steps ? 'Answer steps shown' : 'Answer steps hidden', { action: { label: 'Undo', run: () => { f.steps = !f.steps; S.modal ? refreshLayer() : refresh(); } } });
};
A['pref-notif'] = el => {
  const n = prefs().notif, k = el.dataset.k; n[k] = !n[k]; refreshLayer();
  toast(n[k] ? 'Email notification turned on' : 'Email notification turned off', { action: { label: 'Undo', run: () => { n[k] = !n[k]; if (S.modal) refreshLayer(); } } });
};
const prefShowSteps = () => S.ui.prefs?.steps !== false;
M.shortcuts = () => ({
  size: 'sm', title: 'Keyboard shortcuts',
  body: `<dl class="kv" style="grid-template-columns:1fr auto;gap:12px 16px">${[['Search or ask', '⌘ K'], ['New chat', '⌘ ⇧ O'], ['Collapse or expand the sidebar', '⌘ \\'], ['Send message', '↵'], ['New line', '⇧ ↵'], ['Close dialog or panel', 'Esc']].map(([a, k]) => `<dt class="fg">${a}</dt><dd class="row gap-4">${k.split(' ').map(kbd).join('')}</dd>`).join('')}</dl>`,
  foot: btn('Done', { v: 'primary', act: 'close-modal' }),
});

function noAccessPage() {
  return `<div class="page">${emptyState({ icon: 'lock', title: 'You don’t have access to this page', desc: 'Ask a workspace admin if you need it. Everything you can use is in the sidebar.', actions: btn('Browse knowledge', { v: 'primary', href: '/knowledge' }) + btn('New chat', { href: '/chat' }) })}</div>`;
}
/** A route whose module this workspace hasn't turned on. */
function moduleOffPage(m) {
  return `<div class="page">${emptyState({ icon: 'layers', title: `${MODULES[m]?.label || 'This feature'} isn’t on in ${esc(curWs().name)}`, desc: esc(MODULES[m]?.desc || '') + (isAdmin() ? ' You can turn it on in Settings → Workspace setup.' : ' Ask a workspace admin if your team needs it.'), actions: (isAdmin() ? btn('Open workspace setup', { v: 'primary', href: '/settings?tab=setup' }) : '') + btn('Browse knowledge', { href: '/knowledge' }) })}</div>`;
}
/** A module held back for a later phase (LATER_PHASE_MODULES): what it will do, and that it's on the way. */
function comingSoonPage(m) {
  return `<div class="page">${emptyState({ icon: 'clock', title: `${MODULES[m]?.label || 'This feature'} is coming soon`, desc: `${MODULES[m]?.desc || ''} It arrives in an upcoming update.`, actions: btn('Browse knowledge', { v: 'primary', href: '/knowledge' }) })}</div>`;
}
P.notFound = () => `<div class="page">${emptyState({ icon: 'search', title: 'This page doesn’t exist', desc: 'The link may be old or mistyped.', actions: btn('Browse knowledge', { v: 'primary', href: '/knowledge' }) })}</div>`;

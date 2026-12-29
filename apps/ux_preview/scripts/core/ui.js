'use strict';
/* Component builders. Every screen composes from these; each returns an HTML
   string that maps to a HeroUI component (see styles/components.css).
   Interaction is declarative: data-act="name" → A[name](el, event),
   data-menu="name" → MENUS[name](el), data-bind="bucket.field" → S.ui. */

const ic = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
/** A navigation row's icon: the filled glyph while its page is the current one, the outline otherwise. */
const navIcon = (name, on) => ic(on && ICONS[name + '-fill'] ? name + '-fill' : name);
const spinner = (size = '') => `<span class="spinner ${size ? 'spinner--' + size : ''}" aria-hidden="true"></span>`;

/** Button. v: primary | secondary | tertiary | ghost | outline | danger | danger-soft | link. size: sm | md | lg.
    A disabled button needs a `tip` saying why (permission-blocked only — otherwise keep it enabled and validate on press). */
function btn(label, o = {}) {
  const { v = 'tertiary', size, icon, iconRight, act, data, disabled, loading, tip, id, cls, type = 'button', aria = '', href, menu, full, muted } = o;
  const c = cx('button', 'button--' + v, size && size !== 'md' && 'button--' + size, !label && 'button--icon-only', full && 'button--full-width', muted && 'button--muted', cls);
  const inner = (icon ? ic(icon) : '') + (label ? `<span>${esc(label)}</span>` : '') + (iconRight ? ic(iconRight) : '') + (loading ? spinner() : '');
  const a = [act && `data-act="${act}"`, menu && `data-menu="${menu}" aria-haspopup="menu" aria-expanded="false"`, dataAttrs(data),
    disabled && (href ? 'aria-disabled="true"' : 'disabled'), tip && `data-tip="${esc(tip)}"`, !label && tip && `aria-label="${esc(tip)}"`,
    id && `id="${id}"`, loading && 'aria-busy="true"', aria].filter(Boolean).join(' ');
  if (href) return `<a href="#${href}" class="${c}" ${a}>${inner}</a>`;
  return `<button type="${type}" class="${c}" ${a}>${inner}</button>`;
}
const iconBtn = (icon, tip, o = {}) => btn('', { v: 'ghost', icon, tip, muted: true, ...o });
/** Quiet text action (HeroUI Link button): btn({ v: 'link' }) with its icon after the label. */
const linkBtn = (label, o = {}) => btn(label, { ...o, v: 'link', icon: undefined, iconRight: o.icon });
/** Count badge with one meaning per tone: danger = something is broken, accent = needs you, default = information.
    Renders nothing for 0. `dot` shows a dot instead of the number (e.g. a collapsed group). */
function badge(n, { tone = 'default', label = '', dot = false, cls = '' } = {}) {
  if (!n) return '';
  const aria = label || (tone === 'default' ? `${n}` : `${n} need attention`);
  return dot ? `<span class="${cx('badge-dot', 'badge-dot--' + tone, cls)}" role="img" aria-label="${esc(aria)}"></span>`
    : `<span class="${cx('badge', tone !== 'default' && 'badge--' + tone, cls)}" aria-label="${esc(aria)}">${n > 99 ? '99+' : fmtNum(n)}</span>`;
}
/** Does typed text read like a question? Then Ask AI ranks first; otherwise Search documents does (⌘K). */
const QUESTION_RE = /^(how|what|when|where|why|who|whom|whose|which|can|could|would|do|does|did|is|are|was|were|should|tell me|explain|summari[sz]e|compare|show me|help me|làm sao|làm thế nào|tại sao|vì sao|khi nào|bao giờ|ở đâu|ai|cái gì|thế nào|như thế nào|có nên|giải thích|tóm tắt|so sánh)(\s|$)/i;
const isQuestion = q => { const s = String(q || '').trim(); return !!s && (/[?？]$/.test(s) || QUESTION_RE.test(s) || /\s(không|chưa|gì|nào|sao)$/i.test(s)); };

/** Display name of a document: its title without the file extension ("Cut-off Times.pdf" → "Cut-off Times"). One formatter everywhere. */
const bareName = n => String(n || '').replace(/\.[a-z0-9]{1,5}$/i, '');
/** Chip. tone: default | accent | success | warning | danger. variant: soft (default) | primary | tertiary | outline. */
function chip(label, o = {}) {
  const { tone = 'default', variant = 'soft', icon, dot, live, size, tip } = o;
  return `<span class="${cx('chip', 'chip--' + tone, 'chip--' + variant, size && 'chip--' + size, live && 'chip--live')}" ${tip ? `data-tip="${esc(tip)}"` : ''}>${icon ? ic(icon) : dot ? '<span class="chip__dot"></span>' : ''}${esc(label)}</span>`;
}
/* Status vocabulary — one place, plain language. Healthy steady states are quiet (tertiary). */
const STATUS = {
  doc: { ready: ['success', 'Processed', 'tertiary'], processing: ['accent', 'Processing', 'soft', 1], pending: ['default', 'Not processed'], analyzed: ['default', 'Analyzed, not indexed'], held: ['warning', 'Awaiting confirmation'], failed: ['danger', 'Processing failed'], outdated: ['warning', 'Outdated'], unsupported: ['default', 'Not supported'] },
  source: { healthy: ['success', 'Up to date', 'tertiary'], syncing: ['accent', 'Syncing', 'soft', 1], failed: ['danger', 'Sync failed'], reconnect: ['danger', 'Reconnect needed'], paused: ['default', 'Paused'] },
  account: { connected: ['success', 'Connected', 'tertiary'], expired: ['danger', 'Reconnect needed'], error: ['warning', 'Can’t reach'], disabled: ['default', 'Disabled'] },
  run: { queued: ['accent', 'Queued', 'soft', 1], running: ['accent', 'In progress', 'soft', 1], completed: ['success', 'Completed', 'tertiary'], partial: ['warning', 'Completed with issues'], failed: ['danger', 'Failed'], cancelled: ['default', 'Cancelled'] },
  member: { active: ['success', 'Active', 'tertiary'], suspended: ['danger', 'Suspended'], invited: ['accent', 'Invited'] },
  request: { pending: ['warning', 'Pending'], approved: ['success', 'Approved'], denied: ['default', 'Denied'] },
  outcome: { success: ['success', 'Succeeded', 'tertiary'], failure: ['danger', 'Failed'] },
  ws: { active: ['success', 'Active', 'tertiary'], suspended: ['danger', 'Suspended'], new: ['accent', 'Setting up'] },
  service: { operational: ['success', 'Operational', 'tertiary'], degraded: ['warning', 'Degraded'], down: ['danger', 'Outage'] },
  connector: { builtin: ['default', 'Built in'], enabled: ['success', 'Enabled', 'tertiary'], disabled: ['default', 'Disabled'], unavailable: ['default', 'Not available'] },
};
function status(kind, value) {
  const s = STATUS[kind]?.[value];
  if (!s) return chip(String(value || '—'));
  const [tone, label, variant = 'soft', live] = s;
  return chip(label, { tone, variant, dot: true, live: !!live });
}

/** Avatar with a name-stable category tone (soft tile + ink, like `item-icon--tone`); never a status color. */
function avatar(name, size = 'md') {
  return `<span class="${cx('avatar avatar--tone', 'tone-' + categoryTone(name), size !== 'md' && 'avatar--' + size)}" aria-hidden="true">${esc(initials(name))}</span>`;
}
/** The workspace mark: its logo (`ws.logo.src`, WorkspaceSettings.branding.logo) cropped to the rounded square, else the
   first letter of its name; a logo that fails to load falls back to the letter. alt is empty: the name is always beside it. */
function wsMark(ws, size = 28) {
  const logo = ws.logo?.src;
  const img = logo ? `<img class="ws-mark__img" src="${esc(logo)}" alt="" onerror="this.parentNode.classList.remove('ws-mark--logo');this.remove()">` : '';
  return `<span class="ws-mark${logo ? ' ws-mark--logo' : ''}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.46)}px;${ws.color && !logo ? `background:${ws.color}` : ''}" aria-hidden="true">${esc((ws.name || '?')[0])}${img}</span>`;
}
const FILE_KIND = { pdf: 'pdf', doc: 'doc', docx: 'doc', md: 'text', txt: 'text', html: 'text', json: 'text', xls: 'sheet', xlsx: 'sheet', csv: 'sheet', ppt: 'slide', pptx: 'slide', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', zip: 'archive' };
/** What kind of file it is: a solid sheet in the format's colour, no tile. */
function fileIcon(type, size = '') { const k = FILE_KIND[String(type || '').toLowerCase()] || 'text'; return `<span class="file-icon file-icon--${k} ${size ? 'file-icon--' + size : ''}" aria-hidden="true">${ic('ft-' + k)}</span>`; }
const APPS = {
  gdrive: { name: 'Google Drive', glyph: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path fill="#F5B400" d="M8.1 3h7.8l6.6 11.4h-7.8z"/><path fill="#2B7DE9" d="M22.5 14.4 18.6 21H5.4l3.9-6.6z"/><path fill="#1E9E5A" d="M8.1 3 1.5 14.4 5.4 21l6.6-11.4z"/></svg>` },
  confluence: { name: 'Confluence', glyph: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path fill="#1868DB" d="M3.2 16.9c-.3.4-.6 1-.8 1.4-.2.4-.1.9.3 1.1l4 2.5c.4.3 1 .1 1.2-.3.2-.3.4-.8.7-1.3 1.6-2.7 3.3-2.4 6.3-1l4 1.9c.5.2 1 0 1.2-.5l1.9-4.3c.2-.4 0-1-.5-1.2-.9-.4-2.6-1.2-4.1-1.9-5.6-2.7-10.4-2.5-14.2 3.6z"/><path fill="#1868DB" opacity=".75" d="M20.8 7.1c.3-.4.6-1 .8-1.4.2-.4.1-.9-.3-1.1l-4-2.5c-.4-.3-1-.1-1.2.3-.2.3-.4.8-.7 1.3-1.6 2.7-3.3 2.4-6.3 1l-4-1.9c-.5-.2-1 0-1.2.5L2 7.6c-.2.4 0 1 .5 1.2.9.4 2.6 1.2 4.1 1.9 5.6 2.7 10.4 2.5 14.2-3.6z"/></svg>` },
  upload: { name: 'File upload', glyph: s => `<svg class="i" style="width:${Math.round(s * .8)}px;height:${Math.round(s * .8)}px;color:var(--muted)" aria-hidden="true"><use href="#i-upload"/></svg>` },
  sharepoint: { name: 'SharePoint', glyph: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><circle cx="11" cy="8" r="6" fill="#036C70"/><circle cx="16" cy="13" r="5" fill="#1A9BA1"/><circle cx="11.5" cy="17.5" r="4" fill="#37C6D0"/></svg>` },
  notion: { name: 'Notion', glyph: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3" fill="#fff" stroke="#111" stroke-width="1.6"/><path d="M8 7.5v9M8 7.5l8 9M16 7.5v9" stroke="#111" stroke-width="1.8" fill="none"/></svg>` },
  slack: { name: 'Slack', glyph: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><rect x="9.5" y="2" width="3.5" height="9" rx="1.75" fill="#36C5F0"/><rect x="13" y="9.5" width="9" height="3.5" rx="1.75" fill="#2EB67D"/><rect x="11" y="13" width="3.5" height="9" rx="1.75" fill="#ECB22E"/><rect x="2" y="11" width="9" height="3.5" rx="1.75" fill="#E01E5A"/></svg>` },
  github: { name: 'GitHub', provider: 'GitHub', url: 'https://github.com/finx', glyph: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path fill="#1F2328" d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z"/></svg>` },
  jira: { name: 'Jira', provider: 'Atlassian', url: 'https://finx.atlassian.net/browse', glyph: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path fill="#1868DB" d="M21.6 11.3 12.7 2.4 12 1.7 5.3 8.4 2.4 11.3a1 1 0 0 0 0 1.4l6.1 6.1L12 22.3l6.7-6.7.1-.1 2.8-2.8a1 1 0 0 0 0-1.4zM12 15l-3-3 3-3 3 3z"/></svg>` },
  website: { name: 'Website', provider: 'the website', url: 'https://www.example.com', glyph: s => `<svg class="i" style="width:${Math.round(s * .8)}px;height:${Math.round(s * .8)}px;color:var(--muted)" aria-hidden="true"><use href="#i-globe"/></svg>` },
};
function appIcon(key, size = '') { const px = size === 'lg' ? 24 : size === 'sm' ? 16 : 20; return `<span class="app-icon ${size ? 'app-icon--' + size : ''}" aria-hidden="true">${APPS[key]?.glyph(px) || ''}</span>`; }
const kbd = k => `<kbd class="kbd">${esc(k)}</kbd>`;
/** Category tones (tokens.css `--tone-*`): identity colors for kinds (permission groups, roles), never for status. */
const CATEGORY_TONES = ['blue', 'violet', 'teal', 'amber', 'pink', 'green'];
const categoryTone = key => CATEGORY_TONES[hashOf(String(key)) % CATEGORY_TONES.length];
/** A stable color for one of many kinds (top concepts): a hue hashed from `key`, skipping the red band status owns, at the
    lightness and chroma of the category tones. Six tones are too few for dozens of domains; this keeps neighbours apart. */
const categoryColor = key => `oklch(63% 0.15 ${45 + (hashOf(String(key)) % 300)})`;
/** The colors people give top concepts (concept.color, lowercase #rrggbb): twelve hues apart, mid-tone so their soft tiles and
    tags read in light and dark, no status red. The web's `DOMAIN_COLORS` (src/lib/tones.ts) is the same list. */
const DOMAIN_COLORS = [['#2f6fb5', 'Blue'], ['#0e7c66', 'Emerald'], ['#c2620f', 'Orange'], ['#6b4fbf', 'Violet'], ['#b4467a', 'Pink'], ['#1f7a8c', 'Cyan'],
  ['#4e6b2e', 'Olive'], ['#a8790e', 'Amber'], ['#4c51bf', 'Indigo'], ['#9c3fa8', 'Plum'], ['#8a5a3c', 'Brown'], ['#4f5865', 'Slate']];
/** A new domain's color: the first palette color no domain uses (`used`: their colors); the palette repeats once all are taken. */
const freeDomainColor = used => {
  const taken = new Set(used.filter(Boolean).map(c => c.toLowerCase()));
  return (DOMAIN_COLORS.find(([c]) => !taken.has(c)) || DOMAIN_COLORS[used.length % DOMAIN_COLORS.length])[0];
};
/** Icon tile. `tone` is a status tone (accent, success, warning, danger) or a category tone (CATEGORY_TONES). */
const itemIcon = (icon, tone = '', size = '') => `<span class="${cx('item-icon', CATEGORY_TONES.includes(tone) ? `item-icon--tone tone-${tone}` : tone && 'item-icon--' + tone, size && 'item-icon--' + size)}" aria-hidden="true">${ic(icon)}</span>`;
/** Yes/no cell of a comparison table: a soft green check disc or a quiet dash, with the answer for screen readers. */
const tick = (on, { yes = 'Allowed', no = 'Not allowed' } = {}) =>
  `<span class="tick tick--${on ? 'on' : 'off'}" aria-hidden="true">${ic(on ? 'check' : 'minus')}</span><span class="sr-only">${esc(on ? yes : no)}</span>`;

/* ── Layout: AppShell (core/shell.js) = sidebar + main; main = CompactHeader (one top row, shell-owned) + the scrolling page.
   A page never draws its own header row: it declares its title, chip, meta and actions with pageHeader(), its parents with
   crumbs(), and its section tabs with contextBar(); the shell renders the one top row from them. ── */
/** Declare the page's header. Two shapes:
    - Index pages (no `lead`): nothing renders in the page. The title (H1), its chip (`extra`), a short status line (`meta`;
      `desc` is accepted as the same) and the page's actions sit in the top row, so content starts right under it.
    - Entity pages (`lead`: a space, collection, request…): a compact identity block opens the page (mark, H1,
      `desc` as its meta lines); the top row keeps the parent trail and the actions, and shows the title once the block
    scrolls away. `heading` replaces the hero's plain H1 when the title is interactive (e.g. rename). `inPage: true` is for
    surfaces that draw their own identity block with the H1 (the reader): the top row treats it as a hero but nothing is
    rendered. `center` (index pages): tools centred in the top row over the page (Browse's search and Ask AI). Returns the HTML to
    place first in the page ('' for index pages). */
function pageHeader({ title, desc = '', meta = '', actions = '', extra = '', lead = '', heading = '', inPage = false, center = '' }) {
  // Index pages: `heading` (e.g. editableTitle({ tag: 'h1', cls: 'topbar__title' })) replaces the top row's plain H1.
  S.head = { title, extra, actions, center, meta: lead || inPage ? '' : meta || desc, hero: !!lead || inPage, heading: lead || inPage ? '' : heading };
  if (!lead) return '';
  return `<header class="page-hero" id="page-hero"><div class="page-hero__lead">${lead}</div><div class="page-hero__body"><div class="page-hero__title-row">${heading || `<h1 class="page-hero__title">${esc(title)}</h1>`}${extra}</div>${desc ? `<div class="page-hero__meta">${desc}</div>` : ''}</div></header>`;
}
/** Parents of the current page for the top row: crumbs([{label, to}, …, {label: current}]). The last item is the current page;
    the top row shows the parents as a quiet trail (only the nearest one, as a Back button, on phones). */
function crumbs(list) { S.crumbs = list; return ''; }
/** ContextualToolbar: views of ONE thing (an entity's tabs — a space, a collection — or the views of one list, like Work's
    Mine · Shared) in one row that sticks under the top row. An area's sections are never tabs: they are sidebar sub-rows
    (pageSections). The only sticky row a page adds; filters and search stay in the content. */
function contextBar(nav, tools = '') {
  return `<div class="ctx-bar">${nav}${tools ? `<div class="ctx-bar__tools">${tools}</div>` : ''}</div>`;
}
/** An area's sections as sidebar sub-rows of its row (shell navItem `children`): defs [{ id, label, title?, count?, tone? }] for
    the page at `path`, addressed by ?tab=. The current one is the page's ?tab= (or `fallback`). `section(query)` resolves the
    page's section; `title` is what the top row shows for it (default: its label). */
function pageSections(path, defs, fallback = defs[0]?.id) {
  const of = query => (defs.some(d => d.id === query?.tab) ? query.tab : fallback);
  const nav = () => { const cur = S.cur, here = cur?.path === path ? of(cur.query) : ''; return defs.map(d => ({ ...d, to: `${path}?tab=${d.id}`, current: d.id === here })); };
  const title = query => { const d = defs.find(x => x.id === of(query)); return d?.title || d?.label || ''; };
  return { nav, section: of, title };
}
function section(title, body, { desc = '', actions = '', id = '' } = {}) {
  return `<section class="section" ${id ? `id="${id}"` : ''}><div class="section__header"><div class="grow"><h2 class="section__title">${esc(title)}</h2>${desc ? `<p class="section__description">${desc}</p>` : ''}</div>${actions ? `<div class="row gap-8">${actions}</div>` : ''}</div>${body}</section>`;
}
/** Settings-style row: label column + controls column. */
function formSection(title, desc, body) { return `<div class="form-section"><div><h3 class="form-section__title">${esc(title)}</h3>${desc ? `<p class="form-section__description">${desc}</p>` : ''}</div><div class="stack">${body}</div></div>`; }
/** Card. Pass title for a header; body is raw HTML. */
function card(body, { title = '', desc = '', actions = '', cls = '', foot = '', icon = '' } = {}) {
  const head = title ? `<div class="card__header">${icon}<div class="grow"><h3 class="card__title">${esc(title)}</h3>${desc ? `<p class="card__description">${desc}</p>` : ''}</div>${actions ? `<div class="row gap-4 none">${actions}</div>` : ''}</div>` : '';
  return `<div class="${cx('card', cls)}">${head}${body}${foot ? `<div class="card__footer">${foot}</div>` : ''}</div>`;
}
/** KPI card (HeroUI CRM). tone colors the icon only. */
function statCard({ icon, label, value, meta = '', tone = '', act, data, extra = '' }) {
  const tag = act ? 'button' : 'div';
  return `<${tag} class="card stat ${act ? 'card--action' : ''}" ${act ? `type="button" data-act="${act}"` : ''} ${dataAttrs(data)}><div class="stat__label"><span class="stat__icon ${tone ? 'stat__icon--' + tone : ''}">${ic(icon, 'i-sm')}</span>${esc(label)}</div><div class="stat__value">${value}</div>${meta ? `<div class="stat__meta">${meta}</div>` : ''}${extra}</${tag}>`;
}
/** Buttons inside alerts and list rows are decisions, not page actions: primary/tertiary become secondary, every size becomes sm. */
function quietActions(html) {
  return String(html || '').replace(/class="button ([^"]*)"/g, (m, c) => {
    const k = c.split(/\s+/).filter(x => x !== 'button--lg' && x !== 'button--sm').map(x => (x === 'button--primary' || x === 'button--tertiary' ? 'button--secondary' : x));
    return `class="button ${k.join(' ')} button--sm"`;
  });
}
/** List item (ListBox row). `act` or `href` makes the whole row the click target: the title becomes the real button/link and is
    stretched over the row, so trailing actions stay sibling controls (never nested inside an interactive row).
    lines: 2 lets the title wrap to two lines on phones (messages, notifications). */
function item({ lead = '', title, titleExtra = '', desc = '', meta = '', trail = '', act, data, href, cls = '', unread, lines = 1 }) {
  const t = `<span class="truncate">${title}</span>`;
  const head = act ? `<button type="button" class="item__action" data-act="${act}" ${dataAttrs(data)}>${t}</button>` : href && trail ? `<a class="item__action" href="#${href}">${t}</a>` : t;
  const inner = `${lead ? `<span class="item__lead">${lead}</span>` : ''}<span class="item__body"><span class="item__title">${head}${unread ? '<span class="sr-only">Unread</span>' : ''}${titleExtra}</span>${desc ? `<span class="item__desc">${desc}</span>` : ''}</span>${meta ? `<span class="item__meta">${meta}</span>` : ''}${trail ? `<span class="item__trail">${quietActions(trail)}</span>` : ''}`;
  const c = cx('item', (act || href) && 'item--action', unread && 'item--unread', lines === 2 && 'item--lines-2', cls);
  if (href && !trail) return `<a class="${c}" href="#${href}">${inner}</a>`;
  return `<div class="${c}">${inner}</div>`;
}
const list = (items, cls = '') => `<div class="list ${cls}">${items.join('')}</div>`;
function kv(pairs) { return `<dl class="kv">${pairs.filter(Boolean).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`; }
const separator = () => '<hr class="separator">';

/** Alert. tone: default | accent | success | warning | danger. */
function alertBox(tone, title, desc = '', actions = '', { soft = true, icon } = {}) {
  const icn = icon || { default: 'info', accent: 'info', success: 'check-circle', warning: 'alert', danger: 'alert-circle' }[tone];
  return `<div class="${cx('alert', 'alert--' + tone, soft && 'alert--soft')}" role="${tone === 'danger' ? 'alert' : 'status'}"><span class="alert__indicator">${ic(icn)}</span><div class="alert__content">${title ? `<div class="alert__title">${esc(title)}</div>` : ''}${desc ? `<div class="alert__description">${desc}</div>` : ''}</div>${actions ? `<div class="alert__actions">${quietActions(actions)}</div>` : ''}</div>`;
}
function emptyState({ icon = 'inbox', title, desc = '', actions = '', tone = '', boxed = false, compact = false }) {
  return `<div class="${cx('empty-state', boxed && 'empty-state--boxed', compact && 'empty-state--compact')}" role="status"><div class="empty-state__icon ${tone ? 'empty-state__icon--' + tone : ''}">${ic(icon, 'i-lg')}</div><div class="empty-state__title">${esc(title)}</div>${desc ? `<div class="empty-state__description">${desc}</div>` : ''}${actions ? `<div class="empty-state__actions">${actions}</div>` : ''}</div>`;
}
/** A load failure. `retry: false` when trying again can't help (no access, nothing there); `actions`: another way forward. */
function errorState({ title = 'This didn’t load', desc = 'Check your connection and try again. Nothing was lost.', boxed = true, retry = true, actions = '' } = {}) {
  return emptyState({ icon: 'alert-circle', tone: 'danger', title, desc: esc(desc), actions: (retry ? btn('Try again', { icon: 'retry', act: 'retry-load' }) : '') + actions, boxed });
}
function skelRows(n = 6) {
  return `<div class="table-root" aria-busy="true" aria-label="Loading"><div class="table__scroll" style="background:var(--surface);margin-top:36px">${Array.from({ length: n }, (_, i) => `<div class="row gap-12" style="padding:14px 16px;${i ? 'border-top:1px solid var(--separator)' : ''}"><span class="skeleton" style="width:32px;height:32px;border-radius:8px"></span><div class="grow stack gap-6"><span class="skeleton skeleton--line" style="width:${30 + (i * 17) % 35}%"></span><span class="skeleton skeleton--line" style="width:${18 + (i * 11) % 20}%;height:10px"></span></div><span class="skeleton skeleton--line hide-sm" style="width:72px"></span></div>`).join('')}</div></div>`;
}
function skelCards(n = 6) { return `<div class="grid cols-3" aria-busy="true">${Array.from({ length: n }, () => `<div class="card"><span class="skeleton" style="width:36px;height:36px;border-radius:10px"></span><span class="skeleton skeleton--line" style="width:60%"></span><span class="skeleton skeleton--line" style="width:85%;height:10px"></span></div>`).join('')}</div>`; }
function progress(value, tone = '', label = 'Progress') { return `<div class="progress-bar ${tone ? 'progress-bar--' + tone : ''}" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${Math.round(value)}" aria-valuemin="0" aria-valuemax="100"><span class="progress-bar__fill" style="width:${Math.max(0, Math.min(100, value))}%"></span></div>`; }

/** Wrap a data region in the prototype page state (live | loading | empty | error). */
function gate({ ok, loading, empty, error }) {
  const st = S.navLoading ? 'loading' : S.pageState;
  if (st === 'loading') return loading ? loading() : skelRows();
  if (st === 'error') return error ? error() : errorState();
  if (st === 'empty' && empty) return empty();
  return ok();
}
/** The page's reads are still in flight (a first visit's simulated load, or the forced Loading state). */
const pageLoading = () => S.navLoading || S.pageState === 'loading';
/** Content that lands after first paint fades in once (`.appear`, components.css): the class while the fade after the
    page's reads landed (S.arrivedAt) is running, nothing on later renders or when it was there at first paint. */
const APPEAR_MS = 160;
const arrival = () => (Date.now() - S.arrivedAt < APPEAR_MS ? 'appear' : '');

/* ── Forms ── */
/** Labelled field. control is the input HTML; error replaces the description. */
function field({ id, label, desc = '', error = '', required, optional, control, counter = '' }) {
  return `<div class="field">${label ? `<label class="label" for="${id}">${esc(label)}${required ? '<span class="label__req" aria-hidden="true">*</span>' : ''}${optional ? '<span class="label__opt">(optional)</span>' : ''}</label>` : ''}${control}${error ? `<div class="field-error" id="${id}-err" role="alert">${ic('alert-circle')}<span>${esc(error)}</span></div>` : (desc || counter) ? `<div class="row between gap-12"><div class="description" id="${id}-desc">${desc}</div>${counter}</div>` : ''}</div>`;
}
/** Text input bound to S.ui by dotted path (data-bind). attrs:'data-live' re-renders on each keystroke. */
function input({ id, bind, value = '', placeholder = '', type = 'text', attrs = '', cls = '', autofocus, onEnter, invalid, size, autocomplete = 'off' }) {
  return `<input class="${cx('input', size && 'input--' + size, cls)}" id="${id}" name="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${bind ? `data-bind="${bind}"` : ''} ${onEnter ? `data-enter="${onEnter}"` : ''} ${autofocus ? 'data-autofocus' : ''} ${invalid ? `aria-invalid="true" aria-describedby="${id}-err"` : ''} autocomplete="${esc(autocomplete)}" ${attrs}>`;
}
function textarea({ id, bind, value = '', placeholder = '', rows = 4, attrs = '', cls = '', invalid }) {
  return `<textarea class="${cx('textarea', cls)}" id="${id}" name="${id}" rows="${rows}" placeholder="${esc(placeholder)}" ${bind ? `data-bind="${bind}"` : ''} ${invalid ? `aria-invalid="true" aria-describedby="${id}-err"` : ''} ${attrs}>${esc(value)}</textarea>`;
}
/** Click-to-edit title: the name itself is the control. At rest a button with the text and a pencil (shown on hover and
    focus, always on touch); pressing it → A[edit](el). While `editing`, an input of the same size: Enter or leaving it
    → A[commit](el) (read el.value; make it idempotent — Enter re-renders, then the field loses focus), Escape →
    A[cancel](el). `error` shows under it and keeps it open. `cls` sizes it (e.g. 'etitle--lg'); `data` goes on both.
    `headingId` puts an id on the heading (dialog/drawer `aria-labelledby`); drawers and dialogs pass `titleEdit: {…}` instead. */
function editableTitle({ id, value, editing, edit, commit, cancel, tag = 'h2', cls = '', label = 'Rename', maxlength = 80, error = '', data, placeholder = '', headingId = '' }) {
  const d = dataAttrs(data), hid = headingId ? ` id="${headingId}"` : '';
  if (!editing) return `<${tag}${hid} class="${cx('etitle', cls)}"><button type="button" class="etitle__btn" id="${id}-btn" data-act="${edit}" ${d} data-tip="${esc(label)}"><span class="etitle__text" translate="no">${esc(value)}</span>${ic('pencil', 'etitle__pen')}<span class="sr-only">${esc(label)}</span></button></${tag}>`;
  return `<${tag}${hid} class="${cx('etitle', 'is-editing', cls)}"><input class="input etitle__input" id="${id}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="${maxlength}" data-enter="${commit}" data-blur="${commit}" data-esc="${cancel}" ${d} data-autofocus autocomplete="off" spellcheck="false" aria-label="${esc(label)}" ${error ? `aria-invalid="true" aria-describedby="${id}-err"` : ''}></${tag}>`
    + (error ? `<div class="field-error etitle__err" id="${id}-err" role="alert">${ic('alert-circle')}<span>${esc(error)}</span></div>` : '');
}
/** Native select (HeroUI Select visuals). options: [[value,label],…]. change → A[change](el). */
function select({ id, bind, value, options, attrs = '', cls = '', change, size, label }) {
  return `<select class="${cx('select', size && 'select--' + size, cls)}" id="${id}" ${bind ? `data-bind="${bind}"` : ''} ${change ? `data-change="${change}"` : ''} ${label ? `aria-label="${esc(label)}"` : ''} ${attrs}>${options.map(o => { const [v, l] = Array.isArray(o) ? o : [o.value, o.label]; return `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
}
/** Slider (HeroUI Slider visuals): a label with its value, a track whose filled part shows the value, optional end labels.
    `input` fires while dragging (keep it light: update in place with setSlider), `change` once released. */
function slider({ id, value, min = 0, max = 100, step = 1, input, change, label, valueText = '', ends }) {
  const fill = ((value - min) / (max - min)) * 100;
  return `<div class="slider"><div class="slider__head"><label class="slider__label" for="${id}">${esc(label)}</label><output class="slider__value num" for="${id}" id="${id}-val">${esc(valueText)}</output></div>`
    + `<input type="range" class="slider__input" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" style="--fill:${fill}%" aria-valuetext="${esc(valueText)}" ${input ? `data-input="${input}"` : ''} ${change ? `data-change="${change}"` : ''}>`
    + `${ends ? `<div class="slider__ends" aria-hidden="true"><span>${esc(ends[0])}</span><span>${esc(ends[1])}</span></div>` : ''}</div>`;
}
/** Move a slider's fill and value text in place (while dragging). */
function setSlider(el, valueText) {
  const min = +el.min || 0, max = +el.max || 100;
  el.style.setProperty('--fill', `${((+el.value - min) / (max - min)) * 100}%`);
  el.setAttribute('aria-valuetext', valueText);
  const out = document.getElementById(`${el.id}-val`); if (out) out.textContent = valueText;
}
function switchCtl({ id, on, act, data, disabled, label }) {
  return `<button type="button" role="switch" class="switch" ${id ? `id="${id}"` : ''} aria-checked="${!!on}" ${label ? `aria-label="${esc(label)}"` : ''} ${act ? `data-act="${act}"` : ''} ${dataAttrs(data)} ${disabled ? 'disabled' : ''}></button>`;
}
/** Label + description on the left, switch on the right. */
function switchRow({ title, desc = '', ...o }) { return `<div class="switch-row"><div class="grow"><div class="medium">${esc(title)}</div>${desc ? `<div class="description mt-4">${desc}</div>` : ''}</div>${switchCtl({ label: title, ...o })}</div>`; }
function checkbox({ id, label = '', checked, act, data, bind, aria, indeterminate, disabled }) {
  return `<label class="checkbox"><input type="checkbox" ${id ? `id="${id}"` : ''} ${checked ? 'checked' : ''} ${indeterminate ? 'data-indeterminate' : ''} ${act ? `data-act="${act}"` : ''} ${bind ? `data-bind="${bind}"` : ''} ${dataAttrs(data)} ${aria ? `aria-label="${esc(aria)}"` : ''} ${disabled ? 'disabled' : ''}><span class="checkbox__control">${ic('check')}</span>${label ? `<span class="checkbox__label">${label}</span>` : ''}</label>`;
}
/** Radio cards: options [[value, title, desc, icon?], …]. With an icon the card leads with an icon tile (tinted when selected)
    instead of the radio dot. Selecting fires A[act] with data-value. */
function choiceGroup({ name, value, options, act, data, cols = 1 }) {
  return `<div class="${cx('choice-group', cols >= 3 && options.some(o => o[3]) && 'choice-group--tiles')}" role="radiogroup" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${options.map(([v, t, d, icon]) => `<label class="${cx('choice', icon && 'choice--icon')}"><input type="radio" name="${name}" value="${esc(v)}" ${String(v) === String(value) ? 'checked' : ''} data-change="${act}" data-value="${esc(v)}" ${dataAttrs(data)}>${icon ? `<span class="choice__icon" aria-hidden="true">${ic(icon)}</span>` : '<span class="radio__control" aria-hidden="true"></span>'}<span class="grow"><span class="choice__title">${esc(t)}</span>${d ? `<span class="choice__desc" style="display:block">${d}</span>` : ''}</span></label>`).join('')}</div>`;
}
/** Disclosure (HeroUI Disclosure) for progressive disclosure: a quiet header row (title, optional summary of the current
    choice) that expands its body. State lives at S.ui[path] (dotted) and is flipped by A['ui-toggle'], so it survives re-renders. */
function disclosure({ path, title, summary = '', body, icon = '' }) {
  const open = !!getPath(path), id = 'dsc-' + path.replace(/\W/g, '-');
  return `<div class="${cx('disclosure', open && 'is-open')}"><button type="button" class="disclosure__trigger" aria-expanded="${open}" aria-controls="${id}" data-act="ui-toggle" data-path="${esc(path)}">${icon ? ic(icon) : ''}<span class="grow">${esc(title)}</span>${summary ? `<span class="disclosure__summary">${summary}</span>` : ''}${ic('chevron-down', 'disclosure__chevron')}</button>${open ? `<div class="disclosure__body" id="${id}">${body}</div>` : ''}</div>`;
}
/** Segmented toggle (HeroUI ToggleButtonGroup) — in-content filters and view options. options: [[value, label, icon?],…].
    iconOnly: buttons show only the icon; the label becomes the accessible name and tooltip. */
function seg({ value, options, act, data, label = '', full, iconOnly, size }) {
  return `<div class="${cx('toggle-group', full && 'toggle-group--full', iconOnly && 'toggle-group--icons', size === 'sm' && 'toggle-group--sm')}" role="group" ${label ? `aria-label="${esc(label)}"` : ''}>${options.map(o => { const [v, l, icon] = Array.isArray(o) ? o : [o, o]; const only = iconOnly && icon; return `<button type="button" aria-pressed="${String(v) === String(value)}" data-act="${act}" data-value="${esc(v)}" ${dataAttrs(data)} ${only ? `aria-label="${esc(l)}" data-tip="${esc(l)}"` : ''}>${icon ? ic(icon, 'i-sm') : ''}${only ? '' : esc(l)}</button>`; }).join('')}</div>`;
}
/** Color swatch picker (HeroUI ColorSwatchPicker). options: [[value, label, cssColor], …]; fires A[act] with data-value and
    `data`. size: 'sm' = 24 px swatches (HeroUI size="sm"). */
function swatchPicker({ value, options, act, data = {}, label = '', labelled = false, size = '' }) {
  return `<div class="${cx('color-swatch-picker', labelled && 'color-swatch-picker--labelled', size && 'color-swatch-picker--' + size)}" role="radiogroup" ${label ? `aria-label="${esc(label)}"` : ''}>${options.map(([v, l, color]) => {
    const on = String(v) === String(value);
    const sw = `<button type="button" role="radio" class="color-swatch-picker__item" aria-checked="${on}" aria-label="${esc(l)}" ${labelled ? '' : `data-tip="${esc(l)}"`} data-act="${act}" data-value="${esc(v)}" ${dataAttrs(data)}><span class="color-swatch-picker__swatch" style="background:${color}"></span>${on ? `<span class="color-swatch-picker__indicator">${ic('check')}</span>` : ''}</button>`;
    return labelled ? `<span class="color-swatch-picker__option">${sw}<span>${esc(l)}</span></span>` : sw;
  }).join('')}</div>`;
}
/** Page-section tabs as links (deep-linkable `base?tab=id`, aria-current). variant: primary (pill) | secondary (underline).
    With `act` they are an in-content filter instead: toggle buttons (aria-pressed), not ARIA tabs without panels.
    Tabs switch WHAT you see (views, an entity's parts); a segmented control (seg) changes an option of the same list (open or
    closed, layout, time range). `count` is only what waits on someone, shown as a badge (`tone`: accent | danger); how many
    things a tab holds belongs to its list. `{ sep: true }` draws a quiet divider between groups of tabs. `data`: on each button.
    Narrow containers scroll the tabs with an edge fade (syncOverflow in app.js); the current tab is kept in view. */
function tabs(items, active, base, { variant = 'secondary', act, label = 'Sections', data } = {}) {
  return `<nav class="tabs ${variant === 'secondary' ? 'tabs--secondary' : ''}" aria-label="${esc(label)}" data-overflow><div class="tabs__list" ${act ? 'role="group"' : ''}>${items.map(t => {
    if (t.sep) return '<span class="tabs__sep" aria-hidden="true"></span>';
    const sel = t.id === active;
    const inner = `${t.icon ? ic(t.icon, 'i-sm') : ''}${esc(t.label)}${badge(+t.count || 0, { tone: t.tone || 'accent' })}`;
    return act ? `<button type="button" class="tabs__tab" aria-pressed="${sel}" data-act="${act}" data-value="${t.id}" ${dataAttrs(data)}>${inner}</button>`
      : `<a class="tabs__tab" href="#${base}?tab=${t.id}" ${sel ? 'aria-current="page"' : ''}>${inner}</a>`;
  }).join('')}</div></nav>`;
}

/* ── Collections: search, filters, sort, select, paging ── */
/** The one search input (HeroUI SearchField). Modes:
    - uiKey: filters a list — value is S.ui[uiKey].q, typing sets it (page 1) and re-renders;
    - bind:  dotted S.ui path (dialogs/pickers); `live` re-renders on each keystroke;
    - act:   A[act](el, e) runs on each keystroke (with or without bind).
    Always has a clear (×) button while non-empty (CSS-driven, so it appears without a re-render); Escape clears too.
    size: sm (toolbars, default) | md (dialogs/pickers) | lg (page-level search). full: no max width. enter: A[enter] on ↵.
    blur: A[blur] when the person leaves the field; esc: A[esc] on Escape once the field is empty (a non-empty one clears first). */
function searchField({ uiKey, bind, act, value, placeholder = 'Search', id, size = 'sm', autofocus, label, full, live, enter, blur, esc: onEsc, cls = '' }) {
  const v = value ?? (uiKey ? ui(uiKey).q : bind ? getPath(bind) : '') ?? '';
  id = id || (uiKey ? uiKey + '-q' : bind ? 'sf-' + bind.replace(/\W/g, '-') : 'sf-' + (act || 'q'));
  const attrs = [uiKey ? `data-input="ui-q" data-ui="${uiKey}"` : act ? `data-input="${act}"` : '', bind && `data-bind="${bind}"`, live && 'data-live', enter && `data-enter="${enter}"`, blur && `data-blur="${blur}"`, onEsc && `data-esc="${onEsc}"`, autofocus && 'data-autofocus'].filter(Boolean).join(' ');
  return `<div class="${cx('search-field', 'search-field--' + size, (full || size === 'lg') && 'search-field--full', cls)}">${ic('search', size === 'lg' ? 'i-lg' : '')}<input class="${cx('input', size !== 'md' && 'input--' + size)}" id="${id}" type="search" placeholder="${esc(placeholder || ' ')}" value="${esc(v)}" ${attrs} aria-label="${esc(label || placeholder)}" autocomplete="off" enterkeyhint="search"><span class="search-field__clear">${iconBtn('x', 'Clear search', { size: 'sm', act: 'search-clear' })}</span></div>`;
}
/** Single-select filter (dropdown). options: [[value,label],…]; '' = any. */
function filterButton(label, uiKey, fieldName, options) {
  const v = ui(uiKey)[fieldName] || ''; const cur = options.find(o => o[0] === v);
  return `<button type="button" class="${cx('filter-button', v && 'is-set')}" data-menu="filter" data-ui="${uiKey}" data-field="${fieldName}" data-opts="${esc(JSON.stringify(options))}" data-label="${esc(label)}" aria-haspopup="menu" aria-expanded="false">${v ? '' : ic('filter')}${esc(label)}${v ? `: ${esc(cur?.[1] || v)}` : ''}${ic('chevron-down')}</button>`;
}
function clearFilters(uiKey, fields) { const u = ui(uiKey); return fields.some(f => u[f]) || u.q ? btn('Clear', { v: 'ghost', size: 'sm', act: 'ui-clear', data: { ui: uiKey, fields: fields.join(',') } }) : ''; }
function matchesQ(uiKey, ...texts) { const q = (ui(uiKey).q || '').trim().toLowerCase(); return !q || texts.some(t => String(t ?? '').toLowerCase().includes(q)); }
function sortHead(label, key, uiKey, cls = '') {
  const s = ui(uiKey).sort; const dir = s?.key === key ? s.dir : null;
  return `<th class="table__column ${cls}" ${dir ? `aria-sort="${dir === 'asc' ? 'ascending' : 'descending'}"` : ''}><button type="button" class="table__sort" data-act="sort" data-ui="${uiKey}" data-key="${key}">${esc(label)}${ic(dir === 'asc' ? 'arrow-up' : dir === 'desc' ? 'arrow-down' : 'chevrons')}</button></th>`;
}
const th = (label, cls = '') => `<th class="table__column ${cls}">${label}</th>`;
function applySort(rows, uiKey, getters = {}) {
  const s = ui(uiKey).sort; if (!s) return rows;
  const g = getters[s.key] || (r => r[s.key]);
  return [...rows].sort((a, b) => { const x = g(a), y = g(b); const c = typeof x === 'string' ? x.localeCompare(y) : (x ?? 0) - (y ?? 0); return s.dir === 'asc' ? c : -c; });
}
/** Table shell. head: <th> cells HTML; rows: <tr class="table__row"> HTML. stack: card rows on narrow widths. */
function table({ head, rows, stack = true, foot = '', label = '' }) {
  return `<div class="${cx('table-root', stack && 'table--stack')}"><div class="table__scroll"><table class="table__content" ${label ? `aria-label="${esc(label)}"` : ''}><thead class="table__head"><tr>${head}</tr></thead><tbody class="table__body">${rows.join('')}</tbody></table></div></div>${foot}`;
}
const selCount = uiKey => Object.values(ui(uiKey).sel || {}).filter(Boolean).length;
const selIds = uiKey => Object.entries(ui(uiKey).sel || {}).filter(([, v]) => v).map(([k]) => k);
function selCheck(uiKey, id, label = 'Select row') { return `<td class="table__cell table__cell--check">${checkbox({ checked: !!ui(uiKey).sel?.[id], act: 'sel-toggle', data: { ui: uiKey, id }, aria: label })}</td>`; }
function selAllCheck(uiKey, ids) { const n = ids.filter(id => ui(uiKey).sel?.[id]).length; return `<th class="table__column table__column--check">${checkbox({ checked: n && n === ids.length, indeterminate: n && n < ids.length, act: 'sel-all', data: { ui: uiKey, ids: ids.join(',') }, aria: 'Select all' })}</th>`; }
/** Floating bulk-action bar; render when selCount(uiKey) > 0. `label` replaces "N selected" (e.g. a selection that is a filter). */
function bulkBar(uiKey, actions, label = '') { const n = selCount(uiKey); return n ? `<div class="bulk-bar" role="toolbar" aria-label="Bulk actions"><span class="bulk-bar__count">${esc(label || `${n} selected`)}</span>${actions}${iconBtn('x', 'Clear selection', { size: 'sm', act: 'sel-clear', data: { ui: uiKey }, cls: 'button--ghost' })}</div>` : ''; }
/** Selection toolbar: while rows are selected it takes the list toolbar's place, right above the rows it acts on (the
    search and filters come back when the selection clears). Render it instead of the toolbar when selCount(uiKey) > 0.
    Replaces the floating bulkBar; lists move to it one by one (People → Members first). */
function selectionBar(uiKey, actions, label = '') {
  const n = selCount(uiKey);
  return n ? `<div class="toolbar toolbar--selection" role="toolbar" aria-label="Bulk actions"><span class="toolbar__count">${esc(label || `${n} selected`)}</span>${actions}<span class="toolbar__end">${btn('Clear selection', { v: 'ghost', size: 'sm', icon: 'x', act: 'sel-clear', data: { ui: uiKey } })}</span></div>` : '';
}
function paginate(rows, uiKey, per = 20) { const u = ui(uiKey); const pages = Math.max(1, Math.ceil(rows.length / per)); u.page = Math.min(u.page || 1, pages); return rows.slice((u.page - 1) * per, u.page * per); }
/** Pagination footer — only when there is more than one page (the count already lives in the list's header). */
function pager(total, uiKey, per = 20) {
  const p = ui(uiKey).page || 1; const pages = Math.ceil(total / per);
  if (pages <= 1) return '';
  const range = `${fmtNum((p - 1) * per + 1)}–${fmtNum(Math.min(total, p * per))} of ${fmtNum(total)}`;
  return `<div class="table-foot"><span class="num">${range}</span><div class="pagination">${btn('', { v: 'ghost', size: 'sm', icon: 'chevron-left', tip: 'Previous page', act: 'ui-page', data: { ui: uiKey, page: p - 1 }, disabled: p <= 1 })}${btn('', { v: 'ghost', size: 'sm', icon: 'chevron-right', tip: 'Next page', act: 'ui-page', data: { ui: uiKey, page: p + 1 }, disabled: p >= pages })}</div></div>`;
}
/** Progressive disclosure for list tools: search, sort, filters and bulk selection show only when a list is long enough
    to need them (≥ TOOLS_MIN items) or one of them is already in use (a query or any of `fields` set on S.ui[uiKey]). */
const TOOLS_MIN = 7;
function needsTools(n, uiKey, fields = []) { const u = ui(uiKey); return n >= TOOLS_MIN || !!u.q || fields.some(f => u[f]); }
/** Empty result for a filtered collection, with a clear action. */
function noMatches(uiKey, fields, what = 'items') { return emptyState({ icon: 'search', title: `No ${what} match`, desc: 'Try another word or clear the filters.', actions: btn('Clear filters', { act: 'ui-clear', data: { ui: uiKey, fields: fields.join(',') } }), boxed: true, compact: true }); }

/* ── Charts (inline SVG, theme-aware) ── */
function bars(values, { height = 120, labels = [], fmt = fmtNum, highlightLast = true } = {}) {
  const max = Math.max(...values, 1), w = 100 / values.length;
  return `<svg class="chart" viewBox="0 0 100 ${height}" preserveAspectRatio="none" height="${height}" role="img" aria-label="Bar chart">${values.map((v, i) => { const h = Math.max(1.5, (v / max) * (height - 4)); const hi = highlightLast ? i === values.length - 1 : true; return `<rect x="${i * w + w * 0.18}" y="${height - h}" width="${w * 0.64}" height="${h}" rx="0.8" fill="${hi ? 'var(--accent)' : 'color-mix(in oklab, var(--accent) 35%, transparent)'}"><title>${esc(labels[i] || '')} ${fmt(v)}</title></rect>`; }).join('')}</svg>`;
}
function sparkline(values, { height = 36, tone = 'accent' } = {}) {
  const max = Math.max(...values, 1), min = Math.min(...values, 0), n = values.length;
  const pts = values.map((v, i) => [(i / Math.max(1, n - 1)) * 100, height - 2 - ((v - min) / Math.max(1, max - min)) * (height - 4)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' ');
  const color = `var(--${tone === 'accent' ? 'accent' : tone})`;
  return `<svg class="chart" viewBox="0 0 100 ${height}" preserveAspectRatio="none" height="${height}" aria-hidden="true"><path d="${d} L100 ${height} L0 ${height} Z" fill="color-mix(in oklab, ${color} 12%, transparent)"/><path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

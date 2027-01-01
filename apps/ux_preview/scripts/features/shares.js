/* Shares — every URL BoMesh hands someone (database_architecture.md › Resource shares; api_design.md › Shares).
   A SHARE of a document, a collection or a space grants nothing: whoever opens it must already be able to read the target,
   otherwise the landing offers Request access. Its URL is /s/{share id}, so "Copy link" copies your live one again.
   A SHARE of a conversation or a piece of work (quiz, report or draft, study guide) is a link that shows the content by itself:
   to anyone (public, no sign-in) or to the people invited by email (invited, member of the workspace or not). It shows the
   content as it was when it was taken (create, Update content), without what rests on restricted documents (`shown`, checked
   on every read). Its URL is /s/{token}: the share's id encrypted, so it can't be guessed and says nothing; changing who can
   open it or updating the content keeps the address. An INVITE grants a role in the workspace, a space or a collection: its
   URL carries a secret token shown once when it is made; Reset link revokes it and makes a new one with the same settings.
   Revoking is final. Accepting re-checks that the invite's creator may still grant its role (SHARE_CREATOR_NOT_ALLOWED).
   D.resourceShares (per workspace): { id, ws, kind: share|invite, target: { type: workspace|kb|doc|space|conversation|work, id },
   role, audience: workspace|people|anyone|public|invited, recipients, emails, expires, maxUses, uses, by, at, lastUsed,
   revoked, token, content, contentAt }. The prototype keeps an invite's token to resolve it; the backend stores only its SHA-256.
   The landing /s/:token (P.share) works signed out. A public link, or an invited one for the right account, shows its content
   in place, without the app around it; any other link asks to sign in, then opens the target, offers Accept (invites) or
   Request access (shares you can't open yet), or says why it doesn't work.
   Exports X.shares = { copyShare, linkOf, who, menuItem, save, newAccount }. Dialogs M['sh-share'], M['sh-invite']. Prefix: sh-. */
(() => {
  'use strict';

  /* Prototype accounts: someone who creates an account to accept an invite becomes a persona (guest-…), and workspaces a
     persona joined through an invite stay joined after a reload. Restored here, before boot() hydrates the session. */
  DATA_KEYS.push('shareAccounts');
  const savedAccounts = (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null')?.data?.global?.shareAccounts || null; } catch { return null; } })();
  D.shareAccounts = savedAccounts || { people: {}, joins: {} };
  Object.entries(D.shareAccounts.people).forEach(([k, p]) => { PERSONAS[k] ??= clone(p); });
  Object.entries(D.shareAccounts.joins).forEach(([k, ids]) => ids.forEach(id => { const p = PERSONAS[k]; if (p && !p.workspaces.includes(id)) p.workspaces.push(id); }));
  function saveAccounts() {
    const people = Object.fromEntries(Object.keys(PERSONAS).filter(k => k.startsWith('guest-')).map(k => [k, clone(PERSONAS[k])]));
    D.shareAccounts = { people, joins: D.shareAccounts.joins };
    persist();
  }

  /* Demo shares. Finx: an invite anyone can accept, one that expired, one that was used up, and one whose creator can no
     longer invite people (a knowledge owner, not an admin). Northwind: Ben Walker's conversation, for Minh's email. UTE: Minh
     Anh's practice quiz and report, for anyone. What these links show is taken the first time it is needed (contentOf). */
  const DEMO = { invite: 'finx-join-7Qm2', expired: 'finx-old-K9d1', used: 'finx-full-P3x8', invalid: 'finx-lead-Z4w6',
    conversation: 'q8ZtW3nVx0LrBk5sYd7PfA2m', quiz: 'Jc4RmT9eQw1HuX6gNz8KoV5b', report: 'aL7yS2pDf9GiM3tEr6CwU0xh' };
  const invite = (id, token, by, at, expires, maxUses, uses) => ({ id, ws: 'ws-finx', kind: 'invite', target: { type: 'workspace', id: 'ws-finx' }, role: 'r-member', audience: 'anyone', recipients: [], expires, maxUses, uses, by, at, lastUsed: uses ? at + HOUR : null, revoked: null, token });
  const link = (id, ws, token, target, by, at, emails = []) => ({ id, ws, kind: 'share', target, role: null, audience: emails.length ? 'invited' : 'public', recipients: [], emails, expires: null, maxUses: null, uses: 0, by, at, lastUsed: null, revoked: null, token, content: null, contentAt: at });
  seedWorkspace('ws-finx', () => {
    D.resourceShares ??= [
      invite('sh-fx-1', DEMO.invite, 'u-fx-lan', ago(DAY), NOW + 6 * DAY, 25, 3),
      invite('sh-fx-2', DEMO.expired, 'u-fx-lan', ago(32 * DAY), ago(2 * DAY), null, 11),
      invite('sh-fx-3', DEMO.used, 'u-fx-lan', ago(10 * DAY), NOW + 20 * DAY, 5, 5),
      invite('sh-fx-4', DEMO.invalid, 'u-fx-ha', ago(3 * DAY), NOW + 4 * DAY, null, 0),
    ];
  });
  seedWorkspace('ws-northwind', () => {
    D.resourceShares ??= [link('sh-nw-c9', 'ws-northwind', DEMO.conversation, { type: 'conversation', id: 'c9' }, 'u-ben', ago(2 * DAY), ['minh.pham@northwind.com'])];
  });
  seedWorkspace('ws-campus', () => {
    D.resourceShares ??= [
      link('sh-ute-quiz', 'ws-campus', DEMO.quiz, { type: 'work', id: 'w-ute-pr-c5' }, 'u-ute-anh', ago(DAY)),
      link('sh-ute-report', 'ws-campus', DEMO.report, { type: 'work', id: 'w-ute-report' }, 'u-ute-anh', ago(DAY)),
    ];
  });
  X.demoShares = DEMO;

  /* ── Model ── */
  const shares = () => (D.resourceShares ??= []);
  const sameTarget = (a, b) => a.type === b.type && a.id === b.id;
  /** ACTIVE · EXPIRED · EXHAUSTED · REVOKED (Share.state). */
  function stateOf(s) {
    if (s.revoked) return 'revoked';
    if (s.expires && s.expires <= Date.now()) return 'expired';
    if (s.maxUses && s.uses >= s.maxUses) return 'exhausted';
    return 'active';
  }
  const live = s => stateOf(s) === 'active';
  /** Conversations and work: a link shows them by itself (audience public or invited). */
  const shows = target => target.type === 'conversation' || target.type === 'work';
  const opaque = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('');
  /** The address people open: the prototype's own page + #/s/{key} (the product: its origin + Share.uri). */
  const url = s => `${location.href.split('#')[0]}#/s/${s.token || s.id}`;
  function audit(action, target) { D.audit?.unshift({ id: uid('ev'), at: Date.now(), actor: me().id, action, type: 'People', target, outcome: 'success', ip: '10.4.12.30', device: 'Chrome on macOS' }); }
  /** CreateShare. An invite's address is shown only once, from this answer. */
  function create({ kind, target, role = null, audience, recipients = [], emails = [], content = null, expires = null, maxUses = null }) {
    const at = Date.now(), share = {
      id: uid('sh'), ws: S.ws, kind, target, role, audience: audience || (kind === 'invite' ? 'anyone' : 'workspace'), recipients, emails, expires, maxUses, uses: 0, by: me().id, at, lastUsed: null, revoked: null,
      token: kind === 'invite' || shows(target) ? opaque() : null, ...(content ? { content, contentAt: at } : {}),
    };
    shares().push(share);
    audit(kind === 'invite' ? 'Created an invite link' : 'Shared a link', targetName(share) || curWs().name);
    persist();
    return share;
  }
  /** DeleteShare: revoking is final; the URL stops working everywhere. */
  function revoke(s) { if (!s || s.revoked) return; s.revoked = Date.now(); audit(s.kind === 'invite' ? 'Revoked an invite link' : 'Stopped sharing a link', targetName(s) || curWs().name); persist(); }
  /** Your live share of a target. */
  const liveFor = target => shares().find(s => s.kind === 'share' && sameTarget(s.target, target) && s.by === me().id && live(s));
  /** Copy link on a document, collection or space: a share to the workspace, made once and copied again after. It grants nothing. */
  async function copyShare(type, id) {
    const target = { type, id }, share = liveFor(target) || create({ kind: 'share', target });
    await copyText(url(share), 'Link copied. Only people who can already open it will see it.');
  }
  /** Your live link to a conversation or a piece of work, and who it opens for. */
  const linkOf = (type, id) => liveFor({ type, id }) || null;
  const who = s => (s.audience === 'public' ? 'Anyone with the link can open it' : 'Only the people you invited can open it');
  /** The Share row of a piece of work's ⋯ (features/work.js). */
  const menuItem = (type, id) => ({ label: 'Share with a link', icon: 'link', meta: linkOf(type, id) ? 'Shared' : '', run: () => A['sh-share']({ dataset: { type, id } }) });
  X.shares = { copyShare, linkOf, who, menuItem, save: saveAccounts };
  A['sh-copy'] = el => copyShare(el.dataset.type, el.dataset.id);

  /* ── What a public or invited link shows ── */
  /** The content as it is now: a conversation's answered turns, or a piece of work without its owner's attempts; null when
      there is nothing to show yet. Everything keeps the documents it rests on, so `shown` can check them on every read. */
  function take({ type, id }) {
    if (type === 'work') {
      const w = X.work.byId(id); if (!w || ['generating', 'failed'].includes(w.status)) return null;
      const work = clone(w); work.data.attempts = [];
      return { title: w.title, work };
    }
    const conv = convById(id); if (!conv) return null;
    X.chat.ensureSeed(conv);
    const done = m => m?.role === 'assistant' && (m.state || 'done') === 'done';
    const messages = conv.messages.flatMap((m, i) => {
      if (m.role === 'user') return done(conv.messages[i + 1]) ? [{ role: 'user', text: m.text, files: (m.files || []).map(X.chat.normFile).map(f => ({ name: f.name, doc: f.doc || null })) }] : [];
      return done(m) ? [{ role: 'assistant', text: m.text, cites: (m.citations || []).map(c => ({ n: c.n, item: c.item })), read: (m.work || []).filter(s => s.k === 'read' && s.doc).map(s => s.doc) }] : [];
    });
    return messages.length ? { title: conv.title, messages } : null;
  }
  const contentOf = s => (s.content ??= take(s.target));
  /** May what rests on this document leave the workspace? Only the sharer's own files, and documents every member can read. */
  function mayLeave(id, by) {
    const d = docById(id), kb = d && kbById(d.kb); if (!kb || d.archived || kb.archived) return false;
    return kb.personal ? !kb.owner || kb.owner === by : stageOf(d) === 'published' && allMembersRole(kb) === 'viewer' && !accessFolder(docFolder(d));
  }
  /** SharedContent: an answer that cites or read a restricted document is withheld, and so is one without a source of its own
      after it; a quiz loses the questions on such documents; any other work is withheld whole. */
  function shown({ target, by }, content) {
    const ok = id => mayLeave(id, by), title = content.title;
    if (target.type === 'conversation') {
      let hidden = false;
      return { title, messages: content.messages.map(m => {
        if (m.role === 'user') return { role: 'user', text: m.text, files: m.files.filter(f => !f.doc || ok(f.doc)).map(f => f.name) };
        const rests = [...m.cites.map(c => c.item), ...m.read];
        if (rests.length ? !rests.every(ok) : hidden) { hidden = true; return { role: 'assistant', available: false }; }
        return { role: 'assistant', available: true, text: m.text, sources: [...new Map(m.cites.map(c => [c.n, c.item]))].map(([n, item]) => ({ n, name: docTitle(docById(item)) })) };
      }) };
    }
    const w = content.work;
    if (w.kind !== 'quiz') return { title, work: w, available: (w.sources || []).every(ok) };
    const all = w.data.questions || [], questions = all.filter(q => !q.cite?.item || ok(q.cite.item));
    return { title, questions, withheld: all.length - questions.length };
  }
  /** Why content can't be behind a link (CreateShare, RefreshShare), '' when it can. */
  function refusal(target, content) {
    if (!content) return 'NOTHING_TO_SHARE';
    const c = shown({ target, by: me().id }, content);
    const some = c.messages ? c.messages.some(m => m.available) : c.questions ? c.questions.length > 0 : c.available;
    return some ? '' : 'SOURCES_RESTRICTED';
  }

  /* ── Targets and roles (read inside the share's own workspace) ── */
  function inWs(id, fn) { const prev = S.ws; S.ws = id; try { return fn(); } finally { S.ws = prev; } }
  const wsName = id => D.workspaces.find(w => w.id === id)?.name || 'this workspace';
  /** What a share points at, for the caller: { type, name, path, canRead, mine (already holds the invite's role) }. */
  function targetOf(s) {
    const t = s.target;
    if (t.type === 'workspace') return { type: t.type, name: wsName(s.ws), path: landingRoute(), canRead: true, mine: true };
    if (t.type === 'kb') { const kb = kbById(t.id); return kb && !kb.archived ? { type: t.type, kb, name: kb.name, path: kbHref(kb), canRead: canReadKb(kb), mine: KB_ROLE_RANK[kbRole(kb) || 'none'] >= KB_ROLE_RANK[s.role || 'viewer'] } : null; }
    if (t.type === 'doc') { const d = docById(t.id); return d && !d.archived ? { type: t.type, kb: kbById(d.kb), name: docTitle(d), path: '/doc/' + d.id, canRead: canSeeDoc(d) } : null; }
    if (t.type === 'space') {
      const sp = hasModule('spaces') ? spaceById(t.id) : null; if (!sp || sp.archived) return null;
      const role = spaceRole(sp);
      return { type: t.type, sp, name: sp.name, path: '/space/' + sp.id, canRead: !!role || canManageSpace(sp) || spaceType(sp.type).join === 'open', mine: !!role };
    }
    if (t.type === 'conversation') { const conv = convById(t.id); return conv ? { type: t.type, name: conv.title } : null; }
    if (t.type === 'work') { const w = X.work.byId(t.id); return w ? { type: t.type, name: w.title } : null; }
    return null;
  }
  function targetName(s) { return inWs(s.ws, () => targetOf(s)?.name || ''); }
  /** Roles an invite can grant at a scope: workspace roles whose permissions you hold (no escalation), space roles, collection roles. */
  function rolesFor(type, id) {
    if (type === 'workspace') return D.roles.filter(r => r.perms.every(p => can(p))).map(r => [r.id, r.name]);
    if (type === 'space') return spaceType(spaceById(id)?.type).roles;
    return [['viewer', KB_ROLES.viewer.label], ['editor', KB_ROLES.editor.label]];
  }
  const roleName = s => inWs(s.ws, () => (rolesFor(s.target.type, s.target.id).find(r => r[0] === s.role) || [, roleById(s.role)?.name || s.role])[1]);
  const personLabel = (wsId, userId) => inWs(wsId, () => memberById(userId)?.name) || Object.values(PERSONAS).find(p => p.id === userId)?.name || 'Someone';
  /** May the invite's creator still grant its role there? (setIamPolicy on the scope, and the role passes require_grantable.) */
  function creatorAllowed(s) {
    const m = memberById(s.by); if (!m || m.status !== 'active') return false;
    const perms = roleById(m.roleId)?.perms || [], admin = perms.includes('tenant.manage'), t = s.target;
    if (t.type === 'workspace') return perms.includes('user.manage') && (roleById(s.role)?.perms || []).every(p => perms.includes(p));
    if (t.type === 'space') { const sp = spaceById(t.id); return !!sp && (admin || spaceType(sp.type).staff.includes(spaceRole(sp, s.by))); }
    const kb = kbById(t.id); return !!kb && (admin || kb.shares.some(x => x.kind === 'user' && x.id === s.by && x.role === 'owner'));
  }

  /* ── Resolve (shares:resolve) and accept (shares:accept) ── */
  function find(key) {
    for (const w of D.workspaces) {
      const s = inWs(w.id, () => shares().find(x => x.ws === w.id && (x.token || x.id) === key));
      if (s) return s;
    }
    return null;
  }
  const isMemberOf = wsId => !!me().workspaces?.includes(wsId);
  /** ShareResolution: { share, kind, audience, name (only when you can open it, or an invite's scope), ws, role, canOpen,
      canAccept, reason }. Signed out, only a public link says anything. */
  function resolve(key) {
    const s = find(key); if (!s) return { reason: 'NOT_FOUND' };
    if (!S.signedIn && s.audience !== 'public') return { reason: 'SIGN_IN_REQUIRED' };
    return inWs(s.ws, () => {
      const r = { share: s, kind: s.kind, audience: s.audience, ws: s.ws, wsName: wsName(s.ws), by: personLabel(s.ws, s.by), canOpen: false, canAccept: false, reason: '' };
      const t = targetOf(s), st = stateOf(s), member = isMemberOf(s.ws);
      if (s.kind === 'invite') { r.name = t?.name || ''; r.role = roleName(s); }
      if (!t || (shows(s.target) && (memberById(s.by)?.status !== 'active' || !contentOf(s)))) r.reason = 'NOT_FOUND';
      else if (st !== 'active') r.reason = st.toUpperCase();
      else if (shows(s.target)) {
        if (s.audience === 'public' || s.by === me().id || s.emails.includes(me().email.toLowerCase())) r.canOpen = true;
        else r.reason = 'NOT_IN_AUDIENCE';
      } else if (s.kind === 'share') {
        if (!member) r.reason = 'NOT_WORKSPACE_MEMBER';
        else if (s.audience === 'people' && s.by !== me().id && !s.recipients.includes(me().id)) r.reason = 'NOT_IN_AUDIENCE';
        else if (!t.canRead) r.reason = 'NO_ACCESS';
        else Object.assign(r, { canOpen: true, name: t.name, path: t.path });
      } else if (t.type === 'workspace' ? member : !member) {
        r.reason = member ? 'ALREADY_MEMBER' : 'NOT_WORKSPACE_MEMBER';
        if (member) Object.assign(r, { canOpen: true, path: t.path });
      } else if (t.type !== 'workspace' && t.mine) Object.assign(r, { reason: 'ALREADY_MEMBER', canOpen: t.canRead, path: t.path });
      else if (!creatorAllowed(s)) r.reason = 'SHARE_CREATOR_NOT_ALLOWED';
      else r.canAccept = true;
      r.target = t;
      return r;
    });
  }
  /** Accept an invite: the membership (workspace invites), then the role at the scope; uses one only when it granted something. */
  function accept(key) {
    const r = resolve(key); if (!r.canAccept) return r;
    const s = r.share, p = me();
    inWs(s.ws, () => {
      if (s.target.type === 'workspace') {
        if (!memberById(p.id)) D.members.push({ id: p.id, name: p.name, email: p.email, roleId: s.role, status: 'active', groups: [], joined: Date.now(), lastActive: Date.now() });
        p.workspaces.push(s.ws);
        if (S.persona.startsWith('guest-')) p.perms = [...(roleById(s.role)?.perms || [])];
        else (D.shareAccounts.joins[S.persona] ||= []).push(s.ws);
      } else if (s.target.type === 'space') {
        const sp = spaceById(s.target.id); sp.members.push({ user: p.id, role: s.role }); sp.memberCount = (sp.memberCount || 0) + 1;
      } else {
        kbById(s.target.id).shares.push({ kind: 'user', id: p.id, role: s.role });
      }
      s.uses += 1; s.lastUsed = Date.now();
      audit('Joined with an invite link', r.name);
    });
    saveAccounts();
    return resolve(key);
  }
  /** Open what a share points at, inside its workspace. Replaces /s/… in history, so Back doesn't land on it again. */
  function openTarget(r) {
    if (S.ws !== r.ws) { S.ws = r.ws; S.ui = {}; (D.wsOpened ??= {})[r.ws] = Date.now(); applyTheme(); }
    S.signedIn = true; persist();
    history.replaceState(null, '', '#' + r.path); render();
  }

  /* ── /s/:token ── */
  const shUi = key => { const u = ui('sh', {}); if (u.key !== key) Object.assign(u, { key, busy: false, requested: false }); return u; };
  const signedAs = key => `<p class="au-foot">${X.sentence('Signed in as {0} · {1}', `<span class="medium" translate="no">${esc(me().email)}</span>`, linkBtn('Use another account', { act: 'sh-switch', data: { key } }))}</p>`;
  const homeBtn = () => btn('Go to BoMesh', { v: 'secondary', size: 'lg', full: true, act: 'sh-home' });
  const mark = (icon, warn) => `<span class="${cx('au-mark', warn && 'au-mark--warn')}">${ic(icon)}</span>`;
  const page = (icon, warn, title, sub, actions, foot = '') => X.authPage(`${mark(icon, warn)}<h1 class="t-title au-title">${esc(title)}</h1><p class="muted au-sub">${sub}</p><div class="sh-actions">${actions}</div>${foot}`);
  /** "You’re invited to join Finx Workspace as Member." — which scope and role (a resolution never names who made the invite). */
  const strong = v => `<strong translate="no">${esc(v)}</strong>`;
  const inviteLine = r => r.target?.type === 'workspace'
    ? X.sentence('You’re invited to join {0} as {1}.', strong(r.name), esc(r.role))
    : X.sentence('You’re invited to {0} in {1} as {2}.', strong(r.name), esc(r.wsName), esc(r.role));
  const DEAD = {
    NOT_FOUND: ['This link doesn’t work', 'Check that you copied all of it, or ask whoever sent it for a new one.'],
    REVOKED: ['This link was turned off', 'Whoever made it turned it off. Ask them for a new one.'],
    EXPIRED: ['This link has expired', 'Ask whoever sent it for a new one.'],
    EXHAUSTED: ['This invite link was used up', 'It was used as many times as allowed. Ask whoever sent it for a new one.'],
    SHARE_CREATOR_NOT_ALLOWED: ['This invite is no longer valid', 'Whoever made it can no longer invite people here. Ask an admin for a new invite.'],
  };
  /** The page of a link that shows its content by itself: a light header, then the content — no app around it, no workspace
      needed. Its owner sees exactly what everyone else does, and one line says so. The scroller is the one the quiz paper
      moves (`#work-scroll`, features/work-learning.js). */
  function sharedPage(r, key) {
    const s = r.share;
    return inWs(s.ws, () => {
      const c = shown(s, contentOf(s)); S.head = { title: c.title };
      const kind = c.messages ? 'chat' : c.questions ? 'quiz' : 'doc';
      const body = c.messages ? conversationHtml(c) : c.questions ? quizHtml(key, c) : documentHtml(key, c);
      return `<div class="sh-view sh-view--${kind}" id="work-scroll" data-keep-scroll>
        <header class="sh-head">
          <div class="sh-head__bar">${X.brandLink()}${btn(S.signedIn ? 'Open BoMesh' : 'Try BoMesh', { v: 'secondary', size: 'sm', href: '/chat' })}</div>
          <h1 class="sh-head__title" translate="no">${esc(c.title)}</h1><p class="sh-head__meta">${esc(`Shared by ${r.by} · content up to ${fmtDateTime(s.contentAt)}`)}</p>
        </header>
        <main class="sh-main">${s.by === me().id ? `<p class="sh-note">${ic('eye', 'i-sm')}<span>This is what others see.</span></p>` : ''}${body}${kind === 'quiz' && !X.quiz.sharedDone(key) ? '' : tryHtml(kind)}</main>
      </div>`;
    });
  }
  /** After the content: how to do the same with one's own. It opens New chat in the mode that made what they just read (a
      quiz: once it is graded, never mid-paper). */
  const TRY = {
    chat: ['Have a question of your own?', 'Ask BoMesh and get an answer that cites the documents it comes from.', 'Ask a question', '/chat'],
    quiz: ['Make a quiz of your own', 'Add your outline, lecture or a past paper. BoMesh writes the questions and explains each answer.', 'Create a quiz', '/chat?mode=practice'],
    doc: ['Write a report of your own', 'BoMesh drafts it from your outline and documents. You edit it, then download Word or PDF.', 'Write a report', '/chat?mode=report'],
  };
  const tryHtml = kind => { const [title, text, label, href] = TRY[kind]; return `<aside class="sh-try"><div class="sh-try__text"><h2 class="sh-try__title">${esc(title)}</h2><p class="muted">${esc(text)}</p></div>${btn(label, { v: 'primary', href })}</aside>`; };
  /** Questions as bubbles, answers as written; a marker only names its source, and so does the list under the answer. */
  function conversationHtml(c) {
    const chipOf = (lead, name) => `<span class="chat-source chat-source--static" role="listitem">${lead}<span class="truncate" translate="no">${esc(name)}</span></span>`;
    const one = m => {
      if (m.role === 'user') return `<div class="chat-msg chat-msg--user"><div class="chat-user">${m.files.length ? `<div class="chat-user__files" role="list">${m.files.map(f => chipOf(ic('file', 'i-sm'), f)).join('')}</div>` : ''}<div class="chat-bubble">${esc(m.text)}</div></div></div>`;
      if (!m.available) return `<div class="chat-msg chat-msg--ai">${alertBox('default', 'This answer comes from restricted documents, so it isn’t shown.', '', '', { icon: 'lock' })}</div>`;
      const names = new Map(m.sources.map(x => [x.n, x.name]));
      const cite = n => { const name = names.get(n), label = `Source ${n}: ${name}`; return name ? `<span class="cite cite--static" role="img" tabindex="0" aria-label="${esc(tr(label) ?? label)}" data-tip="${esc(name)}">${n}</span>` : ''; };
      // A link into the workspace leads nowhere from here: its words stay.
      const text = m.text.replace(/\[([^\]]+)\]\(\/[^)\s]*\)/g, '$1');
      return `<div class="chat-msg chat-msg--ai"><div class="chat-answer">${X.chat.textHtml(text, { cite })}</div>${m.sources.length ? `<div class="chat-sources" role="list" aria-label="Sources">${m.sources.map(x => chipOf(`<span class="chat-source__n">${x.n}</span>`, x.name)).join('')}</div>` : ''}</div>`;
    };
    return `<div class="chat-thread">${c.messages.map(one).join('')}</div>`;
  }
  /** The quiz as Practice, right here: nothing is sent or kept (features/work-learning.js `X.quiz.shared`). */
  const quizHtml = (key, c) => `${c.withheld ? `<p class="sh-note">${ic('lock', 'i-sm')}<span>${esc(`Not shown: ${plural(c.withheld, 'question')} from restricted documents.`)}</span></p>` : ''}${c.questions.length ? X.quiz.shared(key, c.questions) : ''}`;
  /** A report, a draft or a study guide: the pages of its PDF, and the file. */
  function documentHtml(key, c) {
    if (!c.available) return emptyState({ icon: 'lock', title: 'This document can’t be shown', desc: 'It uses restricted documents. Ask whoever sent you the link.' });
    const w = c.work;
    const pages = X.report.isReport(w) ? X.report.pages(w) : `<article class="doc-page" translate="no"><h2>${esc(w.title)}</h2>${X.work.kindOf(w).exportHtml(w)}</article>`;
    return `<div class="sh-doc__bar">${btn('Download', { v: 'secondary', size: 'sm', icon: 'download', act: 'sh-download', data: { key } })}</div>${pages}`;
  }
  A['sh-download'] = el => {
    const r = resolve(el.dataset.key); if (!r.canOpen) { refresh(); return; }
    inWs(r.ws, () => { const w = contentOf(r.share).work; if (X.report.isReport(w)) savePdf(withExt(w.title, '.pdf'), w.title, X.report.lines(w)); else X.work.download(w, 'pdf'); });
  };
  /* A report's text is laid out on its pages once it is on screen. */
  AFTER.share = () => { if ($('#rp-print')) X.report.paginate(); };

  P.share = ({ params }) => {
    const key = params.token, u = shUi(key), r = resolve(key);
    // Nothing about the target, and nothing opens by itself: Sign in opens the sign-in dialog (link mode), after which the
    // link resolves for that account.
    if (r.reason === 'SIGN_IN_REQUIRED') {
      return page('link', false, 'Sign in to open this link', 'If you were invited by email, sign in or create an account with that address.',
        btn('Sign in', { v: 'primary', size: 'lg', full: true, act: 'sh-signin' }));
    }
    if (r.canOpen && shows(r.share.target)) return sharedPage(r, key);
    if (r.canOpen) {
      setTimeout(() => { if (r.reason === 'ALREADY_MEMBER') toast(`You’re already in ${r.name || r.wsName}`, { tone: 'accent' }); openTarget(r); });
      return '';
    }
    const foot = S.signedIn ? signedAs(key) : '';
    if (DEAD[r.reason]) return page('clock', true, DEAD[r.reason][0], esc(DEAD[r.reason][1]), homeBtn(), foot);
    if (r.reason === 'NOT_IN_AUDIENCE' && r.audience === 'invited') {
      return page('lock', true, 'This link is only for the people invited', 'Sign in with the email that was invited, or ask whoever sent it to invite you.',
        btn('Use another account', { v: 'primary', size: 'lg', full: true, act: 'sh-switch', data: { key } }), `<p class="au-foot"><span>Signed in as</span> <span class="medium" translate="no">${esc(me().email)}</span></p>`);
    }
    if (r.canAccept) {
      return page('user-plus', false, `Join ${r.name}`, inviteLine(r),
        btn('Accept invite', { v: 'primary', size: 'lg', full: true, icon: 'check', act: 'sh-accept', data: { key }, loading: u.busy, disabled: u.busy }), foot);
    }
    if (r.reason === 'NOT_WORKSPACE_MEMBER') {
      return r.kind === 'invite'
        ? page('building', true, `Join ${r.wsName} first`, `${inviteLine(r)} <span>${esc(`It’s for people in ${r.wsName}. Ask whoever sent it for an invite to the workspace.`)}</span>`, homeBtn(), foot)
        : page('building', true, `This link is for people in ${r.wsName}`, 'Use the account you have there, or ask whoever sent it for an invite.', btn('Use another account', { v: 'primary', size: 'lg', full: true, act: 'sh-switch', data: { key } }), foot);
    }
    if (r.reason === 'NOT_IN_AUDIENCE') return page('lock', true, 'This link wasn’t shared with you', 'Only the people it was shared with can open it. Ask whoever sent it to share it with you.', homeBtn(), foot);
    // NO_ACCESS: the target stays unnamed. A collection or a space can be asked for; a document's collection is never revealed.
    const t = r.target, canAsk = t.type === 'space' ? spaceType(t.sp.type).join === 'request' : t.type === 'kb';
    const pending = u.requested || inWs(r.ws, () => t.kb ? D.requests.some(q => q.kb === t.kb.id && q.user === me().id && q.status === 'pending') : (t.sp?.joinRequests || []).some(q => q.user === me().id));
    const action = !canAsk ? homeBtn()
      : pending ? btn('Request sent', { v: 'secondary', size: 'lg', full: true, icon: 'check', disabled: true, tip: 'You’ll get a notification when someone approves it.' })
        : btn('Request access', { v: 'primary', size: 'lg', full: true, icon: 'send', act: 'sh-request', data: { key }, loading: u.busy, disabled: u.busy });
    return page('lock', true, 'You don’t have access yet', esc(canAsk ? `It’s in ${r.wsName}, but you can’t open it. Ask for access and you’ll get a notification when someone approves it.` : `It’s in ${r.wsName}, but you can’t open it. Ask whoever sent it to add you.`), action, foot);
  };
  A['sh-accept'] = async el => {
    const key = el.dataset.key, u = shUi(key); if (u.busy) return;
    u.busy = true; refresh(); await sleep(600); u.busy = false;
    const r = accept(key);
    if (!r.canOpen) { refresh(); return; }
    openTarget(r);
    toast(`You joined ${r.name || r.wsName}`);
  };
  A['sh-request'] = async el => {
    const key = el.dataset.key, u = shUi(key), r = resolve(key); if (u.busy || r.reason !== 'NO_ACCESS') return;
    u.busy = true; refresh(); await sleep(500);
    inWs(r.ws, () => {
      const t = r.target;
      if (t.kb) D.requests.push({ id: uid('req'), user: me().id, kb: t.kb.id, role: 'viewer', note: 'Opened a shared link.', at: Date.now(), status: 'pending' });
      else (t.sp.joinRequests ||= []).push({ id: uid('jr'), user: me().id, note: 'Opened a shared link.', at: Date.now() });
    });
    Object.assign(u, { busy: false, requested: true }); persist(); refresh();
    toast('Request sent. You’ll get a notification when someone approves it.');
  };
  A['sh-signin'] = () => X.signinGate(null, null, { mode: 'link' });
  A['sh-switch'] = () => X.switchAccount();
  A['sh-home'] = () => { const mine = workspacesForMe(); if (!mine.length) go(landing()); else enterWorkspace(mine.some(w => w.id === S.ws) ? S.ws : mine[0].id, { quiet: true }); };

  /** Create account from a link: the new account is a persona here, signed in and sent back to the link. */
  X.shares.newAccount = ({ name, email }) => {
    const key = 'guest-' + Math.random().toString(36).slice(2, 7);
    PERSONAS[key] = { id: uid('u'), name: name.trim(), email: email.trim().toLowerCase(), role: 'Member', label: name.trim().split(/\s+/)[0], perms: [], workspaces: [] };
    S.persona = key; S.signedIn = true; S.ui.prefs = null;
    saveAccounts();
  };

  /* ── Share a conversation or a piece of work: one dialog, its owner's only ──
     Who can open it (anyone with the link, or the people invited by email), then the link: created and copied, copied again,
     its content updated, turned off. Changing who can open it keeps the address. The dialog edits a draft until Save. */
  const MAX_EMAILS = 50;
  const WHY = { NOTHING_TO_SHARE: 'There’s nothing to share here yet.', SOURCES_RESTRICTED: 'All of this comes from restricted documents, so it can’t be shared with a link.' };
  const dlg = () => ui('shShare');
  const focusEmail = () => requestAnimationFrame(() => $('#sh-email')?.focus());
  const addEmails = (f, text) => text.split(/[\s,;]+/).map(e => e.toLowerCase()).filter(Boolean).forEach(e => { if (!f.emails.includes(e)) f.emails.push(e); });
  const badEmails = f => f.emails.filter(e => !EMAIL_RE.test(e));
  const differs = (f, s) => s.audience !== f.who || (f.who === 'invited' && (!!f.draft.trim() || s.emails.length !== f.emails.length || !s.emails.every(e => f.emails.includes(e))));
  A['sh-share'] = el => {
    const { type, id } = el.dataset, s = linkOf(type, id);
    S.ui.shShare = { type, id, who: s?.audience || 'public', emails: [...(s?.emails || [])], draft: '', tried: false, why: '', busy: '' };
    openModal('sh-share');
  };
  function emailField(f) {
    const bad = badEmails(f), none = f.tried && !f.emails.length, many = f.emails.length > MAX_EMAILS;
    const chips = f.emails.map(e => { const no = bad.includes(e); return `<span class="${cx('ppl-chip', no ? 'is-invalid' : 'sh-chip')}">${no ? ic('alert-circle', 'i-xs') : ''}<span class="truncate" translate="no">${esc(e)}</span><button type="button" class="ppl-chip__x" data-act="sh-email-rm" data-value="${esc(e)}" aria-label="Remove ${esc(e)}">${ic('x', 'i-xs')}</button></span>`; }).join('');
    const error = html => `<div class="field-error" role="alert">${ic('alert-circle')}<span>${html}</span></div>`;
    const status = none ? error('Add at least one email address.') : bad.length ? bad.map(e => error(`<span class="medium" translate="no">${esc(e)}</span> · <span>Not a valid email address</span>`)).join('')
      : many ? error(`You can invite up to ${MAX_EMAILS} emails.`) : '<div class="description">BoMesh doesn’t send any email. Send them the link yourself.</div>';
    return `<div class="field"><label class="label" for="sh-email">Emails</label><div class="${cx('ppl-chipin', (none || many || bad.length > 0) && 'is-invalid')}" data-act="sh-email-focus">${chips}<input id="sh-email" class="ppl-chipin__input" type="text" inputmode="email" value="${esc(f.draft)}" placeholder="${f.emails.length ? 'Add another' : 'name@company.com'}" data-bind="shShare.draft" data-live data-input="sh-email-type" data-enter="sh-email-enter" autocomplete="off" spellcheck="false" aria-describedby="sh-email-status"${none || bad.length ? ' aria-invalid="true"' : ''}></div><div id="sh-email-status">${status}</div></div>`;
  }
  M['sh-share'] = () => {
    const f = dlg(), s = linkOf(f.type, f.id), changed = !!s && differs(f, s), busy = !!f.busy;
    const name = f.type === 'work' ? X.work.byId(f.id)?.title : convById(f.id)?.title;
    const linkField = !s ? '' : `<div class="field"><label class="label" for="sh-link">Link</label><div class="input-group input-group--suffix sh-url">${input({ id: 'sh-link', value: url(s), attrs: 'readonly', cls: 'mono' })}<span class="input-group__suffix">${iconBtn('copy', 'Copy link', { size: 'sm', act: 'copy', data: { text: url(s), msg: 'Link copied' } })}</span></div>
        <div class="description">${esc(`Content up to ${fmtDateTime(s.contentAt)}. What comes later isn’t shown until you update it.`)}</div>
        <div class="sh-link__acts">${btn('Update content', { v: 'ghost', size: 'sm', icon: 'refresh', act: 'sh-share-refresh', loading: f.busy === 'refresh', disabled: busy })}<a class="button button--ghost button--sm" href="${esc(url(s))}" target="_blank" rel="noopener">${ic('external')}<span>View as a recipient</span></a></div></div>`;
    return {
      title: 'Share', icon: 'share', desc: `<span translate="no">${esc(name || '')}</span>`, guard: busy,
      body: `<div class="sh-share"><div class="field"><span class="label">Who can open it</span>${choiceGroup({ name: 'sh-who', value: f.who, act: 'sh-who', options: [['public', 'Anyone with the link', 'They don’t need to sign in.', 'globe'], ['invited', 'Only invited people', 'They sign in with the invited email.', 'mail']] })}</div>
        ${f.who === 'invited' ? emailField(f) : ''}${linkField}
        <p class="description">People see the names of the source documents but can’t open the files. What comes from restricted documents is hidden.</p>
        ${f.why ? `<div class="field-error" role="alert">${ic('alert-circle')}<span>${esc(WHY[f.why])}</span></div>` : ''}</div>`,
      footStart: s ? btn('Stop sharing', { v: 'danger-soft', act: 'sh-share-stop', disabled: busy }) : '',
      foot: btn(s && !changed ? 'Close' : 'Cancel', { v: 'ghost', act: 'close-modal', disabled: busy })
        + btn(!s ? 'Create link' : changed ? 'Save' : 'Copy link', { v: 'primary', icon: !s ? 'link' : changed ? 'check' : 'copy', act: 'sh-share-save', loading: f.busy === 'save', disabled: busy }),
    };
  };
  A['sh-who'] = el => { const f = dlg(); f.who = el.dataset.value; f.tried = false; f.why = ''; refreshLayer(); if (f.who === 'invited') focusEmail(); };
  A['sh-email-focus'] = () => $('#sh-email')?.focus();
  /** A comma, a semicolon or a space ends an address; what follows it is still being typed. */
  A['sh-email-type'] = el => {
    const f = dlg(), v = el.value; if (!/[,;\s]/.test(v)) return;
    const parts = v.split(/[,;\s]+/), rest = /[,;\s]$/.test(v) ? '' : parts.pop();
    addEmails(f, parts.join(',')); f.draft = rest; refreshLayer();
  };
  A['sh-email-enter'] = () => { const f = dlg(); if (f.draft.trim()) { addEmails(f, f.draft); f.draft = ''; refreshLayer(); } else A['sh-share-save'](); };
  A['sh-email-rm'] = el => { const f = dlg(); f.emails = f.emails.filter(e => e !== el.dataset.value); refreshLayer(); focusEmail(); };
  /* Backspace in an empty box takes back the last address; a pasted list becomes one chip each (line breaks included). */
  document.addEventListener('keydown', e => {
    if (e.key !== 'Backspace' || e.target.id !== 'sh-email' || e.target.value || !dlg().emails.length) return;
    e.preventDefault(); const f = dlg(); f.draft = f.emails.pop(); refreshLayer(); focusEmail();
  });
  document.addEventListener('paste', e => {
    const text = e.target.id === 'sh-email' ? e.clipboardData?.getData('text') || '' : ''; if (!/[,;\s]/.test(text.trim())) return;
    e.preventDefault(); const f = dlg(); addEmails(f, `${f.draft} ${text}`); f.draft = ''; refreshLayer(); focusEmail();
  });
  /** Create link (and copy it) · Save who can open it, the address staying the same · Copy link. */
  A['sh-share-save'] = async () => {
    const f = dlg(), s = linkOf(f.type, f.id), target = { type: f.type, id: f.id }; if (f.busy) return;
    if (f.who === 'invited') {
      if (f.draft.trim()) { addEmails(f, f.draft); f.draft = ''; }
      f.tried = true;
      if (!f.emails.length || f.emails.length > MAX_EMAILS || badEmails(f).length) { refreshLayer(); focusEmail(); return; }
    }
    if (s && !differs(f, s)) { if (await copyText(url(s), 'Link copied')) closeModal(); return; }
    const emails = f.who === 'invited' ? [...f.emails] : [], content = s ? null : take(target);
    f.why = s ? '' : refusal(target, content); if (f.why) { refreshLayer(); return; }
    f.busy = 'save'; refreshLayer(); await sleep(400); f.busy = '';
    if (s) { Object.assign(s, { audience: f.who, emails }); audit('Changed who can open a link', targetName(s)); persist(); }
    const made = s || create({ kind: 'share', target, audience: f.who, emails, content });
    refresh();
    if (s) toast('Saved'); else await copyText(url(made), 'Link copied');
  };
  /** RefreshShare: the link shows the content as it is now; its address stays. */
  A['sh-share-refresh'] = async () => {
    const f = dlg(), s = linkOf(f.type, f.id); if (!s || f.busy) return;
    const content = take(s.target); f.why = refusal(s.target, content); if (f.why) { refreshLayer(); return; }
    f.busy = 'refresh'; refreshLayer(); await sleep(400); f.busy = '';
    Object.assign(s, { content, contentAt: Date.now() }); audit('Updated what a link shows', targetName(s)); persist(); refreshLayer();
    toast('Content updated');
  };
  A['sh-share-stop'] = () => { const f = dlg(), s = linkOf(f.type, f.id); if (!s) return; revoke(s); closeModal(); refresh(); toast('Stopped sharing. The link no longer opens.'); };

  /* ── Invite links: one dialog per scope (People → Members, a space's People, a collection's Access) ── */
  const EXPIRY = [['1', '1 day'], ['7', '7 days'], ['30', '30 days'], ['', 'No expiry']];
  const USES = [['', 'No limit'], ['1', '1 person'], ['10', '10 people'], ['50', '50 people']];
  const scopeName = (type, id) => type === 'workspace' ? curWs().name : type === 'space' ? spaceById(id)?.name : kbById(id)?.name;
  const scopeTarget = (type, id) => ({ type, id: type === 'workspace' ? S.ws : id });
  const invites = f => shares().filter(s => s.kind === 'invite' && sameTarget(s.target, scopeTarget(f.type, f.id)) && live(s)).sort((a, b) => b.at - a.at);
  const defaultRole = (type, id) => { const rs = rolesFor(type, id); return type === 'workspace' ? (rs.find(r => r[0] === 'r-member') || rs[0])[0] : type === 'space' ? rs[rs.length - 1][0] : 'viewer'; };
  const inv = () => ui('shInv');
  A['sh-invite'] = el => {
    const { type, id = '' } = el.dataset;
    S.ui.shInv = { type, id, role: defaultRole(type, id), expires: '7', max: '', made: null };
    S.ui.shInv.step = invites(S.ui.shInv).length ? 'list' : 'new';
    openModal('sh-invite');
  };
  const usesLine = s => (s.maxUses ? `${fmtNum(s.uses)} of ${fmtNum(s.maxUses)} used` : s.uses ? `Used ${plural(s.uses, 'time')}` : 'Not used yet');
  const expiresLine = s => (s.expires ? `Expires ${fmtDate(s.expires)}` : 'Never expires');
  M['sh-invite'] = () => {
    const f = inv(), name = scopeName(f.type, f.id) || '';
    const desc = esc(f.type === 'workspace' ? `Anyone with the link can join ${name} with the role you choose. They sign in, or create an account, first.` : `People in ${curWs().name} who open the link join ${name} with the role you choose.`);
    if (f.step === 'made') {
      const s = shares().find(x => x.id === f.made.id);
      return {
        title: 'Copy your invite link', icon: 'link', tone: 'success',
        desc: 'Copy it now: for security, BoMesh shows an invite link only once. Reset it later to get a new one.',
        body: `<div class="input-group input-group--suffix sh-url">${input({ id: 'sh-url', value: f.made.url, attrs: 'readonly', cls: 'mono' })}<span class="input-group__suffix">${iconBtn('copy', 'Copy link', { size: 'sm', act: 'sh-made-copy' })}</span></div>
          <p class="t-sm muted mt-8">${esc(`${roleName(s)} · ${s.maxUses ? `Up to ${plural(s.maxUses, 'person', 'people')}` : 'No limit'} · ${expiresLine(s)}`)}</p>`,
        foot: btn('Done', { v: 'ghost', act: 'close-modal' }) + btn('Copy link', { v: 'primary', icon: 'copy', act: 'sh-made-copy' }),
      };
    }
    if (f.step === 'list') {
      const rows = invites(f).map(s => item({
        lead: itemIcon('link', '', 'sm'), title: esc(roleName(s)), desc: `<span class="sh-line">${esc(`${usesLine(s)} · ${expiresLine(s)}`)}</span><span class="sh-line">${esc(`${personLabel(s.ws, s.by)} · ${rel(s.at)}`)}</span>`,
        trail: iconBtn('more', 'Link actions', { size: 'sm', menu: 'sh-inv-row', data: { id: s.id } }),
      }));
      return {
        title: 'Invite links', icon: 'link', desc,
        body: `<div class="field"><span class="label">Active links</span>${list(rows)}<div class="description">A link shows only when it’s made. To share one again, reset it.</div></div>`,
        foot: btn('Close', { v: 'ghost', act: 'close-modal' }) + btn('New link', { v: 'primary', icon: 'plus', act: 'sh-inv-step', data: { step: 'new' } }),
      };
    }
    return {
      title: 'New invite link', icon: 'link', desc,
      body: `<div class="sh-form">${field({ id: 'sh-role', label: 'Role', desc: f.type === 'workspace' ? esc(roleById(f.role)?.desc || '') : '', control: select({ id: 'sh-role', value: f.role, options: rolesFor(f.type, f.id), change: 'sh-inv-set', label: 'Role', attrs: 'data-key="role"' }) })}
        <div class="sh-form__row">${field({ id: 'sh-exp', label: 'Expires after', control: select({ id: 'sh-exp', value: f.expires, options: EXPIRY, change: 'sh-inv-set', label: 'Expires after', attrs: 'data-key="expires"' }) })}
        ${field({ id: 'sh-max', label: 'People who can join', control: select({ id: 'sh-max', value: f.max, options: USES, change: 'sh-inv-set', label: 'People who can join', attrs: 'data-key="max"' }) })}</div></div>`,
      foot: (invites(f).length ? btn('Back', { v: 'ghost', act: 'sh-inv-step', data: { step: 'list' } }) : btn('Cancel', { v: 'ghost', act: 'close-modal' })) + btn('Create link', { v: 'primary', icon: 'link', act: 'sh-inv-create' }),
    };
  };
  A['sh-inv-step'] = el => { inv().step = el.dataset.step; refreshLayer(); };
  A['sh-inv-set'] = el => { inv()[el.dataset.key] = el.value; refreshLayer(); };
  function made(share) { Object.assign(inv(), { step: 'made', made: { id: share.id, url: url(share) } }); refreshLayer(); }
  A['sh-inv-create'] = () => {
    const f = inv();
    made(create({ kind: 'invite', target: scopeTarget(f.type, f.id), role: f.role, expires: f.expires ? Date.now() + +f.expires * DAY : null, maxUses: f.max ? +f.max : null }));
  };
  A['sh-made-copy'] = () => copyText(inv().made?.url, 'Invite link copied');
  MENUS['sh-inv-row'] = el => {
    const s = shares().find(x => x.id === el.dataset.id); if (!s) return [];
    return [
      { label: 'Reset link', icon: 'refresh', run: () => {
        // Reset = revoke + a new invite with the same settings (the old URL stops working).
        revoke(s);
        const left = s.expires ? Math.max(DAY, s.expires - s.at) : null;
        made(create({ kind: 'invite', target: s.target, role: s.role, expires: left && Date.now() + left, maxUses: s.maxUses }));
      } },
      { sep: true },
      { label: 'Revoke link', icon: 'x-circle', danger: true, run: () => {
        revoke(s);
        const f = inv(); if (!invites(f).length) f.step = 'new';
        refreshLayer(); toast('Link revoked. It no longer works.');
      } },
    ];
  };
})();

(() => {
'use strict';
/* Chat: New chat (/chat: the composer, nothing open) and threads (/chat/:id) — permission-aware
   canned answers that stream with work steps, inline citations, a citation
   side panel, feedback, retry/edit, share and the product tour.
   File work (artifacts, attachments, file panel) lives in chat-files.js and
   plugs in through X.chatFiles; the conversation list and its ⋯ menu are conversations.js. */

let run = null;    // active stream: { conv, msg, stop }
/* Scrolling: opening a conversation shows its latest turn; sending (or retrying, or editing) brings the question to the
   top and the answer grows below it — the thread never scrolls by itself while the assistant works. `turn` = a turn was
   sent in this view (its question stays reachable at the top: room under it, `#chat-tail`); `pin` = bring it there. */
let turn = false, pin = false;
const PIN_GAP = 16;
const lastQuestion = sc => [...sc.querySelectorAll('.chat-msg--user')].at(-1);
/** Room under the last question, so it can sit at the top while its answer is still short. */
function fitTail(sc) {
  const tail = sc.querySelector('#chat-tail'); if (!tail) return;
  const q = turn && lastQuestion(sc);
  const h = q ? Math.max(0, sc.clientHeight - (tail.getBoundingClientRect().top - q.getBoundingClientRect().top) - PIN_GAP) : 0;
  tail.style.height = h + 'px'; cui().tail = h;
}
function pinQuestion(sc) {
  const q = lastQuestion(sc); if (!q) return;
  const top = sc.scrollTop + q.getBoundingClientRect().top - sc.getBoundingClientRect().top - PIN_GAP;
  sc.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
const cui = () => { const u = ui('chat', { panel: null, open: {}, edit: null, editText: '' }); u.open ??= {}; return u; };
/** Composer state per place: 'new' (New chat), 'proj:<project id>' or a conversation id (drafts never leak between threads). */
function composer(key) { const all = ui('composer'); const c = (all[key] ??= { draft: '', files: [], scope: [], space: null, off: [] }); c.draft ??= ''; c.files ??= []; c.scope ??= []; c.space ??= null; c.off ??= []; return c; }
const composerKey = () => S.cur?.r.page === 'chatThread' ? S.cur.params.id : S.cur?.r.page === 'project' ? 'proj:' + S.cur.params.id : 'new';
function findMsg(id) { for (const conv of D.convs) { const m = conv.messages.find(x => x.id === id); if (m) return { conv, m }; } return {}; }
const canDoc = d => !!d && canReadKb(kbById(d.kb));
const visCites = m => (m.citations || []).filter(c => canDoc(docById(c.item)));
const plain = t => String(t || '').replace(/\[([^\]]+)\]\(\/[^)\s]*\)/g, '$1').replace(/\*\*|\*/g, '').replace(/\s?\[\d+\]/g, '').replace(/^\|.*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
/** The caller's personal collection ("My files") in this workspace. */
const mineKb = () => D.kbs.find(k => k.personal && (!k.owner || k.owner === me().id))?.id || 'kb-mine';
const normFile = f => typeof f === 'string' ? { name: f, type: f.split('.').pop().toLowerCase(), kind: 'upload', doc: D.docs.find(d => d.kb === mineKb() && d.name === f)?.id } : f;
/** Conversations are private to their owner when they have one (seeded shared demo threads don't). */
const isMine = c => !!c && (!c.owner || c.owner === me().id);
function makeTitle(q) {
  const w = q.replace(/\s+/g, ' ').trim().split(' ');
  let t = w.slice(0, 6).join(' ').replace(/[?.!,:;]+$/, '');
  if (w.length > 6) t += '…';
  return t.charAt(0).toUpperCase() + t.slice(1);
}
/** Drop names of collections the caller can't read from step labels. */
function clean(s) {
  D.kbs.filter(k => !canReadKb(k)).forEach(k => { s = String(s).split(' and ' + k.name).join('').split(k.name + ' and ').join('').split(', ' + k.name).join(''); });
  return s;
}

/* ═══════════════ Answer engine (canned, permission-aware) ═══════════════ */
const CLAIMS = [
  ['Kevin Ng', 'Sales', 'Client dinner', 2480, 'Sep 12'], ['Rosa Diaz', 'Sales', 'Airfare', 2150, 'Sep 3'], ['Minh Pham', 'Sales', 'Hotel', 1040, 'Aug 28'],
  ['Lan Do', 'Sales', 'Conference', 980, 'Aug 19'], ['Grace Lee', 'Sales', 'Airfare', 920, 'Jul 30'], ['Nam Tran', 'Sales', 'Client dinner', 850, 'Jul 22'],
  ['David Kim', 'Engineering', 'Training', 1890, 'Sep 15'], ['Omar Haddad', 'Engineering', 'Hardware', 1320, 'Sep 2'], ['Tuan Le', 'Engineering', 'Conference', 1180, 'Aug 11'],
  ['Peter Vo', 'Engineering', 'Software', 920, 'Jul 18'], ['Julia Chen', 'Marketing', 'Event booth', 1760, 'Sep 9'], ['Marco Rossi', 'Marketing', 'Airfare', 1450, 'Aug 25'],
  ['Ivy Tran', 'Marketing', 'Hotel', 850, 'Aug 6'], ['Chi Bui', 'People Ops', 'Training', 1150, 'Jul 27'],
];
const ANSWERS = [
  ...CAMPUS_ANSWERS,   // UTE's admissions answers (data/campus.js); each applies in UTE only
  { k: /\bmars\b/i, none: true },
  // A lab walk-through that uses every kind of content the answer display handles (prototype: no sources).
  { k: /\bvlan\b|\btrunk\b|packet tracer/i, live: () => ({ text: VLAN_LAB, citations: [], activity: [], files: false }) },
  { k: /reimburse|claims?\b/i, from: 'c2' },
  { k: /approval limit|purchase order|\bpo\b|procure/i,
    text: 'Purchases follow the approval limits matrix [1]:\n\n| Amount | Approver |\n|---|---|\n| Up to $5,000 | Budget owner |\n| $5,000–$25,000 | Department VP |\n| $25,000–$100,000 | CFO |\n| Over $100,000 | CEO and CFO |\n\nRaise a purchase order **before** you commit to a vendor — invoices without one are returned [2].',
    cites: [{ item: 'd-fin-approvals', highlights: [{ pageNumber: 1 }], quote: 'Purchases up to USD 5,000 are approved by the budget owner; USD 5,000 to 25,000 by the department VP.' }, { item: 'd-fin-po', highlights: [{ pageNumber: 3 }], quote: 'Invoices received without a matching purchase order are returned to the vendor.' }] },
  { k: /per ?diem|travel|trip|hotel|flight|receipt|expense/i, from: 'c1' },
  { k: /parental|maternity|paternity|\bleave\b/i,
    text: 'The 2026 update to parental leave makes three changes [1]:\n- Primary caregivers now get **20 weeks of fully paid leave**, up from 16 [1].\n- Secondary caregivers get **6 weeks**, which can be taken in up to three blocks within the first year [1].\n- You can return on a **phased schedule** — 60% of your hours at full pay for up to 4 weeks [1].\n\nTell your manager and People Ops at least **8 weeks before** your leave starts [2].',
    cites: [{ item: 'd-hr-parental', highlights: [{ pageNumber: 2 }], quote: 'From January 1, 2026, primary caregivers receive 20 weeks of fully paid parental leave, and secondary caregivers receive 6 weeks that may be taken in up to three blocks within 12 months of the birth or placement.' }, { item: 'd-hr-handbook', highlights: [{ pageNumber: 18 }], quote: 'Employees should notify their manager and People Ops at least eight weeks before the expected start of parental leave.' }] },
  { k: /pric|discount|tier|\bquote\b|deal/i,
    text: 'Northwind sells three enterprise tiers, priced per user per year [1]:\n\n| Tier | Price | Best for |\n|---|---|---|\n| Team | $240 | Up to 50 users |\n| Business | $420 | 50–500 users, SSO and audit log |\n| Enterprise | Custom | 500+ users, data residency, dedicated support |\n\nAccount executives can discount up to **15%** on their own; **15–25%** needs the regional sales director, and anything above 25% goes to the CRO [2].',
    cites: [{ item: 'd-sales-0', highlights: [{ pageNumber: 3 }], quote: 'Business tier is priced at USD 420 per user per year and includes single sign-on, the audit log and priority support.' }, { item: 'd-sales-15', highlights: [{ pageNumber: 1 }], quote: 'Discounts up to 15% may be approved by the account executive. Discounts between 15% and 25% require approval from the regional sales director.' }] },
  { k: /release|changelog|what.?s new/i,
    text: 'Here are the highlights of release 4.2:\n- **Bulk order editing** — change status, owner or due date on up to 500 orders at once [1].\n- **Webhook retries** now continue for up to 24 hours instead of 1 hour [1].\n- **Saved report views** can be shared with a team or the whole workspace [1].\n- The **SAP connector** now supports S/4HANA Cloud as well as on-premise [1].\n- The v3 API is **retired on March 31** — move remaining integrations to v4 before then [2].\n\n*Release Notes 4.2* is still being processed, so this summary uses the changelog.',
    cites: [{ item: 'd-prod-24', highlights: [{ pageNumber: 1 }], quote: 'Release 4.2 adds bulk order editing for up to 500 orders, longer webhook retries (up to 24 hours) and shared report views.' }, { item: 'd-prod-26', highlights: [{ pageNumber: 2 }], quote: 'Version 3 of the API will be retired on March 31. Integrations still using v3 endpoints must move to v4 before that date.' }] },
  { k: /\bsso\b|single sign|saml|okta/i,
    text: 'Customers set up single sign-on from the Admin Console in four steps [1]:\n- Go to **Settings › Security › Single sign-on** and choose SAML 2.0 or OpenID Connect [1].\n- Copy the Northwind sign-in address and certificate into their identity provider (Okta, Entra ID or Google) [1].\n- Map the **email** and **groups** attributes so roles are assigned on first sign-in [2].\n- Test with one account, then turn on **Require SSO** for everyone [1].\n\nSSO is included in the Business and Enterprise plans [1].',
    cites: [{ item: 'd-prod-6', highlights: [{ pageNumber: 1 }], quote: 'Single sign-on is available on Business and Enterprise plans. Administrators configure it under Settings › Security › Single sign-on using SAML 2.0 or OpenID Connect.' }, { item: 'd-prod-17', highlights: [{ pageNumber: 1 }], quote: 'When a user signs in with SSO for the first time, the groups attribute from the identity provider determines their role.' }] },
  { k: /\bapi\b|rate limit|webhook|error/i,
    text: 'The Orders API allows **600 requests per minute** per workspace, with short bursts up to 1,000 [1]. Above that, calls fail with a “Too many requests” error that says how many seconds to wait [2].\n\n- Spread bulk jobs over time, or use the bulk endpoints — they count as one request per 100 records [1].\n- Wait the time given, and back off further if errors continue [2].',
    cites: [{ item: 'd-prod-11', highlights: [{ pageNumber: 1 }], quote: 'Each workspace may send up to 600 requests per minute to the Orders API, with bursts of up to 1,000 requests.' }, { item: 'd-prod-12', highlights: [{ pageNumber: 2 }], quote: 'When the rate limit is exceeded the API returns a Too Many Requests error with a Retry-After value in seconds.' }] },
  { k: /remote|stipend|equipment|home office|laptop/i,
    text: 'Every full-time employee gets a one-time **home office stipend of USD 600**, plus **USD 40 a month** for internet [1].\n\n- Buy from the approved list, or claim other items up to the same total with receipts [1].\n- Laptops and monitors stay company property and are returned when you leave [1].\n- If you work remotely more than 3 days a week, your manager approves the arrangement once a year [2].',
    cites: [{ item: 'd-hr-equip', highlights: [{ pageNumber: 2 }], quote: 'Full-time employees receive a one-time home office stipend of USD 600 and a monthly internet allowance of USD 40.' }, { item: 'd-hr-remote', highlights: [{ pageNumber: 1 }], quote: 'Employees working remotely more than three days per week need an annual remote work agreement approved by their manager.' }] },
  { k: /contractor|onboard/i,
    text: 'Onboarding a contractor takes five steps [1]:\n- Get a signed statement of work and NDA before day one [1].\n- Request a contractor account in the People portal at least **3 working days** ahead [1].\n- Name a Northwind sponsor who approves access and timesheets [1].\n- Grant access only to the tools listed in the statement of work [2].\n- Book the 30-minute security briefing in the first week [1].\n\nContractors aren’t eligible for employee benefits or the equipment stipend [2].',
    cites: [{ item: 'd-hr-contractor', highlights: [{ pageNumber: 1 }], quote: 'Request the contractor account in the People portal at least three working days before the start date, and name a Northwind sponsor.' }, { item: 'd-hr-handbook', highlights: [{ pageNumber: 6 }], quote: 'Contractors receive access only to the systems named in their statement of work and are not eligible for employee benefits.' }] },
  { k: /acme|qbr|brief|customer|meeting|account plan/i,
    text: '**Acme Corp — meeting brief**\n\n- **Where things stand:** Acme renewed for 2026 at 1,200 seats; expanding to the EU finance team (about 300 seats) is the main open opportunity [1].\n- **Their priorities:** a faster month-end close and fewer manual approvals in procurement [1].\n- **Proof to bring:** Fabrikam cut approval time by 38% after rollout — a close match for Acme’s goals [2].\n- **Questions to ask:** who owns the EU budget, and what timeline they’re working to [3].\n- **Risk:** their champion, Dana Ruiz, moves to a new role in November — meet her successor early [1].',
    cites: [{ item: 'd-me-1', highlights: [{ pageNumber: 2 }], quote: 'Expansion: EU finance team (~300 seats) evaluating in Q4. Champion Dana Ruiz moves to Group Treasury in November.' }, { item: 'd-sales-6', highlights: [{ pageNumber: 2 }], quote: 'Fabrikam reduced average approval time by 38% within two quarters of rollout.' }, { item: 'd-sales-2', highlights: [{ pageNumber: 1 }], quote: 'Ask who owns the budget, what the decision timeline is, and what happens if nothing changes.' }] },
  { k: /vendor|security review|questionnaire|soc ?2/i,
    text: 'Use this checklist for a new vendor security review [1]:\n- Ask for a current **SOC 2 Type II** report or ISO 27001 certificate [1].\n- Confirm where data is stored and that it is encrypted at rest and in transit [1].\n- Sign a data processing agreement before sharing any personal data [1].\n- Get Security sign-off if the vendor will handle Confidential data [1].\n- Add the vendor in the procurement system only after Security approves [2].',
    cites: [{ item: 'd-hr-security', highlights: [{ pageNumber: 9 }], quote: 'Vendors that will process Confidential data must provide a current SOC 2 Type II report or ISO 27001 certificate and sign a data processing agreement.' }, { item: 'd-fin-vendor', highlights: [{ pageNumber: 1 }], quote: 'Add a new vendor in the procurement system only after Security has approved the review.' }] },
];
const VLAN_LAB = [
  'Tạo cùng 3 VLAN trên cả hai switch, đặt cổng nối giữa hai switch ở chế độ **trunk**, rồi gán cổng PC vào VLAN tương ứng. Cấu hình dưới đây dùng switch 2960 trong Packet Tracer.',
  '',
  '## Cấu hình SW1',
  '',
  '```cisco',
  'enable', 'configure terminal', 'hostname SW1', 'vlan 10', ' name CNTT', 'vlan 20', ' name TTTH', 'vlan 30', ' name TTCLC',
  'interface fa0/1', ' switchport mode trunk', 'interface range fa0/2 - 4', ' switchport mode access', ' switchport access vlan 10', 'end',
  '```',
  '',
  'SW2 cấu hình giống hệt, chỉ đổi `hostname SW2`.',
  '',
  '### Địa chỉ PC',
  '',
  '| VLAN | PC trên SW1 | PC trên SW2 | Gateway |',
  '|---|---|---|---|',
  '| 10 | 192.168.10.1/26 | 192.168.10.2/26 | 192.168.10.62 |',
  '| 20 | 192.168.20.1/26 | 192.168.20.2/26 | 192.168.20.62 |',
  '| 30 | 192.168.30.1/26 | 192.168.30.2/26 | 192.168.30.62 |',
  '',
  'Mỗi mạng /26 có số host dùng được là:',
  '',
  '$$', '2^{32-26} - 2 = 62', '$$',
  '',
  '> [!WARNING]',
  '> PC khác VLAN sẽ không ping được nhau cho tới khi có router hoặc switch Layer 3 định tuyến giữa các VLAN.',
  '',
  '```mermaid', 'graph LR', '  PC1 --- SW1', '  SW1 -- trunk --- SW2', '  SW2 --- PC2', '```',
  '',
  '1. Kiểm tra bằng `show vlan brief`: VLAN 10, 20 và 30 phải có trên cả hai switch.',
  '2. Chạy `show interfaces trunk`: cổng Fa0/1 phải ở trạng thái trunking, và cho phép VLAN 10, 20, 30 đi qua.',
  '3. Ping giữa hai PC cùng VLAN; nếu không được, xem lại cổng Fa0/1 ở cả hai đầu, vì một đầu để access sẽ chặn toàn bộ VLAN.',
].join('\n');
const STOP = new Set('what when where which with that this from have does about into your their there would could should please tell show give make find draft summarize latest list every explain passage'.split(' '));
/* Canonical answers, copied at load so deleting c1/c2 never breaks the engine. */
const CANON = Object.fromEntries(['c1', 'c2'].map(id => [id, clone(convById(id)?.messages.find(m => m.role === 'assistant') || {})]));
const SEED = { c3: 'What changed in the parental leave policy for 2026?', c4: 'Summarize our enterprise pricing tiers.', c5: 'What are the steps to onboard a contractor?', c6: 'Draft a QBR brief for my next Acme meeting.', c7: 'How much is the remote work equipment stipend?', c8: 'What should a vendor security review checklist include?', c9: 'How do customers set up SSO?' };

/* ═══════════════ Follow-up actions (module- and role-aware) ═══════════════
   An answer suggests the next step as {label, act, data} or {label, href}.
   Each helper returns null when the caller can't take that step here. */
const docList = ids => ids.filter(id => canDoc(docById(id))).join(',');
const NX = {
  request(type, label) {
    const t = hasModule('requests') && D.requestTypes?.find(x => x.id === type);
    return t && !isSpaceStaff(spaceById(t.space)) ? { label, act: 'rq-new', data: { type } } : null;
  },
  office(spaceId, label) {
    const sp = hasModule('requests') && spaceById(spaceId);
    return sp && sp.type === 'office' && !isSpaceStaff(sp) ? { label: label || `Ask ${sp.name.replace(/ Office$/, '')}`, act: 'rq-new', data: { space: sp.id } } : null;
  },
  staff(spaceId, q) {
    const sp = hasModule('requests') && spaceById(spaceId);
    if (!sp || !spaceRole(sp) || isSpaceStaff(sp) || !D.requestTypes?.some(t => t.space === sp.id && t.question)) return null;
    return { label: sp.type === 'course' ? 'Ask the teaching team' : `Ask ${sp.name}`, act: 'rq-ask-staff', data: { space: sp.id, q } };
  },
  work(workflow, label, spaceId, docs = []) {
    if (!hasModule('work')) return null;
    const sp = spaceById(spaceId);
    if (!workflowsFor(sp).some(w => w.id === workflow)) return null;
    const ids = docList(docs);
    return { label, act: 'work-start', data: { workflow, ...(sp ? { space: sp.id } : {}), ...(ids ? { docs: ids } : {}) } };
  },
};
/** Where to take a question the sources don't settle: the space's team, else the office that owns the knowledge. */
function askNext(q, scope, space) {
  const sp = spaceById(space) || (D.spaces || []).find(s => s.kbs?.some(k => scope.includes(k)));
  const office = (sp?.type === 'office' && sp) || (D.spaces || []).find(s => s.type === 'office' && !s.archived && s.kbs?.some(k => !scope.length || scope.includes(k)));
  return [NX.staff(sp?.id, q), office && NX.office(office.id)].filter(Boolean).slice(0, 1);
}
/** A question the knowledge can't answer becomes a gap the owners see (Overview); repeats count up. */
function recordGap(g) {
  D.gaps ??= [];
  const ex = D.gaps.find(x => x.q.trim().toLowerCase() === g.q.trim().toLowerCase());
  if (ex) ex.n += 1; else D.gaps.unshift({ id: uid('gap'), q: g.q, n: 1, kb: g.kb || null, why: g.why || 'No document covers it' });
}

/* ═══════════════ Finx answers (Finx Workspace demo content) ═══════════════
   Answer: { k, when?, text | text(ctx), cites, next?(ctx), gap?, files?, live?(q) }.
   gap: the sources don't settle it — answer honestly, cite what they do say,
   offer who can decide, and record the question as a knowledge gap. */
const ct = (item, pageNumber, quote) => ({ item, highlights: [{ pageNumber }], quote });
const FQ = {
  jit: ct('fx-sec-access', 3, 'Production access is granted just in time for a maximum of 8 hours and requires an approved change ticket.'),
  secCoding: ct('fx-sec-access', 3, 'Engineers must complete the Secure Coding training before receiving any production access.'),
  review: ct('fx-sec-access', 5, 'System owners review every access right each quarter and revoke access that is no longer needed.'),
  sev1: ct('fx-sec-incident', 2, 'A Severity 1 incident must be declared in the #incident channel within 15 minutes of detection.'),
  sbv: ct('fx-sec-incident', 4, 'When customer funds are affected, Risk & Compliance notifies the State Bank of Vietnam within 24 hours.'),
  breach: ct('fx-sec-incident', 4, 'Personal data breaches are also reported to the Ministry of Public Security under Decree 13/2023 within 72 hours. Risk & Compliance drafts both notices; the CEO signs them.'),
  masked: ct('fx-sec-privacy', 2, 'Customer personal data is masked by default in every non-production environment.'),
  pii: ct('fx-sec-privacy', 3, 'Access to unmasked customer data requires an approved PII access request and the Data privacy training.'),
  piiDays: ct('fx-sec-privacy', 3, 'Requests go to Risk & Compliance through BoMesh Requests and state the purpose, the tables needed and an end date. Access is granted for at most 30 days.'),
  napas: ct('fx-ops-cutoff', 1, 'NAPAS 247 interbank transfers settle in real time, 24 hours a day.'),
  batch: ct('fx-ops-cutoff', 2, 'Batch transfers submitted after 15:30 are settled on the next business day.'),
  holiday: ct('fx-ops-cutoff', 3, 'During Tết and other public holidays only NAPAS 247 and internal transfers run. Batches queue until the first business day after the holiday.'),
  dispute: ct('fx-ops-dispute', 2, 'A cardholder dispute must be acknowledged within 2 business days and resolved within 45 days.'),
  idemHeader: ct('fx-eng-adr031', 1, 'Every POST to a payment API must carry an Idempotency-Key header.'),
  idemReplay: ct('fx-eng-adr031', 2, 'The gateway stores the first response for 24 hours and replays it for any retry with the same key.'),
  ledger: ct('fx-eng-adr027', 1, 'Ledger balances are updated only by consuming events from the payments event stream, never by direct writes.'),
  timeout: ct('fx-pay-runbook', 1, 'If the timeout rate exceeds 2% for 5 minutes, fail over card authorization to the secondary acquirer.'),
  failback: ct('fx-pay-runbook', 2, 'Fail back only after the primary acquirer confirms recovery and its health check has been green for 30 minutes.'),
  mac: ct('fx-data-mau', 1, 'A monthly active customer has at least one customer-initiated financial transaction in the calendar month; logins alone do not count.'),
  macTables: ct('fx-data-mau', 2, 'Use the certified tables above; dashboards built on raw login events will not match board reporting.'),
  office: ct('fx-pol-hybrid', 1, 'Employees work from the office at least three days a week; Tuesday and Thursday are team days.'),
  officeException: ct('fx-pol-hybrid', 2, 'Managers may approve temporary changes for health or family reasons for up to 4 weeks; longer arrangements need People & Culture approval.'),
  remotePlace: ct('fx-pol-hybrid', 2, 'Work from a safe, private place in Vietnam with a reliable connection.'),
};
const openDoc = (id, label) => (canDoc(docById(id)) ? { label, href: '/doc/' + id } : null);
const ASK_STOP = new Set([...STOP, 'people', 'asked', 'most', 'questions', 'question', 'week', 'common', 'often', 'team', 'teams']);
/** Visible calendar items in the next 7 days (the up-next list when available, else the events I can see). */
const eventVisible = e => { const sp = spaceById(e.space); return e.audience === 'all' || (e.audience === 'staff' ? isSpaceStaff(sp) : !!spaceRole(sp)); };
const eventHref = e => e.work ? '/work/' + e.work : e.doc && canDoc(docById(e.doc)) ? '/doc/' + e.doc : e.requestType ? '/requests/new?type=' + e.requestType : '/space/' + e.space;
const mdText = s => String(s || '').replace(/[[\]*]/g, '').replace(/\s+/g, ' ').trim();
function dueSoon() {
  const horizon = Date.now() + 7 * DAY;
  let items = X.upNext?.({ limit: 12 });
  if (!Array.isArray(items)) items = (D.events || []).filter(e => e.at > Date.now() && eventVisible(e)).sort((a, b) => a.at - b.at).map(e => ({ ...e, action: { href: eventHref(e) } }));
  items = items.filter(i => !i.at || i.at <= horizon);
  const href = i => { if (i.action?.href) return i.action.href; const e = D.events?.find(x => x.id === i.id); return e ? eventHref(e) : i.space ? '/space/' + i.space : landingRoute(); };
  const line = i => { const sp = spaceById(i.space); return `- [${mdText(i.title)}](${href(i)}) · ${sp ? sp.name + ' · ' : ''}${i.at ? `${fmtDateTime(i.at)} (${relFuture(i.at)})` : 'needs your attention'}`; };
  const soon = items.find(i => i.at && i.at - Date.now() < 2 * DAY);
  const text = items.length
    ? `Here’s what’s coming up in the next 7 days:\n\n${items.map(line).join('\n')}` + (soon ? `\n\nStart with **${mdText(soon.title)}** — it’s ${relFuture(soon.at).replace(/^in /, 'due in ')}.` : '')
    : 'Nothing is due in the next 7 days across your spaces.';
  const next = items.filter(i => i.action?.label && i.action.label !== 'Open' && (i.action.act || i.action.href)).slice(0, 2).map(i => ({ label: i.action.label, act: i.action.act, data: i.action.data, href: i.action.act ? undefined : i.action.href }));
  return { text, citations: [], activity: [{ kind: 'search', label: 'Checked the calendars of your spaces' }], next, files: false };
}
/** Teaching teams and admins: what people asked lately, and what the knowledge couldn't answer. */
function askedLately(q) {
  const staffIn = mySpaces().filter(s => isSpaceStaff(s));
  const ids = new Set(staffIn.map(s => s.id)), kbs = new Set(staffIn.flatMap(s => s.kbs || []));
  const words = (q.toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter(w => !ASK_STOP.has(w));
  const week = Date.now() - 7 * DAY;
  const allQs = (D.svcRequests || []).filter(r => ids.has(r.space) && D.requestTypes?.find(t => t.id === r.type)?.question && r.created >= week).sort((a, b) => b.created - a.created);
  const allGaps = (D.gaps || []).filter(g => isAdmin() || kbs.has(g.kb)).sort((a, b) => b.n - a.n);
  const hit = t => words.some(w => new RegExp('\\b' + w, 'i').test(t));
  let qs = allQs.filter(r => hit(r.fields?.question || '')), gaps = allGaps.filter(g => hit(g.q));
  if (!qs.length && !gaps.length) { qs = allQs; gaps = allGaps; }
  const parts = [];
  if (qs.length) parts.push(`**Sent to your spaces this week**\n${qs.slice(0, 5).map(r => `- [“${mdText(r.fields.question)}”](/requests/${r.id}) — ${actorName(r.requester)}, ${rel(r.created).toLowerCase()}${r.status === 'completed' ? ' · answered' : ''}`).join('\n')}`);
  if (gaps.length) parts.push(`**Questions the knowledge couldn’t answer**\n${gaps.slice(0, 5).map(g => `- “${mdText(g.q)}” — asked ${plural(g.n, 'time')} · ${mdText(g.why)}`).join('\n')}`);
  const next = [hasModule('requests') && qs.length ? { label: 'Open the question queue', href: '/requests?tab=queue' } : null, isAdmin() && gaps.length ? { label: 'Review knowledge gaps', href: '/overview' } : null].filter(Boolean);
  return { text: parts.length ? parts.join('\n\n') : 'No questions came in this week, and nothing went unanswered.', citations: [],
    activity: [{ kind: 'search', label: 'Checked questions sent to your spaces' }, { kind: 'search', label: 'Checked unanswered questions' }], next, files: false };
}
const FINX_ANSWERS = [
  { k: /(people|team|staff) (ask|asked)|asked (most|about)|common questions|questions (about|did|people)|confus/i, when: () => isAdmin() || mySpaces().some(s => isSpaceStaff(s)), live: askedLately },
  { k: /(unmasked|pii|personal data|customer data).*(access|need|get|see|query)|(access|need|get|see|query).*(unmasked|pii|personal data|customer data)/i, cites: [FQ.masked, FQ.pii, FQ.piiDays],
    text: ({ p }) => `Customer personal data is **masked by default** in every non-production environment [1], so most analysis doesn’t need special access.\n\nTo see unmasked data you need two things [2]:\n- an **approved PII access request**, and\n- the **Data privacy training**.\n\nThe request goes to Risk & Compliance with the purpose, the tables you need and an end date; access lasts **at most 30 days** [3].` + (p?.trainings ? `\n\nYour profile shows ${p.trainings.includes('Data privacy 2026') ? 'Data privacy 2026 completed, so you can send the request now' : 'no Data privacy training yet — complete it before you send the request'}.` : ''),
    next: () => [NX.request('rt-pii', 'Request PII access'), openDoc('fx-sec-privacy', 'Open the data protection standard')] },
  { k: /prod(uction)? access|access (to )?prod|break.?glass|just.?in.?time|\bjit\b/i, cites: [FQ.jit, FQ.secCoding, FQ.review],
    text: ({ p }) => `Production access at Finx is **just in time**: you get it for **at most 8 hours**, and only with an **approved change ticket** [1].\n\nBefore your first request you must complete the **Secure Coding training** [2]. Access ends automatically when the window closes, and system owners review every access right each quarter [3].` + (p?.trainings ? `\n\n${p.trainings.includes('Secure coding 2026') ? 'Your profile shows **Secure coding 2026** completed, so you can request access now.' : 'Your profile doesn’t show the **Secure coding 2026** training yet — complete it first, or the request will be declined.'}` : '') + '\n\nSend the request to the IT Service Desk with the system, the duration and your change ticket.',
    next: () => [NX.request('rt-prod', 'Request production access'), openDoc('fx-sec-access', 'Open the Access Control Policy')] },
  { k: /access review|review (of )?access|revoke access/i, cites: [FQ.review, FQ.jit],
    text: 'System owners review **every access right each quarter** and revoke access that is no longer needed [1]. Production access is never standing: it’s granted just in time for at most 8 hours [2].',
    next: () => [openDoc('fx-sec-access', 'Open the Access Control Policy')] },
  { k: /\bsbv\b|state bank|regulator|notify|notification|sev(erity)? ?1|declare (an )?incident|incident (response|process)/i, cites: [FQ.sev1, FQ.sbv, FQ.breach],
    text: 'Two clocks start when an incident hits customers:\n\n- **Declare it:** a Severity 1 must be declared in **#incident within 15 minutes** of detection [1].\n- **Notify the SBV:** when **customer funds are affected**, Risk & Compliance notifies the State Bank of Vietnam **within 24 hours** [2].\n\nIf personal data is breached, the Ministry of Public Security must also be told within 72 hours under Decree 13/2023 [3]. You don’t send these notices yourself — Risk & Compliance drafts them and the CEO signs.',
    next: () => [openDoc('fx-sec-incident', 'Open the Incident Response Plan')] },
  { k: /time[sd]? ?outs?|gateway (is )?(down|slow|failing)|acquirer|fail ?over|\b504\b/i, cites: [FQ.timeout, FQ.sev1, FQ.failback],
    text: 'Follow the gateway timeout runbook:\n\n- **Decide:** if the timeout rate is **above 2% for 5 minutes**, fail over card authorization to the **secondary acquirer** [1].\n- **Declare:** if customers can’t pay, it’s a Severity 1 — declare it in #incident within 15 minutes [2].\n- **Fail back** only after the primary acquirer confirms recovery and its health check has been green for 30 minutes [3].',
    next: () => [openDoc('fx-pay-runbook', 'Open the runbook')] },
  { k: /idempot|adr-?031|retr(y|ies) (a )?payment|double (debit|charge)|duplicate payment/i, cites: [FQ.idemHeader, FQ.idemReplay],
    text: 'ADR-031 makes retries safe:\n\n- Every **POST to a payment API must carry an Idempotency-Key header** [1]. Clients create one key per payment and reuse it for every retry.\n- The gateway **stores the first response for 24 hours** and replays it for any retry with the same key [2], so a retry never debits the customer twice.',
    next: () => [openDoc('fx-eng-adr031', 'Open ADR-031'), NX.work('draft', 'Draft an ADR from these sources', 'sp-cbm', ['fx-eng-adr031', 'fx-eng-adr027'])] },
  { k: /ledger|adr-?027|event.?driven|kafka|pulsar|\bmsk\b|stream(ing)? platform/i, cites: [FQ.ledger],
    text: 'ADR-027 sets the rule: **ledger balances are updated only by consuming events from the payments event stream, never by direct writes** [1].\n\nThat’s why the streaming platform matters — the CBM team is comparing Confluent Cloud, self-hosted Pulsar and Amazon MSK on throughput, exactly-once support, operations effort, data residency and cost.',
    next: () => [(D.works || []).some(w => w.id === 'w-review-stream') && hasModule('work') ? { label: 'Open the streaming evaluation', href: '/work/w-review-stream' } : null, openDoc('fx-eng-adr027', 'Open ADR-027')] },
  { k: /cut.?off|napas|interbank|settle(ment)?|batch transfer|citad/i, cites: [FQ.napas, FQ.batch, FQ.holiday],
    text: '- **NAPAS 247** interbank transfers settle **in real time, 24 hours a day** — there’s no cut-off [1].\n- **Batch transfers** submitted **after 15:30** settle on the **next business day** [2].\n\nDuring Tết and other public holidays only NAPAS 247 and internal transfers run; batches wait for the first business day after the holiday [3].',
    next: () => [openDoc('fx-ops-cutoff', 'Open cut-off times')] },
  { k: /dispute|chargeback/i, cites: [FQ.dispute],
    text: 'A cardholder dispute must be **acknowledged within 2 business days** and **resolved within 45 days** [1]. Log it in the case tool with the transaction ID, and block the card if the customer reports fraud.',
    next: () => [openDoc('fx-ops-dispute', 'Open the dispute procedure')] },
  { k: /monthly active|active customer|\bmau\b|\bmac\b|how (do we|to) (define|count) (an? )?(active|customer)/i, cites: [FQ.mac, FQ.macTables],
    text: 'A **monthly active customer** has **at least one customer-initiated financial transaction** in the calendar month — **logins alone don’t count** [1].\n\nTransfers, card and QR payments, bill payments and top-ups count; interest, fees and refunds don’t. Build reports on the certified tables: dashboards on raw login events won’t match board reporting [2].',
    next: () => [openDoc('fx-data-mau', 'Open the metric definition')] },
  { k: /(work|working) (fully )?(remote|from home|abroad)|remote.*(month|weeks|abroad|overseas)|(month|weeks).*(remote|from home)/i, cites: [FQ.office, FQ.officeException, FQ.remotePlace],
    gap: { q: 'Can I work remotely from abroad for a few weeks?', kb: 'kb-fx-pol', why: 'The hybrid policy doesn’t cover working from outside Vietnam' },
    text: 'The Hybrid Work Policy expects **three office days a week**, with Tuesday and Thursday as team days [1]. Your manager can approve a temporary change for health or family reasons for up to 4 weeks; longer needs People & Culture [2].\n\nIt says remote days are worked from a safe, private place **in Vietnam** [3], but it doesn’t say whether working from abroad can ever be approved — so I won’t guess. People & Culture can decide.' },
  { k: /office days?|hybrid|work from (the )?office|team days?|days a week|wfh/i, cites: [FQ.office, FQ.officeException],
    text: 'You work from the office **at least three days a week**; **Tuesday and Thursday are team days** [1]. Your team picks the third day together.\n\nFor health or family reasons your manager can approve a temporary change for up to 4 weeks [2].',
    next: () => [openDoc('fx-pol-hybrid', 'Open the Hybrid Work Policy')] },
  { k: /\bdue\b|this week|next (7|seven) days|plan my week|coming up|upcoming|what.?s next|my deadlines|deadlines (this|next)/i, live: dueSoon },
];
/** Answer tables by workspace (demo content). Workspaces without one use Northwind's. files:false = no generated spreadsheets/docs unless an answer allows it. */
const ANSWER_TABLES = { 'ws-finx': { answers: FINX_ANSWERS, files: false } };
/* The passages these answers quote are part of their documents' text (documents.js reads this once, at load). */
(X.quotedSources ??= []).push(() => [ANSWERS, FINX_ANSWERS]);

/** Keep only lines whose citations survive; renumber the rest. */
function prune(text, cites, keep) {
  const map = {}; let k = 0; cites.forEach((c, i) => { if (keep[i]) map[c.n] = ++k; });
  const lines = text.split('\n').filter(l => [...l.matchAll(/\[(\d+)\]/g)].map(x => +x[1]).every(n => map[n]));
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim().replace(/\[(\d+)\]/g, (_, n) => `[${map[n]}]`), citations: cites.filter((_, i) => keep[i]).map(c => ({ ...c, n: map[c.n] })) };
}
/** Greetings, thanks and questions about the assistant itself need no knowledge: the answer comes without a search step
    (the model decides; the live line says "Thinking" until it writes). */
const SMALL_TALK = /^\s*(hi|hello|hey|thanks?|thank you|cảm ơn|xin chào|chào( bạn)?|who are you|what('?s| is) your name|what can you do|bạn (là ai|tên (là )?gì)( vậy)?|bạn làm được gì)\b[\s!?.]*$/i;
function smallTalk(q) {
  if (!SMALL_TALK.test(q)) return null;
  const text = /thank|cảm ơn/i.test(q) ? 'You’re welcome. Ask me anything else about your work.'
    : `I’m the ${curWs().name} assistant. I answer from the knowledge you can access and cite the documents I use. Ask me about a policy, a process or a document.`;
  return { text, citations: [], activity: [], files: false };
}
function answer(q, scope = [], fileNames = [], space = null) {
  const readable = visibleKbs().filter(canReadKb);
  const inScope = id => !scope.length || scope.includes(id);
  // A space's scope is its materials (scope.spaces): its collections plus the documents linked to it.
  const sp = space ? spaceById(space) : null, spaceDocIds = sp && X.spaceDocs ? new Set(X.spaceDocs(sp).map(d => d.id)) : null;
  const inScopeDoc = d => inScope(d.kb) || !!spaceDocIds?.has(d.id);
  const lockedExists = visibleKbs().some(k => kbRole(k) === 'none');
  const table = ANSWER_TABLES[S.ws];
  const t = (table?.answers || ANSWERS).find(x => x.k.test(q) && (!x.when || x.when()));
  if (t?.live) return t.live(q);
  const chat = !fileNames.length && smallTalk(q);
  if (chat) return chat;
  const ctx = { q, p: me().profile || null };
  const files = t?.files ?? table?.files;
  let text, cites, artifact = null; const extra = [];
  // A canned answer is cited afresh: copy what the author wrote, not the seed's target (it may point at an older content version).
  if (t?.from) { const src = CANON[t.from]; text = src.text; cites = src.citations.map(({ n, item, highlights, quote }) => ({ n, item, highlights, quote })); artifact = src.artifact || null; if (t.from === 'c2') extra.push({ kind: 'code', label: 'Analyzed the spreadsheet' }); }
  else if (t && !t.none) { text = typeof t.text === 'function' ? t.text(ctx) : t.text; cites = t.cites.map((c, i) => ({ n: i + 1, ...c })); }
  else if (!t) {
    const words = (q.toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !STOP.has(w));
    const pool = D.docs.filter(d => !d.archived && ['ready', 'outdated'].includes(d.status) && canDoc(d) && inScopeDoc(d));
    // Workspaces with a curated answer table answer honestly instead of guessing: a document must match at least two words, and nothing is padded in.
    const minScore = table ? Math.min(2, words.length) : 1;
    // Documents the person attached come first: that is what they asked about.
    const named = pool.filter(d => fileNames.includes(d.name));
    let picks = [...named, ...pool.filter(d => !named.includes(d)).map(d => ({ d, s: words.filter(w => d.name.toLowerCase().includes(w.slice(0, 5))).length })).filter(x => x.s && x.s >= minScore).sort((a, b) => b.s - a.s).map(x => x.d)].slice(0, 2);
    if (picks.length < 2 && (!table || spaceDocIds)) { const fill = (scope.length || spaceDocIds ? pool : pool.filter(d => ['d-hr-handbook', 'd-prod-7'].includes(d.id))).filter(d => !picks.includes(d)); picks = [...picks, ...fill].slice(0, 2); }
    if (picks.length) {
      const b = picks.map(d => d.name.replace(/\.[^.]+$/, ''));
      text = `Here’s what the most relevant documents say.\n\n- *${b[0]}* covers the main rules, who they apply to and who to contact [1].` + (b[1] ? `\n- *${b[1]}* adds the practical steps, with examples for common cases [2].` : '') + '\n\nTell me a little more about your situation and I can give a more specific answer.';
      // Each document is cited at its own opening passage (an indexed chunk), never at words it doesn't contain.
      cites = picks.map(d => { const ch = X.docModel(d).chunks; return ch.find(x => x.kind === 'p') || ch[0]; }).map((ch, i) => ch && ({ n: i + 1, ...X.cite.fromChunk(picks[i], ch) })).filter(Boolean);
    }
  }
  const answerKbs = [...new Set((cites || []).map(c => docById(c.item)?.kb))];
  const searched = readable.filter(k => inScope(k.id)).sort((a, b) => (answerKbs.includes(b.id) - answerKbs.includes(a.id)) || (!!a.personal - !!b.personal));
  const names = searched.map(k => k.name);
  // Named only when the person narrowed the search to one or two collections; never a count.
  const scopeName = scope.length && names.length && names.length <= 2 ? names.join(' and ') : 'your knowledge';
  const noRes = restricted => {
    const r = { text: 'I couldn’t find this in the knowledge you can access.', citations: [], activity: [{ kind: 'search', label: `Searched ${scopeName}` }], noResults: { scoped: scope.length > 0, restricted: restricted || lockedExists }, files };
    // Not covered where the caller searched: offer who can answer; unscoped misses become a knowledge gap.
    if (!restricted && hasModule('requests')) { const n = askNext(q, scope, space); r.next = n.length ? n : null; if (!scope.length) r.gap = { q: q.trim(), kb: null }; }
    return r;
  };
  if (!cites || !text) return noRes(false);
  const flags = cites.map(c => { const d = docById(c.item); return { ok: canDoc(d) && !!d && inScopeDoc(d), perm: !!d && !canDoc(d) }; });
  const permDropped = flags.some(f => f.perm);
  if (!flags.some(f => f.ok)) return noRes(permDropped);
  const pr = prune(text, cites, flags.map(f => f.ok));
  if (!pr.citations.length || !pr.text) return noRes(permDropped);
  // The answer stores full citations: the target (item, revision, structure version, refs) with its quote and location.
  pr.citations.forEach(X.cite.resolve);
  const readDocs = [...new Set(pr.citations.map(c => c.item))].map(docById);
  // A search finds more than the answer ends up citing: the closest neighbours in the same collections.
  const nearby = D.docs.filter(d => !readDocs.includes(d) && !d.archived && d.status === 'ready' && canDoc(d) && readDocs.some(r => r.kb === d.kb)).sort((a, b) => b.updated - a.updated).slice(0, 2);
  const activity = [
    { kind: 'search', label: `Searched ${scopeName}`, docs: [...readDocs, ...nearby].map(d => d.id) },
    ...fileNames.map(f => ({ kind: 'read', label: `Read ${f}`, detail: 'your attachment' })),
    ...readDocs.map(d => ({ kind: 'read', label: `Read ${d.name}`, doc: d.id })),
    ...extra,
  ];
  const next = (t?.next?.(ctx) || []).filter(Boolean);
  return { text: pr.text, citations: pr.citations, activity, artifact: flags.every(f => f.ok) ? artifact : null, partial: permDropped, next: next.length ? next : null, gap: t?.gap || null, lowConf: !!t?.gap, files };
}
/** A planned activity as a work step; a search keeps the documents it found (`docs`), a read the one it read (`doc`). */
const workStep = s => ({ k: s.kind, label: s.label, d: s.detail, ...(s.docs?.length ? { docs: s.docs } : {}), ...(s.doc ? { doc: s.doc } : {}) });
const stemName = name => String(name || '').replace(/\.[^.]+$/, '');
const shortQuery = q => { const s = String(q || '').trim().replace(/\s+/g, ' '); return s.length > 60 ? s.slice(0, 57).trimEnd() + '…' : s; };
/**
 * The work as the assistant tells it, in order: a short note before it searches, what the search found (each document
 * with where it lives and the matching passage), a note on what it will read, the reads — then the answer. The notes
 * are the model's commentary (what it is doing and why), never its hidden reasoning or the tools' internals.
 */
function flowOf(q, a) {
  const steps = a.activity.map(workStep);
  const at = steps.findIndex(s => s.k === 'search' && /^Searched /.test(s.label));
  if (at < 0) return steps;
  const search = steps[at], scope = search.label.replace(/^Searched /, '');
  const hits = {};
  (a.citations || []).forEach(c => { hits[c.item] ??= c; });
  Object.assign(search, { q: shortQuery(q), hits });
  const found = search.docs || [], reads = steps.filter(s => s.k === 'read' && s.doc).length;
  const before = { k: 'note', text: `I’ll look through ${scope} for this.` };
  const after = found.length
    ? { k: 'note', text: `${stemName(docById(found[0])?.name)} looks most relevant. ${reads > 1 ? 'I’ll read the closest matches' : 'I’ll read it'} before answering.` }
    : { k: 'note', text: `Nothing in ${scope} covers this, so I won’t guess.` };
  return [...steps.slice(0, at), before, search, after, ...steps.slice(at + 1)];
}
/** Seeded conversations without messages get their first answer the first time they are opened. */
function ensureSeed(conv) {
  if (conv.messages.length) return;
  const q = SEED[conv.id] || conv.title;
  const a = answer(q, conv.scope || [], [], conv.space || null);
  conv.messages.push({ id: uid('m'), role: 'user', text: q }, { id: uid('m'), role: 'assistant', q, text: a.text, citations: a.citations, work: flowOf(q, a), noResults: a.noResults || null, partial: a.partial, next: a.next || null, lowConf: !!a.lowConf, state: 'done' });
}
function lastLine(conv) {
  const a = [...conv.messages].reverse().find(m => m.role === 'assistant'); if (!a) return '';
  if (a.citations?.length && !visCites(a).length) return 'Uses knowledge you can’t access';
  return (plain(a.text).split('\n').find(l => l.trim()) || '').replace(/^\s*(?:[-*•]|\d+\.)\s+/, '').replace(/:\s*$/, '');
}

/* ═══════════════ Markdown subset ═══════════════ */
function inline(s, ctx) {
  return esc(s).replace(/&lt;br\s*\/?&gt;/gi, '<br>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, '<a class="chat-link" href="#$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\s][^*]*)\*/g, '<em>$1</em>')
    .replace(/\s?\[(\d+)(?:\uE000(\d+))?\]/g, (m, n, k) => { const h = ctx.cite(+n, k === undefined ? null : +k); return h ? (m[0] === '[' ? '' : ' ') + h : ''; });
}
/** An answer's text as shown: when its citations name the markers they stand behind (`markers`), each `[n]` is numbered
    by its order in the text (`[n\uE000k]`, never shown) so the marker opens the passage cited at it; an answer without
    them keeps its text, and a marker opens its document's first passage. */
function answerText(m, text = m.text || '') {
  if (!(m.citations || []).some(c => c.markers)) return text;
  let k = 0;
  return text.replace(/\[(\d+)\]/g, (s, n) => `[${n}\uE000${k++}]`);
}
function md(text, ctx) {
  const L = text.split('\n'); let h = '', i = 0;
  const isBul = l => /^\s*[-*] /.test(l), isTbl = l => /^\s*\|/.test(l);
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    if (isBul(l)) { let li = ''; while (i < L.length && isBul(L[i])) li += `<li>${inline(L[i++].replace(/^\s*[-*] /, ''), ctx)}</li>`; h += `<ul>${li}</ul>`; continue; }
    if (isTbl(l)) {
      // A table shows from its delimiter row on: while the header is still alone at the end of the text being
      // written, nothing shows (never raw `|` text).
      const first = i, rows = []; let delimited = false;
      while (i < L.length && isTbl(L[i])) { const r = L[i++]; if (/^\s*\|[\s|:\-\u2063]+\|?\s*$/.test(r) && /-/.test(r)) delimited = true; else rows.push(r.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim())); }
      if (!delimited && i >= L.length && text.includes('\u2063')) { h += L.slice(first).join('').includes('\u2063') ? '\u2063' : ''; continue; }
      h += `<div class="chat-table"><table>${rows.map((r, ri) => `<tr>${r.map(c => ri ? `<td>${inline(c, ctx)}</td>` : `<th>${inline(c, ctx)}</th>`).join('')}</tr>`).join('')}</table></div>`; continue;
    }
    if (/^#{1,4} /.test(l)) { h += `<h4>${inline(l.replace(/^#+ /, ''), ctx)}</h4>`; i++; continue; }
    const p = []; while (i < L.length && L[i].trim() && !isBul(L[i]) && !isTbl(L[i])) p.push(inline(L[i++], ctx)); h += `<p>${p.join('<br>')}</p>`;
  }
  return h.replace('\u2063', '<span class="chat-caret" aria-hidden="true"></span>');
}
/** The answer renderer, for answers shown outside a thread (a shared answer in a space's Discussions). */
X.answerHtml = md;

/* ═══════════════ Composer ═══════════════ */
/** What the composer searches: the open conversation, or the home composer. Both carry scope (collection ids) and space (context). */
function scopeHolder() { const conv = S.cur?.r.page === 'chatThread' && convById(S.cur.params.id); if (conv) { conv.scope ??= []; return conv; } return composer(composerKey()); }
const readableKbsOf = sp => (sp?.kbs || []).filter(id => canReadKb(kbById(id)));
/** Spaces offered as a scope: mine, with knowledge I can read. */
const scopeSpaces = () => hasModule('spaces') ? mySpaces().filter(sp => readableKbsOf(sp).length) : [];
const holderSpace = h => (h.space && hasModule('spaces') && spaceById(h.space)) || null;
function setSpace(h, sp) { h.space = sp?.id || null; h.scope.splice(0, h.scope.length, ...readableKbsOf(sp)); }
/** One name for "everything": All of {workspace} (the same words everywhere a scope is chosen). */
const allLabel = () => `All of ${curWs().name}`;
const scopeKbNames = h => h.scope.map(kbById).filter(k => k && canReadKb(k)).map(k => k.name);
function scopeLabel(h) {
  const sp = holderSpace(h); if (sp) return sp.name;
  const names = scopeKbNames(h);
  return !names.length ? allLabel() : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
}
/** The placeholder says where the question goes. */
function scopePlaceholder(h) {
  const sp = holderSpace(h); if (sp) return `Ask about ${sp.name}`;
  const names = scopeKbNames(h);
  if (!names.length) return hasModule('spaces') ? `Ask anything in ${curWs().name}` : 'Ask anything about your company knowledge';
  return names.length === 1 ? `Ask about ${names[0]}` : `Ask about ${names[0]} and ${names.length - 1} more`;
}
function scopeBtn(h) {
  const sp = holderSpace(h), on = !!sp || scopeKbNames(h).length > 0, label = scopeLabel(h);
  return btn(label, { v: 'ghost', size: 'sm', icon: sp ? spaceType(sp.type).icon : on ? 'book' : 'layers', iconRight: 'chevron-down', id: 'chat-scope', cls: cx('chat-scope', on && 'chat-scope--on'), tip: 'Choose what to search', aria: `data-popover="chat-scope" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc('Search in: ' + label)}"` });
}
/** Chips in the composer: the file being edited, a project's documents (removable for this chat only), then this message's own files. */
function composerFiles(key) {
  const c = composer(key), chip = (f, i) => X.chatFiles?.chip(f, i, true) || '';
  const target = X.chatFiles?.editTarget?.(key);
  const proj = key.startsWith('proj:') ? (X.projects?.refs(key.slice(5)) || []).filter(f => !c.off.includes(f.doc) && !c.files.some(x => x.doc === f.doc)) : [];
  return (target ? X.chatFiles.ctxChip(target) : '') + [...proj.map(f => chip({ ...f, proj: true }, -1)), ...c.files.map(chip)].join('');
}
function composerHtml({ key, holder, placeholder, streaming, lg }) {
  const c = composer(key);
  const target = X.chatFiles?.editTarget?.(key);
  const files = composerFiles(key);
  const send = streaming
    ? btn('', { v: 'tertiary', icon: 'stop', tip: 'Stop answering', act: 'chat-stop', cls: 'chat-composer__send' })
    : btn('', { v: 'primary', icon: 'arrow-up', tip: 'Send', act: 'chat-send', id: 'chat-send', cls: 'chat-composer__send' });
  const ph = target ? `Ask for changes to ${target.title}` : placeholder || scopePlaceholder(holder);
  return `<div class="${cx('chat-composer', lg && 'chat-composer--lg')}" id="chat-composer">
    <div class="chat-composer__files" id="chat-files" ${files ? '' : 'hidden'}>${files}</div>
    <textarea class="chat-composer__input" id="chat-input" rows="${lg ? 2 : 1}" placeholder="${esc(ph)}" aria-label="${esc(ph)}" data-bind="composer.${key}.draft" data-input="chat-draft" data-enter="chat-send" data-autofocus>${esc(c.draft)}</textarea>
    <div class="chat-composer__bar">${attachBtn()}${target ? '' : scopeBtn(holder)}<span class="grow"></span>${c.files.length ? `<span class="t-xs muted num chat-composer__count">${c.files.length}/5</span>` : ''}${send}</div>
    <input type="file" id="wk-file-in" multiple hidden data-change="wk-file-picked" aria-label="Choose files to attach">
  </div>`;
}
/** Attach: its menu (upload a file, add from Knowledge). A visitor signs in first, then the menu opens. */
const attachBtn = () => (isVisitor() ? iconBtn('paperclip', 'Attach files', { size: 'sm', act: 'chat-attach' }) : iconBtn('paperclip', 'Attach files', { size: 'sm', menu: 'wk-attach' }));
A['chat-attach'] = () => requireMember(null, () => { const t = $('[data-menu="wk-attach"]'); if (t) openMenu(t, MENUS['wk-attach'](t), 'wk-attach:'); });
function grow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 220) + 'px'; }
function focusComposer() { requestAnimationFrame(() => { const t = $('#chat-input'); if (!t) return; t.focus(); const n = t.value.length; t.setSelectionRange(n, n); grow(t); }); }
function afterComposer(changed) {
  const ta = $('#chat-input'); if (!ta) return;
  grow(ta);
  if (changed) { scopeUi().kbs = false; setTimeout(() => { const t = $('#chat-input'); if (!t || document.activeElement !== t && document.activeElement !== document.body && document.activeElement) return; t.focus({ preventScroll: true }); const n = t.value.length; t.setSelectionRange(n, n); }, 0); }
}
A['chat-draft'] = el => grow(el);
/* Scope picker (Popover): "Search in" is one choice — the whole workspace, one of my spaces, or specific collections.
   Only that last choice reveals the knowledge-base checklist (multi-select), so a space and a base with the same name never sit side by side. */
const scopeUi = () => ui('chatScope', { kbs: false });
function scopeMode(h) { const sp = holderSpace(h); return sp ? 'sp:' + sp.id : h.scope.length || scopeUi().kbs ? 'kbs' : 'all'; }
const docCount = k => D.docs.filter(d => d.kb === k.id && !d.archived).length;
function scopeOpt(value, on, icon, label, meta) {
  return `<label class="${cx('chat-opt', on && 'is-on')}"><input type="radio" name="chat-scope" value="${esc(value)}" ${on ? 'checked' : ''} data-change="chat-scope-set" data-value="${esc(value)}"><span class="radio__control" aria-hidden="true"></span>${ic(icon, 'i-sm chat-opt__icon')}<span class="chat-opt__body"><span class="chat-opt__label truncate">${esc(label)}</span>${meta ? `<span class="chat-opt__meta truncate">${esc(meta)}</span>` : ''}</span></label>`;
}
PO['chat-scope'] = () => {
  const h = scopeHolder(), mode = scopeMode(h), spaces = scopeSpaces(), kbs = visibleKbs().filter(canReadKb);
  const radios = [scopeOpt('all', mode === 'all', 'layers', allLabel(), plural(kbs.length, 'collection')),
    ...spaces.map(s => scopeOpt('sp:' + s.id, mode === 'sp:' + s.id, spaceType(s.type).icon, s.name, `Space · ${plural(readableKbsOf(s).length, 'collection')}`)),
    scopeOpt('kbs', mode === 'kbs', 'book', 'Specific collections', mode === 'kbs' && h.scope.length ? `${h.scope.length} selected` : 'Choose one or more')].join('');
  const list = mode === 'kbs' ? `<div class="chat-scope-pop__kbs" role="group" aria-label="Collections">${kbs.map(k => checkbox({ checked: h.scope.includes(k.id), act: 'chat-scope-kb', data: { id: k.id }, label: `${ic(k.personal ? 'user' : 'book', 'i-sm chat-opt__icon')}<span class="chat-opt__body"><span class="chat-opt__label truncate">${esc(k.name)}</span><span class="chat-opt__meta">${k.personal ? 'Only you' : plural(docCount(k), 'document')}</span></span>` })).join('')}</div>` : '';
  return { title: 'Search in', body: `<div class="chat-scope-pop"><div class="chat-scope-pop__group" role="radiogroup" aria-label="Search in">${radios}</div>${list}</div>` };
};
A['chat-scope-set'] = el => {
  const h = scopeHolder(), v = el.dataset.value || el.value, u = scopeUi();
  if (v === 'kbs') { u.kbs = true; if (holderSpace(h)) setSpace(h, null); }
  else { u.kbs = false; setSpace(h, v.startsWith('sp:') ? spaceById(v.slice(3)) : null); }
  refresh(); refreshLayer();
};
A['chat-scope-kb'] = (el, e) => {
  e?.stopPropagation();
  const h = scopeHolder(), id = el.dataset.id, j = h.scope.indexOf(id);
  if (holderSpace(h)) setSpace(h, null);
  if (j >= 0) h.scope.splice(j, 1); else h.scope.push(id);
  scopeUi().kbs = true; refresh(); refreshLayer();
};

/* ═══════════════ Messages ═══════════════ */
function userHtml(m) {
  const u = cui();
  const files = (m.edit ? X.chatFiles?.ctxChip?.(m.edit) || '' : '') + (m.files || []).map(f => X.chatFiles?.chip(normFile(f), 0, false) || '').join('');
  const filesRow = files ? `<div class="chat-user__files">${files}</div>` : '';
  if (u.edit === m.id) return `<div class="chat-msg chat-msg--user" id="msg-${m.id}"><div class="chat-edit">${filesRow}${textarea({ id: 'chat-edit-in', bind: 'chat.editText', value: u.editText, rows: 3, attrs: 'data-enter="chat-edit-save" aria-label="Edit your message"' })}<div class="row gap-8"><span class="grow t-xs muted">The answer below will be replaced.</span>${btn('Cancel', { v: 'ghost', size: 'sm', act: 'chat-edit-cancel' })}${btn('Send', { v: 'primary', size: 'sm', icon: 'arrow-up', act: 'chat-edit-save' })}</div></div></div>`;
  return `<div class="chat-msg chat-msg--user" id="msg-${m.id}"><div class="chat-user">${filesRow}<div class="chat-bubble">${esc(m.text)}</div><div class="chat-user__actions">${iconBtn('copy', 'Copy', { size: 'sm', act: 'copy', data: { text: m.text, msg: 'Copied' } })}${iconBtn('pencil', 'Edit', { size: 'sm', act: 'chat-edit', data: { msg: m.id } })}</div></div></div>`;
}
/** The steps the flow shows: only what the reader can use — what was searched (and found) and what was read. The work
    behind an answer or a file (a secure workspace, instructions, code, looking at a file, saving it) is not shown: the
    answer and the file card are its result. A kind not listed here shows nothing. While such a step runs, the live row
    only says the assistant is working. */
const STEPS = { search: { icon: 'search', live: 'Searching your knowledge' }, read: { icon: 'file-text', live: 'Reading a document' } };
const stepShown = s => !!STEPS[s.k];
/** Flow entries the reader sees: notes, limits and the steps shown. */
const visibleWork = s => s.k === 'note' || s.k === 'limit' || stepShown(s);
/** A note about the work behind the answer rather than for the reader (web `technicalNote`, same patterns): code or
    markup, paths and code file types, the tools and libraries the work runs, the commands it runs again, the errors
    it fixes. Such a note never shows; every other note does. */
const TECHNICAL_NOTE = [
  /`|[{}]|=>|==|\w\(\)/u,
  /(?:^|[\s("“'])(?:~|\.{1,2})?\/[\w.-]+\/[\w./-]*/u,
  /sandbox:|file:\/\/|\.(?:py|js|ts|sh|json|ipynb|log)\b/iu,
  /\b(?:python|pip|openpyxl|pandas|numpy|matplotlib|libreoffice|soffice|reportlab|bash|shell|terminal|sandbox|script|stderr|stdout|traceback|exit code|run_shell|read_resource|inspect_resource|materialize_sandbox_resource|export_sandbox_file|knowledge_search)\b/iu,
  /(?:đường dẫn|thư mục|câu lệnh|dòng lệnh|chạy lệnh|chạy mã|chạy code|chạy lại|mã nguồn|thư viện|biến môi trường|cú pháp|bị lỗi|gặp lỗi|báo lỗi|sửa lỗi|không cho phép|không hợp lệ|không hỗ trợ|file path|command|run again|rerun|run the code|syntax error|library|not allowed|invalid|not supported)/iu,
];
const technicalNote = text => TECHNICAL_NOTE.some(p => p.test(text || ''));
/** A limit the turn ran into (`runtime_limit`), by its kind: one quiet row where it happened. An unknown kind shows nothing. */
const LIMIT_NOTE = {
  steps: 'Stopped: reached the step limit',
  tool_calls: 'Stopped: reached the action limit',
  deadline: 'Stopped: the time allowed ran out',
  command_timeout: 'One step took too long and was stopped',
  resources: 'One step was stopped: it needed more than allowed',
};
const THINK = '<span class="chat-think" aria-hidden="true"><i></i><i></i></span>';
const CARET = '<span class="chat-caret" aria-hidden="true"></span>';
/** Documents a search shows before "Show more" while the answer is still being found. */
const FOUND_SHOWN = 3;
function liveLabel(s) {
  if (!stepShown(s)) return 'Working on it';
  if (s.k === 'search' && /^Searched /.test(s.label)) return s.label.replace(/^Searched /, 'Searching ');
  if (s.k === 'read' && s.doc) return `Reading ${stemName(docById(s.doc)?.name)}`;
  return STEPS[s.k].live;
}
/** The folded flow in one line: what was done, never how many. */
function stepsSummary(m) {
  const steps = (m.work || []).filter(s => !s.live && stepShown(s)); const parts = [];
  const search = steps.find(s => s.k === 'search'); if (search) parts.push(clean(search.label));
  const reads = steps.filter(s => s.k === 'read');
  if (reads.length) parts.push(reads.length === 1 && reads[0].doc ? `Read ${stemName(docById(reads[0].doc)?.name)}` : 'Read the closest matches');
  const arts = m.artifacts || [], files = arts.filter(r => !r.work);
  if (arts.some(r => r.work)) parts.push('Created a quiz');
  if (files.length) parts.push(files.some(r => r.rev <= 1) ? 'Created a file' : 'Updated a file');
  return parts.join(' · ');
}
/** A one-time entrance although paint() re-renders: a negative delay resumes the animation where it stands (a later
    start waits). Older content renders still. */
function appear(at) {
  const age = Date.now() - (at || 0);
  return at && age < 900 ? { cls: ' is-fresh', style: ` style="animation-delay:${-age}ms"` } : { cls: '', style: '' };
}
/** One found document: what it is, where it lives, how fresh, and the passage that matched. Once the answer cites it,
    its source number. Opens the preview at that passage. */
function docCard(m, s, id, i) {
  const d = docById(id); if (!d || !canDoc(d)) return '';
  const hit = s.hits?.[id], ns = visCites(m).filter(c => c.item === id).map(c => c.n), at = hit && X.cite.where(hit);
  const where = folderById(docFolder(d))?.name || kbById(d.kb)?.name;
  const meta = [where, rel(d.updated)].filter(Boolean).join(' · ');
  const f = appear(s.at && s.at + i * 70);
  const badges = ns.length ? `<span class="chat-doc__ns" aria-label="${ns.length > 1 ? 'Sources' : 'Source'} ${ns.join(', ')}">${ns.map(n => `<span class="chat-doc__n">${n}</span>`).join('')}</span>` : '';
  return `<button type="button" role="listitem" class="chat-doc${f.cls}"${f.style} data-act="doc-preview" data-id="${d.id}"${hit?.item ? ` data-cite="${esc(X.cite.data(hit))}"` : ''}>${fileIcon(d.type, 'sm')}<span class="chat-doc__head"><span class="chat-doc__title truncate" translate="no">${esc(stemName(d.name))}</span><span class="chat-doc__meta truncate">${esc(meta)}</span>${badges}</span>${hit?.quote ? `<span class="chat-doc__quote">${at ? `<b>${X.cite.whereHtml(hit)}</b> · ` : ''}<span translate="no">${esc(hit.quote)}</span></span>` : ''}</button>`;
}
/** While the answer is found (or when it stopped short): the search's documents, three then "Show more". Once it is
    written: only the documents it cites; the others it found but did not use stay one quiet link away, since a near
    match is not a source. */
function foundHtml(m, s, si) {
  const ids = (s.docs || []).filter(id => canDoc(docById(id))); if (!ids.length) return '';
  const key = `${m.id}:found:${si}`, all = !!cui().open[key];
  const list = shown => shown.length ? `<div class="chat-docs" role="list" aria-label="Found documents">${shown.map((id, i) => docCard(m, s, id, i)).join('')}</div>` : '';
  const toggle = label => `<div class="chat-docs__more">${linkBtn(label, { act: 'chat-docs-more', data: { k: key, msg: m.id } })}</div>`;
  // Until it folds out of view (new display), a search keeps the cards on screen: narrowing them would move what is below.
  const waiting = revealNew() && folding.get(m.id) && !folding.get(m.id).has(si);
  if ((m.state || 'done') !== 'done' || waiting) {
    return list(all ? ids : ids.slice(0, FOUND_SHOWN)) + (ids.length > FOUND_SHOWN ? toggle(all ? 'Show less' : 'Show more') : '');
  }
  const citedIds = new Set(visCites(m).map(c => c.item));
  const used = ids.filter(id => citedIds.has(id)), unused = ids.filter(id => !citedIds.has(id));
  if (!unused.length) return list(used);
  const label = used.length
    ? (all ? 'Hide the other documents found' : 'Show the other documents found')
    : (all ? 'Hide the documents found' : 'Show the documents found');
  return list(all ? [...used, ...unused] : used) + toggle(label);
}
/** One action of the flow, on the rail where it happened: while it runs, what it does now (and what it looks for); once
    done, what it did, then what it found below it. */
function actionRow(m, s, si) {
  if (s.live) {
    return `<div class="chat-flow__item is-work chat-step is-live" role="status" aria-live="polite">${THINK}<span class="chat-steps__label truncate">${esc(clean(liveLabel(s)))}</span>${s.k === 'search' && s.q ? `<span class="chat-steps__q truncate" translate="no">“${esc(s.q)}”</span>` : ''}</div>`;
  }
  const read = s.k === 'read' && s.doc ? docById(s.doc) : null;
  const label = read && canDoc(read)
    ? `Read <button type="button" class="chat-doc-link" data-act="doc-preview" data-id="${read.id}" translate="no">${esc(stemName(read.name))}</button>`
    : esc(clean(s.label));
  const detail = s.k === 'search' && s.q ? `“${esc(s.q)}”` : s.d ? esc(s.d) : '';
  return `<div class="${cx('chat-flow__item is-work chat-step', s.bad && 'is-bad')}">${ic(STEPS[s.k].icon, 'i-sm')}<div class="grow"><span>${label}</span>${detail ? ` <span class="muted">· ${detail}</span>` : ''}${s.k === 'search' ? foundHtml(m, s, si) : ''}</div></div>`;
}
/** A limit the turn ran into: a quiet row on the rail, at the point it happened. */
const limitRow = s => `<div class="chat-flow__item is-work chat-step">${ic('info', 'i-sm')}<div class="grow"><span class="muted">${esc(LIMIT_NOTE[s.limit])}</span></div></div>`;
/** Text the assistant writes, in place. While it is being written it reads like the answer (nothing tells yet whether
    an action follows); once its action starts it settles into a quiet note on the rail — a change of style, never of
    place. */
function textItem(html, { note, folded = false, k = '' }) {
  return `<div class="${cx('chat-flow__item chat-flow__text', note && 'is-work is-note', folded && 'is-folded')}"${k ? ` data-k="${k}"` : ''}>${html}</div>`;
}
/* Answer display (prototype bar → Answers): `new` reveals ready units (chat-reveal.js); `current` is the client as it is
   today — every word re-renders the answer, unfinished syntax closed, a caret at the end. Both format the same way. */
const revealNew = () => (S.revealMode || 'new') === 'new';
const inlineOf = ctx => s => inline(s, ctx);
/** Today's client while it writes: the text so far with its open syntax closed (as `remend` does), then a caret. */
function currentHtml(text, ctx) {
  let t = text;
  if ((t.match(/^\s*```/gm) || []).length % 2) t += '\n```';
  if ((t.match(/^\s*\$\$\s*$/gm) || []).length % 2) t = t.replace(/^(\s*)\$\$\s*$(?![\s\S]*^\s*\$\$\s*$)/m, '$1```tex');
  if ((t.match(/\*\*/g) || []).length % 2) t += '**';
  if ((t.match(/`/g) || []).length % 2) t += '`';
  return X.reveal.html(t + '\u2063', inlineOf(ctx)).replace('\u2063', CARET);
}
/** An answer's text: live while it streams here (`data-reveal`, put back after every repaint), else at once. */
function revealHtml(key, text, ctx, cls) {
  return X.reveal.get(key, text) ? `<div class="${cls}" data-reveal="${key}"></div>` : `<div class="${cls}">${X.reveal.html(text, inlineOf(ctx))}</div>`;
}
/**
 * The turn as it happens, in order on one column (conversation_loop.md "Clients see what ran"): what the assistant
 * says (notes), what it does (actions on the rail, each found document under its search), then the answer, written
 * below them. Nothing that is on screen moves while the turn works: new output only appends, and text that turns out
 * to be a note only changes style. The row last names what runs now or says "Thinking" (never a search that isn't
 * happening); text being written needs none. Once the answer is complete everything before it folds, once, into the
 * summary line, which opens it again; a search then lists only the documents the answer cites. An answer that stops
 * short keeps its flow open: what was found is all there is. With "Show how answers were found" off, the notes and the
 * live line show while it works and fold away with nothing to open.
 */
function flowHtml(m, ctx) {
  const work = m.work || [], streaming = m.state === 'streaming', show = prefShowSteps();
  const done = (m.state || 'done') === 'done';
  const open = !!cui().open[m.id];
  // New display: what is on screen never moves, so a just-finished answer folds only what is out of view (and the
  // rest as it leaves the view: foldOutOfView); the summary line takes the first item's place when that one folds.
  const pending = revealNew() ? folding.get(m.id) : null;
  const isFolded = si => done && !open && (!pending || pending.has(si));
  // A note shows whole once written, wherever it was written, unless it is technical (web `notePlacement`,
  // `technicalNote`): what it is about decides, not what follows it — a note above work the reader never sees still
  // tells them what is being done.
  const placeNote = si => (work[si].live ? 'wait' : technicalNote(work[si].text) ? 'gone' : 'flow');
  const inFlow = (s, si) => (s.k === 'note' ? placeNote(si) === 'flow' : visibleWork(s));
  const items = [];
  const first = work.findIndex(inFlow);
  if (done && first >= 0 && show && (open || isFolded(first))) {
    const f = revealNew() ? { cls: '', style: '' } : appear(m.foldedAt);
    items.push(`<div class="chat-flow__item chat-steps${f.cls}"${f.style} data-k="${m.id}:sum"><button type="button" class="chat-steps__toggle" data-act="chat-steps" data-msg="${m.id}" aria-expanded="${open}">${ic(open ? 'chevron-down' : 'chevron-right', 'i-sm')}<span class="truncate">${esc(stepsSummary(m) || 'How this answer was found')}</span></button></div>`);
  }
  const tag = (html, si) => html.replace(/^<div /, `<div data-k="${m.id}:${si}"${pending && !pending.has(si) && done ? ' data-fold' : ''} `);
  const liveRow = label => `<div class="${cx('chat-flow__item', show ? 'is-work chat-step is-live' : 'chat-steps__live')}" role="status" aria-live="polite">${THINK}<span class="chat-steps__label truncate">${esc(clean(label))}</span></div>`;
  work.forEach((s, si) => {
    const hide = done && (isFolded(si) || (!show && (!pending || pending.has(si))));
    if (s.k === 'note') { if (inFlow(s, si)) items.push(tag(textItem(`<div class="chat-answer chat-answer--note">${X.reveal.html(s.text, inlineOf({ cite: () => '' }))}</div>`, { note: true, folded: hide }), si)); }
    else if (s.k === 'limit') { if (show && !hide && LIMIT_NOTE[s.limit]) items.push(tag(limitRow(s), si)); }
    else if (show && !hide && stepShown(s)) items.push(tag(actionRow(m, s, si), si));
    else if (s.live && streaming) items.push(liveRow(liveLabel(s)));
  });
  const writing = streaming && m.phase === 'write';
  const busy = work.some(s => s.live && s.k !== 'note');
  // A finished answer is the last word: nothing is being thought while the turn is stored.
  if (streaming && !writing && !busy && !m.text) items.push(liveRow('Thinking'));
  const shown = answerText(m);
  if (revealNew()) { if (m.text || X.reveal.get(`${m.id}:a`, shown)) items.push(textItem(revealHtml(`${m.id}:a`, shown, ctx, 'chat-answer'), { note: false, k: `${m.id}:a` })); }
  else if (m.text || writing) items.push(textItem(`<div class="chat-answer">${writing ? currentHtml(shown, ctx) : X.reveal.html(shown, inlineOf(ctx))}</div>`, { note: false, k: `${m.id}:a` }));
  return items.length ? `<div class="chat-flow">${items.join('')}</div>` : '';
}
/** Answers finished in this page whose flow still folds: message id → the items already folded. Not stored, so an
    answer opened later (or after a reload) shows folded at once. */
const folding = new Map();
/** Fold, out of view, what a just-finished answer folds: never anything on screen, and the reader's place stays put. */
function foldOutOfView(sc) {
  const conv = S.cur?.r.page === 'chatThread' && convById(S.cur.params.id);
  if (!sc || !conv) return;
  const view = sc.getBoundingClientRect();
  for (const m of conv.messages) {
    const done = folding.get(m.id);
    if (!done) continue;
    const all = [...sc.querySelectorAll(`[data-k^="${m.id}:"][data-fold]`)];
    const out = all.filter(el => { const r = el.getBoundingClientRect(); return r.bottom <= view.top || r.top >= view.bottom; });
    if (!out.length) continue;
    keepPlace(sc, () => {
      out.forEach(el => done.add(+el.dataset.k.split(':')[1]));
      paint(m);
      if (!sc.querySelector(`[data-k^="${m.id}:"][data-fold]`)) folding.delete(m.id);
    });
  }
}
/** Run `change`, then scroll by however much it moved the first thing in view, so nothing the reader sees moves. */
function keepPlace(sc, change) {
  const view = sc.getBoundingClientRect();
  const anchor = [...sc.querySelectorAll('[data-k]')].find(el => el.getBoundingClientRect().bottom > view.top + 1);
  const key = anchor?.dataset.k, before = anchor?.getBoundingClientRect().top;
  change();
  const after = key && sc.querySelector(`[data-k="${CSS.escape(key)}"]`);
  if (after) sc.scrollTop += after.getBoundingClientRect().top - before;
}
A['chat-docs-more'] = el => { const u = cui(); u.open[el.dataset.k] = !u.open[el.dataset.k]; const { m } = findMsg(el.dataset.msg); m ? paint(m) : refresh(); };
/* Next steps an answer suggests: actions, not documents — their own labelled row of secondary buttons, apart from the quiet source chips. */
const NEXT_IC = { 'rq-new': 'send', 'rq-ask-staff': 'message' };
const nextIcon = n => n.act === 'work-start' ? (WORKFLOWS[n.data?.workflow]?.icon || 'sparkles') : NEXT_IC[n.act] || 'arrow-right';
function nextHtml(m) {
  const items = (m.next || []).filter(n => n?.label && (n.act || n.href));
  if (!items.length || m.state === 'streaming') return '';
  return `<div class="chat-next" role="group" aria-labelledby="next-${m.id}"><span class="chat-next__label" id="next-${m.id}">${items.length > 1 ? 'Next steps' : 'Next step'}</span>${items.map(n => btn(n.label, { v: 'secondary', size: 'sm', icon: nextIcon(n), act: 'chat-next', data: { msg: m.id, i: (m.next || []).indexOf(n) } })).join('')}</div>`;
}
const qstr = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2C/g, ',')}`).join('&');
/** Routes to fall back on while the module that owns an action hasn't loaded. */
const NEXT_ROUTE = {
  'work-start': d => '/work/new?' + qstr({ workflow: d.workflow, space: d.space, docs: d.docs }),
  'rq-new': d => '/requests/new' + (d.type ? '?type=' + d.type : ''),
  'rq-ask-staff': d => '/space/' + d.space,
};
A['chat-next'] = el => {
  const { conv, m } = findMsg(el.dataset.msg); const n = m?.next?.[+el.dataset.i]; if (!n) return;
  if (n.href) { go(n.href); return; }
  const data = Object.fromEntries(Object.entries(n.data || {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v == null ? '' : String(v)]));
  if (n.act === 'rq-ask-staff') data.conv ??= conv.id;
  if (A[n.act]) A[n.act]({ dataset: data });
  else if (NEXT_ROUTE[n.act]) go(NEXT_ROUTE[n.act](data));
};

function aiInner(conv, m) {
  X.chatFiles?.migrate(conv, m);
  if (m.activity?.length && !m.work) { m.work = m.activity.map(workStep); delete m.activity; }
  const all = m.citations || [], vis = visCites(m), visN = new Set(vis.map(c => c.n));
  // Built only from knowledge this person can't read: show nothing of it.
  if (all.length && !vis.length && m.state !== 'streaming') {
    const kb = kbById(docById(all[0].item)?.kb); const locked = kbRole(kb) === 'none';
    return alertBox('default', 'This answer uses knowledge you can’t access', locked ? `It comes from ${esc(kb.name)}. Request access to see it.` : 'Ask a workspace admin if you need it, or ask again to search only what you can access.', locked ? btn('Request access', { v: 'secondary', size: 'sm', act: 'chat-request', data: { kb: kb.id } }) : btn('Ask again with what I can access', { v: 'secondary', size: 'sm', icon: 'retry', act: 'chat-unscope', data: { msg: m.id } }), { icon: 'lock' });
  }
  const ctx = citeCtx(m);
  let h = ((m.state || 'done') === 'done' ? freshnessHtml(conv, m) : '') + flowHtml(m, ctx);
  if (m.state === 'stopped') {
    // Quiet status, then one action: Continue picks up from what was written (the assistant reads it); Retry, secondary,
    // writes the answer again from the start. Continue is offered on the latest answer only, when it has text.
    const latest = conv.messages[conv.messages.length - 1] === m && !run;
    const go = latest && m.text ? btn('Continue', { v: 'secondary', size: 'sm', icon: 'play', act: 'chat-continue', data: { msg: m.id } }) : '';
    h += `<div class="chat-stopped"><span>Stopped</span>${go}${go ? iconBtn('retry', 'Retry', { size: 'sm', act: 'chat-retry', data: { msg: m.id } }) : btn('Retry', { v: 'ghost', size: 'sm', icon: 'retry', act: 'chat-retry', data: { msg: m.id } })}</div>`;
  }
  if (m.state === 'error') {
    const fileWork = (m.work || []).some(s => s.bad);
    h += `<div class="mt-12">${alertBox('danger', fileWork ? 'The file work stopped before it finished' : 'The answer stopped before it finished', fileWork ? 'Nothing was saved. Retry to run it again.' : 'Retry to get the full answer.', btn('Retry', { size: 'sm', icon: 'retry', act: 'chat-retry', data: { msg: m.id } }))}</div>`;
  }
  if ((m.state || 'done') === 'done') {
    if (m.noResults) {
      h += `<div class="row gap-8 wrap mt-12">${m.noResults.scoped ? btn(`Ask again in ${allLabel().replace(/^All/, 'all')}`, { v: 'secondary', size: 'sm', icon: 'layers', act: 'chat-unscope', data: { msg: m.id } }) : ''}${btn('Browse knowledge', { v: 'ghost', size: 'sm', icon: 'book', href: '/knowledge' })}</div>`;
      if (m.noResults.restricted) h += `<p class="chat-hint">${ic('lock', 'i-xs')}<span>Some collections are restricted. You can request access from Knowledge.</span></p>`;
    } else if (m.partial || vis.length < all.length) h += `<p class="chat-hint">${ic('lock', 'i-xs')}<span>Knowledge you can’t access may have more on this.</span></p>`;
    if (m.lowConf) h += `<p class="chat-hint">${ic('info', 'i-xs')}<span>The sources don’t settle this, so it’s been flagged to the people who keep this knowledge.</span></p>`;
    h += X.chatFiles?.cards(m) || '';
    if (vis.length) h += sourcesHtml(m, vis);
    h += nextHtml(m);
    if (!m.noResults) {
      const vi = m.vi ?? (m.variants?.length || 1) - 1;
      const pager = m.variants?.length > 1 ? `<span class="chat-pager">${iconBtn('chevron-left', 'Previous answer', { size: 'sm', act: 'chat-variant', data: { msg: m.id, d: -1 }, disabled: !vi })}<span class="t-xs num">${vi + 1}/${m.variants.length}</span>${iconBtn('chevron-right', 'Next answer', { size: 'sm', act: 'chat-variant', data: { msg: m.id, d: 1 }, disabled: vi >= m.variants.length - 1 })}</span>` : '';
      h += `<div class="chat-actions">${pager}${iconBtn('copy', 'Copy', { size: 'sm', act: 'chat-copy', data: { msg: m.id } })}${iconBtn('retry', 'Retry', { size: 'sm', act: 'chat-retry', data: { msg: m.id } })}${iconBtn('thumbs-up', 'Good answer', { size: 'sm', act: 'chat-up', data: { msg: m.id }, aria: `aria-pressed="${m.feedback === 'up'}"` })}${iconBtn('thumbs-down', 'Bad answer', { size: 'sm', menu: 'chat-down', data: { msg: m.id }, aria: `aria-pressed="${m.feedback === 'down'}"` })}${iconBtn('more', 'More', { size: 'sm', menu: 'chat-ans-more', data: { msg: m.id } })}</div>`;
    }
  }
  return h;
}
/** One chip per cited document (an answer often quotes the same policy three times); its numbers open the matching passages. */
function sourcesHtml(m, vis) {
  const groups = [];
  vis.forEach(c => { let g = groups.find(x => x.item === c.item); if (!g) groups.push(g = { item: c.item, cites: [] }); g.cites.push(c); });
  return `<div class="chat-sources" role="group" aria-label="Sources">${groups.map(g => {
    const d = docById(g.item), ns = [...new Set(g.cites.map(c => c.n))], where = [...new Set(g.cites.map(c => X.cite.where(c)).filter(Boolean))].join('; ');
    const label = [d.name, where].filter(Boolean).join(', ');
    return `<button type="button" class="chat-source" data-act="cite-open" data-msg="${m.id}" data-n="${ns[0]}" aria-label="${ns.length > 1 ? 'Sources' : 'Source'} ${ns.join(', ')}: ${esc(label)}" data-tip="${esc([d.name, where].filter(Boolean).join(' · '))}"><span class="chat-source__ns" aria-hidden="true">${ns.map(n => `<span class="chat-source__n">${n}</span>`).join('')}</span>${fileIcon(d.type, 'sm')}<span class="truncate">${esc(d.name)}</span></button>`;
  }).join('')}</div>`;
}
/** An inline marker as a button, for a source this person can open. A marker numbered by its order (`k`, answerText) is
    the citation standing behind it — its own passage and its own location in the label; else the document's first. */
function citeChip(m, vis, n, k) {
  const c = (k != null && vis.find(x => x.markers?.includes(k))) || (k == null ? vis.find(x => x.n === n) : null);
  if (!c) return '';
  return `<button type="button" class="cite" data-act="cite-open" data-msg="${m.id}" data-n="${n}"${k != null ? ` data-k="${k}"` : ''} aria-label="${esc(citeLabel(c))}">${n}</button>`;
}
function citeCtx(m) {
  const vis = visCites(m);
  return { cite: (n, k) => citeChip(m, vis, n, k) };
}
function paint(m) {
  const el = document.getElementById('msg-' + m.id); if (!el) return;
  const { conv } = findMsg(m.id); el.innerHTML = aiInner(conv, m);
  X.reveal.attach(el);
  const sc = $('#chat-scroll'); if (sc) fitTail(sc);
}
/** The model's text as it arrives: small pieces at about 350 characters a second, in network bursts, with one pause in
 *  the middle (a slow boundary the new display steps down for). False when the answer was stopped. */
async function feed(onText, text, alive) {
  const pauseAt = Math.floor(text.length * (0.3 + Math.random() * 0.3));
  let at = 0, paused = false;
  while (at < text.length) {
    if (!alive()) return false;
    await sleep(40);
    if (!paused && at >= pauseAt) { paused = true; await sleep(700); if (!alive()) return false; }
    at = Math.min(text.length, at + 8 + Math.floor(Math.random() * 12));
    onText(text.slice(0, at));
  }
  return true;
}
/** A reload mid-stream leaves 'streaming' messages behind; show them as stopped. */
function settleStale(conv) { conv.messages.forEach(m => { if (m.state === 'streaming' && run?.msg !== m.id) { m.state = 'stopped'; m.phase = null; (m.work || []).forEach(s => (s.live = false)); } }); }

/* ═══════════════ Citations ═══════════════ */
/** "Source 1: Travel & Expense Policy.pdf, Per diem · page 4" — what an inline marker reads out. */
const citeLabel = c => { const d = docById(c.item), where = X.cite.where(c); return `Source ${c.n}: ${d?.name || ''}${where ? `, ${where}` : ''}`; };
/** A citation (inline number or source chip) opens the shared document preview (preview.js) over the conversation on the
    document's Original, the cited passage marked, stepping through every passage this answer cites; Open full document goes to the Reader.
    An inline marker opens on the passage cited at it (`k`); a source chip on its document's first. */
A['cite-open'] = el => {
  const { msg, n, k } = el.dataset; const { conv, m } = findMsg(msg); if (!conv) return;
  const vis = visCites(m); if (!vis.length) return;
  X.openCitation(vis, { n: +n || vis[0].n, k: k == null ? null : +k, from: conv.id });
};
function closePanel() { cui().panel = null; refresh(); focusComposer(); }
A['chat-panel-close'] = () => { if (X.chatFiles?.leaveEdit && !X.chatFiles.leaveEdit(closePanel)) return; closePanel(); };

/* ═══════════════ Pages ═══════════════ */
/** What a question can ask for, as templates that fill the box (the person finishes the sentence, or sends it as is when
    documents are attached). Each shows only while no mode does the same job (features/chat-modes.js: a mode makes the
    result a work item), and Create a file only while the assistant may create files. */
const INTENTS = [
  { id: 'summary', mode: 'study', icon: 'list', label: 'Summarize', open: 'Summarize the key points about ', attached: 'Summarize the key points of the attached documents.' },
  { id: 'compare', mode: 'compare', icon: 'table', label: 'Compare', open: 'Compare the similarities and differences between ', attached: 'Compare the similarities and differences between the attached documents.' },
  { id: 'quiz', mode: 'practice', icon: 'check-circle', label: 'Quiz me', open: 'Write 10 multiple-choice questions to test me on ', attached: 'Write 10 multiple-choice questions from the attached documents to test me.' },
  { id: 'file', mode: 'draft', icon: 'file', label: 'Create a file', open: 'Draft a Word document about ', attached: 'Draft a Word document from the attached documents about ', files: true },
];
const intentPrompt = x => (composer(composerKey()).files.length ? x.attached : x.open);
/** One suggestion area under New chat's composer (Ask), as short labels, at most six: what a question can ask for
    (INTENTS), the assistant's starter questions (the full question fills the box and shows on hover), then — from what you
    just read — one idea per other job (Practice, Study), each with the icon of the mode it opens (features/chat-modes.js ideas). */
function suggestions() {
  const pill = (attrs, icon, label, tip, own) => `<button type="button" class="chat-starter" ${attrs}${tip ? ` data-tip="${esc(tip)}"` : ''}>${ic(icon, 'i-sm')}<span class="truncate"${own ? ' translate="no"' : ''}>${esc(label)}</span></button>`;
  const intents = INTENTS.filter(x => !X.chatModes?.isOn(x.mode) && (!x.files || D.assistant.caps?.files));
  const ideas = X.chatModes?.ideas() || [];
  const picks = (X.assistantStarters?.() || D.assistant.starters || []).filter(s => s?.prompt).slice(0, Math.max(0, 6 - intents.length - ideas.length));
  const items = [...intents.map(x => pill(`data-act="chat-intent" data-id="${x.id}"`, x.icon, x.label, intentPrompt(x).trim(), false)),
    ...picks.map(s => pill(`data-act="chat-starter" data-prompt="${esc(s.prompt)}"`, 'message', s.title || s.prompt, s.title ? s.prompt : '', true)),
    ...ideas.map(x => pill(`data-act="chat-idea" data-mode="${x.mode}" data-id="${esc(x.doc.id)}"`, x.icon, x.label, x.doc.name, false))];
  return items.length ? `<div class="chat-starters" id="chat-starters" role="group" aria-label="Suggestions">${items.join('')}</div>` : '';
}
/** An intent fills the box in the interface language, the caret after it, never sending. */
A['chat-intent'] = el => {
  const x = INTENTS.find(i => i.id === el.dataset.id); if (!x) return;
  const text = intentPrompt(x);
  composer(composerKey()).draft = tr(text) ?? text; refresh(); focusComposer();
};
/** New chat (the sidebar's second row, ⌘K, ⌘⇧O): the composer with nothing open, in Ask. */
A['chat-new'] = () => { if (S.navOpen) S.navOpen = false; if (S.cur?.r.page !== 'chats' || S.cur?.query?.mode) go('/chat'); else refresh(); setTimeout(focusComposer, 0); };
/** A document as context for the next question (a one-click chip on the new-chat canvas). */
A['chat-ref'] = el => {
  const d = docById(el.dataset.id), c = composer(composerKey());
  if (d && canDoc(d) && c.files.length < 5 && !c.files.some(f => f.doc === d.id)) c.files.push({ name: d.name, type: d.type, kind: 'ref', doc: d.id, ready: true });
  refresh(); focusComposer();
};
/** New chat (/chat): the heading, the job selector (features/chat-modes.js) and the composer. In Ask: its suggestions,
    Getting started for new members (onboarding.js), what you just read as one-click context and — when some exist — the
    conversations whose answers rely on documents that changed since. In another job the composer holds its documents and
    options, and nothing else competes with it. All your conversations are the sidebar's Recent list. */
P.chats = ({ query = {} } = {}) => {
  const c = composer('new');
  pageHeader({ title: 'New chat' });
  const M = X.chatModes, mode = M ? M.sync(query) : 'ask', ask = mode === 'ask';
  const welcome = X.onboarding.title();
  // Every job has a title and one lead line, so the composer sits at the same height whichever job is chosen.
  const head = ask ? { title: welcome?.title || D.assistant?.welcome || 'What can I help you find?', lead: welcome?.lead || 'Answers come from the documents you can read, each with its source.' } : M.head(mode);
  let rest = '';
  if (ask) {
    const recent = recentResources(8).map(x => x.doc).filter(d => !c.files.some(f => f.doc === d.id)).slice(0, 3);
    const context = recent.length ? `<div class="chat-context" role="group" aria-label="Ask about what you just read"><span class="chat-context__label">Ask about what you just read</span>${recent.map(d => `<button type="button" class="chat-context__doc" data-act="chat-ref" data-id="${esc(d.id)}">${fileIcon(d.type, 'sm')}<span class="truncate" translate="no">${esc(docTitle(d))}</span>${ic('plus', 'i-xs')}</button>`).join('')}</div>` : '';
    const stale = myConvs().filter(cv => outdatedAnswers(cv).length).sort((a, b) => b.at - a.at);
    const review = stale.length ? `<section class="chat-review" aria-labelledby="chat-review-h">
      <h2 class="chat-review__title" id="chat-review-h">${ic('retry', 'i-sm')}<span>${esc(stale.length === 1 ? '1 conversation relies on a document that changed' : `${stale.length} conversations rely on documents that changed`)}</span></h2>
      ${stale.slice(0, 3).map(cv => `<a class="chat-review__item" href="#/chat/${esc(cv.id)}"><span class="chat-review__name truncate" translate="no">${esc(cv.title)}</span>${X.conversations.staleLine(cv)}</a>`).join('')}
    </section>` : '';
    rest = `${X.onboarding.gettingStarted()}${context}${review}`;
  }
  return `<div class="chat-canvas chat-drop" data-drop="new" data-mode="${mode}"><div class="chat-canvas__inner">
    <h1 class="chat-canvas__title">${esc(head.title)}</h1>
    ${head.lead ? `<p class="chat-canvas__lead">${esc(head.lead)}</p>` : ''}
    <div class="chat-ask" id="chat-ask">${M ? M.selector(mode) : ''}${ask ? composerHtml({ key: 'new', holder: c, lg: true }) + suggestions() : M.composer(mode)}</div>
    ${rest}
  </div></div>`;
};
AFTER.chats = ({ changed }) => { if (changed) { cui().panel = null; cui().edit = null; } afterComposer(changed); X.chatModes?.after(); };
function threadSkel() {
  return `<div class="chat-thread" aria-busy="true" aria-label="Loading">${[0, 1].map(i => `<div class="chat-msg chat-msg--user"><span class="skeleton" style="width:${300 - i * 80}px;height:44px;border-radius:var(--radius-3xl)"></span></div><div class="stack gap-8"><span class="skeleton skeleton--line" style="width:40%;height:10px"></span><span class="skeleton skeleton--line" style="width:96%"></span><span class="skeleton skeleton--line" style="width:88%"></span><span class="skeleton skeleton--line" style="width:72%"></span></div>`).join('')}</div>`;
}
P.chatThread = ({ params }) => {
  const conv = convById(params.id);
  if (!isMine(conv)) {
    // Someone else's conversation opens only through a live share whose audience includes you: read-only (sharedThread).
    if (conv && X.shares?.sharedWithMe(conv.id)) return sharedThread(conv);
    crumbs([{ label: 'Not found' }]);
    return `<div class="page">${emptyState({ icon: 'message', title: 'This conversation isn’t available', desc: 'It may have been deleted, or it belongs to someone else.', actions: btn('New chat', { v: 'primary', icon: 'message-plus', act: 'chat-new' }) })}</div>`;
  }
  ensureSeed(conv); conv.scope ??= []; settleStale(conv);
  const sp = holderSpace(conv);
  const proj = X.projects?.of(conv);
  // Its parent is where it lives, as in Delete (conversations.js): its project, else its space; else it stands alone (its row in
  // the sidebar's Recent list is the current one).
  crumbs(proj ? [{ label: 'Projects', to: '/projects' }, { label: proj.name, to: '/project/' + proj.id }, { label: conv.title }] : sp ? [{ label: 'Spaces', to: '/spaces' }, { label: sp.name, to: '/space/' + sp.id }, { label: conv.title }] : [{ label: conv.title }]);
  // The conversation's title is the top row's H1 (click it to rename), its Share and ⋯ the row's actions: the thread starts right under it.
  const u = cui(); if (u.renaming && u.renaming !== conv.id) u.renaming = null;
  const shared = liveShare(conv);
  pageHeader({ title: conv.title, heading: X.conversations?.title(conv), actions: `<span class="chat-top-actions">${btn(shared ? 'Shared' : 'Share', { v: 'ghost', size: 'sm', icon: shared ? 'users' : 'share', act: 'chat-share', data: { id: conv.id }, tip: shared ? shareSummary(conv) : '' })}${iconBtn('more', 'More', { size: 'sm', menu: 'chat-more', data: { id: conv.id } })}</span>` });
  const panel = u.panel?.conv === conv.id ? u.panel : null;
  const streaming = run?.conv === conv.id;
  const ok = () => `<div class="chat-thread">${conv.messages.map(m => m.role === 'user' ? userHtml(m) : `<div class="chat-msg chat-msg--ai" id="msg-${m.id}">${aiInner(conv, m)}</div>`).join('')}</div><div class="chat-tail" id="chat-tail" aria-hidden="true" style="height:${turn ? u.tail || 0 : 0}px"></div>`;
  const side = panel?.kind === 'file' ? X.chatFiles?.panel(conv, panel) || '' : '';
  return `<div class="split chat-split">
    <div class="split__main chat-main chat-drop" data-drop="${conv.id}">
      <div class="chat-scroll" id="chat-scroll" data-keep-scroll>${gate({ ok, loading: threadSkel, error: ok, empty: ok })}</div>
      <div class="chat-dock"><div class="chat-dock__inner">${streaming ? '' : X.chatFiles?.quickAsks?.(conv.id) || ''}${composerHtml({ key: conv.id, holder: conv, placeholder: 'Ask a follow-up', streaming })}</div></div>
    </div>${side}</div>`;
};
AFTER.chatThread = ({ params, changed }) => {
  const u = cui();
  if (changed) { u.edit = null; if (u.panel && u.panel.conv !== params.id) { u.panel = null; refresh(); return; } }
  const sc = $('#chat-scroll');
  if (sc) {
    // Opened: the latest turn; opened on a turn just sent (from New chat's composer): its question at the top.
    if (changed) { turn = pin = run?.conv === params.id; if (!turn) u.tail = 0; }
    fitTail(sc);
    if (pin) { pin = false; pinQuestion(sc); }
    else if (changed) sc.scrollTop = sc.scrollHeight;
  }
  X.chatFiles?.after?.();
  if (sc) {
    X.reveal.attach(sc);
    // A finished answer folds what came before it as that leaves the view (never while it is on screen).
    let queued = false;
    sc.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; foldOutOfView(sc); }); } }, { passive: true });
  }
  afterComposer(changed);
};

/* ═══════════════ Sending & streaming ═══════════════ */
const SNAP = ['text', 'citations', 'work', 'artifacts', 'noResults', 'partial', 'next', 'lowConf', 'feedback', 'reason', 'state', 'at', 'refreshed'];
const snap = m => Object.fromEntries(SNAP.map(k => [k, clone(m[k] ?? null)]));
function basicPlan(q, conv, files, mod) {
  const a = answer(q, conv.scope || [], files.map(f => f.name), conv.space || null);
  let text = a.text;
  if (mod === 'shorter' && !a.noResults) text = text.split('\n\n').slice(0, 2).join('\n\n');
  return { text, citations: a.citations, noResults: a.noResults || null, partial: a.partial, next: a.next || null, gap: a.gap || null, lowConf: !!a.lowConf, work: flowOf(q, a) };
}
async function stream(conv, am, fail) {
  const r = run = { conv: conv.id, msg: am.id, stop: false };
  const um = conv.messages[conv.messages.indexOf(am) - 1];
  const files = (um?.files || []).map(normFile);
  // The answer being replaced keeps when it was written, so stepping back to it (‹ 1/2 ›) shows it as it was.
  if (am.text && ['done', 'stopped'].includes(am.state || 'done')) { am.at ??= conv.at; am.variants ??= [snap(am)]; }
  const plan = (X.chatFiles?.plan || basicPlan)(am.q, conv, files, am.mod, am.edit); am.mod = null;
  const refreshed = am.refreshing || null; delete am.refreshing;
  delete am.activity; delete am.artifact;
  Object.assign(am, { text: '', citations: [], work: [], artifacts: [], noResults: null, partial: false, next: null, lowConf: false, feedback: null, reason: null, state: 'streaming', phase: 'work', refreshed });
  X.reveal.drop(am.id + ':'); folding.delete(am.id);
  // The flow shows open while the turn works and folds once the answer is complete (an earlier opening is forgotten).
  delete cui().open[am.id];
  refresh();
  const alive = () => D.convs.includes(conv) && !r.stop;
  // The model reads the question before it says anything.
  await sleep(450);
  for (const st of plan.work) {
    if (!alive()) return end(r, am, 'stopped');
    if (st.k === 'limit') { am.work.push({ ...st, at: Date.now() }); paint(am); continue; }
    if (st.k === 'note') {
      // The model writes its note; it shows once what follows it is known (flowHtml `placeNote`).
      const step = { ...st, text: '', live: true, at: Date.now() }; am.work.push(step);
      if (!(await feed(t => { step.text = t; }, st.text, alive))) return end(r, am, 'stopped');
      step.live = false; paint(am);
      await sleep(250);
      continue;
    }
    const step = { ...st, live: true, runs: st.runs ? [] : undefined }; am.work.push(step); paint(am);
    if (st.runs) for (const x of st.runs) {
      await sleep(600); if (!alive()) return end(r, am, 'stopped');
      if (fail) { step.runs.push({ cmd: x.cmd, out: 'The secure workspace stopped responding.', exit: 1, err: true }); step.label = 'Code hit an error'; step.bad = true; step.live = false; paint(am); return end(r, am, 'error'); }
      step.runs.push(x); paint(am);
    }
    await sleep(st.k === 'search' ? 1100 : st.k === 'code' ? 300 : 600);
    // Done: what it found shows at once, the cards one after another.
    Object.assign(step, { live: false, at: Date.now() }); paint(am);
    if (st.docs?.length) await sleep(Math.min(st.docs.length, FOUND_SHOWN) * 90 + 350);
  }
  // The model reads what the tools returned (or, with no tools, just the question) before it writes.
  await sleep(plan.work.length ? 300 : 700);
  if (!alive()) return end(r, am, 'stopped');
  Object.assign(am, { phase: 'write', citations: plan.citations });
  if (revealNew()) {
    const text = plan.text || '', failAt = fail ? Math.floor(text.length * 0.45) : Infinity;
    const rv = X.reveal.start(`${am.id}:a`, { className: 'chat-answer', inline: inlineOf(citeCtx(am)) });
    paint(am);
    if (!(await feed(t => { am.text = t; rv.push(answerText(am, t)); }, text, () => alive() && am.text.length < failAt))) return end(r, am, alive() ? 'error' : 'stopped');
  } else {
    const parts = (plan.text || '').split(/(\s+)/), failAt = fail ? Math.floor(parts.length * 0.45) : Infinity;
    for (let i = 0; i < parts.length; i += 2) {
      if (!alive()) return end(r, am, 'stopped');
      if (i >= failAt) return end(r, am, 'error');
      am.text = parts.slice(0, i + 1).join(''); paint(am);
      await sleep(22);
    }
  }
  Object.assign(am, { text: plan.text, noResults: plan.noResults, partial: plan.partial, next: plan.next || null, lowConf: !!plan.lowConf, at: Date.now() });
  if (plan.gap && !am.gapLogged) { recordGap(plan.gap); am.gapLogged = true; }
  if (plan.apply) am.artifacts = plan.apply();
  if (am.variants) { am.variants.push(null); am.vi = am.variants.length - 1; }
  end(r, am, 'done');
  if (am.variants) am.variants[am.vi] = snap(am);
  X.chatFiles?.afterStream?.(am, plan);
}
function end(r, am, st) {
  am.state = st; am.phase = null; (am.work || []).forEach(s => (s.live = false)); if (run === r) run = null;
  // Whatever is still on its way shows now, without a fade.
  X.reveal.finishAll(am.id + ':');
  // A complete answer folds what came before it, once; one that stopped short leaves its flow open: what was found is
  // all there is to go on. The new display folds only what is out of view (foldOutOfView).
  if (st === 'done') { if (revealNew()) folding.set(am.id, new Set()); else am.foldedAt = Date.now(); }
  else if (prefShowSteps()) cui().open[am.id] = true;
  refresh();
  if (revealNew()) {
    X.reveal.announce(st === 'done' ? 'Answer complete' : st === 'stopped' ? 'Stopped' : 'The answer stopped before it finished');
    foldOutOfView($('#chat-scroll'));
  }
}
/** Add a user turn to a conversation and stream the answer. edit: the id of an open file the question asks to change. */
function ask(conv, q, files = [], { edit = null } = {}) {
  stampAnswers(conv);
  // A newer turn scrolls the earlier ones away (its question goes to the top): what still waits to fold folds now, so
  // that scroll lands right.
  folding.clear();
  conv.at = Date.now();
  conv.messages.push({ id: uid('m'), role: 'user', text: q, files, ...(edit ? { edit } : {}) });
  const am = { id: uid('m'), role: 'assistant', q, text: '', citations: [], state: 'streaming', phase: 'work', ...(edit ? { edit } : {}) };
  conv.messages.push(am); turn = pin = true;
  const fail = S.pageState === 'error';
  if (S.cur?.path !== '/chat/' + conv.id) go('/chat/' + conv.id);
  stream(conv, am, fail);
  return am;
}
/** Start a conversation. project: the project it belongs to (its Knowledge references are attached to the first question). */
function start(q, { scope = [], files = [], space = null, project = null } = {}) {
  const conv = { id: uid('c'), owner: me().id, title: makeTitle(q), at: Date.now(), scope, ...(space ? { space } : {}), ...(project ? { project } : {}), messages: [] };
  D.convs.unshift(conv); cui().panel = null;
  ask(conv, q, files);
  return conv;
}
/** Send the composer's question. A visitor can write it; sending asks them to sign in first, then it's sent as written.
    In another job (Quiz, Study, Compare, Draft) the same press — button or Enter — creates it (features/chat-modes.js). */
A['chat-send'] = () => {
  if (composerKey() === 'new' && X.chatModes && X.chatModes.current() !== 'ask') { X.chatModes.create(); return; }
  if (!composer(composerKey()).draft.trim()) { $('#chat-input')?.focus(); return; }
  requireMember('ask', sendComposer);
};
function sendComposer() {
  const key = composerKey(); const c = composer(key); const q = c.draft.trim();
  if (!q) return;
  if (c.files.some(f => !f.ready && !f.error)) { toast('Wait for your files to finish uploading.', { tone: 'accent' }); return; }
  if (run) { toast(run.conv === key ? 'Wait for this answer to finish, or stop it.' : 'Another answer is still being written. Wait for it or stop it.', { tone: 'accent' }); return; }
  const files = c.files.filter(f => f.ready).map(({ name, type, kind, doc }) => ({ name, type, kind, doc }));
  const off = c.off; c.draft = ''; c.files = []; c.off = [];
  if (key === 'new') { const scope = c.scope.filter(id => canReadKb(kbById(id))); const space = holderSpace(c)?.id || null; c.scope = []; c.space = null; start(q, { scope, space, files }); }
  else if (key.startsWith('proj:')) {
    const pid = key.slice(5), scope = c.scope.filter(id => canReadKb(kbById(id))), space = holderSpace(c)?.id || null;
    const refs = (X.projects?.refs(pid) || []).filter(f => !off.includes(f.doc) && !files.some(x => x.doc === f.doc));
    start(q, { scope, space, project: X.projects?.byId(pid) ? pid : null, files: [...refs, ...files] });
  }
  else { const target = X.chatFiles?.editTarget?.(key); ask(convById(key), q, files, { edit: target?.id || null }); }
}
/** A suggestion fills the box (the person sees and can change the question before sending). */
A['chat-starter'] = el => { composer(composerKey()).draft = el.dataset.prompt; refresh(); focusComposer(); };
A['chat-stop'] = () => { if (run) run.stop = true; };
A['chat-code-copy'] = el => { const code = el.closest('.chat-code')?.querySelector('code')?.textContent || ''; navigator.clipboard?.writeText(code.replace(/\n$/, '')); toast('Copied'); };
function retry(msgId, mod) {
  if (run) return; const { conv, m } = findMsg(msgId); if (!m) return;
  m.q ??= conv.messages[conv.messages.indexOf(m) - 1]?.text || conv.title;
  m.mod = mod; turn = pin = true; stream(conv, m, S.pageState === 'error');
}
A['chat-retry'] = el => retry(el.dataset.msg, null);
/** Continue a stopped answer: a new turn "Continue"; the assistant reads what was written (it stays in the history). */
A['chat-continue'] = el => { const { conv, m } = findMsg(el.dataset.msg); if (conv && m && !run) ask(conv, 'Continue'); };
A['chat-unscope'] = el => { const { conv } = findMsg(el.dataset.msg); if (!conv || run) return; conv.scope = []; conv.space = null; retry(el.dataset.msg, null); };

/* ═══════════════ Living answers ═══════════════
   An answer remembers when it was written (m.at; a seeded one, its conversation's time until the conversation moves on). A source
   it cites that got a newer version afterwards (doc.updated later) or was archived makes it out of date: the thread says which, and
   the sidebar's Recent list marks the conversation (⟳). Update answer asks the same question again (retry) on today's documents; the earlier
   answer stays one step back (‹ 1/2 ›), so nothing is lost and the two can be compared. */
/** Before a conversation's time moves on, give its seeded answers that time, so they keep their own age. */
function stampAnswers(conv) { conv.messages.forEach(x => { if (x.role === 'assistant') x.at ??= conv.at; }); }
/** Readable sources of an answer that changed after it was written. */
function changedSources(conv, m) {
  if (m.role !== 'assistant' || (m.state || 'done') !== 'done' || !m.citations?.length) return [];
  const at = m.at || conv.at;
  return [...new Set(m.citations.map(c => c.item))].map(docById).filter(d => d && canDoc(d) && (d.archived || d.updated > at));
}
/** A conversation's answers (latest version shown) whose sources changed since. */
const outdatedAnswers = conv => conv.messages.filter(m => changedSources(conv, m).length && (m.vi ?? (m.variants?.length || 1) - 1) === (m.variants?.length || 1) - 1);
A['chat-refresh'] = el => {
  const { conv, m } = findMsg(el.dataset.msg); if (!conv || !m || run) return;
  m.refreshing = changedSources(conv, m).map(d => d.id);
  stampAnswers(conv); conv.at = Date.now();
  retry(m.id, null);
};
/** Above an answer: which source changed and Update answer; on an earlier version, a way back to the latest. After an update:
    what it was updated from, and the previous answer one click away. */
function freshnessHtml(conv, m) {
  const last = (m.variants?.length || 1) - 1, vi = m.vi ?? last;
  const changed = changedSources(conv, m);
  if (vi < last) return changed.length ? `<div class="chat-outdated chat-outdated--old">${ic('history', 'i-sm')}<span class="chat-outdated__text">An earlier answer, written before its sources changed.</span>${btn('Latest answer', { v: 'ghost', size: 'sm', act: 'chat-variant', data: { msg: m.id, d: last - vi } })}</div>` : '';
  if (changed.length) {
    const d = changed[0];
    const what = changed.length > 1 ? `<span>${esc(`${changed.length} sources changed since this answer`)}</span>`
      : `<b translate="no">${esc(docTitle(d))}</b> <span>${esc(d.archived ? 'was archived since this answer' : 'has a newer version')}</span>${d.archived ? '' : `<span class="res-dot" aria-hidden="true">·</span><span>${esc(rel(d.updated))}</span>`}`;
    return `<div class="chat-outdated" role="status">${ic('retry', 'i-sm')}<span class="chat-outdated__text">${what}</span>${btn('Update answer', { v: 'secondary', size: 'sm', act: 'chat-refresh', data: { msg: m.id } })}</div>`;
  }
  if (m.refreshed?.length && vi > 0) {
    const d = docById(m.refreshed[0]);
    return `<p class="chat-hint chat-hint--ok">${ic('check', 'i-xs')}<span>Updated from the latest version of</span> <b translate="no">${esc(d ? docTitle(d) : '')}</b>${btn('Previous answer', { v: 'link', size: 'sm', act: 'chat-variant', data: { msg: m.id, d: -1 } })}</p>`;
  }
  return '';
}
/** One Copy: the answer as formatted text, with Markdown as the plain-text flavour (pastes well in docs and in chat tools). */
A['chat-copy'] = async el => {
  const { m } = findMsg(el.dataset.msg); if (!m) return;
  const vis = visCites(m), visN = new Set(vis.map(c => c.n));
  const mdText = String(m.text || '').replace(/\s?\[(\d+)\]/g, (x, n) => visN.has(+n) ? x : '');
  try {
    const html = md(mdText, { cite: n => visN.has(n) ? `<sup>[${n}]</sup>` : '' });
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([mdText], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
    toast('Copied');
  } catch { copyText(mdText, 'Copied'); }
};
A['chat-variant'] = el => { const { m } = findMsg(el.dataset.msg); if (!m?.variants || run) return; m.vi = Math.max(0, Math.min(m.variants.length - 1, (m.vi ?? m.variants.length - 1) + +el.dataset.d)); Object.assign(m, clone(m.variants[m.vi])); refresh(); };
A['chat-steps'] = el => { const u = cui(); u.open[el.dataset.msg] = !u.open[el.dataset.msg]; refresh(); };

/** Shared entry point: start a new conversation with question q, optionally scoped to a collection or a space (its knowledge), with one resource (doc) or several (docs, comma list) attached as references. Empty q opens New chat's composer with that scope chosen and those documents attached ("Ask about this document" from anywhere lands here). A visitor signs in before a question is sent. */
A['chat-ask'] = el => {
  const ds = { ...(el?.dataset || {}) };
  if (ds.q?.trim()) requireMember('ask', () => askWith(ds)); else askWith(ds);
};
function askWith({ q = '', kb, space, doc, docs }) {
  const sp = space && hasModule('spaces') ? spaceById(space) : null;
  const spKbs = readableKbsOf(sp);
  const scope = kb && canReadKb(kbById(kb)) ? [kb] : spKbs;
  const spaceId = sp && spKbs.length ? sp.id : null;
  const refs = [...new Set([doc, ...String(docs || '').split(',')].filter(Boolean))].map(docById).filter(d => d && canDoc(d)).slice(0, 10);
  if (!q.trim()) {
    const c = Object.assign(composer('new'), { scope, space: spaceId });
    refs.forEach(d => { if (c.files.length < 5 && !c.files.some(f => f.doc === d.id)) c.files.push({ name: d.name, type: d.type, kind: 'ref', doc: d.id, ready: true }); });
    A['chat-new']();
    return;
  }
  if (run) run.stop = true;
  start(q.trim(), { scope, space: spaceId, files: refs.map(d => ({ name: d.name, type: d.type, kind: 'ref', doc: d.id })) });
}

/* Edit a question → replaces the answer below it */
A['chat-edit'] = el => {
  if (run) return; const { m } = findMsg(el.dataset.msg); if (!m) return;
  const u = cui(); u.edit = m.id; u.editText = m.text; refresh();
  requestAnimationFrame(() => { const t = $('#chat-edit-in'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
};
A['chat-edit-cancel'] = () => { cui().edit = null; refresh(); focusComposer(); };
A['chat-edit-save'] = () => {
  const u = cui(); const { conv, m } = findMsg(u.edit); const t = (u.editText || '').trim(); if (!m || !t) return;
  const i = conv.messages.indexOf(m); const later = conv.messages.length - (i + 2);
  const resend = () => {
    m.text = t; u.edit = null;
    let am = conv.messages[i + 1];
    if (!am || am.role !== 'assistant') { am = { id: uid('m'), role: 'assistant' }; conv.messages.splice(i + 1, 0, am); }
    conv.messages.length = i + 2; am.q = t; am.text = ''; am.variants = null; am.vi = null; turn = pin = true; conv.at = Date.now();
    stream(conv, am, S.pageState === 'error');
  };
  if (later > 0) confirmAction({ title: 'Edit and resend?', icon: 'pencil', body: `The ${plural(later, 'later message')} in this conversation will be removed. Files the assistant made stay available.`, confirm: 'Edit and resend', delay: 0, onConfirm: resend });
  else resend();
};

/* Feedback */
const FB_REASONS = ['Not accurate', 'Missing information', 'Wrong source', 'Didn’t answer my question'];
function setFeedback(m, kind, reason = null) { m.feedback = kind; m.reason = reason; refresh(); if (kind) toast('Thanks — your feedback goes to the workspace admins'); }
A['chat-up'] = el => { const { m } = findMsg(el.dataset.msg); if (m) setFeedback(m, m.feedback === 'up' ? null : 'up'); };
MENUS['chat-down'] = el => {
  const { m } = findMsg(el.dataset.msg); if (!m) return [];
  const items = [{ section: 'What was wrong?' }, ...FB_REASONS.map(r => ({ label: r, checked: m.feedback === 'down' ? m.reason === r : undefined, run: () => setFeedback(m, 'down', r) })),
    { label: 'Something else…', icon: 'pencil', run: () => { S.ui.chatFb = { text: '', touched: false, busy: false }; openModal('chat-feedback', { msg: m.id }); } }];
  if (m.feedback === 'down') items.push({ sep: true }, { label: 'Remove feedback', icon: 'x', run: () => setFeedback(m, null) });
  return items;
};
/** A quiet "what this is about" row at the top of a dialog (the question, the conversation, the file). */
const ctxRow = (lead, title, meta = '') => `<div class="chat-ctx">${lead}<div class="grow"><div class="chat-ctx__title truncate" translate="no">${title}</div>${meta ? `<div class="t-xs muted truncate">${meta}</div>` : ''}</div></div>`;
const FB_MAX = 140;
M['chat-feedback'] = p => {
  const f = ui('chatFb', { text: '', touched: false, busy: false }), { m } = findMsg(p.msg), dis = f.busy ? 'disabled' : '';
  const err = f.touched && !f.text.trim() ? 'Add a short note so the admins know what to fix.' : '';
  return { size: 'sm', icon: 'thumbs-down', title: 'Send feedback', desc: 'Workspace admins see it with this answer and use it to fix the knowledge.',
    body: (m?.q ? ctxRow(itemIcon('message', '', 'sm'), `“${esc(m.q)}”`, 'The question you asked') : '')
      + field({ id: 'chat-fb-text', label: 'What was wrong?', error: err, counter: `<span class="counter">${f.text.length}/${FB_MAX}</span>`,
        control: textarea({ id: 'chat-fb-text', bind: 'chatFb.text', value: f.text, rows: 3, placeholder: 'e.g. It cites last year’s version of the policy', invalid: !!err, attrs: `maxlength="${FB_MAX}" data-live data-autofocus data-enter="chat-fb-send" ${dis}` }) }),
    foot: btn('Cancel', { v: 'ghost', act: 'close-modal', disabled: f.busy }) + btn('Send feedback', { v: 'primary', icon: 'send', act: 'chat-fb-send', loading: f.busy }) };
};
A['chat-fb-send'] = async () => {
  const f = ui('chatFb'), p = S.modal.props; if (f.busy) return;
  f.touched = true;
  if (!f.text.trim()) { refreshLayer(); $('#chat-fb-text')?.focus(); return; }
  f.busy = true; p.guard = true; refreshLayer(); await sleep(600);
  const { m } = findMsg(p.msg); closeModal(); if (m) setFeedback(m, 'down', f.text.trim().slice(0, FB_MAX));
};

/* Answer: more menu (rewrite, download) */
function wrap(line, w = 90) { const out = []; let cur = ''; String(line).split(/\s+/).forEach(word => { if ((cur + ' ' + word).trim().length > w) { if (cur) out.push(cur); cur = word; } else cur = (cur + ' ' + word).trim(); }); if (cur) out.push(cur); return out.length ? out : ['']; }
function downloadAnswer(conv, m, format) {
  const vis = visCites(m); const visN = new Set(vis.map(c => c.n));
  const srcLines = vis.map(c => { const d = docById(c.item), where = X.cite.where(c); return `[${c.n}] ${d.name}${where ? `, ${where}` : ''}`; });
  if (format === 'word') {
    const html = md(m.text, { cite: n => visN.has(n) ? `<sup>[${n}]</sup>` : '' }) + (vis.length ? `<h3>Sources</h3><ol>${vis.map(c => { const d = docById(c.item), where = X.cite.where(c); return `<li>${esc(d.name)}${where ? `, ${esc(where)}` : ''} — “${esc(c.quote)}”</li>`; }).join('')}</ol>` : '');
    return saveWord(withExt(conv.title, '.doc'), conv.title, html);
  }
  const body = String(m.text || '').replace(/\*\*|\*/g, '').split('\n').filter(l => !/^\s*\|[\s|:-]+\|?\s*$/.test(l)).map(l => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').replace(/\|/g, ' | ').replace(/^\s*- /, '• '));
  savePdf(withExt(conv.title, '.pdf'), conv.title, [...body.flatMap(l => wrap(l)), ...(srcLines.length ? ['', 'Sources', ...srcLines.flatMap(l => wrap(l))] : [])]);
}
/* An answer reaches a space only through this explicit step (features/space-discussions.js); the conversation stays private. */
MENUS['chat-ans-more'] = el => {
  const { conv, m } = findMsg(el.dataset.msg); if (!m) return [];
  const busy = !!run, again = (label, icon, mod) => ({ label, icon, disabled: busy, run: () => retry(m.id, mod) });
  const share = X.canShareToSpace?.(conv, m) ? [{ sep: true }, { label: `Share to ${spaceById(conv.space).name}`, icon: 'share', disabled: busy, run: () => X.spaceShareAnswer(conv, m) }] : [];
  return [{ section: 'Rewrite' }, again('More detail', 'list', 'detail'), again('Shorter', 'sliders', 'shorter'),
    conv.scope?.length && { label: `Ask again in ${allLabel().replace(/^All/, 'all')}`, icon: 'layers', disabled: busy, run: () => A['chat-unscope']({ dataset: { msg: m.id } }) },
    { sep: true }, { section: 'Download' },
    { label: 'Word document', icon: 'download', meta: '.doc', run: () => downloadAnswer(conv, m, 'word') },
    { label: 'PDF', icon: 'download', meta: '.pdf', run: () => downloadAnswer(conv, m, 'pdf') }, ...share].filter(Boolean);
};
A['chat-request'] = el => {
  if (A['kb-request']) return A['kb-request'](el);
  const kb = el.dataset.kb;
  if (D.requests.some(r => r.user === me().id && r.kb === kb && r.status === 'pending')) { toast('Access already requested', { tone: 'accent' }); return; }
  D.requests.push({ id: uid('req'), user: me().id, kb, role: 'viewer', note: '', at: Date.now(), status: 'pending' });
  toast('Access requested'); refresh();
};

/* Thread ⋯: the conversation menu of the sidebar's Recent rows and project pages (conversations.js), minus Rename — the title renames itself */
MENUS['chat-more'] = el => X.conversations?.menu(convById(el.dataset.id), { rename: false }) || [];

/* ═══════════════ Share ═══════════════
   Sharing a conversation is a share of the LIVE conversation (features/shares.js; backend workspaces/{w}/shares/{s} with
   target …/conversations/{c}): whoever it resolves for reads it as it grows, read-only, at /chat/:id (sharedThread). Its
   audience is everyone in the workspace or the people chosen. The dialog edits your one live share: changing who can open
   it revokes the old link and makes a new one (a share's audience is fixed); Stop sharing revokes it. Revoking is final, so
   there is no Undo — sharing again makes a new link. The dialog edits a draft: Cancel discards it. */
const liveShare = conv => (conv ? X.shares?.liveFor({ type: 'conversation', id: conv.id }) : null);
const memberName = id => D.members.find(x => x.id === id)?.name || 'Someone';
function namesList(ids) { const n = ids.map(memberName); return n.length <= 2 ? n.join(' and ') : `${n[0]}, ${n[1]} and ${n.length - 2} more`; }
function shareSummary(conv) { const s = liveShare(conv); return !s ? '' : s.audience === 'people' ? `Shared with ${namesList(s.recipients)}` : `Anyone in ${curWs().name} can open it`; }
const sameAudience = (s, d) => !!s && s.audience === d.who && (d.who !== 'people' || (s.recipients.length === d.people.length && s.recipients.every(id => d.people.includes(id))));
A['chat-share'] = el => { const conv = convById(el.dataset.id), s = liveShare(conv); if (!conv) return; S.ui.chatShare = { id: conv.id, who: s?.audience || 'workspace', people: [...(s?.recipients || [])], q: '', touched: false }; openModal('chat-share'); };
function shareMatches(s) {
  const q = s.q.trim().toLowerCase(); if (!q) return [];
  return (D.members || []).filter(x => x.id !== me().id && x.email !== me().email && x.status !== 'deactivated' && !s.people.includes(x.id) && (x.name.toLowerCase().includes(q) || x.email.toLowerCase().includes(q))).slice(0, 5);
}
M['chat-share'] = () => {
  const s = ui('chatShare'), conv = convById(s.id), ws = curWs(); if (!conv) return { title: 'Share conversation', body: '' };
  const asked = conv.messages.filter(m => m.role === 'user').length;
  const err = s.who === 'people' && s.touched && !s.people.length ? 'Add at least one person.' : '';
  const matches = shareMatches(s);
  const chips = s.people.map(id => `<span class="chat-share__chip">${avatar(memberName(id), 'xs')}<span class="truncate">${esc(memberName(id))}</span><button type="button" class="chat-share__x" data-act="chat-share-remove" data-id="${esc(id)}" aria-label="Remove ${esc(memberName(id))}">${ic('x', 'i-xs')}</button></span>`).join('');
  const people = s.who !== 'people' ? '' : `<div class="field"><label class="label" for="chat-share-q">People</label>
    <div class="${cx('chat-share__box', err && 'is-invalid')}">${chips}<input id="chat-share-q" class="chat-share__input" type="text" value="${esc(s.q)}" placeholder="${s.people.length ? 'Add another person' : 'Search people by name or email'}" data-bind="chatShare.q" data-live data-enter="chat-share-enter" autocomplete="off" role="combobox" aria-expanded="${!!matches.length}" aria-controls="chat-share-opts" ${err ? 'aria-invalid="true" aria-describedby="chat-share-q-err"' : ''}></div>
    ${matches.length ? `<div class="chat-share__opts" id="chat-share-opts" role="listbox" aria-label="People">${matches.map(x => `<button type="button" class="chat-share__opt" role="option" data-act="chat-share-add" data-id="${esc(x.id)}">${avatar(x.name, 'sm')}<span class="grow"><span class="chat-share__name">${esc(x.name)}</span><span class="t-xs muted truncate">${esc(x.email)}</span></span></button>`).join('')}</div>` : s.q.trim() ? `<div class="description">No one in ${esc(ws.name)} matches “${esc(s.q.trim())}”.</div>` : ''}
    ${err ? `<div class="field-error" id="chat-share-q-err" role="alert">${ic('alert-circle')}<span>${esc(err)}</span></div>` : ''}</div>`;
  const share = liveShare(conv), changed = !sameAudience(share, s);
  const status = share ? `<div class="chat-share__status">${ic(share.audience === 'people' ? 'users' : 'building', 'i-sm')}<span class="grow">${esc(shareSummary(conv))}</span><span class="t-xs muted none">${esc(rel(share.at))}</span></div>` : '';
  const link = share ? `<div class="field"><label class="label" for="chat-share-link">Link</label><div class="input-group input-group--suffix">${input({ id: 'chat-share-link', value: X.shares.url(share), attrs: 'readonly', cls: 'mono' })}<span class="input-group__suffix">${iconBtn('copy', 'Copy link', { size: 'sm', act: 'copy', data: { text: X.shares.url(share), msg: 'Link copied' } })}</span></div>${changed ? '<div class="description">Saving makes a new link. This one stops opening.</div>' : ''}</div>` : '';
  return { title: 'Share conversation', icon: 'share',
    desc: 'They read it as it grows, without replying. Answers and sources they can’t open stay hidden.',
    body: ctxRow(itemIcon('message', '', 'sm'), esc(conv.title), `${plural(asked, 'question')} · Updated ${rel(conv.at).toLowerCase()}`) + status
      + `<div class="field"><span class="label">Who can open it</span>${choiceGroup({ name: 'chat-share-who', value: s.who, act: 'chat-share-who', options: [['workspace', `Anyone in ${ws.name}`, 'Everyone who can sign in to this workspace.', 'building'], ['people', 'Only people you choose', 'Only the people you add below.', 'lock']] })}</div>`
      + people + link,
    footStart: share ? btn('Stop sharing', { v: 'danger-soft', act: 'chat-share-stop' }) : '',
    foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn(!share ? 'Share' : changed ? 'Update sharing' : 'Copy link', { v: 'primary', icon: !share || changed ? 'share' : 'copy', act: 'chat-share-save' }) };
};
A['chat-share-who'] = el => { const s = ui('chatShare'); s.who = el.dataset.value; s.touched = false; refreshLayer(); if (s.who === 'people') requestAnimationFrame(() => $('#chat-share-q')?.focus()); };
A['chat-share-add'] = el => { const s = ui('chatShare'); if (!s.people.includes(el.dataset.id)) s.people.push(el.dataset.id); s.q = ''; refreshLayer(); requestAnimationFrame(() => $('#chat-share-q')?.focus()); };
A['chat-share-enter'] = () => { const m = shareMatches(ui('chatShare'))[0]; if (m) A['chat-share-add']({ dataset: { id: m.id } }); else A['chat-share-save'](); };
A['chat-share-remove'] = el => { const s = ui('chatShare'); s.people = s.people.filter(id => id !== el.dataset.id); refreshLayer(); $('#chat-share-q')?.focus(); };
A['chat-share-save'] = async () => {
  const s = ui('chatShare'), conv = convById(s.id); if (!conv) return closeModal();
  if (s.who === 'people' && !s.people.length) { s.touched = true; refreshLayer(); $('#chat-share-q')?.focus(); return; }
  const prev = liveShare(conv);
  if (sameAudience(prev, s)) { if (await copyText(X.shares.url(prev), 'Link copied')) closeModal(); return; }
  X.shares.revoke(prev);
  const { share } = X.shares.create({ kind: 'share', target: { type: 'conversation', id: conv.id }, audience: s.who, recipients: s.who === 'people' ? [...s.people] : [] });
  closeModal(); refresh();
  const msg = prev ? 'Sharing updated. The new link is copied; the old one no longer opens.' : s.who === 'people' ? `Shared with ${namesList(s.people)}. Link copied.` : `Shared with everyone in ${curWs().name}. Link copied.`;
  await copyText(X.shares.url(share), msg);
};
A['chat-share-stop'] = () => {
  const conv = convById(ui('chatShare').id), share = liveShare(conv); if (!share) return;
  X.shares.revoke(share); closeModal(); refresh();
  toast('Stopped sharing. The link no longer opens.');
};

/* A conversation shared with you (read-only, live): what the owner asked and what the assistant answered, re-filtered for
   you on every read — an answer built only from knowledge you can't open is withheld, sources you can't open are dropped.
   No composer, feedback, retry, next steps or files (files are shared on their own); only the owner continues it. */
function sharedAnswer(m) {
  const all = m.citations || [], vis = visCites(m);
  if (all.length && !vis.length) return `<p class="chat-hint">${ic('lock', 'i-xs')}<span>This answer uses knowledge you can’t open, so it isn’t shown.</span></p>`;
  if (!m.text) return '';
  const ctx = { cite: (n, k) => citeChip(m, vis, n, k) };
  return `<div class="chat-answer">${md(answerText(m), ctx)}</div>`
    + (vis.length < all.length ? `<p class="chat-hint">${ic('lock', 'i-xs')}<span>Some sources are hidden because you can’t open them.</span></p>` : '')
    + (vis.length ? sourcesHtml(m, vis) : '');
}
function sharedThread(conv) {
  ensureSeed(conv);
  const share = X.shares.sharedWithMe(conv.id);
  crumbs([{ label: conv.title }]);
  pageHeader({ title: conv.title, meta: `Shared by ${memberName(conv.owner)} · ${rel(share.at)}` });
  const turns = conv.messages.filter(m => m.role === 'user' || (m.state || 'done') === 'done').map(m => m.role === 'user'
    ? `<div class="chat-msg chat-msg--user"><div class="chat-user"><div class="chat-bubble">${esc(m.text)}</div></div></div>`
    : `<div class="chat-msg chat-msg--ai">${sharedAnswer(m)}</div>`).join('');
  return `<div class="split chat-split"><div class="split__main chat-main">
    <div class="chat-scroll" id="chat-scroll" data-keep-scroll>${gate({ ok: () => `<div class="chat-thread">${turns}</div>`, loading: threadSkel })}</div>
    <div class="chat-dock"><div class="chat-dock__inner"><p class="chat-hint chat-hint--readonly">${ic('lock', 'i-xs')}<span>${esc(`Read-only. Only ${memberName(conv.owner)} can continue this conversation.`)}</span></p></div></div>
  </div></div>`;
}

/* ═══════════════ Escape: edit → file editing → panel ═══════════════ */
const prevEsc = A['esc-page'];
A['esc-page'] = () => {
  if (S.cur?.r.page === 'chatThread') {
    const u = cui();
    if (u.edit) { A['chat-edit-cancel'](); return true; }
    if (u.panel) { A['chat-panel-close'](); return true; }
  }
  return prevEsc?.() || false;
};

/* ═══════════════ Product tour: New chat and the sidebar ═══════════════
   A short, modal walk through New chat and the sidebar, by choice only: Getting started's "Take the tour" and the account menu
   (Help › Product tour); it opens New chat and waits until it has finished loading. The page is dimmed
   around a spotlight on the step's target and is inert while the tour runs: no clicks, no shortcuts (⌘K), no menus.
   Escape and Skip tour end it; Back / Next / Done move. Steps are resolved whenever the card is painted, so one whose
   target isn't on screen is skipped, and the ring and card follow their target when the page scrolls, resizes or changes.
   The card sits next to its target, never over it (right of a sidebar item, below or above main content); on phones it
   is a bottom sheet with the target scrolled above it. Focus moves to the card only when the step changes.
   The layout rules are the web client's `components/shell/tourLayout.ts`. */
const touch = () => matchMedia('(hover: none)').matches;
const TOUR = [
  { id: 'ask', sel: '#chat-ask', title: 'Ask anything', body: () => `Answers come only from documents you can read in ${curWs().name}, with their sources. Attach files or choose what to search; the suggestions are questions people in your role ask.` },
  { id: 'start', sel: '.onb-start:not(.onb-start--done)', title: 'What to do first', body: () => 'Three first steps, each with its button. They tick themselves off as you do them.' },
  { id: 'knowledge', sel: '#nav-knowledge', title: 'Knowledge', body: () => 'Everything the workspace holds, by domain, work, document type and audience. A topic opens its documents.' },
  { id: 'chat', sel: '#nav-chat', title: 'New chat', body: () => 'Come back here any time to start a conversation. Your conversations are listed under Recent, lower in the sidebar.' },
  { id: 'search', sel: '#side-search, #topbar-search', title: 'Find anything', body: () => touch() ? 'Search conversations, documents and pages.' : 'Search conversations, documents and pages, or press ⌘K.' },
];
const TOUR_SHEET = 680, TOUR_GAP = 12, TOUR_EDGE = 12, TOUR_PAD = 6;
let tourAt = null;      // the step on screen (its id), or null when the tour isn't running
let tourWait = 0;       // timer while the tour waits for New chat to finish loading
let tourBack = null;    // where focus was before the tour: Skip returns it there
let tourObs = null, tourTarget = null, tourRaf = 0, tourReveal = false, tourMoving = 0;
/** The first on-screen element a step points at (phones show some controls in other places, or not at all). */
function tourEl(sel) {
  const fr = $('#frame').getBoundingClientRect();
  return $$(sel, $('#app')).find(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > fr.left + 4 && r.left < fr.right - 4; }) || null;
}
/** The steps on screen right now, in tour order. */
const tourShown = () => TOUR.filter(s => tourEl(s.sel)).map(s => s.id);
const canvasReady = () => S.cur?.r.page === 'chats' && !S.navLoading && S.pageState !== 'loading' && !!$('#chat-ask');
/** The step to show: the current one, or when its target went away the next one on screen (else the last one before it). */
function tourResolve(shown, id) {
  if (shown.includes(id)) return id;
  const at = TOUR.findIndex(s => s.id === id);
  return shown.find(x => TOUR.findIndex(s => s.id === x) > at) || shown[shown.length - 1] || null;
}
/** Where the card goes. A sidebar target: beside it (right, then left), else below or above. A main-content target: below,
    then above, then right, then left — never over the sidebar while below or above fits. Never over the target while any
    spot fits in view, otherwise the in-view spot that covers the least of it. */
function tourPlace(t, w, h, v, sidebar) {
  const clampX = x => Math.max(v.left + TOUR_EDGE, Math.min(v.right - TOUR_EDGE - w, x)), clampY = y => Math.max(v.top + TOUR_EDGE, Math.min(v.bottom - TOUR_EDGE - h, y));
  const midX = (t.left + t.right - w) / 2, midY = (t.top + t.bottom - h) / 2;
  const right = [t.right + TOUR_GAP, clampY(midY)], left = [t.left - TOUR_GAP - w, clampY(midY)], below = [clampX(midX), t.bottom + TOUR_GAP], above = [clampX(midX), t.top - TOUR_GAP - h];
  const spots = sidebar ? [right, left, below, above] : [below, above, right, left];
  const fits = ([x, y]) => x >= v.left + TOUR_EDGE && y >= v.top + TOUR_EDGE && x + w <= v.right - TOUR_EDGE && y + h <= v.bottom - TOUR_EDGE;
  const fit = spots.find(fits); if (fit) return fit;
  const covered = ([x, y]) => Math.max(0, Math.min(x + w, t.right) - Math.max(x, t.left)) * Math.max(0, Math.min(y + h, t.bottom) - Math.max(y, t.top));
  return spots.map(([x, y]) => [clampX(x), clampY(y)]).reduce((a, b) => (covered(b) < covered(a) ? b : a));
}
/** How far to scroll so the target sits inside top…bottom: 0 when it already does, centred when it fits, else top-aligned. */
function tourRevealBy(t, top, bottom) {
  if (t.top >= top && t.bottom <= bottom) return 0;
  const h = t.bottom - t.top, room = bottom - top;
  return h > room ? t.top - top : t.top - (top + (room - h) / 2);
}
/** The scrim's clip path: the whole w×h area minus a rounded hole over the target box (even-odd), so only the target shows
    through the dim and blur. Same command structure every time, so the hole can glide between steps. */
function tourHole(t, radius, w, h) {
  const r = Math.max(0, Math.min(radius, (t.right - t.left) / 2, (t.bottom - t.top) / 2)), n = v => Math.round(v * 10) / 10;
  const [L, T, R, B] = [t.left, t.top, t.right, t.bottom].map(n);
  return `path(evenodd, "M0 0H${n(w)}V${n(h)}H0Z M${n(L + r)} ${T}H${n(R - r)}A${n(r)} ${n(r)} 0 0 1 ${R} ${n(T + r)}V${n(B - r)}A${n(r)} ${n(r)} 0 0 1 ${n(R - r)} ${B}H${n(L + r)}A${n(r)} ${n(r)} 0 0 1 ${L} ${n(B - r)}V${n(T + r)}A${n(r)} ${n(r)} 0 0 1 ${n(L + r)} ${T}Z")`;
}
const tourOnScroll = () => tourSchedule(false);
/* Layout changes the observers can't see: the window, and sections rising in (transforms) or animating open. */
const tourOnLayout = () => tourSchedule(true);
const TOUR_LAYOUT_EVENTS = ['animationend', 'transitionend'];
function tourSchedule(reveal) {
  tourReveal ||= reveal;
  if (tourAt == null || tourRaf) return;
  tourRaf = requestAnimationFrame(() => { tourRaf = 0; const r = tourReveal; tourReveal = false; tourPaint({ reveal: r }); });
}
/** The hidden, inert page: a dark scrim with a spotlight hole that takes every pointer, wheel and touch (the page doesn't
    scroll while the tour runs; only the tour scrolls a target into view), the ring and the card. */
function tourMount() {
  $('#frame').insertAdjacentHTML('beforeend', '<div class="tour-scrim" id="tour-scrim"></div><div class="chat-tour-ring" id="chat-tour-ring" aria-hidden="true"></div><div class="chat-tour" id="chat-tour" role="dialog" aria-modal="true" aria-labelledby="chat-tour-title" aria-describedby="chat-tour-body"></div>');
  const scrim = $('#tour-scrim'), stop = e => e.preventDefault();
  ['wheel', 'touchmove', 'mousedown'].forEach(t => scrim.addEventListener(t, stop, { passive: false }));
  $('#chat-tour').addEventListener('wheel', stop, { passive: false });
  $('#app').inert = true;
  tourObs = { ro: new ResizeObserver(tourOnLayout), mo: new MutationObserver(tourOnLayout) };
  tourObs.mo.observe($('#app'), { childList: true, subtree: true });
  document.addEventListener('scroll', tourOnScroll, true);
  TOUR_LAYOUT_EVENTS.forEach(t => $('#app').addEventListener(t, tourOnLayout));
  window.addEventListener('resize', tourOnLayout);
}
function tourUnmount() {
  cancelAnimationFrame(tourRaf); tourRaf = 0; tourReveal = false; clearTimeout(tourMoving);
  tourObs?.ro.disconnect(); tourObs?.mo.disconnect(); tourObs = null; tourTarget = null;
  document.removeEventListener('scroll', tourOnScroll, true);
  TOUR_LAYOUT_EVENTS.forEach(t => $('#app').removeEventListener(t, tourOnLayout));
  window.removeEventListener('resize', tourOnLayout);
  ['#tour-scrim', '#chat-tour-ring', '#chat-tour'].forEach(s => $(s)?.remove());
  $('#app').inert = false;
}
/** Ring the step's target and place the card. `step`: the step just changed (bring the target into view, focus the card);
    `reveal`: the layout changed (bring it back into view if it left). A plain repaint never moves focus. */
function tourPaint({ step = false, reveal = false } = {}) {
  if (tourAt == null) return;
  if (S.cur?.r.page !== 'chats') { tourEnd(false); return; }
  const shown = tourShown(), id = tourResolve(shown, tourAt);
  if (!id) { tourEnd(false); return; }
  if (id !== tourAt) { tourAt = id; step = true; }
  const st = TOUR.find(s => s.id === id), i = shown.indexOf(id), n = shown.length, last = i === n - 1;
  const card = $('#chat-tour'), ring = $('#chat-tour-ring'), frame = $('#frame'), fr = frame.getBoundingClientRect(), sheet = fr.width < TOUR_SHEET;
  const sig = `${id}:${i}:${n}`;
  if (card.dataset.sig !== sig) {
    const had = card.contains(document.activeElement) ? document.activeElement.id : '';
    card.dataset.sig = sig;
    card.innerHTML = `<span class="chat-tour__step num">${esc(`Step ${i + 1} of ${n}`)}</span>
      <h3 class="chat-tour__title" id="chat-tour-title">${esc(st.title)}</h3><p class="chat-tour__body" id="chat-tour-body">${esc(st.body())}</p>
      <div class="chat-tour__foot">${btn('Skip tour', { v: 'ghost', size: 'sm', act: 'chat-tour-end', id: 'chat-tour-skip' })}<span class="grow"></span>${i ? btn('Back', { size: 'sm', act: 'chat-tour-step', data: { d: -1 }, id: 'chat-tour-back' }) : ''}${btn(last ? 'Done' : 'Next', { v: 'primary', size: 'sm', act: 'chat-tour-step', data: { d: 1 }, id: 'chat-tour-next' })}</div>`;
    // Same step, new count (a section appeared or went away): focus stays on the control it was on.
    if (had && !step) ($('#' + had) || $('#chat-tour-next'))?.focus({ preventScroll: true });
  }
  card.classList.toggle('chat-tour--sheet', sheet);
  const t = tourEl(st.sel), sc = $('#scroll');
  // The target, the card, the scroller and the page's content (anything above the target that grows moves it).
  if (t !== tourTarget) { tourObs.ro.disconnect(); [t, card, sc, sc?.firstElementChild].forEach(el => el && tourObs.ro.observe(el)); tourTarget = t; }
  if ((step || reveal) && sc?.contains(t)) {
    const sr = sc.getBoundingClientRect(), bottom = sheet ? fr.bottom - card.offsetHeight - 2 * TOUR_EDGE : sr.bottom;
    const d = tourRevealBy(t.getBoundingClientRect(), sr.top + 16, bottom - 16);
    if (Math.abs(d) > 1) sc.scrollTop += d;
  }
  const r = t.getBoundingClientRect();
  const box = { left: r.left - fr.left - TOUR_PAD, top: r.top - fr.top - TOUR_PAD, right: r.right - fr.left + TOUR_PAD, bottom: r.bottom - fr.top + TOUR_PAD };
  // The ring and the scrim's hole glide from step to step; following a scroll they stay glued to the target.
  const scrim = $('#tour-scrim');
  if (step && ring.style.width) { [ring, scrim].forEach(el => el.classList.add('is-moving')); clearTimeout(tourMoving); tourMoving = setTimeout(() => [ring, scrim].forEach(el => el?.classList.remove('is-moving')), 300); }
  Object.assign(ring.style, { left: box.left + 'px', top: box.top + 'px', width: box.right - box.left + 'px', height: box.bottom - box.top + 'px' });
  scrim.style.clipPath = tourHole(box, parseFloat(getComputedStyle(ring).borderTopLeftRadius) || 0, fr.width, fr.height);
  if (sheet) { card.style.left = ''; card.style.top = ''; }
  else {
    const [x, y] = tourPlace(box, card.offsetWidth, card.offsetHeight, { left: 0, top: 0, right: fr.width, bottom: fr.height }, !!t.closest('.sidebar'));
    card.style.left = x + 'px'; card.style.top = y + 'px';
  }
  if (step) $('#chat-tour-next')?.focus({ preventScroll: true });
}
/** Ends the tour. Done focuses the composer with one closing line; otherwise focus goes back where it was (the composer when
    that's gone). */
function tourEnd(done) {
  clearTimeout(tourWait); tourWait = 0;
  if (tourAt == null) return;
  tourAt = null; tourUnmount();
  const back = tourBack; tourBack = null;
  if (done) { A['onb-ask']?.(); toast('You’re all set. Ask your first question or open a document.'); }
  else ((back?.isConnected && back !== document.body) ? back : $('#chat-input'))?.focus({ preventScroll: true });
}
/** Opens New chat (closing whatever is open), waits until it has finished loading, then shows the first step on screen. */
X.startTour = () => {
  if (tourAt != null) return;
  clearTimeout(tourWait);
  tourBack = document.activeElement;
  const begin = (tries = 0) => {
    if (!canvasReady()) { tourWait = tries < 60 ? setTimeout(() => begin(tries + 1), 100) : 0; return; }
    tourWait = 0;
    const first = tourShown()[0]; if (!first) return;
    tourAt = first; tourMount(); tourPaint({ step: true });
  };
  tourWait = setTimeout(begin, 50);
  Object.assign(S, { menu: null, palette: null, popover: null, drawer: null, modal: null, navOpen: false });
  renderLayer();
  if (S.cur?.r.page !== 'chats') go('/chat'); else refresh();
};
A['chat-tour-step'] = el => {
  const shown = tourShown(), next = shown[shown.indexOf(tourAt) + +el.dataset.d];
  if (!next) { if (+el.dataset.d > 0) tourEnd(true); return; }
  tourAt = next; tourPaint({ step: true });
};
A['chat-tour-end'] = () => tourEnd(false);
/* The page is inert while the tour runs: Escape ends it, Tab stays in the card, nothing scrolls the page and no shortcut
   reaches it. */
window.addEventListener('keydown', e => {
  if (tourAt == null) return;
  const card = $('#chat-tour');
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); tourEnd(false); return; }
  if (e.key === 'Tab') {
    e.preventDefault(); e.stopImmediatePropagation();
    const f = $$('button:not([disabled])', card), i = f.indexOf(document.activeElement);
    f[i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    return;
  }
  // Space still presses the focused button.
  if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key) || (e.key === ' ' && !e.target.closest?.('button'))) {
    e.preventDefault(); e.stopImmediatePropagation();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || !card?.contains(e.target)) {
    e.stopImmediatePropagation();
    if ((e.metaKey || e.ctrlKey) && ['k', 'o', '\\'].includes(e.key?.toLowerCase())) e.preventDefault();
  }
}, true);

/* Internal API shared with chat-files.js and conversations.js */
X.chat = { findMsg, answer, flowOf, plain, makeTitle, cui, composer, composerKey, composerHtml, composerFiles, afterComposer, suggestions, changedSources, outdatedAnswers, canDoc, visCites, normFile, mineKb, isMine, paint, focusComposer, ensureSeed, lastLine, ask, CLAIMS,
  busy: () => !!run, streamingIn: id => run?.conv === id, stopIfIn: id => { if (run?.conv === id) run.stop = true; } };
})();

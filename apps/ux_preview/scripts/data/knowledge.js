'use strict';
/* Knowledge seeds: taxonomy, resource metadata (concepts, spaces, owner,
   verification, versions, summaries), the larger Finx catalog, the knowledge
   map's folder tree (D.folders, doc.folder), plus each persona's saved
   resources, recent reads and saved views.
   Loaded after mock.js and finx.js; uses the same seedWorkspace() scope.
   All Finx records are fictional demo data (see ws.demo). */

(() => {
  const T = d => NOW + d * DAY, P = (d, h = 0) => NOW - d * DAY - h * HOUR;
  const V = (by, atDaysAgo, dueInDays) => ({ state: 'verified', by, at: P(atDaysAgo), due: dueInDays == null ? null : T(dueInDays) });
  /** Merge metadata into existing documents: { id: {…fields} }. */
  const meta = map => Object.entries(map).forEach(([id, o]) => { const d = D.docs.find(x => x.id === id); if (d) Object.assign(d, o); });
  const views = () => Math.round(5 + rnd() * 400);
  /** The enterprise taxonomy (Knowledge Studio → Classification): one "Subject" scheme, two levels — areas (top concepts
      with a color and icon) and the concepts under them. rows = { id, name, parent?, icon?, color?, desc? }. */
  const subjectScheme = (desc, versions) => ({ id: 'subject', name: 'Subject', desc, purpose: 'classification', position: 1, minLabels: 0, maxLabels: 3,
    hasPrimary: true, maxDepth: 2, assignTop: false, sections: false, llm: 'always', auto: 0.85, review: 0.5, version: versions[0].v, versions, changes: [] });
  const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const subjects = rows => rows.map(({ id, name, parent, icon, color, desc }) => ({
    id, scheme: 'subject', notation: slug(name), pref: { en: name }, alt: [], hidden: [], definition: desc || '', scope: '', examples: [],
    ...(parent ? {} : { color, icon }), state: 'published', replacedBy: [], broader: parent ? [parent] : [], related: [], mappings: [],
  }));
  /** A document's Subject assignments: accepted, the first one primary (source 'human' when a person filed it). */
  const subj = (ids, source = 'llm') => [...new Set(ids)].map((id, i) => ({ id, state: 'accepted', primary: i === 0, source, ...(source === 'human' ? {} : { conf: Math.round((0.86 + (hashOf(id + i) % 12) / 100) * 100) / 100 }) }));
  /** Alternative labels (English) the assistant matches a concept by, plus the import history of the taxonomy. */
  const labels = (map, imports = []) => {
    D.concepts.filter(c => map[c.id]).forEach(c => { c.alt.push(...map[c.id].map(t => ['en', t])); });
    D.masterImports = imports;
  };
  /** Concept detail: definition (desc), scope note (scope), more alternative labels (alt), rules (when → implies this
      concept) and example documents (ids or titles, resolved once the catalog exists — call after the documents). */
  const taxonomy = map => Object.entries(map).forEach(([id, o]) => {
    const c = D.concepts.find(x => x.id === id); if (!c) return;
    const { examples, desc, scope, alt, rules } = o;
    if (desc) c.definition = desc;
    if (scope) c.scope = scope;
    if (alt) c.alt.push(...alt.map(t => ['en', t]));
    if (rules) (D.conceptRules ??= []).push(...rules.map((kb, i) => ({ id: `cr-${id}-${i + 1}`, when: { kb }, then: id, effect: 'implies', weight: 1 })));
    if (examples) c.examples = examples.map(n => D.docs.find(d => d.id === n || d.name === n)?.id).filter(Boolean);
  });
  /** A collection's usual concepts: prior rules ({ kb: [concept ids] }). */
  const priors = map => (D.conceptRules ??= []).push(...Object.entries(map).flatMap(([kb, ids]) => ids.map(then => ({ id: `cr-${kb}-${then}`, when: { kb }, then, effect: 'prior', weight: 0.3 }))));
  /** Knowledge map (Knowledge › Map): the folder tree of one root collection, in sibling order.
      rows = [id, parent, name, docs, opts?]: parent null = directly under the root; docs = ids or names (extension optional)
      of the documents the folder holds directly; opts = { desc, level } (level: a label from the workspace's map levels
      when the folder is a different kind than its depth says). Call after the documents exist. */
  const tree = (kb, rows) => {
    D.folders ??= [];
    const base = n => n.replace(/\.[^.]+$/, '');
    rows.forEach(([id, parent, name, docs, o = {}], order) => {
      D.folders.push({ id, kb, parent, name, order, ...o });
      docs.forEach(ref => D.docs.forEach(d => { if (d.kb === kb && (d.id === ref || d.name === ref || base(d.name) === ref)) d.folder = id; }));
    });
  };

  /* ═══════════════════════════ Northwind (Enterprise) ═══════════════════════════ */
  seedWorkspace('ws-northwind', () => {
    D.schemes = [subjectScheme('What a document is about: the business areas of Northwind and the subjects under them.', [{ v: 1, at: ago(120 * DAY), by: 'Minh Tran', note: 'First version', changes: 21 }])];
    D.concepts = subjects([
      { id: 'd-people', name: 'People', icon: 'users', color: '#b4467a', desc: 'Policies, benefits, travel and onboarding.' }, { id: 't-travel', name: 'Travel & expenses', parent: 'd-people' }, { id: 't-leave', name: 'Leave & benefits', parent: 'd-people' }, { id: 't-conduct', name: 'Workplace & conduct', parent: 'd-people' }, { id: 't-onboarding', name: 'Onboarding', parent: 'd-people' },
      { id: 'd-sales', name: 'Sales', icon: 'target', color: '#c2620f', desc: 'Pricing, playbooks, competitive notes and customer stories.' }, { id: 't-pricing', name: 'Pricing & discounts', parent: 'd-sales' }, { id: 't-compete', name: 'Competitive', parent: 'd-sales' }, { id: 't-stories', name: 'Customer stories', parent: 'd-sales' }, { id: 't-salesproc', name: 'Sales process', parent: 'd-sales' },
      { id: 'd-product', name: 'Product', icon: 'cpu', color: '#2f6fb5', desc: 'Product docs, APIs, releases and admin setup.' }, { id: 't-api', name: 'API & integrations', parent: 'd-product' }, { id: 't-releases', name: 'Releases', parent: 'd-product' }, { id: 't-admin', name: 'Admin & setup', parent: 'd-product' }, { id: 't-security', name: 'Security & compliance', parent: 'd-product' },
      { id: 'd-finance', name: 'Finance', icon: 'chart', color: '#0e7c66', desc: 'Approval limits, purchasing and expense claims.' }, { id: 't-approvals', name: 'Approvals', parent: 'd-finance' }, { id: 't-procure', name: 'Procurement', parent: 'd-finance' },
      { id: 'd-legal', name: 'Legal', icon: 'scale', color: '#6b4fbf', desc: 'Customer and vendor agreements.' }, { id: 't-custagr', name: 'Customer agreements', parent: 'd-legal' }, { id: 't-vendagr', name: 'Vendor agreements', parent: 'd-legal' },
      { id: 'd-eng', name: 'Engineering', icon: 'code', color: '#1f7a8c', desc: 'Runbooks, incidents and on-call.' }, { id: 't-incidents', name: 'Incidents & on-call', parent: 'd-eng' },
    ]);
    // Concepts were added by hand: no import yet, few labels (the Studio offers Import CSV).
    labels({
      't-travel': ['business trip', 'per diem', 'expense claim'], 't-leave': ['parental leave', 'vacation', 'benefits'],
      't-pricing': ['price list', 'discount'], 't-compete': ['battlecard', 'competitor'], 't-api': ['api', 'webhook', 'sdk'],
      't-releases': ['release notes', 'changelog'], 't-security': ['security whitepaper', 'retention'], 't-incidents': ['incident', 'on-call', 'runbook'],
    });
    const units = { 'kb-hr': 'People Ops', 'kb-sales': 'Sales Enablement', 'kb-product': 'Product', 'kb-fin': 'Finance', 'kb-legal': 'Legal', 'kb-eng': 'Engineering' };
    D.kbs.forEach(k => { if (units[k.id]) k.unit = units[k.id]; });
    D.docs.push(mkDoc('kb-sales', 'd-sales-dup', 'Enterprise Pricing Guide (copy).pdf', { source: 'src-sales', addedBy: 'Sales Enablement', updated: ago(40 * DAY) }));
    /* Concepts by name — the same rules a tagging step would apply to synced files. */
    const RULES = [
      [/travel|expense|per diem|relocation/i, 't-travel'], [/leave|benefit|holiday|wellbeing|stipend/i, 't-leave'], [/conduct|security policy|remote|performance|equipment/i, 't-conduct'], [/onboard|handbook|contractor/i, 't-onboarding'],
      [/pricing|discount|roi|proposal|procurement questionnaire/i, 't-pricing'], [/battlecard|competitive|win-loss|industry brief/i, 't-compete'], [/case study|reference list/i, 't-stories'], [/script|playbook|objection|territory|value selling|email sequences|trade show|partner|handoff|pitch|security faq|renewal/i, 't-salesproc'],
      [/api|integration|webhook|rate limits|error codes|sandbox|import/i, 't-api'], [/release|changelog|roadmap|migration/i, 't-releases'], [/sso|admin|roles|billing|notifications|reporting|search syntax|audit log|mobile|glossary|architecture/i, 't-admin'], [/retention|accessibility|uptime|sla|security/i, 't-security'],
      [/approval|reimburse/i, 't-approvals'], [/purchase|vendor onboarding/i, 't-procure'],
      [/vendor —|cloudhost|payroll/i, 't-vendagr'], [/agreement|order form|nda|addendum|sow|terms/i, 't-custagr'], [/on-call|incident|runbook/i, 't-incidents'],
    ];
    D.docs.forEach(d => {
      if (d.kb === 'kb-mine') return;
      const t = RULES.filter(([re]) => re.test(d.name)).map(([, id]) => id);
      if (t.length) d.concepts = subj([...new Set(t)].slice(0, 2));
      d.views = views();
      if (['kb-hr', 'kb-product'].includes(d.kb) && d.status === 'ready') d.verify = V(units[d.kb], 20 + Math.round(rnd() * 60), d.id === 'd-hr-conduct' ? -12 : 120 + Math.round(rnd() * 200));
      if (d.kb === 'kb-sales' && d.status === 'ready' && !/copy|win-loss|email sequences|trade show/i.test(d.name)) d.verify = V('Sales Enablement', 15 + Math.round(rnd() * 40), /pricing|discount/i.test(d.name) ? 75 : 160);
      if (d.kb === 'kb-fin') d.verify = V('Finance', 30, 150);
      if (d.kb === 'kb-legal') d.verify = V('Legal', 12 + Math.round(rnd() * 60));
    });
    D.docs.find(d => d.id === 'd-sales-dup').dupOf = 'd-sales-0';
    taxonomy({
      't-travel': { desc: 'Booking business trips, per diems and claiming expenses back.', alt: ['reimbursement', 'travel policy'] },
      't-leave': { desc: 'Time off of every kind and the benefits that come with working here.', alt: ['time off', 'pto'] },
      't-pricing': { desc: 'List prices, discount rules and who approves a deal below them.', alt: ['rate card', 'price book'] },
      't-api': { desc: 'Building on the product: REST API, webhooks, SDKs and integration guides.', alt: ['rest api', 'integration guide'] },
      't-incidents': { desc: 'Keeping the service up: on-call rotations, runbooks and what we learn from incidents.', alt: ['outage', 'postmortem'] },
    });
    meta({
      'd-hr-travel': { concepts: subj(['t-travel']), summary: 'How to plan business travel, what Northwind pays for (flights, hotels, per diem) and how to claim it back within 30 days.', version: 6, versions: [{ v: 6, at: ago(18 * DAY), by: 'People Ops', note: 'Per diem raised to USD 75 for international trips' }, { v: 5, at: ago(380 * DAY), by: 'People Ops', note: 'High-cost city list (Appendix B) added' }, { v: 4, at: ago(760 * DAY), by: 'People Ops', note: 'Booking moved to the travel tool' }], path: 'People Ops / Policies / Travel & Expense Policy', verify: V('People Ops', 18, 165) },
      'd-hr-handbook': { concepts: subj(['t-onboarding', 't-conduct']), summary: 'Everything about working at Northwind in one place: hours, leave, expenses and equipment, with links to the full policies.', version: 3 },
      'd-hr-parental': { concepts: subj(['t-leave']), summary: '20 weeks fully paid leave for primary caregivers and 6 weeks for secondary caregivers from January 1, 2026.', version: 2, versions: [{ v: 2, at: ago(3 * HOUR), by: 'People Ops', note: 'Changed at the source — not reprocessed yet' }, { v: 1, at: ago(400 * DAY), by: 'People Ops', note: '2024 guidelines' }] },
      'd-fin-approvals': { concepts: subj(['t-approvals']), summary: 'Who approves purchases and expense claims at each amount, from budget owner to CEO.' },
      'd-fin-reimb': { concepts: subj(['t-approvals']), summary: 'Q3 export of pending expense claims by employee, department and category.' },
      'd-prod-3': { summary: 'Create, list and cancel orders through the REST API, with the order object and its error responses.' },
      'd-prod-4': { summary: 'Get notified when orders are placed, paid or cancelled; verify signatures and handle retries.' },
      'd-prod-5': { summary: 'How long order records, audit logs and backups are kept, and how customer data deletion works.' },
      'd-prod-6': { summary: 'Connect Okta, Entra ID or Google Workspace so people sign in with SSO, then enforce it.' },
      'd-prod-9': { summary: 'Sync customers, orders and invoices with SAP S/4HANA every 15 minutes.' },
      'd-prod-11': { summary: 'Requests per minute for each plan and what to do when you get a 429.' },
      'd-prod-12': { summary: 'What each API error code means and what to check first.' },
      'd-prod-13': { summary: 'The services behind the Northwind platform and how they stay available.' },
      'd-prod-14': { summary: 'What the product team plans to ship from July to December.' },
    });
    D.saved = { 'u-minh': ['d-hr-travel', 'd-sales-0', 'd-sales-15'], 'u-linh': ['d-hr-parental'] };
    D.recent = { 'u-minh': [{ doc: 'd-hr-travel', at: ago(35 * MIN) }, { doc: 'd-sales-0', at: ago(26 * HOUR) }, { doc: 'd-hr-handbook', at: ago(2 * DAY) }, { doc: 'd-fin-approvals', at: ago(3 * DAY) }], 'u-linh': [{ doc: 'd-hr-parental', at: ago(2 * HOUR) }, { doc: 'd-hr-onboard', at: ago(3 * HOUR) }] };
    D.views = { 'u-minh': [{ id: 'vw-nw-1', name: 'Verified sales material', query: 'subject=d-sales&trust=verified', created: ago(9 * DAY) }] };
    D.dupDismissed = [];

    /* ── Knowledge map: Area (collection) › Section › Subsection › Folder ── */
    D.folders = [];
    tree('kb-hr', [
      ['f-nw-hr-work', null, 'Working at Northwind', ['d-hr-handbook', 'd-hr-conduct', 'd-hr-security', 'd-hr-remote', 'd-hr-equip', 'd-hr-perf'], { desc: 'The handbook and the rules for everyday work.' }],
      ['f-nw-hr-time', null, 'Time off & benefits', ['d-hr-benefits', 'd-hr-parental', 'd-hr-holiday', 'd-hr-wellbeing'], { desc: 'Leave, holidays and what Northwind offers on top of pay.' }],
      ['f-nw-hr-travel', null, 'Travel & relocation', ['d-hr-travel', 'd-hr-relocation'], { desc: 'Business trips, expenses and moving for work.' }],
      ['f-nw-hr-onboard', null, 'Onboarding', ['d-hr-onboard', 'd-hr-contractor']],
    ]);
    tree('kb-sales', [
      ['f-nw-sales-method', null, 'Sales method', ['Value Selling Framework'], { desc: 'How Northwind sells, from first call to renewal.' }],
      ['f-nw-sales-stages', 'f-nw-sales-method', 'Deal stages', []],
      ['f-nw-sales-discover', 'f-nw-sales-stages', 'Discovery', ['Discovery Call Script', 'Email Sequences']],
      ['f-nw-sales-demo', 'f-nw-sales-stages', 'Demo & pitch', ['Demo Script v4', 'Mid-market Pitch Deck', 'Objection Handling']],
      ['f-nw-sales-close', 'f-nw-sales-stages', 'Close & hand off', ['ROI Calculator', 'Onboarding Handoff Guide']],
      ['f-nw-sales-renew', 'f-nw-sales-method', 'Renewals & expansion', ['Renewal Playbook']],
      ['f-nw-sales-pricing', null, 'Pricing & deals', ['Enterprise Pricing Guide', 'Enterprise Pricing Guide (copy)', 'Discount Approval Guidelines'], { desc: 'List prices and who approves a discount.' }],
      ['f-nw-sales-market', null, 'Market & competition', ['Win-Loss Analysis Q2', 'Competitive Battlecard — Contoso'], { desc: 'Competitors, win-loss and industry briefs.' }],
      ['f-nw-sales-industry', 'f-nw-sales-market', 'Industry briefs', ['Industry Brief — Healthcare', 'Industry Brief — Manufacturing']],
      ['f-nw-sales-proof', null, 'Customer proof', ['Customer Reference List', 'Case Study — Fabrikam', 'Case Study — Tailspin']],
      ['f-nw-sales-security', null, 'Security & procurement', ['Security FAQ for Prospects', 'Procurement Questionnaire Answers'], { desc: 'Answers for security reviews and buyer questionnaires.' }],
      ['f-nw-sales-partner', null, 'Partners & events', ['Partner Program Overview', 'Trade Show Kit']],
      ['f-nw-sales-templates', null, 'Templates', ['Territory Plan Template', 'Proposal Template'], { level: 'Folder' }],
    ]);
    tree('kb-product', [
      ['f-nw-prod-platform', null, 'Platform overview', ['Architecture Overview', 'Roadmap H2', 'Glossary'], { desc: 'What the Northwind platform is and where it is going.' }],
      ['f-nw-prod-dev', null, 'Developers', ['Sandbox Environments'], { desc: 'APIs and integrations for building on Northwind.' }],
      ['f-nw-prod-api', 'f-nw-prod-dev', 'API reference', ['Rate Limits', 'Error Codes']],
      ['f-nw-prod-endpoints', 'f-nw-prod-api', 'Endpoints', ['API Reference — Authentication', 'API Reference — Orders', 'API Reference — Webhooks']],
      ['f-nw-prod-int', 'f-nw-prod-dev', 'Integrations', ['Integration Guide — SAP', 'Integration Guide — Salesforce', 'Import & Export']],
      ['f-nw-prod-admin', null, 'Administration', ['Admin Console Guide', 'Billing & Invoices'], { desc: 'Setting Northwind up for a company.' }],
      ['f-nw-prod-access', 'f-nw-prod-admin', 'Access & sign-in', ['SSO Setup Guide', 'User Roles Explained', 'Audit Log Reference']],
      ['f-nw-prod-use', null, 'Using Northwind', ['Reporting Dashboards', 'Notifications', 'Search Syntax', 'Mobile App FAQ']],
      ['f-nw-prod-releases', null, 'Releases', ['Changelog 2026', 'Migration Guide v3 to v4'], { desc: 'What changed in each version and how to upgrade.' }],
      ['f-nw-prod-notes', 'f-nw-prod-releases', 'Release notes', ['Release Notes 4.2', 'Release Notes 4.1']],
      ['f-nw-prod-trust', null, 'Trust & compliance', ['Uptime & SLA', 'Data Retention Spec', 'Accessibility Statement']],
    ]);
    tree('kb-fin', [
      ['f-nw-fin-approvals', null, 'Approvals & claims', ['d-fin-approvals', 'd-fin-reimb']],
      ['f-nw-fin-purchasing', null, 'Purchasing', ['d-fin-po', 'd-fin-vendor']],
    ]);
    tree('kb-legal', [
      ['f-nw-legal-cust', null, 'Customer agreements', ['Standard Terms of Service', 'Fabrikam — Data Processing Addendum', 'Contoso — Mutual NDA', 'Tailspin — Reseller Agreement', 'Woodgrove — SOW 3', 'Litware — Pilot Agreement'], { desc: 'Executed agreements with customers and resellers.' }],
      ['f-nw-legal-acme', 'f-nw-legal-cust', 'Acme Corp', ['Acme Corp — Master Services Agreement', 'Acme Corp — Order Form 2026'], { level: 'Folder' }],
      ['f-nw-legal-vendor', null, 'Vendor agreements', ['Vendor — CloudHost DPA', 'Vendor — Payroll Co MSA']],
    ]);
  });

  /* ═══════════════════════════ Finx Workspace (Enterprise with spaces) ═══════════════════════════ */
  seedWorkspace('ws-finx', () => {
    D.schemes = [subjectScheme('What a document is about: the areas of Finx and the subjects under them.', [{ v: 2, at: P(12, 3), by: 'u-fx-lan', note: 'Master data import: 4 concepts added, 9 updated', changes: 13 }, { v: 1, at: P(300), by: 'u-fx-lan', note: 'First version', changes: 33 }])];
    D.concepts = subjects([
      { id: 'd-eng', name: 'Engineering & Architecture', icon: 'cpu', color: '#2f6fb5', desc: 'Architecture decisions, APIs, reliability and developer tooling.' },
      { id: 't-arch', name: 'Architecture decisions', parent: 'd-eng' }, { id: 't-api', name: 'APIs & integrations', parent: 'd-eng' }, { id: 't-reliability', name: 'Reliability & on-call', parent: 'd-eng' }, { id: 't-cloud', name: 'Cloud & infrastructure', parent: 'd-eng' }, { id: 't-devex', name: 'Developer tooling', parent: 'd-eng' },
      { id: 'd-data', name: 'Data Platform & Analytics', icon: 'database', color: '#6b4fbf', desc: 'Warehouse tables, metric definitions, models and data governance.' },
      { id: 't-dwh', name: 'Warehouse & pipelines', parent: 'd-data' }, { id: 't-metrics', name: 'Metrics & definitions', parent: 'd-data' }, { id: 't-models', name: 'Fraud & credit models', parent: 'd-data' }, { id: 't-datagov', name: 'Data governance', parent: 'd-data' },
      { id: 'd-ops', name: 'Banking Operations', icon: 'building', color: '#c2620f', desc: 'Cut-off times, settlement, reconciliation, disputes and KYC.' },
      { id: 't-payments', name: 'Payments & settlement', parent: 'd-ops' }, { id: 't-recon', name: 'Reconciliation', parent: 'd-ops' }, { id: 't-cards', name: 'Cards & disputes', parent: 'd-ops' }, { id: 't-kyc', name: 'KYC & onboarding', parent: 'd-ops' },
      { id: 'd-sec', name: 'Security & Compliance', icon: 'shield', color: '#4f5865', desc: 'Security policies, PCI DSS, SBV regulations, privacy and incidents.' },
      { id: 't-infosec', name: 'Information security', parent: 'd-sec' }, { id: 't-pci', name: 'PCI DSS', parent: 'd-sec' }, { id: 't-regulatory', name: 'SBV regulations', parent: 'd-sec' }, { id: 't-privacy', name: 'Privacy & data protection', parent: 'd-sec' }, { id: 't-incident', name: 'Incident response', parent: 'd-sec' },
      { id: 'd-product', name: 'Product & Business', icon: 'target', color: '#0e7c66', desc: 'Roadmap, PRDs, pricing, customers and partners.' },
      { id: 't-roadmap', name: 'Roadmap & strategy', parent: 'd-product' }, { id: 't-pricing', name: 'Pricing & fees', parent: 'd-product' }, { id: 't-customers', name: 'Customers & market', parent: 'd-product' }, { id: 't-partners', name: 'Partners', parent: 'd-product' },
      { id: 'd-people', name: 'Internal Policies & Guidelines', icon: 'users', color: '#b4467a', desc: 'Leave, travel, conduct, hybrid work and onboarding.' },
      { id: 't-hr', name: 'Leave & benefits', parent: 'd-people' }, { id: 't-travel', name: 'Travel & expenses', parent: 'd-people' }, { id: 't-conduct', name: 'Code of conduct', parent: 'd-people' }, { id: 't-hybrid', name: 'Hybrid work', parent: 'd-people' }, { id: 't-onboarding', name: 'Onboarding', parent: 'd-people' },
    ]);
    labels({
      't-arch': ['adr', 'architecture decision', 'design review', 'target architecture'], 't-api': ['api', 'webhook', 'idempotency', 'endpoint', 'openapi'],
      't-reliability': ['runbook', 'on-call', 'slo', 'failover'], 't-cloud': ['kubernetes', 'aws', 'terraform', 'kafka', 'infrastructure'], 't-devex': ['ci cd', 'code review', 'developer tooling'],
      't-dwh': ['warehouse', 'dbt', 'data dictionary', 'data pipeline'], 't-metrics': ['metric definition', 'kpi', 'active customers', 'dashboard'],
      't-models': ['fraud model', 'credit score', 'model monitoring', 'scorecard'], 't-datagov': ['data lineage', 'data quality', 'masking', 'data owner'],
      't-payments': ['napas', 'settlement', 'cut-off', 'transfer limit', 'qr payment'], 't-recon': ['reconciliation', 'statement file', 'break', 'matching'],
      't-cards': ['chargeback', 'dispute', 'card scheme', 'visa', 'mastercard'], 't-kyc': ['kyc', 'aml', 'account opening'],
      't-infosec': ['access control', 'least privilege', 'mfa', 'vulnerability'], 't-pci': ['pci dss', 'pci', 'cardholder data'], 't-regulatory': ['sbv', 'circular', 'state bank', 'decree'],
      't-privacy': ['personal data', 'decree 13', 'privacy', 'pii', 'consent'], 't-incident': ['incident response', 'postmortem', 'sev 1', 'breach'],
      't-roadmap': ['roadmap', 'okr', 'strategy', 'prd'], 't-pricing': ['fee', 'pricing', 'tariff'], 't-customers': ['customer research', 'survey', 'market'], 't-partners': ['partner', 'merchant', 'vendor'],
      't-hr': ['leave', 'benefits', 'insurance', 'parental'], 't-travel': ['travel', 'per diem', 'expense claim', 'business trip'], 't-conduct': ['code of conduct', 'gift', 'conflict of interest', 'whistleblowing'],
      't-hybrid': ['hybrid', 'office days', 'remote work', 'team days'], 't-onboarding': ['new joiner', 'onboarding', 'first month', 'buddy'],
    }, [{ id: 'mdi-fx-1', file: 'finx-master-data-2026-10.xlsx', by: 'u-fx-lan', at: P(12, 3), mode: 'merge', counts: { added: 4, updated: 9, archived: 0 } }]);
    const UNIT = { 'kb-fx-eng': 'Platform Engineering', 'kb-fx-pay': 'Payments Platform', 'kb-fx-data': 'Data Platform', 'kb-fx-ops': 'Banking Operations', 'kb-fx-sec': 'Risk & Compliance', 'kb-fx-prod': 'Product', 'kb-fx-pol': 'People & Culture', 'kb-fx-lead': 'Finance' };
    priors({ 'kb-fx-eng': ['t-arch'], 'kb-fx-pay': ['t-payments'], 'kb-fx-data': ['t-dwh'], 'kb-fx-ops': ['t-payments'], 'kb-fx-sec': ['t-infosec'], 'kb-fx-prod': ['t-roadmap'], 'kb-fx-pol': ['t-hr'], 'kb-fx-lead': ['t-roadmap'] });
    D.kbs.forEach(k => { if (UNIT[k.id]) k.unit = UNIT[k.id]; });
    const ARB = 'Architecture Review Board', GRC = 'Risk & Compliance', OPS = 'Banking Operations', PAY = 'Payments Platform', DATA = 'Data Platform', PPL = 'People & Culture';

    /* ── Key documents: concepts, trust, versions, summaries ── */
    meta({
      'fx-sec-access': { concepts: subj(['t-infosec', 't-pci']), version: 4, verify: V(GRC, 32, 150), views: 1840, contexts: ['sp-itsd'], path: 'Risk & Compliance / Published policies / Access Control Policy.pdf',
        summary: 'Who gets access to Finx systems and how: least privilege, just-in-time production access with a change ticket, Secure Coding training first, and quarterly access reviews.',
        versions: [{ v: 4, at: P(32), by: 'Võ Thị Lan', note: 'Standing production access removed; just-in-time access for up to 8 hours' }, { v: 3, at: P(400), by: 'Võ Thị Lan', note: 'Quarterly access reviews for every tier-1 system' }, { v: 2, at: P(760), by: GRC, note: 'MFA required for all administrative access' }] },
      'fx-sec-incident': { concepts: subj(['t-incident', 't-regulatory']), version: 3, verify: V(GRC, 48, 130), views: 1210, contexts: ['sp-pay'], path: 'Risk & Compliance / Published policies / Incident Response Plan.pdf',
        summary: 'Severity levels, who declares and leads an incident, how to communicate, SBV notification when customer funds are affected, and postmortems.',
        versions: [{ v: 3, at: P(48), by: 'Võ Thị Lan', note: 'SBV notification within 24 hours when customer funds are affected' }, { v: 2, at: P(420), by: GRC, note: 'Sev 1 must be declared within 15 minutes' }] },
      'fx-sec-privacy': { concepts: subj(['t-privacy', 't-datagov']), version: 2, verify: V(GRC, 61, 120), views: 690, path: 'Risk & Compliance / Published policies / Customer Data Protection Standard.pdf',
        summary: 'How customer personal data is protected: masking by default outside production, PII access requests, retention and Decree 13 obligations.' },
      'fx-sec-pci': { concepts: subj(['t-pci']), verify: V(GRC, 9, 80), views: 310, path: 'Risk & Compliance / Controls / PCI DSS v4.0 control matrix.xlsx', summary: 'Every PCI DSS v4.0 requirement mapped to Finx controls, owners and evidence for the 2026 assessment.' },
      'fx-sec-vendor': { concepts: subj(['t-infosec', 't-partners']), verify: V(GRC, 95, -5), views: 240, contexts: ['sp-itsd'], summary: 'Risk assessment for vendors and SaaS tools, stricter for anything that stores customer or card data.' },
      'fx-sec-exception': { concepts: subj(['t-infosec']), verify: V(GRC, 140, 40), views: 120, summary: 'How to ask for a time-limited exception to a security or data policy and who signs it off.' },
      'fx-ops-cutoff': { concepts: subj(['t-payments', 't-recon']), version: 5, verify: V(OPS, 21, 70), views: 1320, path: 'Banking Operations / Procedures / Payment Cut-off Times & Settlement Windows.pdf',
        summary: 'Cut-off times for NAPAS 247, batch, card and QR settlement, and what happens to transfers submitted after them.',
        versions: [{ v: 5, at: P(21), by: 'Lâm Bảo Ngọc', note: 'Batch cut-off moved from 16:00 to 15:30' }, { v: 4, at: P(390), by: OPS, note: 'NAPAS 247 transfer limits updated' }] },
      'fx-ops-dispute': { concepts: subj(['t-cards']), version: 3, verify: V(OPS, 74, 100), views: 540, summary: 'Handling cardholder disputes and chargebacks: acknowledgement and resolution deadlines, evidence and scheme timelines.' },
      'fx-ops-recon': { concepts: subj(['t-recon']), verify: V(OPS, 11, 160), views: 610, summary: 'Daily matching of the ledger against NAPAS, acquirer and bank statement files, and how to clear breaks.' },
      'fx-eng-adr031': { concepts: subj(['t-api', 't-payments']), owner: ARB, verify: V(ARB, 140, null), views: 980, contexts: ['sp-pay'], path: 'ENG / Architecture decisions / ADR-031',
        summary: 'Payment APIs require an Idempotency-Key header on every POST; the gateway replays the first response for 24 hours.' },
      'fx-eng-adr027': { concepts: subj(['t-arch', 't-payments']), owner: ARB, verify: V(ARB, 205, null), views: 720, path: 'ENG / Architecture decisions / ADR-027',
        summary: 'The ledger updates balances only from payment events, never from direct writes. Supersedes ADR-008.' },
      'fx-eng-handbook': { concepts: subj(['t-devex', 't-onboarding']), version: 3, verify: V('Platform Engineering', 58, 120), views: 1150, path: 'ENG / Handbook / Engineering Handbook 2026',
        summary: 'How engineering works at Finx: teams, on-call, code review, releases, security and career growth.',
        versions: [{ v: 3, at: P(58), by: 'Lê Thu Hà', note: '2026 edition: just-in-time production access and new on-call rules' }, { v: 2, at: P(420), by: 'Platform Engineering', note: '2025 edition' }] },
      'fx-eng-eval-kafka': { concepts: subj(['t-arch', 't-cloud']), views: 86, summary: 'Load test, exactly-once semantics, operations effort, data residency and three-year cost of Confluent Cloud.' },
      'fx-eng-eval-pulsar': { concepts: subj(['t-arch', 't-cloud']), views: 71, summary: 'Load test, exactly-once semantics, operations effort, data residency and three-year cost of self-hosted Apache Pulsar.' },
      'fx-eng-eval-msk': { concepts: subj(['t-arch', 't-cloud']), views: 64, summary: 'Load test, exactly-once semantics, operations effort, data residency and three-year cost of Amazon MSK.' },
      'fx-pay-runbook': { concepts: subj(['t-reliability', 't-payments']), version: 7, verify: V(PAY, 16, 74), views: 860, path: 'finx/payments-docs / docs/runbooks/gateway-timeouts.md',
        summary: 'Detect payment gateway timeouts, fail over card authorization to the secondary acquirer and recover.',
        versions: [{ v: 7, at: P(16), by: 'Đặng Quốc Huy', note: 'Dashboard links updated after the failover drill' }, { v: 6, at: P(60), by: 'Lê Thu Hà', note: 'Failover threshold set to 2% for 5 minutes' }] },
      'fx-pay-api': { concepts: subj(['t-api', 't-payments']), version: 3, verify: V(PAY, 27, 150), views: 770, path: 'finx/payments-docs / docs/api/v3/reference.md', summary: 'Endpoints, authentication, idempotency and errors for Payments API v3.' },
      'fx-pay-postmortem': { concepts: subj(['t-incident', 't-payments']), verify: V(PAY, 14, null), views: 430, path: 'finx/payments-docs / docs/postmortems/2026-10-14-qr-outage.md', summary: 'QR payments failed for 47 minutes on 14 October after the callback queue filled up: timeline, causes and actions.' },
      'fx-data-mau': { concepts: subj(['t-metrics']), version: 2, verify: V(DATA, 44, 140), views: 910, path: 'DATA / Metrics / Active customers',
        summary: 'The official definition of monthly active customers: at least one customer-initiated financial transaction in the calendar month; logins don’t count.',
        versions: [{ v: 2, at: P(44), by: 'Phạm Quốc Bảo', note: 'Logins no longer count as activity' }, { v: 1, at: P(330), by: DATA, note: 'First definition' }] },
      'fx-data-dict': { concepts: subj(['t-dwh', 't-datagov']), verify: V(DATA, 6, 90), views: 640, summary: 'Every table and column in the core banking warehouse with owner, tier and masking.' },
      'fx-data-fraud': { concepts: subj(['t-models']), version: 2, verify: V(DATA, 8, 180), views: 280, summary: 'Fraud model v2: purpose, training data, performance against v1, monitoring and known limits.' },
      'fx-prod-roadmap': { concepts: subj(['t-roadmap']), verify: V('Product', 18, 60), views: 1060, path: 'Shared drives / Product / Published / Roadmap / Product roadmap H1 2027.pptx', summary: 'What Finx plans to ship in H1 2027: scheduled transfers, SME virtual cards, instant eKYC and cross-border QR.' },
      'fx-prod-pricing': { concepts: subj(['t-pricing']), verify: V('Product', 25, 100), views: 690, summary: 'Customer and merchant fees from 1 January 2027, including transfer, card and QR fees.' },
      'fx-pol-hybrid': { concepts: subj(['t-hybrid']), version: 2, verify: V(PPL, 90, 30), views: 1490, path: 'People & Culture / Policies / Hybrid Work Policy.pdf',
        summary: 'At least three office days a week, with Tuesday and Thursday as team days, and how to ask for an exception.',
        versions: [{ v: 2, at: P(90), by: 'Mai Khánh An', note: 'Three office days a week; Tuesday and Thursday are team days' }, { v: 1, at: P(500), by: PPL, note: 'Two office days a week' }] },
      'fx-pol-travel': { concepts: subj(['t-travel']), verify: V(PPL, 120, -14), views: 820, summary: 'Booking business travel, per diems, what Finx pays for and claiming expenses within 30 days.' },
      'fx-pol-onboarding': { concepts: subj(['t-onboarding']), verify: V(PPL, 40, 200), views: 1270, summary: 'Your first month at Finx: accounts, trainings, people to meet and where to find things.' },
      'fx-lead-budget': { concepts: subj(['t-roadmap']), views: 42, summary: 'FY2027 operating and capital budget by department, approved by the board.' },
    });

    /* ── The wider catalog: what each collection holds after a few years of real use ──
       row = [name, concepts (ids, space-separated), summary?, opts?]; opts: id, upd (days ago), due (verification due in days; null = no expiry),
       verify:false, by, owner, vi, status, error, dupOf, dupReason, contexts, pages. */
    const SRC = { 'kb-fx-eng': ['src-fx-eng', 'Engineering wiki'], 'kb-fx-pay': ['src-fx-pay', 'payments-docs'], 'kb-fx-data': ['src-fx-data', 'Data space'], 'kb-fx-ops': ['src-fx-ops', 'Operations procedures'], 'kb-fx-sec': ['src-fx-sec', 'GRC policies'], 'kb-fx-prod': ['src-fx-prod', 'Product shared drive'], 'kb-fx-pol': ['src-fx-pol', 'People policies'], 'kb-fx-lead': ['upload', 'Lý Thanh Tùng'] };
    const PAGES = { xlsx: [1, 1], md: [2, 7], pdf: [4, 28], pptx: [10, 26], docx: [3, 12] };
    const seq = {};
    const gen = (kb, rows) => rows.forEach(([name, ids, summary = '', o = {}]) => {
      const id = o.id || `${kb.slice(3)}-${String((seq[kb] = (seq[kb] || 0) + 1)).padStart(2, '0')}`;
      const h = hashOf(id), ext = name.split('.').pop(), [lo, hi] = PAGES[ext] || [2, 10];
      const upd = o.upd ?? 4 + (h % 260), [src, from] = SRC[kb];
      const d = mkDoc(kb, id, name, { source: src, addedBy: from, pages: o.pages || lo + (h % (hi - lo + 1)), updated: P(upd, h % 9), status: o.status, error: o.error });
      const due = o.due !== undefined ? o.due : h % 13 === 5 ? -(3 + (h % 40)) : 60 + (h % 300);
      const verified = o.verify !== false && (o.verify === true || h % 8 !== 3);
      Object.assign(d, { concepts: subj(ids.split(' '), o.classifiedBy === 'person' ? 'human' : 'llm'), views: views(),
        ...(summary ? { summary } : {}), ...(o.vi ? { lang: 'vi' } : {}), ...(o.owner ? { owner: o.owner } : {}), ...(o.contexts ? { contexts: o.contexts } : {}),
        ...(verified ? { verify: V(o.by || o.owner || UNIT[kb], upd, due) } : {}), ...(o.dupOf ? { dupOf: o.dupOf, dupReason: o.dupReason } : {}), ...(o.classifiedBy ? { classifiedBy: o.classifiedBy } : {}) });
      D.docs.push(d);
    });

    /* Architecture decision records (Confluence). Older ones are superseded but kept for history. */
    const ADRS = [
      [1, 'Use PostgreSQL for transactional services', 't-arch t-cloud', 'PostgreSQL is the default database for services that move money; exceptions need an ADR.'],
      [2, 'Run services on Kubernetes', 't-cloud', 'Stateless services run on the shared Kubernetes platform in both data centers.'],
      [3, 'gRPC for internal service calls', 't-api', 'Internal synchronous calls use gRPC with protobuf contracts; REST stays at the edge.'],
      [4, 'Trunk-based development', 't-devex', 'Short-lived branches merged to main at least daily, behind feature flags when unfinished.'],
      [5, 'OpenAPI-first public APIs', 't-api', 'Public and partner APIs are designed in OpenAPI before code and reviewed by the API guild.'],
      [7, 'Secrets in HashiCorp Vault', 't-cloud t-infosec', 'Secrets live in Vault with short-lived credentials; never in repositories or images.'],
      [8, 'Synchronous ledger writes from the gateway', 't-arch', 'Superseded by ADR-027. Kept for history.', { verify: false }],
      [9, 'Structured logging with OpenTelemetry', 't-reliability', 'JSON logs, traces and metrics through OpenTelemetry; card numbers and personal data are never logged.'],
      [11, 'Feature flags with Unleash', 't-devex', 'Feature flags live in Unleash; flags older than 90 days are removed.'],
      [12, 'Transactional outbox for events', 't-arch', 'Services publish events through an outbox table so a commit and its event never diverge.', { id: 'fx-eng-adr012' }],
      [14, 'Money as integer minor units', 't-arch t-payments', 'Amounts are integers in the minor unit with an ISO 4217 currency code; never floats.'],
      [15, 'UTC timestamps everywhere', 't-arch', 'Store and exchange timestamps in UTC; convert to Asia/Ho_Chi_Minh only for display and cut-offs.'],
      [17, 'Service ownership and on-call', 't-reliability', 'Every production service has one owning team that carries its pager.'],
      [18, 'Shared database for ledger and accounts', 't-arch', 'Superseded by ADR-023. Kept for history.', { verify: false }],
      [19, 'Kafka stream naming', 't-arch', 'Streams are named domain.entity.event.v1; breaking changes get a new version.'],
      [21, 'Rate limiting at the API gateway', 't-api', 'Per-client rate limits at the gateway, answering 429 with Retry-After.'],
      [22, 'Mutual TLS between services', 't-infosec t-cloud', 'Service-to-service traffic uses mTLS with certificates from the internal CA.'],
      [23, 'Database per service', 't-arch', 'Services own their data; no shared schemas or cross-service joins.'],
      [24, 'Sagas for cross-service transfers', 't-arch t-payments', 'Multi-step transfers use orchestrated sagas with compensating actions.', { id: 'fx-eng-adr024' }],
      [25, 'Schema registry for events', 't-arch t-api', 'Event schemas are registered and checked for backward compatibility in CI.'],
      [26, 'Blue-green deploys for the payment gateway', 't-reliability', 'The gateway deploys blue-green with automatic rollback on error-rate alerts.'],
      [28, 'Read replicas for reporting queries', 't-arch t-dwh', 'Reporting reads go to replicas or the warehouse, never to the primary.'],
      [29, 'Card data tokenization service', 't-pci t-arch', 'Card numbers are tokenized at entry so only the vault service is in PCI scope.'],
      [30, 'Multi-AZ for core banking', 't-cloud t-reliability', 'Core banking runs active-passive across two availability zones with an RPO under one minute.'],
      [32, 'Retire SOAP adapters for partner banks', 't-api t-partners', 'Partner bank integrations move from SOAP to REST by Q2 2027.'],
      [33, 'Retry budgets for outbound calls', 't-reliability', 'Clients cap retries at 10% of requests and back off exponentially with jitter.'],
      [34, 'Consumer-driven contract tests', 't-devex t-api', 'Service contracts are verified with Pact in CI before deploy.'],
      [35, 'Terraform for all infrastructure', 't-cloud', 'Infrastructure changes go through Terraform and code review; no console changes.'],
      [36, 'Go for new payment services', 't-devex', 'New payment services are written in Go; existing Java services stay as they are.'],
      [37, 'Redis only as a cache', 't-arch', 'Redis holds rebuildable data only; nothing in Redis is a system of record.'],
      [38, 'Seven-day event retention', 't-arch', 'Streams keep events for 7 days; longer history comes from the warehouse.'],
      [39, 'Customer ID format', 't-arch t-kyc', 'Customer IDs are opaque 16-character strings; national ID numbers are never used as keys.'],
      [40, 'Data contracts with the data platform', 't-datagov t-dwh', 'Producers publish a data contract for every table the warehouse ingests.'],
      [41, 'Move batch jobs to Airflow', 't-arch t-dwh', 'Batch jobs leave the legacy scheduler for Airflow during CBM wave 2.'],
    ];
    gen('kb-fx-eng', ADRS.map(([n, title, ids, summary, o = {}]) => {
      const num = String(n).padStart(3, '0');
      return [`ADR-${num} — ${title}.md`, ids, summary, { id: 'fx-eng-adr' + num, upd: 30 + (42 - n) * 14, due: null, owner: ARB, ...o }];
    }));
    gen('kb-fx-eng', [
      ['Code review guidelines.md', 't-devex', 'Two approvals for payment services, one elsewhere; what reviewers check and how fast.'],
      ['Local development setup.md', 't-devex t-onboarding', 'Laptop setup, the Docker Compose stack and test data for a first commit on day one.'],
      ['Hướng dẫn thiết lập môi trường phát triển.md', 't-devex t-onboarding', 'Bản tiếng Việt của hướng dẫn cài đặt môi trường phát triển cho kỹ sư mới.', { vi: true }],
      ['CI/CD pipeline guide.md', 't-devex', 'Pipeline stages, required checks and how a merge reaches production.'],
      ['On-call handbook.md', 't-reliability t-incident', 'Rotations, handover, paging rules and what to do in the first 15 minutes.', { id: 'fx-eng-oncall' }],
      ['Severity levels & escalation matrix.md', 't-incident t-reliability', 'How to classify SEV1–SEV4 incidents and whom to page for each.', { id: 'fx-eng-sev' }],
      ['Service catalog.xlsx', 't-arch', 'Every production service with its owning team, tier, runbook and dashboards.'],
      ['Kubernetes deployment guide.md', 't-cloud', 'Helm charts, resource limits and progressive rollouts on the shared cluster.'],
      ['Terraform module standards.md', 't-cloud', 'Module layout, naming, tagging and review rules for Terraform.'],
      ['Observability standards.md', 't-reliability', 'Required metrics, log fields, trace propagation and dashboard templates.'],
      ['SLO definitions — payment services.md', 't-reliability t-payments', 'Availability and latency targets for the gateway, transfers and QR, with error budgets.'],
      ['Secure coding checklist.md', 't-infosec t-devex', 'Input validation, secrets, logging and dependency checks for every pull request.'],
      ['API design guidelines.md', 't-api', 'Resource naming, pagination, errors, versioning and idempotency for Finx APIs.', { id: 'fx-eng-apiguide' }],
      ['API design guidelines — old wiki copy.md', 't-api', '', { verify: false, upd: 410, dupOf: 'fx-eng-apiguide', dupReason: '93% the same text — copied from the old wiki' }],
      ['Error code catalogue — public APIs.md', 't-api', 'Every public error code with its HTTP status, meaning and what the client should do.'],
      ['Load testing playbook.md', 't-reliability', 'Running k6 load tests against staging before peak sales such as 9.9 and 11.11.'],
      ['Disaster recovery plan — core banking.pdf', 't-reliability t-cloud', 'Failover steps, recovery targets and the yearly DR test for core banking.'],
      ['Architecture overview — Core Banking Modernization.pdf', 't-arch', 'Target architecture for CBM: accounts, ledger and payments, and the strangler approach.', { id: 'fx-eng-cbmarch', upd: 35 }],
      ['CBM migration plan — wave 2.pptx', 't-arch', 'Scope, dates and rollback plan for moving the ledger read path off the legacy core.', { id: 'fx-eng-cbmplan', upd: 9 }],
      ['Engineering career ladder.pdf', 't-devex t-onboarding', 'Levels from Engineer I to Principal and what each one expects.'],
      ['Dependency upgrade policy.md', 't-devex t-infosec', 'Critical vulnerabilities patched within 14 days; libraries at most two major versions behind.'],
      ['Incident retrospective template.md', 't-incident t-reliability', 'The blameless postmortem template every engineering team uses.'],
      ['Tech radar — H2 2026.pdf', 't-arch t-devex', 'Technologies to adopt, trial, assess and hold, from the architecture guild.', { upd: 70 }],
      ['Hướng dẫn trực sự cố cho kỹ sư mới.md', 't-reliability t-onboarding', 'Hướng dẫn nhanh cho kỹ sư mới tham gia lịch trực sự cố.', { vi: true }],
    ]);
    gen('kb-fx-pay', [
      ['Runbook — NAPAS 247 transfer failures.md', 't-payments t-reliability', 'Diagnose rejected and pending NAPAS transfers by response code, and when to call NAPAS.', { id: 'fx-pay-rb-napas' }],
      ['Runbook — QR payment callback delays.md', 't-payments t-reliability', 'Find stuck VietQR callbacks, replay them safely and tell affected merchants.', { id: 'fx-pay-rb-qr', upd: 13 }],
      ['Runbook — Settlement file not received.md', 't-payments t-recon', 'What to do when the daily NAPAS or acquirer settlement file is late or incomplete.'],
      ['Runbook — Acquirer certificate rotation.md', 't-payments t-infosec', 'Rotate TLS and signing certificates with each acquirer without downtime.'],
      ['Runbook — Refund queue backlog.md', 't-payments t-cards', 'Drain the refund queue, oldest first, without creating duplicate refunds.'],
      ['Runbook — 3-D Secure failures.md', 't-cards t-reliability', 'Spot issuer authentication outages and decide when to contact the card scheme.'],
      ['Runbook — Ledger consumer lag.md', 't-reliability', 'Scale or restart ledger consumers when lag on the payments event stream grows.', { id: 'fx-pay-rb-ledger' }],
      ['Payments API v3 — Webhooks.md', 't-api t-payments', 'Webhook events, signatures, retries and how merchants verify payloads.'],
      ['Payments API v3 — Error codes.md', 't-api', 'Payment-specific error codes and how merchants should handle each one.'],
      ['Refunds API reference.md', 't-api t-cards', 'Full and partial refunds, limits and when refunds settle.'],
      ['VietQR merchant API reference.md', 't-api t-payments', 'Dynamic and static QR codes, payment notifications and reconciliation fields.'],
      ['Payouts API reference v2 (deprecated).md', 't-api', 'Replaced by Payments API v3; kept for merchants still migrating.', { upd: 240, due: -60 }],
      ['Postmortem — NAPAS timeout spike, 2 Sep.md', 't-incident t-payments', 'Upstream latency at NAPAS caused 4% timeouts for 38 minutes, and retries doubled the load.', { upd: 55, due: null }],
      ['Postmortem — Duplicate refunds, 21 Aug.md', 't-incident t-cards', 'A retry without an idempotency key refunded 212 transactions twice; all amounts were recovered.', { upd: 68, due: null }],
      ['Postmortem — Acquirer certificate expiry, 3 Jul.md', 't-incident t-infosec', 'An expired certificate stopped card authorizations for 22 minutes.', { upd: 115, due: null }],
      ['Postmortem — Ledger lag during the 9.9 sale.md', 't-incident t-reliability', 'Balance reads competed with posting and ledger lag peaked at 11 minutes.', { upd: 48, due: null }],
      ['Design — Tokenization service v2.md', 't-pci t-arch', 'Format-preserving tokens, key rotation and the smaller PCI scope.'],
      ['Design — Smart routing between acquirers.md', 't-payments t-arch', 'Route card authorizations by BIN, cost and live success rate.'],
      ['Payment state machine.md', 't-payments', 'States and allowed transitions of a payment, from created to settled or refunded.'],
      ['NAPAS settlement file format.md', 't-payments t-recon', 'Field-by-field description of the NAPAS settlement file and its validation rules.'],
      ['Partner bank adapter guide.md', 't-partners t-api', 'How to build and certify an adapter for a new partner bank.'],
      ['Merchant onboarding — technical checklist.md', 't-partners t-payments', 'API keys, webhooks, test cases and go-live checks for a new merchant.'],
      ['Payments on-call rota & escalation.md', 't-reliability', 'Who is on call this quarter and how to reach acquirers and NAPAS out of hours.', { upd: 3 }],
      ['Chargeback API integration notes.md', 't-cards t-api', '', { verify: false, upd: 6, status: 'processing' }],
    ]);
    gen('kb-fx-data', [
      ['Metric definitions — Transaction success rate.md', 't-metrics', 'Successful over attempted payments, excluding customer cancellations and duplicates.'],
      ['Metric definitions — Payment volume (GMV).md', 't-metrics', 'Gross value of settled payments in VND, by channel and merchant category.'],
      ['Metric definitions — Customer churn.md', 't-metrics', 'A customer churns after 90 days without a customer-initiated financial transaction.'],
      ['Metric definitions — Fraud loss rate.md', 't-metrics t-models', 'Confirmed fraud losses over payment volume, in basis points.', { id: 'fx-data-fraudloss' }],
      ['Metric definitions — Active customers (draft 2025).md', 't-metrics', '', { verify: false, upd: 300, dupOf: 'fx-data-mau', dupReason: 'Same metric defined twice — an older draft' }],
      ['Table — dwh.fact_transactions.md', 't-dwh', 'One row per financial transaction with channel, amount, status and customer key.', { id: 'fx-data-txn' }],
      ['Table — dwh.dim_customer.md', 't-dwh t-privacy', 'Customer attributes with personal data masked; unmasked columns need a PII access request.'],
      ['Table — dwh.fact_card_auth.md', 't-dwh t-cards', 'Card authorization attempts with response codes and acquirer.'],
      ['Table — dwh.fact_settlement.md', 't-dwh t-recon', 'Settlement status per transaction from NAPAS and acquirer files.', { id: 'fx-data-settle', upd: 7 }],
      ['Table — mart.daily_kpis.md', 't-dwh t-metrics', 'Daily company KPIs behind the leadership dashboard.'],
      ['Dashboard guide — Payments health.md', 't-metrics t-payments', 'What each tile on the payments health dashboard means and when to worry.'],
      ['Dashboard guide — Fraud monitoring.md', 't-models', 'Alerts, rule hits and model scores on the fraud monitoring dashboard.', { id: 'fx-data-dashfraud' }],
      ['Dashboard guide — SBV regulatory reporting.md', 't-regulatory t-metrics', 'How the monthly SBV payment statistics are produced and checked.'],
      ['dbt style guide.md', 't-dwh', 'Naming, layering, tests and documentation rules for dbt models.', { id: 'fx-data-dbt', upd: 150 }],
      ['Data quality checks — standard.md', 't-datagov t-dwh', 'Required freshness, volume and uniqueness tests for tier-1 tables.'],
      ['Airflow DAG conventions.md', 't-dwh', 'DAG naming, retries, SLAs and alerting for pipelines.'],
      ['Data access tiers & masking.md', 't-datagov t-privacy', 'Four data tiers, who can see each and how masking works in the warehouse.'],
      ['Data retention schedule.xlsx', 't-datagov t-regulatory', 'How long each data category is kept and the legal basis for it.'],
      ['Credit scoring model v3 — Model card.pdf', 't-models', 'Purpose, features, validation results and limits of the consumer credit score.'],
      ['Fraud model v1 — Model card (retired).pdf', 't-models', 'Retired in September 2026 and replaced by fraud model v2.', { id: 'fx-data-fraudv1', upd: 400, due: -120 }],
      ['Model risk management standard.pdf', 't-models t-datagov', 'Validation, monitoring and approval rules for every model used in decisions.', { id: 'fx-data-mrm' }],
      ['Feature store guide.md', 't-models t-dwh', 'How to register, version and serve features for models.'],
      ['Hướng dẫn lập báo cáo giao dịch hằng tháng.md', 't-metrics t-regulatory', 'Các bước lập báo cáo thống kê giao dịch thanh toán hằng tháng gửi Ngân hàng Nhà nước.', { vi: true }],
      ['SBV monthly payment statistics — report spec.md', 't-regulatory t-dwh', 'Tables, fields and validation rules for the monthly payment statistics sent to the SBV.'],
    ]);
    gen('kb-fx-ops', [
      ['SOP — Failed NAPAS transfer investigation.pdf', 't-payments', 'Trace a failed or pending interbank transfer and answer the customer.'],
      ['SOP — Chargeback evidence pack.pdf', 't-cards', 'What to collect for each Visa and Mastercard reason code before responding.'],
      ['SOP — Refund approval limits.pdf', 't-cards t-payments', 'Who can approve refunds at each amount and what needs a second approver.'],
      ['SOP — KYC document review.pdf', 't-kyc', 'Checks for chip ID cards (CCCD), selfies and proof of address.'],
      ['SOP — eKYC manual review queue.pdf', 't-kyc', 'Working the eKYC exceptions queue within the 4-hour target.'],
      ['SOP — Account closure.pdf', 't-kyc', 'Closing an account: balance payout, card cancellation and record retention.'],
      ['SOP — Suspicious transaction escalation.pdf', 't-kyc t-regulatory', 'When and how to escalate a suspicious transaction to the AML team.'],
      ['SOP — Card replacement & PIN reset.pdf', 't-cards', 'Replacing lost, stolen or damaged cards and resetting PINs safely.'],
      ['SOP — Merchant settlement exceptions.pdf', 't-recon t-payments', 'Handling short, late or duplicate merchant settlements.'],
      ['SOP — End-of-day balancing.pdf', 't-recon', 'Balancing nostro accounts against the ledger at the end of each business day.', { classifiedBy: 'person' }],
      ['Quy trình đối soát giao dịch NAPAS.pdf', 't-recon', 'Quy trình đối soát giao dịch chuyển khoản liên ngân hàng NAPAS hằng ngày.', { vi: true, classifiedBy: 'person' }],
      ['Quy trình xử lý tra soát, khiếu nại thẻ.pdf', 't-cards', 'Quy trình tiếp nhận và xử lý tra soát, khiếu nại giao dịch thẻ.', { vi: true }],
      ['Settlement holiday calendar 2027.xlsx', 't-payments t-recon', 'Days without batch settlement in 2027, including the Lunar New Year break.', { upd: 20 }],
      ['Dispute reason codes — Visa & Mastercard.xlsx', 't-cards', 'Reason codes, time limits and required evidence by card scheme.'],
      ['KYC risk rating matrix.xlsx', 't-kyc', 'Risk scores by customer type, occupation and channel.'],
      ['Customer complaint handling procedure.pdf', 't-customers t-cards', 'Logging, routing and answering complaints within the regulatory deadlines.'],
      ['Operations escalation contacts.pdf', 't-payments', 'Who to call at NAPAS, acquirers and partner banks, by issue.', { upd: 5 }],
      ['Daily operations checklist.docx', 't-recon', 'Morning and evening checks for the operations floor.'],
      ['Payment cut-off times (2025).pdf', 't-payments', '', { upd: 380, due: -200, dupOf: 'fx-ops-cutoff', dupReason: 'Older copy of the same cut-off table' }],
      ['Signed dispute forms — scanned 2019.pdf', 't-cards', '', { id: 'fx-ops-scan', verify: false, upd: 0, status: 'failed', error: 'This file has no readable text. It may be a scanned image.' }],
      // Filed under Payments by the pipeline ("QR"), moved to Reconciliation by a reviewer (D.reviewCorrections below).
      ['Hướng dẫn đối soát giao dịch QR cuối ngày.pdf', 't-recon', 'Đối soát giao dịch thanh toán QR với tệp quyết toán NAPAS vào cuối mỗi ngày.', { vi: true, classifiedBy: 'person', upd: 3 }],
      // Tagged by the pipeline (Payments, from "NAPAS"); adding "đối soát" to Reconciliation re-files it there too.
      ['Bảng đối soát quyết toán NAPAS tháng 10.xlsx', 't-payments', 'Đối chiếu tệp quyết toán NAPAS với sổ cái cho tháng 10/2026.', { id: 'fx-ops-napas-oct', vi: true, upd: 12 }],
    ]);
    gen('kb-fx-sec', [
      ['Information Security Policy.pdf', 't-infosec', 'The top-level security policy: roles, principles and the standards under it.', { verify: true }],
      ['Acceptable Use Policy.pdf', 't-infosec t-conduct', 'What staff may and may not do with Finx systems, accounts and data.'],
      ['Password & Authentication Standard.pdf', 't-infosec', 'Passphrase rules, MFA everywhere and hardware keys for administrators.'],
      ['Encryption & Key Management Standard.pdf', 't-infosec t-pci', 'Approved algorithms, key lengths, HSM use and key rotation.'],
      ['Logging & Monitoring Standard.pdf', 't-infosec', 'What must be logged, how long logs are kept and who reviews alerts.'],
      ['Vulnerability Management Standard.pdf', 't-infosec', 'Scanning cadence and fix deadlines: critical within 14 days, high within 30.'],
      ['Data Classification Standard.pdf', 't-privacy t-datagov', 'Public, internal, confidential and restricted data, with handling rules for each.'],
      ['Secure SDLC Standard.pdf', 't-infosec', 'Security requirements from design to release, including threat modelling.'],
      ['Change Management Policy.pdf', 't-infosec t-reliability', 'How production changes are requested, approved, tested and rolled back.'],
      ['Business Continuity Policy.pdf', 't-incident t-reliability', 'Critical services, recovery targets and the yearly continuity test.'],
      ['Control — AC-04 Quarterly access review.md', 't-infosec t-pci', 'How system owners run and evidence the quarterly access review.', { id: 'fx-sec-ac04', upd: 15 }],
      ['Control — CM-02 Production change approval.md', 't-infosec', 'Evidence that every production change had an approved ticket.'],
      ['Control — LM-01 Centralised logging.md', 't-infosec t-pci', 'Log sources, retention and the daily review for in-scope systems.', { id: 'fx-sec-lm01' }],
      ['Control — VM-03 Critical patches within 14 days.md', 't-infosec', 'Tracking and evidencing critical patches across servers and laptops.'],
      ['Audit evidence — Q3 2026 access review sign-off.pdf', 't-pci t-infosec', 'Signed results of the Q3 access review for every tier-1 system.', { id: 'fx-sec-ev-q3', upd: 30, due: null }],
      ['Penetration test 2026 — summary.pdf', 't-infosec', 'Findings and fixes from the 2026 external penetration test.', { id: 'fx-sec-pentest', upd: 60, due: null }],
      ['PCI DSS v4.0 — Scope & cardholder data flows.pdf', 't-pci', 'Which systems are in PCI scope and how card data moves through them.', { id: 'fx-sec-scope', upd: 25 }],
      ['PCI DSS — Report on Compliance 2026 (summary).pdf', 't-pci', 'Summary of the 2026 assessment: compliant, with two compensating controls.', { upd: 200, due: null }],
      ['PCI DSS — Requirement 8 implementation notes.md', 't-pci', 'How Finx meets the identification and authentication requirements.'],
      ['SBV Circular 09/2020 — Information system security (summary).pdf', 't-regulatory t-infosec', 'Plain-language summary of the SBV rules on information system security for banks.'],
      ['SBV Circular 18/2024 — Bank card operations (summary).pdf', 't-regulatory t-cards', 'What the card circular requires for issuing, using and handling card disputes.'],
      ['SBV Circular 50/2024 — Online service safety (summary).pdf', 't-regulatory', 'Requirements for authentication and fraud prevention in online banking.'],
      ['Decree 13/2023 — Personal data protection (summary).pdf', 't-privacy t-regulatory', 'Consent, data subject rights and impact assessments under Decree 13.'],
      ['Tóm tắt Thông tư 09/2020/TT-NHNN về an toàn hệ thống thông tin.pdf', 't-regulatory t-infosec', 'Tóm tắt các yêu cầu chính của Thông tư 09/2020/TT-NHNN.', { vi: true }],
      ['Nghị định 13/2023 — Hướng dẫn áp dụng nội bộ.pdf', 't-privacy', 'Hướng dẫn áp dụng Nghị định 13/2023 về bảo vệ dữ liệu cá nhân tại Finx.', { vi: true }],
      ['AML obligations — summary of the 2022 law.pdf', 't-regulatory t-kyc', 'Customer due diligence, reporting thresholds and record keeping.'],
      ['Regulatory reporting calendar 2027.xlsx', 't-regulatory', 'Every report Finx sends to the SBV in 2027, with owners and deadlines.', { upd: 12 }],
      ['Security incident report template.docx', 't-incident', 'The form used to record and report a security incident.'],
      ['Tabletop exercise — ransomware, Sep 2026.pdf', 't-incident', 'Findings from the September ransomware exercise and the follow-up actions.', { upd: 40, due: null }],
      ['Phishing simulation results — Q3 2026.pdf', 't-infosec', 'Click and report rates by department from the Q3 phishing simulation.', { upd: 33, due: null }],
    ]);
    gen('kb-fx-prod', [
      ['PRD — Scheduled transfers.docx', 't-roadmap t-payments', 'Let customers schedule one-off and recurring transfers, including NAPAS 247.'],
      ['PRD — Split bill in QR payments.docx', 't-roadmap t-payments', 'Split a QR payment between friends with one tap after paying.'],
      ['PRD — Virtual cards for SMEs.docx', 't-roadmap t-cards', 'Instant virtual cards with spending limits for small business teams.'],
      ['PRD — Instant account opening with eKYC.docx', 't-roadmap t-kyc', 'Open an account in under five minutes with chip ID reading and face match.'],
      ['PRD — Merchant dashboard v2.docx', 't-roadmap t-partners', 'A new merchant dashboard for payments, refunds and settlement reports.', { upd: 10 }],
      ['Brief — Buy now, pay later pilot.pdf', 't-roadmap t-customers', 'A three-month BNPL pilot with two electronics retailers.'],
      ['Brief — Cross-border QR with Thailand and Cambodia.pdf', 't-partners t-payments', 'Let Finx customers pay by QR abroad through regional QR links.'],
      ['Market sizing — SME payments in Vietnam 2027.pptx', 't-customers', 'How many SMEs accept digital payments today and what they pay for it.'],
      ['Customer research — How Gen Z banks.pdf', 't-customers', 'Interviews and survey results on how 18–25-year-olds use banking apps.'],
      ['Competitive landscape — e-wallets and digital banks.pptx', 't-customers', 'How Finx compares with the main e-wallets and digital banks.'],
      ['Partner integration guide — Merchant acquiring.pdf', 't-partners', 'How payment partners connect to Finx acquiring, from sandbox to go-live.'],
      ['Partner integration guide — Banking as a service.pdf', 't-partners t-api', 'Accounts, cards and transfers for partners building on Finx.'],
      ['Partner onboarding checklist.xlsx', 't-partners', 'Commercial, legal and technical steps to onboard a partner.'],
      ['Merchant discount rates 2026.xlsx', 't-pricing', 'Card and QR merchant discount rates by merchant category for 2026.', { upd: 300, due: -30 }],
      ['Retail account fee schedule 2026.pdf', 't-pricing', 'Fees for retail accounts in 2026; the 2027 schedule replaces it in January.', { upd: 310, due: -45 }],
      ['Biểu phí dịch vụ khách hàng cá nhân 2027.pdf', 't-pricing', 'Biểu phí dịch vụ áp dụng cho khách hàng cá nhân từ ngày 01/01/2027.', { vi: true, upd: 25 }],
      ['Release notes — Finx app 6.4.md', 't-roadmap', 'Scheduled transfers beta, faster QR scanning and accessibility fixes.', { upd: 45, verify: false }],
      ['Release notes — Finx app 6.5.md', 't-roadmap', 'Split bill, card freeze from the home screen and Vietnamese voice search.', { upd: 8, verify: false }],
      ['Product principles.pdf', 't-roadmap', 'Six principles every Finx product decision is checked against.'],
      ['OKRs — H2 2026 Product.xlsx', 't-roadmap', 'Product objectives and key results for H2 2026 with current status.'],
      ['Launch checklist.docx', 't-roadmap', 'Everything that must be true before a feature launches to every customer.'],
      ['Go-to-market — Virtual cards for SMEs.pptx', 't-customers t-partners', 'Positioning, pricing and launch plan for SME virtual cards.'],
    ]);
    gen('kb-fx-pol', [
      ['Annual Leave Policy.pdf', 't-hr', 'Leave entitlement by years of service, carry-over and how to book leave.'],
      ['Sick Leave & Medical Insurance.pdf', 't-hr', 'Paid sick days, social insurance and the private health plan.'],
      ['Parental Leave Policy.pdf', 't-hr', 'Maternity and paternity leave beyond the Labour Code minimum.'],
      ['Public holidays 2027.pdf', 't-hr', 'Public holidays in 2027, including the Lunar New Year and National Day breaks.', { upd: 14 }],
      ['Code of Conduct.pdf', 't-conduct', 'How we work with customers, partners and each other.', { id: 'fx-pol-conduct', verify: true }],
      ['Anti-bribery & Gifts Policy.pdf', 't-conduct', 'Which gifts and hospitality you may give or accept, and how to declare them.'],
      ['Whistleblowing Procedure.pdf', 't-conduct', 'How to raise a concern confidentially and how it is handled.'],
      ['Home office equipment allowance.pdf', 't-hybrid', 'What Finx pays for home office equipment and how to claim it.'],
      ['Laptops & mobile devices — IT acceptable use.pdf', 't-hybrid t-conduct', 'Rules for company laptops and phones, including travel and loss.'],
      ['Bring your own device (BYOD) guideline.pdf', 't-hybrid', 'When a personal phone may access company email and chat.'],
      ['Learning & development budget.pdf', 't-hr', 'The yearly learning budget per person and how to use it.'],
      ['Performance review cycle 2026.pdf', 't-hr', 'Timeline and steps for the 2026 mid-year and year-end reviews.'],
      ['Employee referral programme.pdf', 't-hr', 'Referral bonuses by role level and when they are paid.'],
      ['Domestic per diem table 2026.xlsx', 't-travel', 'Daily allowances for business trips within Vietnam, by city.'],
      ['How to submit an expense claim.pdf', 't-travel', 'Submitting receipts in the expense app and getting reimbursed.'],
      ['Quy định làm việc kết hợp (Hybrid).pdf', 't-hybrid', 'Bản tiếng Việt của chính sách làm việc kết hợp.', { vi: true, upd: 90 }],
      ['Nội quy lao động.pdf', 't-conduct', 'Nội quy lao động của Finx đã đăng ký với cơ quan quản lý lao động.', { vi: true }],
      ['First week checklist.docx', 't-onboarding', 'What to do in your first five days, day by day.'],
      ['IT accounts & access for new joiners.pdf', 't-onboarding', 'Which accounts you get on day one and how to ask for more.', { id: 'fx-pol-itacc' }],
      ['Benefits overview 2026.pptx', 't-hr', 'Every Finx benefit on one page: insurance, leave, learning and wellbeing.'],
      ['Office guide — Ho Chi Minh City HQ.pdf', 't-hybrid', 'Floors, meeting rooms, parking and security at the Ho Chi Minh City office.'],
      ['Office guide — Hanoi.pdf', 't-hybrid', 'Getting around the Hanoi office.'],
      ['Business travel booking — how to.pdf', 't-travel', 'Booking flights and hotels through the travel desk.'],
    ]);
    gen('kb-fx-lead', [
      ['Board pack — Q3 2026.pdf', 't-roadmap', 'Q3 results, risks and decisions for the board.', { verify: false, upd: 20 }],
      ['Headcount plan 2027.xlsx', 't-roadmap', 'Approved and planned roles by department for 2027.', { verify: false }],
      ['Leadership offsite notes — October 2026.docx', 't-roadmap', 'Decisions and open questions from the October offsite.', { verify: false, upd: 16 }],
      ['Capital adequacy forecast 2027.xlsx', 't-regulatory', 'Projected capital ratios under base and stress scenarios.', { verify: false }],
      ['Strategic partnerships pipeline — confidential.pdf', 't-partners', 'Partnership discussions in progress and where each one stands.', { verify: false }],
    ]);
    D.docs.forEach(d => { if (d.views == null && !kbById(d.kb)?.personal) d.views = views(); });
    // Chargeback procedures live in their own folder of the operations library (Taxonomy rule on t-cards).
    D.docs.filter(d => /^SOP — Chargeback evidence pack|^Dispute reason codes/.test(d.name)).forEach(d => { d.path = `Banking Operations / Procedures / Cards & disputes / Chargebacks / ${d.name}`; });

    /* ── Knowledge map: Area (collection) › Section › Subsection › Folder, following the sources' own folders ── */
    D.folders = [];
    const adr = (...n) => n.map(x => 'fx-eng-adr' + String(x).padStart(3, '0'));
    tree('kb-fx-eng', [
      ['f-fx-eng-adr', null, 'Architecture decisions', ['Tech radar — H2 2026', 'Service catalog'], { desc: 'Every ADR, by area. Superseded ones stay for history.' }],
      ['f-fx-eng-adr-data', 'f-fx-eng-adr', 'Data & storage', adr(1, 14, 15, 18, 23, 28, 37, 39, 40, 41)],
      ['f-fx-eng-adr-events', 'f-fx-eng-adr', 'Events & messaging', adr(8, 12, 19, 24, 25, 27, 38)],
      ['f-fx-eng-adr-api', 'f-fx-eng-adr', 'APIs', adr(3, 5, 21, 31, 32)],
      ['f-fx-eng-adr-infra', 'f-fx-eng-adr', 'Infrastructure & security', adr(2, 7, 22, 29, 30, 35)],
      ['f-fx-eng-adr-delivery', 'f-fx-eng-adr', 'Delivery & reliability', adr(4, 9, 11, 17, 26, 33, 34, 36)],
      ['f-fx-eng-cbm', null, 'Core Banking Modernization', ['fx-eng-cbmarch'], { desc: 'Moving accounts, ledger and payments off the legacy core.' }],
      ['f-fx-eng-cbm-w2', 'f-fx-eng-cbm', 'Wave 2 — Ledger read path', ['fx-eng-cbmplan']],
      ['f-fx-eng-cbm-stream', 'f-fx-eng-cbm-w2', 'Streaming platform evaluation', ['fx-eng-eval-kafka', 'fx-eng-eval-pulsar', 'fx-eng-eval-msk']],
      ['f-fx-eng-handbook', null, 'Handbook', ['fx-eng-handbook', 'Engineering career ladder', 'Code review guidelines'], { desc: 'How engineering works at Finx.' }],
      ['f-fx-eng-start', 'f-fx-eng-handbook', 'Getting started', ['Local development setup', 'Hướng dẫn thiết lập môi trường phát triển']],
      ['f-fx-eng-guides', null, 'Platform guides', [], { desc: 'Building, shipping and running services on the platform.' }],
      ['f-fx-eng-build', 'f-fx-eng-guides', 'Build & deploy', ['CI/CD pipeline guide', 'Kubernetes deployment guide', 'Terraform module standards', 'Dependency upgrade policy', 'Secure coding checklist']],
      ['f-fx-eng-apistd', 'f-fx-eng-guides', 'API standards', ['fx-eng-apiguide', 'API design guidelines — old wiki copy', 'Error code catalogue — public APIs']],
      ['f-fx-eng-rel', 'f-fx-eng-guides', 'Reliability & on-call', ['fx-eng-oncall', 'fx-eng-sev', 'Observability standards', 'SLO definitions — payment services', 'Load testing playbook', 'Disaster recovery plan — core banking', 'Incident retrospective template', 'Hướng dẫn trực sự cố cho kỹ sư mới']],
    ]);
    tree('kb-fx-pay', [
      ['f-fx-pay-rb', null, 'Runbooks', ['Payments on-call rota & escalation'], { desc: 'What to do when payments break, by area.' }],
      ['f-fx-pay-rb-gw', 'f-fx-pay-rb', 'Gateway & cards', ['fx-pay-runbook', 'Runbook — Acquirer certificate rotation', 'Runbook — 3-D Secure failures']],
      ['f-fx-pay-rb-transfers', 'f-fx-pay-rb', 'Transfers & QR', ['fx-pay-rb-napas', 'fx-pay-rb-qr']],
      ['f-fx-pay-rb-settle', 'f-fx-pay-rb', 'Settlement & ledger', ['Runbook — Settlement file not received', 'Runbook — Refund queue backlog', 'fx-pay-rb-ledger']],
      ['f-fx-pay-api', null, 'API reference', ['fx-pay-api'], { desc: 'Payments, refunds and merchant APIs.' }],
      ['f-fx-pay-api-v3', 'f-fx-pay-api', 'Payments API v3', ['Payments API v3 — Webhooks', 'Payments API v3 — Error codes', 'Refunds API reference']],
      ['f-fx-pay-api-partner', 'f-fx-pay-api', 'Merchant & partner APIs', ['VietQR merchant API reference', 'Partner bank adapter guide', 'Merchant onboarding — technical checklist', 'Chargeback API integration notes']],
      ['f-fx-pay-api-old', 'f-fx-pay-api', 'Deprecated', ['Payouts API reference v2 (deprecated)'], { level: 'Folder' }],
      ['f-fx-pay-design', null, 'Designs', ['Payment state machine', 'NAPAS settlement file format', 'Design — Tokenization service v2', 'Design — Smart routing between acquirers']],
      ['f-fx-pay-pm', null, 'Postmortems', [], { desc: 'What went wrong, why, and what changed after.' }],
      ['f-fx-pay-pm-2026', 'f-fx-pay-pm', '2026', ['fx-pay-postmortem', 'Postmortem — NAPAS timeout spike, 2 Sep', 'Postmortem — Duplicate refunds, 21 Aug', 'Postmortem — Acquirer certificate expiry, 3 Jul', 'Postmortem — Ledger lag during the 9.9 sale'], { level: 'Folder' }],
    ]);
    tree('kb-fx-data', [
      ['f-fx-data-metrics', null, 'Metrics', ['fx-data-mau', 'Metric definitions — Transaction success rate', 'Metric definitions — Payment volume (GMV)', 'Metric definitions — Customer churn', 'fx-data-fraudloss', 'Metric definitions — Active customers (draft 2025)'], { desc: 'The official definition behind every number.' }],
      ['f-fx-data-dwh', null, 'Warehouse', ['fx-data-dict'], { desc: 'Tables, pipelines and the rules for building them.' }],
      ['f-fx-data-tables', 'f-fx-data-dwh', 'Tables', ['fx-data-txn', 'Table — dwh.dim_customer', 'Table — dwh.fact_card_auth', 'fx-data-settle', 'Table — mart.daily_kpis']],
      ['f-fx-data-pipes', 'f-fx-data-dwh', 'Pipelines & standards', ['fx-data-dbt', 'Airflow DAG conventions', 'Data quality checks — standard']],
      ['f-fx-data-dash', null, 'Dashboards', ['Dashboard guide — Payments health', 'fx-data-dashfraud']],
      ['f-fx-data-reg', 'f-fx-data-dash', 'Regulatory reporting', ['Dashboard guide — SBV regulatory reporting', 'SBV monthly payment statistics — report spec', 'Hướng dẫn lập báo cáo giao dịch hằng tháng']],
      ['f-fx-data-models', null, 'Models', ['fx-data-mrm', 'Credit scoring model v3 — Model card', 'Feature store guide'], { desc: 'Model cards and the rules every model follows.' }],
      ['f-fx-data-fraud', 'f-fx-data-models', 'Fraud', ['fx-data-fraud', 'fx-data-fraudv1']],
      ['f-fx-data-gov', null, 'Governance', ['Data access tiers & masking', 'Data retention schedule']],
    ]);
    tree('kb-fx-ops', [
      ['f-fx-ops-proc', null, 'Procedures', ['Operations escalation contacts'], { desc: 'How the operations floor runs payments, cards and accounts.' }],
      ['f-fx-ops-pay', 'f-fx-ops-proc', 'Payments & settlement', ['fx-ops-cutoff', 'Payment cut-off times (2025)', 'SOP — Failed NAPAS transfer investigation', 'Settlement holiday calendar 2027', 'Bảng đối soát quyết toán NAPAS tháng 10']],
      ['f-fx-ops-recon', 'f-fx-ops-proc', 'Reconciliation', ['fx-ops-recon', 'SOP — Merchant settlement exceptions', 'SOP — End-of-day balancing', 'Quy trình đối soát giao dịch NAPAS', 'Hướng dẫn đối soát giao dịch QR cuối ngày', 'Daily operations checklist']],
      ['f-fx-ops-cards', 'f-fx-ops-proc', 'Cards & disputes', ['fx-ops-dispute', 'Quy trình xử lý tra soát, khiếu nại thẻ', 'SOP — Card replacement & PIN reset', 'SOP — Refund approval limits', 'Customer complaint handling procedure']],
      ['f-fx-ops-cb', 'f-fx-ops-cards', 'Chargebacks', ['SOP — Chargeback evidence pack', 'Dispute reason codes — Visa & Mastercard', 'fx-ops-scan']],
      ['f-fx-ops-kyc', 'f-fx-ops-proc', 'KYC & accounts', ['SOP — KYC document review', 'SOP — eKYC manual review queue', 'SOP — Account closure', 'SOP — Suspicious transaction escalation', 'KYC risk rating matrix']],
    ]);
    tree('kb-fx-sec', [
      ['f-fx-sec-pol', null, 'Published policies', ['Information Security Policy'], { desc: 'The security policy and the standards under it.' }],
      ['f-fx-sec-pol-access', 'f-fx-sec-pol', 'Access & acceptable use', ['fx-sec-access', 'Password & Authentication Standard', 'Acceptable Use Policy']],
      ['f-fx-sec-pol-data', 'f-fx-sec-pol', 'Data protection', ['fx-sec-privacy', 'Data Classification Standard', 'Encryption & Key Management Standard', 'Nghị định 13/2023 — Hướng dẫn áp dụng nội bộ']],
      ['f-fx-sec-pol-ops', 'f-fx-sec-pol', 'Secure operations', ['Logging & Monitoring Standard', 'Vulnerability Management Standard', 'Secure SDLC Standard', 'Change Management Policy', 'fx-sec-vendor', 'fx-sec-exception', 'Phishing simulation results — Q3 2026']],
      ['f-fx-sec-pol-inc', 'f-fx-sec-pol', 'Incidents & continuity', ['fx-sec-incident', 'Business Continuity Policy', 'Security incident report template', 'Tabletop exercise — ransomware, Sep 2026']],
      ['f-fx-sec-ctrl', null, 'Controls', ['fx-sec-pci', 'fx-sec-ac04', 'Control — CM-02 Production change approval', 'fx-sec-lm01', 'Control — VM-03 Critical patches within 14 days'], { desc: 'Each control with how it is run and evidenced.' }],
      ['f-fx-sec-pcidss', 'f-fx-sec-ctrl', 'PCI DSS assessment', ['fx-sec-scope', 'PCI DSS — Requirement 8 implementation notes']],
      ['f-fx-sec-evidence', 'f-fx-sec-pcidss', 'Evidence 2026', ['PCI DSS — Report on Compliance 2026 (summary)', 'fx-sec-ev-q3', 'fx-sec-pentest']],
      ['f-fx-sec-reg', null, 'Regulations', ['Regulatory reporting calendar 2027'], { desc: 'SBV circulars and Vietnamese law in plain language.' }],
      ['f-fx-sec-reg-sbv', 'f-fx-sec-reg', 'SBV circulars', ['SBV Circular 09/2020 — Information system security (summary)', 'SBV Circular 18/2024 — Bank card operations (summary)', 'SBV Circular 50/2024 — Online service safety (summary)', 'Tóm tắt Thông tư 09/2020/TT-NHNN về an toàn hệ thống thông tin']],
      ['f-fx-sec-reg-law', 'f-fx-sec-reg', 'Laws & decrees', ['Decree 13/2023 — Personal data protection (summary)', 'AML obligations — summary of the 2022 law']],
    ]);
    tree('kb-fx-prod', [
      ['f-fx-prod-strategy', null, 'Roadmap & strategy', ['fx-prod-roadmap', 'Product principles', 'OKRs — H2 2026 Product'], { desc: 'Where the product is going and why.' }],
      ['f-fx-prod-prd', 'f-fx-prod-strategy', 'PRDs', ['PRD — Scheduled transfers', 'PRD — Split bill in QR payments', 'PRD — Virtual cards for SMEs', 'PRD — Instant account opening with eKYC', 'PRD — Merchant dashboard v2']],
      ['f-fx-prod-briefs', 'f-fx-prod-strategy', 'Briefs', ['Brief — Buy now, pay later pilot', 'Brief — Cross-border QR with Thailand and Cambodia']],
      ['f-fx-prod-market', null, 'Customers & market', ['Market sizing — SME payments in Vietnam 2027', 'Customer research — How Gen Z banks', 'Competitive landscape — e-wallets and digital banks', 'Go-to-market — Virtual cards for SMEs']],
      ['f-fx-prod-pricing', null, 'Pricing', ['fx-prod-pricing', 'Biểu phí dịch vụ khách hàng cá nhân 2027', 'Merchant discount rates 2026', 'Retail account fee schedule 2026'], { desc: 'Customer and merchant fees, current and past.' }],
      ['f-fx-prod-partners', null, 'Partners', ['Partner integration guide — Merchant acquiring', 'Partner integration guide — Banking as a service', 'Partner onboarding checklist']],
      ['f-fx-prod-launch', null, 'Launches', ['Launch checklist', 'Release notes — Finx app 6.4', 'Release notes — Finx app 6.5']],
    ]);
    tree('kb-fx-pol', [
      ['f-fx-pol-start', null, 'Getting started', ['fx-pol-onboarding', 'First week checklist', 'fx-pol-itacc'], { desc: 'Your first weeks at Finx.' }],
      ['f-fx-pol-leave', null, 'Leave & benefits', ['Benefits overview 2026', 'Annual Leave Policy', 'Sick Leave & Medical Insurance', 'Parental Leave Policy', 'Public holidays 2027']],
      ['f-fx-pol-growth', null, 'Pay & growth', ['Learning & development budget', 'Performance review cycle 2026', 'Employee referral programme']],
      ['f-fx-pol-work', null, 'Hybrid work & offices', ['fx-pol-hybrid', 'Quy định làm việc kết hợp (Hybrid)', 'Home office equipment allowance', 'Laptops & mobile devices — IT acceptable use', 'Bring your own device (BYOD) guideline'], { desc: 'Office days, equipment and the offices themselves.' }],
      ['f-fx-pol-offices', 'f-fx-pol-work', 'Offices', ['Office guide — Ho Chi Minh City HQ', 'Office guide — Hanoi']],
      ['f-fx-pol-conduct', null, 'Conduct', ['fx-pol-conduct', 'Anti-bribery & Gifts Policy', 'Whistleblowing Procedure', 'Nội quy lao động']],
      ['f-fx-pol-travel', null, 'Travel & expenses', ['fx-pol-travel', 'Domestic per diem table 2026', 'How to submit an expense claim', 'Business travel booking — how to']],
    ]);

    /* Reviewers' corrections to the pipeline's concepts (Documents → Review: a reviewer who changes the concepts):
       three reconciliation procedures the pipeline filed under Payments ("NAPAS", "QR", "settlement"). Two share
       "đối soát", which Classification → Suggestions → Learned from edits offers as a label of Reconciliation. */
    const opsDoc = name => D.docs.find(d => d.kb === 'kb-fx-ops' && d.name === name);
    D.reviewCorrections = [
      ['Hướng dẫn đối soát giao dịch QR cuối ngày.pdf', 'u-fx-lan', 0.2],
      ['Quy trình đối soát giao dịch NAPAS.pdf', 'u-fx-lan', 6],
      ['SOP — End-of-day balancing.pdf', 'u-fx-lan', 11],
    ].map(([name, by, days], i) => { const d = opsDoc(name); return { id: 'cc-fx-' + (i + 1), doc: d.id, title: d.name, from: ['t-payments'], to: ['t-recon'], by, at: P(days, 2) }; });
    tree('kb-fx-lead', [
      ['f-fx-lead-board', null, 'Board & leadership', ['Board pack — Q3 2026', 'Leadership offsite notes — October 2026', 'Strategic partnerships pipeline — confidential']],
      ['f-fx-lead-plans', null, 'Plans & budgets', ['fx-lead-budget', 'Headcount plan 2027', 'Capital adequacy forecast 2027']],
    ]);
    // A folder with its own access (inheritAccess = false): PCI evidence (pentest results, the latest assessment) is for Risk &
    // Compliance only, though everyone in Finx reads the rest of Security & Compliance.
    D.folders.find(f => f.id === 'f-fx-sec-evidence').own = { shares: [{ kind: 'group', id: 'g-fx-grc', role: 'owner' }] };
    // A bulk upload nobody has processed yet (1,200 scanned operations records): admins choose what to process —
    // by year — from Knowledge Studio → Documents → All → Not processed.
    D.folders.push({ id: 'f-fx-ops-upload', kb: 'kb-fx-ops', parent: null, name: 'Archive upload 2016–2025', order: 9, desc: 'Scanned and exported operations records, uploaded in bulk and processed in batches.' });
    const Y = k => 2016 + (k % 10), BANKS = ['Vietcombank', 'BIDV', 'Techcombank', 'VPBank', 'MB'];
    seedBulkUpload({ kb: 'kb-fx-ops', folder: 'f-fx-ops-upload', prefix: 'fx-up', n: 1200, by: 'Võ Thị Lan', daysAgo: 1, templates: [
      k => `Daily reconciliation report — ${String((k % 28) + 1).padStart(2, '0')}-${String((k % 12) + 1).padStart(2, '0')}-${Y(k)}.pdf`,
      k => `Settlement statement — ${BANKS[k % BANKS.length]} — ${Y(k)}-${String((k % 12) + 1).padStart(2, '0')}.pdf`,
      k => `Chargeback case file — CB-${Y(k)}-${String(k).padStart(4, '0')}.pdf`,
      k => `Biên bản đối soát giao dịch thẻ tháng ${(k % 12) + 1}-${Y(k)}.docx`,
      k => `Branch cash count — Branch ${(k % 40) + 1} — ${Y(k)}.xlsx`,
      k => `Operations incident note ${Y(k)}-${String(k).padStart(3, '0')}.md`,
    ] });

    /* ── Taxonomy detail: what each concept means, its scope note, alternative labels, examples and rules ── */
    taxonomy({
      't-cards': {
        desc: 'Card products and what happens when a cardholder disputes a payment: chargebacks, scheme rules, reason codes, card replacement.',
        scope: 'Use for card disputes, chargebacks, scheme timelines, card replacement and PINs.\nNot for merchant fees (Pricing & fees) or payment cut-offs (Payments & settlement).',
        alt: ['card complaint', 'reason code', 'cardholder dispute'],
        examples: ['fx-ops-dispute', 'SOP — Chargeback evidence pack.pdf', 'Dispute reason codes — Visa & Mastercard.xlsx'],
        rules: ['f-fx-ops-cb'],
      },
      't-pci': {
        desc: 'The Payment Card Industry Data Security Standard at Finx: scope, controls, evidence and the yearly assessment.',
        scope: 'Use for anything about protecting cardholder data and the PCI DSS assessment.\nNot for general security policies (Information security) unless they define PCI scope.',
        alt: ['card data security', 'cardholder data environment'],
        examples: ['fx-sec-pci', 'fx-sec-scope', 'PCI DSS — Requirement 8 implementation notes.md'],
        rules: ['f-fx-sec-pcidss'],
      },
      't-kyc': {
        desc: 'Knowing who the customer is: identity checks when an account opens, eKYC exceptions, AML screening and account closure.',
        scope: 'Use for identity verification, eKYC reviews, AML and suspicious-transaction escalation.\nNot for card disputes or general customer complaints.',
        alt: ['eKYC', 'customer due diligence', 'know your customer'],
        examples: ['SOP — KYC document review.pdf', 'SOP — eKYC manual review queue.pdf', 'KYC risk rating matrix.xlsx'],
      },
      't-payments': {
        desc: 'How money moves: NAPAS 247 and batch transfers, QR and card settlement, cut-off times and limits.',
        scope: 'Use for transfers, settlement windows, cut-offs and payment limits.\nNot for reconciling the ledger afterwards (Reconciliation).',
        alt: ['interbank transfer', 'settlement window'],
        examples: ['fx-ops-cutoff', 'fx-pay-rb-napas'],
      },
      't-recon': {
        desc: 'Matching the ledger against NAPAS, acquirer and bank statement files every day, and clearing the breaks.',
        alt: ['nostro', 'suspense account'],
        examples: ['fx-ops-recon', 'SOP — End-of-day balancing.pdf'],
      },
      't-arch': {
        desc: 'Decisions that shape Finx systems for years: ADRs, target architecture and design reviews.',
        scope: 'Use for decision records and design reviews.\nNot for how-to guides on one tool (Developer tooling, Cloud & infrastructure).',
        alt: ['architecture decision record', 'design decision'],
        examples: ['fx-eng-adr027', 'fx-eng-adr031'],
        rules: ['f-fx-eng-adr'],
      },
      't-incident': {
        desc: 'Declaring, running and learning from incidents: severity levels, communication, SBV notification and postmortems.',
        alt: ['outage', 'post-incident review'],
        examples: ['fx-sec-incident', 'fx-pay-postmortem', 'fx-eng-sev'],
        rules: ['f-fx-pay-pm'],
      },
      't-privacy': {
        desc: 'Protecting customers’ personal data: Decree 13 obligations, masking, consent and access to PII.',
        alt: ['data protection', 'pdpd'],
        examples: ['fx-sec-privacy'],
      },
      't-hybrid': {
        desc: 'Where and how we work: office days, team days, home office equipment and the offices themselves.',
        scope: 'Use for office attendance, remote work and office guides.\nNot for leave or holidays (Leave & benefits).',
        alt: ['work from home', 'wfh'],
        examples: ['fx-pol-hybrid', 'Home office equipment allowance.pdf'],
      },
      't-metrics': {
        desc: 'The official definitions behind every number Finx reports, and the dashboards that show them.',
        alt: ['metric dictionary', 'kpi definition'],
        examples: ['fx-data-mau'],
      },
    });

    /* ── Saved, recent, views ── */
    D.saved = {
      'u-fx-khoa': ['fx-pay-runbook', 'fx-eng-adr031', 'fx-sec-access', 'fx-pay-api'],
      'u-fx-ha': ['fx-sec-incident', 'fx-eng-cbmarch', 'fx-pay-postmortem'],
      'u-fx-bao': ['fx-data-mau', 'fx-data-dict', 'fx-data-fraud'],
      'u-fx-lan': ['fx-sec-access', 'fx-sec-pci', 'fx-sec-vendor'],
    };
    D.recent = {
      'u-fx-khoa': [{ doc: 'fx-sec-access', at: P(0, 1) }, { doc: 'fx-pay-rb-qr', at: P(0, 5) }, { doc: 'fx-eng-adr031', at: P(2) }, { doc: 'fx-ops-cutoff', at: P(4) }, { doc: 'fx-pay-api', at: P(5) }],
      'u-fx-ha': [{ doc: 'fx-eng-eval-msk', at: P(0, 3) }, { doc: 'fx-pay-runbook', at: P(0, 6) }, { doc: 'fx-eng-cbmplan', at: P(1) }, { doc: 'fx-sec-incident', at: P(2) }],
      'u-fx-bao': [{ doc: 'fx-data-fraud', at: P(0, 2) }, { doc: 'fx-data-mau', at: P(0, 9) }, { doc: 'fx-data-settle', at: P(1) }, { doc: 'fx-sec-privacy', at: P(3) }],
      'u-fx-lan': [{ doc: 'fx-sec-pci', at: P(0, 1) }, { doc: 'fx-sec-incident', at: P(1, 2) }, { doc: 'fx-sec-vendor', at: P(2) }],
    };
    D.views = {
      'u-fx-khoa': [{ id: 'vw-fx-1', name: 'Payments runbooks', query: 'kb=kb-fx-pay&q=runbook', created: P(20) }],
      'u-fx-ha': [{ id: 'vw-fx-2', name: 'Architecture decisions', query: 'subject=t-arch&sort=updated', created: P(30) }],
      'u-fx-bao': [{ id: 'vw-fx-3', name: 'Metric definitions', query: 'subject=t-metrics', created: P(15) }],
      'u-fx-lan': [{ id: 'vw-fx-4', name: 'Due for review', query: 'trust=review', created: P(25) }],
    };
    D.dupDismissed = [];
  });
})();

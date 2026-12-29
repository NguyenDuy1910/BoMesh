'use strict';
/* The admin area's shared parts and the AI usage pages (docs/ADMIN.md; styles pages/admin.css; web components/admin and
   modules/ai-usage). One frame for workspace administration and the platform console: header, figures, chart, meter, lines.
   Limits count tokens; money is shown only where a provider's own API states it. */
(() => {
  /* ═══════════════ Shared parts ═══════════════ */
  /** The page's own header: its name, one line on where things stand, its actions. The top row peeks the name once it has left. */
  function adminHeader({ title, meta = '', actions = '', extra = '', heading = '' }) {
    S.head = { title, extra: '', actions: '', center: '', meta: '', hero: true, heading: '' };
    return `<header class="adm-head" id="page-hero"><div class="adm-head__text"><div class="row gap-8">${heading || `<h1 class="adm-head__title">${esc(title)}</h1>`}${extra}</div>${meta ? `<p class="adm-head__meta">${meta}</p>` : ''}</div>${actions ? `<div class="adm-head__actions">${actions}</div>` : ''}</header>`;
  }
  /** Figures in one panel: [{ label, value, unit, note, tone, meter, href, tip }]. */
  const stats = cells => `<div class="adm-stats" style="--n:${cells.length}">${cells.map(c => {
    const inner = `<span class="adm-stat__label">${esc(c.label)}</span><span class="adm-stat__value">${c.value}${c.unit ? ` <span class="adm-stat__unit">${esc(c.unit)}</span>` : ''}</span>${c.meter != null ? meter(c.meter, c.label) : ''}${c.note ? `<span class="${cx('adm-stat__note', c.tone && 'adm-stat__note--' + c.tone)}">${c.note}</span>` : ''}`;
    return c.href ? `<a class="adm-stat" href="#${c.href}">${inner}</a>` : `<div class="adm-stat">${inner}</div>`;
  }).join('')}</div>`;
  const levelOf = p => (p >= 100 ? 'full' : p >= 80 ? 'near' : '');
  function meter(p, label) { const l = levelOf(p); return `<div class="${cx('adm-meter', l && 'adm-meter--' + l)}" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(p))}"><span class="adm-meter__fill" style="width:${Math.min(100, p)}%"></span></div>`; }
  const panel = (title, body, { note = '', actions = '', flush = false, cls = '' } = {}) => `<section class="${cx('adm-panel', cls)}"><div class="adm-panel__head"><div class="grow"><h2 class="adm-panel__title">${esc(title)}</h2>${note ? `<p class="adm-panel__note">${note}</p>` : ''}</div>${actions}</div><div class="${cx('adm-panel__body', flush && 'adm-panel__body--flush')}">${body}</div></section>`;
  const block = (title, body, actions = '') => `<section class="adm-block"><div class="adm-block__head"><h2 class="adm-block__title">${esc(title)}</h2>${actions}</div>${body}</section>`;
  /** One line of a panel: { mark, title, note, end, href, act, data }. */
  const lines = list => `<div class="adm-lines">${list.map(l => {
    const inner = `${l.mark ? `<span class="adm-line__mark adm-line__mark--${l.mark}" aria-hidden="true"></span>` : l.dot ? `<span class="adm-dot ${l.dot}" aria-hidden="true"></span>` : ''}<span class="adm-line__text"><span class="adm-line__title">${l.title}</span>${l.note ? `<br><span class="adm-line__note">${l.note}</span>` : ''}</span><span class="adm-line__end">${l.end || ''}${l.href || l.act ? ic('chevron-right', 'i-sm') : ''}</span>`;
    const cls = cx('adm-line', l.split && 'adm-line--split');
    return l.href ? `<a class="${cls}" href="#${l.href}">${inner}</a>` : l.act ? `<button type="button" class="${cls}" ${l.act}>${inner}</button>` : `<div class="${cls}">${inner}</div>`;
  }).join('')}</div>`;

  /** A round top for the axis: 1, 2 or 5 × 10ⁿ, so its three lines are numbers people say. */
  function niceMax(v) { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 3, 4, 5, 6, 8, 10].map(k => k * p).find(x => x >= v); }
  /** 1 234 567 → 1,2 triệu / 1.2M; whole numbers under ten thousand. */
  const compact = n => new Intl.NumberFormat(S.lang === 'en' ? 'en-US' : 'vi-VN', n >= 10000 ? { notation: 'compact', compactDisplay: isVi() ? 'long' : 'short', maximumFractionDigits: 1 } : {}).format(n);
  const usd = n => new Intl.NumberFormat(S.lang === 'en' ? 'en-US' : 'vi-VN', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);
  /** Columns by day: days [{ label, parts: [n…], future }], keys [{ label, cls }]. */
  function chart({ days, keys, label, fmt = compact, ticks = [] }) {
    const total = d => d.parts.reduce((a, b) => a + b, 0), max = niceMax(Math.max(...days.map(total), 0)), any = days.some(d => total(d) > 0);
    const at = [0, 0.5, 1];
    const col = d => {
      if (d.future) return '<div class="adm-chart__day adm-chart__day--future" aria-hidden="true"></div>';
      const sum = total(d), rows = keys.length > 1 ? keys.map((k, i) => d.parts[i] ? `<span><span class="row gap-6"><i class="adm-dot ${k.cls}"></i>${esc(k.label)}</span>${fmt(d.parts[i])}</span>` : '').join('') : '';
      return `<div class="adm-chart__day" tabindex="0" aria-label="${esc(d.label)}: ${fmt(sum)}"><div class="adm-chart__tip" aria-hidden="true"><b>${esc(d.label)}</b>${rows}<span>${keys.length > 1 ? 'Total' : esc(keys[0].label)} <span class="medium">${fmt(sum)}</span></span></div><div class="adm-chart__bar" style="height:${sum ? Math.max(1, (sum / max) * 100) : 0}%">${keys.map((k, i) => d.parts[i] ? `<div class="adm-chart__seg ${k.cls}" style="flex:${d.parts[i]} 0 0"></div>` : '').reverse().join('')}</div></div>`;
    };
    return `<div class="adm-chart" role="group" aria-label="${esc(label)}"><div class="adm-chart__y" aria-hidden="true"><i>${fmt(max / 2).length > fmt(max).length ? fmt(max / 2) : fmt(max)}</i>${at.map(a => `<span style="bottom:${a * 100}%">${fmt(max * a)}</span>`).join('')}</div><div class="adm-chart__plot">${at.map(a => `<div class="adm-chart__line" style="bottom:${a * 100}%"></div>`).join('')}${days.map(col).join('')}${any ? '' : '<div class="adm-chart__empty">Nothing yet this month</div>'}</div><div class="adm-chart__x" aria-hidden="true">${ticks.map(t => `<span>${esc(t)}</span>`).join('')}</div></div>`;
  }
  const legend = keys => `<div class="adm-key">${keys.map(k => `<span><i class="adm-dot ${k.cls}"></i>${esc(k.label)}</span>`).join('')}</div>`;
  /** The figures and the row under them while they load, built from their own boxes (web `AdminSkeleton`). */
  const skeleton = () => {
    const line = (w, h = 12) => `<span class="skeleton skeleton--line" style="width:${w}%;height:${h}px"></span>`;
    const stat = `<div class="adm-stat"><span class="adm-stat__label">${line(48)}</span><span class="adm-stat__value">${line(34, 22)}</span><span class="adm-stat__note">${line(60, 10)}</span></div>`;
    const pan = `<section class="adm-panel"><div class="adm-panel__body">${[52, 88, 74, 92, 66, 80].map(w => line(w)).join('')}</div></section>`;
    return `<div class="adm-skel" aria-busy="true" aria-label="Loading"><div class="adm-stats">${stat.repeat(4)}</div><div class="adm-row adm-row--main">${pan}${pan}</div></div>`;
  };
  X.adm = { skeleton, header: adminHeader, stats, meter, panel, block, lines, chart, legend, compact, usd, levelOf };

  /* ═══════════════ Sample data: what the APIs answer ═══════════════ */
  const M1 = 1e6;
  const PURPOSES = [{ id: 'CHAT', label: 'Chat', cls: 'adm-c1' }, { id: 'QUIZ', label: 'Quizzes', cls: 'adm-c2' }, { id: 'REPORT', label: 'Reports', cls: 'adm-c3' }, { id: 'SEARCH', label: 'Search', cls: 'adm-c4' }];
  const today = new Date(), DAY_OF = today.getUTCDate(), DAYS_IN = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();
  const MONTH = today.getUTCMonth() + 1, resetLabel = `1/${MONTH === 12 ? 1 : MONTH + 1}`;
  const wave = (i, seed) => 0.55 + 0.45 * Math.abs(Math.sin(i * 1.7 + seed)) - (i % 7 > 4 ? 0.35 : 0);
  function monthOf(total, split = [0.52, 0.2, 0.22, 0.06], seed = 1) {
    const raw = Array.from({ length: DAY_OF }, (_, i) => Math.max(0.05, wave(i, seed))), sum = raw.reduce((a, b) => a + b, 0);
    return Array.from({ length: DAYS_IN }, (_, i) => ({ label: `${i + 1}/${MONTH}`, future: i >= DAY_OF, parts: i < DAY_OF ? split.map(s => Math.round((raw[i] / sum) * total * s)) : [0, 0, 0, 0] }));
  }
  const AI = () => (D.aiUsage ??= {
    limit: 40 * M1, memberLimit: 1.5 * M1, used: 26.4 * M1, documents: 8.9 * M1,
    members: [['Nguyễn Minh Anh', 1.5], ['Trần Quốc Huy', 1.31], ['Lê Thảo Vy', 0.94], ['Phạm Đức Long', 0.71], ['Võ Khánh Linh', 0.42], ['Đặng Hoài Nam', 0.18], ['Bùi Ngọc Hà', 0.05]].map(([name, used], i) => ({ id: 'm' + i, name, email: `${vnSlug(name)}@sv.ute.edu.vn`, used: used * M1, own: i === 1 ? 2 * M1 : null })),
  });
  const vnSlug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, '.');
  const PROVIDERS = [
    { id: 'openai', name: 'OpenAI', state: 'ACTIVE', uses: 'Answers, quizzes and reports', month: 18.42, day: 1.07, limit: 60, period: 'month', reset: resetLabel },
    { id: 'openrouter', name: 'OpenRouter', state: 'LIMIT_REACHED', uses: 'Reading scans, document context', month: 0, day: 0, limit: 30, left: 0, period: 'total', credit: 0.27 },
  ];

  /* ═══════════════ AI usage (workspace admins) ═══════════════ */
  const purposeLines = (split, total, docs) => lines([
    ...PURPOSES.map((p, i) => ({ dot: p.cls, title: esc(p.label), end: `<span>${compact(total * split[i])}</span><span class="muted t-sm">${Math.round(split[i] * 100)}%</span>`, split: true })),
    { dot: 'adm-c4', title: 'Document processing', note: 'Not counted against the limit', end: `<span>${compact(docs)}</span>`, split: true },
  ]);
  P.aiUsage = () => {
    const d = AI(), u = ui('aiu', { q: '' }), pct = (d.used / d.limit) * 100, split = [0.52, 0.2, 0.22, 0.06];
    const eff = m => m.own ?? d.memberLimit, over = d.members.filter(m => eff(m) && m.used >= eff(m));
    const rows = d.members.filter(m => matchesQ('aiu', m.name, m.email));
    const head = adminHeader({ title: 'AI usage', meta: `This month · counting starts again on ${resetLabel}`, actions: btn('Set limits', { v: 'primary', icon: 'sliders', act: 'aiu-limits' }) });
    const ok = () => `${stats([
      { label: 'Used this month', value: compact(d.used), unit: 'tokens', meter: pct, note: inLang(`${Math.round(pct)}% of ${compact(d.limit)}`, `${Math.round(pct)}% của ${compact(d.limit)}`), tone: pct >= 100 ? 'bad' : pct >= 80 ? 'warn' : '' },
      { label: 'At this pace', value: compact((d.used / DAY_OF) * DAYS_IN), unit: 'tokens', note: `by the end of the month` },
      { label: 'Limit per member', value: compact(d.memberLimit), unit: 'tokens', note: 'each month' },
      { label: 'Members at their limit', value: fmtNum(over.length), note: over.length ? esc(over[0].name) : 'Everyone can still ask', tone: over.length ? 'warn' : '' },
    ])}
      <div class="adm-row adm-row--main">${panel('Tokens by day', chart({ days: monthOf(d.used, split), keys: PURPOSES, label: 'Tokens by day', ticks: ['1/' + MONTH, `${Math.round(DAYS_IN / 2)}/${MONTH}`, `${DAYS_IN}/${MONTH}`] }), { actions: legend(PURPOSES) })}${panel('What it was used for', purposeLines(split, d.used, d.documents), { flush: true })}</div>
      ${block('Members', `${d.members.length > 6 || u.q ? `<div class="toolbar">${searchField({ uiKey: 'aiu', placeholder: 'Search by name or email' })}</div>` : ''}${rows.length ? table({
        label: 'AI use by member',
        head: th('Member') + th('Used this month') + th('Monthly limit', 'table__column--num') + th('', 'table__column--actions'),
        rows: rows.map(m => { const l = eff(m), p = l ? (m.used / l) * 100 : 0; return `<tr class="table__row"><td class="table__cell table__cell--primary"><div class="row gap-12">${avatar(m.name, 'sm')}<div class="stack"><span class="cell-title truncate">${esc(m.name)}</span><span class="cell-sub truncate">${esc(m.email)}</span></div></div></td>
          <td class="table__cell"><div class="adm-meter-cell">${meter(p, m.name)}<span class="adm-meter-cell__text">${compact(m.used)}</span></div></td>
          <td class="table__cell table__cell--num num" data-label="Limit">${compact(l)}${m.own != null ? '<br><span class="cell-sub">own limit</span>' : ''}</td>
          <td class="table__cell table__cell--actions">${iconBtn('pencil', 'Change limit', { size: 'sm', act: 'aiu-member', data: { id: m.id } })}</td></tr>`; }),
      }) : noMatches('aiu', [], 'members')}`)}`;
    return `<div class="page page--admin">${head}${gate({ ok, loading: skeleton, empty: ok, error: () => errorState({ title: 'AI usage didn’t load' }) })}</div>`;
  };
  A['aiu-limits'] = () => { S.ui.aiLim = { member: String(AI().memberLimit / M1) }; openModal('aiu-limits', {}); };
  M['aiu-limits'] = () => ({
    title: 'Limits', size: 'sm',
    body: `${field({ id: 'aiu-ml', label: 'Per member, each month', desc: 'Million tokens. Leave empty for no limit. About 250 questions per million.', control: input({ id: 'aiu-ml', bind: 'aiLim.member', type: 'number' }) })}
      <p class="t-sm muted mt-16">The whole workspace may use ${compact(AI().limit)} tokens a month. The platform sets this figure.</p>`,
    foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn('Save', { v: 'primary', act: 'aiu-limits-save' }),
  });
  A['aiu-limits-save'] = () => { AI().memberLimit = (+S.ui.aiLim.member || 0) * M1; closeModal(); refresh(); toast('Limits saved'); };
  A['aiu-member'] = el => { const m = AI().members.find(x => x.id === el.dataset.id); S.ui.aiMem = { id: m.id, v: m.own == null ? '' : String(m.own / M1) }; openModal('aiu-member', {}); };
  M['aiu-member'] = () => { const m = AI().members.find(x => x.id === S.ui.aiMem.id); return {
    title: `Limit for ${m.name}`, size: 'sm',
    body: field({ id: 'aiu-mv', label: 'Each month', desc: `Million tokens. Leave empty to use the limit of every member (${compact(AI().memberLimit)}); 0 stops their AI use.`, control: input({ id: 'aiu-mv', bind: 'aiMem.v', type: 'number' }) }),
    foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn('Save', { v: 'primary', act: 'aiu-member-save' }),
  }; };
  A['aiu-member-save'] = () => { const m = AI().members.find(x => x.id === S.ui.aiMem.id), v = S.ui.aiMem.v; m.own = v === '' ? null : +v * M1; closeModal(); refresh(); toast('Limit saved'); };

  /* ═══════════════ Platform: providers, overview, usage ═══════════════ */
  const PSTATE = { ACTIVE: ['Operational', 'success'], NEAR_LIMIT: ['Almost out', 'warning'], LIMIT_REACHED: ['Out of allowance', 'danger'] };
  function provider(p) {
    const left = p.left ?? p.limit - p.month, pctUsed = ((p.limit - left) / p.limit) * 100, [word, tone] = PSTATE[p.state];
    return `<section class="adm-panel"><div class="adm-panel__body adm-prov stack"><div class="adm-prov__top"><h3 class="adm-prov__name" translate="no">${esc(p.name)}</h3>${chip(word, { tone })}</div>
      <p class="adm-prov__figure">${usd(left)} <span class="adm-prov__of">left of ${usd(p.limit)}</span></p>${meter(pctUsed, p.name)}
      <dl class="adm-prov__facts"><div><dt>Today</dt><dd>${usd(p.day)}</dd></div><div><dt>This month</dt><dd>${usd(p.month)}</dd></div>${p.credit != null ? `<div><dt>Credit left</dt><dd>${usd(p.credit)}</dd></div>` : ''}<div><dt>Limit renews</dt><dd>${p.period === 'total' ? 'Doesn’t renew' : p.reset}</dd></div></dl>
      ${p.state === 'LIMIT_REACHED' ? `<p class="adm-prov__msg adm-prov__msg--bad">${esc(p.uses)} stopped. Raise the key’s limit or add credit.</p>` : `<p class="adm-prov__msg">${esc(p.uses)}</p>`}
      <div class="adm-prov__foot"><span>Asked just now</span>${btn('Open billing', { size: 'sm', v: 'secondary', icon: 'external', act: 'noop' })}</div></div></section>`;
  }
  const wsUse = () => D.pWorkspaces.filter(w => w.status !== 'archived').map((w, i) => ({ w, used: [26.4, 11.2, 7.8, 3.1, 0.4, 0][i % 6] * M1, limit: [40, 12, null, 10, 10, 10][i % 6] && [40, 12, null, 10, 10, 10][i % 6] * M1 })).sort((a, b) => b.used - a.used);
  const wsTable = rows => table({
    label: 'AI use by workspace', head: th('Workspace') + th('Used this month') + th('Monthly limit', 'table__column--num') + th('Questions, 30 days', 'table__column--num hide-md') + th('', 'table__column--actions'),
    rows: rows.map(r => `<tr class="table__row"><td class="table__cell table__cell--primary"><div class="row gap-12">${wsMark(r.w, 28)}<span class="cell-title truncate">${esc(r.w.name)}</span></div></td>
      <td class="table__cell"><div class="adm-meter-cell">${meter(r.limit ? (r.used / r.limit) * 100 : 0, r.w.name)}<span class="adm-meter-cell__text">${compact(r.used)}</span></div></td>
      <td class="table__cell table__cell--num num" data-label="Limit">${r.limit ? compact(r.limit) : '<span class="muted">No limit</span>'}</td><td class="table__cell table__cell--num num hide-md">${fmtNum(r.w.questions30)}</td>
      <td class="table__cell table__cell--actions">${iconBtn('pencil', 'Change limit', { size: 'sm', act: 'noop' })}</td></tr>`),
  });
  A.noop ??= () => {};
  P.pOverview = () => {
    const rows = wsUse(), used = rows.reduce((a, r) => a + r.used, 0), q = D.pWorkspaces.reduce((a, w) => a + w.questions30, 0), spend = PROVIDERS.reduce((a, p) => a + p.month, 0);
    const todo = [
      ...PROVIDERS.filter(p => p.state !== 'ACTIVE').map(p => ({ mark: 'bad', title: `${esc(p.name)} has used up its allowance`, note: `${esc(p.uses)} stopped until the limit is raised`, href: '/p/usage' })),
      ...rows.filter(r => r.limit && r.used / r.limit >= 0.8).map(r => ({ mark: r.used >= r.limit ? 'bad' : 'warn', title: `${esc(r.w.name)} has used ${Math.round((r.used / r.limit) * 100)}% of its AI limit`, href: '/p/usage' })),
      ...D.pServices.filter(s => s.status !== 'operational').map(s => ({ mark: 'warn', title: `${esc(s.name)} is not working normally`, href: '/p/health' })),
    ];
    const ok = () => `${stats([
      { label: 'Active workspaces', value: fmtNum(D.pWorkspaces.filter(w => w.status === 'active').length), note: `${fmtNum(D.pWorkspaces.reduce((a, w) => a + w.members, 0))} members`, href: '/p/workspaces' },
      { label: 'Questions, 30 days', value: fmtNum(q) },
      { label: 'AI used this month', value: compact(used), unit: 'tokens', href: '/p/usage' },
      { label: 'Provider spend this month', value: usd(spend), note: 'as the providers report it', href: '/p/usage' },
    ])}<div class="adm-row adm-row--main">${panel('Tokens by day', chart({ days: monthOf(used, [0.52, 0.2, 0.22, 0.06], 2), keys: PURPOSES, label: 'Tokens by day', ticks: ['1/' + MONTH, `${Math.round(DAYS_IN / 2)}/${MONTH}`, `${DAYS_IN}/${MONTH}`] }), { actions: legend(PURPOSES) })}${panel('Needs attention', todo.length ? lines(todo) : emptyState({ icon: 'check-circle', tone: 'success', title: 'Nothing needs you', compact: true }), { flush: true })}</div>
      ${block('Workspaces', wsTable(rows.slice(0, 5)), linkBtn('See all', { to: '/p/usage' }))}`;
    return `<div class="page page--admin">${adminHeader({ title: 'Overview', meta: todo.length ? inLang(`${plural(todo.length, 'thing')} need${todo.length === 1 ? 's' : ''} attention`, `${todo.length} việc cần chú ý`) : 'Everything is running' })}${gate({ ok, loading: () => skelCards(4) + skelRows(6), empty: ok, error: () => errorState({ title: 'The overview didn’t load' }) })}</div>`;
  };
  P.pUsage = () => {
    const rows = wsUse(), used = rows.reduce((a, r) => a + r.used, 0), split = [0.52, 0.2, 0.22, 0.06];
    const ok = () => `<div class="adm-row adm-row--third" style="margin-top:0">${PROVIDERS.map(provider).join('')}</div>
      <div class="adm-row adm-row--main">${panel('Tokens by day', chart({ days: monthOf(used, split, 2), keys: PURPOSES, label: 'Tokens by day', ticks: ['1/' + MONTH, `${Math.round(DAYS_IN / 2)}/${MONTH}`, `${DAYS_IN}/${MONTH}`] }), { actions: legend(PURPOSES) })}${panel('What it was used for', purposeLines(split, used, used * 0.34), { flush: true })}</div>
      ${block('Workspaces', wsTable(rows))}`;
    return `<div class="page page--admin">${adminHeader({ title: 'AI usage', meta: `This month · counting starts again on ${resetLabel}`, actions: btn('Export CSV', { icon: 'download', act: 'pf-usage-export' }) + btn('Refresh', { icon: 'refresh', act: 'pf-ai-refresh' }) })}${gate({ ok, loading: () => skelCards(3) + skelRows(6), empty: ok, error: () => errorState({ title: 'AI usage didn’t load' }) })}</div>`;
  };
  A['pf-ai-refresh'] = () => toast('Up to date');
})();

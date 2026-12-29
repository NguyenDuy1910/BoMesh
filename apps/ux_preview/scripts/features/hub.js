/* Knowledge: Browse (/knowledge) — the organization's knowledge, found the way people think about it.
   One wide search on top. Landing: "Explore by" — one lens per classification scheme (Lĩnh vực · Nghiệp vụ · Loại tài
   liệu · Đối tượng on campus, a single Subject in enterprise): the lens's top concepts as tiles with their counts, what
   they mean and their busiest narrower concepts, so a newcomer sees at once what the workspace holds and where; then the
   documents, newest first. Choosing one concept turns the page into that concept's page: where it sits (its broader
   path, other parents), what it means (definition, the other names people use), where to go next (narrower concepts
   with counts, related concepts) — then the documents, refined by the other schemes. Filters sit right above the
   results as one button per classification scheme (popovers of checkboxes with counts; OR within a scheme, AND across
   schemes); format, updated, trust, owner and the rest are More filters. A search is read for the concepts it names
   (interpretQuery, conversation_loop.md "Knowledge retrieval"): each shows as a removable chip with the words that named
   it when they are another of its names, and documents filed under it rank first — a boost, never a filter. A term with
   several meanings offers one chip per meaning and splits the results into one group per meaning until one is picked.
   The URL holds the result set (q, filters, sort, view; by = the lens; ignore = concept ids the reader set aside,
   pick = the meanings chosen or `all`), so every set is linkable and can be saved as a view (the Views menu in the
   results header). A collection is a filter (kb=); a locked one offers Request access. Model: core/catalog.js.
   Pieces: X.res (resources.js). Exports X.cat (the query reading, for /search).
   Actions: cat-*. Popovers: cat-f (data-f = facet id | more | all). Menus: cat-sort, cat-views. */
(() => {
  'use strict';

  const PER = 24, FACET_TOP = 6, GROUP_TOP = 6;
  /** Topics a lens lists before "Show all"; narrower concepts a topic names. */
  const TILE_TOP = 10, TILE_KIDS = 3;
  /** A concept the query names lifts every document filed under it above those that only match the words. */
  const BOOST = 1000;
  const LAYOUTS = [['grid', 'Grid', 'grid'], ['list', 'List', 'list']];
  /** Browse searches the organization's knowledge only (My files are in My library), read the way the address says. */
  const search = p => run(p, understand(p, S.cur.query));

  /** Empty Browse (nothing readable yet, or the forced Empty state). */
  function emptyKnowledge() {
    const send = X.res.uploadBtn('secondary');
    return X.samples.empty({
      icon: 'book', title: inLang('No documents here yet', 'Chưa có tài liệu nào ở đây'),
      desc: inLang('Documents your organisation publishes are listed here, to search, read and ask about. Until then, see an answer with its source, or use your own file.', 'Tài liệu tổ chức công bố sẽ nằm ở đây để tìm, đọc và hỏi. Trong lúc chờ, bạn xem một câu trả lời có nguồn hoặc dùng tệp của mình.'),
      ids: ['academic-warning', 'graduation-conditions'],
      action: X.samples.ownFile(inLang('Use my file', 'Dùng tệp của tôi')) + send + (can('knowledge.manage') ? btn('Create collection', { icon: 'plus', act: 'kb-create' }) : ''),
    });
  }

  /* ═══════════════ State ═══════════════ */
  const cui = () => ui('cat', { more: {}, page: 1 });
  const cur = () => parseCatalogQuery(S.cur.query);
  /** Canonical query string for params (what a saved view stores). */
  const qsOf = p => new URLSearchParams(Object.entries(catalogQueryOf(p)).filter(([, v]) => v)).toString();
  const parseQs = s => parseCatalogQuery(Object.fromEntries(new URLSearchParams(s || '')));
  /** Identity of a result set, ignoring the layout. */
  const setKey = p => qsOf({ ...p, view: 'grid' });
  const apply = p => { cui().page = 1; setQuery({ ...catalogQueryOf(p), ...(p.q !== cur().q ? { ignore: '', pick: '' } : {}) }); };
  const facetById = id => facetsOn().find(f => f.id === id);
  const filterLabels = p => facetsOn().flatMap(f => (p.filters[f.id] || []).map(v => f.name(v)));
  const domId = s => String(s).replace(/[^\w-]/g, '_');
  /** The concept the page is about: no search words and exactly one concept of the page's scheme (`by`, else the first). Concepts
      ticked in other schemes narrow its documents; the page stays. */
  const anchorConcept = (p, query = S.cur.query) => { if (p.q) return ''; const on = p.filters[lensOf(query)] || []; return on.length === 1 ? on[0] : ''; };
  const isLanding = p => !p.q && !activeFilterCount(p);
  /** The landing's lens and a concept page's scheme: the scheme named by `by`, else the first classification scheme. */
  const lensOf = query => (classSchemes().some(s => s.id === query.by) ? query.by : firstScheme()?.id || '');
  /** `by` for a scheme: omitted for the first. */
  const byOf = scheme => (scheme === firstScheme()?.id ? '' : scheme);
  /** Inline buttons: one per classification scheme, in tab order — on a concept page not its own scheme (its tabs choose there). */
  const inlineFacets = p => { const own = p && anchorConcept(p) ? lensOf(S.cur.query) : ''; return facetsOn().filter(f => f.scheme && f.id !== own); };
  /** More filters: the other facets that can still narrow the set (two or more values) or hold a selection. */
  const moreFacets = (p, r) => facetsOn().filter(f => !f.scheme && ((r.facets[f.id] || []).length > 1 || (p.filters[f.id] || []).length));
  const nOn = (p, list) => list.reduce((a, f) => a + (p.filters[f.id] || []).length, 0);
  const savedView = p => myViews().find(v => setKey(parseQs(v.query)) === setKey(p));

  /* ═══════════════ Filters: inline buttons → popovers (bottom sheet on phones) ═══════════════ */
  /** An option's name and count. A concept (scheme facets) is content, never translated; a narrower one carries its broader path
      on a second, quieter line, and its full path as the tooltip. */
  function optLabel(f, o) {
    const up = f.scheme && conceptById(o.value)?.broader?.[0];
    const attrs = f.scheme ? ` translate="no" title="${esc(conceptPathText(o.value))}"` : '';
    return `<span class="cat-opt__label"${attrs}>${esc(o.label)}${up ? `<span class="cat-opt__in">${esc(conceptPathText(up))}</span>` : ''}</span><span class="cat-opt__n">${fmtNum(o.count)}</span>`;
  }
  const optBox = (f, o) => `<div class="${cx('cat-opt', !o.count && 'is-zero')}">${checkbox({ id: `cf-${f.id}-${domId(o.value)}`, checked: o.on, act: 'cat-facet', data: { f: f.id, v: o.value }, label: optLabel(f, o) })}</div>`;
  function checkOpts(f, opts) {
    const more = cui().more[f.id];
    const shown = more ? opts : opts.filter((o, i) => i < FACET_TOP || o.on);
    return shown.map(o => optBox(f, o)).join('') + (opts.length > FACET_TOP ? `<button type="button" class="cat-more" data-act="cat-more" data-f="${f.id}">${more ? 'Show less' : `Show all ${fmtNum(opts.length)}`}</button>` : '');
  }
  function radioOpts(f, opts) {
    const on = opts.find(o => o.on)?.value || '';
    const rows = [{ value: '', label: 'Any time', on: !on }, ...UPDATED_WINDOWS.map(([id]) => opts.find(o => o.value === id) || { value: id, label: f.name(id), count: 0, on: false })];
    return `<div role="radiogroup" aria-label="${esc(f.label)}">${rows.map(o => `<button type="button" role="radio" id="cf-${f.id}-${o.value || 'any'}" aria-checked="${o.on}" class="${cx('cat-opt cat-radio', o.count === 0 && 'is-zero')}" data-act="cat-facet" data-f="${f.id}" data-v="${esc(o.value)}"><span class="radio__control" aria-hidden="true"></span><span class="cat-opt__label">${esc(o.label)}</span>${o.count != null ? `<span class="cat-opt__n">${fmtNum(o.count)}</span>` : ''}</button>`).join('')}</div>`;
  }
  const facetBody = (f, r) => { const opts = r.facets[f.id] || []; return f.single ? radioOpts(f, opts) : opts.length ? checkOpts(f, opts) : '<p class="cat-none">Nothing to filter by here yet.</p>'; };
  const group = (f, r) => `<section class="cat-group" aria-label="${esc(f.label)}"><h3 class="cat-group__title">${esc(f.label)}</h3><div class="cat-opts">${facetBody(f, r)}</div></section>`;
  /** One popover per trigger: a facet (data-f="kind"), the rest (more) or, on phones, all of them (all). The count in the footer is the
      live result count, so people see the effect of each tick without closing it. */
  const POPS = {};
  POPS['cat-f'] = el => {
    const p = cur(), r = search(p), id = el.dataset.f, count = `<span class="cat-pop__n" role="status">${plural(r.total, 'document')}</span>`;
    if (id === 'all' || id === 'more') {
      const list = id === 'all' ? [...inlineFacets(p), ...moreFacets(p, r)] : moreFacets(p, r), n = nOn(p, list);
      return {
        title: id === 'all' ? 'Filters' : 'More filters',
        body: `<div class="cat-pop cat-pop--groups">${list.map(f => group(f, r)).join('')}</div>`,
        // The sheet adds its own Done; the footer says how many documents the choices leave.
        foot: (n ? btn('Clear', { v: 'ghost', size: 'sm', act: 'cat-clear-facets', data: { f: list.map(f => f.id).join(',') } }) : '') + count,
      };
    }
    const f = facetById(id); if (!f) return { title: 'Filter', body: '' };
    return {
      title: f.label,
      body: `<div class="cat-pop">${facetBody(f, r)}</div>`,
      foot: ((p.filters[f.id] || []).length ? btn('Clear', { v: 'ghost', size: 'sm', act: 'cat-clear-facets', data: { f: f.id } }) : '') + count,
    };
  };
  // Registered when the shared popover registry exists (core/overlays.js); the triggers degrade to plain buttons otherwise.
  if (typeof PO === 'object') Object.assign(PO, POPS);
  /** A filter button: "Type", "Type: Policy" or "Type · 2"; opens its popover. */
  function facetBtn(f, p) {
    const on = p.filters[f.id] || [];
    const label = on.length === 1 ? `${f.label}: ${f.name(on[0])}` : on.length ? `${f.label} · ${on.length}` : f.label;
    return popBtn(label, { f: f.id }, on.length > 0, `cat-fb cat-fb--${f.id}`);
  }
  const popBtn = (label, data, set, cls = '', icon = '') => `<button type="button" class="${cx('filter-button', set && 'is-set', cls)}" data-popover="cat-f" ${dataAttrs(data)} aria-haspopup="dialog" aria-expanded="false">${icon ? ic(icon) : ''}<span class="truncate">${esc(label)}</span>${ic('chevron-down')}</button>`;
  /** The bar right above the results: one button per classification scheme, then More filters (one Filters sheet on phones). */
  function filterBar(p, r) {
    const own = inlineFacets(p), more = moreFacets(p, r), nMore = nOn(p, more), nAll = nOn(p, [...own, ...more]);
    const inline = own.map(f => facetBtn(f, p)).join('') + (more.length ? popBtn(nMore ? `More filters · ${nMore}` : 'More filters', { f: 'more' }, nMore > 0, 'cat-fb') : '');
    const all = popBtn(nAll ? `Filters · ${nAll}` : 'Filters', { f: 'all' }, nAll > 0, 'cat-fb-all', 'sliders');
    return `<div class="cat-bar" role="group" aria-label="Filter"><div class="cat-bar__filters">${inline}</div>${all}</div>`;
  }
  /** Saved views, sort and layout: how the results are listed, at the end of their heading. */
  function listControls(p, r) {
    const v = savedView(p), saveable = !!(p.q || activeFilterCount(p));
    const views = v || saveable || myViews().length ? btn('Views', { v: 'ghost', size: 'sm', icon: 'views', iconRight: 'chevron-down', menu: 'cat-views', cls: cx('cat-views', v && 'is-set'), aria: 'aria-label="Saved views"' }) : '';
    const sort = btn(SORTS_CATALOG[r.sort], { v: 'ghost', size: 'sm', icon: 'sort', iconRight: 'chevron-down', menu: 'cat-sort', cls: 'cat-sort', aria: 'aria-label="Sort: ' + esc(SORTS_CATALOG[r.sort]) + '"' });
    const layout = `<span class="cat-layoutsw">${seg({ value: p.view, options: LAYOUTS, act: 'cat-layout', label: 'Layout', iconOnly: true, size: 'sm' })}</span>`;
    return `<div class="cat-head__end">${views}${sort}${layout}</div>`;
  }

  /* ═══════════════ Search ═══════════════ */
  /** The top row's tools. Centred over the page: Search — a labelled field on wide screens (an icon that opens into one on phones; it
      stays open while it holds words) — and Ask AI with its label (an answer with sources: about the words, the filtered set, or —
      on the landing — anything in the workspace). Right: the map and Contribute. A visitor's search runs on Enter, once they've
      signed in. */
  function headTools(p, query = {}) {
    const open = !!p.q || !!cui().searching, visitor = isVisitor();
    // The field shows the words as typed (query.q), not the trimmed search (p.q): a trailing space must survive the re-render.
    const words = visitor ? { bind: 'catVisitor.q', enter: 'cat-q-gate' } : { act: 'cat-q', value: query.q || '' };
    const field = searchField({ ...words, id: 'cat-q', placeholder: 'Search rules, forms, guides…', label: 'Search documents', blur: 'cat-search-blur', esc: 'cat-search-close', cls: cx('cat-topsearch', open && 'is-open') });
    const askTip = p.q ? 'Get an answer with sources from these documents' : activeFilterCount(p) ? 'Get an overview with sources from these documents' : 'Ask AI — answers with sources from the documents you can read';
    const center = `<div class="cat-tools">${field}${iconBtn('search', 'Search documents', { act: 'cat-search-open', size: 'sm', cls: 'cat-searchbtn' })}${btn('Ask AI', { size: 'sm', icon: 'ask', act: 'cat-ask', tip: askTip, cls: 'cat-askbtn' })}</div>`;
    return { center, actions: iconBtn('network', 'Knowledge map', { href: '/knowledge/map', size: 'sm', cls: 'cat-mapbtn' }) + X.res.uploadBtn() };
  }
  const facetCounts = (r, id) => new Map((r.facets[id] || []).map(o => [o.value, o.count]));
  const byCount = counts => (a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0);

  /* ═══════════════ Landing: explore by each scheme ═══════════════ */
  /** One lens per classification scheme: its top concepts that hold documents, in the scheme's order, as tiles. Counts roll up (a
      document filed under a narrower concept counts once under its top). */
  function explorer(lens, r) {
    const schemes = classSchemes(); if (!schemes.length) return '';
    const s = schemeById(lens), counts = facetCounts(r, lens), tops = topConcepts(lens).filter(c => counts.get(c.id));
    const all = !!cui().tops?.[lens], shown = all ? tops : tops.slice(0, TILE_TOP);
    const lenses = schemes.length > 1 ? tabs(schemes.map(x => ({ id: x.id, label: x.name, icon: schemeIcon(x.id) })), lens, '', { variant: 'primary', act: 'cat-lens', label: 'Explore by' }) : '';
    const more = tops.length > TILE_TOP ? `<button type="button" class="cat-more cat-explore__more" data-act="cat-tops" data-v="${esc(lens)}">${all ? 'Show less' : `Show all ${fmtNum(tops.length)}`}</button>` : '';
    const body = tops.length ? `<ul class="cat-topics">${shown.map(c => `<li>${tile(c, counts)}</li>`).join('')}</ul>${more}` : '<p class="cat-none">Nothing is filed here yet.</p>';
    // The lens tabs say what the section is; "Explore by" stays as the section's accessible name. With one scheme (no tabs) the
    // scheme's name is the visible heading.
    const head = lenses ? `<h2 id="cat-explore-h" class="sr-only">Explore by</h2>${lenses}` : `<h2 id="cat-explore-h" class="cat-explore__title" translate="no">${esc(s?.name || '')}</h2>`;
    return `<section class="cat-explore" aria-labelledby="cat-explore-h"><div class="cat-explore__head">${head}</div>${body}</section>`;
  }
  /** A top concept as one row of a topic index (GOV.UK's browse lists, docs-portal indexes — rows, not boxes): its icon in its family's
      tone, its name and one quiet line — its busiest narrower concepts ("A · B · C · +n"), or what it means when it has none — and a
      chevron. The whole row is the link; the narrower names only say what's inside (the concept's page lists and opens them). */
  function tile(c, counts) {
    const l = conceptLook(c.id), kids = narrowerOf(c.id).filter(k => counts.get(k.id)).sort(byCount(counts));
    const named = kids.slice(0, TILE_KIDS), rest = kids.length - named.length;
    const sep = '<span class="cat-topic__sep" aria-hidden="true">·</span>';
    const line = named.length ? `<span class="cat-topic__kids">${named.map(k => `<span translate="no">${esc(conceptName(k.id))}</span>`).join(sep)}${rest ? `${sep}<span class="cat-topic__more" title="${esc(kids.slice(TILE_KIDS).map(k => conceptName(k.id)).join(', '))}">${esc(`+${rest} groups`)}</span>` : ''}</span>` : '';
    return `<a class="cat-topic" href="#${conceptHref(c.id)}" data-act="cat-concept" data-v="${esc(c.id)}"${l.style}>
      <span class="cat-topic__ic" aria-hidden="true">${ic(l.icon)}</span>
      <span class="cat-topic__main"><span class="cat-topic__name" translate="no">${esc(conceptName(c.id))}</span>${line || (c.definition ? `<span class="cat-topic__def" translate="no">${esc(c.definition)}</span>` : '')}</span>
      <span class="cat-topic__chev" aria-hidden="true">${ic('chevron-right', 'i-sm')}</span>
    </a>`;
  }

  /* ═══════════════ A concept's page ═══════════════ */
  /** Its broader path through first parents, top first (ids). */
  function pathIds(id) {
    const out = [], seen = new Set([id]);
    for (let c = conceptById(conceptById(id)?.broader?.[0]); c && !seen.has(c.id); c = conceptById(c.broader?.[0])) { seen.add(c.id); out.unshift(c.id); }
    return out;
  }
  /** A concept to go to: an outlined chip with its icon, name and count; `pressed` marks the one chosen and `to` where pressing goes. */
  const conceptLink = (id, count, { pressed, to = id } = {}) => { const l = conceptLook(id); return `<button type="button" class="cat-cl"${l.style} data-act="cat-concept" data-v="${esc(to)}"${pressed != null ? ` aria-pressed="${pressed}"` : ''}>${ic(l.icon, 'i-xs')}<span class="truncate" translate="no">${esc(conceptName(id))}</span>${count ? `<span class="cat-cl__n">${fmtNum(count)}</span>` : ''}</button>`; };
  /** The page of one concept, laid out so moving within its family never moves the page. The header belongs to the family's top
      concept — its scheme (back to the lens), icon, name and what it means — and ends in underline tabs: All plus each narrower
      concept holding documents, in a fixed order. Choosing a tab only marks it: the title, the tabs and their order stay where they
      are, and the documents follow below. A chosen tab with narrower concepts of its own shows them as a row of chips under the
      tabs (pressing the chosen chip again goes back to the tab). Then what the chosen concept means and its related concepts.
      Other names and other parents stay in Classification: search already says when a query matched another name. */
  function conceptHeader(id, r) {
    const c = conceptById(id); if (!c) return '';
    const line = [...pathIds(id), id], top = line[0], branch = line[1] || '', leaf = line[2] || '';
    const t = conceptById(top), s = schemeById(c.scheme), l = conceptLook(top), counts = facetCounts(r, c.scheme);
    // Which tabs and chips exist, and their order, come from the whole catalog: ticking other filters changes counts, never the row.
    const all = facetCounts(search(parseCatalogQuery({})), c.scheme);
    const family = x => narrowerOf(x).filter(k => all.get(k.id)).sort(byCount(all));
    const kids = family(top), subs = branch ? family(branch) : [];
    const tab = (x, label) => `<button type="button" class="tabs__tab" data-act="cat-concept" data-v="${esc(x)}" aria-pressed="${x === (branch || top)}"><span${label ? '' : ' translate="no"'}>${esc(label || conceptName(x))}</span></button>`;
    const tabs = kids.length ? `<nav class="tabs tabs--secondary cat-sub" aria-label="Narrower concepts" data-overflow><div class="tabs__list" role="group">${tab(top, 'All')}${kids.map(k => tab(k.id)).join('')}</div></nav>` : '';
    const chips = subs.length ? `<div class="cat-concept__subs" role="group" aria-label="${esc(`Narrower concepts of ${conceptName(branch)}`)}">${subs.map(k => conceptLink(k.id, counts.get(k.id), { pressed: k.id === leaf, to: k.id === leaf ? branch : k.id })).join('')}</div>` : '';
    const related = (c.related || []).filter(x => conceptState(conceptById(x)) === 'published');
    const about = [
      id !== top && c.definition ? `<p class="cat-concept__def" translate="no">${esc(c.definition)}</p>` : '',
      related.length ? `<div class="cat-concept__facts"><span class="cat-concept__fact"><span class="cat-concept__k">Related</span>${related.map(x => conceptLink(x)).join('')}</span></div>` : '',
    ].join('');
    return `<header class="cat-concept"${l.style}><nav class="cat-crumbs" aria-label="Where it sits"><button type="button" class="cat-crumb" data-act="cat-up" data-v="${esc(c.scheme)}">${ic(schemeIcon(c.scheme), 'i-xs')}<span translate="no">${esc(s?.name || '')}</span></button></nav>
      <div class="cat-concept__title"><span class="cat-concept__ic">${ic(l.icon)}</span><h2 translate="no">${esc(conceptName(top))}</h2></div>
      ${t?.definition ? `<p class="cat-concept__def" translate="no">${esc(t.definition)}</p>` : ''}${tabs}${chips}${about ? `<div class="cat-concept__about">${about}</div>` : ''}</header>`;
  }

  /* ═══════════════ Reading the query: the concepts it names (conversation_loop.md "Knowledge retrieval") ═══════════════ */
  const listParam = v => String(v || '').split(',').filter(Boolean);
  /** What the query names, with the reader's choices (query.ignore: concept ids set aside; query.pick: the meanings chosen — their
      schemes — or `all`, every result in one list without choosing): { chips: [{ key, text, scheme, ids, picked }] (one per term
      and scheme: an expansion group is one chip; text = the words that named it), ids (every concept that boosts), amb (the first
      term still open, with its options), grouped (results split by its options) }. */
  function understand(p, query = {}) {
    const out = { chips: [], ids: [], amb: null, grouped: false };
    if (!p.q) return out;
    const qi = interpretQuery(p.q), ignore = listParam(query.ignore), pick = listParam(query.pick);
    qi.concepts.filter(c => !ignore.includes(c.id)).forEach(c => {
      const scheme = conceptById(c.id)?.scheme, key = `${c.text}|${scheme}`;
      let chip = out.chips.find(x => x.key === key);
      if (!chip) out.chips.push(chip = { key, text: c.text, scheme, ids: [], picked: false });
      chip.ids.push(c.id);
    });
    qi.ambiguities.forEach(a => {
      const o = a.options.find(x => pick.includes(x.scheme));
      if (o) out.chips.push({ key: `${a.text}|${o.scheme}`, scheme: o.scheme, ids: o.concepts, picked: true });
      else out.amb ??= a;
    });
    out.ids = [...new Set(out.chips.flatMap(c => c.ids))];
    out.grouped = !!out.amb && !pick.includes('all');
    return out;
  }
  /** Run a query: the words, plus — when it names concepts — every document filed under them, those first under Best match whether
      or not the words match (a boost, not a filter). Filters, facet counts and the other sorts work as in catalogSearch. An open
      ambiguity boosts every meaning and, while grouped, adds `groups` (groupsOf). */
  function run(p, qi, pool = sharedPool()) {
    const sets = qi.amb ? qi.amb.options.map(o => [...qi.ids, ...o.concepts]) : qi.ids.length ? [qi.ids] : [];
    if (!sets.length) return catalogSearch(p, pool);
    const toks = tokens(p.q), text = new Map();
    pool.forEach(d => { const s = scoreRes(d, toks); if (s > 0) text.set(d.id, s); });
    const hit = new Set(pool.filter(d => sets.some(ids => matchesConcepts(d, ids))).map(d => d.id));
    const r = catalogSearch({ ...p, q: '' }, pool.filter(d => text.has(d.id) || hit.has(d.id)));
    r.rows.forEach(x => { x.score = (hit.has(x.doc.id) ? BOOST : 0) + (text.get(x.doc.id) || 0); });
    r.sort = p.sort || 'relevance';
    if (r.sort === 'relevance') r.rows.sort((a, b) => b.score - a.score || b.doc.updated - a.doc.updated);
    if (qi.grouped) r.groups = groupsOf(r.rows.map(x => x.doc), qi);
    return r;
  }
  /** One group per meaning, in the options' order, each leaving out what an earlier meaning already holds (the second “khóa luận”
      group: thesis work that isn't itself a thesis); then what only matches the words (option null). Empty groups are left out. */
  function groupsOf(docs, qi) {
    const opts = qi.amb.options, taken = new Set();
    const groups = opts.map((o, i) => {
      const own = docs.filter(d => matchesConcepts(d, [...qi.ids, ...o.concepts]) && !opts.slice(0, i).some(e => matchesConcepts(d, e.concepts)));
      own.forEach(d => taken.add(d.id));
      return { option: o, docs: own };
    }).filter(g => g.docs.length);
    const rest = docs.filter(d => !taken.has(d.id));
    return rest.length ? [...groups, { option: null, docs: rest }] : groups;
  }
  /** The words named a concept by another of its names ("cbvc" for Cán bộ – viên chức, "can bo" without accents): worth showing,
      because it is the taxonomy doing the work. */
  const viaOtherName = c => c.ids.length === 1 && !Object.values(conceptById(c.ids[0])?.pref || {}).some(t => normLabel(t) === c.text);
  /** What the search understood, right above the results: each concept a removable chip (× searches without it) saying which words
      named it when they are another of its names; a term with several meanings offers one chip per meaning — picking one turns it
      into a chip. */
  function interpLine(qi) {
    const chips = qi.chips.map(c => {
      const s = schemeName(c.scheme), names = c.ids.map(conceptName).join(', '), via = viaOtherName(c) ? `<span class="cat-chip__via" translate="no">“${esc(c.text)}”</span>` : '';
      return `<button type="button" class="cat-chip cat-chip--concept"${conceptLook(c.ids[0]).style} data-act="cat-qx" ${dataAttrs(c.picked ? { pick: c.scheme } : { ids: c.ids.join(',') })} aria-label="${esc(`Search without ${s}: ${names}`)}"><span class="cat-chip__k" translate="no">${esc(s)}:</span><span class="truncate" translate="no">${esc(names)}</span>${via}${ic('x', 'i-xs')}</button>`;
    });
    const opts = qi.amb ? qi.amb.options.map(o => { const l = conceptLook(o.concepts[0]); return `<button type="button" class="cat-qopt"${l.style} data-act="cat-pick" data-v="${esc(o.scheme)}">${ic(l.icon, 'i-xs')}<span class="truncate" translate="no">${esc(o.label)}</span></button>`; }).join('') : '';
    if (!chips.length && !opts) return '';
    return `<div class="cat-interp" role="group" aria-label="How your search was understood">${chips.length ? `<div class="cat-interp__row"><span class="cat-interp__k">Understood as</span>${chips.join('')}</div>` : ''}${opts ? `<div class="cat-interp__row"><span class="cat-interp__k">${esc(`“${qi.amb.text}” can mean:`)}</span>${opts}</div>` : ''}</div>`;
  }
  /** The same reading, compact and read-only (/search's Documents group): the concepts as tags. */
  const understood = qi => (qi.ids.length ? `<p class="cat-interp cat-interp--compact"><span class="cat-interp__k">Understood as</span>${qi.ids.map(id => conceptTag(id)).join('')}</p>` : '');
  X.cat = { understand, run, understood };

  /* ═══════════════ Results ═══════════════ */
  /** Context every result on the page shares: the same first concept on every card — said once by the page (its concept header
      or filter), not on every card. */
  function sharedContext(page) {
    const first = d => X.res.conceptOrder(d)[0] || '';
    return page.length > 1 && new Set(page.map(first)).size === 1 ? ['concept'] : [];
  }
  /** The result count with the choices that produced it: each filter a removable chip (the page's own concept excepted — its header
      shows it), Clear all, then views, sort and layout (Ask AI sits in the top row). On a saved view the heading is its name,
      click-to-edit (Enter or leaving the field renames it, Escape cancels). */
  function resultsHead(p, r) {
    const anchor = anchorConcept(p), v = savedView(p), u = cui();
    const chips = facetsOn().flatMap(f => (p.filters[f.id] || []).filter(v => v !== anchor).map(v => `<button type="button" class="cat-chip" data-act="cat-unfilter" data-f="${f.id}" data-v="${esc(v)}" aria-label="Remove filter ${esc(f.label)}: ${esc(f.name(v))}"><span class="cat-chip__k">${esc(f.label)}</span><span class="truncate"${f.scheme ? ' translate="no"' : ''}>${esc(f.name(v))}</span>${ic('x', 'i-xs')}</button>`));
    const clear = chips.length ? linkBtn('Clear all', { act: 'cat-clear' }) : '';
    const renaming = v && u.renaming === v.id;
    const title = v ? editableTitle({ id: 'cat-view-name', tag: 'h2', cls: 'cat-head__title', value: renaming ? u.renameVal : v.name, editing: renaming, edit: 'cat-view-rename', commit: 'cat-view-rename-done', cancel: 'cat-view-rename-cancel', label: 'Rename view', maxlength: 60, data: { id: v.id } })
      : `<h2 class="cat-head__title">${isLanding(p) ? 'Recently updated' : p.q ? 'Results' : 'Documents'}</h2>`;
    // The title already says "documents": the count is just the number (read out in full).
    return `<div class="cat-head">${title}<span class="cat-count" role="status"><span aria-hidden="true">${fmtNum(r.total)}</span><span class="sr-only">${plural(r.total, 'document')}</span></span>${chips.length ? `<div class="cat-chips">${chips.join('')}${clear}</div>` : ''}<span class="grow"></span>${listControls(p, r)}</div>`;
  }
  function results(p, r) {
    if (r.groups?.some(g => g.option)) return `<div class="cat-results cat-qgroups">${groupedResults(p, r.groups)}</div>`;
    const page = paginate(r.rows, 'cat', PER).map(x => x.doc), data = p.q ? { q: p.q } : undefined;
    if (p.view === 'list') return `<div class="cat-results">${X.res.rows(page, () => ({ q: p.q, act: 'cat-select', data }))}</div>${r.total > PER ? pager(r.total, 'cat', PER) : ''}`;
    return `<div class="cat-results">${cardGrid(page, p, data)}</div>${r.total > PER ? pager(r.total, 'cat', PER) : ''}`;
  }
  /** Cards draw from the list's own data (each document's cover): no content read per card. */
  const cardGrid = (docs, p, data) => { const hide = sharedContext(docs); return `<div class="cat-cards">${docs.map(d => X.res.card(d, { act: 'cat-select', data, q: p.q, hide })).join('')}</div>`; };
  /** A term with several meanings, none picked: one section per meaning (its label, its count, its first documents; See all picks
      it), then Other matches (See all lists every result without choosing). Replaces the paged grid only while grouped. */
  function groupedResults(p, groups) {
    const data = { q: p.q };
    return groups.map(g => {
      const label = g.option ? g.option.label : 'Other matches', top = g.docs.slice(0, GROUP_TOP);
      const all = g.docs.length > GROUP_TOP ? linkBtn(`See all ${fmtNum(g.docs.length)}`, { act: 'cat-pick', data: { v: g.option?.scheme || 'all' }, icon: 'arrow-right' }) : '';
      const body = p.view === 'list' ? X.res.rows(top, () => ({ q: p.q, act: 'cat-select', data })) : cardGrid(top, p, data);
      return `<section class="cat-qgroup" aria-label="${esc(label)}"><div class="cat-qgroup__head"><h3 class="cat-qgroup__title"${g.option ? ' translate="no"' : ''}>${esc(label)}</h3><span class="cat-count">${fmtNum(g.docs.length)}</span><span class="grow"></span>${all}</div>${body}</section>`;
    }).join('');
  }
  function noMatches(p) {
    // Filtered to a base the caller can't read: say so and offer Request access, never an empty result.
    const locked = (p.filters.kb || []).map(kbById).find(k => k && kbRole(k) === 'none');
    if (locked && X.kbLocked) return X.kbLocked(locked);
    const n = activeFilterCount(p);
    return emptyState({
      icon: 'search', title: p.q ? `No documents match “${p.q}”` : 'No documents match these filters',
      desc: p.q ? 'Try other words, or ask the assistant — it can answer from passages a title search misses.' : 'Try fewer filters.',
      actions: (n ? btn('Clear filters', { act: 'cat-clear' }) : '') + (p.q ? btn('Clear search', { act: 'cat-q-clear' }) + btn('Ask AI', { v: 'primary', icon: 'ask', act: 'cat-ask' }) : ''),
      boxed: true, compact: true,
    });
  }
  /** One quiet way in to the bases people can see but not open — unless the page already shows one of them. */
  const lockedNote = p => (visibleKbs().some(k => kbRole(k) === 'none') && !(p.filters.kb || []).some(id => kbRole(kbById(id)) === 'none') ? `<button type="button" class="cat-locked" data-act="kb-locked">${ic('lock', 'i-sm')}<span>Some collections aren’t shared with you</span>${ic('arrow-right', 'i-sm')}</button>` : '');

  function loadingBody() {
    const tiles = `<ul class="cat-topics" aria-hidden="true">${'<li class="cat-skel-topic"><span class="skeleton skeleton--line" style="width:40%"></span><span class="skeleton skeleton--line" style="width:85%;height:10px"></span><span class="skeleton skeleton--line" style="width:60%;height:10px"></span></li>'.repeat(6)}</ul>`;
    const cardSk = `<div class="doc-card" aria-hidden="true"><span class="skeleton cat-skel-media"></span><div class="doc-card__body"><span class="skeleton skeleton--line" style="width:70%"></span><span class="skeleton skeleton--line" style="width:95%;height:10px"></span><span class="skeleton skeleton--line" style="width:40%;height:10px"></span></div></div>`;
    return `${tiles}<div class="cat-cards">${cardSk.repeat(6)}</div>`;
  }

  P.catalog = ({ query }) => {
    const p = parseCatalogQuery(query), u = cui();
    const head = X.res.hubHeader('browse', headTools(p, query));
    const body = gate({
      loading: loadingBody,
      empty: emptyKnowledge,
      error: () => errorState(),
      ok: () => {
        if (!sharedPool().length) return emptyKnowledge();
        const qi = understand(p, query), r = run(p, qi), key = setKey(p);
        if (u.lastKey !== key) { u.page = 1; u.lastKey = key; }
        const docs = `${resultsHead(p, r)}${r.total ? results(p, r) : noMatches(p)}`;
        // Landing: what the workspace holds, by each scheme, then the newest documents. Otherwise the concept's page (one concept, no
        // words) or the search's reading, then filters and results.
        if (isLanding(p)) return `${explorer(lensOf(query), r)}<section class="cat-main" aria-label="Documents">${docs}</section>${lockedNote(p)}`;
        const anchor = anchorConcept(p);
        return `${anchor ? conceptHeader(anchor, r) : ''}<section class="cat-main" aria-label="Documents">${filterBar(p, r)}${interpLine(qi)}${docs}</section>${lockedNote(p)}`;
      },
    });
    return `<div class="page page--wide cat">${head}${body}</div>`;
  };

  /* ═══════════════ Actions ═══════════════ */
  /** New words, a new reading: the chips set aside and the meanings picked belong to the old query. Typing keeps the field open even
      once it is empty again; leaving it empty (or Escape on an empty field) folds it back to the icon. */
  A['cat-q'] = el => { Object.assign(cui(), { page: 1, searching: true }); setQuery({ q: el.value, ignore: '', pick: '' }); };
  /** A visitor's search: Enter asks them to sign in, then the words they typed run. */
  A['cat-q-gate'] = el => { const q = el.value.trim(); if (q) requireMember('search', () => { Object.assign(cui(), { page: 1, searching: true }); setQuery({ q, ignore: '', pick: '' }); }); };
  /** A search address a visitor opened (core/workspace.js visitorAddress): its words wait in the field, run on Enter. */
  X.visitorWords = q => { ui('catVisitor', {}).q = q; cui().searching = true; };
  A['cat-q-clear'] = () => { Object.assign(cui(), { page: 1, searching: true }); setQuery({ q: '', ignore: '', pick: '' }); $('#cat-q')?.focus(); };
  A['cat-search-open'] = () => { cui().searching = true; refresh(); $('#cat-q')?.focus(); };
  A['cat-search-blur'] = el => { if (el.value.trim() || !cui().searching) return; cui().searching = false; refresh(); };
  A['cat-search-close'] = () => { cui().searching = false; refresh(); const b = $('.cat-searchbtn'); if (b?.offsetParent) b.focus(); else $('#cat-q')?.blur(); };
  /** A concept from a tile, a tab, a chip or a link: that concept's page, as a new history entry so Back returns. Within the page's
      scheme the filters of other schemes stay (moving between tabs never drops them); a concept of another scheme opens a fresh
      page (every concept chosen before is replaced; the words stay). */
  A['cat-concept'] = el => {
    const id = el.dataset.v, c = conceptById(id); if (!c) return;
    const p = cur(), here = anchorConcept(p);
    if (!here || conceptById(here)?.scheme !== c.scheme) classSchemes().forEach(s => { p.filters[s.id] = []; });
    p.filters[c.scheme] = [id]; cui().page = 1;
    pushQuery({ ...catalogQueryOf(p), by: byOf(c.scheme) });
  };
  /** The scheme at the start of a concept's path: back to that scheme's lens on the landing (a new history entry; Back returns). */
  A['cat-up'] = el => { const s = el.dataset.v, p = cur(); p.filters = {}; cui().page = 1; pushQuery({ ...catalogQueryOf(p), by: byOf(s) }); };
  A['cat-lens'] = el => setQuery({ by: byOf(el.dataset.value) });
  A['cat-tops'] = el => { const t = (cui().tops ??= {}); t[el.dataset.v] = !t[el.dataset.v]; refresh(); };
  /** × on an understood concept: search without it (ignore=); on a picked meaning: back to the choice (pick=). */
  A['cat-qx'] = el => {
    const q = S.cur.query; cui().page = 1;
    if (el.dataset.pick) setQuery({ pick: listParam(q.pick).filter(x => x !== el.dataset.pick).join(',') });
    else setQuery({ ignore: [...new Set([...listParam(q.ignore), ...listParam(el.dataset.ids)])].join(',') });
  };
  /** A meaning chip or a group's See all: that meaning becomes an understood concept; `all` lists every result without choosing. */
  A['cat-pick'] = el => { const v = el.dataset.v || ''; if (!v) return; cui().page = 1; setQuery({ pick: [...listParam(S.cur.query.pick).filter(x => x !== 'all' && x !== v), v].join(',') }); };
  /** A tick in a filter popover: results update right away; the popover stays open (it re-renders with the new counts). */
  A['cat-facet'] = el => {
    const p = cur(), f = facetById(el.dataset.f), v = el.dataset.v || ''; if (!f) return;
    const now = p.filters[f.id] || [];
    p.filters[f.id] = f.single ? (!v || now.includes(v) ? [] : [v]) : now.includes(v) ? now.filter(x => x !== v) : [...now, v];
    apply(p);
  };
  A['cat-unfilter'] = el => { const p = cur(), f = el.dataset.f; p.filters[f] = (p.filters[f] || []).filter(x => x !== el.dataset.v); apply(p); };
  A['cat-clear-facets'] = el => { const p = cur(); (el.dataset.f || '').split(',').forEach(f => { p.filters[f] = []; }); apply(p); };
  /** Clear all: every filter the chips show — the result count goes back to everything (on a concept page, everything it holds; the
      search words stay, they have their own ×). */
  A['cat-clear'] = () => { const p = cur(), here = anchorConcept(p); p.filters = here ? { [conceptById(here).scheme]: [here] } : {}; apply(p); };
  A['cat-more'] = el => { const m = cui().more; m[el.dataset.f] = !m[el.dataset.f]; refreshLayer(); };
  A['cat-layout'] = el => setQuery({ view: el.dataset.value === 'grid' ? '' : el.dataset.value });
  /** Click, Enter or Space: the document preview overlay (preview.js), the same everywhere; double-click goes straight to the Reader. */
  A['cat-select'] = el => X.preview.open({ id: el.dataset.id, q: (S.cur.query.q || '').trim() });
  MENUS['cat-sort'] = () => {
    const p = cur(), hasQ = tokens(p.q).length > 0, def = hasQ ? 'relevance' : 'updated', active = p.sort || def;
    return [{ section: 'Sort by' }, ...Object.entries(SORTS_CATALOG).filter(([k]) => k !== 'relevance' || hasQ)
      .map(([k, label]) => ({ label, checked: k === active, run: () => { cui().page = 1; setQuery({ sort: k === def ? '' : k }); } }))];
  };
  /** Ask AI: the query (or the filtered set) becomes a cited conversation grounded in these documents; with neither, a new
      conversation over everything the caller can read. */
  A['cat-ask'] = () => {
    const p = cur(); if (!p.q && !activeFilterCount(p)) { A['chat-new'] ? A['chat-new']() : go('/chat'); return; }
    const r = search(p), docs = r.rows.map(x => x.doc).filter(isSearchable).slice(0, 8), labels = filterLabels(p);
    const q = p.q
      ? (/\?\s*$/.test(p.q) ? p.q : `What do these documents say about “${p.q}”?`) + (labels.length ? ` (${labels.join(', ')})` : '')
      : `Give me an overview of these documents${labels.length ? ` (${labels.join(', ')})` : ''}: the main points, how they differ and what is most current.`;
    if (A['chat-ask']) A['chat-ask']({ dataset: { q, ...(docs.length ? { docs: docs.map(d => d.id).join(',') } : {}) } }); else go('/chat');
  };

  /* ── Saved views: the Views dropdown next to the filters — open one, save this set, delete the one you're on. The view's name is the
     results heading (click-to-edit), so saving names it right there: no dialog. ── */
  const viewById = id => myViews().find(v => v.id === id);
  MENUS['cat-views'] = () => {
    const p = cur(), views = myViews(), on = savedView(p), saveable = !!(p.q || activeFilterCount(p));
    return [
      views.length && { section: 'Saved views' },
      ...views.map(v => ({ label: v.name, checked: v === on, run: () => apply(parseQs(v.query)) })),
      views.length && (saveable && !on || on) && { sep: true },
      saveable && !on && { label: 'Save this view', icon: 'plus', run: () => A['cat-save-view']() },
      on && { label: 'Delete view', icon: 'trash', danger: true, run: () => {
        const l = myViews(), i = l.indexOf(on); l.splice(i, 1); persist(); refresh();
        toast(`Deleted “${on.name}”`, { action: { label: 'Undo', run: () => { myViews().splice(i, 0, on); persist(); refresh(); } } });
      } },
    ].filter(Boolean);
  };
  /** Save this view: saved at once under a name made from the search and filters, with that name open for editing in the heading.
      A visitor signs in first. */
  A['cat-save-view'] = () => requireMember(null, saveView);
  function saveView() {
    const p = cur(), labels = filterLabels(p).join(' · ');
    const name = (p.q && labels ? `${p.q} · ${labels}` : labels || p.q || 'My view').slice(0, 60);
    const v = { id: uid('vw'), name, query: qsOf(p), created: Date.now() };
    myViews().unshift(v); Object.assign(cui(), { renaming: v.id, renameVal: name }); persist(); refresh();
    // The menu hands focus back to Views as it closes: put it in the name once that's done.
    requestAnimationFrame(() => { const i = $('#cat-view-name'); i?.focus(); i?.select(); });
    toast(`Saved view “${name}”`, { action: { label: 'Undo', run: () => { const l = myViews(), i = l.indexOf(v); if (i >= 0) l.splice(i, 1); cui().renaming = ''; persist(); refresh(); } } });
  }
  A['cat-view-rename'] = el => { const v = viewById(el.dataset.id); if (!v) return; Object.assign(cui(), { renaming: v.id, renameVal: v.name }); refresh(); };
  A['cat-view-rename-cancel'] = () => { if (!cui().renaming) return; cui().renaming = ''; refresh(); };
  /** Enter or leaving the field. Idempotent; an empty or unchanged name just closes it. */
  A['cat-view-rename-done'] = el => {
    const u = cui(), v = viewById(el.dataset.id); if (!v || u.renaming !== v.id) return;
    const name = el.value.trim(); u.renaming = '';
    if (!name || name === v.name) { refresh(); return; }
    const prev = v.name; v.name = name; persist(); refresh();
    toast(`Renamed to “${name}”`, { action: { label: 'Undo', run: () => { v.name = prev; persist(); refresh(); } } });
  };
})();

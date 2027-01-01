/* New chat's examples: what a person can do here, shown before they type (the Claude / ChatGPT pattern, docs/NEW_CHAT.md).
   - A mode without templates (`questions(mode)`; Ask): example questions, one quiet line each (`lines`): the workspace's
     starters for the caller when it has some, else the first four of the mode's own `examples` (data/modes.js, the server's
     mode file): plain text that came with the assistant, so nothing is read to show them. A line fills the box with its
     question; it never sends.
   - A mode with a template kind (`templates(mode)`): the template strip under the composer: one row of tiles that scrolls
     sideways (snap, swipe, chevrons on hover when it overflows), from the templates the server lists for that kind
     (data/templates.js, the skills' profiles). Each tile is a scene drawn from the template's own data in its tone
     (core/sketch.js art) and its icon; under it only the title and a two-line description. A tile fills the composer
     with the template's request (features/chat-modes.js `cm-template`). With a sample document attached the row
     gives way to the real documents the template can start from (`startedFrom`). Prefix: cx-; tiles tt-. */
(() => {
  'use strict';

  /* ═══════════════ Template tiles ═══════════════ */
  /** A template's text in the interface language (the server's own words: never translated again). */
  const txt = m => (m && (m[S.lang] || m.en || m.vi)) || '';
  /** The eight tones a profile may name (tokens.css `--tone-<name>-bg/-fg`); a template without one takes its turn. */
  const TONES = ['blue', 'orange', 'green', 'purple', 'red', 'pink', 'teal', 'amber'];
  const KIND_ICON = { DRAFT: 'file-text', QUIZ: 'check-circle' };
  /** How a template looks: its own icon and tone (an unknown icon → the kind's; an unknown tone → one by its place in the
      list) and the scene drawn from its data (core/sketch.js art), varied by `index` — its place in the row it is in —
      so neighbours never share a tilt or a backdrop. */
  function templateLook(t, index) {
    const i = Math.max(0, (D.templates || []).indexOf(t)), at = index ?? i;
    const icon = ICONS[t.icon] ? t.icon : KIND_ICON[t.kind] || 'work', tone = TONES.includes(t.tone) ? t.tone : TONES[i % TONES.length];
    return { icon, tone, art: X.sketch.art(t, at) };
  }
  /** The tile alone: the scene in the tone's pastel and ink, the icon bottom-left on a white square. Decorative — the
      words are the caller's title beside it. */
  function templateTile({ icon, tone, art = '' }) {
    return `<span class="${cx('tt', 'tt--' + tone)}" aria-hidden="true">${art}<span class="tt__icon">${ic(icon)}</span></span>`;
  }
  /** The strip: a small muted caption, then the tiles in one row that scrolls sideways with snap. It is a core
      `[data-overflow]` strip (core/app.js): its edges fade where there is more, it keeps its position across renders;
      the chevrons beside it show on hover at the side that has more. While the templates are loading the caption shows
      and same-size skeleton tiles hold the row, so the tiles land in place and never shift sideways. */
  function templateStrip(title, tiles) {
    const loading = pageLoading();
    if (!loading && !tiles.length) return '';
    const nav = dir => `<button type="button" class="cx-strip__nav cx-strip__nav--${dir < 0 ? 'prev' : 'next'}" data-act="cx-nav" data-dir="${dir}" tabindex="-1" aria-hidden="true">${ic(dir < 0 ? 'chevron-left' : 'chevron-right')}</button>`;
    const row = loading
      ? `<div class="cx-strip__scroll" aria-busy="true" aria-label="${esc(title)}">${Array.from({ length: 4 }, skelTile).join('')}</div>`
      : `<div class="cx-strip__scroll" role="group" aria-label="${esc(title)}" data-overflow data-n="${tiles.length}">${tiles.join('')}</div>${nav(-1)}${nav(1)}`;
    return `<section class="cx-strip" aria-label="${esc(title)}"><h2 class="cx-strip__title">${esc(title)}</h2>
      <div class="${cx('cx-strip__wrap', !loading && arrival())}">${row}</div></section>`;
  }
  /** A tile's skeleton: the picture's 10 : 7 frame, one title line, two description lines (the tile's own boxes). */
  const skelTile = () => `<div class="cx-tile" aria-hidden="true"><span class="cx-tile__pick"><span class="skeleton cx-tile__skel"></span><span class="cx-tile__title"><span class="skeleton skeleton--text" style="width:70%"></span></span><span class="cx-tile__desc cx-tile__desc--skel"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text" style="width:55%"></span></span></span></div>`;
  A['cx-nav'] = el => { const s = el.parentNode.querySelector('.cx-strip__scroll'); if (!s) return; const tile = s.firstElementChild?.getBoundingClientRect().width || 184; s.scrollBy({ left: +el.dataset.dir * (tile + 16) * 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  /** One tile: the picture, then the title and a description clamped to two lines (the server's words, never
      translated). Pressing it fills the composer. */
  const tile = (t, i) => `<div class="cx-tile" data-id="${esc(t.key)}">
      <button type="button" class="cx-tile__pick" data-act="cm-template" data-key="${esc(t.key)}">
        ${templateTile(templateLook(t, i))}
        <span class="cx-tile__title" translate="no">${esc(txt(t.title))}</span>
        <span class="cx-tile__desc" translate="no">${esc(txt(t.description))}</span>
      </button>
    </div>`;
  /** A mode's starters: its kind's templates; once one is pressed, the real documents it starts from take their place. */
  const templates = mode => { const list = X.chatModes?.templatesOf(mode) || [], on = started(list); return on ? startedFrom(on) : templateStrip('Quick starts', list.map(tile)); };
  /** The template whose sample document waits in the composer, while it does: { t, sample }. */
  function started(list) {
    const at = (X.chat.composer('new').files || []).find(f => f.sample), t = at && list.find(x => x.key === ui('cxStart', {}).key);
    return t ? { t, sample: at.sample } : null;
  }
  /** The real documents a template can start from, by subject; the attached one is checked and another takes its place at
      one press. Above them: back to the templates, and the finished result made from the attached document. */
  function startedFrom({ t, sample }) {
    return lines({
      title: txt(t.title), columns: true,
      lead: `<button type="button" class="cx-lines__back" data-act="cm-back" aria-label="${esc(inLang('Back to quick starts', 'Quay lại các dạng bài'))}">${ic('chevron-left', 'i-sm')}</button>`,
      link: { label: inLang('See a finished one', 'Xem mẫu làm sẵn'), href: '#/samples/' + sample },
      items: X.samples.fitting(t.key).map(d => ({ act: 'cm-doc', data: { id: d.id }, text: d.source.subject[S.lang] || d.source.subject.en, on: d.id === sample })),
    });
  }

  /* ═══════════════ Example questions ═══════════════ */
  /** The starters the workspace set for the caller (Assistant settings; six at most), else the first four of the mode's own examples. */
  function questionsOf(mode) {
    const own = (X.assistantStarters?.() || []).filter(s => s?.prompt).map(s => ({ prompt: s.prompt }));
    return own.length ? own.slice(0, 6) : (mode?.examples || []).slice(0, 4).map(e => ({ prompt: txt(e.prompt) }));
  }
  /** What to choose from under the composer, one line each: the words, and at the end what they are about, muted. No picture
      and no frame: the chosen document shows itself in the composer. `on`: the line whose document is attached. */
  const line = ({ act, data, text, note = '', on }) => `<button type="button" class="cx-line" data-act="${act}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}${on == null ? '' : ` aria-pressed="${on}"`} translate="no"><span class="cx-line__text">${esc(text)}</span>${note ? `<span class="cx-line__note">${esc(note)}</span>` : ''}${on ? `<span class="cx-line__check" aria-hidden="true">${ic('check', 'i-sm')}</span>` : ''}</button>`;
  /** The lines under their heading: `lead` before it, `link` { label, href } at its end; `columns`: short lines, three abreast. */
  const lines = ({ id = '', title, lead = '', link, items, columns }) => `<section class="${cx('cx-lines', columns && 'cx-lines--short', arrival())}"${id ? ` id="${id}"` : ''} aria-labelledby="cx-lines-h"><div class="cx-lines__head">${lead}<h2 class="cx-lines__title" id="cx-lines-h">${esc(title)}</h2>${link ? `<a class="link-button" href="${link.href}">${esc(link.label)}</a>` : ''}</div><div class="cx-lines__list">${items.map(line).join('')}</div></section>`;
  /** The example questions of a mode without templates; nothing when there is none. */
  function questions(mode) {
    const list = questionsOf(mode);
    return list.length ? lines({ title: 'Example questions', items: list.map(q => ({ act: 'cx-question', data: { prompt: q.prompt }, text: q.prompt })) }) : '';
  }
  A['cx-question'] = el => { X.chat.composer('new').draft = el.dataset.prompt; refresh(); X.chat.focusComposer(); };

  X.chatExamples = { questions, templates, lines, templateTile, templateLook, txt };
})();

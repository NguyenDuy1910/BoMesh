'use strict';
/* Sketches drawn from data, no pictures stored anywhere (docs/DESIGN_SYSTEM.md › TemplateTile, Work card).
   - X.sketch.art(template, index): a template tile's scene, composed from the template's own fields so that different
     templates look different and a new profile gets its art for free (never a drawing per key):
     · background: a soft gradient from the tone's pastel to a lighter mix of it, one large and one small faint disc in
       the ink, placed by `index` so neighbours differ;
     · DRAFT: pages fanned by `outline.chapters.min` (≤ 2 → one page with a second peeking behind, 3 → two, ≥ 4 → three
       fanned ±6°), the top one a cover (centred title bars), the rest body lines; `front` with `declaration` or
       `summary` → a seal with ribbons on the cover; `cover` with `course` → a tag band; `front` with `figures` or
       `tables` → a small chart block on a body page (on the cover when there is only one page);
     · QUIZ: one answer sheet with `options.questions` rows (six at most), the right bubble filled on rows 1 and 3;
       `minutes` → a clock dial in a corner; `difficulty` hard → a star cluster, easy → one leaf-like tick;
     · tilt: by `index` (−5°, +3°, −2°, +4°) as `--tilt` on the scene, so a strip never repeats an angle in a row and
       hover can straighten it (chat.css).
     Pages have rounded corners, a hairline in the ink and a soft shadow. Everything is `currentColor` (the tile sets the
     ink) over `--t-bg`; paper is the theme's surface, so the dark theme keeps its contrast.
   - X.sketch.thumb({ title, date, heading, lines }): the Work card's white page — serif title, the date, the document's
     first heading and its first lines — as HTML (text clamps and wraps as text). */
(() => {
  const W = 160, H = 112;
  let seq = 0;
  const bar = (x, y, w, h = 1.6, o = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="currentColor" opacity="${o}"/>`;
  const PAPER = 'style="fill:var(--surface)"';

  /* ── Backdrop: the gradient and two faint discs, moved around by the tile's place in the strip ── */
  const DISCS = [[[128, 16, 44], [28, 92, 9]], [[26, 100, 46], [136, 22, 8]], [[146, 96, 40], [22, 20, 10]], [[14, 24, 38], [142, 94, 9]]];
  function backdrop(id, index) {
    const [[bx, by, br], [sx, sy, sr]] = DISCS[index % DISCS.length];
    return `<defs><linearGradient id="${id}-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--t-bg)"/><stop offset="1" style="stop-color:color-mix(in oklab, var(--t-bg) 55%, var(--surface))"/></linearGradient>
      <filter id="${id}-s" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="currentColor" flood-opacity=".18"/></filter></defs>
      <rect width="${W}" height="${H}" fill="url(#${id}-g)"/><circle cx="${bx}" cy="${by}" r="${br}" fill="currentColor" opacity=".07"/><circle cx="${sx}" cy="${sy}" r="${sr}" fill="currentColor" opacity=".12"/>`;
  }
  const TILT = [-5, 3, -2, 4];
  const scene = (id, index, inner) => `<svg class="tt__art" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${backdrop(id, index)}<g class="tt__scene" style="--tilt:${TILT[index % TILT.length]}deg">${inner}</g></svg>`;

  /* ── Report: fanned pages ── */
  const PW = 56, PH = 74;
  const page = (x, y, rot, id, inner) => `<g transform="rotate(${rot} ${x + PW / 2} ${y + PH / 2})"><rect x="${x}" y="${y}" width="${PW}" height="${PH}" rx="4" ${PAPER} stroke="currentColor" stroke-opacity=".45" stroke-width="1" filter="url(#${id}-s)"/>${inner}</g>`;
  const lines = (x, y, n, w = PW - 16) => Array.from({ length: n }, (_, i) => bar(x + 8, y + i * 5, w - (i % 3) * 7, 1.4, .55)).join('');
  const cover = (x, y) => { const cx = x + PW / 2; return bar(cx - 15, y + 10, 30, 1.4, .5) + bar(cx - 11, y + 15, 22, 1.4, .5) + bar(cx - 18, y + 25, 36, 3, .9) + bar(cx - 13, y + 30, 26, 3, .9) + bar(cx - 12, y + 42, 24, 1.4, .5) + bar(cx - 9, y + 47, 18, 1.4, .5) + bar(cx - 10, y + 64, 20, 1.4, .5); };
  const seal = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-3 4 L-5 13 L-1.5 11 L1 13.5 L1.5 5Z" fill="currentColor" opacity=".55"/><path d="M3 4 L5 13 L1.5 11 L-1 13.5 L-1.5 5Z" fill="currentColor" opacity=".55"/><circle r="6" fill="currentColor" opacity=".9"/><circle r="3.4" fill="none" style="stroke:var(--surface)" stroke-width="1"/></g>`;
  const band = (x, y) => `<rect x="${x + 1}" y="${y + 2.5}" width="${PW - 2}" height="5" rx="1.5" fill="currentColor" opacity=".32"/>` + bar(x + PW / 2 - 8, y + 4.3, 16, 1.4, .95);
  const chart = (x, y) => `<g transform="translate(${x + 8} ${y})">${[[0, 6], [7, 11], [14, 4], [21, 9]].map(([dx, h]) => `<rect x="${dx}" y="${14 - h}" width="4.5" height="${h}" rx="1" fill="currentColor" opacity=".7"/>`).join('')}<path d="M0 15.5H${PW - 16}" stroke="currentColor" stroke-opacity=".5" stroke-width=".8"/></g>`;

  function pages(id, outline = {}) {
    const n = Math.max(1, +outline.chapters?.min || 1), count = n <= 2 ? 1 : n === 3 ? 2 : 3;
    const front = outline.front || [], cov = outline.cover || [];
    const sealOn = front.includes('declaration') || front.includes('summary'), bandOn = cov.includes('course'), chartOn = front.includes('figures') || front.includes('tables');
    const cx = (W - PW) / 2, cy = (H - PH) / 2 + 2;
    // Pages behind the cover, back to front; then the cover in front of them.
    const behind = [];
    if (count === 1) behind.push(page(cx + 7, cy - 5, 5, id, lines(cx + 7, cy + 9, 7)));
    else if (count === 2) behind.push(page(cx + 11, cy - 3, 6, id, lines(cx + 11, cy + 9, 8) + (chartOn ? chart(cx + 11, cy + 52) : lines(cx + 11, cy + 50, 3))));
    else {
      behind.push(page(cx + 14, cy - 2, 6, id, lines(cx + 14, cy + 9, 10)));
      behind.push(page(cx, cy - 4, 0, id, lines(cx, cy + 9, 6) + (chartOn ? chart(cx, cy + 44) : lines(cx, cy + 42, 5))));
    }
    const fx = count === 3 ? cx - 13 : count === 2 ? cx - 8 : cx - 4, fy = count === 1 ? cy + 2 : cy + 1, rot = count === 1 ? -3 : -6;
    const extras = (bandOn ? band(fx, fy) : '') + (sealOn ? seal(fx + PW - 11, fy + PH - 18) : '') + (chartOn && count === 1 ? chart(fx, fy + 52) : '');
    return behind.join('') + page(fx, fy, rot, id, cover(fx, fy) + extras);
  }

  /* ── Quiz: the answer sheet and its marks ── */
  const SW = 64, SH = 80;
  function sheet(id, options = {}) {
    const n = Math.min(6, Math.max(1, +options.questions || 5));
    const x = (W - SW) / 2 - 2, y = (H - SH) / 2 + 2, step = (SH - 14) / Math.max(n, 3);
    const rows = [];
    for (let i = 0; i < n; i++) {
      const ry = y + 9 + i * step, hit = i === 0 ? 1 : i === 2 ? 2 : -1;
      rows.push(bar(x + 6, ry + 1.2, 3, 3, .7), bar(x + 11, ry + 1.6, 16 + ((i * 5) % 11), 2.2, .75));
      for (let j = 0; j < 4; j++) rows.push(`<circle cx="${x + 36 + j * 6.5}" cy="${ry + 2.7}" r="2.1" fill="${j === hit ? 'currentColor' : 'none'}" stroke="currentColor" stroke-opacity=".7" stroke-width=".9"/>`);
    }
    const paper = `<rect x="${x}" y="${y}" width="${SW}" height="${SH}" rx="4" ${PAPER} stroke="currentColor" stroke-opacity=".45" stroke-width="1" filter="url(#${id}-s)"/>`;
    const minutes = +options.minutes;
    const clock = minutes ? `<g transform="translate(${x + SW + 10} ${y + SH - 10})"><circle r="10" ${PAPER} stroke="currentColor" stroke-opacity=".7" stroke-width="1.2" filter="url(#${id}-s)"/><path d="M0 -6V0H4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle r="1" fill="currentColor"/></g>` : '';
    const star = (sx, sy, r) => `<path transform="translate(${sx} ${sy}) scale(${r})" d="M0 -1 C.12 -.35 .35 -.12 1 0 C.35 .12 .12 .35 0 1 C-.12 .35 -.35 .12 -1 0 C-.35 -.12 -.12 -.35 0 -1Z" fill="currentColor" opacity=".8"/>`;
    const mood = options.difficulty === 'hard' ? star(x - 14, y + 10, 6) + star(x - 5, y + 2, 3.5) + star(x - 20, y + 23, 3)
      : options.difficulty === 'easy' ? `<path transform="translate(${x - 16} ${y + 10})" d="M-5 2 C-2 4 0 8 1 10 C3 3 7 -3 12 -6 C7 -1 4 4 2 11 C0 7 -3 5 -5 2Z" fill="currentColor" opacity=".75"/>` : '';
    return paper + rows.join('') + clock + mood;
  }

  function art(t = {}, index = 0) {
    const id = `sk${++seq}`;
    return scene(id, index, t.kind === 'QUIZ' || t.options ? sheet(id, t.options) : pages(id, t.outline));
  }

  function thumb({ title = '', date = '', heading = '', lines: body = [] } = {}) {
    const ps = body.filter(Boolean).slice(0, 2).map(l => `<span class="sk-page__p">${esc(l)}</span>`).join('');
    return `<span class="sk-page" aria-hidden="true" translate="no"><span class="sk-page__title">${esc(title)}</span>${date ? `<span class="sk-page__date">${esc(date)}</span>` : ''}${heading ? `<span class="sk-page__h">${esc(heading)}</span>` : ''}${ps}</span>`;
  }

  X.sketch = { art, thumb };
})();

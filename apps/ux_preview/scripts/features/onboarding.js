'use strict';
/* Onboarding: what a new member needs to learn the workspace, and nothing for everyone else.

   - New members (first 30 days): New chat greets them by name with one line on what the place is for (X.onboarding.title), and
     Getting started sits under its composer (X.onboarding.gettingStarted) until its three steps are done or it's hidden.
   - The first time a new member's landing (Knowledge) has finished loading in a workspace, the welcome card offers the product
     tour (chat.js; it walks New chat and the sidebar) or Later.
   Exports: X.onboarding.{ isNew, title, gettingStarted, welcomes, afterLanding }. Prefix: onb-. */
(() => {
  const NEW_FOR = 30 * DAY;   // how long a member counts as new

  const isNew = () => { const m = memberById(me().id); return !!m?.joined && NOW - m.joined < NEW_FOR; };
  const startHidden = () => !!D.gettingStarted?.[me().id];

  /** The canvas heading for a new member: their name and one line on what the workspace is for — never pointing at sections
      that may not be on the page. People have no separate given name, so the name is never shortened. */
  const title = () => (isNew() ? { title: `Welcome, ${me().name}`, lead: `This is where ${curWs().name} keeps its knowledge. Ask anything to get started.` } : null);

  /** New members: three steps, each done by doing it for real (a question asked, a document opened, one saved), each with one
      button while it's open: Ask focuses the composer, Browse opens Knowledge, Find one opens Knowledge and says where Save is.
      Once all three are done it says so until the member hides it. */
  function gettingStarted() {
    if (!isNew() || startHidden()) return '';
    const steps = [
      { done: myConvs().some(c => c.messages?.length), title: 'Ask your first question', desc: 'Every answer shows the documents it comes from.', action: btn('Ask', { size: 'sm', act: 'onb-ask' }) },
      { done: userList('recent').length > 0, title: 'Open a document', desc: 'Browse what the workspace holds, by domain, work or document type.', action: btn('Browse', { size: 'sm', href: '/knowledge' }) },
      { done: userList('saved').length > 0, title: 'Save one you’ll need again', desc: 'Select the bookmark on a document. Saved ones stay in Knowledge › Saved.', action: btn('Find one', { size: 'sm', act: 'onb-save' }) },
    ];
    const done = steps.filter(s => s.done).length;
    if (done === steps.length) {
      return `<section class="onb-start onb-start--done" aria-labelledby="onb-start-title">
        <div class="onb-start__head">
          <span class="onb-start__ok" aria-hidden="true">${ic('check', 'i-sm')}</span>
          <div class="grow"><h2 class="onb-start__title" id="onb-start-title">You’re all set</h2><p class="onb-start__desc">You’ve asked, read and saved.</p></div>
          ${btn('Hide', { size: 'sm', act: 'onb-hide' })}
        </div>
      </section>`;
    }
    return `<section class="onb-start" aria-labelledby="onb-start-title">
      <div class="onb-start__head">
        <div class="grow"><h2 class="onb-start__title" id="onb-start-title">Getting started</h2><p class="onb-start__desc"><span>${esc(`${done} of ${steps.length} done`)}</span><span class="res-dot" aria-hidden="true">·</span>${linkBtn('Take the tour', { act: 'onb-tour' })}</p></div>
        <div class="progress-bar onb-start__bar" role="progressbar" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuenow="${done}" aria-label="Getting started"><span class="progress-bar__fill" style="width:${Math.round((done / steps.length) * 100)}%"></span></div>
        ${iconBtn('x', 'Hide getting started', { size: 'sm', act: 'onb-hide' })}
      </div>
      <ol class="onb-start__steps">${steps.map((s, i) => `<li class="${cx('onb-step', s.done && 'is-done')}">
        <span class="onb-step__mark" aria-hidden="true">${s.done ? ic('check', 'i-sm') : i + 1}</span>
        <div class="onb-step__body"><h3 class="onb-step__title">${esc(s.title)}${s.done ? '<span class="sr-only"> (done)</span>' : ''}</h3><p class="onb-step__desc">${esc(s.desc)}</p></div>
        ${s.done ? '' : s.action}
      </li>`).join('')}</ol>
    </section>`;
  }

  /* ═══════════════ Welcome: a new member's first visit ═══════════════
     One onboarding entry, by choice. The first time a new member's New chat has finished loading in a workspace (nothing else
     open), a welcome card offers the product tour (chat.js) or Later. It also confirms joining: joining shows no toast of its own
     when the card is due (welcomes). One way out: Later (or Escape) is an answer, remembered per person and workspace; Take a
     quick tour counts once the tour ends. Getting started's "Take the tour" and Help › Product tour bring the tour back. */
  const welcomes = () => isNew() && !X.tour.seen() && !X.tour.busy();
  function welcomeMaybe() {
    if (!S.signedIn || S.cur?.r.page !== 'catalog' || S.navLoading || !['live', 'empty'].includes(S.pageState)) return;
    if (S.modal || S.drawer || S.palette || S.menu || S.popover || !welcomes()) return;
    openModal('onb-welcome', { steps: X.tour.count() });
  }
  M['onb-welcome'] = ({ steps }) => ({
    title: `Welcome to ${curWs().name}`, icon: 'sparkles', size: 'sm', guard: true, noClose: true,
    desc: esc('Here you ask questions and get answers from the documents you can read, with their sources.'),
    footStart: `<span class="t-sm muted">${esc(plural(steps, 'step'))}</span>`,
    foot: btn('Later', { act: 'onb-welcome-later' }) + btn('Take a quick tour', { v: 'primary', act: 'onb-welcome-tour' }),
  });
  A['onb-welcome-later'] = () => { X.tour.markSeen(); closeModal(); };
  A['onb-welcome-tour'] = () => { closeModal(); X.startTour(); };
  /* Escape answers Later (an open menu or the palette takes it first). */
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || S.modal?.name !== 'onb-welcome' || S.menu || S.palette || S.popover) return;
    e.preventDefault(); e.stopImmediatePropagation(); A['onb-welcome-later']();
  }, true);

  /* ═══════════════ Actions ═══════════════ */
  A['onb-ask'] = () => { const t = $('#chat-input'); if (!t) return; t.scrollIntoView({ block: 'center', behavior: 'smooth' }); t.focus({ preventScroll: true }); };
  A['onb-tour'] = () => X.startTour();
  A['onb-save'] = () => { go('/knowledge'); toast('Select the bookmark on a document to save it.'); };
  A['onb-hide'] = () => {
    const id = me().id;
    (D.gettingStarted ??= {})[id] = true; persist(); refresh();
    toast('Getting started hidden', { action: { label: 'Undo', run: () => { delete D.gettingStarted[id]; persist(); refresh(); } } });
  };

  /** After the landing (Knowledge) renders: a new member's first visit gets the welcome card. */
  const afterLanding = () => setTimeout(welcomeMaybe);
  X.onboarding = { isNew, title, gettingStarted, welcomes, afterLanding };
})();

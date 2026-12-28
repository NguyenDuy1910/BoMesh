/* Ask the assistant beside the page: the one side panel for asking about what is open — a question of a quiz
   (work-learning.js), a document in the Reader (reader.js) — so asking never leaves the page. Nothing in its header goes
   elsewhere: *Wider* grows it in place, × closes it. Each exchange is also a conversation in Recent that searches only
   those documents (`X.recordAsk`, chat.js).
     X.askPanel.html({ act, title?, wait?, ctx?, msgs, cite?, suggs?, bind, value, placeholder, note, busy })
   `act`: the owner's action prefix (`{act}-send`, `{act}-close`). `title` and `wait` when the panel goes on in the
   conversation that made the work instead of asking about a passage. Styles: `.quiz-ask` (styles/pages/work.css). */
(() => {
  'use strict';
  const state = () => ui('askPanel', { wide: false });
  A['ask-wide'] = () => { const s = state(); s.wide = !s.wide; refresh(); };
  function html({ act, title = 'Ask the assistant', wait = 'Reading the passage…', ctx = '', msgs, cite, suggs = '', bind, value, placeholder, note, busy }) {
    const wide = state().wide;
    const thread = msgs.map(m => `<div class="quiz-ask__q">${esc(m.q)}</div>${m.a == null ? `<div class="quiz-ask__wait" role="status">${spinner('sm')}<span>${esc(wait)}</span></div>` : `<div class="chat-answer quiz-ask__a">${X.answerHtml(m.a, { cite: () => cite?.(m) || '' })}</div>`}`).join('');
    return `<aside class="${cx('split__panel quiz-ask', wide && 'split__panel--wide')}" aria-labelledby="ask-panel-h">
      <header class="panel__header"><span class="panel__title" id="ask-panel-h">${esc(title)}</span>${iconBtn(wide ? 'chevron-right' : 'maximize', wide ? 'Narrower' : 'Wider', { size: 'sm', act: 'ask-wide', cls: 'quiz-ask__wide' })}${iconBtn('x', 'Close', { size: 'sm', act: act + '-close' })}</header>
      <div class="panel__body quiz-ask__body" id="ask-panel-body" data-keep-scroll>${ctx}${thread}${suggs}</div>
      <footer class="quiz-ask__foot"><div class="quiz-ask__compose">${input({ id: 'ask-panel-in', bind, value, placeholder, onEnter: act + '-send', attrs: `aria-label="${esc(placeholder)}" ${busy ? 'disabled' : ''}` })}${btn('', { v: 'primary', size: 'sm', icon: 'arrow-up', act: act + '-send', tip: 'Send', disabled: busy })}</div><p class="quiz-ask__note">${ic('lock', 'i-xs')}<span>${esc(note)}</span></p></footer>
    </aside>`;
  }
  /** The newest exchange in view and the cursor in the box. */
  const settle = () => requestAnimationFrame(() => { const b = $('#ask-panel-body'); if (b) b.scrollTop = b.scrollHeight; $('#ask-panel-in')?.focus(); });
  X.askPanel = { html, settle };
})();

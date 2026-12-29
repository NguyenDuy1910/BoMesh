'use strict';
/* Operations, simulated: what WatchOperation streams (api_design.md › Operations; openapi `OperationStep`). A run is a
   plan of steps — READ a document, SEARCH the library, OUTLINE, WRITE (a chapter, questions with a count), CHECK, SAVE —
   and X.ops.run plays it: each step is emitted RUNNING, its count ticks up, then DONE (or FAILED), with the operation's
   progressPercent alongside. Events have the stream's own shapes, so a page renders them as the web will:
     { type: 'step', step: { name, kind, state, subject, count, items, startTime, endTime } }
     { type: 'progress', pct }
     { type: 'done', error }            error: null | 'CANCELLED' | 'INTERNAL'
   A step's identity is its `name` (operations/{op}/steps/{n}); a later event for the same name replaces the earlier one.
   Nothing here knows what is being made: the plan's `work` hooks (run when a step is done, or at each count tick)
   produce the result, and the caller keeps the steps it was sent. */
(() => {
  const TICK = 700;
  const KINDS = ['READ', 'SEARCH', 'OUTLINE', 'WRITE', 'CHECK', 'SAVE'];
  const now = () => new Date().toISOString();
  /** A fresh RUNNING step from a plan item; `n` is its number in the operation. */
  const stepOf = (op, n, p) => ({
    name: `operations/${op}/steps/${n}`, kind: KINDS.includes(p.kind) ? p.kind : 'WRITE', state: 'RUNNING',
    ...(p.subject ? { subject: p.subject } : {}), ...(p.total ? { count: { done: 0, total: p.total } } : {}), ...(p.items?.length ? { items: [...p.items] } : {}), startTime: now(),
  });
  /** Plays `plan` — { op, steps: [{ kind, subject?, items?, total?, work?(step, done) }], tick?, failAt?, from?, offset? }
      — sending each event to `onEvent` (a step event carries `index`, the plan item it is for). `from`: steps already
      done before (a resumed run), skipped without events. `offset`: steps the operation already numbered (a run that
      goes on with a new plan). `failAt`: the index of a step that fails (the prototype's Error page state). Returns
      { stop() }: the running step fails and the operation ends CANCELLED. A plan step with a `total` ticks its count one
      by one, faster when there are many. The plan's steps may grow while it plays (an outline adds its chapters). */
  function run(plan, onEvent) {
    const op = plan.op || uid('op'), steps = plan.steps || [], tick = plan.tick || TICK, offset = plan.offset || 0;
    let i = Math.max(0, plan.from || 0), cur = null, timer = 0, stopped = false;
    const emit = ev => { if (!stopped) onEvent(ev); };
    const progress = frac => emit({ type: 'progress', pct: Math.min(99, Math.round((100 * (i + frac)) / Math.max(1, steps.length))) });
    const end = (error, step) => {
      clearTimeout(timer); stopped = true;
      if (step && step.state === 'RUNNING') { step.state = 'FAILED'; step.endTime = now(); onEvent({ type: 'step', step: { ...step }, index: i }); }
      onEvent({ type: 'done', error });
    };
    const settle = () => {
      cur.state = 'DONE'; cur.endTime = now(); emit({ type: 'step', step: { ...cur }, index: i });
      i++; progress(0);
      next();
    };
    const next = () => {
      if (stopped) return;
      if (i >= steps.length) { emit({ type: 'progress', pct: 100 }); emit({ type: 'done', error: null }); stopped = true; return; }
      const p = steps[i];
      cur = stepOf(op, offset + i + 1, p);
      emit({ type: 'step', step: { ...cur }, index: i });
      if (plan.failAt === i) { timer = setTimeout(() => end('INTERNAL', cur), tick); return; }
      const total = cur.count?.total || 0;
      if (!total) { timer = setTimeout(() => { try { p.work?.(cur, 0); } catch (e) { console.error(e); } settle(); }, tick); return; }
      const ms = Math.max(120, Math.min(tick, 3500 / total));
      const one = () => {
        if (stopped) return;
        cur.count = { done: cur.count.done + 1, total };
        try { p.work?.(cur, cur.count.done); } catch (e) { console.error(e); }
        emit({ type: 'step', step: { ...cur, count: { ...cur.count } }, index: i });
        progress(cur.count.done / total);
        if (cur.count.done >= total) settle(); else timer = setTimeout(one, ms);
      };
      timer = setTimeout(one, ms);
    };
    timer = setTimeout(next, Math.min(tick, 300));
    return { stop: () => { if (!stopped) end('CANCELLED', cur); } };
  }
  /** Keeps a list of steps as the stream sends them: replaced by name, ordered by first appearance. */
  const upsert = (steps, step) => { const i = steps.findIndex(s => s.name === step.name); if (i < 0) steps.push(step); else steps[i] = step; return steps; };
  X.ops = { run, upsert, KINDS };
})();

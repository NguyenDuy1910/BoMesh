/* The simulated agent of a mode's turns (conversation_loop.md › Modes): what the server's turn does in a conversation
   whose mode loads a skill — the same turn as Ask (notes, a search, reads, then the answer, streamed by features/chat.js)
   with the mode's tools. Which behaviour plays comes from the mode's data (data/modes.js `skills`), never its key; a mode
   with no skill here (Ask) gets Ask's turn (features/chat-files.js `plan`). What it says is data/modes.js
   `D.agentReplies`, in the language the person writes in.
   - First the request: what to make and from what — every message so far (a clarification adds to the first), the
     documents attached or named. Too vague to start (no topic, no document): one short question, once, as plain
     answer text (the Message resource has no suggested replies). Otherwise it searches (or reads what was sent), says
     what it found and starts the work: the same
     CreateArtifact the tools call (create_quiz / create_report), in the conversation's space when it is scoped to one
     (a course's staff: the quiz for students, a draft until published). Its card in the thread follows the run.
   - Then the conversation goes on about that work: a change ("câu 2 khó hơn", "thêm 5 câu", "viết lại mục 2.1 ngắn
     hơn") is revise_artifact — the agent says what it is changing, the same card shows Updating, then "Updated just now";
     a question ("giải thích câu 3") is answered from the work's own content with its source. While the work is still
     being made a change is refused (the server's FAILED_PRECONDITION), said plainly. Nothing is invented to satisfy a
     request: what the documents can't give is said instead. */
(() => {
  'use strict';
  const MAX = 5;
  const VI = /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;
  /** The reply language: the person's own (Vietnamese when they write it). */
  const langOf = q => (VI.test(q) ? 'vi' : 'en');
  const say = (skill, id, L, x = {}) => D.agentReplies[skill][id](x)[L];
  const M = () => X.chatModes;
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** Words that only ask for the work, not what it is about (a request made only of these has no topic). */
  const filler = re => new RegExp(`(?<![\\p{L}\\p{N}])(?:${re})(?![\\p{L}\\p{N}])`, 'giu');
  const QUIZ_WORDS = filler('tạo|soạn|làm|cho|giúp|mình|tôi|em|một|bài|đề|luyện tập|luyện|kiểm tra|trắc nghiệm|thi thử|câu hỏi|câu|mức|độ|khó|dễ|cân bằng|nhanh|phút|please|make|create|write|give|me|a|an|the|quiz|practice|practise|mock|exam|test|questions?|minutes?|hard|easy|balanced|some|new|\\d+');
  const REPORT_WORDS = filler('viết|làm|soạn|giúp|mình|tôi|em|một|cho|bài|báo cáo|tiểu luận|khóa luận|đồ án|please|write|make|me|a|an|the|report|essay|thesis|project');

  /* ═══════════════ What the conversation holds ═══════════════ */
  /** The work this conversation made last (its card is in the thread), or null. */
  function workOf(conv) {
    for (let i = conv.messages.length - 1; i >= 0; i--) {
      const ref = (conv.messages[i].artifacts || []).find(r => r.work && X.work.byId(r.work));
      if (ref) return X.work.byId(ref.work);
    }
    return null;
  }
  /** What the person has asked for so far: every message (a clarification adds to the request) and every file sent. */
  function requestOf(conv, q, files) {
    const users = conv.messages.filter(m => m.role === 'user');
    const all = [...users.flatMap(m => (m.files || []).map(X.chat.normFile)), ...files];
    return { text: users.map(m => m.text).join('\n') || q, files: all.filter((f, i) => f.doc && all.findIndex(x => x.doc === f.doc) === i) };
  }
  /** Documents the request names in quotes (“…”), when the person can read them. */
  const named = text => [...text.matchAll(/“([^”]+)”/g)].map(m => D.docs.find(d => docTitle(d) === m[1] && X.chat.canDoc(d) && !d.archived)).filter(Boolean).map(d => d.id);
  /** The template the request names (its title, in either language). */
  const templateIn = (mode, text) => M().templatesOf(mode).find(t => [t.title.vi, t.title.en].some(s => s && text.toLowerCase().includes(s.toLowerCase()))) || null;
  /** The topic: the first message line that says what the work is about (a clarification's answer, when the first
      message only asked for the work), without the template's name. */
  function topicOf(text, t, words) {
    const strip = line => { let s = line; if (t) [t.title.vi, t.title.en].filter(Boolean).forEach(x => { s = s.replace(new RegExp(`^\\s*${escRe(x)}\\s*:?\\s*`, 'i'), ''); }); return s.trim().replace(/[.?!]+$/, ''); };
    return text.split('\n').map(strip).find(line => hasTopic(line, words)) || '';
  }
  const hasTopic = (text, words) => tokens(text.replace(words, ' ')).length > 0;
  const shortTopic = s => (s.length > 60 ? s.slice(0, 60).replace(/\s+\S*$/, '') + '…' : s);
  /** Where the search looks, said in a note: the conversation's space, else the documents the person can read. (Never
      "library": a note naming code words reads as technical and is hidden, chat.js `technicalNote`.) */
  const whereSaid = (conv, L) => spaceById(conv.space)?.name || (L === 'vi' ? 'những tài liệu bạn được đọc' : 'the documents you can read');
  /** The search as a step: the scope as Ask says it, the topic, what it found. */
  const searchStep = (conv, q, docs) => ({ k: 'search', label: `Searched ${spaceById(conv.space)?.name || 'your knowledge'}`, q: q.length > 60 ? q.slice(0, 57).trimEnd() + '…' : q, docs, hits: {} });
  const readStep = id => { const d = docById(id); return { k: 'read', label: `Read ${d.name}`, doc: id }; };
  const turn = o => ({ text: '', citations: [], noResults: null, partial: false, next: null, gap: null, lowConf: false, work: [], ...o });
  /** Work whose change is being applied now (the revise operation): not stored, so a reload never leaves it updating. */
  const UPDATING = new Set();
  const updating = w => UPDATING.has(w.id);
  /** A change the server applies as a new revision: the card shows Updating, then when it was changed (`w.changed`; never
      a revision number — a report counts every chapter save as one). */
  function revising(w, change) {
    return () => {
      UPDATING.add(w.id);
      setTimeout(() => { if (X.work.byId(w.id)) { w.changed = Date.now(); change(); } UPDATING.delete(w.id); refresh(); srAnnounce(`${w.title}: updated`); }, 1400);
      return [{ work: w.id }];
    };
  }

  /* ═══════════════ quiz-writing: make a quiz, then change it by saying so ═══════════════ */
  const quiz = {
    create(q, conv, files, L, mode, fresh) {
      const req = fresh ? { text: q, files } : requestOf(conv, q, files), text = req.text, S_ = 'quiz-writing';
      const t = templateIn(mode, text), topic = topicOf(text, t, QUIZ_WORDS);
      const docs = [...new Set([...req.files.map(f => f.doc).filter(id => X.work.readable(id)), ...named(text)])].slice(0, MAX);
      // Too vague to start: one short question, once — then it starts with what it has.
      const asked = conv.messages.some(m => m.role === 'assistant' && (m.state || 'done') === 'done');
      if (!docs.length && !t && !hasTopic(text, QUIZ_WORDS) && !asked) {
        return turn({ text: say(S_, 'clarify', L) });
      }
      const o = t?.options || {}, n = +(text.match(/(\d+)\s*(?:câu|questions?)/i)?.[1] || o.questions || 0);
      const mix = /khó|hard/i.test(text.replace(/khó hơn|harder/gi, '')) ? 'hard' : /dễ|easy/i.test(text) ? 'easy' : o.difficulty || 'balanced';
      const exam = /thi thử|mock exam|\bexam\b/i.test(text) || !!o.minutes, minutes = exam ? +(text.match(/(\d+)\s*(?:phút|min)/i)?.[1] || o.minutes || 15) : 0;
      const p = M().quizIn(spaceById(conv.space)), staff = !!p?.staff, workflow = p?.workflow || 'practice-quiz';
      const options = { count: n ? Math.min(n, 30) : 'auto', mix, ...(staff ? {} : { format: exam ? 'exam' : 'practice', ...(exam ? { minutes } : {}) }), ...(topic ? { focus: topic } : {}) };
      const work = [];
      let title = '';
      if (docs.length) {
        work.push({ k: 'note', text: say(S_, 'attached', L, { n: docs.length }) }, ...docs.map(readStep));
        try { title = WORK_KINDS.quiz.title({ workflow, space: p?.sp.id || null, sources: docs, options }); } catch (_) { /* a title from the topic */ }
      } else {
        const set = X.quiz.topicSet(topic);
        work.push({ k: 'note', text: say(S_, 'look', L, { scope: whereSaid(conv, L), topic: shortTopic(topic) }) }, searchStep(conv, topic, set?.grounded ? [set.doc] : []));
        work.push({ k: 'note', text: set?.grounded ? say(S_, 'found', L, { doc: docTitle(docById(set.doc)) }) : say(S_, 'general', L, { topic: shortTopic(topic) }) });
      }
      work.push({ k: 'skill', label: 'Read the instructions' }, { k: 'export', label: 'Created a quiz' });
      title ||= `${L === 'vi' ? (staff ? 'Bài kiểm tra' : exam ? 'Thi thử' : 'Luyện tập') : (staff ? 'Quiz' : exam ? 'Mock exam' : 'Practice')} — ${shortTopic(topic)}`;
      const x = { title, count: n ? Math.min(n, 30) : 0, mix, minutes, space: p?.sp.name, code: p?.sp.code || p?.sp.name };
      return turn({
        work, text: say(S_, staff ? 'startStaff' : 'start', L, x),
        apply: () => [{ work: X.work.create({ kind: 'quiz', workflow, title, space: p?.sp.id || null, sources: docs, options, quiet: true, autoTitle: false, conv: conv.id }).id }],
      });
    },
    follow(q, conv, files, L, w) {
      const S_ = 'quiz-writing', s = q.toLowerCase();
      const m = (re, i = 1) => s.match(re)?.[i];
      const level = /khó hơn|harder/.test(s) ? 'harder' : /dễ hơn|easier/.test(s) ? 'easier' : null;
      const intent = level && m(/(?:câu|question)\s*(\d+)/) ? { replace: +m(/(?:câu|question)\s*(\d+)/), level }
        : m(/(?:đổi|thay|replace|change)\s*(?:câu|question)\s*(\d+)/) ? { replace: +m(/(?:đổi|thay|replace|change)\s*(?:câu|question)\s*(\d+)/), level: null }
        : /(?:thêm|add)\s*(\d+)?\s*(?:câu|questions?|more)/.test(s) ? { add: +(m(/(?:thêm|add)\s*(\d+)/) || 5) }
        : m(/(?:bỏ|xóa|xoá|remove|delete)\s*(?:câu|question)\s*(\d+)/) ? { remove: +m(/(?:bỏ|xóa|xoá|remove|delete)\s*(?:câu|question)\s*(\d+)/) }
        : m(/(?:giải thích|explain|vì sao|why)[^\d]{0,20}(\d+)/) ? { explain: +m(/(?:giải thích|explain|vì sao|why)[^\d]{0,20}(\d+)/) }
        : null;
      if (!intent) return null;
      if (w.status === 'generating' || updating(w)) return turn({ text: say(S_, 'busy', L) });
      if (w.status === 'failed' || !w.data?.questions?.length) return null;
      const total = w.data.questions.length, n = intent.replace || intent.remove || intent.explain;
      if (n && !X.quiz.questionAt(w, n)) return turn({ text: say(S_, 'missing', L, { n, total }) });
      if (intent.explain) {
        const it = X.quiz.questionAt(w, n), cited = !!it.cite?.item && X.work.readable(it.cite.item);
        const citations = cited ? [X.cite.resolve({ n: 1, item: it.cite.item, highlights: it.cite.highlights, quote: it.cite.quote })] : [];
        return turn({ text: say(S_, 'explain', L, { n, q: it.q, letter: 'ABCD'[it.answer], option: it.options[it.answer], explain: it.explain || '', cited }), citations, work: cited ? [readStep(it.cite.item)] : [] });
      }
      if (intent.replace) {
        const next = X.quiz.pickReplace(w, n, intent.level);
        if (!next) return turn({ text: say(S_, 'noReplace', L, { n, level: intent.level }) });
        return turn({ text: say(S_, 'replaced', L, { n, level: intent.level, topic: next.topic || X.quiz.questionAt(w, n).topic || '', q: next.q }), apply: revising(w, () => X.quiz.apply(w, { replace: n, with: next })) });
      }
      if (intent.add) {
        const more = X.quiz.pickAdd(w, intent.add);
        if (!more.length) return turn({ text: say(S_, 'noAdd', L) });
        return turn({ text: say(S_, 'added', L, { k: more.length, asked: intent.add }), apply: revising(w, () => X.quiz.apply(w, { add: more })) });
      }
      if (total < 2) return turn({ text: say(S_, 'keepOne', L) });
      return turn({ text: say(S_, 'removed', L, { n, left: total - 1 }), apply: revising(w, () => X.quiz.apply(w, { remove: n })) });
    },
  };

  /* ═══════════════ student-report: write a report, then change it by saying so ═══════════════ */
  const report = {
    create(q, conv, files, L, mode, fresh) {
      const req = fresh ? { text: q, files } : requestOf(conv, q, files), text = req.text, S_ = 'student-report';
      const t = templateIn(mode, text), topic = topicOf(text, t, REPORT_WORDS);
      // A file of the person's own sent to be continued: kept as written; only its empty sections are written.
      const own = /viết tiếp|tiếp tục|bản nháp|continue|draft|unfinished/i.test(text) ? req.files.find(f => f.kind === 'upload' && /\.(docx|md|txt)$/i.test(f.name)) : null;
      const docs = [...new Set([...req.files.filter(f => f !== own).map(f => f.doc).filter(id => X.work.readable(id)), ...named(text)])].slice(0, MAX);
      const asked = conv.messages.some(m => m.role === 'assistant' && (m.state || 'done') === 'done');
      if (!docs.length && !own && !t && !hasTopic(text, REPORT_WORDS) && !asked) return turn({ text: say(S_, 'clarify', L) });
      const work = [];
      let sources = docs;
      if (docs.length || own) work.push({ k: 'note', text: say(S_, 'attached', L, { n: docs.length + (own ? 1 : 0) }) }, ...[...docs, ...(own ? [own.doc] : [])].map(readStep));
      if (!docs.length && topic) {
        sources = X.report.libraryDocs(topic);
        work.push({ k: 'note', text: say(S_, 'look', L, { scope: whereSaid(conv, L), topic: shortTopic(topic) }) }, searchStep(conv, topic, sources));
        work.push({ k: 'note', text: sources.length ? say(S_, 'found', L, { docs: sources.map(id => `“${docTitle(docById(id))}”`).join(', ') }) : say(S_, 'general', L) });
      }
      if (own) work.push({ k: 'note', text: say(S_, 'continueDraft', L, { file: bareName(own.name) }) });
      work.push({ k: 'note', text: say(S_, 'plan', L, { type: t ? M().txt(t.title) : '' }) }, { k: 'skill', label: 'Read the instructions' }, { k: 'export', label: 'Created a report' });
      const cut = topic.length > 120 ? topic.slice(0, 120).replace(/\s+\S*$/, '') : topic, first = cut.charAt(0).toLocaleUpperCase(L) + cut.slice(1);
      const title = first || (own ? bareName(own.name) : L === 'vi' ? 'Báo cáo' : 'Report');
      const options = { report: { type: t?.key || 'auto', layout: null, draft: own ? { doc: own.doc, name: own.name, text: null } : null }, ...(topic ? { focus: topic } : {}) };
      return turn({
        work, text: say(S_, 'start', L, { title }),
        apply: () => [{ work: X.work.create({ kind: 'draft', workflow: 'draft', title, space: null, sources: own ? [...sources, own.doc] : sources, options, quiet: true, autoTitle: false, conv: conv.id }).id }],
      });
    },
    follow(q, conv, files, L, w) {
      const S_ = 'student-report', s = q.toLowerCase();
      const num = s.match(/(?:mục|phần|section)\s*(\d+(?:\.\d+)*)/)?.[1];
      const intent = /viết tiếp|tiếp tục viết|continue writing|write the rest/.test(s) ? { kind: 'empty' }
        : num && /viết lại|rút gọn|làm ngắn|ngắn hơn|gọn hơn|rewrite|write again|shorten|shorter/.test(s) ? { kind: /ngắn|gọn|shorter|shorten/.test(s) ? 'shorten' : 'write', n: num }
        : null;
      if (!intent) return null;
      if (w.status === 'generating' || updating(w)) return turn({ text: say(S_, 'busy', L) });
      if (intent.kind === 'empty') {
        const n = X.report.left(w);
        if (!n) return turn({ text: say(S_, 'nothingEmpty', L) });
        return turn({ text: say(S_, 'continuing', L, { n }), apply: () => { w.changed = Date.now(); X.report.revise(w, { kind: 'empty' }); return [{ work: w.id }]; } });
      }
      const at = X.report.sectionAt(w, intent.n);
      if (!at) return turn({ text: say(S_, 'noSection', L, { n: intent.n, list: X.report.numbers(w).join(', ') }) });
      if (intent.kind === 'shorten') {
        const cut = X.report.shorter(w, at.id);
        if (!cut) return turn({ text: say(S_, 'asShort', L, { head: at.head }) });
        return turn({ text: say(S_, 'shortened', L, { head: at.head }), apply: revising(w, () => X.report.revise(w, { sid: at.id, kind: 'shorten', ...cut })) });
      }
      return turn({ text: say(S_, 'rewritten', L, { head: at.head }), apply: revising(w, () => X.report.revise(w, { sid: at.id, kind: 'write' })) });
    },
  };

  const AGENTS = { 'quiz-writing': quiz, 'student-report': report };
  /** A request for new work after one was made ("tạo đề khác", "make another quiz"): a new piece, not a change. */
  const NEW_WORK = /(?:tạo|soạn|làm|viết)\s+(?:thêm\s+)?(?:một\s+)?(?:đề|bài|báo cáo)\s+(?:mới|khác)|\b(?:new|another)\s+(?:quiz|report|exam)\b/i;
  /** A question about the subject rather than a change to the work: answered the way Ask answers (the mode keeps
      knowledge_search and read_resource among its tools). */
  const QUESTION = /\?\s*$|là gì|thế nào|như thế nào|tại sao|^\s*(?:what|why|how|when|where|which|who)\b/i;

  /** The turn for a conversation whose mode loads one of these skills, or null (Ask's turn plays instead). */
  function plan(q, conv, files, edit) {
    const mode = X.chatModes?.byKey(conv.mode), skill = mode?.skills?.find(k => AGENTS[k]);
    if (!skill || edit) return null;
    const A_ = AGENTS[skill], L = langOf(q), w = workOf(conv);
    if (!w) return A_.create(q, conv, files, L, mode, false);
    const out = A_.follow(q, conv, files, L, w);
    if (out) return out;
    if (files.length || NEW_WORK.test(q)) return A_.create(q, conv, files, L, mode, true);
    if (QUESTION.test(q)) return null;
    // Nothing it can do from this: say what it can change.
    return turn({ text: say(skill, 'help', L) });
  }

  /** The turn a message about a quiz plays when it is sent from the quiz's page (*Keep chatting*): the change it asks
      for, else what can be changed. */
  const change = (w, q) => { const L = langOf(q); return quiz.follow(q, null, [], L, w) || turn({ text: say('quiz-writing', 'help', L) }); };

  X.modeAgent = { plan, change, updating };
})();

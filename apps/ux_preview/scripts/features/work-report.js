/* Reports — New chat's Report job (docs/NEW_CHAT.md › Report; design/04–17): a course report, a project or essay, a
   graduation thesis or an internship report, written from a topic or from the student's unfinished file and laid out to
   standard. A report is a draft (features/work-research.js hands it over with `variant`), so it lives in Work with every
   other draft; its page is this file.
   - One run, no gate: read → outline (saved at once: the report with empty sections) → each section written and saved,
     chapter by chapter → the introduction, the conclusion and the summary. Stop keeps what is written; Continue writing
     writes the sections still empty. An unfinished file is kept as it is: only its empty sections are written.
   - Nothing is invented. A section is written from passages of the documents (those chosen, else the library the student
     can read) and cites them; what they don't cover — and everything only the student knows (results, measurements,
     reasons, acknowledgements, declarations) — is a visible gap, `[CẦN BỔ SUNG: …]` / `[TO ADD: …]`. A reference is the
     document's own name; its author and year are gaps until the student fills them in.
   - Numbers are never stored: chapters, sections, figures, tables and citations are numbered from their order.
   - The page: contents (a state per part) · the document (cover summary, front parts, sections) · one panel: Check ·
     Cover · Layout · References · Versions. Print view lays the same text out on A4 pages. Under 1280 px the contents
     and the panel are drawers opened from a bar at the foot of the page.
   Prefix: rp-. */
(() => {
  'use strict';
  const W = id => X.work.byId(id);
  /** A draft made in Report. (One written before reports had this page holds finished HTML: it stays an ordinary draft.) */
  const isReport = w => w?.kind === 'draft' && !!w.options?.report && !w.data?.html;
  /** The report's text once its outline is saved (null while the run is still reading and making the outline). */
  const rep = w => (w?.data?.report?.sections ? w.data.report : null);
  const curWork = () => { const w = S.cur?.r.page === 'workItem' ? W(S.cur.params.id) : null; return isReport(w) && rep(w) ? w : null; };
  const ru = w => ui('rp:' + w.id, { tab: 'check', view: 'edit', edit: null, rename: null, busy: null, sample: false });
  const mine = w => w.owner === me().id;
  /** Editing waits while a run writes (the server refuses writes then); print view only shows. */
  const canEdit = w => mine(w) && w.status !== 'generating' && ru(w).view !== 'print';
  /** Three columns need room: under 1280 px the contents and the panel are drawers. */
  const wide = () => ($('#frame')?.clientWidth || innerWidth) >= 1280;
  const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

  /* ═══════════════ Types, front parts and the document's own words ═══════════════ */
  const TYPES = {
    course: ['Course report', 'End of term, course essay', 'book'],
    project: ['Project or essay', 'A specialised project or essay, with the lecturer’s comments', 'layers'],
    thesis: ['Graduation thesis', 'With a declaration, acknowledgements and a summary', 'graduation'],
    internship: ['Internship report', 'With the supervisor’s comments', 'briefcase'],
  };
  /** Front parts in the order they are printed; the type sets which are on (the student turns any on or off). */
  const FRONT = ['supervisor_comments', 'declaration', 'acknowledgements', 'summary', 'assignments', 'contents', 'figures', 'tables', 'abbreviations'];
  const FRONT_ON = {
    course: ['assignments', 'contents', 'figures', 'tables', 'abbreviations'],
    project: ['supervisor_comments', 'assignments', 'contents', 'figures', 'tables', 'abbreviations'],
    thesis: ['supervisor_comments', 'declaration', 'acknowledgements', 'summary', 'contents', 'figures', 'tables', 'abbreviations'],
    internship: ['supervisor_comments', 'acknowledgements', 'contents', 'figures', 'tables'],
  };
  /** Front parts that hold the student's own words (empty is a gap); the others are made from the report itself. */
  const FRONT_TEXT = ['declaration', 'acknowledgements', 'summary'];
  /** What each type's cover carries; a key that is there and empty is a gap. */
  const COVER = {
    course: ['school', 'faculty', 'kind_label', 'course', 'title', 'supervisor', 'class_code', 'students', 'place_date'],
    project: ['school', 'faculty', 'kind_label', 'course', 'title', 'supervisor', 'class_code', 'students', 'place_date'],
    thesis: ['school', 'faculty', 'kind_label', 'title', 'supervisor', 'students', 'place_date'],
    internship: ['school', 'faculty', 'kind_label', 'title', 'supervisor', 'students', 'place_date'],
  };
  /** The fixed words of the document, in its own language (never the interface's): one table for the page, the print
      view and the downloaded file. */
  const L = {
    vi: {
      chapter: 'Chương', figure: 'Hình', table: 'Bảng', refs: 'Tài liệu tham khảo', gap: 'CẦN BỔ SUNG', topic: 'Đề tài', ai: 'Khai báo sử dụng AI', appendix: 'Phụ lục', frame: 'Mở đầu và kết luận',
      kind: { course: 'Báo cáo môn học', project: 'Đồ án chuyên ngành', thesis: 'Khóa luận tốt nghiệp', internship: 'Báo cáo thực tập' },
      front: { supervisor_comments: 'Nhận xét của giảng viên', declaration: 'Lời cam đoan', acknowledgements: 'Lời cảm ơn', summary: 'Tóm tắt', assignments: 'Bảng phân công nhiệm vụ', contents: 'Mục lục', figures: 'Danh mục hình', tables: 'Danh mục bảng', abbreviations: 'Danh mục chữ viết tắt' },
      cover: { course: 'Môn học', supervisor: 'Giảng viên hướng dẫn', class_code: 'Lớp học phần', students: 'Sinh viên thực hiện' },
      need: { school: 'tên trường', faculty: 'tên khoa', kind_label: 'loại báo cáo', course: 'tên môn học', title: 'tên đề tài', supervisor: 'họ tên giảng viên', class_code: 'mã lớp học phần', place_date: 'nơi, tháng năm', name: 'họ tên sinh viên', student_id: 'mã số sinh viên', author: 'tác giả', year: 'năm, nơi công bố' },
      assign: ['Họ và tên', 'MSSV', 'Công việc', 'Mức độ hoàn thành'],
      intro: 'Mở đầu', end: 'Kết luận', theory: 'Cơ sở lý thuyết', concepts: 'Các khái niệm chính', overview: 'Tổng quan', related: 'Các nghiên cứu liên quan', analysis: 'Phân tích và thiết kế', require: 'Yêu cầu', design: 'Thiết kế', build: 'Cài đặt và đánh giá', setup: 'Cài đặt', results: 'Kết quả thử nghiệm', experiment: 'Thực nghiệm', org: 'Giới thiệu đơn vị thực tập', about: 'Lĩnh vực hoạt động', work: 'Nội dung thực tập', tasks: 'Công việc được giao', applied: 'Kiến thức đã áp dụng', learned: 'Kết quả và bài học kinh nghiệm', lessons: 'Bài học kinh nghiệm', newCh: 'Chương mới', newSec: 'Mục mới',
    },
    en: {
      chapter: 'Chapter', figure: 'Figure', table: 'Table', refs: 'References', gap: 'TO ADD', topic: 'Topic', ai: 'Statement on AI use', appendix: 'Appendix', frame: 'Introduction and conclusion',
      kind: { course: 'Course report', project: 'Specialised project', thesis: 'Graduation thesis', internship: 'Internship report' },
      front: { supervisor_comments: 'Supervisor’s comments', declaration: 'Declaration', acknowledgements: 'Acknowledgements', summary: 'Summary', assignments: 'Task assignment', contents: 'Contents', figures: 'List of figures', tables: 'List of tables', abbreviations: 'List of abbreviations' },
      cover: { course: 'Course', supervisor: 'Supervisor', class_code: 'Class', students: 'Students' },
      need: { school: 'school', faculty: 'faculty', kind_label: 'kind of report', course: 'course name', title: 'title', supervisor: 'supervisor’s name', class_code: 'class code', place_date: 'place and date', name: 'student’s name', student_id: 'student ID', author: 'author', year: 'year and publisher' },
      assign: ['Name', 'Student ID', 'Tasks', 'Share'],
      intro: 'Introduction', end: 'Conclusion', theory: 'Background', concepts: 'Key concepts', overview: 'Overview', related: 'Related work', analysis: 'Analysis and design', require: 'Requirements', design: 'Design', build: 'Implementation and evaluation', setup: 'Implementation', results: 'Test results', experiment: 'Experiments', org: 'The host organisation', about: 'What it does', work: 'The internship', tasks: 'Tasks assigned', applied: 'Knowledge applied', learned: 'Results and lessons learned', lessons: 'Lessons learned', newCh: 'New chapter', newSec: 'New section',
    },
  };
  const GAP = /\[(?:CẦN BỔ SUNG|TO ADD):[^\]]*\]/;
  const hasGap = text => GAP.test(String(text || ''));
  const gapOf = (r, what) => `[${L[r.lang].gap}: ${what}]`;
  /** A block's words, for gaps, citations and counts. */
  const textOf = b => (b.kind === 'table' ? [b.caption, ...(b.rows || []).flat()].join(' ') : b.kind === 'figure' ? b.caption || '' : b.text || '');
  const isAppendix = s => s.level === 1 && /^(phụ lục|appendix)/i.test(s.title.trim());
  /** Where a section's subtree ends (the index after its last deeper heading). */
  const endOf = (r, i) => { let j = i + 1; while (j < r.sections.length && r.sections[j].level > r.sections[i].level) j++; return j; };
  /** A section is empty when it has no block of its own and no deeper heading right under it. */
  const isEmpty = (r, i) => !r.sections[i].blocks.length && !((r.sections[i + 1]?.level || 0) > r.sections[i].level);
  const wordsOf = r => r.sections.flatMap(s => s.blocks.map(textOf)).concat(FRONT_TEXT.map(k => (r.front.includes(k) ? r.text[k] : ''))).join(' ').replace(/\[[@#][^\]]*\]/g, ' ').split(/\s+/).filter(Boolean).length;

  /* ═══════════════ Numbers (computed from order, never stored) ═══════════════ */
  /** sec: section id → "2" | "2.1" | "2.1.3" | ''; cap: block id → "Hình 2.1"; names: caption name → label; cites: cited
      reference keys in the order they are first cited. */
  function numbering(r) {
    const t = L[r.lang], sec = new Map(), cap = new Map(), names = new Map(), cites = [];
    let c = 0, s2 = 0, s3 = 0, on = false, fig = 0, tab = 0;
    const cite = text => { for (const m of String(text || '').matchAll(/\[@([A-Za-z0-9_-]{1,40})\]/g)) if (!cites.includes(m[1])) cites.push(m[1]); };
    FRONT_TEXT.forEach(k => r.front.includes(k) && cite(r.text[k]));
    r.sections.forEach(s => {
      let n = '';
      if (s.level === 1) { on = s.numbered && !isAppendix(s); if (on) { n = String(++c); s2 = s3 = fig = tab = 0; } }
      else if (s.level === 2) { if (on && s.numbered) { n = `${c}.${++s2}`; s3 = 0; } }
      else if (on && s.numbered && s2) n = `${c}.${s2}.${++s3}`;
      sec.set(s.id, n);
      s.blocks.forEach(b => {
        if (b.kind === 'table' || b.kind === 'figure') {
          const label = `${b.kind === 'table' ? t.table : t.figure} ${c ? c + '.' : ''}${b.kind === 'table' ? ++tab : ++fig}`;
          cap.set(b.id, label); if (b.name && !names.has(b.name)) names.set(b.name, label);
        }
        cite(textOf(b));
      });
    });
    return { sec, cap, names, cites };
  }
  /** A heading as the document prints it: "Chương 1. …", "1.2. …", or the bare title when unnumbered. */
  const headText = (r, num, s) => { const n = num.sec.get(s.id); return !n ? s.title : s.level === 1 ? `${L[r.lang].chapter} ${n}. ${s.title}` : `${n}. ${s.title}`; };
  const headNum = (r, num, s) => { const n = num.sec.get(s.id); return !n ? '' : s.level === 1 ? `${L[r.lang].chapter} ${n}.` : `${n}.`; };
  /** References as the list prints them: cited ones in the order of their first citation, then the rest. */
  function refOrder(r, num) {
    const cited = num.cites.map(k => r.refs.find(x => x.key === k)).filter(Boolean);
    return [...cited.map((x, i) => ({ ref: x, n: i + 1 })), ...r.refs.filter(x => !cited.includes(x)).map(x => ({ ref: x, n: 0 }))];
  }

  /* ═══════════════ Checks (computed, never written by a model) ═══════════════ */
  /** Cover details still needed, in the document's words. */
  function coverGaps(r) {
    const t = L[r.lang], out = [];
    Object.entries(r.cover).forEach(([k, v]) => {
      if (k === 'students') { if (!v.some(s => s.name.trim())) out.push(t.need.name); else if (v.some(s => s.name.trim() && !s.student_id.trim())) out.push(t.need.student_id); }
      else if (!String(v).trim() || hasGap(v)) out.push(t.need[k]);
    });
    return out;
  }
  /** One part's state for the contents: written · being written · not written yet · has gaps ('' for a heading that only
      holds deeper headings). */
  function stateOf(w, r, i) {
    const s = r.sections[i], busy = ru(w).busy;
    if (w.gen?.cur === s.id || (busy?.kind === 'write' && busy.sid === s.id)) return 'writing';
    if (isEmpty(r, i)) return 'empty';
    if (!s.blocks.length) return '';
    return s.blocks.some(b => hasGap(textOf(b)) || (b.kind === 'figure' && !b.file)) ? 'gap' : 'done';
  }
  const frontState = (w, r, k) => (w.gen?.cur === '@' + k ? 'writing' : !FRONT_TEXT.includes(k) ? '' : !r.text[k].trim() || hasGap(r.text[k]) ? 'gap' : 'done');
  /** Everything that still needs the student, each with where it is (`go`). */
  function checks(w) {
    const r = rep(w), t = L[r.lang], num = numbering(r), out = [];
    const need = coverGaps(r);
    if (need.length) out.push({ code: 'cover_gap', icon: 'user', title: 'The cover is missing details', detail: need.join(', '), own: true, action: 'Fill in the cover', go: { tab: 'cover' } });
    FRONT_TEXT.filter(k => r.front.includes(k) && frontState(w, r, k) === 'gap').forEach(k => out.push({ code: 'front_gap', icon: 'pencil', title: `“${t.front[k]}” needs your words`, name: t.front[k], detail: k === 'summary' ? 'Say what the report found. The assistant never states your results.' : 'Only you can write this part.', action: 'Go there', go: { front: k } }));
    const mentioned = new Set([...r.sections.flatMap(s => s.blocks.map(textOf)).join(' ').matchAll(/\[#([^\]\s]+)\]/g)].map(m => m[1]));
    const seen = new Set();
    r.sections.forEach((s, i) => {
      const name = headText(r, num, s), go = { s: s.id };
      if (isEmpty(r, i)) { out.push({ code: 'section_empty', icon: 'circle-dashed', title: `“${name}” is not written yet`, name, detail: 'Write it yourself, or have the assistant write it.', action: 'Go there', go }); return; }
      s.blocks.forEach(b => {
        const text = textOf(b), at = { s: s.id, b: b.id }, label = num.cap.get(b.id);
        const gap = text.match(GAP);
        if (gap) out.push({ code: 'section_gap', icon: 'pencil', title: `“${name}” needs your input`, name, detail: gap[0].replace(/^\[[^:]*:\s*|\]$/g, ''), own: true, action: 'Go there', go: at });
        if (b.kind === 'figure' && !b.file) out.push({ code: 'figure_missing_file', icon: 'image', title: `${label} has no picture yet`, name: label, detail: 'Choose the picture, or delete the figure.', action: 'Go there', go: at });
        if (label && !(b.name && mentioned.has(b.name))) out.push({ code: 'caption_unmentioned', icon: b.kind === 'table' ? 'table' : 'image', title: `${label} is not mentioned in the text`, name: label, detail: 'Introduce each figure and table with a sentence before it.', action: 'Go there', go: at });
        if (b.name) { if (seen.has(b.name)) out.push({ code: 'name_duplicate', icon: 'copy', title: `${label} shares its name with another figure or table`, name: label, detail: 'Give it a name of its own so references point to the right one.', action: 'Go there', go: at }); seen.add(b.name); }
        [...text.matchAll(/\[@([A-Za-z0-9_-]{1,40})\]/g)].filter(m => !r.refs.some(x => x.key === m[1])).forEach(() => out.push({ code: 'citation_unknown', icon: 'quote', title: `A citation in “${name}” has no reference`, name, detail: 'The reference it pointed to was deleted. Remove the citation or add the reference again.', action: 'Go there', go: at }));
        [...text.matchAll(/\[#([^\]\s]+)\]/g)].filter(m => !num.names.has(m[1])).forEach(() => out.push({ code: 'crossref_unknown', icon: 'link', title: `“${name}” refers to a figure or table that is gone`, name, detail: 'Point it to another one, or remove the mention.', action: 'Go there', go: at }));
      });
    });
    refOrder(r, num).filter(x => !x.ref.text.trim() || hasGap(x.ref.text)).forEach(x => out.push({ code: 'reference_incomplete', icon: 'quote', title: x.n ? `Reference [${x.n}] is incomplete` : 'A reference is incomplete', n: x.n, detail: 'Add what is missing: the author, the year.', action: 'Edit the reference', go: { tab: 'refs', ref: x.ref.key } }));
    return out;
  }

  /* ═══════════════ What the run decides (simulated; the server's model decides these) ═══════════════ */
  const vnText = s => /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i.test(s || '');
  const pickType = text => (/(khóa luận|luận văn|thesis|dissertation)/i.test(text) ? 'thesis' : /(thực tập|internship)/i.test(text) ? 'internship' : /(đồ án|tiểu luận|project|essay)/i.test(text) ? 'project' : 'course');
  /** Sections only the student can fill: results, measurements, what they built or did. */
  const ownData = title => /(kết quả|thực nghiệm|thử nghiệm|cài đặt|đánh giá|công việc được giao|lĩnh vực hoạt động|bài học|results?|experiments?|implementation|evaluation|tasks assigned|what it does|lessons)/i.test(title);
  /** With no document chosen, the request is the search in the library the student can read: the documents that match
      it about as well as the best one does (a loose match is left out rather than written from). */
  function libraryDocs(q) {
    const toks = tokens(q); if (!toks.length) return [];
    const hits = (D.docs || []).filter(d => X.work.readable(d.id) && ['ready', 'outdated'].includes(d.status)).map(d => [d.id, scoreRes(d, toks)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    return hits.filter(x => x[1] >= hits[0][1] * 0.85).slice(0, 3).map(x => x[0]);
  }
  /** A document as a section name: what its title says after a "Chapter 5 —" style prefix. */
  const topicOf = d => docTitle(d).replace(/^[^—–]*[—–]\s*/, '').replace(/\s*\([^)]*\)\s*$/, '') || docTitle(d);
  const sec = (level, title, numbered = true, extra = {}) => ({ id: uid('s'), level, title, numbered, blocks: [], ...extra });
  /** The outline for a type: unnumbered opening and closing, numbered chapters between. Background sections are named
      after the course material (an exam paper informs the analysis, it isn't a theory section). */
  function propose(type, ids, lang) {
    const t = L[lang], docs = ids.map(docById).filter(Boolean);
    const material = docs.filter(d => !/(đề thi|\bexam\b|\bquiz\b)/i.test(docTitle(d)));
    const named = (material.length ? material : docs).slice(0, 3).map(d => sec(2, topicOf(d), true, { doc: d.id }));
    const theory = [sec(1, t.theory), ...(named.length ? named : [sec(2, t.concepts)])];
    const design = [sec(1, t.analysis), sec(2, t.require), sec(2, t.design)];
    const body = {
      course: [...theory, ...design, sec(1, t.build), sec(2, t.setup), sec(2, t.results)],
      project: [...theory, ...design, sec(1, t.build), sec(2, t.setup), sec(2, t.results)],
      thesis: [sec(1, t.overview), sec(2, t.related), ...theory, ...design, sec(1, t.experiment), sec(2, t.setup), sec(2, t.results)],
      internship: [sec(1, t.org), sec(2, t.about), sec(1, t.work), sec(2, t.tasks), sec(2, t.applied), sec(1, t.learned), sec(2, t.lessons)],
    }[type];
    return [sec(1, t.intro, false), ...body, sec(1, t.end, false)];
  }

  /* ── An unfinished file: its headings and text become the report's body, kept as written. The prototype reads a .txt
     or .md file as it is and can't read Word files, so a .docx stands for this sample (a student's own half-written
     report; its words are the student's, not the assistant's). ── */
  const SAMPLE_DRAFT = `# Mở đầu {-}

Đăng ký học phần là nghiệp vụ lặp lại mỗi học kỳ và liên quan tới sinh viên, giảng viên và phòng đào tạo. Khi dữ liệu được lưu trong một bảng tính chung, cùng một thông tin về học phần hoặc giảng viên bị ghi lại nhiều lần và dễ lệch nhau sau mỗi lần sửa.

# Cơ sở lý thuyết

## Mô hình quan hệ

Mô hình quan hệ biểu diễn dữ liệu bằng các quan hệ, tách cách tổ chức logic khỏi cách lưu trữ vật lý. Mỗi quan hệ có một hoặc nhiều khóa để xác định duy nhất từng bộ.

## Chuẩn hóa lược đồ quan hệ

# Phân tích và thiết kế

## Yêu cầu nghiệp vụ

- Sinh viên đăng ký, hủy và xem các học phần đã đăng ký trong học kỳ.
- Phòng đào tạo mở lớp học phần và đặt sĩ số tối đa.
- Giảng viên xem danh sách sinh viên của lớp mình dạy.

## Lược đồ quan hệ

Bảng: Các quan hệ của lược đồ {#luoc-do}

| Quan hệ | Thuộc tính | Khóa chính |
|---|---|---|
| SinhVien | MaSV, HoTen, Lop | MaSV |
| HocPhan | MaHP, TenHP, SoTinChi | MaHP |
| DangKy | MaSV, MaHP, HocKy | MaSV, MaHP, HocKy |

# Cài đặt và đánh giá

## Truy vấn kiểm tra sĩ số

Truy vấn sau liệt kê các lớp học phần còn chỗ:

\`\`\`
SELECT l.MaLHP, l.SiSo - COUNT(d.MaSV) AS ConLai
FROM LopHocPhan l LEFT JOIN DangKy d ON d.MaLHP = l.MaLHP
GROUP BY l.MaLHP, l.SiSo
HAVING COUNT(d.MaSV) < l.SiSo;
\`\`\`

## Kết quả thử nghiệm

# Kết luận {-}
`;
  /** Blocks from the report's own text format: paragraphs, one-level lists, fenced code, a caption line + table, a figure. */
  function parseBlocks(lines) {
    const out = [], block = (kind, o) => out.push({ id: uid('b'), kind, ...o });
    const cap = s => { const m = s.match(/^(.*?)\s*\{#([^}\s]+)\}\s*$/); return m ? { caption: m[1].trim(), name: m[2] } : { caption: s.trim(), name: '' }; };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; if (!line.trim()) continue;
      if (/^```/.test(line)) { const code = []; for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]); block('code', { text: code.join('\n') }); continue; }
      const fig = line.match(/^!\[(.*)\]\(([^)]*)\)\s*$/);
      if (fig) { block('figure', { ...cap(fig[1]), file: fig[2] ? fig[2].split('/').pop() : '' }); continue; }
      const capLine = line.match(/^(?:Bảng|Table):\s*(.+)$/i), rowAt = capLine ? i + 1 : i;
      if (/^\s*\|/.test(lines[rowAt] || '')) {
        const rows = []; for (i = rowAt; i < lines.length && /^\s*\|/.test(lines[i]); i++) if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
        i--; block('table', { ...(capLine ? cap(capLine[1]) : { caption: '', name: '' }), rows }); continue;
      }
      const item = /^\s*(?:[-*]|\d+\.)\s+/;
      if (item.test(line)) { const items = []; const ordered = /^\s*\d+\./.test(line); for (; i < lines.length && item.test(lines[i]); i++) items.push(lines[i].replace(item, '').trim()); i--; block('list', { text: items.join('\n'), ordered }); continue; }
      const para = []; for (; i < lines.length && lines[i].trim() && !/^(```|\s*\||!\[|\s*(?:[-*]|\d+\.)\s+)/.test(lines[i]); i++) para.push(lines[i].trim());
      i--; block('p', { text: para.join(' ') });
    }
    return out;
  }
  /** Headings as the file has them (`#`…, "Chương 2. …", "2.1. …"); text before the first heading opens the report. */
  function parseDraft(text, lang) {
    const t = L[lang], sections = []; let cur = null, buf = [];
    const flush = () => { if (!buf.some(l => l.trim())) { buf = []; return; } if (!cur) sections.push(cur = sec(1, t.intro, false)); cur.blocks.push(...parseBlocks(buf)); buf = []; };
    const plain = title => /^(lời mở đầu|mở đầu|kết luận|introduction|conclusion)\b/i.test(title);
    text.replace(/\r/g, '').split('\n').forEach(line => {
      const h = line.match(/^(#{1,6})\s+(.*?)\s*$/), ch = line.match(/^(?:Chương|Chapter)\s+\d+[.:]?\s+(.+)$/i), n = line.match(/^(\d+(?:\.\d+){1,2})\.?\s+(\S.*)$/);
      const head = h ? [Math.min(3, h[1].length), h[2]] : ch ? [1, ch[1]] : n && n[2].length < 100 ? [n[1].split('.').length, n[2]] : null;
      if (!head) { buf.push(line); return; }
      flush();
      const off = /\s*\{-\}\s*$/.test(head[1]), title = head[1].replace(/\s*\{-\}\s*$/, '').trim();
      sections.push(cur = sec(head[0], title, !off && !(head[0] === 1 && plain(title))));
    });
    flush();
    return sections;
  }

  /** The report as its outline: the cover holds only what is known (the workspace's name, the student's name, the kind),
      every section is empty, and an unfinished file's text is already in place. */
  function outline(w) {
    const o = w.options.report, topic = w.options.focus || '';
    const ids = (w.sources || []).filter(id => id !== o.draft?.doc && X.work.readable(id));
    const draftText = o.draft ? o.draft.text ?? SAMPLE_DRAFT : '';
    const lang = (draftText ? vnText(draftText) : vnText(`${topic} ${w.title}`) || (ids.length > 0 && ids.every(id => docById(id)?.lang === 'vi'))) ? 'vi' : 'en';
    const type = TYPES[o.type] ? o.type : pickType(`${topic} ${w.title} ${draftText.slice(0, 400)}`);
    const kept = draftText ? parseDraft(draftText, lang) : [];
    // What to look for in the library when no document was chosen: the topic, else the unfinished file's own headings.
    const evidence = ids.length ? ids : libraryDocs(topic || kept.map(s => s.title).join(' '));
    // The title is the student's topic; a file's name is not a title, so without a topic it is a gap on the cover.
    const cover = Object.fromEntries(COVER[type].map(k => [k, k === 'students' ? [{ name: me().name || '', student_id: '', work: '', share: '' }] : k === 'school' ? curWs()?.name || '' : k === 'kind_label' ? L[lang].kind[type] : k === 'title' && topic ? w.title : '']));
    return {
      type, lang, cover, layout: { ...(o.layout || X.reportLayout.STANDARD) }, front: [...FRONT_ON[type]], text: { declaration: '', acknowledgements: '', summary: '' }, abbr: '',
      sections: kept.length ? kept : propose(type, evidence, lang), refs: [], evidence, used: [], ai: { on: false, text: '' }, versions: [], fromDraft: !!draftText,
    };
  }

  /* ═══════════════ Writing one section (simulated; honest sample text) ═══════════════ */
  const keyOf = id => String(id).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40);
  /** The reference for a library document: its own name; the author and the year are never guessed. */
  function refFor(r, id) {
    let x = r.refs.find(y => y.source === id);
    if (!x) { const t = L[r.lang].need; r.refs.push(x = { key: keyOf(id), text: `${gapOf(r, t.author)}. “${docTitle(docById(id))}”. ${gapOf(r, t.year)}.`, source: id }); }
    return x;
  }
  /** Whole sentences of a passage, up to about `n` characters. */
  function clip(text, n = 380) {
    const s = text.replace(/\s+/g, ' ').trim(); if (s.length <= n) return s;
    const cut = s.slice(0, n), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
    return end > 80 ? cut.slice(0, end + 1).replace(/;$/, '.') : cut.replace(/\s+\S*$/, '') + '…';
  }
  /** One cited paragraph from a document: its passage in the report's language that matches `q` best (two words at
      least) and isn't used yet. `any`: the section is about this document, so its next unused passage will do. Null
      when the document has nothing for it. (The sample documents carry filler notes around their written passages;
      text in another language than the report, apart from the document's own name, is never taken.) */
  function passage(r, id, q, any) {
    const d = docById(id); if (!d || !X.work.readable(id)) return null;
    const chunks = X.docModel(d)?.chunks || [], tag = ch => `${id}#${chunks.indexOf(ch)}`, toks = tokens(q);
    const ranked = chunks.filter(ch => !r.used.includes(tag(ch)) && vnText(ch.text.replace(docTitle(d), '')) === (r.lang === 'vi'))
      .map(ch => { const low = fold(ch.text); return [ch, toks.filter(t => low.includes(t)).length]; }).sort((a, b) => b[1] - a[1]);
    const ch = ranked[0] && (ranked[0][1] >= 2 || any) ? ranked[0][0] : null;
    if (!ch) return null;
    r.used.push(tag(ch));
    return `${clip(ch.text).replace(/[.…]$/, '')} [@${refFor(r, id).key}].`;
  }
  /** The sentence that introduces a document, where the sample library has one written (data/campus.js STUDY_BANK). */
  function leadOf(r, id) {
    const parts = typeof STUDY_BANK !== 'undefined' && STUDY_BANK.draft?.[id];
    if (!parts || r.used.includes(id + '#lead') || vnText(parts[0]) !== (r.lang === 'vi')) return null;
    r.used.push(id + '#lead');
    return `${parts.filter(p => typeof p === 'string').join('').replace(/\.$/, '')} [@${refFor(r, id).key}].`;
  }
  const para = text => ({ id: uid('b'), kind: 'p', text });
  /** A section's own text. The opening and the closing are built from the report's own outline; what only the student
      knows is a gap; the rest comes from passages, cited — or is a gap naming that it needs sources. */
  function writeSection(w, r, s) {
    const vi = r.lang === 'vi', i = r.sections.indexOf(s), title = r.cover.title.trim();
    const chapters = r.sections.filter(x => x.level === 1 && x.numbered && !isAppendix(x)).map(x => x.title), n = chapters.length, list = chapters.join('; ');
    if (s.level === 1 && !s.numbered && !isAppendix(s)) {
      const opening = !r.sections.slice(0, i).some(x => x.level === 1 && x.numbered);
      const about = !title ? '' : vi ? `Báo cáo này trình bày đề tài “${title}”. ` : `This report is about “${title}”. `;
      if (opening) return [para(about + (vi ? `Nội dung gồm ${n} chương: ${list}.` : `It has ${n} chapters: ${list}.`)),
        para(gapOf(r, vi ? 'lý do chọn đề tài, mục tiêu và phạm vi của báo cáo' : 'why this topic, the aims and the scope of the report'))];
      return [para(vi ? `Báo cáo đã trình bày các nội dung: ${list}.` : `The report covered: ${list}.`),
        para(gapOf(r, vi ? 'kết quả đạt được, hạn chế và hướng phát triển' : 'what was achieved, its limits and next steps'))];
    }
    if (ownData(s.title)) return [para(gapOf(r, vi ? `số liệu và kết quả của bạn cho mục “${s.title}”` : `your own data and results for “${s.title}”`))];
    const docs = s.doc ? [s.doc, ...r.evidence.filter(id => id !== s.doc)] : r.evidence;
    const parts = [s.doc && leadOf(r, s.doc), ...docs.map(id => passage(r, id, `${s.title} ${title}`, id === s.doc))].filter(Boolean).slice(0, 2);
    if (parts.length) return parts.map(para);
    return [para(gapOf(r, r.evidence.length
      ? (vi ? `nội dung cho mục “${s.title}” — các tài liệu đang dùng chưa nói đến` : `content for “${s.title}” — the documents in use don’t cover it`)
      : (vi ? `nội dung cho mục “${s.title}” — chưa có tài liệu nào để viết; thêm tài liệu rồi bấm Viết lại` : `content for “${s.title}” — there is no document to write it from; add one, then choose Write again`)))];
  }
  /** The summary: what the report holds, from its own outline; what it found is the student's to say. */
  function writeSummary(w, r) {
    const vi = r.lang === 'vi', chapters = r.sections.filter(x => x.level === 1 && x.numbered && !isAppendix(x)).map(x => x.title), n = chapters.length, list = chapters.join('; '), title = r.cover.title.trim();
    const what = vi ? `Báo cáo ${title ? `trình bày đề tài “${title}” qua` : 'gồm'} ${n} chương: ${list}.` : `This report ${title ? `presents “${title}” in` : 'has'} ${n} chapters: ${list}.`;
    return `${what} ${gapOf(r, vi ? 'kết quả chính và kết luận của báo cáo' : 'the main results and the conclusion')}`;
  }

  /* ═══════════════ Versions (each save is one: the outline, each chapter, each change) ═══════════════ */
  const CONTENT = ['type', 'cover', 'layout', 'front', 'text', 'abbr', 'sections', 'refs', 'ai'];
  const snap = r => JSON.stringify(Object.fromEntries(CONTENT.map(k => [k, r[k]])));
  /** Keep the report as a version (and in its copy in My files, features/library.js). The same kind of change within a few
      minutes is one version (typing saves per pause). */
  function keep(w, note) {
    const r = rep(w), s = snap(r), last = r.versions.at(-1);
    if (last?.snap === s) return;
    if (last && last.note === note && Date.now() - last.at < 3 * MIN) Object.assign(last, { at: Date.now(), snap: s, words: wordsOf(r) });
    else r.versions.push({ id: uid('v'), at: Date.now(), note, snap: s, words: wordsOf(r) });
    if (r.versions.length > 40) r.versions.splice(1, r.versions.length - 40);
    X.myFiles?.work(w);
  }
  /** A change is saved at once: the report, its version, the page. */
  function saved(w, note) { w.updated = Date.now(); keep(w, note); persist(); refresh(); }
  /* Typing saves per pause: the text is in the report on every keystroke; storing and the version wait for the pause. */
  let typing = 0;
  function touch(w, note = 'Your edits') {
    w.updated = Date.now();
    const mark = html => { const el = $('#rp-saved'); if (el) el.innerHTML = html; };
    mark(`${spinner('sm')}<span>Saving…</span>`);
    clearTimeout(typing);
    typing = setTimeout(() => { keep(w, note); persist(); mark(`${ic('check', 'i-sm')}<span>Saved</span>`); }, 700);
  }

  /* ═══════════════ The run ═══════════════
     What WatchOperation streams for a report (core/ops.js, played by X.work.play): READ each file (or SEARCH the library
     for the topic), OUTLINE — saved at once: the report with empty sections — then one WRITE per chapter (its sections
     one by one, the count), one WRITE for the opening, the closing and the summary, SAVE. Until the outline is saved
     the page is the run as a chat turn (work.js genState); from then on it is the report itself, filling in, with the
     live step over the document. */
  /** What is still to write, in the order it is written: the chapters' sections, then the opening and the closing, then
      the summary. An item is a section id, or '@summary'. */
  function queue(r) {
    const empty = r.sections.filter((s, i) => isEmpty(r, i)), plain = s => s.level === 1 && !s.numbered;
    return [...empty.filter(s => !plain(s)), ...empty.filter(plain)].map(s => s.id).concat(r.front.includes('summary') && !r.text.summary.trim() ? ['@summary'] : []);
  }
  /** The numbered chapter a section belongs to (null for the opening, the closing and the summary). */
  const chapterOf = (r, item) => { const i = r.sections.findIndex(s => s.id === item); for (let j = i; j >= 0; j--) if (r.sections[j].level === 1) return r.sections[j]; return null; };
  /** The reads: one READ per file (the unfinished file too), or — a topic alone — one SEARCH naming the library
      documents the outline will draw on. */
  function readSteps(w) {
    const o = w.options.report, ids = (w.sources || []).filter(X.work.readable);
    if (ids.length) return ids.map(id => ({ kind: 'READ', subject: docTitle(docById(id)), items: [id] }));
    return [{ kind: 'SEARCH', subject: w.options.focus || w.title, items: libraryDocs(w.options.focus || (o.draft?.text ? parseDraft(o.draft.text, vnText(o.draft.text) ? 'vi' : 'en').map(s => s.title).join(' ') : '')) }];
  }
  /** The writing, chapter by chapter: one WRITE per numbered chapter (its empty sections, the count), then one for the
      opening, the closing and the summary. Each section is written at its tick; the part being written is w.gen.cur
      (its skeleton on the page); a chapter is saved as a version once its last section is. */
  function writePlan(w, r) {
    const groups = [];
    for (const item of queue(r)) {
      const ch = item !== '@summary' ? chapterOf(r, item) : null, key = ch?.numbered ? ch.id : '@frame';
      let g = groups.find(x => x.key === key); if (!g) groups.push(g = { key, ch: ch?.numbered ? ch : null, items: [] });
      g.items.push(item);
    }
    groups.sort((a, b) => (a.key === '@frame') - (b.key === '@frame'));
    const num = numbering(r);
    return groups.map(g => ({
      kind: 'WRITE', subject: g.ch ? headText(r, num, g.ch) : L[r.lang].frame, total: g.items.length, parts: g.items,
      work: (step, k) => {
        const item = g.items[k - 1];
        if (item === '@summary') r.text.summary = writeSummary(w, r); else { const s = r.sections.find(x => x.id === item); if (s && !s.blocks.length) s.blocks = writeSection(w, r, s); }
        w.gen.cur = g.items[k] || null; w.updated = Date.now();
        if (k === g.items.length) keep(w, g.ch ? `Wrote ${headText(r, num, g.ch)}` : 'Wrote the opening and closing parts');
      },
    }));
  }
  function run(w) {
    w.gen = { pct: 0, started: Date.now(), steps: [], ...w.gen };
    const plan = [];
    const writing = r => { plan.push(...writePlan(w, r), { kind: 'SAVE' }); };
    // Reading, then the outline. Nothing is saved until the outline is: a failure or a stop before it leaves the setup only.
    if (rep(w)) writing(rep(w));
    else plan.push(...readSteps(w), { kind: 'OUTLINE', work: () => { w.data = { report: outline(w) }; keep(w, 'Outline'); writing(rep(w)); } });
    X.work.play(w, plan, error => {
      if (!error) { finish(w); return; }
      if (rep(w)) halt(w, error === 'CANCELLED' ? 'stopped' : 'failed'); else X.work.fail(w, error === 'CANCELLED' ? 'stopped' : 'error');
    }, {
      fresh: true,
      // A WRITE step that starts marks its first part as being written (its skeleton on the page).
      onStep: (step, p) => { if (step.state === 'RUNNING' && !step.count?.done && p?.parts) w.gen.cur = p.parts[0]; },
    });
  }
  /** The run ends with the report kept as it stands: stopped by the student, or failed on our side. */
  function halt(w, why) {
    const r = rep(w); r.halt = why;
    Object.assign(w, { status: 'draft', updated: Date.now() }); delete w.gen;
    X.work.audit(why === 'failed' ? 'Report writing failed' : 'Stopped writing report', w.title);
    persist();
    if (X.work.viewing(w)) { refresh(); srAnnounce(why === 'failed' ? 'Writing stopped: something went wrong on our side. What is written is kept.' : `Stopped. ${leftLine(queue(r).length)}`); }
    else if (why === 'failed') toast(`Couldn’t finish “${w.title}”`, { tone: 'danger', action: { label: 'Open', run: () => go('/work/' + w.id) } });
  }
  function finish(w) {
    const r = rep(w); delete r.halt;
    Object.assign(w, { status: 'draft', updated: Date.now() }); delete w.gen;
    X.work.audit('Created report', w.title);
    persist();
    if (X.work.viewing(w)) { refresh(); const n = checks(w).length; srAnnounce(n ? `The report is written. ${needLine(n)}` : 'The report is written.'); }
    else toast(`“${w.title}” is ready`, { action: { label: 'Open', run: () => go('/work/' + w.id) } });
  }
  const leftLine = n => (n === 1 ? '1 section not written yet' : `${n} sections not written yet`);
  const needLine = n => (n === 1 ? '1 place still needs your input' : `${n} places still need your input`);
  /** Continue writing: only the sections still empty (the server's `Write: empty`). */
  A['rp-continue'] = el => {
    const w = W(el.dataset.id), r = rep(w); if (!r || !mine(w) || w.status === 'generating') return;
    closeEdit(w);
    delete r.halt;
    Object.assign(w, { status: 'generating', gen: { pct: 0, started: Date.now(), steps: [], fail: S.pageState === 'error' }, updated: Date.now() });
    persist(); refresh(); run(w);
  };

  /* ═══════════════ Inline text ═══════════════ */
  /** A block's text as HTML: gaps marked by their words and a tint, citations as their number, references to a figure or
      a table as its label, bold / italic / code. A citation or a reference that points nowhere stays visible as typed. */
  function inline(w, r, num, text, plain) {
    return esc(text)
      .replace(/\[(?:CẦN BỔ SUNG|TO ADD):[^\]]*\]/g, m => `<mark class="rp-gap">${m}</mark>`)
      .replace(/\[@([A-Za-z0-9_-]{1,40})\]/g, (m, key) => { const n = num.cites.indexOf(key) + 1; return !r.refs.some(x => x.key === key) ? `<mark class="rp-gap">${m}</mark>` : plain ? `[${n}]` : `<button type="button" class="cite" data-act="rp-cite" data-id="${w.id}" data-key="${key}" aria-label="${esc(`Reference ${n}`)}">${n}</button>`; })
      .replace(/\[#([^\]\s]+)\]/g, (m, name) => (num.names.has(name) ? esc(num.names.get(name)) : `<mark class="rp-gap">${m}</mark>`))
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  }
  /** A cover or reference value: a gap stays marked, an empty one says what is needed. */
  const filled = (r, value, need) => (String(value || '').trim() ? esc(value).replace(/\[(?:CẦN BỔ SUNG|TO ADD):[^\]]*\]/g, m => `<mark class="rp-gap">${m}</mark>`) : `<mark class="rp-gap">${esc(gapOf(r, need))}</mark>`);

  /* ═══════════════ The document ═══════════════ */
  const STATE = { done: ['check', 'written'], writing: ['', 'being written'], empty: ['circle-dashed', 'not written yet'], gap: ['alert-circle', 'has gaps'] };
  /** "Contents" here is the report's table of contents (a homograph of a page's content). */
  const CONTENTS = () => inLang('Contents', 'Mục lục');
  const stateMark = st => (!STATE[st] ? '' : `<span class="rp-state rp-state--${st}">${st === 'writing' ? spinner('sm') : ic(STATE[st][0], 'i-sm')}<span class="sr-only">, ${STATE[st][1]}</span></span>`);
  /** Contents: the cover, the front parts, every heading with its number and state, the references. Each goes to its place. */
  function contents(w, r, num) {
    const row = (to, label, st, cls = '', n = '') => `<li class="rp-toc__item ${cls}"><button type="button" class="rp-toc__btn" data-act="rp-goto" data-id="${w.id}" data-to="${to}">${n ? `<span class="rp-toc__n num" translate="no">${esc(n)}</span>` : ''}<span class="rp-toc__name" translate="no">${esc(label)}</span>${stateMark(st)}</button></li>`;
    const t = L[r.lang];
    const refsBad = r.refs.some(x => !x.text.trim() || hasGap(x.text));
    return `<nav class="rp-toc" aria-label="${CONTENTS()}"><ul class="rp-toc__list">
      <li class="rp-toc__item"><button type="button" class="rp-toc__btn" data-act="rp-goto" data-id="${w.id}" data-to="cover"><span class="rp-toc__name">Cover</span>${stateMark(coverGaps(r).length ? 'gap' : '')}</button></li>
      ${r.front.map(k => row('f:' + k, t.front[k], frontState(w, r, k), 'rp-toc__item--front')).join('')}
      ${r.sections.map((s, i) => row('s:' + s.id, s.title, stateOf(w, r, i), `rp-toc__item--l${s.level}`, headNum(r, num, s))).join('')}
      ${row('refs', t.refs, refsBad ? 'gap' : '', 'rp-toc__item--l1')}
    </ul></nav>`;
  }
  /** The cover in short: what it will say, with what is still needed marked. The form is the Cover panel. */
  function coverSummary(w, r) {
    const t = L[r.lang], c = r.cover, rows = [];
    const row = (k, label, html) => rows.push(`<div class="rp-cover__row"><dt translate="no">${esc(label)}</dt><dd translate="no">${html}</dd></div>`);
    if ('course' in c) row('course', t.cover.course, filled(r, c.course, t.need.course));
    if ('supervisor' in c) row('supervisor', t.cover.supervisor, filled(r, c.supervisor, t.need.supervisor));
    if ('class_code' in c) row('class_code', t.cover.class_code, filled(r, c.class_code, t.need.class_code));
    row('students', t.cover.students, c.students.map(s => `<span class="rp-cover__student">${filled(r, s.name, t.need.name)} – ${filled(r, s.student_id, t.need.student_id)}</span>`).join(''));
    return `<section class="rp-cover" id="rp-cover" aria-label="Cover">
      <p class="rp-cover__school" translate="no">${String(c.school || '').split(' | ').map(l => filled(r, l, t.need.school)).join('<br>')}${'faculty' in c ? `<br>${filled(r, c.faculty, t.need.faculty)}` : ''}</p>
      <p class="rp-cover__kind" translate="no">${filled(r, c.kind_label, t.need.kind_label)}</p>
      <h2 class="rp-cover__title" translate="no">${filled(r, c.title, t.need.title)}</h2>
      <dl class="rp-cover__rows">${rows.join('')}</dl>
      <p class="rp-cover__place" translate="no">${filled(r, c.place_date, t.need.place_date)}</p>
      ${canEdit(w) ? `<div class="rp-cover__edit">${btn('Edit cover', { v: 'secondary', size: 'sm', icon: 'pencil', act: 'rp-open', data: { id: w.id, tab: 'cover' } })}</div>` : ''}
    </section>`;
  }
  /** What a front part without words of its own will be in the file. */
  function frontNote(r, k, num) {
    const figs = [...num.cap.values()].filter(l => l.startsWith(L[r.lang].figure)).length, tabs = num.cap.size - figs;
    return { contents: 'Made from the headings, with page numbers.', figures: figs ? `${plural(figs, 'figure')}, listed with page numbers.` : 'No figure yet. The list fills in as you add figures.', tables: tabs ? `${plural(tabs, 'table')}, listed with page numbers.` : 'No table yet. The list fills in as you add tables.',
      assignments: 'A table of who did what, from the students on the cover.', supervisor_comments: 'A page left blank for your lecturer.' }[k];
  }
  /** Front parts: the pages before the first chapter. Those with the student's words are edited here; the rest are made
      from the report. Which ones are in is the type's default, changed from the menu. */
  function frontHtml(w, r, num) {
    const t = L[r.lang], can = canEdit(w), u = ru(w);
    const part = k => {
      const head = `<h3 class="rp-front__name" translate="no">${esc(t.front[k])}</h3>`;
      let body;
      if (FRONT_TEXT.includes(k) || k === 'abbreviations') {
        const value = k === 'abbreviations' ? r.abbr : r.text[k], editing = u.edit?.front === k;
        if (w.gen?.cur === '@' + k) body = writingHtml();
        else if (editing) body = `<div class="rp-block is-editing">${textarea({ id: 'rp-edit-in', bind: `rp:${w.id}.edit.text`, value: u.edit.text, rows: 3, cls: 'rp-edit', attrs: `data-input="rp-type" data-esc="rp-edit-done" data-id="${w.id}" aria-label="${esc(t.front[k])}"` })}
            <div class="rp-edit__row">${k === 'abbreviations' ? '<span class="rp-edit__hint">One per line, for example: CSDL: Cơ sở dữ liệu</span>' : ''}<span class="grow"></span>${btn('Done', { v: 'primary', size: 'sm', act: 'rp-edit-done', data: { id: w.id } })}</div></div>`;
        else {
          const shown = k === 'abbreviations' ? (value.trim() ? `<dl class="rp-abbr" translate="no">${abbrOf(r).map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>` : '<p class="rp-front__note">None yet. Add the short forms the report uses.</p>')
            : `<p class="rp-p" translate="no">${value.trim() ? inline(w, r, num, value) : `<mark class="rp-gap">${esc(gapOf(r, t.front[k].toLowerCase()))}</mark>`}</p>`;
          body = `<div class="rp-block" ${can ? `data-act="rp-edit" data-id="${w.id}" data-front="${k}"` : ''}>${shown}${can ? editBtn(w, { front: k }, `Edit ${t.front[k]}`) : ''}</div>`;
        }
      } else body = `<p class="rp-front__note">${esc(frontNote(r, k, num))}</p>`;
      return `<li class="rp-front__part" id="rp-f-${k}">${head}${body}</li>`;
    };
    return `<section class="rp-front" aria-labelledby="rp-front-h">
      <div class="rp-front__head"><h2 class="rp-front__title" id="rp-front-h">Front parts</h2><span class="rp-front__meta">Before the first chapter, pages i, ii, iii</span><span class="grow"></span>${can ? btn('Change', { v: 'ghost', size: 'sm', icon: 'sliders', menu: 'rp-front', data: { id: w.id } }) : ''}</div>
      ${r.front.length ? `<ul class="rp-front__list">${r.front.map(part).join('')}</ul>` : '<p class="rp-front__note">No front part. The report starts with its first chapter.</p>'}
    </section>`;
  }
  const abbrOf = r => r.abbr.split('\n').map(l => l.split(/:\s*(.*)/)).filter(x => x[0].trim()).map(x => [x[0].trim(), (x[1] || '').trim()]);
  const writingHtml = () => `<div class="rp-writing" aria-hidden="true"><span class="skeleton skeleton--line" style="width:96%"></span><span class="skeleton skeleton--line" style="width:88%"></span><span class="skeleton skeleton--line" style="width:62%"></span></div>`;
  /** The keyboard's way into a block (a pointer clicks the text itself). */
  const editBtn = (w, data, label) => `<button type="button" class="rp-block__edit" data-act="rp-edit" ${dataAttrs({ id: w.id, ...data })} aria-label="${esc(label)}" data-tip="Edit">${ic('pencil', 'i-sm')}</button>`;
  const KIND = { p: 'paragraph', list: 'list', table: 'table', figure: 'figure', code: 'code' };
  const tableHtml = (w, r, num, b, plain) => `<table class="rp-table" translate="no"><thead><tr>${(b.rows[0] || []).map(c => `<th>${inline(w, r, num, c, plain)}</th>`).join('')}</tr></thead><tbody>${b.rows.slice(1).map(row => `<tr>${row.map(c => `<td>${inline(w, r, num, c, plain)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  /** A caption with its computed label ("Bảng 1.1. …"); one without words yet is a gap. */
  const captionHtml = (w, r, num, b, plain) => `<span class="rp-cap__label">${esc(num.cap.get(b.id))}.</span> ${b.caption.trim() ? inline(w, r, num, b.caption, plain) : `<mark class="rp-gap">${esc(gapOf(r, r.lang === 'vi' ? 'tên chú thích' : 'caption'))}</mark>`}`;
  /** One block as the document shows it. `plain`: print view and the downloaded file (no controls). */
  function blockBody(w, r, num, b, plain) {
    if (b.kind === 'p') return `<p class="rp-p" translate="no">${inline(w, r, num, b.text, plain)}</p>`;
    if (b.kind === 'list') { const tag = b.ordered ? 'ol' : 'ul'; return `<${tag} class="rp-list" translate="no">${b.text.split('\n').filter(l => l.trim()).map(l => `<li>${inline(w, r, num, l, plain)}</li>`).join('')}</${tag}>`; }
    if (b.kind === 'code') return `<pre class="rp-code" translate="no">${esc(b.text)}</pre>`;
    if (b.kind === 'table') return `<figure class="rp-fig"><figcaption class="rp-cap" translate="no">${captionHtml(w, r, num, b, plain)}</figcaption>${tableHtml(w, r, num, b, plain)}</figure>`;
    const pic = b.file ? `<span class="rp-pic">${pictures.get(b.id) ? `<img src="${pictures.get(b.id)}" alt="">` : `${ic('image', 'i-lg')}<span translate="no">${esc(b.file)}</span>`}</span>` : `<span class="rp-pic rp-pic--none">${ic('image', 'i-lg')}<span>No picture yet</span></span>`;
    return `<figure class="rp-fig">${pic}<figcaption class="rp-cap" translate="no">${captionHtml(w, r, num, b, plain)}</figcaption></figure>`;
  }
  /** Pictures chosen in this session, by block id (the prototype keeps the file's name, not its bytes). */
  const pictures = new Map();
  /** A paragraph's assistant actions: [what the button says, what the changed paragraph says, the version's note]. */
  const ASSIST = { rewrite: ['Rewrite', 'Rewritten', 'Rewrote a paragraph'], shorten: ['Shorter', 'Shortened', 'Shortened a paragraph'], expand: ['Longer', 'Made longer', 'Made a paragraph longer'], cite: ['Add a citation', 'Citation added', 'Added a citation'] };
  function blockHtml(w, r, num, s, b) {
    const u = ru(w), can = canEdit(w), data = { id: w.id, s: s.id, b: b.id };
    if (u.busy?.bid === b.id) return `<div class="rp-block is-busy" id="rp-b-${b.id}" aria-busy="true">${blockBody(w, r, num, b)}<p class="rp-block__wait" role="status">${spinner('sm')}<span>The assistant is working on this paragraph…</span></p></div>`;
    if (can && u.edit?.bid === b.id) return editHtml(w, r, num, s, b);
    // The assistant's version waits for a decision: keep it, or go back to the student's own words.
    const pending = b.prev != null && can ? `<div class="rp-pending" role="group" aria-label="${esc(ASSIST[b.changed]?.[1] || 'Changed')}"><span class="rp-pending__label">${ic('bot', 'i-sm')}<span>${esc(ASSIST[b.changed]?.[1] || 'Changed')}</span></span><span class="grow"></span>${btn('Keep', { v: 'primary', size: 'sm', icon: 'check', act: 'rp-keep', data })}${btn('Restore mine', { v: 'secondary', size: 'sm', icon: 'undo', act: 'rp-restore-mine', data })}</div>` : '';
    return `<div class="${cx('rp-block', b.prev != null && 'is-changed')}" id="rp-b-${b.id}" ${can ? `data-act="rp-edit" ${dataAttrs(data)}` : ''}>${blockBody(w, r, num, b)}${can ? editBtn(w, { s: s.id, b: b.id }, `Edit this ${KIND[b.kind]}`) : ''}</div>${pending}`;
  }
  /** A block open for editing: its text (the report's own marks stay as typed), then what can be done with it. */
  function editHtml(w, r, num, s, b) {
    const e = ru(w).edit, data = { id: w.id, s: s.id, b: b.id }, bind = k => `rp:${w.id}.edit.${k}`, live = `data-input="rp-type" data-id="${w.id}"`;
    let form;
    if (b.kind === 'table') {
      const cols = e.rows[0].length;
      form = `${field({ id: 'rp-edit-in', label: 'Caption', control: input({ id: 'rp-edit-in', bind: bind('caption'), value: e.caption, attrs: live, placeholder: 'What the table shows' }) })}
        <div class="rp-tedit" role="group" aria-label="Table cells" style="grid-template-columns:repeat(${cols},minmax(72px,1fr))">${e.rows.map((row, i) => row.map((c, j) => input({ id: `rp-c-${i}-${j}`, bind: bind(`rows.${i}.${j}`), value: c, size: 'sm', cls: i ? '' : 'rp-tedit__head', attrs: `${live} aria-label="${esc(i ? `Row ${i}, column ${j + 1}` : `Column ${j + 1} heading`)}"` })).join('')).join('')}</div>
        <div class="rp-edit__row">${btn('Add row', { v: 'ghost', size: 'sm', icon: 'plus', act: 'rp-table', data: { ...data, op: 'row' } })}${btn('Add column', { v: 'ghost', size: 'sm', icon: 'plus', act: 'rp-table', data: { ...data, op: 'col' } })}${e.rows.length > 2 ? btn('Remove last row', { v: 'ghost', size: 'sm', icon: 'minus', act: 'rp-table', data: { ...data, op: '-row' } }) : ''}${cols > 1 ? btn('Remove last column', { v: 'ghost', size: 'sm', icon: 'minus', act: 'rp-table', data: { ...data, op: '-col' } }) : ''}</div>`;
    } else if (b.kind === 'figure') {
      form = `${field({ id: 'rp-edit-in', label: 'Caption', control: input({ id: 'rp-edit-in', bind: bind('caption'), value: e.caption, attrs: live, placeholder: 'What the figure shows' }) })}
        <div class="rp-edit__row"><span class="rp-edit__file">${ic('image', 'i-sm')}<span translate="no">${b.file ? esc(b.file) : ''}</span>${b.file ? '' : '<span>No picture yet</span>'}</span>${btn(b.file ? 'Choose another picture' : 'Choose picture', { v: 'secondary', size: 'sm', icon: 'upload', act: 'rp-pic', data })}<input type="file" id="rp-pic-in" class="sr-only" accept="image/png,image/jpeg,image/gif,image/webp" data-change="rp-pic-picked" ${dataAttrs(data)} tabindex="-1" aria-hidden="true"></div>`;
    } else {
      const label = b.kind === 'list' ? 'List items, one per line' : b.kind === 'code' ? inLang('Code', 'Mã nguồn') : 'Paragraph text';
      form = textarea({ id: 'rp-edit-in', bind: bind('text'), value: e.text, rows: 3, cls: cx('rp-edit', b.kind === 'code' && 'rp-edit--code'), attrs: `${live} data-esc="rp-edit-done" aria-label="${label}"` });
      if (b.kind === 'list') form += `<div class="rp-edit__row"><span class="rp-edit__hint">One item per line.</span>${seg({ value: b.ordered ? 'n' : 'b', act: 'rp-list', data, label: 'List style', size: 'sm', options: [['b', 'Bullets'], ['n', 'Numbers']] })}</div>`;
    }
    // A paragraph's assistant actions: each changes this paragraph only; the result waits for Keep or Restore mine.
    const assist = b.kind === 'p' ? `<div class="rp-assist" role="group" aria-label="Ask the assistant">${ic('bot', 'i-sm rp-assist__icon')}${Object.entries(ASSIST).map(([k, [name]]) => btn(name, { v: 'ghost', size: 'sm', act: 'rp-assist', data: { ...data, kind: k } })).join('')}</div>` : '';
    const refer = b.kind === 'p' && numbering(r).cap.size ? btn('Refer to', { v: 'ghost', size: 'sm', icon: 'link', menu: 'rp-xref', data, tip: 'Mention a figure or a table by its number' }) : '';
    return `<div class="rp-block is-editing" id="rp-b-${b.id}">${form}${assist}
      <div class="rp-edit__row rp-edit__row--end">${refer}${btn('Add after', { v: 'ghost', size: 'sm', icon: 'plus', menu: 'rp-add', data })}${btn('Delete', { v: 'ghost', size: 'sm', icon: 'trash', act: 'rp-del-block', data })}<span class="grow"></span>${btn('Done', { v: 'primary', size: 'sm', act: 'rp-edit-done', data: { id: w.id } })}</div>
    </div>`;
  }
  function sectionHtml(w, r, num, s) {
    const i = r.sections.indexOf(s), u = ru(w), can = canEdit(w), st = stateOf(w, r, i), n = headNum(r, num, s), tag = `h${s.level + 1}`, data = { id: w.id, s: s.id };
    const title = can && u.rename === s.id
      ? `<input class="input rp-h__input" id="rp-rename-in" value="${esc(s.title)}" maxlength="160" data-enter="rp-rename-done" data-blur="rp-rename-done" data-esc="rp-rename-cancel" ${dataAttrs(data)} aria-label="Heading" autocomplete="off" translate="no">`
      : can ? `<button type="button" class="rp-h__btn" data-act="rp-rename" ${dataAttrs(data)} data-tip="Rename"><span translate="no">${esc(s.title)}</span><span class="sr-only">Rename</span></button>` : `<span translate="no">${esc(s.title)}</span>`;
    const more = can ? iconBtn('more', 'Section actions', { size: 'sm', menu: 'rp-sec', data, cls: 'rp-head__more' }) : '';
    let body = s.blocks.map(b => blockHtml(w, r, num, s, b)).join('');
    if (st === 'writing') body += writingHtml();
    else if (st === 'empty') body += `<div class="rp-empty"><span>Not written yet.</span>${can ? `${btn('Write this section', { v: 'secondary', size: 'sm', icon: 'pencil', act: 'rp-write', data })}${btn('Add', { v: 'ghost', size: 'sm', icon: 'plus', menu: 'rp-add', data })}` : ''}</div>`;
    else if (can && s.blocks.length && !u.edit) body += `<div class="rp-more">${btn('Add', { v: 'ghost', size: 'sm', icon: 'plus', menu: 'rp-add', data, tip: 'Add a paragraph, a list, a table or a figure here' })}</div>`;
    return `<section class="rp-sec rp-sec--l${s.level}" id="rp-s-${s.id}" aria-labelledby="rp-h-${s.id}">
      <div class="rp-head"><${tag} class="rp-h rp-h--${s.level}" id="rp-h-${s.id}" tabindex="-1">${n ? `<span class="rp-h__num" translate="no">${esc(n)}</span> ` : ''}${title}</${tag}>${more}</div>${body}
    </section>`;
  }
  /** The reference list as it prints; its text is edited in the References panel. */
  function refsHtml(w, r, num, plain) {
    const list = refOrder(r, num), t = L[r.lang];
    const rows = list.map(x => `<li class="rp-ref" translate="no"><span class="rp-ref__n">${x.n ? `[${x.n}]` : '–'}</span><span>${filled(r, x.ref.text, r.lang === 'vi' ? 'thông tin tài liệu' : 'reference details')}</span></li>`).join('');
    return `<section class="rp-sec rp-sec--l1" id="rp-refs" aria-labelledby="rp-refs-h">
      <div class="rp-head"><h2 class="rp-h rp-h--1" id="rp-refs-h" tabindex="-1" translate="no">${esc(t.refs)}</h2>${!plain && canEdit(w) ? btn('Edit', { v: 'ghost', size: 'sm', icon: 'pencil', act: 'rp-open', data: { id: w.id, tab: 'refs' } }) : ''}</div>
      ${rows ? `<ol class="rp-refs">${rows}</ol>` : '<p class="rp-front__note">No reference yet. They are added as sections cite documents, or by you in References.</p>'}
    </section>`;
  }
  /** A layout font as a CSS family (single quotes: the value sits inside a style attribute). */
  const fontOf = layout => (layout.font === 'Arial' ? 'Arial, Helvetica, sans-serif' : "'Times New Roman', Times, serif");
  function documentHtml(w, r, num) {
    const main = r.sections.filter((s, i) => !inAppendix(r, i)), app = r.sections.filter((s, i) => inAppendix(r, i)), t = L[r.lang];
    const ai = r.ai.on ? `<section class="rp-sec rp-sec--l1" id="rp-ai"><div class="rp-head"><h2 class="rp-h rp-h--1" translate="no">${esc(t.ai)}</h2></div><p class="rp-p" translate="no">${esc(r.ai.text)}</p></section>` : '';
    return `<article class="rp-doc" id="rp-doc" style="--rp-font:${fontOf(r.layout)};--rp-line:${r.layout.line}">
      ${coverSummary(w, r)}${frontHtml(w, r, num)}
      <div class="rp-body">${main.map(s => sectionHtml(w, r, num, s)).join('')}${refsHtml(w, r, num)}${app.map(s => sectionHtml(w, r, num, s)).join('')}${ai}</div>
    </article>`;
  }
  /** Appendices (an H1 named "Phụ lục …" / "Appendix …" and what is under it) are printed after the references. */
  const inAppendix = (r, i) => { for (let j = i; j >= 0; j--) if (r.sections[j].level === 1) return isAppendix(r.sections[j]); return false; };

  /** The line over the document: what the run is doing (with Stop), what is left to write (with Continue writing), or
      how the report stands; saving shows at its end. */
  function bar(w, r) {
    const u = ru(w), g = w.gen, left = queue(r).length;
    let lead;
    if (u.view === 'print') lead = `<span class="rp-bar__text">${ic('eye', 'i-sm')}<span>How the Word and PDF files are laid out. Page breaks are close, not final.</span></span>`;
    else if (w.status === 'generating') {
      const step = X.flow.current(g?.steps);
      lead = `<span class="rp-bar__text rp-bar__text--live">${X.flow.THINK}<span class="rp-bar__now">${step ? X.flow.labelHtml(step) : '<span>Writing the report</span>'}</span>${step ? `<span class="rp-bar__count">${X.flow.countHtml(step)}</span>` : ''}</span>${mine(w) ? btn('Stop', { v: 'secondary', size: 'sm', icon: 'stop', act: 'work-stop', data: { id: w.id } }) : ''}`;
    } else if (r.halt === 'failed') lead = `<span class="rp-bar__text rp-bar__text--bad" role="alert">${ic('alert-circle', 'i-sm')}<span>Writing stopped: something went wrong on our side. What is written is kept.</span></span>${mine(w) ? btn('Try again', { v: 'primary', size: 'sm', icon: 'retry', act: 'rp-continue', data: { id: w.id } }) : ''}`;
    else if (left) lead = `<span class="rp-bar__text">${ic('circle-dashed', 'i-sm')}<span>${esc(leftLine(left))}</span></span>${mine(w) ? btn('Continue writing', { v: 'primary', size: 'sm', icon: 'pencil', act: 'rp-continue', data: { id: w.id } }) : ''}`;
    else lead = `<span class="rp-bar__text rp-bar__text--quiet"><span>${plural(wordsOf(r), 'word')}</span></span>`;
    const save = mine(w) && u.view !== 'print' ? `<span class="rp-saved" id="rp-saved" aria-live="polite">${w.status === 'generating' ? '<span>Editing waits until the writing ends</span>' : `${ic('check', 'i-sm')}<span>Saved</span>`}</span>` : '';
    return `<div class="rp-bar">${lead}${save}</div>`;
  }
  /** Under 1280 px: one bar at the foot of the page — Contents, Check n, Download. */
  function footBar(w) {
    const n = checks(w).length;
    return `<div class="rp-mbar" role="group" aria-label="Report tools">${btn(CONTENTS(), { v: 'ghost', size: 'sm', icon: 'list-tree', act: 'rp-drawer', data: { id: w.id, what: 'contents' } })}<button type="button" class="button button--ghost button--sm" data-act="rp-drawer" data-id="${w.id}" data-what="panel" data-tab="check">${ic('check-circle')}<span>Check</span>${n ? `<span class="badge badge--accent" aria-label="${esc(needLine(n))}">${n}</span>` : ''}</button>${btn('Download', { v: 'primary', size: 'sm', icon: 'download', act: 'rp-download', data: { id: w.id } })}</div>`;
  }
  function render(w, ctx) {
    const r = rep(w), num = numbering(r), u = ru(w);
    // A report that arrives with no saved version (sample data) starts its history where it stands.
    if (!r.versions.length && w.status !== 'generating') keep(w, 'First draft');
    if (u.view === 'print') return `<div class="rp rp--print">${bar(w, r)}${printHtml(w, r, num)}</div>`;
    const big = wide();
    return `<div class="${cx('rp', big && 'rp--wide')}">${big ? `<aside class="rp-rail">${contents(w, r, num)}</aside>` : ''}<div class="rp-main">${bar(w, r)}${documentHtml(w, r, num)}</div></div>${big ? '' : footBar(w)}`;
  }

  /* ═══════════════ The panel: Check · Cover · Layout · References · Versions ═══════════════ */
  const TABS = [['check', 'Check'], ['cover', 'Cover'], ['layout', inLang('Layout', 'Định dạng')], ['refs', 'References'], ['versions', 'Versions']];
  function tools(w) {
    const r = rep(w), u = ru(w), tab = TABS.some(t => t[0] === u.tab) ? u.tab : 'check', n = checks(w).length;
    const tabsHtml = `<div class="tabs tabs--secondary rp-tabs" data-overflow><div class="tabs__list" role="tablist" aria-label="Report tools">${TABS.map(([id]) => { const label = TABS_LABEL()[id]; return `<button type="button" role="tab" class="tabs__tab rp-tab" id="rp-tab-${id}" aria-selected="${id === tab}" aria-controls="rp-pane" tabindex="${id === tab ? 0 : -1}" data-act="rp-tab" data-id="${w.id}" data-tab="${id}"><span>${esc(label)}</span>${id === 'check' && n ? `<span class="badge badge--accent" aria-label="${esc(needLine(n))}">${n}</span>` : ''}</button>`; }).join('')}</div></div>`;
    const body = { check: checkPane, cover: coverPane, layout: layoutPane, refs: refsPane, versions: versionsPane }[tab](w, r);
    return `${tabsHtml}<div class="rp-pane" id="rp-pane" role="tabpanel" aria-labelledby="rp-tab-${tab}" data-keep-scroll>${body}</div>`;
  }
  /** Tab names in the interface language at render time (Layout is a homograph: here it is the page layout). */
  const TABS_LABEL = () => ({ check: 'Check', cover: inLang('Cover', 'Bìa'), layout: inLang('Layout', 'Định dạng'), refs: inLang('References', 'Tham khảo'), versions: 'Versions' });
  function panel(w) {
    if (!rep(w) || ru(w).view === 'print' || !wide()) return '';
    return `<aside class="split__panel rp-panel" aria-label="Report tools">${tools(w)}</aside>`;
  }
  /** Check: what still needs the student, each going to its place; then what is always kept right. */
  function checkPane(w, r) {
    const list = checks(w);
    const head = list.length ? `<h2 class="rp-pane__title">${esc(needLine(list.length))}</h2><p class="rp-pane__lead">Select one to go to its place. None of them stops you from downloading.</p>`
      : `<h2 class="rp-pane__title">Nothing needs you</h2><p class="rp-pane__lead">Every part is written and no detail is missing.</p>`;
    const items = list.map((c, i) => `<li><button type="button" class="rp-check" data-act="rp-check" data-id="${w.id}" data-i="${i}">${ic(c.icon, 'i-sm rp-check__icon')}<span class="rp-check__body"><span class="rp-check__title">${checkTitle(c)}</span><span class="rp-check__detail"${c.own ? ' translate="no"' : ''}>${esc(c.detail)}</span><span class="rp-check__go">${esc(c.action)}${ic('arrow-right', 'i-xs')}</span></span></button></li>`).join('');
    const kept = ['Contents match the headings', 'Chapters, figures and tables are numbered in order', 'Citations are numbered as they first appear', 'Header and page numbers follow the layout'];
    return `${head}${items ? `<ul class="rp-checks">${items}</ul>` : ''}<h3 class="rp-pane__sub">Always kept right for you</h3><ul class="rp-kept">${kept.map(k => `<li>${ic('check', 'i-sm')}<span>${k}</span></li>`).join('')}</ul>`;
  }
  /** A check's title: the sentence is the interface's, the name inside it is the document's (never translated). */
  function checkTitle(c) {
    if (!c.name) return esc(c.title);
    const [before, after] = c.title.split(c.name);
    return `<span>${esc(before.replace(/“$/, ''))}</span><span translate="no">${esc(before.endsWith('“') ? `“${c.name}”` : c.name)}</span><span>${esc(after.replace(/^”/, ''))}</span>`;
  }
  /** The cover as an A4 page (the Cover panel's live preview, print view's first page, the downloaded file). */
  function coverPage(r) {
    const t = L[r.lang], c = r.cover, line = (label, html) => `<div class="rp-cp__row"><span class="rp-cp__label">${esc(label)}:</span><span>${html}</span></div>`;
    return `<div class="rp-cp" translate="no"><div class="rp-cp__frame">
      <p class="rp-cp__school">${String(c.school || '').split(' | ').map(l => filled(r, l, t.need.school)).join('<br>')}${'faculty' in c ? `<br>${filled(r, c.faculty, t.need.faculty)}` : ''}</p>
      <p class="rp-cp__kind">${filled(r, c.kind_label, t.need.kind_label)}</p>
      ${'course' in c ? `<p class="rp-cp__course">${esc(t.cover.course)}: ${filled(r, c.course, t.need.course)}</p>` : ''}
      <p class="rp-cp__topic">${esc(t.topic)}</p><p class="rp-cp__title">${filled(r, c.title, t.need.title)}</p>
      <div class="rp-cp__rows">${'supervisor' in c ? line(t.cover.supervisor, filled(r, c.supervisor, t.need.supervisor)) : ''}${'class_code' in c ? line(t.cover.class_code, filled(r, c.class_code, t.need.class_code)) : ''}${line(t.cover.students, c.students.map(s => `<span class="rp-cp__student">${filled(r, s.name, t.need.name)} – ${filled(r, s.student_id, t.need.student_id)}</span>`).join(''))}</div>
      <p class="rp-cp__place">${filled(r, c.place_date, t.need.place_date)}</p>
    </div></div>`;
  }
  const sheetVars = layout => `--rp-font:${fontOf(layout)};--rp-size:${layout.size};--rp-line:${layout.line};--rp-top:${layout.top};--rp-bottom:${layout.bottom};--rp-left:${layout.left};--rp-right:${layout.right}`;
  /** Cover: the form, with the page it makes shown as you type. An empty field is a gap on the page, never a guess. */
  function coverPane(w, r) {
    const c = r.cover, can = canEdit(w), dis = can ? '' : 'disabled', k = key => `data-input="rp-cover" data-id="${w.id}" data-k="${key}" ${dis}`;
    const f = (key, label, o = {}) => (key in c ? field({ id: 'rp-cv-' + key, label, control: o.area ? textarea({ id: 'rp-cv-' + key, value: String(c[key]).split(' | ').join('\n'), rows: 2, attrs: k(key) }) : input({ id: 'rp-cv-' + key, value: c[key], placeholder: o.ph || '', attrs: k(key) }) }) : '');
    const tasks = r.front.includes('assignments');
    const students = c.students.map((s, i) => `<li class="rp-stu"><div class="rp-stu__row">${input({ id: `rp-st-${i}-name`, value: s.name, placeholder: 'Full name', attrs: `${k('students')} data-i="${i}" data-f="name" aria-label="${esc(`Student ${i + 1}, name`)}"` })}${input({ id: `rp-st-${i}-id`, value: s.student_id, placeholder: 'Student ID', cls: 'rp-stu__id', attrs: `${k('students')} data-i="${i}" data-f="student_id" aria-label="${esc(`Student ${i + 1}, student ID`)}"` })}${can && c.students.length > 1 ? iconBtn('x', 'Remove student', { size: 'sm', act: 'rp-student', data: { id: w.id, i, op: 'del' } }) : ''}</div>
      ${tasks ? `<div class="rp-stu__row">${input({ id: `rp-st-${i}-work`, value: s.work || '', placeholder: 'Tasks, for the assignment table', attrs: `${k('students')} data-i="${i}" data-f="work" aria-label="${esc(`Student ${i + 1}, tasks`)}"` })}${input({ id: `rp-st-${i}-share`, value: s.share || '', placeholder: inLang('Share', 'Mức hoàn thành'), cls: 'rp-stu__id', attrs: `${k('students')} data-i="${i}" data-f="share" aria-label="${esc(`Student ${i + 1}, share of the work`)}"` })}</div>` : ''}</li>`).join('');
    return `<h2 class="rp-pane__title">Cover</h2><p class="rp-pane__lead">What you leave empty stays marked on the page for you to fill in later.</p>
      <div class="rp-sheet rp-sheet--mini" id="rp-cover-prev" style="${sheetVars(r.layout)}" aria-label="Cover preview" role="img">${coverPage(r)}</div>
      <div class="rp-form">${f('school', 'School', { area: true })}${f('faculty', 'Faculty')}${f('kind_label', 'Kind of report')}${f('course', inLang('Course', 'Môn học'))}${f('title', inLang('Title', 'Tên đề tài'), { area: true })}${f('supervisor', 'Supervisor', { ph: 'For example, Dr Nguyễn Văn A' })}${f('class_code', 'Class code')}
        <div class="field"><span class="label">Students</span><ul class="rp-stus">${students}</ul>${can && c.students.length < 10 ? `<div>${btn('Add student', { v: 'ghost', size: 'sm', icon: 'user-plus', act: 'rp-student', data: { id: w.id, op: 'add' } })}</div>` : ''}</div>
        ${f('place_date', 'Place and date', { ph: 'For example, TP. Hồ Chí Minh, tháng 12 năm 2026' })}</div>`;
  }
  /** Layout: font, size, spacing, margins, page number, header — for the whole report. From a department sample reads
      them from the department's file (features/report-layout.js). */
  function layoutPane(w, r) {
    const RL = X.reportLayout, l = r.layout, can = canEdit(w), u = ru(w), dis = can ? '' : 'disabled';
    const sel = (key, label, options) => `<div class="rp-set"><label class="rp-set__label" for="rp-l-${key}">${esc(label)}</label>${select({ id: 'rp-l-' + key, value: l[key], options, change: 'rp-layout', attrs: `data-id="${w.id}" data-k="${key}" ${dis}` })}</div>`;
    const cm = key => input({ id: 'rp-m-' + key, value: fmtNum(l[key]), size: 'sm', attrs: `inputmode="decimal" data-change="rp-layout" data-id="${w.id}" data-k="${key}" ${dis} ${u.marginErr === key ? 'aria-invalid="true" aria-describedby="rp-m-err"' : ''}` });
    const side = (key, label) => `<label class="rp-margin"><span>${esc(label)}</span>${cm(key)}</label>`;
    RL.listen(w.id, layout => { r.layout = { ...layout }; saved(w, 'Changed the layout'); });
    return `<h2 class="rp-pane__title">${esc(inLang('Layout', 'Định dạng'))}</h2><p class="rp-pane__lead">${l.from ? `<span>Read from</span> <span translate="no">${esc(l.from)}</span>. ` : ''}<span>It applies to the whole report.</span></p>
      <div class="rp-form">
        ${sel('font', 'Font', RL.FONTS.map(f => [f, f]))}${sel('size', 'Font size', [12, 13, 14].map(n => [n, String(n)]))}${sel('line', 'Line spacing', [1, 1.15, 1.2, 1.5, 2].map(n => [n, fmtNum(n)]))}
        ${sel('page_number', 'Page number', [['bottom-center', 'Bottom, centred'], ['bottom-right', 'Bottom, right'], ['top-center', 'Top, centred'], ['top-right', 'Top, right']])}
        ${sel('header', inLang('Header', 'Đầu trang'), [['chapter', 'Chapter name'], ['title', 'Report title'], ['none', 'No header']])}
        <div class="field"><span class="label">Margins (cm)</span><div class="rp-margins">${side('top', 'Top')}${side('bottom', 'Bottom')}${side('left', 'Left')}${side('right', inLang('Right', 'Phải'))}</div>${u.marginErr ? `<p class="field-error" id="rp-m-err" role="alert">${ic('alert-circle')}<span>Margins are between 1 and 5 cm.</span></p>` : ''}</div>
        ${can ? `${u.sample ? RL.reader(w.id) : `<div>${btn('From a department sample…', { v: 'secondary', size: 'sm', icon: 'file-text', act: 'rp-sample', data: { id: w.id } })}</div>`}<div>${linkBtn('Back to the standard layout', { act: 'rp-standard', data: { id: w.id }, icon: 'undo' })}</div>` : ''}
      </div>`;
  }
  /** References: numbered as cited (uncited ones after, unnumbered). The text is the student's to complete; the source
      opens the document it came from. */
  function refsPane(w, r) {
    const num = numbering(r), list = refOrder(r, num), can = canEdit(w), u = ru(w), open = u.edit?.bid && r.sections.find(s => s.id === u.edit.sid)?.blocks.find(b => b.id === u.edit.bid)?.kind === 'p';
    const rows = list.map(({ ref: x, n }) => {
      const bad = !x.text.trim() || hasGap(x.text), doc = x.source && docById(x.source), data = { id: w.id, key: x.key };
      return `<li class="${cx('rp-refrow', bad && 'is-bad')}" id="rp-ref-${x.key}">
        <div class="rp-refrow__head"><span class="rp-refrow__n num">${n ? `[${n}]` : '–'}</span>${bad ? `<span class="rp-refrow__state">${ic('alert-circle', 'i-sm')}<span>Incomplete</span></span>` : ''}${n ? '' : '<span class="rp-refrow__state rp-refrow__state--quiet">Not cited in the text</span>'}<span class="grow"></span>${can ? iconBtn('trash', 'Delete reference', { size: 'sm', act: 'rp-ref-del', data }) : ''}</div>
        ${textarea({ id: 'rp-ref-in-' + x.key, value: x.text, rows: 3, cls: 'rp-refrow__text', attrs: `data-input="rp-ref" ${dataAttrs(data)} aria-label="${esc(n ? `Reference ${n}` : 'Reference')}" ${can ? '' : 'disabled'} placeholder="Author. “Title”. Year, publisher."` })}
        <div class="rp-refrow__foot">${doc && X.work.readable(doc.id) ? `<button type="button" class="link-button rp-refrow__src" data-act="doc-preview" data-id="${doc.id}">${fileIcon(doc.type, 'sm')}<span class="truncate" translate="no">${esc(docTitle(doc))}</span></button>` : ''}<span class="grow"></span>${can && open ? btn('Cite in the open paragraph', { v: 'ghost', size: 'sm', icon: 'quote', act: 'rp-ref-cite', data }) : ''}</div>
      </li>`;
    }).join('');
    return `<h2 class="rp-pane__title">References</h2><p class="rp-pane__lead">Numbered in the order they are first cited. To cite one, open a paragraph, then choose it here.</p>
      ${rows ? `<ol class="rp-reflist">${rows}</ol>` : '<p class="rp-pane__empty">No reference yet.</p>'}
      ${can ? `<div>${btn('Add reference', { v: 'secondary', size: 'sm', icon: 'plus', act: 'rp-ref-add', data: { id: w.id } })}</div>` : ''}`;
  }
  function versionsPane(w, r) {
    const can = canEdit(w), cur = snap(r), list = [...r.versions].reverse();
    const rows = list.map((v, i) => `<li class="rp-ver"><div class="rp-ver__body"><span class="rp-ver__note">${verNote(v.note)}</span><span class="rp-ver__meta">${esc(rel(v.at))} · ${plural(v.words, 'word')}</span></div>${v.snap === cur ? chip('Current', { size: 'sm', variant: 'tertiary' }) : can ? btn('Restore', { v: 'ghost', size: 'sm', act: 'rp-ver', data: { id: w.id, v: v.id } }) : ''}</li>`).join('');
    return `<h2 class="rp-pane__title">Versions</h2><p class="rp-pane__lead">Every save is kept: the outline, each chapter as it is written, each change you make.</p>${rows ? `<ol class="rp-vers">${rows}</ol>` : '<p class="rp-pane__empty">No version yet.</p>'}`;
  }
  /** A version's note: "Wrote Chương 1. …" keeps the heading as the document has it. */
  const verNote = note => { const m = note.match(/^(Wrote again|Wrote) (.+)$/); return m && !/^the /.test(m[2]) ? `<span>${esc(m[1])}</span> <span translate="no">${esc(m[2])}</span>` : `<span>${esc(note)}</span>`; };

  /* ═══════════════ Print view: the same text on A4 pages ═══════════════
     The flow below holds every block at the page's text width; after each render it is measured and moved onto pages
     (paginate): a new page for the cover, each front part, each chapter, the references. Front pages are numbered i, ii,
     iii; the body from 1; the contents and the lists get their page numbers from where things landed. Close to the
     exported file, not identical: the file is laid out by Word. */
  function printHtml(w, r, num) {
    const t = L[r.lang], upper = s => s.toLocaleUpperCase(r.lang);
    const h = (s, level) => `<p class="rp-ph rp-ph--${level}" ${level === 1 ? 'data-break' : ''} data-sid="${s.id}" data-head="${esc(s.title)}" translate="no">${esc(level === 1 ? upper(headText(r, num, s)) : headText(r, num, s))}</p>`;
    const blocks = s => s.blocks.map(b => `<div class="rp-pb" ${b.kind === 'table' || b.kind === 'figure' ? `data-cap="${b.id}"` : ''}>${blockBody(w, r, num, b, true)}</div>`).join('');
    const body = list => list.map(s => h(s, s.level) + blocks(s)).join('');
    const tocLine = (label, key, level = 1) => `<p class="rp-tl rp-tl--${level}" translate="no"><span class="rp-tl__name">${esc(label)}</span><span class="rp-tl__dots" aria-hidden="true"></span><span class="rp-tl__n num" data-page-of="${key}"></span></p>`;
    const caps = kind => r.sections.flatMap(s => s.blocks.filter(b => b.kind === kind)).map(b => tocLine(`${num.cap.get(b.id)}. ${b.caption}`, 'cap:' + b.id)).join('');
    const title = k => `<p class="rp-ph rp-ph--1" translate="no">${esc(upper(t.front[k]))}</p>`;
    const front = k => {
      if (FRONT_TEXT.includes(k)) return `${title(k)}<div class="rp-pb"><p class="rp-p" translate="no">${r.text[k].trim() ? inline(w, r, num, r.text[k], true) : `<mark class="rp-gap">${esc(gapOf(r, t.front[k].toLowerCase()))}</mark>`}</p></div>`;
      if (k === 'contents') return title(k) + r.sections.map((s, i) => (inAppendix(r, i) ? '' : tocLine(headText(r, num, s), 's:' + s.id, s.level))).join('') + tocLine(t.refs, 'refs') + r.sections.map((s, i) => (inAppendix(r, i) ? tocLine(headText(r, num, s), 's:' + s.id, s.level) : '')).join('');
      if (k === 'figures' || k === 'tables') return title(k) + caps(k === 'figures' ? 'figure' : 'table');
      if (k === 'abbreviations') return title(k) + `<div class="rp-pb"><table class="rp-table rp-table--plain" translate="no"><tbody>${abbrOf(r).map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</tbody></table></div>`;
      if (k === 'assignments') return title(k) + `<div class="rp-pb"><table class="rp-table" translate="no"><thead><tr>${t.assign.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.cover.students.map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.student_id)}</td><td>${esc(s.work || '')}</td><td>${esc(s.share || '')}</td></tr>`).join('')}</tbody></table></div>`;
      return title(k) + Array.from({ length: 10 }, () => '<p class="rp-blank" aria-hidden="true"></p>').join('');
    };
    const main = r.sections.filter((s, i) => !inAppendix(r, i)), app = r.sections.filter((s, i) => inAppendix(r, i));
    const refs = `<p class="rp-ph rp-ph--1" data-break data-key="refs" data-head="${esc(t.refs)}" translate="no">${esc(upper(t.refs))}</p>${refOrder(r, num).map(x => `<p class="rp-pref" translate="no">${x.n ? `[${x.n}] ` : ''}${filled(r, x.ref.text, r.lang === 'vi' ? 'thông tin tài liệu' : 'reference details')}</p>`).join('')}`;
    const ai = r.ai.on ? `<p class="rp-ph rp-ph--1" data-break data-head="${esc(t.ai)}" translate="no">${esc(upper(t.ai))}</p><div class="rp-pb"><p class="rp-p" translate="no">${esc(r.ai.text)}</p></div>` : '';
    return `<div class="rp-print" id="rp-print" style="${sheetVars(r.layout)}" data-number="${r.layout.page_number}" data-header="${r.layout.header}" data-title="${esc(r.cover.title || w.title)}">
      <div class="rp-sheet rp-sheet--flow" id="rp-flow"><div class="rp-sheet__body">
        <section data-part="cover">${coverPage(r)}</section>
        ${r.front.map(k => `<section data-part="front">${front(k)}</section>`).join('')}
        <section data-part="body">${body(main)}${refs}${body(app)}${ai}</section>
      </div></div>
      <div class="rp-pages" id="rp-pages"></div>
    </div>`;
  }
  const roman = n => ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'][n] || String(n);
  /** Measure the flow and build the pages. Blocks are never split: one that doesn't fit starts the next page. */
  function paginate() {
    const root = $('#rp-print'), flow = $('#rp-flow'), out = $('#rp-pages'); if (!root || !flow || !out) return;
    const box = flow.querySelector('.rp-sheet__body'), cs = getComputedStyle(flow);
    const room = flow.clientWidth * (297 / 210) - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const pages = [], where = new Map();
    let chapter = '';
    [...box.children].forEach(part => {
      const kind = part.dataset.part; let page = null, used = 0;
      const open = () => { pages.push(page = { kind, nodes: [], head: chapter }); used = 0; };
      if (kind === 'cover') { open(); page.nodes.push(...part.children); return; }
      open();
      [...part.children].forEach(node => {
        const m = getComputedStyle(node), height = node.offsetHeight + parseFloat(m.marginTop) + parseFloat(m.marginBottom);
        if (page.nodes.length && (node.dataset.break != null || used + height > room)) open();
        if (node.dataset.head && node.dataset.break != null) page.head = chapter = node.dataset.head;
        page.nodes.push(node); used += height;
        if (node.dataset.sid) where.set('s:' + node.dataset.sid, page);
        if (node.dataset.key) where.set(node.dataset.key, page);
        if (node.dataset.cap) where.set('cap:' + node.dataset.cap, page);
      });
    });
    let fr = 0, bd = 0;
    pages.forEach(p => { p.n = p.kind === 'front' ? roman(++fr) : p.kind === 'body' ? String(++bd) : ''; });
    const header = root.dataset.header, [side, at] = root.dataset.number.split('-');
    out.replaceChildren(...pages.map(p => {
      const sheet = document.createElement('div');
      sheet.className = 'rp-sheet'; sheet.setAttribute('role', 'group'); sheet.setAttribute('aria-label', p.n ? tr(`Page ${p.n}`) ?? `Page ${p.n}` : tr('Cover') ?? 'Cover');
      const head = p.kind === 'body' && header !== 'none' ? `<div class="rp-sheet__head" translate="no">${esc(header === 'title' ? root.dataset.title : p.head)}</div>` : '';
      sheet.innerHTML = `${head}<div class="rp-sheet__body"></div>${p.n ? `<div class="rp-sheet__num rp-sheet__num--${side} rp-sheet__num--${at}" translate="no">${p.n}</div>` : ''}`;
      sheet.querySelector('.rp-sheet__body').append(...p.nodes);
      return sheet;
    }));
    out.querySelectorAll('[data-page-of]').forEach(el => { el.textContent = where.get(el.dataset.pageOf)?.n || ''; });
    flow.hidden = true;
  }

  /* ═══════════════ Going to a place ═══════════════ */
  /** Bring a place into view (smoothly unless motion is reduced) and put the focus there; on a narrow screen the drawer
      it was chosen from closes first. */
  function reveal(sel, focus = sel) {
    if (S.drawer) closeDrawer();
    requestAnimationFrame(() => { const el = $(sel); if (!el) return; el.scrollIntoView({ block: 'start', behavior: smooth() }); ($(focus) || el).focus?.({ preventScroll: true }); });
  }
  A['rp-goto'] = el => {
    const to = el.dataset.to;
    if (to === 'cover') reveal('#rp-cover');
    else if (to === 'refs') reveal('#rp-refs', '#rp-refs-h');
    else if (to.startsWith('f:')) reveal('#rp-f-' + to.slice(2));
    else reveal('#rp-s-' + to.slice(2), '#rp-h-' + to.slice(2));
  };
  /** One panel: beside the document when there is room, else a drawer. */
  function openTab(w, tab, then) {
    const u = ru(w); u.tab = tab; if (u.view === 'print') u.view = 'edit';
    if (wide()) { refresh(); then?.(); return; }
    if (S.drawer?.name === 'rp-panel') refreshLayer(); else openDrawer('rp-panel', { id: w.id });
    then?.();
  }
  A['rp-open'] = el => { const w = W(el.dataset.id); if (w) openTab(w, el.dataset.tab); };
  A['rp-tab'] = el => { const w = W(el.dataset.id); if (!w) return; ru(w).tab = el.dataset.tab; refresh(); };
  /* Arrow keys move between the panel's tabs (Tab goes into the pane). */
  document.addEventListener('keydown', e => {
    const tab = e.target.closest?.('.rp-tab'); if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const all = [...tab.parentNode.querySelectorAll('.rp-tab')], i = all.indexOf(tab);
    const next = all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length];
    e.preventDefault(); next.click(); requestAnimationFrame(() => $('#' + next.id)?.focus());
  });
  A['rp-drawer'] = el => { const w = W(el.dataset.id); if (!w) return; if (el.dataset.tab) ru(w).tab = el.dataset.tab; openDrawer(el.dataset.what === 'contents' ? 'rp-contents' : 'rp-panel', { id: w.id }); };
  DR['rp-contents'] = p => { const w = W(p.id), r = rep(w); return { title: CONTENTS(), body: r ? contents(w, r, numbering(r)) : '' }; };
  DR['rp-panel'] = p => { const w = W(p.id); return rep(w) ? { title: 'Report tools', body: `<div class="rp-panel rp-panel--drawer">${tools(w)}</div>` } : { title: 'Report tools', body: '' }; };
  /** A check goes to its place: a section or a block in the document, the cover form, a reference. */
  A['rp-check'] = el => {
    const w = W(el.dataset.id), c = w && checks(w)[+el.dataset.i]; if (!c) return;
    const go = c.go;
    if (go.tab === 'cover') openTab(w, 'cover', () => requestAnimationFrame(() => $('#rp-pane input:not([disabled]), #rp-pane textarea:not([disabled])')?.focus()));
    else if (go.tab === 'refs') openTab(w, 'refs', () => focusRef(go.ref));
    else if (go.front) reveal('#rp-f-' + go.front, `#rp-f-${go.front} .rp-block__edit`);
    else if (go.b) reveal('#rp-b-' + go.b, `#rp-b-${go.b} .rp-block__edit`);
    else reveal('#rp-s-' + go.s, '#rp-h-' + go.s);
  };
  const focusRef = key => requestAnimationFrame(() => { const t = $('#rp-ref-in-' + CSS.escape(key)); t?.scrollIntoView({ block: 'nearest' }); t?.focus(); });
  /** A citation in the text opens its reference. */
  A['rp-cite'] = el => { const w = W(el.dataset.id); if (w) openTab(w, 'refs', () => focusRef(el.dataset.key)); };

  /* ═══════════════ Editing blocks ═══════════════ */
  const secOf = (w, id) => rep(w).sections.find(s => s.id === id);
  const blockOf = (w, sid, bid) => secOf(w, sid)?.blocks.find(b => b.id === bid);
  /** Close the open block: an emptied paragraph, list or code block goes; the change becomes a version. */
  function closeEdit(w) {
    const u = ru(w), e = u.edit; if (!e) return;
    u.edit = null;
    if (e.bid) { const s = secOf(w, e.sid), b = s?.blocks.find(x => x.id === e.bid); if (b && ['p', 'list', 'code'].includes(b.kind) && !b.text.trim()) s.blocks.splice(s.blocks.indexOf(b), 1); }
    clearTimeout(typing); w.updated = Date.now(); keep(w, 'Your edits'); persist();
  }
  function openEdit(w, at) {
    closeEdit(w);
    const r = rep(w), u = ru(w);
    if (at.front) u.edit = { front: at.front, text: at.front === 'abbreviations' ? r.abbr : r.text[at.front] };
    else { const b = blockOf(w, at.sid, at.bid); if (!b) return; u.edit = { sid: at.sid, bid: at.bid, text: b.text || '', caption: b.caption || '', rows: b.rows ? clone(b.rows) : null }; }
    u.rename = null; refresh();
    requestAnimationFrame(() => { const t = $('#rp-edit-in'); if (!t) return; grow(t); t.focus({ preventScroll: true }); if (t.setSelectionRange) t.setSelectionRange(t.value.length, t.value.length); t.scrollIntoView({ block: 'nearest', behavior: smooth() }); });
  }
  const grow = t => { if (t?.tagName !== 'TEXTAREA') return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
  A['rp-edit'] = el => {
    const w = W(el.dataset.id); if (!w || !canEdit(w) || getSelection()?.toString()) return;
    openEdit(w, el.dataset.front ? { front: el.dataset.front } : { sid: el.dataset.s, bid: el.dataset.b });
  };
  /** Typing goes into the report at once (nothing typed is lost when the page redraws); storing waits for the pause. */
  A['rp-type'] = el => {
    const w = W(el.dataset.id), u = w && ru(w), e = u?.edit; if (!e) return;
    const r = rep(w);
    if (e.front) { if (e.front === 'abbreviations') r.abbr = e.text; else r.text[e.front] = e.text; }
    else { const b = blockOf(w, e.sid, e.bid); if (!b) return; if (b.kind === 'table') { b.caption = e.caption; b.rows = clone(e.rows); } else if (b.kind === 'figure') b.caption = e.caption; else b.text = e.text; }
    grow(el); touch(w);
  };
  A['rp-edit-done'] = el => { const w = W(el.dataset.id) || curWork(); if (!w || !ru(w).edit) return; const at = ru(w).edit; closeEdit(w); refresh(); requestAnimationFrame(() => (at.front ? $(`#rp-f-${at.front} .rp-block__edit`) : $(`#rp-b-${at.bid} .rp-block__edit`))?.focus({ preventScroll: true })); };
  A['rp-list'] = el => { const w = W(el.dataset.id), b = w && blockOf(w, el.dataset.s, el.dataset.b); if (!b) return; b.ordered = el.dataset.value === 'n'; touch(w); refresh(); };
  A['rp-table'] = el => {
    const w = W(el.dataset.id), b = w && blockOf(w, el.dataset.s, el.dataset.b), e = w && ru(w).edit; if (!b || !e?.rows) return;
    const op = el.dataset.op, cols = e.rows[0].length;
    if (op === 'row') e.rows.push(Array(cols).fill('')); else if (op === 'col') e.rows.forEach(row => row.push('')); else if (op === '-row') e.rows.pop(); else e.rows.forEach(row => row.pop());
    b.rows = clone(e.rows); touch(w); refresh();
    if (op === 'row') requestAnimationFrame(() => $(`#rp-c-${e.rows.length - 1}-0`)?.focus()); else if (op === 'col') requestAnimationFrame(() => $(`#rp-c-0-${cols}`)?.focus());
  };
  A['rp-pic'] = () => $('#rp-pic-in')?.click();
  /** A picture: its name is kept with the figure; the image itself shows for this session. */
  A['rp-pic-picked'] = el => {
    const w = W(el.dataset.id), b = w && blockOf(w, el.dataset.s, el.dataset.b), file = el.files?.[0]; el.value = '';
    if (!b || !file) return;
    if (!/^image\//.test(file.type)) { toast('Choose a picture: PNG, JPEG, GIF or WebP.', { tone: 'danger' }); return; }
    pictures.set(b.id, URL.createObjectURL(file)); b.file = file.name;
    saved(w, 'Your edits');
  };
  const BLANK = { p: () => ({ kind: 'p', text: '' }), list: () => ({ kind: 'list', text: '', ordered: false }), table: () => ({ kind: 'table', caption: '', name: '', rows: [['', ''], ['', '']] }), figure: () => ({ kind: 'figure', caption: '', name: '', file: '' }) };
  MENUS['rp-add'] = el => [['p', 'Paragraph', 'file-text'], ['list', 'List', 'list'], ['table', 'Table', 'table'], ['figure', 'Figure', 'image']].map(([kind, label, icon]) => ({ label, icon, run: () => addBlock(W(el.dataset.id), el.dataset.s, el.dataset.b, kind) }));
  /** A new block after `after` (or at the section's end), open for editing. A figure or a table gets a name of its own,
      so the text can refer to it by number. */
  function addBlock(w, sid, after, kind) {
    if (!w || !canEdit(w)) return;
    closeEdit(w);
    const s = secOf(w, sid); if (!s) return;
    const b = { id: uid('b'), ...BLANK[kind]() };
    if ('name' in b) b.name = uid(kind === 'table' ? 'bang' : 'hinh');
    const i = s.blocks.findIndex(x => x.id === after);
    s.blocks.splice(i < 0 ? s.blocks.length : i + 1, 0, b);
    openEdit(w, { sid, bid: b.id });
  }
  A['rp-del-block'] = el => {
    const w = W(el.dataset.id), s = w && secOf(w, el.dataset.s); if (!s || !canEdit(w)) return;
    const i = s.blocks.findIndex(b => b.id === el.dataset.b); if (i < 0) return;
    ru(w).edit = null;
    const [b] = s.blocks.splice(i, 1);
    saved(w, 'Your edits');
    requestAnimationFrame(() => $('#rp-h-' + s.id)?.focus({ preventScroll: true }));
    toast(`Deleted the ${KIND[b.kind]}`, { action: { label: 'Undo', run: () => { if (secOf(w, s.id)) { s.blocks.splice(Math.min(i, s.blocks.length), 0, b); saved(w, 'Your edits'); } } } });
  };
  /** Mention a figure or a table: its number is written where the cursor is, and follows it if things move. */
  MENUS['rp-xref'] = el => {
    const w = W(el.dataset.id), r = rep(w), num = numbering(r);
    return r.sections.flatMap(s => s.blocks).filter(b => num.cap.has(b.id)).map(b => ({ html: `<span class="grow truncate" translate="no">${esc(`${num.cap.get(b.id)}. ${b.caption}`)}</span>`, run: () => { b.name ||= uid(b.kind === 'table' ? 'bang' : 'hinh'); insertAtCaret(w, `[#${b.name}]`); } }));
  };
  function insertAtCaret(w, text) {
    const e = ru(w).edit, t = $('#rp-edit-in'), b = e?.bid && blockOf(w, e.sid, e.bid); if (!b || b.kind !== 'p') return;
    const at = t && document.activeElement === t ? t.selectionStart : e.text.length, lead = at && !/\s$/.test(e.text.slice(0, at)) ? ' ' : '';
    e.text = e.text.slice(0, at) + lead + text + e.text.slice(at); b.text = e.text;
    touch(w); refresh();
    requestAnimationFrame(() => { const n = $('#rp-edit-in'); if (!n) return; grow(n); n.focus({ preventScroll: true }); const p = at + lead.length + text.length; n.setSelectionRange(p, p); });
  }

  /* ── A paragraph's assistant actions (the server's `Paragraph: N.B` + `Action:`): this paragraph only. Simulated with
     the documents at hand — a shorter cut of its sentences, one more cited passage, a citation of the passage that
     supports it, another passage in its place — never new facts. The result waits for Keep or Restore mine. ── */
  const SENT = /(?<=[.!?…](?:\s\[@[A-Za-z0-9_-]+\])*)\s+(?=[A-ZÀ-Ỵ“"[])/;
  const evidenceFor = (r, s) => [...new Set([s.doc, ...r.evidence].filter(Boolean))];
  function assistResult(w, r, s, b, kind) {
    const vi = r.lang === 'vi', text = b.text.trim(), q = `${text} ${s.title}`;
    if (kind === 'shorten') {
      const parts = text.split(SENT);
      if (parts.length > 1) return { text: parts.slice(0, Math.ceil(parts.length / 2)).join(' ') };
      const cut = text.lastIndexOf(', ', Math.floor(text.length * 0.6));
      return text.length > 140 && cut > 60 ? { text: text.slice(0, cut).replace(/\s*\[@[^\]]+\]$/, '') + '.' } : { note: 'This paragraph is already as short as it can be.' };
    }
    if (kind === 'expand') {
      const more = evidenceFor(r, s).map(id => passage(r, id, q, id === s.doc)).find(Boolean);
      return { text: `${text} ${more || gapOf(r, vi ? 'ý cần triển khai thêm — tài liệu đang dùng không còn đoạn nào phù hợp' : 'what to develop here — the documents in use hold nothing more on it')}` };
    }
    if (kind === 'cite') {
      const hit = evidenceFor(r, s).map(id => ({ id, ch: X.cite.best(docById(id), text) })).filter(x => x.ch && tokens(text).filter(t => fold(x.ch.text).includes(t)).length >= 2).find(x => !text.includes(`[@${keyOf(x.id)}]`));
      return hit ? { text: `${text.replace(/[.…]$/, '')} [@${refFor(r, hit.id).key}].` } : { note: 'No passage in your documents supports this paragraph. Add a document, or add the reference yourself.' };
    }
    // Rewrite: a cited paragraph is drawn again from its document; the student's own words are tidied into sentences.
    const cited = (text.match(/\[@([A-Za-z0-9_-]+)\]/) || [])[1], source = cited && r.refs.find(x => x.key === cited)?.source;
    const again = source && passage(r, source, q, true);
    if (again) return { text: again };
    const tidy = text.replace(/\s+/g, ' ').replace(/;\s+(\S)/g, (m, c) => `. ${c.toLocaleUpperCase(r.lang)}`).replace(/\s+([,.;:!?])/g, '$1').replace(/([^.!?…\]])$/, '$1.');
    return tidy !== text ? { text: tidy } : { note: 'Nothing to rewrite: this paragraph already reads as plain sentences.' };
  }
  A['rp-assist'] = async el => {
    const w = W(el.dataset.id), r = rep(w), s = w && secOf(w, el.dataset.s), b = s?.blocks.find(x => x.id === el.dataset.b), u = w && ru(w);
    if (!b || !canEdit(w) || u.busy) return;
    if (!b.text.trim()) { toast('Write something first, then ask the assistant.', { tone: 'warning' }); $('#rp-edit-in')?.focus(); return; }
    closeEdit(w);
    const busy = (u.busy = { sid: s.id, bid: b.id, kind: el.dataset.kind }); refresh();
    await sleep(1100);
    if (u.busy !== busy) return;
    u.busy = null;
    const out = blockOf(w, s.id, b.id) ? assistResult(w, r, s, b, busy.kind) : null;
    if (!out) { refresh(); return; }
    if (out.note) { refresh(); toast(out.note, { tone: 'warning' }); return; }
    b.prev = b.text; b.changed = busy.kind; b.text = out.text;
    saved(w, ASSIST[busy.kind][2]);
    srAnnounce('The assistant changed the paragraph. Keep it, or restore yours.');
    requestAnimationFrame(() => $(`#rp-b-${b.id} + .rp-pending .button`)?.focus({ preventScroll: true }));
  };
  A['rp-keep'] = el => { const w = W(el.dataset.id), b = w && blockOf(w, el.dataset.s, el.dataset.b); if (!b) return; delete b.prev; delete b.changed; saved(w, 'Kept the assistant’s paragraph'); requestAnimationFrame(() => $(`#rp-b-${b.id} .rp-block__edit`)?.focus({ preventScroll: true })); };
  A['rp-restore-mine'] = el => { const w = W(el.dataset.id), b = w && blockOf(w, el.dataset.s, el.dataset.b); if (!b || b.prev == null) return; b.text = b.prev; delete b.prev; delete b.changed; saved(w, 'Restored your paragraph'); requestAnimationFrame(() => $(`#rp-b-${b.id} .rp-block__edit`)?.focus({ preventScroll: true })); };

  /* ═══════════════ Headings: rename, write again, move, delete, add, numbered ═══════════════ */
  A['rp-rename'] = el => { const w = W(el.dataset.id); if (!w || !canEdit(w)) return; closeEdit(w); ru(w).rename = el.dataset.s; refresh(); requestAnimationFrame(() => { const t = $('#rp-rename-in'); t?.focus(); t?.select(); }); };
  A['rp-rename-cancel'] = el => { const w = W(el.dataset.id); if (!w || !ru(w).rename) return; const id = ru(w).rename; ru(w).rename = null; refresh(); requestAnimationFrame(() => $(`#rp-h-${id} .rp-h__btn`)?.focus()); };
  /** Enter or leaving the field applies it (an empty name keeps the old one). Runs twice on Enter, so it is idempotent. */
  A['rp-rename-done'] = el => {
    const w = W(el.dataset.id), u = w && ru(w); if (!u?.rename) return;
    const s = secOf(w, u.rename), name = el.value.trim().replace(/\s+/g, ' ');
    u.rename = null;
    if (s && name && name !== s.title) { s.title = name; saved(w, 'Renamed a heading'); } else refresh();
  };
  MENUS['rp-sec'] = el => {
    const w = W(el.dataset.id), r = rep(w), i = r.sections.findIndex(s => s.id === el.dataset.s), s = r.sections[i]; if (!s) return [];
    const [up, down] = siblings(r, i), leaf = !((r.sections[i + 1]?.level || 0) > s.level);
    return [
      ...(leaf ? [{ label: s.blocks.length ? 'Write again' : 'Write this section', icon: 'pencil', run: () => writeAgain(w, s.id) }, { sep: true }] : []),
      { label: 'Move up', icon: 'arrow-up', disabled: up < 0, run: () => move(w, s.id, -1) },
      { label: 'Move down', icon: 'arrow-down', disabled: down < 0, run: () => move(w, s.id, 1) },
      { sep: true },
      { label: s.level === 1 ? 'Add section' : 'Add section below', icon: 'plus', run: () => addSection(w, s.id, false) },
      { label: 'Add chapter below', icon: 'plus', run: () => addSection(w, s.id, true) },
      { label: 'Numbered', icon: 'list', checked: s.numbered, run: () => { s.numbered = !s.numbered; saved(w, 'Changed the numbering'); } },
      { sep: true },
      { label: 'Delete', icon: 'trash', danger: true, run: () => delSection(w, s.id) },
    ];
  };
  /** The headings a section can change places with: the one before and the one after at its level, under the same parent. */
  function siblings(r, i) {
    const lv = r.sections[i].level; let up = -1, down = -1;
    for (let j = i - 1; j >= 0 && r.sections[j].level >= lv; j--) if (r.sections[j].level === lv) { up = j; break; }
    const end = endOf(r, i); if (r.sections[end]?.level === lv) down = end;
    return [up, down];
  }
  const focusHead = id => requestAnimationFrame(() => { const el = $('#rp-s-' + id); el?.scrollIntoView({ block: 'nearest', behavior: smooth() }); $(`#rp-s-${id} .rp-head__more`)?.focus({ preventScroll: true }); });
  function move(w, sid, dir) {
    const r = rep(w), i = r.sections.findIndex(s => s.id === sid), [up, down] = siblings(r, i); if ((dir < 0 ? up : down) < 0) return;
    closeEdit(w);
    const part = r.sections.splice(i, endOf(r, i) - i);
    const at = dir < 0 ? up : endOf(r, i);   // after the cut, the next sibling sits at i: land behind its subtree
    r.sections.splice(at, 0, ...part);
    saved(w, 'Moved a section'); focusHead(sid);
  }
  function delSection(w, sid) {
    const r = rep(w), i = r.sections.findIndex(s => s.id === sid); if (i < 0) return;
    closeEdit(w);
    const part = r.sections.splice(i, endOf(r, i) - i), name = part[0].title;
    saved(w, 'Deleted a section');
    requestAnimationFrame(() => $('#rp-doc')?.focus?.());
    toast(`Deleted “${name}”`, { action: { label: 'Undo', run: () => { r.sections.splice(Math.min(i, r.sections.length), 0, ...part); saved(w, 'Restored a section'); focusHead(sid); } } });
  }
  /** Add section: after this one at its level (a chapter gets it as its last section). Add chapter: after this chapter.
      The new heading opens for its name. */
  function addSection(w, sid, chapter) {
    const r = rep(w), i = r.sections.findIndex(s => s.id === sid), s = r.sections[i], t = L[r.lang]; if (!s) return;
    closeEdit(w);
    let top = i; while (r.sections[top].level > 1 && top > 0) top--;
    const fresh = chapter ? sec(1, t.newCh) : sec(Math.max(2, s.level), t.newSec);
    r.sections.splice(chapter ? endOf(r, top) : endOf(r, i), 0, fresh);
    keep(w, chapter ? 'Added a chapter' : 'Added a section'); ru(w).rename = fresh.id; w.updated = Date.now(); persist(); refresh();
    requestAnimationFrame(() => { const el = $('#rp-rename-in'); el?.scrollIntoView({ block: 'center', behavior: smooth() }); el?.focus({ preventScroll: true }); el?.select(); });
  }
  /** Write again (the server's `Write: N`): this section's own text only, on its own short run. */
  async function writeAgain(w, sid) {
    const r = rep(w), s = secOf(w, sid), u = ru(w); if (!s || !canEdit(w) || u.busy) return;
    closeEdit(w);
    const before = s.blocks, busy = (u.busy = { sid, kind: 'write' });
    s.blocks = []; refresh(); srAnnounce(`Writing ${headText(r, numbering(r), s)}`);
    await sleep(1300);
    if (u.busy !== busy) return;
    u.busy = null;
    if (!secOf(w, sid)) { refresh(); return; }
    s.blocks = writeSection(w, r, s);
    saved(w, `Wrote again ${s.title}`); focusHead(sid);
    if (before.length) toast(`Wrote “${s.title}” again`, { action: { label: 'Undo', run: () => { if (secOf(w, sid)) { s.blocks = before; saved(w, 'Restored a section'); } } } });
  }
  A['rp-write'] = el => { const w = W(el.dataset.id); if (w) writeAgain(w, el.dataset.s); };

  /* ═══════════════ Changes asked for in the conversation (ReviseArtifact through `revise_artifact`) ═══════════════
     The student-report skill's lines — `Paragraph: N.B` + `Action: shorten` for each paragraph of a section, `Write: N`
     for one section, `Write: empty` for every section still empty — played with the writers the page's own actions use.
     `sectionAt` / `shorter` decide what would change (the agent says it); `revise` makes it, saved as a version. */
  /** The section the report numbers `n` ("2.1"): { id, head } — or null, with `numbers` listing what it has. */
  function sectionAt(w, n) {
    const r = rep(w); if (!r) return null;
    const num = numbering(r), s = r.sections.find(x => num.sec.get(x.id) === n);
    return s ? { id: s.id, head: headText(r, num, s) } : null;
  }
  const numbers = w => { const r = rep(w); if (!r) return []; const num = numbering(r); return r.sections.map(s => num.sec.get(s.id)).filter(Boolean); };
  /** A section shorter: its first half of written paragraphs kept (at least one), each of those cut to its first
      sentences where it can be. `{ texts, drop }`, or null when nothing can be cut. Never adds anything. */
  function shorter(w, sid) {
    const r = rep(w), s = secOf(w, sid); if (!s) return null;
    const ps = s.blocks.filter(b => b.kind === 'p' && b.text.trim()), keepN = Math.max(1, Math.ceil(ps.length / 2));
    const texts = ps.slice(0, keepN).map(b => [b.id, assistResult(w, r, s, b, 'shorten').text]).filter(x => x[1]), drop = ps.slice(keepN).map(b => b.id);
    return texts.length || drop.length ? { texts, drop } : null;
  }
  /** Applies a change: { sid, kind: 'shorten', texts } · { sid, kind: 'write' } · { kind: 'empty' } (a new run). */
  function revise(w, change) {
    const r = rep(w); if (!r || w.status === 'generating') return false;
    closeEdit(w);
    if (change.kind === 'empty') { delete r.halt; Object.assign(w, { status: 'generating', gen: { pct: 0, started: Date.now(), steps: [], fail: S.pageState === 'error' }, updated: Date.now() }); persist(); run(w); return true; }
    const s = secOf(w, change.sid); if (!s) return false;
    if (change.kind === 'shorten') { change.texts.forEach(([id, text]) => { const b = s.blocks.find(x => x.id === id); if (b) b.text = text; }); s.blocks = s.blocks.filter(b => !change.drop.includes(b.id)); }
    else s.blocks = writeSection(w, r, s);
    w.updated = Date.now(); keep(w, change.kind === 'shorten' ? `Made ${s.title} shorter` : `Wrote again ${s.title}`); persist();
    return true;
  }
  const left = w => { const r = rep(w); return r ? queue(r).length : 0; };
  /** Front parts in or out (the menu stays a list of what the report can open with). */
  MENUS['rp-front'] = el => {
    const w = W(el.dataset.id), r = rep(w), t = L[r.lang];
    return FRONT.map(k => ({ html: `<span class="grow truncate" translate="no">${esc(t.front[k])}</span>`, checked: r.front.includes(k), run: () => { closeEdit(w); r.front = FRONT.filter(x => (x === k ? !r.front.includes(k) : r.front.includes(x))); saved(w, 'Changed the front parts'); } }));
  };

  /* ═══════════════ Cover, layout, references, versions ═══════════════ */
  /** Typing in the cover form repaints the two places that show the cover; the form itself is left alone (the cursor stays). */
  A['rp-cover'] = el => {
    const w = W(el.dataset.id), r = rep(w); if (!r || !canEdit(w)) return;
    const k = el.dataset.k;
    if (k === 'students') r.cover.students[+el.dataset.i][el.dataset.f] = el.value;
    else r.cover[k] = el.tagName === 'TEXTAREA' ? el.value.split('\n').map(s => s.trim()).filter(Boolean).join(' | ') : el.value;
    const prev = $('#rp-cover-prev'); if (prev) prev.innerHTML = coverPage(r);
    const sum = $('#rp-cover'); if (sum) sum.outerHTML = coverSummary(w, r);
    touch(w, 'Changed the cover');
  };
  A['rp-student'] = el => {
    const w = W(el.dataset.id), r = rep(w); if (!r || !canEdit(w)) return;
    const list = r.cover.students;
    if (el.dataset.op === 'add') { if (list.length >= 10) return; list.push({ name: '', student_id: '', work: '', share: '' }); saved(w, 'Changed the cover'); requestAnimationFrame(() => $(`#rp-st-${list.length - 1}-name`)?.focus()); return; }
    const i = +el.dataset.i, [gone] = list.splice(i, 1);
    saved(w, 'Changed the cover');
    toast(gone.name ? `Removed ${gone.name}` : 'Removed the student', { action: { label: 'Undo', run: () => { list.splice(Math.min(i, list.length), 0, gone); saved(w, 'Changed the cover'); } } });
  };
  A['rp-layout'] = el => {
    const w = W(el.dataset.id), r = rep(w), u = w && ru(w); if (!r || !canEdit(w)) return;
    const k = el.dataset.k, RL = X.reportLayout;
    if (RL.LIMITS[k] && !el.matches('select')) {
      // A margin: a number from 1 to 5 (a decimal comma or point); anything else is said under the fields, not applied.
      const v = Number(String(el.value).trim().replace(',', '.')), [lo, hi] = RL.LIMITS[k];
      if (!(v >= lo && v <= hi)) { u.marginErr = k; refresh(); requestAnimationFrame(() => $('#rp-m-' + k)?.focus()); return; }
      u.marginErr = null; r.layout[k] = Math.round(v * 10) / 10;
    } else r.layout[k] = ['size', 'line'].includes(k) ? Number(el.value) : el.value;
    delete r.layout.from;
    saved(w, 'Changed the layout');
  };
  A['rp-sample'] = el => { const w = W(el.dataset.id); if (!w) return; ru(w).sample = true; refresh(); requestAnimationFrame(() => $('.rp-pane [data-act="rl-pick"]')?.focus()); };
  A['rp-standard'] = el => { const w = W(el.dataset.id), r = rep(w); if (!r || !canEdit(w)) return; const was = r.layout; r.layout = { ...X.reportLayout.STANDARD }; Object.assign(ru(w), { sample: false, marginErr: null }); X.reportLayout.reset(w.id); saved(w, 'Changed the layout'); toast('Back to the standard layout', { action: { label: 'Undo', run: () => { r.layout = was; saved(w, 'Changed the layout'); } } }); };
  A['rp-ref'] = el => { const w = W(el.dataset.id), x = rep(w)?.refs.find(y => y.key === el.dataset.key); if (!x || !canEdit(w)) return; x.text = el.value; touch(w, 'Changed the references'); };
  A['rp-ref-add'] = el => {
    const w = W(el.dataset.id), r = rep(w); if (!r || !canEdit(w)) return;
    let n = r.refs.length + 1; while (r.refs.some(x => x.key === 'ref-' + n)) n++;
    r.refs.push({ key: 'ref-' + n, text: '', source: null });
    saved(w, 'Changed the references'); focusRef('ref-' + n);
  };
  A['rp-ref-del'] = el => {
    const w = W(el.dataset.id), r = rep(w); if (!r || !canEdit(w)) return;
    const i = r.refs.findIndex(x => x.key === el.dataset.key); if (i < 0) return;
    const [gone] = r.refs.splice(i, 1);
    saved(w, 'Changed the references');
    toast('Deleted the reference', { action: { label: 'Undo', run: () => { r.refs.splice(Math.min(i, r.refs.length), 0, gone); saved(w, 'Changed the references'); } } });
  };
  A['rp-ref-cite'] = el => { const w = W(el.dataset.id); if (!w) return; if (S.drawer) closeDrawer(); insertAtCaret(w, `[@${el.dataset.key}]`); };
  A['rp-ver'] = el => {
    const w = W(el.dataset.id), r = rep(w), v = r?.versions.find(x => x.id === el.dataset.v); if (!v || !canEdit(w)) return;
    closeEdit(w);
    Object.assign(r, JSON.parse(v.snap));
    saved(w, 'Restored an earlier version');
    toast('Version restored');
  };

  /* ═══════════════ Print view and download ═══════════════ */
  A['rp-view'] = el => { const w = curWork(); if (!w) return; closeEdit(w); ru(w).view = el.dataset.value; refresh(); $('#work-scroll')?.scrollTo({ top: 0 }); };
  A['rp-download'] = el => {
    const w = W(el.dataset.id), r = rep(w); if (!r) return;
    closeEdit(w);
    S.ui.rpDl = { format: 'word', ai: r.ai.on, text: r.ai.text };
    openModal('rp-download', { id: w.id });
  };
  /** The statement a student may add: what the assistant did, as it happened. Theirs to edit before it is added. */
  const aiDefault = r => (r.lang === 'vi'
    ? 'Báo cáo này có sử dụng trợ lý AI của BoMesh để lập dàn ý và soạn bản nháp từ các tài liệu được trích dẫn. Tác giả đã đọc lại, chỉnh sửa và chịu trách nhiệm về toàn bộ nội dung.'
    : 'This report used the BoMesh AI assistant to make the outline and to draft text from the cited documents. The author read, edited and is responsible for all of it.');
  M['rp-download'] = p => {
    const w = W(p.id), r = rep(w), f = ui('rpDl', { format: 'word', ai: false, text: '' });
    if (!r) return { title: 'Download the report', body: '' };
    const n = checks(w).length, left = queue(r).length, word = f.format === 'word';
    const need = n ? alertBox('warning', needLine(n), `<span>You can download now: they stay marked in the file.</span> ${linkBtn('See them', { act: 'rp-dl-check', data: { id: w.id } })}`) : '';
    const options = [['word', 'Word', esc('Keep editing in Word: the contents, the lists and the numbers update there. Changes made in Word don’t come back here.'), 'file-text'], ['pdf', 'PDF', esc('To hand in or print, laid out as in Print view.'), 'file']];
    return {
      title: 'Download the report', icon: 'download', size: 'md',
      body: `<div class="rp-dl">${need}${left && w.status === 'generating' ? `<p class="t-sm muted">${esc('The report is still being written. The file holds what is written so far.')}</p>` : ''}
        ${choiceGroup({ name: 'rp-dl-format', value: f.format, act: 'rp-dl-format', cols: 1, options })}
        ${checkbox({ id: 'rp-dl-ai', label: `<span class="medium">Add a statement on AI use</span><span class="description" style="display:block">Turn it on if your lecturer or the course rules ask for one.</span>`, checked: f.ai, act: 'rp-dl-ai' })}
        ${f.ai ? field({ id: 'rp-dl-text', label: 'Statement', desc: 'Printed on its own page at the end of the report.', control: textarea({ id: 'rp-dl-text', bind: 'rpDl.text', value: f.text, rows: 4, attrs: 'maxlength="20000"' }) }) : ''}</div>`,
      footStart: `<span translate="no">${esc(fileName(w, f.format))}</span>`,
      foot: btn('Cancel', { v: 'ghost', act: 'close-modal' }) + btn(word ? 'Download Word' : 'Download PDF', { v: 'primary', icon: 'download', act: 'rp-dl-ok', data: { id: w.id } }),
    };
  };
  A['rp-dl-format'] = el => { ui('rpDl').format = el.dataset.value; refreshLayer(); };
  A['rp-dl-ai'] = () => { const f = ui('rpDl'), w = W(S.modal?.props?.id); f.ai = !f.ai; if (f.ai && !f.text.trim() && rep(w)) f.text = aiDefault(rep(w)); refreshLayer(); if (f.ai) requestAnimationFrame(() => $('#rp-dl-text')?.focus()); };
  A['rp-dl-check'] = el => { const w = W(el.dataset.id); closeModal(); if (w) openTab(w, 'check'); };
  /** The prototype saves what its other downloads save: a Word-readable .doc, or a plain-text PDF. */
  const fileName = (w, format) => withExt(rep(w).cover.title || w.title, format === 'word' ? '.doc' : '.pdf');
  A['rp-dl-ok'] = el => {
    const w = W(el.dataset.id), r = rep(w), f = ui('rpDl'); if (!r) return;
    // The statement is part of the report: stored with it, off unless the student turns it on.
    if (mine(w) && w.status !== 'generating' && (r.ai.on !== f.ai || r.ai.text !== f.text)) { r.ai = { on: f.ai, text: f.ai ? f.text.trim() : r.ai.text }; w.updated = Date.now(); keep(w, 'Changed the statement on AI use'); persist(); }
    closeModal();
    if (f.format === 'word') saveLocalFile(fileName(w, 'word'), exportHtml(w), 'application/msword');
    else savePdf(fileName(w, 'pdf'), r.cover.title || w.title, exportLines(w));
    refresh();
  };
  /** The report as one Word-readable document: cover, front parts, body, references, appendices, statement. */
  function exportHtml(w) {
    const r = rep(w), num = numbering(r), t = L[r.lang], l = r.layout, br = '<br clear="all" style="page-break-before:always">';
    const text = html => html.replace(/<mark class="rp-gap">/g, '<span style="background:#ffe9a8">').replace(/<\/mark>/g, '</span>').replace(/ translate="no"| class="[^"]*"/g, '');
    const head = (s, tag) => `<${tag}>${esc(headText(r, num, s))}</${tag}>`;
    const sections = list => list.map(s => (s.level === 1 ? br : '') + head(s, `h${s.level}`) + s.blocks.map(b => text(blockBody(w, r, num, b, true))).join('')).join('');
    const front = r.front.map(k => `${br}<h1>${esc(t.front[k])}</h1>${FRONT_TEXT.includes(k) ? `<p>${text(r.text[k].trim() ? inline(w, r, num, r.text[k], true) : `<mark class="rp-gap">${esc(gapOf(r, t.front[k].toLowerCase()))}</mark>`)}</p>` : k === 'abbreviations' ? `<table>${abbrOf(r).map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>` : ''}`).join('');
    const refs = `${br}<h1>${esc(t.refs)}</h1>${refOrder(r, num).map(x => `<p>${x.n ? `[${x.n}] ` : ''}${text(filled(r, x.ref.text, r.lang === 'vi' ? 'thông tin tài liệu' : 'reference details'))}</p>`).join('')}`;
    const main = r.sections.filter((s, i) => !inAppendix(r, i)), app = r.sections.filter((s, i) => inAppendix(r, i));
    return `<!doctype html><html lang="${r.lang}"><head><meta charset="utf-8"><title>${esc(r.cover.title || w.title)}</title><style>@page{margin:${l.top}cm ${l.right}cm ${l.bottom}cm ${l.left}cm}body{font-family:${fontOf(l)};font-size:${l.size}pt;line-height:${l.line}}h1{text-align:center;text-transform:uppercase;font-size:${l.size + 1}pt}h2,h3{font-size:${l.size}pt}p{text-align:justify}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:4pt}pre{border:1px solid #000;padding:6pt;font-size:10pt}</style></head><body>${text(coverPage(r))}${front}${sections(main)}${refs}${sections(app)}${r.ai.on ? `${br}<h1>${esc(t.ai)}</h1><p>${esc(r.ai.text)}</p>` : ''}</body></html>`;
  }
  function exportLines(w) {
    const r = rep(w), num = numbering(r), t = L[r.lang], out = [];
    const wrap = s => { const rows = []; let line = ''; String(s).split(/\s+/).forEach(x => { if ((line + ' ' + x).trim().length > 88) { rows.push(line); line = x; } else line = (line + ' ' + x).trim(); }); if (line) rows.push(line); return rows; };
    const plain = s => String(s).replace(/\[@([A-Za-z0-9_-]+)\]/g, (m, k) => `[${num.cites.indexOf(k) + 1 || '?'}]`).replace(/\[#([^\]\s]+)\]/g, (m, n) => num.names.get(n) || m).replace(/\*\*?|`/g, '');
    const c = r.cover;
    out.push(...wrap(String(c.school || '').replace(/ \| /g, ' ')), c.faculty || '', '', c.kind_label || '', '', ...c.students.map(s => `${s.name} - ${s.student_id}`), '');
    r.sections.forEach(s => {
      out.push('', headText(r, num, s).toUpperCase(), '');
      s.blocks.forEach(b => {
        if (b.kind === 'table') out.push(`${num.cap.get(b.id)}. ${b.caption}`, ...b.rows.map(row => row.join(' | ')), '');
        else if (b.kind === 'figure') out.push(`${num.cap.get(b.id)}. ${b.caption}`, '');
        else if (b.kind === 'list') out.push(...b.text.split('\n').flatMap(l => wrap('- ' + plain(l))), '');
        else out.push(...(b.kind === 'code' ? b.text.split('\n') : wrap(plain(b.text))), '');
      });
    });
    out.push('', t.refs.toUpperCase(), '', ...refOrder(r, num).flatMap(x => wrap(`${x.n ? `[${x.n}] ` : ''}${x.ref.text}`)));
    if (r.ai.on) out.push('', t.ai.toUpperCase(), '', ...wrap(r.ai.text));
    return out;
  }

  /* ═══════════════ The kind (features/work.js) ═══════════════ */
  /** Header actions: Edit · Print view, and Download (on narrow screens Download is in the bar at the foot). */
  function actions(w) {
    if (!rep(w)) return '';
    const big = wide();
    return seg({ value: ru(w).view, act: 'rp-view', label: 'View', size: 'sm', iconOnly: !big, options: [['edit', inLang('Edit', 'Soạn'), 'pencil'], ['print', 'Print view', 'eye']] })
      + (big ? btn('Download', { v: 'primary', icon: 'download', act: 'rp-download', data: { id: w.id } }) : '');
  }
  function after(w) {
    if (!rep(w)) return;
    if (ru(w).view === 'print') paginate();
    grow($('#rp-edit-in'));
  }
  /* Crossing 1280 px swaps the columns for drawers (and back); print view measures its pages again at the new width. */
  let wasWide = null, resized = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resized);
    resized = setTimeout(() => { const w = curWork(), now = wide(); if (w && (now !== wasWide || ru(w).view === 'print')) { if (now && S.drawer?.name?.startsWith('rp-')) S.drawer = null; refresh(); } wasWide = now; }, 120);
  });
  /* Escape leaves the open block (its text is already kept). */
  A['esc-page'] = (prev => () => { const w = curWork(); if (w && (ru(w).edit || ru(w).rename)) { const u = ru(w); if (u.edit) A['rp-edit-done']({ dataset: { id: w.id } }); else { u.rename = null; refresh(); } return true; } return prev ? prev() : false; })(A['esc-page']);

  const typeLine = w => { const r = rep(w), o = w.options.report; return TYPES[r?.type || o.type]?.[0] || 'Auto type'; };
  const kind = {
    label: 'Report', icon: 'graduation', noun: 'report', what: 'report', ownDownload: true,
    // The run's chat turn is a narrow column; the report itself takes the page's width.
    layout: w => (rep(w) ? 'doc' : ''),
    making: 'Writing your report', made: 'Wrote the report',
    // The request as the student made it (the run shows it as their message).
    request: w => [typeLine(w), w.options.report.layout?.from ? 'Department sample' : 'Standard layout', w.options.report.draft ? 'Continue from my file' : ''],
    // Until the outline is saved the run is a chat turn (work.js genState); then the report itself, filling in. Stop
    // cancels the operation: once the outline is saved the report stays as it stands (halt).
    run, live: (w, ctx) => (rep(w) ? render(w, ctx) : ''),
    // A report kept from before reports had a page of their own holds no text to show: it is started again.
    render: (w, ctx) => (rep(w) ? render(w, ctx) : emptyState({ icon: 'graduation', title: 'This report was started in an earlier version', desc: 'Start it again from its topic and files: it is written at once.', actions: ctx.isOwner ? btn('Start again', { v: 'primary', icon: 'retry', act: 'work-setup', data: { id: w.id } }) : '', boxed: true })),
    panel, actions, after, showNext: () => false,
    summary: w => { const r = rep(w); return r ? `${TYPES[r.type][0]} · ${plural(wordsOf(r), 'word')}` : 'Report'; },
    menu: w => (rep(w) ? [{ label: 'Version history', icon: 'history', run: () => openTab(w, 'versions') }] : []),
    sourceLine: w => plural((w.sources || []).length, 'file'),
  };

  X.report = { TYPES, isReport, kind, libraryDocs, pickType, sectionAt, numbers, shorter, revise, left,
    /* The pages behind a public or invited link (features/shares.js): print view's, laid out once on screen, and the file's text. */
    pages: w => printHtml(w, rep(w), numbering(rep(w))), paginate, lines: exportLines };
})();

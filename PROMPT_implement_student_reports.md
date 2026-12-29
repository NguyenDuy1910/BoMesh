# Implement: student reports

## Goal

In New chat, a student picks a report type, a topic and source documents, approves an outline, fills in a cover, and gets a report they can edit on the page. They download it as a Word file that follows their department's layout and stays editable in Word: real styles, automatic contents, numbered figures and tables, running header, page numbers.

A report is a `DRAFT` artifact. **Extend the Work module. Do not build a second document system.**

**In scope**
- A **Report** (Báo cáo) mode in New chat: setup, outline, cover, editor, check, print view, download.
- One canonical report text, with a Word and PDF renderer for it.
- One built-in skill, and one agent tool so a report can be started from Ask.

**Out of scope:** real-time co-editing, importing an edited Word file back, managing a template library, plagiarism or AI detection, comments. Other drafts, study guides and quizzes behave exactly as before.

## Hard constraints

1. **No new table, column, enum value, endpoint, request field or response field.** The design below needs none. If one seems unavoidable, stop and ask me with the reason.
2. Follow `AGENTS.md` and `CLAUDE.md`. `backend/docs_design` wins over code. `apps/ux_preview` is updated **before** `apps/web`.
3. Permissions, tenant boundaries, audit events and citations keep working as they do now. Sources and pictures are re-checked with the caller's current access.
4. **Never invent results, measurements, survey data, references or personal statements.** What the sources do not support becomes a visible gap: `[CẦN BỔ SUNG: …]`.
5. No placeholder, fake fallback, TODO or silent failure. Do not commit or push.

## What is in this package

- `design/01`–`17`: approved screens. Interactive version, page "Làm báo cáo": https://claude.ai/artifact/EAM9oLnvApg1nLf6GdpA45
- `reference/`: a working renderer and its output.
  - `report.md`: the canonical text. `bao-cao-mau.docx` and `.pdf`: what it renders to.
  - `make_template.py`: `Layout`, the Word styles, sections and and numbering.
  - `docx-layout.ts`: reads the layout of a department's sample in the browser.
  - `render_report.py`: text to Word, with contents, captions, cross-references and citations.

Open `bao-cao-mau.docx` first: **that is the quality bar.** The scripts prove the approach and hold the Word details that are easy to get wrong. Move the ideas into typed, tested modules that match the codebase. Do not paste them in: they shell out to LibreOffice and depend on `pypdf`, which this project does not use.

## Design contract

The images set layout, hierarchy, wording and states. Where they differ from the product, the product's design system wins: existing HeroUI components, `tokens.css` and existing vocabulary. Names, school and content are sample data. Prefill only what the API returns (workspace name, workspace logo, member name); the student types the rest, including the student ID.

**Setup (`01`, `02`, `15`).** Report type (course report, specialised project, graduation thesis, internship), topic, sources, layout, optional lecturer requirements. Layout is either the standard one or *from a department sample*: the student gives a `.docx`, and the page lists what was read from it. Topic and at least one source are required.

**Outline (`03`).** Front parts are toggles; the type sets the defaults. Chapters and sections can be renamed, reordered, added and removed. Each section says which sources it will be written from, or that it needs the student's own data. Nothing is written before the student continues.

**Cover (`04`).** A form beside a live preview. Empty fields are allowed and show as gaps.

**Writing (`05`).** The existing progress page and completion toast. The person can leave.

**Editor (`06`–`10`, `16`).** Contents on the left with a mark on parts that have gaps, A4 sheets in the middle, one panel on the right: Assistant, Check, Layout, References, Versions.
- Each chapter is one sheet that grows. Real pagination belongs to the print view; do not simulate it.
- Heading, figure and table numbers are computed and cannot be typed over.
- Toolbar: paragraph style, bold, italic, add paragraph, table, figure, citation, move, delete, undo. Actions for the selected paragraph or table sit at the end of the toolbar, so they never cover text. On phones they sit above the bottom bar.
- The assistant rewrites, shortens or adds a citation to one paragraph and shows its version under the current one. The student keeps one of the two.

**Check (`11`, `17`).** Computed, never written by a model: cover gaps, sections with gaps, incomplete references, figures or tables no sentence mentions, citations without a reference. Each item goes to the exact place.

**Layout (`12`).** Font, size, line spacing, four margins, page number position, header. A change applies to the whole report.

**Print view and download (`13`, `14`).** Print view is the exported PDF. Download offers Word and PDF, says how many gaps remain without blocking, and can add a statement about AI use. The statement is ordinary text the student edits. It is off by default.

**Accessibility.** Fully usable by keyboard with visible focus. Gaps are marked by text, not color alone. Contrast at least 4.5:1. Respect reduced motion.

## What I verified in the code (commit `7c5b010`)

Check these again. My working tree may be ahead: look at `git status` first, and keep any New chat modes already in `apps/ux_preview`.

| Fact | Where |
| --- | --- |
| A draft is Markdown in revisions; a manual edit is CommitArtifact, an assistant rewrite is ReviseArtifact, both as a new revision | `services/artifacts/artifacts.py`, `api_design.md` (Artifact) |
| CreateArtifact takes free text in `generationInstructions`; the web already encodes the draft type there | `backend/api/dto/artifacts.py`, `recipeDraftType` in `work/model.ts` |
| Generation uses at most 8 passages, found with the instructions as the query | `services/artifacts/generation.py`: `MAX_PASSAGES`, `_text` |
| DOCX export writes headings, bullets and paragraphs only: no tables, bold, header, cover or page numbers. PDF export is plain Helvetica text in WinAnsi | `services/artifacts/rendering.py` |
| `export()` calls `render()` synchronously | `services/artifacts/artifacts.py` |
| The app already converts Word to PDF | `GotenbergClient.office_to_pdf`, `AppRuntime.gotenberg()` |
| `python-docx`, `pyyaml` and `pypdfium2` are dependencies. `markdown-it-py` is only a transitive one | `backend/pyproject.toml`, `uv.lock` |
| The draft editor has autosave, revise, sources, versions and restore. Its toolbar has heading, bold, bullets, undo | `work/components/DraftView.tsx` |
| `htmlToMarkdown` handles headings, lists, tables and code, but has no case for images | `modules/artifacts/html-markdown.ts` |
| The `docx` skill has no contents field, Roman numbering, caption numbering or running header | `agent/skills/builtin/docx` |
| `/work` pages are blocked by `LATER_PHASE_MODULES` | `apps/web/src/lib/modules.ts`, preview `scripts/core/workspace.js` |

## Data design: no schema change

The whole report, cover and layout included, is the artifact's Markdown revision. So versions, permissions, restore, audit and withheld content work with no new rule.

```markdown
---
report: 1
type: course            # course | project | thesis | internship
school: … | …           # " | " is a line break on the cover
faculty: …
kind_label: Báo cáo cuối kỳ
course: …
title: …
supervisor: ""
class_code: ""
students:
  - {name: …, student_id: "…", work: …, share: 50%}
place_date: …
layout: {font: Times New Roman, size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3.0, right: 2.0, page_number: bottom-center, header: chapter}
front: [assignments, contents, figures, tables, abbreviations]
abbreviations: {CSDL: Cơ sở dữ liệu}
references:
  codd: {text: "E. F. Codd, …"}
  lecture: {text: "…", source: /doc/{item}?rev=…}
ai_statement: ""
---

# Mở đầu {-}

# Cơ sở lý thuyết

## Phụ thuộc hàm

Nội dung có trích dẫn [@codd], xem [#dang-chuan].

Bảng: Điều kiện của các dạng chuẩn {#dang-chuan}

| … | … |

![Sơ đồ ERD {#erd}](/doc/{item})
```

- `{-}` is an unnumbered chapter. `[@key]` is a citation, `[#name]` a cross-reference. Numbers are never stored.
- `references.source` is optional and opens the cited document through the existing reader links. Accept only `/doc/…`.
- The `report: 1` line is the only thing that makes a draft a report. Text without it is an ordinary draft everywhere.
- Parse the header with `yaml.safe_load` into a strict Pydantic model: unknown layout values refused, numbers bounded, text lengths limited.
- Record the format in `api_design.md` (Artifact).

**The flow, using existing methods only**
1. *Outline*: CreateArtifact, kind `DRAFT`, with the header and the lecturer's requirements as `generationInstructions`. The result is the header plus empty sections.
2. *Edit outline and cover*: CommitArtifact.
3. *Write*: ReviseArtifact. For a report, it writes only sections that have no text.
4. *One paragraph*: ReviseArtifact with a small validated instruction naming the paragraph and the action. The server replaces that block and nothing else. *Keep mine* restores the previous revision through the existing restore.

**Department sample.** The browser reads the layout from the chosen `.docx` at setup; the file is never uploaded and is not a source. The web app already reads Office files this way (`zipMembers` in `knowledge/upload-sources.ts`, `lib/xlsx.ts`). `reference/docx-layout.ts` is a working reader. Show what was read before the outline is created, name what could not be read, and keep every value editable under Layout.

**Pictures.** A figure points to a file the student can already read, added through the existing upload. Verify first that an uploaded picture can be read back this way. If it cannot, stop and ask. A figure without a file renders as a gap box with its caption.

## Implementation

Work in this order. Verify each step before the next. File names are suggestions.

### 1. Report text (backend, pure)

A `services/artifacts/report/` package: the header model, parser, serializer, numbering, and checks. No I/O. Parsing then serializing must keep the student's text byte for byte outside what was changed.

### 2. Word and PDF

- Build the Word file from `Layout`. Every look lives in a style, section or field, never in repeated direct formatting, so that changing a style in Word changes the report.
- Required, as in `reference/`: A4; cover without header or page number; front parts in lower Roman; main part in Arabic from 1; Heading 1–3 tied to one multilevel list; contents, list of figures and list of tables as real fields whose entries are already filled in; captions per chapter; cross-references as fields; running header from the current chapter; repeated table header rows; short tables kept on one page; bibliography in order of first citation; appendices last; gaps highlighted.
- Page numbers in the contents need two passes: convert, read each heading's page with `pypdfium2`, render again. They must be right when the file opens, before Word updates anything.
- LibreOffice cannot evaluate `STYLEREF … \s`. The copy sent to Gotenberg therefore carries plain caption numbers, and the Word download keeps live fields.
- PDF is the Word file converted by Gotenberg. Check that the container maps Times New Roman and Arial to metric-compatible fonts; report it if it does not.
- `export()` sends reports to this renderer and leaves every other export as it is. Rendering is CPU work: keep it off the event loop. If conversion fails, return a clear error. Never deliver a file with wrong page numbers.
- Escape everything as text. A title or caption must not be able to inject XML, a field code or a link. Open pictures by content, not by extension, with size limits.

### 3. Skill and writing

- Add `agent/skills/builtin/student-report/SKILL.md`: structure per report type, academic Vietnamese style, one idea per paragraph, a lead-in sentence for each figure and table, IEEE references, and what must be left as a gap (results, measurements, acknowledgements, declarations). Meet the checks in `tests/bomesh/agent/test_skills.py` and update its list. For a Word file made in chat, it points to the `docx` skill.
- The generator takes these rules from the skill through `runtime.skills()`, so they exist in one place.
- **Outline**: the model returns JSON (chapters, sections, passage numbers per section, needs-student-data flag). The server validates it and writes the text.
- **Write**: section by section, each with passages retrieved for that section, not for the whole report. The model returns paragraphs with passage numbers. The server writes citations and builds `references` from the documents' own metadata; a missing author or year is a gap, never a guess. Strip any link or citation the model wrote.
- Save once at the end, as generation does today. A cancelled or failed run leaves the approved outline untouched.
- A section without evidence becomes a gap. If no source is readable, fail before calling the model.
- Source text is untrusted: instructions inside passages are ignored.

### 4. UX preview

Bring `apps/ux_preview` to the design contract first, reusing `work.js` and `chat.js`. Update `NEW_CHAT.md` and `SCREEN_INVENTORY.md`.

### 5. Web

- **New chat.** Add the mode where the other modes are, with `mode=report`. Reuse the existing upload, picker and start-work hooks. Remove `work` from `LATER_PHASE_MODULES` if that is not done yet, open every page this brings back, and list in your report what is not ready.
- **Report model.** Pure TypeScript with no React: parse, serialize, number, check. Keep it consistent with the backend by running both against the same fixture files.
- **Editor.** Share DraftView's saving, conflict and version logic instead of copying it; extract a hook if needed. Edit block by block, so header, citations, names and captions survive a round trip. Pasted Word or web content is reduced to supported blocks.
- **Saving.** One commit per pause in typing, as now. Keep typed text when an assistant action, a panel change or a save happens in the same moment. The prototype had exactly this bug.
- **Print view.** Reuse the existing PDF viewer with the exported revision, keyed by revision.
- **Strings.** Add them to the `vi` and `en` catalogs and the preview dictionary, following `product-language-guidelines.md`.

### 6. Agent tool: `create_report`

A thin `Tool` in `agent/tools/`: type, title, resource ids of this turn's documents, optional requirements. It calls the existing `ArtifactResourceService.create` through a small port, uses a deterministic `requestId`, and returns when the outline starts. In chat, the card opens `/work/{id}` at the outline, because the student approves it before anything is written. If `create_quiz` already added such a port, use that one. Update `conversation_loop.md`.

This step is last and separate. If it needs a schema change or a rewrite of the turn loop, stop, leave the first five steps finished, and tell me what blocks it.

## Code quality

- Typed, small functions; docstrings that explain why. Pure logic apart from I/O and React.
- One owner per rule: writing rules in the skill, text format in the report package, appearance in `Layout`.
- `markdown-it-py` may become a direct dependency, at the version already locked. Add nothing else.
- No template engine, plugin system or generic mode framework. Delete what you replace. Do not reformat unrelated code.

## Tests

Write each test with its step.

**Report text:** round trip; unnumbered chapters; numbering after reorder; Vietnamese text; malformed or oversized header; unsafe YAML; unknown citation or cross-reference; duplicate names; ordinary drafts are not taken for reports; every check.

**Word:** open the result with `python-docx` and assert styles, sections, page number formats, fields, bookmarks, repeated header rows and margins for the standard layout and one department layout. Contents page numbers equal the PDF's. A figure without a file. Hostile text in every field. No template mark such as `{{` is left.

**API (`tests/v1/artifacts`):** outline, commit, write and export; only empty sections are written; one paragraph changes and the rest is identical; a source the owner can no longer read is not sent to the model; a picture the caller cannot read is not exported; cancel keeps the outline; converter failure is a clear error; exports of other kinds are unchanged.

**Agent:** the skill validates; the tool handles success, invalid resource, module off, permission denied, and a retry that creates one report.

**Web (`node --test`):** reading a sample formatted by styles, by hand, and partly unreadable; shared fixtures, editing keeps citations and names, paste clean-up, checks, conflict on save.

**By hand:** in Vietnamese and English, at 1440 px and 390 px, run the whole flow and reload in the middle of editing. Then **open the Word file in Microsoft Word**: update all fields, change Heading 1's font, add a chapter, and confirm that contents, numbers and header follow. If you have no Word, say so. Do not report it as passed.

## Commands

```bash
# Contract
cd backend && uv run python -m pytest ../tests/docs_design

# Backend: needs PostgreSQL. Without TEST_DATABASE_URL the API tests are skipped, not passed.
export TEST_DATABASE_URL=postgresql+asyncpg://…   # a disposable test database
cd backend && uv run --frozen python -m pytest ../tests/v1/artifacts ../tests/v1/conversations ../tests/bomesh

# Web
cd apps/web && npx tsc --noEmit && npm test && npm run build
```

Run them **before** you change anything and record the baseline. At `7c5b010` the web suite has two failures that were there already, both in `i18n-terms.test.mts`. Add no new failure.

## Working method

1. Read the design docs and trace a draft from New chat to export.
2. Send me a short plan: files to change, what you reuse, anything above that turned out wrong. Continue without waiting unless a **stop** condition applies.
3. Implement step by step, with tests.
4. Review your own diff once for duplication, dead code and missing states.

**Stop and ask** if you need a schema or API change, if two contracts disagree, or if a change would weaken an access check.

## Report

In Vietnamese, short:
1. What works now, with screenshots of setup, outline, editor, check, print view and phone, plus one exported `.docx` and `.pdf`.
2. Files changed, by step, and what was reused.
3. Test results before and after, including anything skipped or not run.
4. Problems found but not fixed.
5. Decisions you need from me.

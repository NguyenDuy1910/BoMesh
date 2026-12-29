---
name: student-report
description: Write a student's academic report itself from sources — course report, project report or essay, graduation thesis, internship report — with the structure of its type, academic style, IEEE references and visible gaps where the student's own data is needed. Use whenever a task outlines, writes, continues or reviews the text of such a report; a report the person edits and downloads in the app is the create_report tool. Not for anything else around a course, project, internship or thesis — meeting minutes, plans, CVs (even for an internship), letters, defence slides — nor for reformatting an existing file; the format skill alone covers those.
---

# Student reports

Two reference files hold the rules, and the Work module's report writer uses
the same ones:

- `/skills/student-report/references/writing-rules.md` — style, grounding,
  citations, what must stay a gap, coherence across chapters.
- `/skills/student-report/references/types/<type>.md` — one file per type
  (`course`, `project`, `thesis`, `internship`): the parts in front, what the
  cover shows, the chapters a report of that type has.

A report the person wants to keep editing in the app (outline, chapters,
cover, checks, Word download) is the `create_report` tool when it is offered:
its writer follows these rules chapter by chapter, so do not write the report
yourself in the answer.

## 1. Understand the request

- One sentence or one file is enough to start. Infer the type from the words
  ("khóa luận", "báo cáo thực tập", "tiểu luận", "báo cáo môn…"); when nothing
  says, a course report. Infer the language from the request and the sources.
- Read the type's file, then the documents the person chose (`read_resource`),
  all of them. Note which part of the outline each can support.
- An unfinished text the person gives is theirs: keep its headings and its
  wording, write only what is missing, never rewrite it unasked.

## 2. Outline first

- Chapters and sections of the type, named for this topic — never generic
  names alone ("Cơ sở lý thuyết về chuẩn hóa dữ liệu", not "Chương 2").
- Introduction and conclusion are unnumbered; chapters are numbered 1, 2, 3;
  sections 1.1, 1.2; at most three levels.
- For each section decide: written from which documents, or needs the
  student's own data (survey, measurements, results, screenshots, the
  internship diary). The second kind is never written for them.

## 3. Write

Follow `references/writing-rules.md`. In short:

- Each paragraph one idea; the claim, then its support, then what follows.
- Every fact from a document carries its citation; a claim no document
  supports is marked `[CẦN BỔ SUNG: nguồn cho …]`, never given an invented
  source.
- Results, figures of the student's own work, acknowledgements and
  declarations are gaps: `[CẦN BỔ SUNG: …]` saying exactly what to add.
- A table or figure is introduced by a sentence before it and has a caption.

## 4. References

IEEE style, numbered in order of first citation. Build each entry only from
what the document itself states (authors, title, publisher, year); a missing
part is a gap in the entry, not a guess. Never list a source that was not
cited, and never cite one that was not read.

## 5. Producing a file in the conversation

When the person wants a Word file made in the conversation (not the app's
report), use `/skills/docx/SKILL.md` and follow its checklist: real heading
styles, a contents field, page numbers, captions. Mark every gap so it is
found by searching for `[CẦN BỔ SUNG`.

## 6. Sources and citations

Read `~/sources.json` (`{"sources": [{"id", "title", "file_name",
"collection", "location", "page", "url"}]}`) and name each source by its
human-readable `title`, linked to its `url` where the format allows links.
Never write `ref_N`, `[[cite:…]]`, internal IDs or storage paths into the
report or the file.

## 7. Check before presenting

- [ ] The structure is the type's; no chapter repeats or contradicts another.
- [ ] Every citation points to a listed reference, every reference is cited.
- [ ] Every table and figure is mentioned in a sentence.
- [ ] Nothing the student must supply was written for them; each gap says
      what is missing.
- [ ] Files: verified with the format skill's verify script and looked at,
      then presented with `export_sandbox_file`.

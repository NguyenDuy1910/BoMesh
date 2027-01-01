# Samples

Finished examples of what the assistant makes, shown to people who have no
documents yet (`api_design.md` "Sample"). The documents are real ones that
anyone may share: a textbook chapter, an exam paper, a law, a published study.
Samples are public and part of no workspace.

| Path | What it is |
|---|---|
| `sources/<source>.pdf`, `sources.yaml` | The documents, and for each its display name, subject, language and `origin` (work, authors, licence, what was changed) |
| `results/<sample>.yaml` | One sample: its card, its prompt, its source and its answer or quiz |
| `results/<sample>.md` | The text of a report sample, in the report format (`services/artifacts/report`) |
| `built/` | What is served, made by the build script. Never edit it by hand; commit it |
| `__init__.py` | Reads `built/` |

## Add a document

1. This repository and the product are public, so the licence comes first. Take
   only a work that allows sharing, changing and commercial use: CC BY,
   CC BY-SA, CC0, the public domain, or a legal text. Not NC, not ND, not "free
   to read". Check the licence on the page that publishes the work, and that no
   part inside it (a photo, a song, a quotation) has another one.
2. Keep the chapter a course would use (7 to 30 pages), with a text layer, as
   `sources/<id>.pdf`. Leave its words unchanged.
3. Describe it in `sources.yaml`. `origin` names the work, its authors, where
   it is published, its licence and what was taken or changed. The build adds a
   last page saying the same; the reader shows it under the document.
   New chat shows the picture of page 1; `coverPage` names a better one.

## Change or add a sample

1. Edit the YAML and, for a report, its Markdown. Use only what the document
   says. A report is not the work of a real student: its cover has placeholder
   names and its AI statement says so.
2. Every claim of a result has a quote: words copied exactly from one
   paragraph, list item or heading of the source (not from a table), which must
   occur there once.
   - Answer: `[1]`, `[2]` … in the text name `citations`, in order.
   - Quiz: the rules are in `agent/skills/builtin/quiz-writing`. Write the right
     option first; the build puts the options in the product's order. Solve each
     question again without the key. Questions of one topic stand together.
     Give it `starts` for the two other practice templates: New chat lists a
     subject only when its document has a request for every template.
   - Report: no `[CẦN BỔ SUNG …]`; every table has a caption the text points to;
     `citations` lists the passages it rests on. Every reference is the source.
3. Build, with Gotenberg running (`make services`):

   ```bash
   cd backend && uv run python -m script.build_samples
   ```

   It stops at a quote that is not in the source or not on its pages, a
   question that breaks a rule and an unfinished report. It prints the letters of
   the right options: they should spread over A–D (a reworded question gets
   another order). The same input gives the same files.
4. `cd backend && uv run python -m pytest ../tests/v1/samples`, look at the PDFs
   in `built/`, and commit the sources, the results and `built/` together.

`starts` names other templates the source fits, each with the request that makes
it: New chat's quick starts attach the source with that request, so every
template of a mode needs a sample of its own or a `starts` entry.

Every answer is also a question Ask offers on New chat, by its `displayName`: keep it
short (two lines on a card).

`featured: true` puts a sample first; `order` sorts the rest. A
changed document or result is a new sample to people who copied the old one:
their copy stays, and copying again makes the new one.

# Samples

Finished examples of what the assistant makes, shown to people who have no
documents yet (`api_design.md` "Sample"). They are fictional, public and part
of no workspace.

| Path | What it is |
|---|---|
| `sources/<source>.md`, `sources.yaml` | The documents, in Markdown, and their display names |
| `results/<sample>.yaml` | One sample: its card, its prompt, its source and its answer or quiz |
| `results/<sample>.md` | The text of a report sample, in the report format (`services/artifacts/report`) |
| `built/` | What is served, made by the build script. Never edit it by hand; commit it |
| `__init__.py` | Reads `built/` |

## Change or add a sample

1. Edit the Markdown and YAML. Everything is original and fictional: no real
   school, person or company, and page 1 of a document says it is a sample.
   Tables and sums must add up.
2. Every claim of a result has a quote: words copied exactly from one
   paragraph, list item or heading of the source (not from a table).
   - Answer: `[1]`, `[2]` … in the text name `citations`, in order.
   - Quiz: the rules are in `agent/skills/builtin/quiz-writing`. Write the right
     option first; the build puts the options in the product's order. Solve each
     question again without the key. Questions of one topic stand together.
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

`featured: true` puts a sample first and on New chat; `order` sorts the rest. A
changed document or result is a new sample to people who copied the old one:
their copy stays, and copying again makes the new one.

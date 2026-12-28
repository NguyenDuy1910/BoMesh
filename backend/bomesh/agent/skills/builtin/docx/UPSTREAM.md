# Upstream comparison

- Upstream: https://github.com/anthropics/skills, folder `skills/docx/`
- Commit: 719bc4d770751e89b8937629f83a2f87bcdef070
- Licence of that folder: Apache License 2.0 (`skills/docx/LICENSE.txt`).

## What was copied

Nothing. No upstream text or code is in this skill; every file here is
BoMesh's own and was written for python-docx, LibreOffice and Poppler in the
BoMesh sandbox. That is why this folder has no copy of upstream's
`LICENSE.txt` and no file carries a modification notice. If upstream text or
code is copied later, add upstream's `LICENSE.txt` here, a notice at the top
of each copied or changed file, and list the files below.

## Ideas taken (rewritten and tested here)

Upstream files read: `SKILL.md`, `scripts/merge_runs.py`, `LICENSE.txt`, the
imports of `scripts/comment.py` and `scripts/accept_changes.py`, and the file
list of `scripts/` (`office/`, `templates/`).

| Upstream idea (docx-js or raw XML there) | In BoMesh |
|---|---|
| Set the page size explicitly | `references/python-docx.md` section 1: python-docx starts as US Letter, recipe sets A4 and Vietnamese report margins |
| Table widths on the table grid and on every cell | section 5: widths on columns and cells with `autofit = False` |
| Cell shading must be `clear`, not `solid` | section 5 `shade()`; checked in the sandbox render (`solid` draws a black cell) |
| No literal bullet characters; lists from numbering | SKILL.md section 2 and reference section 3 (`List Bullet`/`List Number`, restart helper) |
| Table of contents needs built-in heading styles or an outline level | reference section 2 |
| Page breaks as real breaks, no table as a horizontal rule | SKILL.md section 2, reference sections 5 and 7 |
| Text split across runs makes phrases hard to find (`merge_runs.py`) | reference section 10 `replace_text()`, a python-docx helper that keeps run formatting |
| Comments for review (`comment.py`) | reference section 11, python-docx 1.2 `add_comment` |
| Convert `.doc` before editing; render to images and look | already in BoMesh (`soffice --convert-to docx`, `scripts/render.sh`) |

## Not taken

| Upstream | Why |
|---|---|
| docx-js (`npm` package `docx`) creation path | no Node.js or npm in the sandbox; python-docx is installed |
| `pandoc` reading and `--track-changes` | pandoc is not in the sandbox |
| Unpack/zip XML editing, `scripts/office/` (`validate.py`, `soffice.py`, validators, schemas) | needs `defusedxml`, which the sandbox lacks; BoMesh does not add sandbox packages |
| `scripts/merge_runs.py`, `scripts/comment.py` | import `office.helpers` and `defusedxml`; replaced by the python-docx helpers above |
| `scripts/accept_changes.py`, tracked-change (redlining) guidance | tracked changes are out of scope; the skill tells the user they cannot be made |
| `zip -d out.docx '*/'` before delivery | no `zip` in the sandbox, and files saved by python-docx have no folder entries (checked on a generated file) |
| US Letter / DXA guidance | Vietnamese users default to A4; python-docx uses `Cm`/`Pt` |

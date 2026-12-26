---
name: quiz-writing
description: Write multiple-choice questions from documents or on a topic — one defensible answer, plausible distractors, a short explanation and the source of each question — at an easy, balanced or hard level, in the language of the sources, every answer checked by solving the question again. Use whenever a task writes quiz, exam or review questions, or produces a quiz as a file (Word, PDF, Excel); a quiz to take in the app is the create_quiz tool.
version: 1.0.0
tags: [learning, quiz, questions]
---

# Quiz writing

The rules every question follows (grounding, the one correct answer,
distractors, difficulty, explanation, topic, language, formulas) are in
`/skills/quiz-writing/reference/question-rules.md`. Read them first; they are
the same rules the Work module's quiz generator uses.

`reference/templates/` holds the starts the app offers (a mock exam, a quick
check, going deeper): their counts, difficulty and example topics for the
Practice tab. They are not rules; nothing there changes how a question is
written.

A quiz the person wants to take in the app (not a file) is the `create_quiz`
tool when it is offered — from documents of the conversation, or from a topic
alone: its generator writes the questions with these rules and checks each
answer, so do not write them yourself.

## 1. Read the material

- Read the documents the person chose (`read_resource`), all of them, from
  beginning to end: a quiz that only covers the first chapter is wrong.
- Note the parts of the material (chapters, sections) — they become the
  topics that group the questions.
- Count what was asked: number of questions, difficulty, focus. Without a
  number, write as many as the material supports (see the rules); without a
  difficulty, Balanced.

## 2. Write the questions

Follow `reference/question-rules.md`. For each question keep, beside its
text, the passage it comes from: the document `title` and its `location` /
`page`. Write fewer questions than asked rather than inventing any. When the
draft is done, solve every question again without looking at your key; a
question whose second answer differs, or that two options answer, is fixed
or dropped.

## 3. Lay out the quiz

Questions first, grouped by topic, then the answer key — never the answer
next to its question:

```markdown
## Questions

### Topic

1. Question?
   A. …
   B. …
   C. …
   D. …

## Answer key

1. B — One-sentence explanation. (Document title, p. 14)
```

Keep the headings "Questions" / "Answer key" (or their translation when the
quiz is in another language, e.g. "Câu hỏi" / "Đáp án").

## 4. Producing a file

When the person wants a file, use the format skill too (`/skills/docx/SKILL.md`,
`/skills/pdf/SKILL.md`, `/skills/xlsx/SKILL.md`) and follow its checklist:

- Word / PDF: the questions on the first pages, the answer key on a new page
  (page break before it) so the paper can be printed without the answers.
  Options as an indented A–D list, not a table.
- Excel: one row per question — topic, question, options A–D in four columns,
  answer letter, explanation, source.

## 5. Sources and citations

Read `~/sources.json` (`{"sources": [{"id", "title", "file_name",
"collection", "location", "page", "url"}]}`) and name each question's source
by its human-readable `title` (with `location`/`page` when set), linked to its
`url` where the format allows links. Never write `ref_N`, `[[cite:…]]`,
internal IDs or storage paths into the quiz or the file.

## 6. Check before presenting

- [ ] Every question has four distinct options and exactly one correct one,
      and its answer and explanation agree with its source passage.
- [ ] The answer key numbers match the questions; correct letters are spread
      across A–D.
- [ ] The language is the sources' language throughout.
- [ ] Files: verified with the format skill's verify script and looked at,
      then presented with `export_sandbox_file`.

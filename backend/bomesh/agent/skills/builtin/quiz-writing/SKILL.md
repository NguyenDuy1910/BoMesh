---
name: quiz-writing
description: Rules and procedure for writing or reviewing multiple-choice quiz questions (đề trắc nghiệm, câu hỏi ôn tập, đề thi thử) grounded only in passages retrieved from the person's documents or library, each with one correct answer, plausible distractors, a short explanation and its source, at quick-check, mock-exam or go-deeper level. Read it whenever you write quiz questions yourself, in the reply or in a Word, PDF or Excel file (together with the docx, pdf or xlsx skill, which only covers the file format), and whenever the person asks you to check, correct or improve multiple-choice questions, including ones pasted into the chat with no file. Not for a quiz to take in the app (use the create_quiz tool when it is offered; it writes and checks the questions itself), not for a report, essay or thesis (student-report), and not for a file that holds no quiz questions.
---

# Quiz writing

Read before writing or reviewing any question:

- `/skills/quiz-writing/references/question-rules.md` — the rules every question
  keeps (grounding, the one correct answer, distractors, the three levels,
  explanation, language, formulas). The app's quiz generator uses the same file.
- `/skills/quiz-writing/references/examples.md` — good and bad question pairs in
  Vietnamese and English; read it when unsure how a rule applies.

`assets/templates/` is data the app reads for its three quiz starts (count,
level, example topics); the rules file already says what each level means, so
there is no need to open it.

A quiz the person wants to take in the app is the `create_quiz` tool when it is
offered: its generator writes the questions with these rules, checks each one
in code and by solving it again. Call it instead of writing questions in the
reply.

## 1. Find the material

- Use only passages you have read in this conversation: the documents the
  person chose (`read_resource`, all of them, from beginning to end) or what
  `knowledge_search` found for the topic. A fact no passage states is never
  asked, even when you know it: the person studies this material, and an
  answer from elsewhere may contradict it.
- Nothing found for the topic: say so in one sentence and ask for a document;
  write no question.
- Note the parts of the material (chapters, sections): they become the topics.
- Settle what was asked: number of questions, level (quick check, mock exam,
  go deeper; else the balanced mock-exam level), focus, language.

## 2. Write the questions

Follow the rules file. Keep beside each question the passage it rests on: the
document `title` and its `location` / `page`. When the material supports fewer
questions than asked, write fewer and say in one sentence why (what the
material does not cover). Then solve every question again without looking at
your key; a question whose second answer differs, or that two options answer,
is fixed or dropped.

## 3. Review questions someone wrote

Check each question against the rules file and its source. For each one that
breaks a rule, name the rule in a few words and give the fixed question; keep
the author's wording wherever it is fine. A key that the source contradicts is
always reported, with the passage.

## 4. Lay out the quiz

Questions first, grouped by topic, then the answer key, never the answer next
to its question:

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

Translate the headings with the quiz ("Câu hỏi" / "Đáp án" in Vietnamese).

## 5. Producing a file

Use the format skill too (`/skills/docx/SKILL.md`, `/skills/pdf/SKILL.md`,
`/skills/xlsx/SKILL.md`) and follow its checklist:

- Word / PDF: the questions on the first pages, the answer key after a page
  break, so the paper prints without the answers. Options as an indented A–D
  list, not a table.
- Excel: one row per question: topic, question, options A–D in four columns,
  answer letter, explanation, source.

## 6. Sources and citations

Read `~/sources.json` (`{"sources": [{"id", "title", "file_name",
"collection", "location", "page", "url"}]}`) and name each question's source by
its human-readable `title` (with `location` / `page` when set), linked to its
`url` where the format allows links. Never write `ref_N`, `[[cite:…]]`,
internal IDs or storage paths into the quiz or the file.

## 7. Check before presenting

- [ ] Every question rests on a passage you read and names its source.
- [ ] Four different options, one correct; no "all of the above" / "cả A và B";
      no explanation names an option by letter or position.
- [ ] The answer key numbers match the questions; correct letters spread over A–D.
- [ ] One language throughout, the one the rules file says.
- [ ] Fewer questions than asked: the reply says why.
- [ ] Files: verified with the format skill's verify script and looked at,
      then presented with `export_sandbox_file`.

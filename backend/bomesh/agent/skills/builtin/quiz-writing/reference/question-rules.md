# Rules for quiz questions

Every question is single-choice: one question, exactly four options, exactly
one correct option.

## Grounding

- Ground each question in one source passage: the passage states the fact the
  correct option names. Never ask about something no passage supports, and
  never add facts from general knowledge.
- A topic without documents is the one exception: the request names a topic
  and no document was chosen. Ground a question in a passage found for it when
  the passage is about the topic and states the fact; for every other fact
  write from well-established knowledge of the topic, at the level the request
  implies (school year, course), and give no passage. Never attach a passage
  that does not state the fact, and never ask what specialists dispute.
- Ask about what matters in the material — rules, definitions, figures,
  causes, steps, conditions — never about page numbers, file names, headings
  or formatting.
- Cover the material evenly, early and late passages alike; no two questions
  test the same fact, and no question's wording gives away another's answer.
- When fewer good questions exist than were asked for, write fewer. Never pad
  with weak or invented questions.
- Without a requested number, write as many as the material supports: one
  question per fact worth testing, at least five when the material holds
  them, and never more than fifteen. A number the request names in its own
  words ("20 câu", "twenty questions") is a requested number.

## The correct answer

- Exactly one option is defensibly correct by the passage; a reader who knows
  the passage picks it without guessing what the writer meant.
- Solve the question yourself before writing its options: a calculation is
  worked through, and the correct option is the result, not a guess. Every
  question is solved again by an independent check and dropped when the two
  answers differ.
- Vary the position of the correct option across the quiz.

## Distractors

- The three wrong options are plausible to someone who has not learned the
  material: real terms, neighbouring figures, common confusions — never
  absurd or joke answers.
- All four options have a similar length, grammar and level of detail, so the
  form never gives the answer away.
- Never use "all of the above", "none of the above" or "both A and B".
- No trick negatives: avoid NOT / EXCEPT questions and double negatives. When
  a negative is unavoidable, write it in capitals (NOT, KHÔNG).

## Difficulty

- Easy: recall of a fact the passage states directly.
- Balanced: mostly understanding — the fact in other words, which rule
  applies to a simple case — with a few recall questions.
- Hard: applying or combining — a short scenario, a comparison of two
  conditions, a consequence of a figure — still answerable from the passages.
- The whole quiz is at the requested level: an Easy quiz has no scenario
  question, a Hard quiz no bare recall.
- Without a requested difficulty, write Balanced.

## Explanation and topic

- The explanation says why the correct option is right, in terms of the
  passage: one sentence, three at most. For a calculation it gives the steps
  that lead to the result. It names no option letter and no passage number.
- The topic is a short name (two to five words) of the part of the material
  the question belongs to. It never starts with a number.
- Topics group questions into the parts of the paper, so a quiz has few of
  them: one for five questions or fewer, two to four for more. Every topic
  covers at least two questions, and all questions of a topic carry exactly
  the same topic text.

## Language

- Write questions, options, explanations and topics in the language of the
  source passages (Vietnamese sources give Vietnamese questions), unless the
  request names another language. Keep terms as the sources spell them.

## Formulas

- Write a formula as LaTeX between single dollar signs: `$x^2 + 2x + 1 = 0$`,
  `$\frac{a}{b}$`, `$H_2SO_4$`. Units and plain numbers stay ordinary text.
  Never use display math, images or Unicode look-alikes for a formula.

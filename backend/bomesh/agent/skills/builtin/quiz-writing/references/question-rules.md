# Rules for quiz questions

Every question is single-choice: one question, exactly four options, exactly
one correct option. The app's quiz generator checks the rules marked
*(checked)* in code on every question it writes; a question that breaks one is
written again, at most twice, then dropped. When you write questions yourself,
check them the same way before presenting them.

## Grounding

- Ground each question in one passage of the material you were given: the
  documents chosen, or the passages a library search found for the topic. The
  passage states the fact the correct option names, and the question names
  that passage. *(checked: the passage is one given for this quiz)*
- Never ask from general knowledge, also not for a topic without documents:
  a fact no passage states is not asked. Why: the person studies this
  material, and an answer from elsewhere may contradict their course.
- Ask about what matters in the material (rules, definitions, figures,
  causes, steps, conditions), never about page numbers, file names, headings
  or formatting.
- Cover the material evenly, early and late passages alike; no two questions
  test the same fact, and no question's wording gives away another's answer.
- When the material supports fewer good questions than asked, write fewer and
  never pad with weak or invented ones; the quiz says why there are fewer
  (which part of the request the material does not cover).
- Without a requested number, write as many as the material supports: one
  question per fact worth testing, at least five when the material holds
  them, and never more than fifteen. A number the request names in its own
  words ("20 câu", "twenty questions") is a requested number.

## The correct answer

- Exactly one option is defensibly correct by the passage; a reader who knows
  the passage picks it without guessing what the writer meant. *(checked:
  exactly one answer, and an independent solve with only the passage must pick
  it)*
- Solve the question yourself before writing its options: a calculation is
  worked through, and the correct option is its result, not a guess.
- Nothing but knowledge gives the answer away: the correct option is not the
  longest or the most detailed, not the only one that fits the grammar of the
  question, and does not repeat the question's words. *(a much longer correct
  option is logged)*

## Distractors

- The three wrong options are plausible to someone who has not learned the
  material: real terms of the same material, neighbouring figures, common
  confusions; never absurd or joke answers.
- All four options are of the same type (all dates, all terms, all causes) and
  of similar length, grammar and detail. Why: the student should choose by
  knowing the material, not by the shape of the options.
- The four options are four different answers, not one answer said twice.
  *(checked: no two options are equal once spacing and letter case are
  ignored)*
- Never "all of the above", "none of the above", "both A and B", nor "tất cả
  các đáp án trên", "không có đáp án nào đúng", "cả A và B". Why: the options
  are shuffled before the quiz is shown, so "above" and letters point at the
  wrong options; every option must be an answer on its own. *(checked)*
- No trick negatives: avoid NOT / EXCEPT questions and double negatives. When
  a negative is unavoidable, write it in capitals (NOT, KHÔNG).

## Levels

The three starts the app offers set the level; a request names a level with
`Difficulty: easy | balanced | hard`. Without one, write Balanced.

| Start | Level | Purpose | Thinking asked | Mix | Explanation |
|---|---|---|---|---|---|
| Quick check (5 questions) | Easy | See in minutes whether the main points stuck | Recall of a fact a passage states directly | Only recall; no scenario | One sentence: the fact, as the passage states it |
| Mock exam (15 questions, 30 minutes) | Balanced | Rehearse a real test | Understanding: the fact in other words, which rule applies to a simple case | Mostly understanding, about a quarter recall | One or two sentences: why the answer is right |
| Go deeper (10 questions) | Hard | Stretch material already understood | Applying or combining: a short scenario, two conditions compared, the consequence of a figure | Only application; no bare recall | Two or three sentences: the reasoning, and why the tempting wrong answer fails |

- Every level stays answerable from the passages: Hard means more thinking,
  never facts the material lacks.
- A question of the opposite level (a scenario in an Easy quiz, bare recall in
  a Hard one) is kept but placed last, so it is the first cut when the quiz
  has more than asked.

## Explanation and topic

- The explanation says why the correct option is right, in terms of the
  passage: one sentence, three at most (see the level). For a calculation it
  gives the steps that lead to the result.
- It never names an option by its letter or position ("đáp án B", "phương án
  thứ hai", "option C", "the last answer"): the options are shuffled, so say
  what the option states. It names no passage number either. *(checked)*
- The topic is a short name (two to five words) of the part of the material
  the question belongs to. It never starts with a number.
- Topics group questions into the parts of the paper, so a quiz has few of
  them: one for five questions or fewer, two to four for more. Every topic
  covers at least two questions, and all questions of a topic carry exactly
  the same topic text.

## Language

- Write questions, options, explanations and topics in the language the
  request asks for; otherwise in the language the person writes the request
  in (a Vietnamese request gives a Vietnamese quiz, also from English
  documents); when the request shows none, in the language of the passages.
- Keep technical terms as the sources spell them, with the original term in
  brackets the first time when you translate one ("phụ thuộc bắc cầu
  (transitive dependency)"); names, code, units and formulas stay unchanged.
- One language per quiz: no question mixes two except for those terms.

## Formulas

- Write a formula as LaTeX between single dollar signs: `$x^2 + 2x + 1 = 0$`,
  `$\frac{a}{b}$`, `$H_2SO_4$`. Units and plain numbers stay ordinary text.
  Never use display math, images or Unicode look-alikes for a formula.

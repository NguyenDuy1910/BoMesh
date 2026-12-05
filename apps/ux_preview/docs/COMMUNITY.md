# Community: the Learning template

**Admin provides knowledge. AI organizes the learning experience. Members learn, practise and contribute.**

A community is built on a *template*: the template fixes the page, its sections and the interaction model; the
community's documents supply the content. This iteration has one template, **Learning** (`COMMUNITY_TEMPLATES` in
`scripts/core/workspace.js`). It is not an LMS: nobody designs a course, writes exercises or arranges a page. Screen
details: [SCREEN_INVENTORY.md](SCREEN_INVENTORY.md), [PAGE_AUDIT.md](PAGE_AUDIT.md).

Code: `scripts/features/space-learning.js` (home, unit, practice, review, contributions, the assistant inside a unit),
`space-learning-setup.js` (organizing, setup, adding documents, knowledge updates, adjusting units), `spaces.js` (create,
the room and its menu), `space-discussions.js` (Discussion; solution and correction posts), `space-assistant.js` (the
pane), `space-knowledge.js` (Documents). Seeds: `scripts/data/communities.js` (all community content is illustrative mock
data; the prototype bar says so on those pages).

## 1. Research and what it changed

Interaction research (help centres and official blogs, Dec 2026): NotebookLM, Khan Academy (+ Khanmigo), Brilliant (Koji),
Quizlet, Duolingo, Anki.

| Question | What the products do | What we took | What we rejected |
| --- | --- | --- | --- |
| Where do I start? | Khan: Course → Unit with "continue"; NotebookLM / Koji / Quizlet: start from the learner's own material | **One** recommendation with a one-line reason; the full list stays one glance below | Placement tests; a dashboard of options |
| How is content disclosed? | Brilliant: one manageable idea at a time, a question early; NotebookLM: generates on request | Unit = key ideas → examples → sources; one question at a time; more practice on request | Generating every artifact up front |
| Understanding → practice? | NotebookLM quiz Hint and Explain with citations; Brilliant: feedback while reasoning is fresh | Attempt first; Hint on request; Check → why + the key idea to reread | Answers shown with the question |
| How does AI reduce effort? | NotebookLM study guides from sources; Quizlet AI sets | AI organizes units from the documents (syllabus order when one exists) and writes practice only when asked | Uncited AI sets that blur exam material and generated material |
| Staying useful without overwhelm | Khan levels move only on correct answers; Duolingo Mistakes is optional; Anki honest self-grading | Completion ≠ understanding: "Explored", "Practised", "Worth revisiting", never "Mastered"; review built from the member's own misses, offered not owed | Mastery %, streaks, XP, leaderboards, daily due counts |
| Shared value | Quizlet public sets (no link to sources); Stack Overflow accepted answers | Contributions attach to a unit, a question or a key idea; trust shown only when it happened (confirmed, answered) | Likes, followers, chronological feeds |

Sources: [NotebookLM study tools](https://support.google.com/notebooklm/answer/16958963?hl=en),
[NotebookLM student features](https://blog.google/technology/google-labs/notebooklm-student-features/),
[Khan mastery levels](https://support.khanacademy.org/hc/en-us/articles/5548760867853--How-do-Khan-Academy-s-Mastery-levels-work),
[Khanmigo tutoring](https://blog.khanacademy.org/how-we-built-ai-tutoring-tools),
[Brilliant: how Koji works](https://brilliant.org/help/features/how-does-koji-work/),
[Quizlet Learn](https://help.quizlet.com/hc/en-us/articles/360030986971-Studying-with-Learn),
[Duolingo Practice Hub](https://blog.duolingo.com/guide-to-duolingo-practice-hub),
[Anki studying](https://docs.ankiweb.net/studying.html).

## 2. The admin's part — and nothing else

Create (Spaces → Create space) is three short steps:

| Step | The admin gives |
| --- | --- |
| About | The template (Learning, the only one), a name, one sentence of purpose (the assistant keeps to it) |
| Documents | Upload files, and/or choose documents from Knowledge (search, filter by collection, select all shown). Optional: *Skip for now* |
| Who can join | Open · Approval · Invite only. Joining never opens a document someone can't already read |

No chapters, objectives, paths, exercises, assessments, AI workflows or layouts. Later, the space's menu has *Add
documents* (the same upload / choose dialog) and the Learning content menu has *Adjust units* and *Mark as reviewed* —
both optional.

## 3. AI community setup

```mermaid
stateDiagram-v2
  [*] --> Waiting: created without documents
  [*] --> Reading: created with documents
  Waiting --> Reading: Add documents
  Reading --> Understanding
  Understanding --> Organizing
  Organizing --> Preparing
  Preparing --> Ready
  Preparing --> PartiallyReady: some files unreadable
  Preparing --> NotEnough: fewer than two usable documents
  NotEnough --> Reading: Add documents
  Ready --> Updating: Add documents
  PartiallyReady --> Updating: Add documents
  Updating --> Ready: additions applied, decisions pending
```

| Phase | What the admin sees (no percentages, no coverage claims) |
| --- | --- |
| A · Reading the documents | Each file: Reading → Read / Couldn't read (reason) |
| A · Understanding the knowledge | Findings as they are found: the structure it will follow (a syllabus or study guide), practice available (past exams, answer keys, exercise sets), gaps (a chapter with no exercises), conflicts and outdated material, files with nothing to learn from |
| B · Organizing learning units | Unit titles appear, each "from n documents". Units draw on several documents; one document can serve several units. A syllabus or study guide sets the order; otherwise units are grouped by the workspace's classification and labelled *Organized by AI* |
| C · Preparing the learning space | A starting point, the sources behind every unit, practice where the documents have it. Only key ideas and the documents' own exercises are prepared; extra practice is generated on demand and kept for everyone |
| D · Outcome | **Ready** (a dismissible note: n units from n documents, following …; nothing to review). **Partially ready** (which files were left out and why; *Replace file*). **Not enough to organize** (what was found, what helps; no invented units). Members only ever see "This community is being prepared" |
| E · Knowledge update | New documents are checked against the units: *More practice* and *Enriched* apply at once and are marked "New"/"Updated" for members; *New subject* (a proposed unit) and *Conflict* (newer text vs a key idea) wait for the admin (*Add unit · Not now*, *Use the newer document · Keep current*); *Not used for learning* stays in Documents. Unit ids never change, so progress and contributions stay attached |

Prototype: there is no model. Setup reuses the units another community already organized from the same documents
(filtered to them), else builds them from the classification; update outcomes for the sample files are prepared in
`D.learningSamples`. The page says nothing about how it was simulated.

## 4. Information architecture

Room sidebar, the same for every community: **Learning · Documents · Discussion** (office staff also get their request
queue). Members, invite link, Add documents, settings, the member's other communities and Leave are in the space's menu
(its name in the sidebar). Quizzes, flashcards, plans and AI tools are not destinations: practice lives in a unit, the
assistant is a pane opened from where you are.

## 5. Learning (the home page)

```text
┌ Ôn thi Toán rời rạc – UTE ─ purpose · Learning community · 128 members · Run by Vy           [Join] ┐
│ [admin only] Ready / Knowledge update (decisions) ─────────────────────────────────────────────── │
│ Continue learning                                                                                  │
│ ┌ LOOK AGAIN · UNIT 1 ─ Logic và chứng minh ─ 1 question didn't go well…   [See what to revisit →] ┐│
│ Learning content                                       You've opened 2 of 6   ⋯ (admin)           │
│ ✦ Organized by AI, following Đề cương học phần MATH1301 · Reviewed by Vy · Updated …               │
│ ① Logic và chứng minh  summary · 3 sources · 6 practice questions · ~4 h       Worth revisiting   │
│ ② Tập hợp, ánh xạ và quan hệ  …                                                  Explored         │
│ ▸ What the assistant found in the documents                                                         │
│ Learn together                                                                                     │
│   Solution · Khoa · Đại số Boole · Confirmed by Vy                                                 │
│   … (3 at most) · All discussion                                                                   │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Continue learning** — one card, one primary action. Order: the unit the member was in, if read but not practised →
  the unit with answers that didn't go well → the next unit not started → the unit practised longest ago. A new member
  or someone looking in gets the first unit, "no placement test: skip ahead whenever you like".
- **Learning content** — the units in order, each with what it teaches, how many sources and questions, and the member's
  own state (*Explored · Practised · Worth revisiting*; nothing when not started), plus *New* / *Updated* since they last
  opened it. Provenance is one quiet line. *What the assistant found* (findings) is collapsed.
- **Learn together** — at most three contributions, ranked by value (confirmed, answered, discussed), never by recency
  or likes. With none: "Nothing shared yet…" — nothing is fabricated.

## 6. A unit: Understand → Practice → Review

`/space/:id?unit=…&step=understand|practice|review&q=n` — a focused page with a three-step switch.

| Step | Content | One next action |
| --- | --- | --- |
| Understand | **With a lesson** (prototype: *Logic và chứng minh*): the unit's concepts in order, one open at a time. Each concept: why it matters → *From the documents* (the passage verbatim, opens at its page) → *The assistant explains, from the passage above* + *Explain it more simply* on request + *Still unclear? Ask the assistant* + *Suggest a correction* → a worked example from the documents opened step by step, each step preceded by *Think first: …* → *Common mistake* → *Quick check* (written by the assistant from the passage; *Skip, I know this*) → *Next: {concept}*. Collapsed rows say *You are here · Quick check correct · Worth another look · Skipped*. Once every concept is reached: *Summary of this unit* (the key ideas, cited); other examples and the unit's documents are one click away. **Without a lesson**: key ideas, each cited; worked examples from the sources; sources in reading order. Both: *Background — not from this community's documents* (collapsed) where the unit has it; From the community (≤ 3) + *Ask the group* | Practise · n questions (primary once the lesson is done; records "read", never "understood") |
| Practice | Question dots; one card: origin (*From the documents — Đề cuối kỳ 2025 · câu 2* or *AI-generated practice — based on …, p. 17*), the question, an answer area (choice, short answer, or working + *Show the solution* for open items), *Hint*, *Ask about this question*. After answering: Correct / Not quite + why + *Reread key idea n*; open items: solution + *Got it · Partly · Missed it*. *Share your solution*, member solutions. Once every question has been tried, *Want more practice?* writes 2 AI questions once, for everyone. "Questions from the documents show what was asked before, not what will be asked next." | Next question / See your review |
| Review | What you did (opened/read, answered n of m, checked answers x of y correct, self-checked, hints used) — "a record of what you did, not a measure of what you know"; *Look at again* (each miss with why, reread link, Try again); *More practice* once nothing is left | Try n questions again / Practise n more / Continue to unit n+1 |

Evidence model: checked answers (choice, short), self-checks (open) and the lesson's quick checks are recorded separately;
the latest try counts and tries are counted; hints are remembered. A wrong quick check appears in *Look at again* and
points back to its concept; practice explanations do the same in units with a lesson. Progress is private and never
aggregated.

Why a lesson, not a summary: key ideas alone help someone who already knows the topic remember it; they don't teach it,
and the real learning moves back into the PDFs. A lesson keeps the document as the authority (its words come first), lets
the assistant explain without replacing it, and makes the member try (*Think first*, quick check) before reading on —
worked examples faded step by step and retrieval right after reading are among the best-supported study techniques.

### What the assistant can actually produce from documents

All lesson, practice and example text in the preview is hand-authored mock content; the preview shows the intended
result, not measured model quality. With the production pipeline (parsing with structure, chunks with page citations,
classification):

| Output | Reliability | Consequence for the design |
| --- | --- | --- |
| Order from a syllabus or study guide; document types (lecture, exam, exercise set) | High | Used directly |
| Units grouped from several documents, each idea cited | Good | Labelled *Organized by AI*; review optional |
| Source passages for each concept (retrieval) | Good | Shown verbatim first, so a wrong explanation can be caught against them |
| Explanations and *more simply* rephrasings of a passage | Good, occasional nuance errors | Labelled as the assistant's, always next to the passage; *Suggest a correction* |
| Exercises extracted from exams and exercise books | Good for text PDFs; weak for scans and formulas | Unreadable files are reported at setup, never guessed |
| Splitting a document's worked solution into steps | Good | Labelled: the solution follows the document |
| New solutions and new questions, especially in mathematics | **Not reliable without verification** | Prefer the documents' own exercises and answer keys; AI items are labelled, generated on request, and in production should pass a check (a computation check where possible, or organiser review) before they are shown as correct |
| Gaps, conflicts, outdated content | Medium: explicit contradictions only | Reported as findings for the admin, never acted on silently |

## 7. The assistant in a learning context

The pane (*Ask about this unit*, *Ask about this question*, the top-row *Assistant*) knows the community, its purpose, its
readable documents and the unit under it (shown as a context line). In a unit: starters (*Explain the key ideas simply ·
Walk me through an example from the sources · What do people often get wrong here? · Where is this used outside the
course?*). Answers cite the unit's passages. On a practice question it gives the hint and the idea it rests on, never the
answer. With no worked example in the sources it says so instead of inventing one. Background knowledge is labelled
*Background — not from this community's documents* and can't be shared as a sourced answer. Nothing found: "I won't
answer it as if it came from them" + *Ask the group*.

## 8. Contributions

| From | What | Where it shows | Label |
| --- | --- | --- | --- |
| Assistant answer | *Share with the community* (title, note, preview of what members see) | The unit's *From the community*, Learn together, Discussion | Made with the assistant; *Confirmed by …* only after someone compared it with the sources |
| A practice question | *Share your solution* | Under that question (*n member solutions*), Discussion | Solution, member name |
| A key idea | *Suggest a correction* (+ the source that backs it) | On the key idea (*1 suggested correction*), Discussion | Suggested correction · Not reviewed yet |
| A unit | *Ask the group* / *Share a note about this unit* | The unit, Discussion | Question / Note |
| Documents tab | *Contribute* (members; reviewed before published) | Documents; joins a unit on the next update | Added by … |

Private conversations, attempts, results and mistakes are never published. Source material, AI-generated content, member
contributions and human review are always told apart; approval labels appear only when approval happened.

## 9. Lifecycle (one template, five states)

| State | Journey (prototype bar → Journeys) |
| --- | --- |
| 1 · New, no documents | UTE · Lecturer · *Learning state 1* — admin: "Add the documents members will learn from"; members: being prepared |
| 2 · Setup in progress | *Learning state 2* — four phases, one scan unreadable → Partially ready |
| 3 · Ready, no activity | *Learning state 3* — Start here, units, "Nothing shared yet" |
| 4 · Active | UTE · Student · *Learning state 4* — Continue / Look again, states per unit, Learn together |
| 5 · Knowledge updated | UTE · Admin · *Learning E* — add 5 documents → applied, decisions, not used; then Student sees New/Updated with progress intact |

Scenarios: A create (Lecturer), B new member (New student) and contextual question (Student), C practise and review, D
share an explanation or a chat answer, E knowledge evolves (UTE Admin; Finx Lead for AWS), F switch to the AWS study group
(Finx Engineer). *Setup when the documents aren't enough* shows the insufficient state.

## 10. One template, two subjects

| | Ôn thi Toán rời rạc – UTE | AWS Solutions Architect – Associate study group (Finx) |
| --- | --- | --- |
| Order follows | The course syllabus (6 chapters) | The exam guide's domains |
| Practice from documents | Past exams (paper · question), the exercise book | Authorized practice question sets |
| Practice types | Proofs (self-checked), short answers, a few choices | Scenario multiple choice |
| Background | Where shortest paths are used outside the course | General AWS context the guides don't cover |
| Updates | New midterm (practice), supplementary lecture (new unit), updated syllabus (conflict), exam timetable (not used) | Practice set 3, reference architecture v2, IAM 2026 revision (conflict), hybrid connectivity (new unit), offsite agenda (not used) |

Nothing in the template knows about chapters, exams, CLOs or certifications; those words only appear in the content.

## 11. Design decisions

| Decision | Why | Trade-off |
| --- | --- | --- |
| Three sections on the home page, one card | Answers "what should I learn / how / what's left" in one glance | Stats and the full findings are one click away |
| Recommendation from actual activity only | Honest for a new member; no proficiency guess | No adaptive placement |
| Completion ≠ understanding; no mastery | Khan's lesson: only answers are evidence | Members see records, not scores |
| Attempt before answer; hint on request; AI guides | Learning, not answer lookup (Khanmigo, Koji) | Slower for someone who only wants the answer |
| AI organizes, admin may adjust, review optional | The admin seeds, never designs | An unreviewed structure can be wrong; every idea cites its passage |
| Lazy generation, shared once | Cost and noise: most artifacts are never used | First request waits ~1 s |
| Incremental updates; decisions only for structure and conflicts | Members' progress and contributions stay valid | A conflict waits until the admin acts |
| Contributions attach to unit / question / key idea | Shared value lands where the next member learns | Discussion still lists everything |
| Learning · Documents · Discussion; Members in the menu | Three destinations match the three jobs | Members is one click deeper |

## 12. Trust and permissions

- Joining never grants access. A unit shows only sources, ideas, examples and questions from documents the member can
  open; a unit left with none isn't shown. Units the organisers hid are visible only to them.
- Progress, attempts and self-checks are the member's own; nobody else sees them.
- Shared answers citing a document a reader can't open are withheld for that reader; answers citing private files can't
  be shared.
- The assistant answers only from documents the member can open; its conversations are private.

## 13. Production integration

| Preview | Reuse | Needed (contract first: `openapi.yaml`, `api_design.md`, then `design.dbml`) |
| --- | --- | --- |
| Template, purpose | Space (`displayName`, `description`, `joinPolicy`) | `template` (`LEARNING`) and `purpose` on Space |
| Upload / choose documents | Space materials; uploads as contributions to the space's collection; Knowledge items | Nothing new: CreateMaterial for chosen items, contribution + publish for uploads |
| Reading / understanding | Ingestion runs (parse, chunk, metadata, classification, value assessment) — always an explicit run; indexing only after publishing | A setup Operation that waits for the runs of the materials and reports per-item outcome |
| Learning units | Artifact (`audience: SPACE`, `sourceItems`, revisions, ReviseArtifact, withholding per reader) | Artifact `kind: LEARNING_STRUCTURE`: `basis`, `findings[]`, `units[] {id, title, summary, concepts, sources[] {item, pages}, points[] {text, citation}, examples[], practice[]}`; a knowledge update is a new revision with a `changeSummary`; pending structure changes and conflicts are fields the admin resolves (`:applyChange`) |
| Practice on demand | Artifact `kind: QUIZ` | Generated per unit with `audience: SPACE`, reused; source items keep `citation`, AI items `basis` |
| Assistant in a unit | Conversation loop with retrieval scoped to the space's readable materials | Conversation `context {space, unit, practiceItem}`; a tutoring instruction (hint before answer, cite, label background) in the loop, not a separate agent runtime |
| Progress | — | Member-owned, private `…/spaces/{space}/members/{member}/learningProgress` (attempt records); justify in `database_architecture.md` before adding a table |
| Contributions | Announcements | `…/spaces/{space}/posts` with `kind` (`QUESTION`, `NOTE`, `ANSWER`, `SOLUTION`, `CORRECTION`), `unit`, `practiceItem`, `point`, `citations`, `confirmations[]` |

`apps/web` is unchanged until this preview is approved.

# Community (Spaces): documents in, a path out

**Admin seeds the knowledge. AI and members grow the community.** A space (*Cộng đồng*) has one main component: the
**path** (*Lộ trình*) the assistant builds from the documents the admin added — stages in order, what to read in each, the
key points and review questions. The space's home page *is* that path. Every community, whether a course, a research group
or a community of practice, gets the same page, the same navigation and the same component; only the content differs.
Screen details: [SCREEN_INVENTORY.md](SCREEN_INVENTORY.md), [PAGE_AUDIT.md](PAGE_AUDIT.md).

Code: `scripts/features/space-path.js` (the home page, the path, a stage, review, progress, building),
`spaces.js` (list, create, join, the room: sidebar and sections, members, settings), `space-knowledge.js` (Documents,
document panel, capabilities), `space-discussions.js` (Discussions, saving an answer), `space-assistant.js` (the assistant
pane); `CAPABILITIES` in `scripts/core/workspace.js`; the room hooks `S.room` / `S.aside` in `scripts/core/app.js` and
`shell.js`; seeds in `scripts/data/communities.js`. All community content is fictional mock data.

## 1. What the admin gives — and nothing else

| The admin provides | What it becomes |
| --- | --- |
| Name, description, purpose | The page's header |
| Initial documents (a new collection to upload into, existing collections to link) | The path: the assistant reads them and builds it |
| Who can join (Open · Approval · Invite only) | Join / Request to join; joining never opens a document someone can't already read |

The admin never designs the path, writes exercises or arranges the page. Their controls — upload, link, settings, *Rebuild
from the documents*, *Mark as reviewed* — sit in menus, secondary to learning.

## 2. The page

```text
┌ Space header ─ name · description · type · members · who runs it          [Join] (looking in) ┐
├───────────────────────────────────────────────────────────────┬─────────────────────────────┤
│ STUDY PATH                                                    │ Your progress   2 / 6 stages │
│ Six stages, from the syllabus to past papers                  │ (only you see it)            │
│ ✦ Built by the assistant from 17 documents · reviewed by Vy  │                              │
│ ✓ 1 Logic and proofs                                          │ Built from                   │
│ ✓ 2 Sets, functions and relations                             │   Lectures 6 · Past papers 4 │
│ ● 3 Combinatorics and recurrences   ← opens: key points,      │   All 17 documents           │
│      its documents, [Start this stage] · Review · 3 questions │                              │
│ ○ 4 Graphs and trees                                          │ In the community             │
│ ○ 5 Boolean algebra                                           │   3 latest posts             │
│ ○ 6 Past papers in full                                       │                              │
└───────────────────────────────────────────────────────────────┴─────────────────────────────┘
```

- **One primary action**: the current stage's *Start this stage* / *Continue* (members) or *Join* (someone looking in).
- **The path** is a numbered line; done stages turn green and fold; the current one opens with its points, documents and
  the way in. Each stage says how many documents, review questions and roughly how long.
- **The side column** is quiet: the member's own progress, what the path was built from (document types, how many members
  added), the three latest posts. Below 1024 px, or with the assistant open, it moves under the path.

A **stage** (`?stage=…`) has three views: **Learn** (key points, each cited; documents in reading order with pages and why;
*Mark as done* and the next stage), **Review** (questions, each saying where it comes from — a past paper and its question,
or *Written by the assistant*; *Show the solution*; the member's own *Got it · Not sure · Couldn't do it*) and
**Discussions** (posts about the stage's documents; *Ask the group* with them linked). *Ask about this stage* opens the
assistant on its documents.

The sidebar is the same for every community: the space's name (menu), *All spaces*, then **Path · Documents · Discussions ·
Members** (office staff also get their request queue; offices call the path *Guide*). Saved assistant answers are a kind of
post in Discussions (*Made with the assistant*), not a section of their own.

## 3. One component, three communities

| | Ôn thi Toán rời rạc – UTE (study group) | Nhóm nghiên cứu Hệ thống Thông minh (research) | Backend Engineering Guild (practice) |
| --- | --- | --- | --- |
| Name of the path | Study path | Reading path | Onboarding path |
| Built from | Syllabus, six lectures, exercise book, past papers, members' notes | Papers, the group's dataset card and experiment log | Review checklist, ADRs, talk notes, incident review template, postmortem |
| Stages | Six chapters in the syllabus's order, then past papers in full | Field of study → baseline model → on-device → education → the group's data | Reviewing a change → idempotency and retries → incidents → decisions on record |
| Review | Questions from past papers (paper, question number) and a few written by the assistant | Self-check questions on each paper's findings | Self-check on rules and incident lessons |

Spaces without a stored path get one built from the workspace's classification of their documents (one stage per topic,
the most-read documents first): any pile of documents becomes a path, and nothing in the table is a feature of one
community.

## 4. Lifecycle

| Moment | What the page shows |
| --- | --- |
| Created, no documents | *The path appears once there are documents*, with Add documents for the admin |
| Documents added | *Building the path from n documents*: reading → grouping by topic → ordering the stages → writing points and questions; then the path |
| Members learn | Each member's own progress; stages done; review marks |
| Members add | Documents members contribute join the stage they belong to ("Added by …"); a stage with none yet isn't shown; posts and saved answers appear in the side column and in a stage's Discussions |

Prototype bar → Journeys → *Community lifecycle 1–2* shows the same space on day one (the build, from the admin's 12
documents) and today (17 documents, members' notes and discussions).

## 5. Design decisions

| Decision | Why | Trade-off |
| --- | --- | --- |
| The path is the page's one component | A pile of documents is hard to use; an ordered path with what to read and how to check yourself is what members come for | Documents are one click away (Documents), not on the home page |
| The assistant builds the path; the admin can rebuild and mark it reviewed | The admin seeds, never designs; trust comes from a named person who checked it | A built path can be wrong until someone reviews it; its points and questions always cite their source |
| Review is self-assessed and private | No grading, no leaderboard; a member checks themselves against the paper's own answer key | No class-wide statistics |
| Past-paper questions say which paper and question; the final stage says "not a prediction" | Honest about what appeared before | — |
| Saved answers live in Discussions | One place for what members add; the nav stays at four items | No separate "content" gallery |
| One primary action per context | Product design rules | Secondary actions (Review, Ask about this stage) are quieter |

## 6. Research that informed it

| Product | Pattern | Taken |
| --- | --- | --- |
| NotebookLM ([Help](https://support.google.com/notebooklm/answer/16206563?hl=en)) | Sources in, generated study guides and overviews out; chat stays private | The assistant builds from the documents; private assistant pane; *Save to community* |
| Coursera / Khan Academy course pages | A numbered syllabus of modules with progress and "continue where you left off" | The stage line, the current stage opened, private progress |
| Confluence space overview ([Atlassian](https://support.atlassian.com/confluence-cloud/docs/set-up-your-space-homepage)) | Admins design each space's overview | Rejected: admins seed documents, the page is built |
| Stack Overflow ([accepted answer](https://stackoverflow.com/help/accepted-answer)) | Community trust through visible acts | Member confirmations on saved answers; the asker marks the answer |

## 7. Trust and permissions

- Joining never grants access. A stage shows only documents the member can open; its points and questions from other
  documents aren't shown to them.
- Progress and review marks are the member's own; nobody else sees them.
- Saved answers are withheld from a reader who can't open one of their sources; answers citing private files can't be saved.
- The assistant answers only from the space's documents the member can open; its conversations are private.

## 8. Integrating into BoMesh

| Preview | Contract today | Recommendation |
| --- | --- | --- |
| Purpose, join policy | Space `description`, `visibility`, join requests | Add `purpose`; a join policy `OPEN \| APPROVAL` |
| The path | — | A Work artifact of kind `PATH` with `audience: SPACE`, built by an ingestion-style run over the space's published, readable items; stages reference items (and pages), points and questions carry citations; `reviewedBy`; rebuilt on request |
| Progress | — | Per member, private: `spaces/{space}/members/{member}` gains `pathProgress { doneStages, marks }`, or a member-owned resource; never aggregated |
| Discussions, saved answers | Announcements | `…/spaces/{space}/posts` with `kind` (QUESTION, NOTE, ANNOUNCEMENT, ANSWER), `capability`, citations, `confirmations [{user, time}]` |
| Pins | Space materials | `pinned` on materials (first in Documents) |

Order: contract (`openapi.yaml`, `api_design.md`) → `design.dbml` → web client. `apps/web` is unchanged until this preview is
approved.

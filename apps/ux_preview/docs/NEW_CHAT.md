# New chat

New chat (`/chat`, `P.chats` in `features/chat.js`, top-row title "New chat") is where people ask: the second row of the sidebar's Workspace group, right under Knowledge. It is not the landing: the landing route (`landingRoute()` in `core/workspace.js`) is Knowledge › Browse (`/knowledge`, [KNOWLEDGE_HUB.md](KNOWLEDGE_HUB.md)), opened after sign-in, a workspace switch, joining a public workspace from the chooser, accepting a workspace invite, a workspace's own address (`/w/{code}`) and *Back to workspace* from the platform console. Opening BoMesh signed out lands on the first public workspace's Browse as a visitor ([PRODUCT_FLOW.md](PRODUCT_FLOW.md) › Browse first, sign in on action). Old Home links redirect to `/knowledge`; `/chats` and `/recent` redirect to `/chat`. There is no Home page.

Its one job: within a few seconds a person — above all a new one — can **ask**, with answers grounded in the documents they can read, and a newcomer knows what to do first. From the same composer they can also have the assistant **do other work with those documents** — a quiz, a study guide, a comparison, a draft (see [Jobs](#jobs-ask--quiz--study--compare--draft)).

| Page | Owns | Identity |
| --- | --- | --- |
| **Knowledge** (Browse) | The landing; searching inside documents, filtering by every scheme, previewing and reading ([KNOWLEDGE_HUB.md](KNOWLEDGE_HUB.md)) | Find & explore |
| **New chat** · conversations | Asking, with grounded answers and citations; your conversations are the sidebar's Recent list | Ask & understand |
| **Knowledge map** | The full tree of collections, folders and documents ([KNOWLEDGE_MAP.md](KNOWLEDGE_MAP.md)) | Map & navigate |
| **Your work** (Projects · My contributions) | What you organised and submitted | Organise & track |
| **Inbox** (top-row bell) · **Search** (sidebar search row, ⌘K) | What needs you · jump to anything | — |

New chat has no feeds, KPIs or admin tasks: what needs you is in the Inbox, governance is in Overview and Knowledge Studio.

```text
New chat (plain page, one centred column .chat-canvas; no hero box, no texture)
│          Bạn cần hỏi gì hôm nay?   |   Welcome, Trương Gia Bảo   (new members)
│     Câu trả lời lấy từ những tài liệu bạn được đọc, kèm nguồn.  (.chat-canvas__lead; new members: what the workspace is for)
│              [💬 Hỏi]  ☑ Bài kiểm tra   ▢ Ôn tập   ▦ So sánh   ✎ Soạn tài liệu      ← job selector (underline tabs)
│        ╭──────────────────────────────────────────────────────────────────╮  #chat-ask
│        │ Hôm nay bạn cần tìm gì cho việc học, giảng dạy hay thủ tục?      │   ← primary action (the one composer)
│        │ 📎  ◫ All of Trường Đại học UTE ▾                           (↑) │
│        ╰──────────────────────────────────────────────────────────────────╯
│    [💬 Tra quy chế] [💬 Ôn tập] [☑ Tự kiểm tra với Đề thi…] [▢ Ôn tập Chương 5…]   (starters · one idea per job)
├── Getting started (new members, .onb-start) ─ 0 of 3 done · Take the tour ░░░  ×
│     ① Ask your first question [Ask] │ ② Open a document [Browse] │ ③ Save one you'll need again [Find one]
├── Ask about what you just read  [▤ doc] [▤ doc] [▤ doc]   (one-click context chips)
└── Answers that rely on changed documents  (conversations to update)
```

## Design references

| Reference | What New chat takes from it |
| --- | --- |
| ChatGPT, Claude, Gemini (prompt-starter pattern, [AI UX Playground](https://aiuxplayground.com/pattern/prompt-starters)) | One large rounded composer on a plain page; 3–4 short starter labels, not prefilled sentences; a tap fills the composer and nothing is sent by itself; starters follow the person's role. |
| Glean ([docs](https://docs.glean.com/administration/management/appearance/home-page)) | Its New-hire collection is visible only under 90 days' tenure — Getting started follows the same idea (30 days). |

So: no hero box, background image or texture; the composer is the focal point.

## UX review (PRODUCT_DESIGN_RULES.md)

- **Primary intent:** a member opening New chat wants an answer — or, increasingly, wants the assistant to *do* something with documents they already have (practise from an exam paper, get the gist of a chapter, put two policies side by side, start a notice). A new member first needs to know what to do first.
- **Shortest journey:** Ask — type a question → the answer, with sources, in the conversation (`/chat/:id`): one step, unchanged. Practise on a document you just read — *Practice* → the document under *Use what you just read* → *Create 10 questions*: three actions (two from the idea *Practise with {document}* under Ask's composer).
- **One primary action per screen:** the composer's own (↑ in Ask; *Create 10 questions*, *Create study guide*, *Build comparison*, *Write draft* in a job). Starters and ideas only fill the box or open a job; every other action is a chip, a tab or a quiet link.
- **Removed or kept quiet:** a space's workflow pills under the composer (they duplicated the job selector and sent people to a separate Work › New stepper); in a job, the starters, *Ask about what you just read*, Getting started and the conversations to update give way — the job's own *Recently read* row replaces the context chips, and nothing else competes with the composer.
- **No duplication:** New chat doesn't list or filter documents (Knowledge does), shows no inbox items (the bell does) and no admin metrics (Overview does). A job's result lives in Work; New chat only sets it up.

### Removed with Home

Home used to be the landing page, with its own copy of New chat's composer. It was dropped so each remaining section has one owner. The landing is now Knowledge › Browse, whose *Explore by* topic index already covered Home's domain cards; New chat is one sidebar row below it.

| Removed | Why |
| --- | --- |
| The Home page itself | Its composer was New chat's (same component, same draft) and its domain cards were Browse's topic index; two doors for each. |
| Greeting by time of day | The assistant's welcome line (Assistant settings) is the title; new members still get *Welcome, {name}*. |
| *Picked for you* (document recommendations) | Browse's Recently updated and Knowledge cover finding documents; New chat stays focused on asking. |
| *Explore by domain* (domain cards) | The taxonomy lives only in Knowledge › Browse, whose *Explore by* lenses cover every scheme; Home duplicated the first scheme. |
| *Jump back in* | Covered by *Ask about what you just read* and the sidebar's Recent list. |

Earlier, the Knowledge Atlas moved from the landing page to Knowledge › Map: it answered "how is it organised" before "what can I do".

## Sections

### Title and composer
- No box: the title sits on the page, generous space above it. It is the assistant's welcome line (Assistant settings). For a new member it reads *Welcome, {name}*, with one lead line on what the workspace is for (*This is where {workspace} keeps its knowledge. Ask anything to get started.*). People have no separate given name, and which word of a name is the given one depends on its order, so names are never shortened.
- **Composer** (`#chat-ask`): the product's one composer component (chat.js `composerHtml`, large) and the draft every new conversation starts from (`composer('home')`, an internal key kept from Home): attach, *Search in* (all, a space, or specific collections; the placeholder follows it), Enter or ↑ starts the conversation and opens it (`/chat/:id`, listed first in the sidebar's Recent). Files dropped on the canvas attach to the question.
- **Asking about one document** lands here: *Ask about this document* (preview, ⋯ menus) and the Reader's *Ask* open New chat with that document attached as a knowledge chip in the composer and the cursor in it (`chat-ask` `data-doc`; web `/chat?doc=<id>`); the Reader's *Ask* on a selected passage sends *Explain this passage: “…”* at once with the document attached (web `&q=…&send=1`). There is no second chat beside the document.
- **Suggestions** (chat.js `suggestions`): up to four short labels. First the assistant's starters for the caller's group, else their role, else the workspace's (`X.assistantStarters`, Assistant settings), with Ask's icon; the question shows on hover. A starter fills the box and focuses it; it never sends by itself. Then, from what you just read, at most one idea per other job (`X.chatModes.ideas`): *Practise with {document}* for a document classified as an exam or exercise, *Study guide for {document}* for a lecture or syllabus (matched on the labels of the document's concepts, the capabilities' signals in `core/workspace.js`), each with its job's icon. An idea opens its job with that document chosen.

### Getting started
Rendered by `features/onboarding.js` (styles `styles/pages/onboarding.css`, prefix `onb-`) as `.onb-start`. Shown to members in their first 30 days (`member.joined`) until all steps are done or they hide it. Its three steps are completed by doing them for real; every open step has one button, all in the same quiet style (a done step shows a check and no button):
1. *Ask your first question*: done once they own a conversation with a message. *Ask* focuses the composer.
2. *Open a document*: done once they open any document in the Reader. *Browse* opens Knowledge.
3. *Save one you'll need again*: done once they have a saved item. *Find one* opens Knowledge, and a toast says where Save is (*Select the bookmark on a document to save it.*).

Progress shows as "n of 3 done" with a bar (empty at 0, never a dot), followed by a quiet *Take the tour* link; the steps sit in one quiet card, stacked with dividers. When all three are done the card says *You're all set* with a *Hide* button; × hides it at any time. Hiding is kept per member and workspace, with Undo.

### Ask about what you just read · answers to update
Unchanged from New chat: the last three documents opened, as one-click context chips that attach the document to the next question; and the conversations whose answers rely on documents that changed since ([PRODUCT_FLOW.md](PRODUCT_FLOW.md) › Keep answers current). Each is hidden when empty.

## Trust and permissions

Starters, chips and counts come from the published, readable, shared pool (`sharedPool()`), the same visibility rule as every other listing (`item_model.md` §6). Someone who joins a public workspace is an ordinary new member: Getting started, the starters of the Member role. Starters are configured text, and New chat never shows an answer it hasn't grounded: asking always goes through AI Chat.

**Visitors.** In a public workspace, a visitor (signed out, or signed in without membership) reaches New chat from the sidebar or *Ask AI* and sees the title, the composer (*Attach* asks to sign in, then opens its menu; *Search in* picks among the collections they can see) and the starters — no Getting started, no context chips, no conversations. They can write; sending (Enter or ↑) opens *Sign in to continue* — *Sign in to ask the assistant.* *You'll join {workspace}.* (signed in: *Join {workspace} to continue* → *Join and continue*). Once signed in they join quietly and the question is sent exactly as typed and answered, with the toast *You joined {workspace}*. No model call runs before that.

## Getting started and product tour

By choice only: nothing opens by itself when someone joins or first lands, so the action a visitor signed in for runs uninterrupted.

**The tour** (chat.js; from Getting started's *Take the tour* and Help › Product tour, which opens `/chat` first). It waits until New chat has finished loading, then walks through, in order:
1. *Ask anything* — the composer (`#chat-ask`);
2. *What to do first* — Getting started (`.onb-start`);
3. *Knowledge* (`#nav-knowledge`) — browse everything by domain, work, document type and audience; a concept opens its documents;
4. *New chat* (`#nav-chat`) — come back here any time; conversations are listed under Recent;
5. *Find anything* — Search (the sidebar's search row, ⌘K; the top row's search icon on phones).

- **Modal.** The page is hidden behind a dark scrim (80 % of the darkest neutral; no blur) with a spotlight hole and ring on the step's target, and is inert while the tour runs: clicks, typing, menus, shortcuts (⌘K, ⌘⇧O, ⌘\) and scrolling (wheel, touch, Page Up/Down, arrows, Space) don't reach it — only the tour scrolls a target into view. One way out: *Skip tour* (or Escape; no ×). The card has *Step n of N* and *Back* / *Next* (*Done* on the last step).
- **Steps resolve when the card is painted**: a step whose target isn't on screen is skipped (Getting started once hidden or done, the sidebar rows on phones), so the count is always the same once New chat has loaded. If a target goes away mid-step the tour moves on to the next one on screen.
- **Follows its target.** The ring, the scrim's hole and the card follow the target when the tour scrolls it into view, the window resizes or the layout changes; between steps they glide. Focus moves to the card's *Next* only when the step changes, never on a repaint; Tab stays inside the card.
- **Placement** follows where the target is. A sidebar target (Knowledge, New chat, Search) gets the card to its right, else its left, else below or above. A main-content target gets it below, then above, then to the right, then the left — so the card never sits over the sidebar while below or above fits. Either way it never covers the target while any spot fits. Below 680 px it is a bottom sheet, with the target scrolled into the space above it (a target taller than that space is aligned to its top).
- **Ending.** *Done* closes the tour, focuses the composer and shows *You're all set. Ask your first question or open a document.*; Skip and Escape return focus where it was (else the composer).

## States and responsiveness

- **Loading**: the title and composer, then skeletons. **Empty** (no published knowledge): the composer stays (the assistant can still be asked). **Error**: Try again.
- **≤ 679 px**: starters and context chips scroll sideways; the job selector becomes one menu button naming the current job (the menu lists all five, each with what it does); Study/Compare/Draft options open as a bottom sheet, Practice's options wrap in the box, and the job's primary takes the composer's width. A practice paper drops its answer sheet into a bar at the foot of the page (time, *Answer sheet n/N*, the primary); the sheet opens from it as a bottom sheet.

## Jobs (Ask · Practice · Study · Compare · Draft)

`features/chat-modes.js` (styles `.chat-modes`, `.cm-*` in `styles/pages/chat.css`). One composer, five jobs; Ask is the conversation and is the default.

| Job (VI) | The person's job | Documents | Options (defaults first) | Primary | Result |
| --- | --- | --- | --- | --- | --- |
| Ask (Hỏi) `message` | Ask, get a cited answer | Optional | *Search in*, as before | ↑ Send | Conversation |
| Practice (Luyện tập) `check-circle` | Practise from an exam paper or lecture | 1–5 | In the box: Questions **Auto** · 5 · 10 · 15 (Auto: as many as the documents support, 5 to 15); Difficulty Easy · **Balanced** · Hard; Format **Practice** · Mock exam (Luyện tập · Thi thử); Minutes 10 · **15** · 30 (Mock exam only) | *Create practice* · *Create mock exam* (by format, never a count) | Private quiz (Work, practice-quiz workflow): cover, paper with answer sheet, graded paper |
| Study (Ôn tập) `book` | Grasp the material quickly | 1–5 | Depth Quick `zap` · **Full** `file-text`; Self-check questions `help` (on) | *Create study guide* | Study guide: summary, term cards, worked example, self-check with answers |
| Compare (So sánh) `table` | See documents side by side | 2–5 | Criteria: *Suggested* `sparkles` (the first three on; policies: Eligibility · Amount · Deadline · How to apply, papers: Method · Dataset · Result · Limitations) + *Add your own* `plus` | *Build comparison* | Evidence review: every supported cell cited |
| Draft (Soạn tài liệu) `pencil` | Get a first draft | 1–5 | Type Announcement `megaphone` · **Email** `mail` · Proposal `briefcase` · Decision `scale`; Tone (`message`) Formal · **Neutral** · Friendly; Length (`rows`) Short · **Medium** · Long | *Write draft* | Editable draft, every claim cited, in the sources' language |

**Changing job.** The title, lead line, placeholder, documents area, options and primary change; the chosen documents (Ask's attachments are the same list) and the typed text stay. The composer stays where it is — every job has a title and one lead line — and only its contents change; its height animates (200 ms, `cubic-bezier(.32,.72,0,1)`, contents fade in over 160 ms; off under reduced motion). The job lives in the address — `/chat?mode=practice&doc=a,b`: switching pushes a history entry (Back returns to the previous job), choosing documents replaces it, and opening such an address (a shared link, *Change setup*, *New quiz*) sets the documents. The sidebar's *New chat* always opens Ask.

**The job's composer** is Ask's composer with the job's words — for Study, Compare and Draft nothing else is added to the surface (kept this lean after review: a setup panel with every option on show read as cluttered):
1. **Documents** (up to 5) as chips above the text — file icon, name (truncated, the full name in its tooltip), ×, and its state when it isn't ready (*Uploading n%* with a bar, *Preparing…*, *No readable text*, *Not processed yet*).
2. **What to focus on** (optional, grows): Practice *Anything to focus on?* (matching questions come first), Study *What do you need to understand?*, Compare *What do you need to decide?*, Draft *What should it say?* (the draft's subject). Enter creates, like Ask's send.
3. **One bar**: *Add documents* (`plus`; quiet *Add* once one is chosen) ▾ Recently read · From the library… · Upload…; the **options summary** (`sliders`, e.g. *Full guide · Self-check*, ▾); then the one primary on the right.

Under the composer, only while no document is chosen: *Use what you just read* with the last three documents opened (one click each). **Options** (Study, Compare, Draft) open in a popover from the summary (a bottom sheet on phones): one group per row with its label above (Study: Depth, Self-check questions; Compare: the criteria; Draft: Type, Tone, Length) and one line on what the current choice means (*Each criterion becomes a column.*). Numbers are text with the icon on their group label; named choices carry their own icon; selected = the segment's raised surface and darker text.

**Practice sets up in the box** (`practiceSetup`; its few options are the decision, so nothing hides behind a popover). With no document the box is a **drop zone** (`.cm-drop`, dashed): `upload` icon, *Add the documents to practise from*, *Drop files here · PDF, Office and text, up to 100 MB*, then *Upload* and *Choose from library* (the library picker, `X.chatFiles.openPicker`); files dropped anywhere on the page land here; *Use what you just read* sits below. With documents: the chips, then four small labelled toggle groups that wrap (`.cm-rows`: Questions · Difficulty · Format · Minutes — Minutes only for a Mock exam) and one quiet line on the format (*Each answer is checked right away, with its source.* / *Timed. Answers and sources show after you submit.*), the focus field, the bar (*Add* ▾ and the primary).

**Missing input.** The primary is always enabled. Pressed with something missing, one line under the composer says what and focus moves where it's fixed: *Choose at least one document.* / *Choose two or more documents to compare.* / *Add one more document to compare.* (focus on *Add documents*, or Practice's *Upload*), *Choose at least one thing to compare on.* (focus on the options summary, which reads *No criteria*), *Wait for {file} to finish uploading.*, *{file} is still being prepared. It takes a moment.*, *Remove {file} to continue (No readable text).* After the first press the check follows every change and the message goes once it's fixed. A sixth document says *Up to 5 documents. Remove one to add another.* Files over 100 MB or of a kind that can't be read show as such on their chip (the attach rules of Ask).

**Which jobs show.** A job shows while Work is on and the workspace offers its workflow (Settings › Workspace setup: practice-quiz, study-guide, review, draft); with Ask alone there is no selector. An address naming a job that's off opens Ask.

**Visitors** set a job up as members do and may choose from the library (titles only); *Upload* and the primary ask them to sign in (*Sign in to create your quiz.* …), then the same job starts with the same documents and options. **Documents the viewer can no longer open** are left out of the composer, unnamed (*A document you can no longer open was left out.*).

### Job selector: options weighed

| Option | For | Against |
| --- | --- | --- |
| **Underline tabs** (HeroUI Tabs, secondary variant) above the composer — **chosen** | The quietest selection there is: the current job is a darker label on a 2 px underline, never a filled shape competing with the primary; icon + label, scannable at a glance; arrow keys move between jobs | Five tabs don't fit 390 px |
| Segmented control (ToggleButtonGroup) | Clearly one choice | Its raised thumb on a grey track is a second solid shape next to the primary (the concept prototype's black pill, toned down but the same problem) |
| A mode menu inside the composer (ChatGPT's tools ▾) | Takes no room | Hides the jobs: a newcomer doesn't learn in three seconds that the assistant does more than answer |

Below 680 px the tabs become **one menu button** naming the current job (icon, name, ▾); its menu lists all five with one line each, so nothing hides behind a scrollbar.

### Practice: from an exam paper

1. **Set up** (above). Defaults: 10 questions, Balanced, Practice (Mock exam: 15 minutes). The options are kept with the quiz (its recipe), so *Try again*, *Change setup* and *New quiz* come back to them.
2. **Generating** (`/work/:id`, `genState`, `.work-run`): the journey line Set up · Generating · Take the quiz · Results (`sliders` · `sparkles` · `pencil` · `chart`; done steps a check, the current one filled, later ones outlined; phones: the current step and *Step 2 of 4*), then the run reads like a chat turn, with no card. **The request** is the person's message: a right-aligned bubble *10 questions · Balanced · Mock exam 15 min* (from the recipe; a quiz without one says only count and difficulty), the focus on its own line, the documents as chips above it. **The assistant's work** follows on the chat's rail (`.chat-flow`): done stages quiet with their icon — *Read 3 documents* (`file-text`, opens to the documents), *Wrote the questions* (`pencil`) — and the live one with the orbiting dots and the sweeping label: *Reading documents · 2/3*, *Writing questions · 4/10*, *Checking each question against its source*. A new line fades in (none under reduced motion); screen readers hear each stage once, never the counts. Every value is what the server reports in the operation's `progressPercent` (api_design.md, Artifact › Progress: reading 0–30 is n of m sources, writing 30–85 is k of the questions asked, checking 85–95); a count shows only when its band gives one. Under it a quiet line: the time so far (*12 seconds*), *You can leave this page. It keeps going and lands in Work.* and *Stop*. No progress bar. **Done** while the page is open: the stages fold into one line, *Made 10 questions from 3 documents · 42 seconds* (opens to the stages, like an answer's work steps), and the cover fades in below in the same column, nothing above it moving. Opened later: the cover alone. Left before it's done: a toast says when it's ready (*Open*).
3. **Cover** (`coverView`, `.quiz-cover`): the facts as a quiet grid — Questions, Time (*15 minutes* / *No time limit*), Difficulty, Format — three short rules for the format, and *Start* (`play`). Fewer questions than asked: *These documents hold enough for 10 questions, not 15.* *No question is made up to reach the number. Add documents to get more.* with *Add documents* (back to the setup). Practice only: *Preview the questions* (`eye`, closed) lists every question with its options, never the answers. A quiz with no stored recipe (made in Work's own setup, or on another device) shows Format (and Minutes for a Mock exam) as choices here instead, Practice first. A quiz shared to a space opens as a Mock exam without a time limit for everyone but its owner; a course quiz is the same for students (one attempt says so in its third rule).
4. **Paper and answer sheet** (`paperView`, `.quiz-paper`; the page widens to 1160 px). The **paper** (left, scrolls with the page): *Practice* / *Mock exam* / *Missed questions* and the count, then the questions grouped into parts by topic (*Part 1 · Đại số quan hệ*), numbered straight through; each question is single choice A–D (radio rows; arrows, Space/Enter, or A–D anywhere in the question). The **answer sheet** (right, stays in view): *Answer sheet* · *n of N answered*, the countdown (Mock exam), one row per question — its number (goes to the question and focuses its answer) and A–D bubbles — and the primary (*Submit* / *See results*). Answering in either place updates the other.
   - **Practice**: the first choice locks the question (arrows only move between options, so nothing is chosen by accident) and shows right or wrong with an icon and words (*Your answer · right*, *Right answer*, *Your answer*), then *Right* / *Not quite. The answer is B.*, the explanation and the source line (`quote`, document, section and page) that opens the document preview on the cited passage. Screen readers hear the verdict once. The sheet's row shows the result (check / ×, *right* / *wrong* in its name). *See results* with nothing left goes straight to the graded paper.
   - **Mock exam**: answers change until submit; each question has *Flag* (`flag`, a toggle; the sheet repeats the flag). The countdown (`clock`, m:ss) can be hidden (*Hide* → *Time hidden* · *Show*) until the last five minutes, then it stays, in the warning tone with the same words. It is counted from timestamps while the paper is on screen, so leaving the page or the tab pauses it (self-study). Screen readers hear only *5 minutes left* and *Time is up. Your answers were submitted.* At zero the answers are submitted. *Submit* first lists *Not answered* and *Flagged* questions (number and text, each a link back to the question), then *Keep working* / *Submit*.
   - **Phones**: the paper alone; a bar at the foot of the page holds the countdown, *Answer sheet n/N* (opens the sheet as a bottom sheet, `PO['quiz-sheet']`) and the primary.
5. **Graded paper** (`gradedView`): the score out of 10 (`6/10`; one decimal at most, `5,3` in Vietnamese), one line on how it went, *n of N right · Practice/Mock exam · when*, *Time ran out, so your answers were submitted.* when it did, the result per part (topic and right/total), then one primary — *Redo the 4 missed questions* (`retry`; a practice round of those only), or *New quiz* (`plus`; back to the setup with the same documents and options) when nothing was missed — and *Take it again*. Below, **Your paper**: the same parts and numbers, every question marked *Right* `check-circle` / *Wrong* `x-circle` / *Not answered* `circle-dashed` in words (Vietnamese *Trả lời đúng* / *Trả lời sai*); wrong ones open with the four options marked, the explanation and the source, right ones open on demand. *All* · *Only missed (n)* filters it. Under it, quietly: *Use these documents to* Study · Compare · Draft.

None at all: *Not enough in these documents* with *Add documents*. **Failed**: under the request, the assistant's line *Couldn't create the quiz* — *Something went wrong on our side. Your setup is kept…* — then *Try again* · *Change setup*. **Stopped**: the run ends where it is (its operation is cancelled); the assistant's line says *Stopped. Your setup is kept.* with the same *Try again* · *Change setup*. (In the prototype, a page set to Error in the prototype bar makes the next job fail.)

**Ask the assistant** (`.quiz-ask`, a side panel, closed until *Ask about this* on a question of the graded paper — the paper's own side is the answer sheet while taking it): *About question 3* with the question and its source; *Why is B the right answer?* and *Where is this in the document?*; answers come from that question's passage only, in the document's language, with its citation, then *Continue in a new chat*. Escape or × closes it.

**Asked for in Ask** (`create_quiz`): a question like *Quiz me on this* with documents attached (or found) starts the same practice quiz without leaving the chat. The answer says so, the flow line says *Created a quiz*, and under the answer a quiz card (`.wk-card--work`: the quiz tile, its title, *Practice quiz* · *Writing questions* / *Not created*, `arrow-right`) opens `/work/:id` — never the file panel. With no stored recipe, its cover lets the owner choose Practice or Mock exam.

### Study, Compare, Draft
- **Study** → the study guide: *In one paragraph* (cited), **Key terms as cards** (term, meaning, source; one card per term across documents), a worked example (Full), **Check yourself**: questions whose answer and source open on demand (*Show answer*).
- **Compare** → the evidence review: one row per document, one column per criterion, every supported cell cited (*Not reported* when the document says nothing); its primary *Draft from this review* stays, so the quiet line offers Practice and Study only.
- **Draft** → the draft editor; sources in Vietnamese give a Vietnamese draft (greeting, headings, sign-off); each line about a source is that source's cited sentence; what was typed becomes the subject.

From any result the same documents go on to another job by the quiet *Use these documents to* line (never a button competing with the page's primary).

### Sample content and what the backend doesn't have yet
UTE's sample documents carry written content (`STUDY_BANK` in `data/campus.js`, Demo data): ten single-choice questions on *Đề thi giữa kỳ Cơ sở dữ liệu 2025 (có đáp án)* across three topics (Đại số quan hệ · SQL · Chuẩn hóa; its pages are authored in `features/documents.js`, so every citation lands on its line), five on Chương 5, study guides for both, comparison findings for *Quy định học bổng khuyến khích học tập 2026* and *Quy định miễn, giảm học phí*, draft sentences for the course documents. Other documents fall back to what the engines can say from the document itself — fewer questions, never invented ones. Every quiz question is single choice (four options, one answer), with a topic and a source: the canonical quiz Markdown (`## Questions` · `### Topic` · `1. Question?` with `A.`–`D.` · `## Answer key` · `1. B — explanation. [Document, p. 14](/doc/…)`) carries all of it, so the web client needs no schema change; format, minutes and the requested count live on the device's recipe, and the attempt (answers, flags, time used) on the device too.

## Demo data

UTE has a **New student** persona (Trương Gia Bảo, K25 · CNTT, joined two days ago, no history). The `g-ute-k25` group has its own starters (academic year, fees, dormitory), which shows the newcomer experience. The **Student** (Nguyễn Minh Anh) is revising for the Databases midterm: last night's exam paper is first in her recently read, so *Practise from an exam paper* opens Practice with it one click away. Prototype journeys that open New chat: *Start a conversation: ask or pick up*, *First week: what to ask, read and save*, *Practise from an exam paper*, *Pick up what you just read*, *Share a guide for review*. Northwind and Finx keep Work off (enterprise template), so their New chat shows Ask alone, with no job selector.

## API and open decision

The web client's Home reads `GetMemberHome` (response `MemberHome` in `backend/docs_design/openapi.yaml`). For New chat:
- still needed: `starterPrompts[] {title, prompt}` → suggestions (the short title on the pill, the prompt fills the box); `joinTime`, `counts.conversationCount`, `continue.recentItems`, `counts.savedItemCount` → Getting started (hiding it is a per-browser preference, not stored); `continue.recentItems` → *Ask about what you just read*;
- unused by the UX: `recommended[]` (picks) and the domain list (domain cards); `recentlyPublished` was already unused.

**Open decision:** drop the unused fields, or rename the method/resource away from "home", when the web client is ported. The backend contract is unchanged until then.

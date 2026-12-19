# New chat

New chat (`/chat`, `P.chats` in `features/chat.js`, top-row title "New chat") is where people ask: the second row of the sidebar's Workspace group, right under Knowledge. It is not the landing: the landing route (`landingRoute()` in `core/workspace.js`) is Knowledge › Browse (`/knowledge`, [KNOWLEDGE_HUB.md](KNOWLEDGE_HUB.md)), opened after sign-in, a workspace switch, joining a public workspace from the chooser, accepting a workspace invite, a workspace's own address (`/w/{code}`) and *Back to workspace* from the platform console. Opening BoMesh signed out lands on the first public workspace's Browse as a visitor ([PRODUCT_FLOW.md](PRODUCT_FLOW.md) › Browse first, sign in on action). Old Home links redirect to `/knowledge`; `/chats` and `/recent` redirect to `/chat`. There is no Home page.

Its one job: within a few seconds a person — above all a new one — can **ask**, with answers grounded in the documents they can read, and a newcomer knows what to do first.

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
│     This is where Trường Đại học UTE keeps its knowledge. Ask anything to get started.  (new members, .chat-canvas__lead)
│        ╭──────────────────────────────────────────────────────────────────╮  #chat-ask
│        │ Hôm nay bạn cần tìm gì cho việc học, giảng dạy hay thủ tục?      │   ← primary action (the one composer)
│        │ 📎  ◫ All of Trường Đại học UTE ▾                           (↑) │
│        ╰──────────────────────────────────────────────────────────────────╯
│                    [✦ Năm học mới] [✦ Học phí] [✦ Ký túc xá]   (short labels; or a chosen space's workflows)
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

- **Primary intent:** a member opening New chat wants an answer. A new member first needs to know what to do first.
- **Shortest journey:** type a question → the answer, with sources, in the conversation (`/chat/:id`). One step.
- **One primary action:** the composer (primary send button). Starters only fill the box; every other action is a chip or a quiet link.
- **No duplication:** New chat doesn't list or filter documents (Knowledge does), shows no inbox items (the bell does) and no admin metrics (Overview does).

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
- **Suggestions** (chat.js `suggestions`): up to four, the assistant's starters for the caller's group, else their role, else the workspace's (`X.assistantStarters`, Assistant settings), shown by their short title; the question shows on hover. A starter fills the box and focuses it; it never sends by itself. With a space chosen in *Search in* that has AI workflows, its workflows take their place.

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
- **≤ 679 px**: starters and context chips scroll sideways.

## Demo data

UTE has a **New student** persona (Trương Gia Bảo, K25 · CNTT, joined two days ago, no history). The `g-ute-k25` group has its own starters (academic year, fees, dormitory), which shows the newcomer experience. Prototype journeys that open New chat: *Start a conversation: ask or pick up*, *First week: what to ask, read and save*, *Pick up what you just read*, *Share a guide for review*. Northwind and Finx use their existing personas and starters unchanged.

## API and open decision

The web client's Home reads `GetMemberHome` (response `MemberHome` in `backend/docs_design/openapi.yaml`). For New chat:
- still needed: `starterPrompts[] {title, prompt}` → suggestions (the short title on the pill, the prompt fills the box); `joinTime`, `counts.conversationCount`, `continue.recentItems`, `counts.savedItemCount` → Getting started (hiding it is a per-browser preference, not stored); `continue.recentItems` → *Ask about what you just read*;
- unused by the UX: `recommended[]` (picks) and the domain list (domain cards); `recentlyPublished` was already unused.

**Open decision:** drop the unused fields, or rename the method/resource away from "home", when the web client is ported. The backend contract is unchanged until then.

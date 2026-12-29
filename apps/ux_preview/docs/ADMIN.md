# Administration

Workspace administration (sidebar group *Manage*) and the platform console are one area with one frame. Shared parts: `features/admin.js` (`X.adm`), styles `styles/pages/admin.css` (`adm-`); web `components/admin`.

## Frame

| Part | Rule |
| --- | --- |
| Page | `.page--admin`: one 1,240 px column for every admin page, so the title never moves between them. Forms keep an 880 px measure (`.adm-form`) on the same left edge. |
| Header (`X.adm.header`) | The page's name (24 px), one line on where things stand (a fact, never a description of the page), at most one primary action and quiet ones beside it. The top row shows the name once the header has scrolled away. |
| Figures (`stats`) | One panel, one row, at most four. A number, what it is, and what to compare it with. No icon tiles, no percent change against a tiny base: last week's number is shown instead. |
| Chart (`chart`) | Columns by day with an axis of round numbers; the exact day on hover or focus. Four colours at most, the accent first. |
| Meter (`meter`) | How much of a limit is used: neutral, amber from 80 %, red at the limit. The number stands beside it. |
| Lines (`lines`) | What needs doing or how a total splits: one line each; a whole line opens where it is settled. |
| Table | White from edge to edge; the header is a line of labels. |

Why new parts: the statistic card, sparkline and bar strip had no axis, no total split and no limit, and every page set its own width and header.

## AI usage and limits

Contract: `backend/docs_design/api_design.md` "AI quota", "AiProvider"; `database_architecture.md` "AI usage and quotas".

- **Workspace › AI usage** (`/ai-usage`, workspace admins): used this month against the workspace's limit, where it is heading, the limit per member, who has reached theirs; tokens by day split by purpose; every member with their use and *Change limit* (own limit, empty = the common one, 0 = stopped). *Set limits* sets the common limit. The workspace's own limit is the platform's to set and shown read-only.
- **Platform › Overview** (`/p/overview`, the console's landing): workspaces, questions, AI used, provider spend; tokens by day; what needs attention (a provider out of allowance or refusing its key, a workspace near its limit, a component not healthy); the workspaces that use most.
- **Platform › AI usage** (`/p/usage`): one card per provider with the figures its own API reports — left of the limit, today, this month, credit, when the limit renews — and what stops when it runs out; then the split and every workspace with its limit (*Change limit*). A provider whose key may not read usage says which deployment setting to add instead of showing zeros.
- Money is only what a provider states. We never compute it from prices.

## Member side

A member sees their share as a percentage, never tokens: from 80 % a quiet line at the composer; at the limit the composer says when asking opens again and what still works (samples, documents, finished work). See NEW_CHAT.md.

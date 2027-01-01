# Conversation loop

## Knowledge-first turns

The product is a knowledge assistant, so the agent treats a message as a
question about the workspace's knowledge unless it clearly is not. A question,
topic, document title, name, code, date or bare phrase is searched before the
agent answers, and before it asks the user for files or data. Only greetings,
thanks, questions about the conversation itself, and tasks fully contained in
the message (translate, rewrite or calculate the given text) are answered
without searching.

Search returns the closest passages, not answers, so the agent checks that a
passage answers what was asked before using it, and cites a passage only for
a claim it states, never to show what was searched. A figure, date, code or
name from the sources is stated only with the citation of the passage that
shows it; one no passage shows is reported as not found. When the sources do not
answer, the agent says so in one sentence naming what it searched for; it
neither describes nor cites what the search returned instead, nor guesses
where else the answer is or whom to contact, and asks one short question
that would let it search better. It never states the organization's
rules, figures, deadlines or procedures from general knowledge, under any
label: a "common practice" in their place reads as the organization's own.
General knowledge only explains general concepts, said first to be not from
the workspace's sources, and is never cited.

This stays model judgment inside the existing agent loop, not a forced
retrieval step: `agent_base` states the policy without naming tools, and the
`knowledge_search` tool description makes searching the default first action.

## Conversation state

The server owns conversation history. A Conversation
(`workspaces/{w}/conversations/{c}`, owner-private) is created with
`CreateConversation` (the client may choose the ID with `conversationId`) and
carries `scope {collections[], spaces[], documents[]}`; collections are searched
as whole subtrees, documents on their own (asking beside a quiz or a document
searches only the documents of that page). Each turn is `ConverseConversation` with `{message, attachments[],
replaceFromMessage, clientMessageId}` (`api_design.md` §7); there is no
history field.
`attachments[]` are names of readable DOCUMENT items; uploads are first
`CreateItem` with `purpose: CONVERSATION_ATTACHMENT` in the caller's PERSONAL
collection. An attachment or scope entry the caller cannot read is
`PERMISSION_DENIED`. Before each turn the conversation service re-checks the
scope (collections and documents plus the readable materials of `scope.spaces`: Collection
materials as subtrees and Document materials as single documents, or every
readable collection when the scope is empty) and the attachments, and reads the
workspace's assistant settings (`instructions` and `answerLength` become the
static `<workspace_instructions>` section) and the conversation's `mode` (see
"Assistant modes": the mode's tools, narrowed by `capabilities.fileWork`, which
hides the sandbox tools, and by the Work module (`WorkspaceSettings.modules.work`),
which hides `create_quiz`, `create_report` and `revise_artifact`). `ChatService` then loads,
concurrently and each in its
own transaction, the conversation's referenced resources, this turn's
attachments, what the conversation covers (`scope`, below), its history and,
when the turn offers `revise_artifact`, the
conversation's Work artifacts, stores the user message
(`ConversationService.start_turn`) and streams the reply.

- **A message with files is about those files.** A question rarely names the
  file it comes with ("when is a student warned?" over the regulation), and a
  follow-up hardly ever does. `<available_resources>` therefore tells apart the
  files attached to the current message (`<attached_to_this_message>`: read
  first, answered from before any search or general knowledge) and the files of
  earlier messages (`<from_earlier_messages>`: the conversation's ten latest,
  attached or made, listed in every turn whether or not the message names
  them). The workspace is searched only for what they do not hold. The first
  step of a message with a file that is not an image is sent with
  `tool_choice: "required"`: the model opens the file (or starts the work made
  from it) before it answers, never from memory.
- **The agent knows what the conversation covers.** `<available_resources>`
  opens with a `<scope>` block: the scope's collections and documents and its
  spaces' materials (the ones the caller can read now; 30 are named, the rest
  counted), or, for a conversation without scope, the caller's My files. They
  are resources of the turn like an attachment, so the agent can list and read
  them. What a member uploads is not indexed until someone processes it
  (`document_contract.md` "Adding is not processing"), so search alone never
  finds it: when the user means files by where they are or who added them
  ("the files I uploaded", "what is in this folder"), the agent finds them with
  `find_resources`, then reads the files or uses them as sources.
  A scope is still a limit: My files is not named in a conversation limited to
  something else.

- **One reply, one response.** The agent samples once per step (a tool round
  is a step), but the SSE stream is one OpenResponses response: a single
  `response.created` whose `metadata.message` names the assistant message
  and `metadata.question` the stored user message, the steps' items, deltas,
  annotations and tool activity with
  `output_index` continuing across steps, and one terminal event sent after
  the message is stored — `response.completed` (state `COMPLETED`),
  `response.incomplete` (the model stopped early; `INTERRUPTED`) or
  `response.failed` (`FAILED`, `error` is a `google.rpc.Status`; when the
  model provider refuses for its own limit or key its reason is
  `AI_PROVIDER_LIMIT_REACHED`, and that refusal is never asked again). The
  terminal event's `response.output` is empty: every item was already sent
  as it settled (`response.output_item.done`), so a long turn never ends by
  repeating itself. Every SSE frame carries `id:` = the event's
  `sequence_number`; after 15 s without an event a comment frame (`: ping`)
  keeps the connection open through proxies, so a client that receives no
  byte for 45 s treats the connection as lost. The turn never waits on its
  reader, and every frame there is goes out in one write.
- **A turn runs on its own.** From the moment its question is stored a turn
  runs in a task of the API process (`services/conversations/turns.py`), not
  in the request that started it. Closing the stream (a reload, a closed tab,
  a sleeping phone, a lost network) stops nothing: the answer is written to
  its end and stored as it ended. What the turn sent is kept in memory while
  it runs and for 60 s after, so `WatchMessage`
  (`GET …/messages/{question}:watch?afterSequence=N`) gives any of the owner's
  clients the events after the last one it has, then the live ones; nothing of
  it is stored. Only `InterruptMessage` (`POST …/messages/{question}:interrupt`,
  the Stop button) stops a turn, and it answers once the partial answer is
  stored `INTERRUPTED`; whoever watches gets `response.incomplete`. A
  conversation answers one question at a time: another `:converse` meanwhile is
  `FAILED_PRECONDITION` `TURN_RUNNING`. Turns live in the one API process (as
  operations do): a graceful shutdown stores their partial answers as
  `INTERRUPTED`; a killed process leaves the question unanswered, and the
  client offers to ask it again.
- **The client names its question.** `clientMessageId` (a client-generated
  UUID) becomes the stored user message's ID, so the client keys the turn by
  the same identity before and after it is stored. It is also the turn's
  idempotency key: an ID already used is `ALREADY_EXISTS` (409) before
  anything streams, so a resent request never starts a second turn. Without
  it the server picks the ID.
- **History is answered, active turns.** `ConversationService.history` reads
  active messages in sequence order and pairs each answer with its question:
  a completed answer as written, a stopped one (`INTERRUPTED` with text)
  followed by a note that the user stopped it before it was finished, so a
  follow-up ("continue", or any question about it) reads what was already
  written. Questions that never got an answer (failed, still streaming, or
  stopped before any text) are skipped. It is bounded by
  `BOMESH_MAX_HISTORY_MESSAGES` and reaches the agent as
  `AgentContext.history`. A conversation owned by someone else is
  `PERMISSION_DENIED`.
- **`replaceFromMessage` replaces, never deletes.** It names an active user
  message of the conversation. History and referenced resources are read up
  to that message; `start_turn` then, under the conversation row lock, marks
  it and every later message superseded and stores the new message after
  them. Superseded messages stay for lineage (and the activity dashboard's
  question count) but never reach model context, `ListMessages` or
  referenced resources.
- **A late answer stays out.** `finish_turn` names the question it answers;
  if a retry superseded that question while the answer streamed, the answer is
  stored superseded too.
- **Stateless provider.** OpenRouter rejects `store`/`previous_response_id`,
  so each model request resends the loaded history in full (shaped for
  prompt caching below); no provider-side conversation state exists.
- **Messages are readable later.** `ListMessages` / `GetMessage` return
  `role`, `text`, `citations[]`, `artifacts[]`, `state` (`COMPLETED`,
  `INTERRUPTED`, `FAILED`) and `feedback`; ratings go through
  `SubmitMessageFeedback` and feed knowledge gaps.

## Request shaping and caching

OpenRouter's Responses API is stateless: `store` and `previous_response_id`
are rejected, so every request replays the turn's full item history and the
agent never sends either. Latency and cost are instead bought back with
provider prompt caching, which only hits on a byte-identical request prefix.
The request is therefore shaped so the prefix only grows at the end:

```text
instructions   static per conversation: agent_base + <sandbox> guidance
               (when the Docker sandbox is available) + <observations> policy
tools          the conversation's tool surface, registration order
input          recent history (plain recency window)
               → developer <available_resources> message (this turn only):
                 <attached_to_this_message>, <scope>,
                 <from_earlier_messages>, other resources, Work artifacts
               → current user message
               → this turn's calls / outputs, appended
```

- **Static instructions.** Nothing per turn (resource lists, ids, paths,
  timestamps) enters `instructions`. Resources relevant to this turn are a
  `developer` message placed immediately before the current user message.
- **Plain recency history.** The last `BOMESH_MAX_HISTORY_MESSAGES` messages
  within `BOMESH_MAX_HISTORY_CHARACTERS` are replayed in order. No lexical
  filtering: follow-ups ("what about it?") and mixed Vietnamese/English keep
  their context, and earlier turns stay a stable prefix.
- **Stable tools.** Spending a turn's budget keeps the same `tools` array; the
  runtime refuses every call made past it except the present action during the
  wrap-up (see "Budgets"), and the last wrap-up step sends `tool_choice:
  "none"`. The resource tools are offered on every turn (a search can find
  documents in any turn, and they are resources like attachments); the sandbox
  tools whenever the workspace has file work, so the surface is constant per
  conversation.
- **Tool context.** Tool observations stay in the input until
  `BOMESH_AGENT_MAX_TOOL_CONTEXT_CHARACTERS` (default 60 000) is exceeded;
  then old images and large outputs are elided before whole interactions are
  evicted (see "Context" under Sandbox file work).
- **Cache routing.** Every agent request sends `prompt_cache_key` =
  conversation id (native Responses field); the OpenRouter transport also sends
  `session_id` = the same value for sticky provider routing.
- **Reasoning off.** Requests send `reasoning: {"effort": …}` from
  `BOMESH_AGENT_REASONING_EFFORT` (default `none`; `none|minimal|low|medium|high`;
  an empty value omits the field). Encrypted reasoning is never requested.
- **Observability.** Each `model.sample` generation records the response usage
  (input, cached, output, reasoning tokens), and the runtime logs one
  `agent_step_usage` line per step. The same usage is added to the caller's
  AI quota (`database_architecture.md` "AI usage and quotas"); a turn over the
  limit is refused before it starts (`api_design.md` "AI quota").

## Knowledge retrieval (`knowledge_search`)

One tool call is one information need. The model supplies one to three
focused queries; the backend answers them together:

```text
queries (1–3, normalized, deduplicated)
    ↓ each query read against the published taxonomy (interpretation);
      the documents every reading's concepts match in one PostgreSQL query
    ↓ embed each query concurrently (query-embedding LRU cache first)
Qdrant: one query_points request
    dense + BM25 prefetch per query, all fused by native RRF,
    tenant / Collection / tombstone / schema filter on every prefetch
    + one recall pass per reading that names concepts, narrowed
      (`within_item_ids`) to the readable documents those concepts match
    ↓ fused candidates (BOMESH_RETRIEVAL_CANDIDATE_COUNT)
passes fused by RRF, × concept / applicability / recency boosts,
    explicitly-other-unit documents dropped
    ↓
Collection visibility re-check
    ↓
fused order, top final_top_k        (default)
  or optional LLM rerank → relevance gate (BOMESH_RERANKING_ENABLED=true)
  or, for an ambiguous query, an equal share per reading (grouped)
    ↓ selected chunks, strongest first (≤ final_top_k)
surrounding chunks of each selected chunk (one index read)
    ↓ same document version, same heading; on a sheet, the rest of the row
Evidence passages → bounded context → one citable reference per chunk
```

The taxonomy ranking's PostgreSQL work (interpretation and recall lists, then
signals and boosts) has its own deadline, `BOMESH_RANKING_DEADLINE_SECONDS`
(default 3 s): past it the search answers from the plain fused pass alone,
logged as a warning, instead of spending the tool's budget on it. The
resources a turn reopens (`referenced_resources`, attachments) are
authorized in one batched visibility check, not one per item.

- **Published knowledge only.** The assistant retrieves only published,
  indexed documents (`document_contract.md` "Analysis and indexing"):
  unpublished documents are never embedded, so they have no points, and the
  points a document keeps after it is unpublished are excluded for every
  caller — `knowledge_search` passes no editable collections to the access
  pre-filter (`published = true` only), unlike Studio's SearchItems, which
  lets editors find them. A `HELD` document (published, assessment not yet
  acknowledged) has no points either. The assistant therefore never searches,
  quotes or cites an unpublished document; a document the member attaches to
  the turn is read through its Structured Document, as an explicit choice, and
  so is a file listed in their own My files. An empty search tells the model
  that files not indexed yet are found by `find_resources`.
- **Query interpretation (taxonomy).** The input schema does not change: the
  tool reads every query itself (`bomesh.services.taxonomy.query`), the way
  SearchItems does. Published labels of every classification scheme, the
  names of `query_expansion` groups and the org-unit/program authority labels
  are matched longest-first (Aho-Corasick on word tokens; a query written
  mostly without diacritics also matches folded labels). A label several
  schemes share is settled by fixed rules (another scheme already named → the
  other scheme; a domain term without a document type → the document type),
  else it stays ambiguous. A concept in a `query_expansion` group stands for
  the whole group. A course (`item_model.md` §4.13) is found in a separate
  pass that takes no words from those terms: its code (`INPR130285`,
  `MATH 132401`, any case) or a name of two or more words only one course
  carries names it, as the org-unit/program labels do.
- **Boost, never filter.** Each reading that names concepts adds a recall
  pass over the documents labeled with them (accepted labels through
  `concept_closure`, OR within a scheme, AND across schemes, ≤ 5,000 readable
  documents, `search_item_content(within_item_ids=…)`; `scope.documents` only
  widens and is unchanged). Passes are fused by RRF (chunks a pass scores
  equally share their rank, so the backend's arbitrary order among them does
  not separate them), then each chunk's score is
  multiplied by `1 + 0.5·match` (share of the reading's schemes its document —
  or its section, for section labels — carries), `1.3` when the document applies
  to the searcher's program, faculty or cohort (`Member.affiliation`) or to a
  unit the query names, `1 + ½^(age/90 days)` when the reading's document type
  is time-sensitive (issue date, else publish time), and `0.5` when a live
  document supersedes it (unless the query asks for history). With several
  queries a chunk takes its best multiplier.
- **Applicability exclusion.** A document whose applicability is explicit
  (entered by a person, stated by the source catalogue it was imported
  from, or extracted with confidence ≥ 0.9) and names another
  unit or program than the searcher's is dropped, unless the query names that
  unit or program, or a course of that program (the course's programs and
  their faculties count as named). Institution-wide documents and unknown
  scope are always kept; an unsure scope is only not boosted.
- **Readings for the model.** The tool result starts with how each query was
  read (`"khóa luận" → Nghiệp vụ: Thực tập, đồ án & khóa luận`). When a query is
  ambiguous, the evidence comes in one group per reading (up to three, an equal
  share of `final_top_k` each; the reranker is skipped) and every passage carries
  a `Reading:` line, so the model says which reading an answer follows or asks
  which one the user means.
- **Context around every match.** A chunk is small (256 tokens) so search
  stays precise, but a match alone often lacks what the model needs: the
  sentence before, the rest of a table row (who the row is about), the
  heading it continues. After ranking, every selected chunk brings its
  neighbours in document order, read in one index request (`item_id` and
  `chunk_index` of live points, the same tenant/tombstone/schema filter):
  `BOMESH_RETRIEVAL_CONTEXT_CHUNKS` (default 1) on each side, only of the same
  indexed revision and the same `location` (heading or sheet), never another
  selected chunk or a neighbour an earlier match already took. A match on a
  sheet brings instead the other parts of its own row (chunks with the same
  highlights, up to 8 a side) and never another row: every row line names its
  columns, so the next row is another record, not context. Neighbours belong
  to a document the caller was just re-checked for, so they widen nothing.
- **Passages, cited per chunk.** The tool result shows each match as one
  passage in document order, every part with its own source reference, the
  match marked; the model cites the part a claim comes from, so a citation
  opens the Original with exactly that part highlighted. Budget
  (`BOMESH_RETRIEVAL_CONTEXT_CHARACTERS`, default 16,000, within the 16,000
  character tool-result cap): first every match (up to 1,600 characters
  each), then neighbours nearest first, strongest match first, up to 4,800
  characters a passage. Only rendered parts are citable. Search results
  (SearchItems) and artifact generation read matches only (a QUIZ reads its
  sources' full text instead, `api_design.md` "Artifact"). An answer stores
  each cited target once: the same blocks marked in the same regions (every
  row of a table is cut from one table node, so two rows are two citations).
- **Fused order by default.** Reranking is off unless
  `BOMESH_RERANKING_ENABLED=true`: the top `final_top_k` candidates of the
  fused RRF order become evidence, with no extra model call.
- **Optional relevance gate.** When enabled, the reranker returns only
  candidates that help answer at least one query. Candidates it leaves out are
  dropped; an empty selection makes the tool outcome `empty`, so the agent says
  nothing was found instead of citing unrelated documents.
- **Fail open on infrastructure, not on judgment.** If the reranker errors,
  returns an invalid answer, or exceeds its own deadline
  (`BOMESH_RERANK_TIMEOUT_SECONDS`, default 8 s, inside the tool budget), the
  fused retrieval order (top `final_top_k`) is used. A valid empty answer is a
  judgment, not a failure.
- **One tool deadline.** The whole retrieval shares the tool budget (25 s).
  Outcomes are `success`, `empty`, `timeout`, `retrieval_failure`, and
  `invalid_input`.
- **Query embedding cache.** Query-time vectors are kept in a bounded
  in-process LRU keyed by embedding model and whitespace-normalized query text
  (`BOMESH_QUERY_EMBEDDING_CACHE_SIZE`, default 512, `0` disables it), so a
  repeated or retried search skips the embedding round trip. Ingestion
  embeddings never use it.
- **Authorization first.** Retrieval follows `item_model.md` §4.10 and §6:
  only DOCUMENT items the caller can read now, inside the conversation scope
  (collection subtrees by `ancestors` and its single documents, item shortcuts never widen it), and only
  their indexed revision. The access filter is applied inside Qdrant before
  any candidate exists and re-checked before ranking; the reranker and the
  agent only see permitted chunks.
- `SearchItems` uses the same interpretation and ranking with a single query
  (`api_design.md` §Items, `interpretation`).

## Finding, inspecting and reading resources

The agent's own tools are few verbs over one resource model; none knows a
feature. A new kind of resource (or of Work) is a new value of
`RESOURCE_TYPES`, never a new tool.

| Tool | Question it answers |
| --- | --- |
| `knowledge_search` | What do documents say about this? (indexed passages, citable) |
| `find_resources` | Which things are there? (by facts, indexed or not) |
| `inspect_resource` | What is this one? (facts, never content) |
| `read_resource` | What does this one contain? |

`find_resources(name, types, origin, within, added_from, added_to, order,
offset, limit)` finds collections, documents and the caller's Work in one
query. The filtering and ordering are the tool's work, not the model's: "the
last quiz I made" is `types [quiz]`, `origin made`, `order newest`, `limit 1`.

- **Name.** Every word must be in the name, in any order and case; a word typed
  without accents matches either way. When no name holds them all, those
  holding most come first and the result says so.
- **Types.** `collection`, a kind of Work (`quiz`, `report`, `study_guide`,
  `evidence_review`) or a file class (`Item.item_type`).
- **Origin.** `uploaded` by the caller, `made` for them by the assistant,
  `mine` for both.
- **Where.** `within` is a collection by id or name, at any depth (every one of
  that name); without it, everything the conversation covers: its scope, or for
  a conversation without one everything the caller can read.
- **What is found.** Each entry passes the catalog visibility rule
  (`item_model.md` §6). Unpublished documents are found only in the caller's
  own My files. There the same file uploaded again (name, type and size) is one
  entry with its count, and the copy of a quiz or report they still have
  (`item_model.md` 4.5) is that work: its type and its page. Every entry becomes
  a resource of the turn, to read, copy, use as a source or link.
- **Dates.** The turn's resource message says today's date (UTC), so "this
  week" can be counted.

All of these only read. A tool that changes something exists only where its
result is a draft the user then sees (`create_quiz`, `create_report`,
`revise_artifact`, `export_sandbox_file`); sharing, moving, renaming and
deleting stay with the user.

## Sandbox file work (`run_shell`, `read_resource`, `inspect_resource`, `materialize_sandbox_resource`, `export_sandbox_file`)

Exact work over a file (finding a code in a spreadsheet, filtering rows,
totals, producing a file) is shell work: reading a document's text and search
see only part of a long file. The shell is a BoMesh-owned Docker container, one per
conversation, recorded in `sandbox_sessions` (`provider = 'docker'`). It works
the same with every model provider; no provider container or file API is used.
Format knowledge lives in skills (see "Skills"), never in tools: the tools
are generic and the same for every format.

- **One resource concept.** A sandbox file is a resource like a document, and
  so is every document a search returned in the turn and the collection it
  lives in (nothing is granted: every read re-checks access): the
  resource tools take `resource_id` = the id of an available resource or a
  sandbox path (`~/…`, `/home/sandbox/…`, `/skills/…`). `read_resource`
  (`resource_id`, nullable `offset`, `limit`, `pages`) returns a document's
  text, indexed or not, page by page to its end: whole lines (one over 2,000
  characters is several) from `offset`, at most
  `BOMESH_MAX_RESOURCE_READ_CHARACTERS` (default 20 000) a call, with the
  lines shown, the total and the offset to continue from; a file that cannot
  be read says why. A collection has no
  text: `find_resources` finds what it holds. A resource can be
  named by its id, by its name, or by an id with a wrong character after the
  first block, when only one resource of the turn can be meant (models miscopy
  long ids); nothing outside the turn is reached. A sandbox text
  file's numbered lines (first 400 by default,
  with the total), a directory listing (≤ 200 entries), an image (an image
  document too) as image content (downscaled to a 1,568 px long edge), and PDF
  pages rendered in the sandbox with `pdftoppm` (≤ 4 per call) as image
  content; other binary files are refused with a hint to inspect them with
  code. `inspect_resource` returns metadata only (an Item's name, type, whose,
  dates, size and format; a Work artifact's state; a sandbox file's kind, size,
  type, lines or pages). Image content travels as one user message after the
  tool outputs, so every transport carries it. Files are created and changed
  only by code (`run_shell`); there are no write or edit tools.
- **File contract.** `~/inputs/` holds materialized resources, read-only for
  the `sandbox` user (root-owned files 0444 in a 0555 directory): uploads are
  never changed in place. Commands run in `~/work/` (scratch). Deliverables go
  to `~/outputs/`; only `export_sandbox_file` makes a file artifact (a quiz is
  `create_quiz`, "Quizzes in chat"; a report is `create_report`, "Reports in
  chat"), and it accepts files under `~/outputs/`
  or `~/work/` (the artifact name is the file's base name). `~/sources.json`
  lists the turn's sources (below).
- **`run_shell`** takes `commands` (1–5 strings) and `timeout_seconds`
  (integer or null, at most `BOMESH_SANDBOX_COMMAND_TIMEOUT_SECONDS`, default
  120). The orchestrator runs each command in order with one
  `docker exec … timeout <t> bash -lc <command>` as the `sandbox` user in
  `~/work`. Its `function_call_output` is JSON:
  `{"results": [{"exit_code", "timed_out", "stdout", "stderr"}…],
  "changed_files": [...]}`, `results` aligned with `commands` (the commands
  are not repeated), `changed_files` the home-relative regular files written
  during the batch (hidden paths excluded, at most 50). stderr and exit codes
  are verbatim. Each stream's full text is written to
  `~/work/.tool-output/`; the result keeps its head and tail within
  `BOMESH_SANDBOX_MAX_OUTPUT_CHARACTERS` (default 20 000 per call), and a cut
  stream adds `stdout_full`/`stderr_full` (the spill path) and
  `…_omitted_lines`, so the model can read the rest.
- **Every tool result is capped** at `BOMESH_AGENT_MAX_TOOL_RESULT_CHARACTERS`
  (default 24 000), cut at a line end; with a sandbox in use the full text is
  written to `~/work/.tool-output/<call id>.txt` and the notice names it.
  Sandbox tools may repeat an identical call in a turn (verification re-runs
  the same command); other tools may not. Calls of one conversation never
  interleave in its container.
- **The model knows the runtime before its first command.** The sandbox's
  guidance (the file contract, the tools, Python 3.12 and the installed
  libraries, LibreOffice and `pdftoppm`, no internet, files persist for the
  conversation, the command time limit) is placed in the instructions as
  `<sandbox>`, followed by the skills index as `<skills>`. Both are constant,
  so the instruction prefix stays cache-stable.
- **Image.** `deployment/sandbox/Dockerfile` (`python:3.12-slim` with pandas,
  numpy, openpyxl, xlsxwriter, matplotlib, python-docx, python-pptx, pypdf,
  reportlab, pillow, tabulate; LibreOffice calc/writer/impress, poppler-utils,
  Noto and DejaVu fonts; user `sandbox`, uid 1000), named by
  `BOMESH_SANDBOX_IMAGE`. Locally it is built with
  `docker build -t bomesh-sandbox:latest deployment/sandbox`; deployments use
  `ghcr.io/nguyenduy1910/bomesh-sandbox:sha-<7>` from the images workflow.
  When the daemon lacks the image, startup pulls it in the background and
  sandbox tools are offered once it is there; a failed pull leaves them off.
- **Isolation and limits.** Every container runs `sleep infinity` under
  `--init` with `network_mode=none`, the non-root `sandbox` user,
  `cap_drop=ALL`, `no-new-privileges`, not privileged, memory
  (`BOMESH_SANDBOX_MEMORY`, default `1g`, no extra swap), CPU
  (`BOMESH_SANDBOX_CPUS`, default 1.0) and PID (`BOMESH_SANDBOX_PIDS_LIMIT`,
  default 256) limits, and label `bomesh.sandbox=1`. Disk usage is not capped
  by Docker on every storage driver.
- **Warm pool.** At app startup (FastAPI lifespan, in the background) the
  sandbox connects to Docker and keeps `BOMESH_SANDBOX_WARM_POOL_SIZE`
  (default 2) pristine containers running. A first `run_shell` claims one —
  renaming it `bomesh-sandbox-<sandbox session id>` and storing its id in
  `provider_state.container_id` (Docker labels cannot change on a running
  container, so the name and the row are the claim record) — and the pool is
  replenished asynchronously. Only an empty pool starts a container on the
  request path. A claimed container never returns to the pool: tenant data
  never reaches another conversation.
- **Reuse.** The same conversation gets the same container on every turn and
  across backend restarts: the bound id is checked (and a stopped container
  restarted), then the session's container name, and only then a new one is
  claimed. A container is used only by the session whose name it carries.
  A new container is rebuilt from the session's durable manifest (and the
  newest expired session's) by materializing every still-readable resource
  again; a container lost mid-request is rebuilt once and the batch rerun.
  Concurrent claims for one session bind compare-and-set on
  `provider_state.container_id`; the loser discards its container.
- **Idle reaper and restart reconciliation.** Every 60 s, active sessions
  whose `last_used_at` (touched on every request that uses the sandbox) is
  older than `BOMESH_SANDBOX_IDLE_TTL_SECONDS` (default 1800) are marked
  `expired` and their containers removed; any claimed container not bound to
  an active session is removed too. On startup, warm containers of a previous
  process are adopted when they match the current image/limits (else
  removed). On shutdown warm containers are removed; claimed ones stay for
  reuse within the TTL.
- **No Docker, no sandbox tools.** If Docker or the image is unavailable (or
  `BOMESH_SANDBOX_ENABLED=false`), a warning is logged and the sandbox tools
  are not offered; chat works unchanged. All Docker calls run on the
  sandbox's own thread pool, never on the event loop.
- **Preparing a file returns its shell path.** `materialize_sandbox_resource`
  copies an authorized Item into `~/inputs/` (`put_archive`, read-only)
  under its own file name (prefixed with the first 8 characters of its
  resource id only when another resource already uses that name) and answers
  with `~/inputs/<name>`. A workbook (`.xlsx`, `.xlsm`) also arrives as one
  CSV per non-empty sheet beside it, every cell kept. A rebuilt container
  gets the same files again, exported artifacts included, from the manifest.
- **Export by home-relative path.** `export_sandbox_file` accepts `x`, `~/x`
  or `/home/sandbox/x` under `~/outputs/` or `~/work/`; other absolute paths,
  `..` segments and control characters are refused before any Docker call.
  The file is read with `get_archive`, must be a regular file no larger than
  `BOMESH_ARTIFACT_MAX_CONTENT_BYTES`, and is recorded through
  `ArtifactService.record_generated` as an Artifact (`kind: FILE`,
  `workspaces/{w}/artifacts/{a}`, linked to the conversation); its artifact
  joins the manifest. The file may hold anything the turn saw, so its
  `sourceItems` are the documents retrieval returned in the turn, the turn's
  attachments and every resource materialized into the sandbox (the ones
  the caller can read); a SPACE audience is then checked against them.
- **Checked before it is presented.** Export first runs generic present
  checks: the file opens (the `verify` script of the skill that declares the
  file's extension, when there is one), it holds no internal identifier
  (`ref_N`, `[[cite:`, `workspaces/{w}/items/` in text files, the XML parts of
  OOXML/ODF zips, or PDF text), and the turn read it back after its last
  write (the file itself, or a page rendered from it: same name stem, or in a
  folder named after it; running a renderer or a check script alone does not
  count). A failing check refuses the export once with what to fix; when
  the turn's nudges are used up the file is exported and the result carries
  the warning.
- **Sources in files.** Whenever the turn has evidence `~/sources.json` does
  not hold yet, the runtime writes it before a tool round that uses the
  sandbox (so its first command finds it) and after every round while a
  container is in use (a search alone never claims one):
  `{"sources": [{"id": "ref_N", "resource_id", "title", "file_name",
  "collection_id", "collection", "location", "page", "url"}]}` with `url` =
  `BOMESH_WEB_BASE_URL/doc/{item}`, `resource_id` the document's id (to copy
  it into the sandbox) and `collection_id` its collection's (to list it).
  Files cite documents by title and that link, never by `ref_N`; in-chat
  citations are unchanged.
- **Finish checks.** When the model answers, generic finish hooks may send it
  back once more with one developer note: files written under `~/outputs/`
  this turn were never exported, or exported outputs were never verified. At
  most 2 nudges a turn (present and finish checks together). The answer text
  that preceded the nudge becomes a note in the client's flow, like any text
  followed by an action, so a finish nudge asks the model to write its
  complete answer again (what the file holds, not what it checked or fixed).
- **Budgets.** A turn with file work uses its own limits:
  `BOMESH_AGENT_FILE_WORK_MAX_MODEL_TURNS` (40), `…_MAX_TOOL_ROUNDS` (36),
  `…_MAX_TOOL_CALLS` (60) and `…_MAX_TURN_SECONDS` (600); a chat turn has
  `BOMESH_MAX_MODEL_TURNS` (12), `BOMESH_MAX_TOOL_ROUNDS` (8) and
  `BOMESH_MAX_TOOL_CALLS` (20): room to list a folder, read several files in
  full and still start a quiz. When a budget is spent the runtime emits `runtime_limit`
  (`steps`, `tool_calls` or `deadline`), adds a developer note, executes only
  `export_sandbox_file` (a few calls), and the last wrap-up step has no tools:
  the turn presents the valid outputs it has and answers with what is
  unfinished instead of failing. A command that times out or is killed for
  resources emits `runtime_limit` `command_timeout` / `resources` once a turn.
  The client shows a quiet note by `limit`; it is not stored.
- **Context.** Within a turn, old images are elided first, then old large
  tool outputs (their first line and the spill path are kept); the three
  latest results and every skill read in the turn stay whole; only then are
  whole old interactions dropped. Elision steps down to 60 % of
  `max_tool_context_characters` so the cached prefix changes rarely.
- **Editing a file is a turn.** A conversation keeps one artifact per file
  name, so exporting a file under a name it already holds is that artifact's
  next revision. Asking for changes to a file in chat — whatever its format,
  Markdown and CSV included — is always a turn: ConverseConversation
  `editArtifact` names the file the message asks to change (the web composer's
  "Đang sửa" file); it must be a FILE of this conversation, not deleted or
  GENERATING, and file work must be on. The turn gets the file as a resource
  of its input, and a note for the model (not stored with the message) asks
  it to change that file and export it under the same file name. The stored
  question is the user's text alone. Hand edits of a text file are
  CommitArtifact; ReviseArtifact is for Work's artifacts only.
- **Clients see what matters to the reader.** The `run_shell` `function_call`
  (its `commands` argument) and its `function_call_output` (the JSON above)
  are the one canonical shell record for the model and the web client; no
  container id or host path ever appears in them. While a turn works, the web
  chat shows one flow in output order — say, do, say, answer — and nothing on
  screen moves: new output only appends. Assistant text is written where it
  arrives; it reads like the answer until an action follows it, and then the
  same text settles into a note (a change of style, never of place). Text the
  provider marks `phase: commentary` (it reaches the client unchanged) is a
  note from its first word (never sharing an entry with answer text) and
  joins the flow whole once it is written, wherever it was written — above a
  search, above work that is never shown, between two steps of it — so the
  reader always sees what is being done, in the model's words. What a note
  is about decides, not what follows it: a technical note — code or markup,
  paths and code file types, the tools and libraries the work runs, commands
  run again, errors it fixes (web `technicalNote`) — never shows. The live
  row never carries note text. Only actions the reader can use are rows: a
  search (its query as the arguments stream, then its documents as cards —
  `tool_completed.sources`, opening the Original at the found passage, its
  `highlights` marked) and a read of a document. The work behind an answer or
  a file — the sandbox, a skill's instructions, code and its output, looking
  at a sandbox file, exporting it — is never shown: the answer and the file
  card are its result, a failed command only makes a failed turn say its file
  work stopped, and while such a step runs the last row only says the
  assistant is working. The last row says "Thinking" when nothing is being
  written or run and the answer is not finished yet (while a finished answer
  is stored, before `response.completed`, nothing shows under it). A later
  search adds its own note, action and cards. Cited documents' cards carry
  the answer's source numbers. Once the answer is
  complete everything before it folds into one line — "Searched your
  knowledge · Read Hybrid Work Policy · Created a file" — that opens it again
  (an answer that stops short keeps it open); a search then lists only the
  documents the answer cites, the others it found behind one link, since
  retrieval returns near matches, not sources. Nothing the reader sees moves
  for it: an answer completed in view folds only what is out of view, and the
  rest as it leaves the view, the scroll position making up for what folded
  above (a search keeps its cards until it folds; a newer turn folds the rest
  at once); an answer opened later shows folded at once. No counts or timings
  are shown or sent (documents, passages, collections, seconds): the flow
  names what was done and found, and nothing is aggregated to draw it.
- **Answer reveal.** Text appears in units that are ready — a sentence, a
  line, a table row, a closed formula — never token by token, each fading in
  once (160 ms, opacity only; none with reduced motion). What is on screen is
  always a prefix of the text that means exactly what it shows: it never ends
  inside syntax, so nothing shown is removed, moved or re-styled as the rest
  arrives. What a kind of content shows while written follows from its
  properties in one table (`KINDS`: readable while partial, stable, cost,
  interactive), never from its name: readable and stable content streams by
  its natural unit; anything else — a formula, a diagram, any kind not in
  the table — keeps a placeholder of about its height (`aria-busy`) until it
  closes, then shows whole; a code block's Copy waits until it closes. The
  first unit shows as soon as there is one; when the next boundary is slow a
  unit may end at a clause (250 ms) and then at a word (400 ms), so the screen
  never stands still for long while text waits. When the stream ends,
  whatever is left shows at once, and the unit wrappers go (never while text
  in the answer is selected), leaving exactly the stored DOM. The text is
  never read out piece by piece: the answer is `aria-busy` while it streams,
  and how it ended is announced once ("Answer complete", "Stopped", …). The
  server never batches text for this: every delta is sent as it comes.
  Formatting: two heading levels, fixed table columns decided by the header
  (later rows never move a column; long cells wrap), code blocks with their
  language and Copy, and GitHub alerts (`> [!WARNING]`) as callouts. A
  `refusal` part is shown as the answer's text. Implementation status: the
  stored message text skips refusal parts (`MessageItem.text` joins output
  text only), so a refusal shows while it streams but not after a reload.
- **One renderer, one dialect.** A streamed answer and the stored one render
  through the same path (the answer cut into the pieces it is written in), so
  a stream ends as exactly the stored answer and replacing the live copy
  swaps no DOM. The chat's Markdown is CommonMark + GFM without what would
  change text already on screen as more arrives: no setext headings (a `---`
  under text is a rule), no GFM footnotes (a `[^id]` call is a superscript
  number by first appearance, its `[^id]: text` definition that number and
  text where written), a list item's looseness is its own (a later blank line
  never re-renders an earlier item), a full or collapsed reference is its text
  locked until its definition line is complete, a shortcut reference stays
  text, and `<br>` is a line break (other raw HTML stays text).
- **Notes, not stored.** The base instructions ask the model to say in a
  sentence, in the user's terms, what it will do before a tool call and, when
  results lead to more work, what it found and what comes next — never code,
  commands, the sandbox, instructions files or paths, and no note at all for
  work with no meaning to the user; the answer never says it ran code or used
  a sandbox. Only the final answer is stored (`final_answer_text`); notes live
  in the stream.
- **Found documents are facts, not context.** `tool_completed.sources` lists
  the documents of a tool's `Evidence`, ≤8, in result order: `item`, `title`,
  `mime_type`, `file_name`, `collection` (the parent collection's name),
  `update_time`, and the document's best passage as a content reference:
  `revision`, `structure_version`, `refs`, `quote`, `location` and `page`. The
  document facts come from the retrieval re-check itself (`ReadScope.recheck`
  returns them with the visibility answer, one primary-key query), so a search
  adds no round trip. Retrieval returns only what the caller can read, so a
  card never reveals more than the answer could cite; the list is transient
  (not stored with the message).
- **File cards survive a reload.** The answer text that follows an export
  carries a `bomesh:artifact` annotation per saved revision (agent
  `ArtifactProjection`, beside `CitationProjection`), so the web client
  rebuilds the card from the stored turn, not only from live tool progress.
- **Exported files are cards, not links.** The export result tells the model
  the user already sees a download card, so the answer names the file
  instead of inventing a path.

## Quizzes in chat (`create_quiz`)

Asking in chat for a quiz ("quiz me on these", "ten hard questions on
chapter 3", "test me on normal forms") makes the same QUIZ the Work module
makes (`api_design.md` "Artifact", "Quiz"): the turn only asks for it, and
never writes the questions itself.

- **Offered with the Work module.** `create_quiz` is registered with every
  agent (it needs no sandbox, so it is offered whether or not one is
  available) and offered in a turn whose mode lists it, only while the
  workspace's Work module is on, read from the workspace the converse request already opened. Its
  description says when to use it — a quiz, test, practice or review
  questions to take in the app, not a quiz as a file (file work with the
  `quiz-writing` skill) — that the generator writes every question with
  the `quiz-writing` rules, checks them in code and solves every question
  again by an independent check before the quiz is shown.
- **Input.** `document_ids` (0–10 resource ids of documents among the step's
  resources, as `read_resource` resolves them: attached, referenced, or found
  by a search or a listing in an earlier step, indexed or not; a collection, a
  sandbox path or
  any other id is `invalid_input` before anything is created). PDFs among them
  are opened first (`create_report` too, at most 20 s, the parse kept for the
  generation): scans the text-in-pictures service cannot read now are named in
  a `failed_precondition`, so the agent leaves them out and tells the user,
  since a generation never writes without a source whose text is unknown. `title`,
  `question_count` (1–40, the number the user names, or null — the web's
  *Auto*: no `Questions:` line, the generator writes as many as the material
  supports), `difficulty` (`easy`, `balanced`, `hard`, or null),
  `template` (the key of a QUIZ template, or null) and `focus` (text or null).
  A template applies only when the turn's message holds its title, as its
  tile writes it ("Quick check: …"); one the model picks for a plain request
  is ignored. It is expanded as its tile on the web did: its `Questions:` and
  `Difficulty:` lines apply where `question_count` / `difficulty` are null
  (difficulty otherwise `balanced`). In a conversation scoped to exactly one
  space the caller is a member of, the quiz is made in that space (`space`,
  audience `PRIVATE`). Practice versus timed mock exam is chosen on the
  quiz's cover when it is taken (it was never server data).
- **Documents or a topic.** With no document the quiz is on a topic alone and
  `focus` is required (neither is `invalid_input`). CreateArtifact then has no
  `sourceItems` and the `Focus:` line is the request: the generator searches
  the library the member can read and grounds every question in a passage it
  found; a topic the library holds nothing about fails the artifact with a
  reason the member reads (`FAILED_PRECONDITION`), and the `practice` mode
  tells the member to attach a document instead.
- **One CreateArtifact, as the converse request.** The tool hands the
  validated request to the request-scoped `WorkCreator` port
  (`ArtifactWorkCreator`, built per turn by `AppRuntime.chat_service` from the
  converse request's own `RequestContext`, so its audit event carries the same
  actor, session and IP address as a quiz made on the web), which calls
  `ArtifactResourceService.create` with `kind: QUIZ`, `displayName` = the
  title, `sourceItems` = the documents and `generationInstructions` = the
  optional `Questions: N`, `Difficulty: …` and optional `Focus: …` lines the web client
  writes (written and read by `QuizSettings` in the artifacts' `quiz.py`),
  and `conversation` = the turn's own (a report's too): its page goes on in
  that conversation (*Keep chatting*). The
  service owns every rule — `artifacts.create`, the Work module
  (`MODULE_DISABLED`), each source a DOCUMENT the member can read now
  (`PERMISSION_DENIED`), `requestId` and the audit event — and its refusals
  reach the model as tool errors (`invalid_input`, `failed_precondition`,
  `forbidden`, `not_found`) it explains to the member. The tool holds no
  database access and no generation logic.
- **One quiz per call.** The `requestId` is a UUIDv5 of the agent turn's id and
  the provider's `call_id`, so executing the same call again replays the
  stored operation instead of making a second quiz. The guarantee covers one
  call in one turn: a retried or edited message is a new turn and may make a
  new quiz, and an identical second call in the same turn is refused by the
  duplicate-call guard before it runs.
- **Returns when writing starts.** CreateArtifact returns its Operation with
  the artifact already `GENERATING`; the tool then reports it as the
  `artifact` tool progress (`tool_progress` `data.artifact` = `{id, kind:
  "QUIZ", title, operation}`, `id` the artifact ID and `operation` its
  `operations/{id}`; an exported file's carries `{id, title, file_name,
  mime_type, revision, size_bytes, updated_at}`) and tells the model the
  member already sees a quiz card. The writing, the code checks, the rewrites
  and the independent solve run as the artifact's operation; a failure there
  (no readable text, nothing in the library for the topic, no question that
  passes) is the artifact's `FAILED` state, not the turn's.
- **Its questions are the artifact's, not the turn's.** The web client opens
  the quiz beside the thread when the `artifact` progress names it, and shows
  its questions as they are written from `Artifact.quizDraft`
  (`api_design.md` "Artifact", Quiz, *While it is written*). The chat stream
  carries none of them: its events, their order and the agent loop are the
  same as for any other tool. Leaving the conversation does not stop the
  writing; the message box's Stop does (CancelOperation), together with the
  answer when that is the one that started it.
- **Linked to the answer.** The port remembers every artifact it started; when
  the turn is stored (`finish_turn`, also when it was interrupted or failed)
  they join the exported files in the assistant message's `artifacts[]` (the
  `message_items` `artifact` relation), so a reloaded conversation lists the
  quiz too. The web client shows an artifact of kind `QUIZ` as a quiz card that
  opens `/work/{id}` instead of the file panel.

## Reports in chat (`create_report`)

Asking in chat to write, draft, outline or continue a course report, project
report, essay, thesis or internship report makes the same report the Work
module makes: a `DRAFT` artifact whose `generationInstructions` carry a
`Report:` line. The turn only asks for it; the outline, the chapters and the
references are the report generator's. A short answer stays an answer and a
file made in the sandbox stays file work.

- **Same port, same gate.** `create_report` is the second tool of the
  `WorkCreator` port: registered with every agent, offered only while the
  Work module is on, no sandbox needed. Everything said of `create_quiz` about
  the converse request's context, the service owning every rule, refusals
  reaching the model, the `requestId` (a UUIDv5 of turn and call in the tool's
  own namespace) and the link to the answer holds here.
- **Input.** `title` (the topic, in the user's language), `type` (`auto`
  unless the user names the kind; otherwise a report profile key such as
  `course`, `project`, `thesis`, `internship` — any key matching
  `^[a-z][a-z0-9_-]{0,31}$`, so a new profile needs no change in the tool),
  `document_ids` (0–10 documents of the step's resources to write from),
  `draft_document_id` (the user's own unfinished text to continue, a document
  of the step's resources, or null), `layout` (the page layout read from a
  department's sample — the report header's `layout` keys `font`, `size`,
  `line`, `top`, `bottom`, `left`, `right`, `page_number`, `header`, its
  schema generated from the header model — or null) and `requirements` (the lecturer's or the
  user's requirements and the agreed outline, verbatim, or null). `type` is
  `auto` or the key of a DRAFT template. A collection, a sandbox path or an
  id the step does not have — as a document or as the draft — is
  `invalid_input` before anything is created.
- **The request it makes.** `ArtifactResourceService.create` with `kind:
  DRAFT`, `displayName` = the title, `sourceItems` = the documents plus the
  draft document (once) and `generationInstructions` written as the web's
  report request did: the template's request lines (`Report: <type>`), then
  `Layout: {…}` when a layout was given (validated against the header's
  layout first), then `Continue: <draft item id>` when a draft was given, then
  the requirements as written. The request lines come first: the server reads
  the first occurrence of a key, so nothing in the requirements can replace them.
- **Returns when writing starts.** The tool reports `data.artifact` = `{id,
  kind: "DRAFT", title, operation}` and tells the model to say in one sentence
  that the report is being written and is opened from its card. The web client
  shows the card, which opens `/work/{id}`: the report is written there chapter
  by chapter (each saved as its own revision), checked and downloaded as Word.
  A run that fails or is cancelled is the artifact's state, not the turn's.

## Assistant modes

A conversation has one mode (`Conversation.mode`, set on CreateConversation,
default `ask`, never changed). New chat's Ask, Practice and Report are three
modes of the same agentic conversation: the user talks freely, every turn is
a Converse turn, and a mode only chooses the turn's tools, adds its
instructions and preloads its skills.

- **A mode is data.** One Markdown file per mode
  (`backend/bomesh/agent/modes/builtin/<name>.md`): YAML frontmatter `name`
  (the key, the file's name), `title`, `description`, `placeholder` (New
  chat shows them verbatim; Vietnamese built-ins), `order`, `requires`
  (workspace modules), `tools` (the agent tools it offers), `skills` (skills
  preloaded in full), and what waits under the composer: optional `templates`
  (`QUIZ` or `DRAFT`: the kind whose ListArtifactTemplates entries are its
  starters) or `examples` (at most 6 example questions: `title`, `prompt`,
  `icon`, `tone`; the workspace's own starter prompts for the caller replace
  them), then the mode's
  instructions as the body. A `ModeRegistry` merges `ModeSource`s like the
  `SkillRegistry` (an earlier source wins a name clash, a malformed file is
  logged and skipped, cached until reload); composing the agent fails when
  a mode names a tool the runtime never registers or a skill that does not
  exist, or when `ask` is missing. Adding a mode is adding a file: no code
  names `practice` or `report`, and the web renders what
  `WorkspaceAssistant.modes` lists.
- **Built-ins.** `ask` (no body, no preloaded skill; its tools are
  `knowledge_search`, `find_resources`, `inspect_resource`, `read_resource`,
  `create_quiz`, `create_report`, `revise_artifact` and the sandbox tools, so
  what was made in Ask is changed there too: "ten more", "make question 3
  harder"); `practice` (`requires: [work]`, templates `QUIZ`, tools
  `knowledge_search`, `find_resources`, `inspect_resource`, `read_resource`, `create_quiz`,
  `revise_artifact`, preloads `quiz-writing`): a study partner that makes a
  quiz, explains answers from their sources, changes questions with
  `revise_artifact` and makes the next round on what was missed; `report`
  (`requires: [work]`, templates `DRAFT`, tools as practice with
  `create_report` instead of `create_quiz` plus `run_shell` and
  `materialize_sandbox_resource` to read a sample's page layout, preloads
  `student-report`): plans the outline with the user, starts the report, then
  changes it section by section and paragraph by paragraph. Both ground every
  fact on the sources and keep what is missing a `[CẦN BỔ SUNG: …]` gap.
- **Available.** A mode is offered (`WorkspaceAssistant.modes`) when every
  module it requires is on and, for a mode with templates, the workflow of
  their kind (`quiz`, `draft` in `WorkspaceSettings.workflows`; none listed =
  all on) is on. CreateConversation with a key that names no mode is
  `INVALID_ARGUMENT`; with a mode not offered now — and every Converse of a
  conversation whose mode is no longer offered — `FAILED_PRECONDITION`
  `MODE_UNAVAILABLE`.
- **Constant per conversation.** The turn's tools are the mode's `tools` in
  registration order, narrowed by file work and the Work module; the body is
  a `<mode>` section right after the base instructions, followed by one
  `<skill name="…">` section with the full `SKILL.md` of each preloaded
  skill; the `<skills>` index (with a sandbox) still lists every skill. A mode
  without sandbox tools binds no sandbox and gets the chat budget, and its
  conversation's files are not changed (`editArtifact` is
  `FAILED_PRECONDITION`). Since the mode never changes, the request prefix
  stays cacheable.
- **The conversation's artifacts.** When the turn offers `revise_artifact`,
  the turn's developer resource message lists the caller's Work artifacts
  (every kind but `FILE`) that active answers of the conversation link
  (`<artifacts>`: id, kind, title, state, revision), first linked first.
  `read_resource` with such an id reads it through the Work port (owner only;
  content from a source the owner cannot read now is `forbidden`): its state,
  revision and current text — a quiz as numbered questions with options,
  answer, explanation and source (the number `Replace: N` names), a report as
  its outline (`§N`, which sections are empty or have gaps) and every block
  numbered `N.B` (what `Write: N` and `Paragraph: N.B` name), other text as
  stored with links printed as labels.
- **`revise_artifact(artifact_id, instructions)`.** Generic over kinds: the
  artifact must be listed for the turn (or started in it); the tool names the
  request lines each kind reads, the mode and its skill say when to use which.
  Its result tells the agent not to promise a total when questions are added:
  the documents may hold no more facts to ask about. It calls
  `ArtifactService.revise` through the Work port as the converse request
  (`artifacts.revise`, owner only, `FAILED_PRECONDITION` while `GENERATING`,
  audited `ReviseArtifact`), with `requestId` = UUIDv5 of the turn and the
  call (`bomesh.agent.tools.revise_artifact` namespace), so executing the same
  call again replays its operation. It reports the `artifact` tool progress
  (`{id, kind, title, operation}`) and the answer links the artifact, so the
  card follows the new revision.

## Skills

A skill is a folder in the open Agent Skills layout: `SKILL.md` (YAML
frontmatter `name` (kebab-case, the folder's name), `description` (at most
1024 characters: what it does, when to use it and, when a neighbour is
confusable, when not), optional `license`, `compatibility`, `allowed-tools` and
`metadata` — a string-to-string map whose recognized keys are
`file_extensions` (comma-separated, e.g. `".xlsx, .xlsm"`) and `verify` (a
script path inside the skill) — plus the instructions), and optional
`scripts/`, `references/` (long material, each file linked directly from
`SKILL.md`, no file linking onward) and `assets/` (data). Any other
frontmatter field, or a non-string metadata value, fails validation.
Built-in skills (`backend/bomesh/agent/skills/builtin/`: `xlsx`, `docx`,
`pptx`, `pdf`, `data-analysis`) teach cheap inspection, the libraries to use,
a quality checklist and a verification recipe (render with LibreOffice, look
at the pages, recount, re-open), with mechanical helpers in `scripts/`. The
built-in `quiz-writing` teaches writing and reviewing grounded multiple-choice
questions and laying a quiz out as a file; its description names its
neighbours (`create_quiz` for a quiz taken in the app, `student-report`, the
format skills for files without questions), and it is preloaded by the
`practice` mode, so its `SKILL.md` stays a short procedure. Its question rules
(grounding in retrieved passages only, one defensible answer, distractors and
why, the three levels — quick check, mock exam, go deeper: purpose, thinking,
mix, explanation — explanation, language, formulas) live only in its
`references/question-rules.md`, which QUIZ generation (`api_design.md`
"Artifact", "Quiz") also reads into its prompt; `references/examples.md` holds
good and bad pairs in Vietnamese and English for the agent; the starts the app
offers are data in its `assets/templates/`. The rules marked *checked* there
are enforced by the generator's code, not only asked for. The built-in
`student-report` does the same for a
student's academic document: `references/writing-rules.md` (grounding, what
stays a gap, style, coherence, references) and one profile per document type
under `references/types/` (a YAML header — the type's key, its name, the
cover keys, the front parts, the number of chapters, the quick requests of
its editor — and the structure the outline is planned with). Report
generation reads both from the built-in skill folder, and a suggested edit
(SuggestArtifactEdit) the parts "What stays a gap" and "Style" of the rules,
so a new type of document is a new file there and no code.

- **Sources and precedence.** A `SkillRegistry` merges `SkillSource`s (user,
  then organization, then built-in; the first wins a name clash), validates
  every skill on load (a malformed one is logged and skipped) and caches.
- **Progressive disclosure.** Only `name` and `description` of every skill
  reach the model, as the static `<skills>` index (budget
  `BOMESH_AGENT_SKILLS_INDEX_MAX_TOKENS`, default 1200; lines beyond it are
  dropped with a warning). Every skill is copied read-only to
  `/skills/<name>/` when a container is bound, and the model loads one by
  reading `/skills/<name>/SKILL.md` with `read_resource` (or the shell). No
  skill tool exists. The base instructions (`agent_base.md`, file work) ask
  for every matching skill: a content skill (`quiz-writing`,
  `student-report`) whenever the work writes or reviews its subject, in the
  reply or in a file of any format, plus the format skill of each file built
  or edited; minutes, CVs, letters and the like take the format skill alone,
  and `student-report`'s description excludes them, defence slides and plain
  reformatting.
- **Observed.** The first read of a skill in a turn is recorded on the turn
  and reported as tool progress `{"skill": name}`; the client shows "Read the
  instructions" without the name.
- **Trigger eval.** Whether the agent reads the right skill, and leaves it
  alone on near misses, is measured outside CI through the agent itself
  (`backend/eval/README.md` "Skill triggers"): every skill has at least three
  prompts that must trigger it and three near misses.

## Web conversation client

The web chat (`/chat`, `/chat/[conversationId]`, `/chats`) consumes the `ConverseConversation` OpenResponses SSE
stream and lists conversations through the Conversation resource. The model
context is the server's copy ("Conversation state"); the browser never sends
history.

- **An answer keeps streaming across pages and reloads.** The live answer
  belongs to the client chat runtime, not to the page, so moving between chats
  or to the chat list does not stop it. The turn belongs to the server, not to
  the client: opening a conversation whose last question has no answer yet
  watches it (`WatchMessage` from the start), so a reload, a second tab or
  another device shows the answer still being written; `TURN_NOT_RUNNING` shows
  the question as not answered, with *Answer now*. A stream that breaks before
  its terminal event is watched again from the last `sequence_number` read,
  with retries while the server can't be reached, before the answer is said to
  be cut short.
- **One identity from send to stored.** The client generates the question's
  `clientMessageId` and keys the turn by it, so the question and the answer
  being written are the same rows (no re-mount) before and after the server
  stores them. A new chat chooses its `conversationId` the same way: the
  thread opens at once while CreateConversation (and filing it in a project)
  runs before the turn is sent.
- **The stream is the stored turn.** When the reply ends the client writes the
  question and the answer (text, citations, artifacts, state) into its copy
  of ListMessages from the stream itself; the live copy is released only once
  that copy holds the answer. ListMessages is read again only after
  `replaceFromMessage`, whose superseded messages the stream does not name,
  and after a turn that did not complete (stopped, failed, or the connection
  lost): the client keeps its partial copy and reads ListMessages again (with
  retries) until the server's copy holds it. A read that returns after a
  newer turn of the conversation started is dropped, never written over it.
- **Work line.** Built only from the turn's items and runtime facts: function
  calls the runtime started (a `run_shell` call with its output is a shell
  run), and the turn's start/finish time. On save the live runtime activity is
  settled into a small `workLog` (tool, outcome, result count) so a restored
  answer still says what ran. "Show how answers were found" off hides it.
- **Retry and variants.** Retry is a new request for the same question —
  again, with "more detail" / "shorter" appended to the sent text, or after
  clearing the conversation scope ("Search all knowledge") — sent with
  `replaceFromMessage` = that question, so the server supersedes the previous
  attempt. Earlier attempts stay on the message as variants (‹ 1/2 ›);
  feedback is per attempt. Continuing after selecting an older variant still
  continues from the latest attempt on the server.
- **Stopping and continuing.** A stopped answer keeps its text and shows a
  quiet "Stopped" with one action. On the latest answer, when it has text,
  that action is Continue: a new turn whose message is "continue" — the
  stopped answer stays in history (above), so the assistant picks up from it
  and cites what it relies on, searching again when it needs to. Retry sits
  beside it as an icon and writes the answer again from the start. An older
  stopped answer offers Retry alone.
- **Editing a question** replaces its answer and drops every later message,
  after a confirmation when later messages exist; it and "Answer it now" (an
  unanswered question) send `replaceFromMessage` the same way.
- **Partial access.** Citations of stored answers are re-checked on read;
  citations the reader can no longer open are dropped with a lock hint, and
  an answer built only from such documents is hidden behind a "you can't
  access this" call-out.
- **Sharing** a chat is a link (`workspaces/{w}/shares/{s}`, `kind: SHARE`,
  `target` = the conversation, audience `PUBLIC` or `INVITED`; `api_design.md`
  §4 "What a link shows"). The conversation itself stays its owner's: every
  method on it is owner-only. The link shows the answered turns it took, read
  only, at `/s/{token}`; what is asked later appears after RefreshShare. What
  rests on a document that may not leave the workspace is withheld, which is
  why each turn stores every document whose content the assistant opened, cited
  or not (`message_items` `read`: read in full or in part, copied into the
  sandbox the turn used, or a Work artifact read). Search results that were
  neither opened nor cited are not recorded, and answers stored before this
  record existed are judged by their citations and attachments alone. Work is
  shared by a link of its own.

Implementation status: the Message resource has no `workLog`, follow-up
suggestions or question attachments yet, so the web client shows the work
line and attachment chips only for turns streamed in the current page
session, and no follow-up chips.

## Links in an answer

An answer that is a file (find it, open it, send its link again) links its
title: `[title](/doc/{item})`, `/work/{artifact}` for a quiz or a report,
`/knowledge?kb={item}` for a collection.
The model writes one form, `/doc/<id>`; `answer_links.py` reads each link's
target while the text streams, before it is shown or stored:

- a target naming a file of the turn (its resources and the conversation's
  Work) by id, or by the first block of a miscopied id, becomes that file's
  address; the copy of a quiz or report opens the work itself while that work
  exists;
- an address that opens nothing (`sandbox:`, `file:`, a path in the sandbox)
  is resolved the same way, then by the link's title; one that names nothing
  keeps only its text in the client;
- every other target (the web, a passage's deep link, a file an earlier answer
  linked) stays as written. A link grants nothing: the page checks access.

Only the target is held back, until its `)`. A shared conversation shows the
titles without links, and copying or downloading an answer writes full
addresses.

## Citations in an answer

- **Deterministic targets.** Retrieval gives every passage a `ref_N` and the
  model context shows each with its title, `Location:` and, when set,
  `Page:`. The model only writes `[[cite:ref_N]]`; everything a citation
  holds comes from that passage's evidence, never from model text: the
  document, the `revision` it read, the `structure_version` of its Structured
  Document, the block `refs`, the plain-text `quote` (≤280 characters), the
  `location` label and the `page` (only when the parsed bytes are the bytes
  the Original preview shows). A marker is one or two `[`, an optional
  `cite:`, a reference and one or two `]`: the model is asked for
  `[[cite:ref_N]]`, but models also write `[[ref_N]]`, `[cite:ref_N]`,
  `[ref_N]` or close a double bracket with one, and each of these naming an
  issued reference is that citation. So is one in OpenAI's own marker
  (`cite` and its references between the private-use characters U+E200,
  U+E202 and U+E201), of which nothing is ever shown. A `cite:` marker naming no issued
  reference is dropped; any other bracketed text is prose. The stream holds
  back only a run that can still become a marker (brackets then a prefix of
  `cite:` or of an issued reference, ≤ 64 characters): any other character
  releases it at once (`[3`, `[Điều 5]`), so rewriting markers never stalls
  the answer and then bursts. A marker still open when the text ends is read
  as written.
- **The claim decides what a citation shows.** The claim a marker closes is
  the answer text since the previous marker on its line (a line too short to
  say anything takes the line before; markers written back to back share one
  claim). Two generic steps compare its words with the issued passages, with
  no model call and nothing tied to a language or document type (words
  weighted by rarity among the turn's passages, numbers and codes double):
  the citation moves to another issued passage *of the same document* when
  that one states clearly more of the claim (≥ 50 % of its weight and 25
  points more than the named one) — the model often names the chunk next to
  the one stating it (rows of a table cut into chunks); the document itself
  stays the model's choice. Its `quote` is then the window of the passage
  (≤ 280 characters, from the start of its sentence) that states most of the
  claim, not the passage's first characters.
- **Stream and storage.** Each marker becomes a `bomesh:document_citation`
  annotation `{id, reference, number, item, title, revision,
  structure_version, refs, quote, location, page, original_url}` whose
  `start_index` is the marker's `[` in its part; the stored answer keeps one
  `message_citations` row per cited passage and quote (`Citation` in the
  API) with `markers`, the offsets (code points) in the stored, trimmed text
  of the markers it stands behind (counted across the answer's parts), so a
  reload shows and opens exactly what streamed. The target is immutable:
  processing the document again or adding revisions never moves it.
- **One number per document.** The reader-facing `[n]` is assigned per
  *document* on first use (`CitationReferences`). Several passages of one
  file are one source: they share its number, and a passage cited right after
  another of the same file adds no second visible marker — its annotation
  points at the marker already shown, yet carries its own `refs`.
- **A marker opens what was cited at it.** Clients place each marker's
  citations by offset (the stream's `start_index`, a stored citation's
  `markers`; code points, converted to the client's string units) and never
  by number alone: pressing a marker opens the document's Original preview at
  the passage cited there, its label names that passage's location, and the
  panel steps on through the answer's other citations. A `[n]` no citation
  stands behind stays text. Answers stored before `markers` was kept open
  their document's first passage.
- **Clients group by document.** The sources list shows each cited document
  once with its cited passages (`quote`, `location`), shown without a request.
  Clicking one opens the document's Original preview of the cited revision
  with its `highlights` marked (PDF boxes or sheet cells; the quote in a text
  file); the panel steps through the document's other citations
  (`document_viewer.md` "Citations open in the Original").

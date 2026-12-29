# Document Items: creation, content and states

Status: target contract for DOCUMENT Items. Field-level contract:
`openapi.yaml` (Knowledge); method catalogue: `api_design.md` §5; domain
decisions: `item_model.md`.

## Model

A document is an Item with `itemKind: DOCUMENT` whose `parentItem` is a
COLLECTION (a root collection, a nested collection, or the caller's PERSONAL
collection). Its output `itemType` is the file class of its content (`PDF`,
`WORD`, `PRESENTATION`, `SPREADSHEET`, `MARKDOWN`, `HTML`, `PLAIN_TEXT`,
`DATA`, `IMAGE`, `AUDIO`, `VIDEO`, `ARCHIVE`, `OTHER`; `item_model.md` §4.11),
fixed at creation and shared by every revision. Its bytes are immutable
revisions (`item_revisions`). Viewing
shows the revision's own file (`GetItemPreview`, document_viewer.md) as soon
as its content is AVAILABLE, processed or not; its Structured Document — what
search, the assistant and citations read — is derived by
processing ("Structured Document").

```text
COLLECTION
    -> DOCUMENT Item (contentState PENDING on creation)
        -> revisions/{n} (stored original; revision 1 on upload)

IngestionRun (separate, explicit) -> processes DOCUMENT Items
```

The upload is not a public resource. `item_uploads` is a private one-to-one
ledger keyed by the Item: no public upload ID, no multipart parts, no abort
operation. The signed `uploadUri` is temporary transport state.

## Methods

| Method | HTTP | Permission / rule |
| --- | --- | --- |
| CreateItem | `POST /api/v1/workspaces/{workspace}/items` (`requestId`) | `items.create` on `parentItem` |
| CreateItemMedia | `POST /upload/api/v1/workspaces/{workspace}/items` (multipart) | same as CreateItem |
| CompleteItemUpload | `POST …/items/{item}:completeUpload` | creator |
| GetItem | `GET …/items/{item}`; `?alt=media` → 302 to the signed original of the current revision | `items.get` |
| ListItems / SearchItems | `GET …/items` (`filter` on `parentItem`, `ancestors:`, `document.*`) / `POST …/items:search` | `items.list` / `items.search`, visible items only |
| UpdateItem | `PATCH …/items/{item}` (document metadata) | `items.update` |
| DeleteItem / UndeleteItem | `DELETE …/items/{item}` / `POST …:undelete` | `items.delete` / `items.undelete` |

Permissions are resolved on the document's governing collection (workspace
grants plus direct or inherited user/group bindings). A document is visible
when it and its ancestors are `ACTIVE`, the caller holds `items.get` there,
and it is `PUBLISHED` (or the caller holds `items.update` there). Deleting an
ordinary knowledge document needs `items.delete`, not collection ownership or
upload ownership. A `CONVERSATION_ATTACHMENT` lives in its owner's PERSONAL
collection and stays owner-only; referencing an existing knowledge document
from chat does not change its purpose or placement.

## Creation

`CreateItem` reserves a document and returns a signed upload target:

```json
{
  "itemKind": "DOCUMENT",
  "parentItem": "workspaces/w/items/c",
  "displayName": "annual-report.pdf",
  "document": {
    "fileName": "annual-report.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 1024000,
    "purpose": "KNOWLEDGE"
  }
}
```

The response is the Item with `itemType: PDF` (the class of the declared
`mimeType` and `fileName`), `document.contentState: PENDING`,
`publicationState: PUBLISHED`, `indexingState: PENDING` and an output
`uploadUri` (shown to the creator while `PENDING`). The client PUTs the bytes
to `uploadUri`, then calls `CompleteItemUpload`, which validates the stored
object (existence, size, MIME type, file class) and makes `contentState`
`AVAILABLE`, or `FAILED` when the object does not validate; content whose
validated file class differs from the Item's `itemType` fails the upload with
error code `ITEM_TYPE_MISMATCH`. It accepts no storage key, bucket,
provider, ETag or workflow ID. An object not yet present is
`FAILED_PRECONDITION` reason `UPLOAD_INCOMPLETE`; calling it on an `AVAILABLE`
document returns it unchanged. Completion records `item_revisions` #1.

`CreateItem` reserves the content's identity (`item_uploads.content_id`) and
the `uploadUri` signs a PUT to its final key, `workspaces/{code}/files/{content_id}/original`
(`database_architecture.md` "Object storage"), so completion records the
revision without copying the object. The declared `fileName`, `mimeType` and
`sizeBytes` stay on the private upload ledger until then; nothing about the
content is stored on the Item. A key never contains the file name.

`CreateItemMedia` is the one-call upload: multipart with a `metadata` JSON
part (the Item) and a `file` part. The object is stored and validated in the
request, so the document is returned `AVAILABLE` with no `uploadUri`.

Both bindings call one creation use-case. `purpose` (`KNOWLEDGE`,
`CONVERSATION_ATTACHMENT`) is business intent, not transport choice, and does
not decide how content is processed: every knowledge-format document is
processed by the same core (parse → chunk → classify → contextualize → embed
→ index → cite) when an Ingestion Run includes it, so retrieval reads one
representation however the document entered.

New documents are `PUBLISHED` (an editor is adding them); contributors put
documents up for review with `CreateContribution` instead.

## Formats

Knowledge formats are text (`.txt .md .markdown .rst .csv .tsv .json .jsonl
.xml .yaml .yml .html .htm .log .sql`), Office (`.docx .pptx .xlsx`) and PDF,
parsed as they are, and Excel 97-2003 workbooks (`.xls`), rewritten as `.xlsx`
(values, number and date formats, merged cells) and parsed as workbooks.

Other legacy binary and OpenDocument office formats have no parser of their
own: `.doc .docm .dot .dotx .dotm .odt .ott .rtf .wpd`, `.ppt .pptm .pps .ppsx
.pot .potx .odp .otp`, `.ods .ots` and `.vsd .vsdx .odg .pub`. These are the
registry rows Gotenberg LibreOffice converts (`document_viewer.md`).
Processing parses their PDF representation, the same PDF the viewer shows, as
a PDF, so their blocks carry the boxes of the pages people see. Formats parsed
as they are (DOCX, PPTX, XLSX, XLS, HTML, text) carry a `location` (heading
path, slide, sheet); where they are shown as a PDF, the preview's pages are
LibreOffice's or Chromium's layout, so a citation's highlights are found in
that PDF's text layer (`document_viewer.md` "Citations open in the
Original"). The worker makes that PDF when the content arrives. A run that
reaches the document first converts it then, and stores it once as the
representation.

A file whose conversion failed fails processing with "the file could not be
converted to PDF for processing (`reason`)", where `reason` is the recorded
representation failure. If Gotenberg is unreachable, the batch is retried like
any infrastructure failure. An OpenDocument spreadsheet read this way is read
as printed pages, not as a table.

A typed PDF is read from its own text layer (no model). A line set at least
1.25 times the size most of its text is set in (by characters, from PDFium's
font sizes) is a heading, and headings nest by size, the largest at level 1,
so its chunks are located by section. A table drawn with rules (the borders
Word, LibreOffice or a browser draw) is read as a table: its grid comes from
the rules, a border no rule draws merges the cells beside it (spanned headers,
section rows), each cell holds the characters inside it with its box, the
first row (and the rows its cells span) of a table of three or more columns
is its header, and a part continued on the next page with the same columns
keeps that header; so a table speaks row by row like a spreadsheet's and a
citation marks the rows it holds. A table without rules stays lines of text.
A scanned page (an image and fewer than 20 characters of text; found in the
same single PDFium pass that reads the text layer) is rendered at 144 dpi and
transcribed by the configured vision model (`BOMESH_DOCLING_MODEL` on
OpenRouter, one request per page through one reused HTTP client; the
Markdown answer is parsed by Docling's Markdown backend), then placed at its
page number among the text-layer pages, its blocks boxed by the whole page.
A document's scanned pages are read `BOMESH_VISION_CONCURRENCY` at a time
(default 4), inside the process-wide vision gate ("Model provider
availability"). Each page is transcribed once per content and model:
indexing stores every page's transcription as a derived product of the
content as soon as it is read (`ocr-v1`, keyed by model, prompt, output
bound, rendering and page), so processing the same content again — *Process
again*, a retry after a failure half-way, a reindex — pays only for the pages
still missing; another model or prompt transcribes anew, and an unreadable
stored transcription is transcribed again. A page the model stopped short on
(its output limit, or content withheld) keeps the text it read and the
document goes on; the worker log names the page and the reason. A failed
request is never an empty page: an HTTP error after the retries, a body
without an answer or a provider error inside a 200 fails the document with
"the vision model could not read its scanned pages or pictures" and stores
nothing for that page; a provider that cannot serve anyone (quota, key,
outage) requeues the task instead ("Model provider availability"). Without
that model a fully scanned PDF fails with "the file has no text to index".
Text inside pictures — of Office files, HTML and the typed pages of PDFs — is
read only by a run with `readImages` (the Process dialog's *Read text in
images*): the same vision model transcribes each distinct picture (identical
pictures, such as a logo on every slide, once; pictures under 32 px on a side
are skipped), and the text becomes the picture's description, so it is
chunked, cited and highlighted at the picture; a picture without text adds
nothing. A picture the model could not read, or did not finish, fails the
document like a failed page request. Without `readImages` a document whose
only content is pictures fails with "the file has no text to index".

Vietnamese typed before Unicode in TCVN3 (ABC, `.VnTime`) or VNI
(`VNI-Times`) fonts extracts as Latin-1 gibberish (`Tr­êng §¹i häc`,
`Tröôøng Ñaïi hoïc`); about one legacy Word or Excel file in six of the UTE
corpus has some. Every parse transcodes such text to Unicode NFC (texts and
table cells; a text's `orig` keeps what was extracted), conservatively: a
word counts as legacy only when it decodes to a valid Vietnamese syllable and
is not one as it stands, a document is transcoded only with at least 5 such
words outnumbering 3:1 the words the encoding cannot explain, and a word valid
both ways (`dù`) changes only in a block of legacy words without Unicode
Vietnamese. LibreOffice does not draw the TCVN3 `ư` (U+00AD, a soft hyphen), so
in a PDF rendered from a `.doc` it is put back only where the syllable cannot
be read without it (`ơng`, `ơc`, `ơu` → `ương`, `ước`, `ươu`). The rendered
PDF itself still shows those runs in a substitute font: the Gotenberg image
has no TCVN3 or VNI fonts.

Spreadsheets use Docling's xlsx
backend, then each sheet is shaped as a reader of it sees it (many are forms:
a letterhead, a title, a two-level header, numbered rows, notes): a table
inside another table's box is dropped (Docling reads a sparse matrix, such as
a survey sheet with a `1` under each chosen option, whole and again cell by
cell); a cell that is one symbol repeated (`¾¾¾`, `----`) or a formula error
(`#REF!`) is dropped; numbers and dates read as the workbook formats them
(`0.00`, `#,##0`, `0%`, `dd/mm/yyyy`); a block whose rows hold one value each
(notes) becomes text, and a short block of two-value rows above another table
(a letterhead) becomes text column by column; a table's leading banner rows
become text before it (one value: a title, a remark, even merged over several
rows; two values in a table at least four wide: a letterhead touching it);
its header band is the first remaining row and every row a header cell spans
into; and the first column of mostly non-numeric values (a name, not a row
number) is its row header. Every table is chunked as one line per row, named
by its row header (else its first cell, unless that is a number) with each
value named by every level of its column's header (`Khoa Xây dựng: Số lượng
SV tốt nghiệp = 132; … – Tuần 3 = 73`); empty values are left out and a long
table splits between rows. A row too long for one chunk (a respondent's
hundred answers) is cut between values, and every part starts with the row's
name and first value, so it still says whose values it holds. PDFium is not thread-safe: BoMesh and
Docling share one process-wide lock (Docling's `pypdfium2_lock`) for every
PDFium call; concurrent documents in a worker parse other formats in
parallel. Viewing never depends on this parse: the preview engine converts
the original on its own (`document_viewer.md`); the formats above are the one
place processing depends on the preview engine's output.

**Images are not knowledge in this phase.** An image (`.png .jpg .jpeg .gif
.webp .bmp .tif .tiff .avif`) is accepted only as a `CONVERSATION_ATTACHMENT`
in the caller's PERSONAL collection, for the model to look at in that
conversation: it is stored and `AVAILABLE`, but never processed
(`indexingState: UNSUPPORTED`). As `KNOWLEDGE`, or in any STANDARD
collection, it is rejected with `INVALID_ARGUMENT` reason
`FORMAT_NOT_ALLOWED`; the same reason rejects an attachment outside the
caller's PERSONAL collection. Sources and archives skip image files the same
way. When the agent looks at an image, the backend reads it from object
storage and sends it inline (`data:` URL, at most 20 MB). A storage URL is
never handed to the model provider: a private endpoint such as local RustFS
is unreachable from it, and a signed URL would give a third party a bearer
link to the object.

## Adding is not processing

Creating a document and completing its upload only add it to the inventory:
the bytes are stored and the Item reads back with `indexingState: PENDING`.
Nothing is parsed, contextualized, embedded or indexed, and no workflow
starts — uploading 100 files creates 100 pending documents and zero runs,
whichever collection they land in. Analysis is a separate, explicit
`CreateIngestionRun` (`api_design.md` §6), started by a person, an API client
or a Source schedule; a person may start one right after uploading. An
artifact's copy in its owner's My files (`item_model.md` 4.5) is added the
same way: each copy revision leaves it `PENDING` until a run processes it. A
submission is analyzed before it is reviewed, so the reviewer decides on the
assistant's classification and value assessment (`item_model.md` 4.7).
Indexing is different: it happens only for published documents, and
publishing starts it ("Analysis and indexing"). Rolling back a revision
starts nothing. A `CONVERSATION_ATTACHMENT` needs no run to be usable in chat:
the agent reads it through its Structured Document, which the first read
parses and stores (never converting a legacy format in the request). A QUIZ
artifact reads any source the same way, indexed or not, and cuts it into the
chunks processing would index (`api_design.md` "Artifact"); it never converts
either (highlights come from a PDF representation only when one is already
stored). Neither read runs analysis or indexing or changes the document's
deletion, content, publication or indexing state; the first parse records the
stored Structured Document in the revision's `exports`, the only write.

Runs and syncs execute in the ingestion worker
(`python -m bomesh.services.ingestion.worker`), a process of its own with the
API's code; PostgreSQL is its queue (`database_architecture.md`). For local
development, `backend/main.py` starts the existing Compose services and runs
the worker alongside the API; the worker stops with the API. Alternatively
`make worker` runs it as the `ingestion-worker` Compose container (the
backend image, the source mounted read-only, the root `.env` with its local
endpoints rewritten for the Compose network) and `main.py --api-only` runs
the API alone, so restarting the API never restarts the worker and reloads
its processing stack. Shared Compose infrastructure remains running. Deployed
API and worker processes remain independently deployable and scaled; no API
contract depends on this local bootstrap.

**Run lanes.** Every worker belongs to one lane
(`BOMESH_INGESTION_RUN_LANE`). The `default` lane — the worker process,
`main.py`'s and the Compose container — claims every run except trigger
`BULK` and alone runs syncs, schedules, index upkeep and previews. The `bulk`
lane claims only `BULK` runs and nothing else: it is the in-process worker of
the bulk ingestion script ("Bulk ingestion";
`bomesh.services.ingestion.worker.run_lane`), the same executor — parsing
processes, deadlines, provider pauses, recovery — under the script's model
profile. The script creates its runs in process
(`IngestionRuns.create_bulk`, CreateIngestionRun's checks, audit and
`requestId` replay for the acting member); the API never creates a `BULK` run. Claims take the run's
advisory lock, so two script processes never run the same run, and a `BULK`
run left by a stopped script waits — queued or interrupted — until a `bulk`
lane worker resumes it. At start every worker, whatever its lane, releases
the tasks of active runs no worker holds: tasks left `running` fail as
`interrupted` and their documents return to `pending`, exactly as the run's
next worker would; the run stays queued or running until a worker of its own
lane resumes it, so a `BULK` run of a killed script shows no document in
progress meanwhile.

**Processing limits.** A worker processes at most
`BOMESH_INGESTION_MAX_CONCURRENT_DOCUMENTS` documents at once (default 8:
processing waits on the network — at 4 the worker used 8% of a CPU and
1.34 GB — and the provider slots of "Model provider availability" bound the
model calls), shared by its runs (`BOMESH_INGESTION_MAX_CONCURRENT_RUNS`,
default 2) and by the documents of one batch, which run side by side. Syncs
(`BOMESH_INGESTION_MAX_CONCURRENT_SYNCS`, default 2), previews
(`BOMESH_PREVIEW_CONVERSIONS`) and maintenance (one pass of each job at a
time, on one replica, under a session advisory lock that holds no
transaction) have limits of their own. Each document has a wall-clock
deadline over all its work: 15 minutes
(`BOMESH_INGESTION_DOCUMENT_TIMEOUT_SECONDS`; 6.5× the slowest 5% of parses
measured), 60 minutes (`BOMESH_INGESTION_LARGE_DOCUMENT_TIMEOUT_SECONDS`)
when its original is 8 MiB or more (`BOMESH_INGESTION_LARGE_DOCUMENT_BYTES`:
scanned PDFs, read page by page). A document past it fails with errorClass
`timeout` and becomes `FAILED`; its slot and its parsing process are freed at
once. Parsing — Docling, PDFium, the legacy-workbook rewrite and the vision
model's page and picture reads it makes — runs in child processes
(`BOMESH_INGESTION_PARSE_PROCESSES`, default 4; on Linux forked from one
process that loaded the parsing stack once, on macOS spawned, since Apple's
frameworks — PDFium draws Type 1 fonts through CoreGraphics — crash forked
children; `0` parses in a worker thread), so a deadline
kills a stuck parse; waiting for a free child does not count against the
deadline. A child is replaced after 25 files
(`BOMESH_INGESTION_PARSE_TASKS_PER_PROCESS`) and stops once its resident
memory passes 1.5 GiB (`BOMESH_INGESTION_PARSE_MEMORY_BYTES`, shared imports
included): its document fails with errorClass `resource_limit`. A child killed
by a signal (a native crash) is replaced and the file parsed once more in a
fresh one; crashing again fails the document with errorClass `parser_crash` —
the worker itself is never taken down by a file. A child exits by itself
within a second when the worker process dies, even by SIGKILL. Text a parser leaves with
UTF-16 surrogates (a PDF's mathematical letters) is stored well-formed: a pair
as the character it encodes, a lone one as U+FFFD. Chunking and citation
locating run in worker threads:
the deadline stops waiting for them. One task downloads the original once —
parsing and citation locating read the same local copy — and its decoded
Structured Document is not cached after use; documents kept for the content
API and the agent are bounded by size (64 MiB of JSON). A task's `phases` are
written at each phase change, batched across the run's documents every 2 s;
counts within a phase at most every 30 s. The `ingestion-worker` container is
limited to `WORKER_MEMORY_LIMIT` (default 8 GiB).

## Analysis and indexing

Processing has two phases, and a run takes each document as far as its state
allows:

- **ANALYZE** — any publication state: fetch, parse into the Structured
  Document, chunk, metadata extraction, facet classification and the value
  assessment ("Value assessment"). No contextualization, no embedding, no
  search-index write. One classification model call per document at most;
  the assessment rides in it. The task reports `FETCHING`, `PARSING` and
  `CLASSIFYING` and ends `SUCCEEDED` with `chunkCount` = the chunks analyzed.
- **INDEX** — published documents only: contextual retrieval text,
  embedding, index points. It reuses the analysis: the chunks are derived
  again, deterministically and without a model, from the stored Structured
  Document (`PARSING` shows briefly; nothing is parsed), and nothing is
  classified again unless the analysis is outdated. The task reports
  `CHUNKING`, `EMBEDDING` and `INDEXING`.

The analysis version (`bomesh.services.analysis_version()`: parser, chunker
and representation versions plus `ANALYSIS_VERSION`, bumped when the
classification input or the assessment detectors change; the taxonomy is not
part of it — taxonomy changes go through reclassification runs) is stored in
`item_index_states.processed_version` while a document is `analyzed` or
`held`; `processing_version()` replaces it once the document is indexed.

An unpublished document ends a run `ANALYZED` and has no vectors: Studio finds
it by title, metadata, concepts, folder and assessment (PostgreSQL listings
and filters), never by semantic search, and the assistant never retrieves or
cites it. A published document whose analysis is current and whose
assessment is `OK` — or acknowledged for its current revision — is indexed
(`SUCCEEDED`). A published document whose assessment needs review and is not
acknowledged is analyzed only and **held** (`HELD`): not indexed, and listed
in Studio's review queue until someone with `items.publish` acknowledges it
(PublishItem with `acknowledgeAssessment`, below) or unpublishes it.

**Publishing starts indexing.** PublishItem, ApproveContribution and the bulk
script's `publish` enqueue the document for indexing in the same transaction
as the publication: it is appended to the workspace's queued run of trigger
`PUBLISH` while that run holds fewer than 1000 documents, else a new one is
created — so publishing many documents one by one coalesces into few runs,
claimed by the `default` lane like any run. The bulk script appends to a
`BULK` run instead, so its `bulk` lane worker serves them with the script's
model profile ("Bulk ingestion"). A `PUBLISH` run is system-made (output only:
CreateIngestionRun with it is INVALID_ARGUMENT on `trigger`), audited through
the publication that made it, and processes each document as any run does: a
document never analyzed, or analyzed for an older revision, is analyzed first,
then indexed — or held, when its fresh assessment needs review and the
publication did not acknowledge it (an acknowledgement sent with the
publication is stored for the current revision before any assessment exists
and covers whatever that assessment says). Publishing enqueues nothing for a
document whose index is current (`SUCCEEDED`) or that is `UNSUPPORTED`; every
other state — `PENDING`, `ANALYZED`, `HELD`, `FAILED`, `OUTDATED` — is
enqueued. A document with a queued task in another active run (not
classify-only) is not appended: that task reads the publication state afresh
once its analysis ends and indexes the document then. A document running in
another run is appended anyway; the per-document lock serializes the two, and
a task that finds the index already current ends `SUCCEEDED` without work.
Releasing a held document (PublishItem with `acknowledgeAssessment` on a
`HELD` document) enqueues it the same way.

**Unpublish and publish again.** Unpublishing keeps the index points and
re-applies their payload (`published=false`, the existing payload sync), so
search and the assistant stop serving them at once. Publishing again with a
current index re-applies the payload and embeds nothing. A new revision of a
published document is processed by an explicit run, as any content change:
analyzed and indexed in one run (held when its assessment needs review and the
new revision is not acknowledged).

**Explicit runs.** CreateIngestionRun over published documents analyzes (or
reuses the analysis) and indexes them; over unpublished documents it analyzes
only. Neither path embeds an unpublished document.

## Processing

A run task reports `FETCHING`, `PARSING` (parse and chunk) and `CLASSIFYING`
(classification and value assessment) — the ANALYZE phase — then, for a
published document only, `CHUNKING` (contextual retrieval text per chunk),
`EMBEDDING` and `INDEXING` — the INDEX phase ("Analysis and indexing").
`CLASSIFYING` labels the document with the workspace's published taxonomy
(`api_design.md` §5 ConceptScheme, `item_model.md` "Taxonomy"): every
classification scheme (facet) at its published version — the university
template's domain, function, document type and audience — with the org-unit,
program and course authorities read for metadata and priors. It runs when the
workspace has a published classification scheme; the run's `classification`
narrows each scheme's candidates to its concepts and the concepts under them,
and adds its note. The plan (schemes, live ConceptRules, short labels,
matchers, fingerprint) is built once per run. Per document, after chunking, the
deterministic steps come first and the model last:

1. **Metadata by rules.** From the title and the leading text (at most 4,000
   characters in chunk order: header, number, first heading):
   - the number as Decree 30/2020 prints it (`Số: 123/QĐ-ĐHCNKT-ĐT`); a
     number the model gives is kept only in that form (digits, `/`, a ký hiệu
     starting with a capital and carrying a `-`, as `25/TB-KĐĐT` or
     `12/2020/NĐ-CP`), never a course or form code (`DIGI330163`, `BM5`);
   - the issue date (`TP. Hồ Chí Minh, ngày 05 tháng 8 năm 2025`) and the
     effective date (`có hiệu lực (thi hành) (kể) từ ngày …`);
   - the issuer: header lines matched against the org-unit labels, and the
     number's suffix (`-ĐT`) against their alt labels;
   - the applicability: the sentence after a scope statement (`áp dụng
     cho/đối với …`, `phạm vi điều chỉnh/áp dụng …`, `đối tượng (áp dụng,
     tham dự, …) …`, or `cho/đối với/dành cho (tất cả) sinh viên (toàn)
     khoa/ngành/khóa …`; wrapped lines included, a blank line, list item,
     heading or line ending in `:` ends it) matched against program and
     org-unit labels, and cohorts (`K22`, `khóa 2022` → 2022). Such a
     statement is explicit, confidence 0.95 (at or above the 0.9 search
     ranking excludes by); a program or cohort in the title, or the model's
     `applies_to` (which may only restate the issuer), is 0.6;
   - superseded documents (`thay thế Quyết định số …`), resolved by document
     number among the workspace's live documents; a number not found yet is
     kept and resolved when a document with that number gets its profile.
2. **Patterns.** Concepts' `matchPatterns` (the document-type scheme's
   `QĐ`, `TB`, `KH`, `HD`… forms) are matched against the title, the number
   and the first heading. Exactly one matching concept settles the scheme
   (`source` RULE, the pattern as evidence). Several or none leave it to the
   model when the scheme's `llmPolicy` is `FALLBACK`: its shortlist is the
   matching concepts when two or more match, else any concept of the scheme.
3. **Rules.** A ConceptRule's condition holds when its concept is settled or
   is the extracted issuer, campus or an applicability unit or program, when
   its collection is one of the document's ancestors, or when its source
   registered the document. An `implies` rule settles its concept (`source`
   RULE, confidence 1.0), and settles the scheme once the scheme's minimum
   labels are reached (document type → function and audience). A `prior` rule
   adds its weight to the concept as a `prior` signal; a prior on a concept
   that cannot be assigned (a top concept) spreads to the assignable
   published concepts under it, the weight × 0.8 per level down (issuing unit
   → function, program → domain). An applicability program, and a course the
   document names, add a `prior` of 0.6 (`PROGRAM_PRIOR_WEIGHT`,
   `COURSE_PRIOR_WEIGHT`, the same decay under a top concept) to each
   classification concept their `exact`/`close` mappings name (a course's
   `domain:<notation>:close`); `broad`, `narrow` and `related` mappings (a
   course's programs, its Dewey class) give none. A course is named by its code
   (`INPR130285`, `MATH 132401`, any case) in the title, the leading text or the
   metadata part of the classification context (the source catalogue's title
   and categories, not the chunk excerpts), resolved to a published course
   notation, or by a course name in the title only, when the name has two or
   more words and no other course carries it. A document naming more than three
   courses (a curriculum, a timetable) gets no course prior; a course is never
   applicability. Several sources of one concept keep the highest prior. A
   scheme whose `llmPolicy` is `NEVER` is labeled by patterns and rules only.
4. **Candidates.** Each unsettled scheme's concepts are scored from four
   sources, each 0..1: **lexical** (Aho-Corasick over the normalized
   preferred, alternative and hidden labels; longest non-overlapping match; a
   title hit counts three times; frequency), **card** (cosine between the
   embedding of the document's excerpt and the concept card's: labels,
   definition, scope note, examples), **kNN** (the tenant's nearest indexed
   chunks among documents with accepted labels of the scheme a person
   reviewed, the document itself excluded, grouped by document) and
   **prior**. The combined score keeps the top 12 as the scheme's shortlist,
   each with its score per source. The excerpt's embedding (title and leading
   text) is one probe computed in memory for the card and kNN signals, never
   stored: analysis embeds no chunk and writes nothing to the index, and kNN
   reads only indexed — published — chunks.
5. **One model call, only when a scheme is unsettled.** When every scheme in
   scope is settled by patterns and rules, the model is not called (and the
   document gets no summary or title suggestion). Otherwise one call to the
   contextualization model (`BOMESH_CONTEXTUALIZATION_MODEL`, reasoning off by
   default: `BOMESH_CONTEXTUALIZATION_REASONING_EFFORT`; contextualization
   must be enabled) reranks the shortlists, picks the fallback schemes, fills
   the metadata the rules did not find and writes the summary and title.
6. **Calibration and routing.** Each chosen label gets a confidence, a
   calibrated function of the model's certainty (`high`, `medium`, `low`),
   the agreement between candidate sources (how many scored the concept) and
   its rank in the shortlist; a rule or a single pattern match is 1.0. Model
   certainty alone never auto-accepts: a label no candidate source
   corroborates from the document itself (a lexical label hit, a card
   similarity among the scheme's top 3, a kNN vote; a prior does not count)
   is held 0.01 below the scheme's auto threshold, so it is at most
   `SUGGESTED` (`evidence.corroborated` false; re-routing after a threshold
   change keeps it there); a corroborated label may exceed it. Each
   scheme routes by its own thresholds (`autoThreshold`, `reviewThreshold`;
   0.9 and 0.5 when unset), chosen on a labeled set (`evaluation.md`
   "Classification"): at or above auto → `ACCEPTED`, at or above review →
   `SUGGESTED`, below → no label. Each scheme ends with an outcome:
   `ASSIGNED`; `EMPTY` when the model said none with high certainty and the
   scheme allows no label (minimum 0); `UNCERTAIN` when it said none
   otherwise or no label reached review; `FAILED` when the model did not
   answer.

The prompt has two parts:

- **The shared prefix**, byte-identical for every document of the run: the
  instructions, the note and every published scheme the model may be asked
  (`llmPolicy` `ALWAYS` or `FALLBACK`), in scheme position order. The instructions draw the domain
  boundary (professional or disciplinary knowledge, a program's curriculum
  and syllabi included; never the issuing unit; administrative documents
  about enrolment, grading, exams, thesis or graduation procedures, fees or
  schedules get `none`), say that a concept's scope note exclusions bind,
  that `none` is an answer and that concepts are never invented. Each scheme is a block with its
  cardinality (minimum..maximum, one primary) and one line per assignable
  concept: a short label (the scheme's letter and a number, `D12`), its path
  and name, definition, scope note, alternative labels and examples. A scheme
  every document answers from a shortlist (`ALWAYS`, or restricted by the run)
  with more than 100 concepts — HCM-UTE's domain scheme, about half the
  prefix — is its heading alone, marked "its candidate concepts are listed in
  each document's part": listing it would bill every document for the whole
  scheme when the model may pick only among 12 candidates; smaller schemes
  stay listed so the model sees the concepts their scope notes point to. Hidden
  labels and concept IDs never reach the model. The prefix is sent first with
  a `prompt_cache_key` derived from it (OpenRouter's sticky `session_id`), so
  the provider serves it from its prompt cache (see "Prompt caching" below).
  While a prefix is cold, the first call writes it alone and documents
  processed in parallel wait for it.
- **The document's part**: the settled labels as context; for each asked
  scheme its shortlist with the per-source scores (`D12 IT › AI — lexical
  0.82, card 0.71, knn 0.40, prior 0.60`) — for a scheme the prefix does not
  list, each candidate's full concept line before its scores — or "any label
  of" the scheme when it has none (followed by all its concept lines when the
  prefix does not list them); the sections when section labels are asked; the metadata
  fields the rules did not find; the title and a bounded excerpt (metadata
  and leading chunks, ~12k characters). The metadata of a batch-imported
  document includes its source record's hints ("Source metadata" under "Bulk
  ingestion"): the catalogue's title, abstract (≤ 1,500 characters), keywords
  and categories as paths (`Thư viện › Đề mục chủ đề › Thiết kế vi mạch
  (subject)`, with `= domain: …` when the import matched a published
  concept) — evidence the model weighs, never labels by themselves.

The model answers, per asked scheme, a primary and secondary labels or
`none`, a certainty and a short evidence quote; the sections' labels; the
missing metadata; a one- or two-sentence summary and a title. It names
concepts only by short labels, and only those of the scheme's shortlist and
settled labels (any label of a scheme without a shortlist); a label outside
that set is dropped and logged, and the model can never create a concept
(new concepts come from people, through ConceptProposals). An unreadable
answer, or one whose labels were all dropped while no scheme said `none`, is
asked again once with the problem stated; the retry reuses the cached prefix.
Each call logs its input, cached and output tokens. Model metadata fills only
fields the rules left empty (an issuer by org-unit label). A document type
the model picks applies its `implies` rules as in step 3. The title is a clean
display name in the document's own
language: the title the document states (cover, first heading, subject
line), else its kind and subject; the file name given as the document title
is used only for what the content confirms, without its extension or copy
marks. A title that is missing, longer than 255 characters or empty after
trimming quotes, end punctuation and a file extension is dropped, never
asked again. The summary situates every chunk when the document has no
summary of its own. Summary and title are stored only as an open
NEW_DOCUMENT contribution's suggestions, which the reviewer accepts or edits
in ApproveContribution (`title` becomes the published document's
`displayName`; `fileName` never changes); a run never renames a document.
Concepts never enter the index payload or chunk text: filters, facets and
boosts read them from PostgreSQL. TestClassification runs this same step on a
sample, stores nothing, and returns the candidates and outcomes;
CompileClassificationPrompt shows both parts with placeholders
(`api_design.md` §5).

**Section labels.** A scheme with `sectionAssignments` is also labeled per
level-1 section (a handbook, a Q&A collection), in the same call, when no
`implies` rule settled it and the document has at least three level-1
sections: each section goes with its heading and first 600 characters, and
its labels are stored with the section's Structured Document ref
(`item_concepts.section_ref`).

**Concept cards.** A card's embedding is computed with the index's
embedding model once per published scheme version, on first use, and stored
at `workspaces/{code}/taxonomies/{scheme}/{version}/cards-{embedding_model}.json`
(cached in process); another embedding model writes its own file. Without an
embedder, candidates come from labels, rules and priors only.

**Writes.** When the analysis is recorded current (unchanged revision and
governing collection), the results replace the document's machine rows:
`item_concepts` (concept, primary, section, confidence, `source` RULE,
LEXICAL, KNN or LLM, state, scheme and classifier versions, evidence),
`item_classifications` (one outcome per scheme) and `document_profiles`
(issuer, campus, number, dates, applicability level and cohorts, with
`document_applicability` and `document_supersessions`). Rows a person decided
(`source` HUMAN, or reviewed) are never touched, and a concept a person
rejected on a document is never suggested to it again; while a scheme has a
person's accepted labels, machine labels for it are only `SUGGESTED`. At most
the scheme's maximum labels are `ACCEPTED` (the rest `SUGGESTED`), and a
scheme with a primary has exactly one accepted primary, the most confident.
Machine rows not chosen again are deleted. Profile fields a person set, or
a source catalogue stated (`field_sources` `human`, `source`), are never
overwritten. Readers see `document.concepts` (REJECTED omitted),
`document.issuance` and `document.applicability`;
ConfirmConceptAssignments, RejectConceptAssignments or a person's UpdateItem
`document.concepts` make the labels a person's.

Classification is best effort: a provider error or a second unreadable
answer is logged, the analysis completes (and a published document is
indexed), its rows are unchanged and each asked scheme records outcome
`FAILED`; the value assessment then rests on its detectors ("Value
assessment"). A provider that cannot serve any
document (see "Model provider availability") is not such an error: it stops
the document, which its run processes again later. Classification never changes `publicationState`
and is not part of the processing version: a taxonomy or classifier change
never makes documents `OUTDATED`.

**Classify-only runs.** A run with `classifyOnly` runs `CLASSIFYING` alone:
it reads the stored Structured Document (parsing only a content that has none
for the current profile) and its chunks, contextualizes and embeds nothing,
leaves the index and `indexingState` untouched, and writes the rows above and
the value assessment (its acknowledgement kept: same revision). It never
holds or un-indexes a document; a changed assessment counts at the next
publication or run.
Publishing a scheme (`api_design.md` §5) calls
`services/taxonomy/reclassify.schedule_reclassification`, which queues such
runs (`trigger` TAXONOMY, at most 1000 documents each) over exactly the documents a change needs the
model for: a split reranks among its replacements on the documents carrying
the deprecated concept (a person's label there gets `SUGGESTED` rows only), a
new narrower concept reranks among its parent and the parent's children on
the parent's documents, and a deprecation without replacement reruns the
scheme on documents left without any label of a scheme that requires one.
Other changes need no model: a merge remaps rows to the replacement; a
deprecation without replacement rejects the concept's machine rows
(`evidence.reason` `deprecated`); a threshold change re-routes machine rows by
their stored confidence (below review → rejected, `evidence.reason`
`below_threshold`); a ConceptRule change re-evaluates rule rows; renames,
definition edits and moves reclassify nothing.

**Classification reuse.** Every answer the model gives is stored with the
file, `workspaces/{code}/files/{content_id}/classification-v2/{key}.json`,
where the key is a hash of the model and its parameters, the taxonomy
fingerprint (the schemes' published versions, the active rules and the
classifier version), the prompt prefix (instructions, note, schemes) and the
document's part (settled labels, shortlists, sections, metadata asks, title,
excerpt). Processing the same file again — *Process again*, a retry, a
reindex, a classify-only run — with the same taxonomy, rules, note and model
reads that answer instead of calling the model; any change to them asks
anew. A stored answer that no longer reads is asked again and replaced;
reuse never fails processing.

**Contextual retrieval text.** Every chunk keeps its canonical text; what is
embedded and BM25-indexed is a short prefix (title, section, context) plus that
text. The context is written by the contextualization model per **window**:
consecutive chunks in document order, at most 24 and about 14,000 characters.
One prompt prefix holds the instructions, the window's overview (document kind,
the document's own summary, its section list and — for a window that does not
start the document — its opening) and the whole window; the call adds the
chunk ids it asks for, and the model answers in JSON mode with one context
per id. One call asks for every chunk of a window (each id is budgeted the
context's output tokens plus 64; only a request past 8,192 output tokens is
split into even calls), so a window is sent once: a 24-chunk window is one
call, where batches of eight cost three. The classification summary is not part of the
prefix: it changes from run to run and would defeat reuse. An id the model left
out or answered unusably (empty, overlong, starting with `Context:`-style
prefixes) is asked once more, alone with the other missing ids, under the
same prefix and key; an answer cut off at its output limit keeps its whole
entries. After that, or when a call fails, the chunk keeps
its structural context (title, section, the document's summary); a provider
that cannot serve any document stops the document instead (see "Model
provider availability"). Chunks that
gain nothing from a model are not sent: a document of two chunks or fewer, and
the table chunks of a document that is at least 80% tables (spreadsheets,
rosters, schedules).

**Reuse.** Each written context is stored on its index point with a reuse
key — a hash of the model, the prompt version, the window and the chunk — and
each point records the embedding model of its vector. Processing a document
again (*Process again*, a retry, a reindex) reads its current points first: a
chunk whose key is unchanged keeps its context without a model call, and a
point whose contextual text and embedding model are unchanged keeps its vector
without an embedding call. A changed chunk changes its window's key, so that
window is written again. Each window's answer is also stored with the file as
soon as it arrives, `workspaces/{code}/files/{content_id}/context-v1/{key}.json`,
keyed by the window's reuse key and the chunk ids asked for: a document whose
processing stopped before its points were written (a kill, a deadline, a
shutdown) pays only for the windows still missing; an unreadable entry is
asked again, and reuse never fails processing. Scanned-page transcriptions are
reused the same way per content (see Formats).

**Embedding provider.** `EMBEDDING_MODEL` names the model in OpenRouter's
`vendor/model` form (`openai/text-embedding-3-small`); that name is the model
identity each point and `processing_version()` record.
`BOMESH_EMBEDDING_PROVIDER` (`openrouter`, the default, `openai` or `opencode`)
only chooses who serves it: OpenAI serves `openai/` models under their native id
and refuses any other vendor at startup; OpenCode serves every vendor under its
bare id (`text-embedding-3-small`), the prefix dropped only on the wire. Moving
the same model between providers
therefore keeps every stored vector reusable and every document current; a
different model makes documents outdated until processed again. Ingestion
and search always share the one configured embedder. Indexing embeds each
distinct contextual text of a document once (repeated form rows and
boilerplate fan one vector out to every point carrying the text), in requests
of `BOMESH_DOCUMENT_EMBEDDING_BATCH_SIZE` texts (default 96) sent together.

**Prompt caching.** Prompts are laid out for the provider's implicit prefix
cache: what several calls share comes first and is byte-identical, what
differs comes last, and the call carries a `prompt_cache_key` naming the
shared part — OpenRouter receives it also as `session_id`, its sticky route
to the endpoint holding that cache. Classification: the prefix is the
instructions, the note and the run's schemes (`document-profile:` key, the
same for every document of every run with the same taxonomy and note), the
document's part follows; one call per document, plus one only for an
unreadable answer. Contextualization: the prefix is the instructions, the
window's overview and the window (`chunk-context:` key, one per window); one
call per window, plus one only for ids still missing, which reads the
window from the cache. A cold prefix is written by one call before the
others read it; a prefix is treated as warm for two minutes after its last
use (measured: a classification prefix was read 69 s after its last use and
gone after 158 s). No explicit cache marker is sent: through OpenRouter's Responses API a
per-block `cache_control` is not passed on, and for the configured Qwen model
an explicit write is billed at 1.25× input and was not read back by later
calls, while the implicit cache read the repeated prefix at 0.2× input (measured
November 2026; the provider caches in blocks and a warm prefix was sometimes
read only in part — 42 of 159 classification calls read half of it or none).
Each window logs its calls and its input, cached and output
tokens; each classification call logs its own.

**Model provider availability.** Every model call of ingestion —
classification, contextualization, scanned-page and picture transcription,
embeddings — waits for a slot of its kind in the process
(`BOMESH_MODEL_CONCURRENCY`, default 16; `BOMESH_VISION_CONCURRENCY`, 4;
`BOMESH_EMBEDDING_CONCURRENCY`, 4), so raising the documents processed at
once never multiplies the calls a provider sees. A call the provider fails
for the moment (HTTP 408, 409, 425, 429, 5xx, a refused or dropped
connection, a timeout) is asked again up to five times with exponential
backoff and jitter (1 s doubling to 30 s), waiting the provider's
`Retry-After` instead when it gives one. A rejected key (401), spent credit
or a usage limit (402; 403 or 429 naming a key limit, budget, quota or credit,
or one of OpenAI's spend and usage limit codes), a
wait longer than two minutes, or a provider still failing after the
retries makes the provider **unavailable**: the call does not fail the
document; the worker stops it untouched for its run to process again (see
"States"), and for the provider's wait (else 30 s) every other call of that
kind in the process is refused at once instead of reaching the provider. A
request the provider refuses for its content (400, 413, 422, a moderation
403) or one that times out on every attempt remains the document's failure.

### Structured Document

`PARSING` parses each content **once per parse profile** into a Structured
Document: the Docling JSON (`DoclingDocument`, docling-core schema) of what
the parser read. After the original, it is a document's one source of
content.

- **Parse profile and fingerprint.** The profile is everything that changes
  the parse and nothing else: the parser version (`PARSER_VERSION`: the
  Docling release and BoMesh's parse code), the docling-core schema version,
  `readImages` and the vision model. Its fingerprint (16 hex characters of a
  SHA-256) is the API's `structureVersion`. Chunking, contextualization and
  embedding stay outside it: they rebuild the index from the same Structured
  Document, so citations into it stay valid.
- **Storage.** One object per Structured Document,
  `workspaces/{code}/files/{content_id}/structure-v1/{fingerprint}.json.gz` (gzip
  JSON, `Content-Type: application/vnd.docling.document+json`, no
  `Content-Encoding`: only the backend reads it; `private, max-age=31536000,
  immutable`). No per-page or per-block objects and no other copy (Markdown,
  HTML, text, page images): readers serialize what they need from it.
- **Pictures by reference.** Bitmaps the parser extracts (pictures in DOCX,
  PPTX, XLSX) never stay base64 in the JSON: each is a PNG
  `workspaces/{code}/files/{content_id}/images-v1/{sha256}.png` (long side ≤ 4,096
  px; pictures under 32 px skipped; at most 500 pictures and 50 MB per
  document, past that a picture keeps no image) that the JSON names. Named by
  content hash, an identical picture (a logo on every slide) is one object,
  shared by every fingerprint of the content. Pictures an HTML page only links
  to are never fetched; PDF figures are not extracted.
- **Manifest.** Written in order: pictures, the JSON, then
  `item_revisions.exports.structure` (`StructureManifest`: `version`,
  `fingerprint`, `docling_schema`, `size_bytes`, `nodes`, `pictures`, `pages`)
  on every revision with that `content_id`, so a manifest only names objects
  that exist. Writes are deterministic (same bytes, same keys), so concurrent
  runs need no lock; writing the manifest never changes the Item's
  `updateTime` or etag. A revision that reuses a `content_id` (rollback,
  approval, artifact revert) starts with its manifest.
- **Reuse on reprocess.** A run whose profile fingerprint equals the
  manifest's, and whose object loads, reads the stored Structured Document —
  no original download, no parse, no Gotenberg — and only chunks,
  contextualizes and embeds again. A new profile (parser upgrade,
  `readImages`, another vision model) writes a new object beside the old one;
  old objects stay for the citations that name them and go with the content's
  folder (`files/{content_id}/`) at purge.
- **Who reads it.** Chunking (each chunk carries the block refs it covers —
  `texts/31`, `tables/0`, `groups/4` — plus a plain-text `quote`, a
  `location` label read from those blocks and the `highlights` the blocks
  occupy in the Original preview; a chunk never spans two sheets,
  names at most 64 blocks, a citation's bound, so a run of tiny blocks such
  as a sparse sheet's scattered cells is cut into several chunks, and a table
  speaks in its quote through its rows of "column = value"),
  classification and
  contextualization, the agent's `read_resource` (Markdown serialized on
  demand, pictures sent inline), GetItemContent (`document_viewer.md`
  "Content view: artifact revisions") and artifact revisions. A citation
  is a `CitationTarget`: block refs into one fingerprint of one revision, with
  their `quote`, `location` and `highlights` — never a chunk id or offset.
- **Never parsed again.** Once a content has a Structured Document for the
  current profile, nothing reads the original for its content: not the
  agent, the viewer, citations or classification. The
  original is read only to parse, to download, by the Original preview and by
  the sandbox (exact computation needs the real file). Only
  `bomesh/document_structure` knows Docling's schema; the API exposes BoMesh's
  projection (`ContentNode`), never Docling JSON.

## Value assessment

`CLASSIFYING` also judges whether a document is worth publishing: workspace
knowledge (study, teaching, research, regulations, procedures, forms) rather
than personal-data lists, junk, test content or a copy. The assessment
belongs to the document's current revision and is stored on
`document_profiles` (`item_model.md` §5): `assessment_verdict`,
`assessment_value`, `assessment_flags`, `assessment` (jsonb: `reasons`,
`evidence` — count per detector —, `duplicates` — item ids —, `model`,
`prompt_version`), `assessment_revision`, `content_simhash` and the
acknowledgement (`assessment_acknowledged_revision`, `_by_user_id`, `_at`,
`assessment_note`). Code: `bomesh.services.taxonomy.assessment`.

**Detectors** (deterministic, no model), over the Structured Document's text
and tables:

- **Personal data** (`personal_data`), Vietnamese identifiers counted as
  distinct values/persons against configurable thresholds: CCCD (12 digits,
  leading 0, with context), CMND (9 digits with context), phone numbers
  (Vietnamese mobile and landline formats), e-mail addresses, MSSV/student IDs
  with context, date-of-birth columns, bank accounts with context, home
  addresses with context; and table shapes: a header row pairing a person-name
  column with ID, phone, e-mail or date-of-birth columns, Google Form response
  sheets. A single contact line in a notice (an office phone or e-mail) is not
  personal data.
- **Junk** (`junk`, `unreadable`, `test_content`): too little text after
  cleaning, a garbled or OCR-noise ratio, repeated boilerplate only, test or
  sample markers (`test`, `lorem ipsum`, `zztest`), an empty template with no
  instructional text. A blank form (biểu mẫu) is valuable and is never flagged
  for being blank.
- **Near-duplicate** (`duplicate`): a 64-bit simhash of the normalised text
  (`content_simhash`) within Hamming distance 3, at a similar length, of an
  analyzed or published document of the same workspace; the other documents'
  ids go to `assessment.duplicates`.

**Model** (the same classification call, structured output): `value`
(`high | medium | low | none`: usefulness for the workspace's knowledge),
`flags` from the list above, `reasons` (at most three short Vietnamese
phrases). The instructions flag personal-data lists (grade lists, attendance,
contact lists, CVs, ID scans). Model flags merge with the detectors' except
`duplicate`, which only the simhash sets. Without a model answer (every scheme
settled by patterns and rules, no published scheme, a failed call) the
detectors alone decide; the model part of an earlier assessment of the same
revision is kept, else `value` is unset.

**Verdict** — one pure function of the assessment package, tested:
`reject` when the document is test content, or junk or unreadable with model
value `none`; else `review` when any flag is set or the value is `low` or
`none`; else `ok`. Every analysis — classify-only runs included — recomputes
it for the current revision.

**The gate.** Publishing (PublishItem, ApproveContribution, the bulk script)
a document whose current-revision verdict is `review` or `reject` and is not
acknowledged for that revision fails with FAILED_PRECONDITION reason
`ASSESSMENT_REVIEW_REQUIRED`, `ErrorInfo.metadata` `{verdict, flags
(comma-separated), revisionNumber}`, unless the call sends
`acknowledgeAssessment: true` with an `assessmentNote` (required, non-blank,
at most 500 characters). The acknowledgement is stored for the current
revision and audited (`AcknowledgeAssessment`, details `{verdict, flags,
note, revisionNumber}`); a new revision that is still flagged needs a new
one. A document with no assessment of its current revision publishes freely;
its publish run analyzes it and holds it when flagged ("Analysis and
indexing"). The bulk script's `publish` skips flagged documents unless
`--include-flagged --note "…"` acknowledges them. API:
`document.assessment` (`api_design.md` §4), filters
`document.assessment.verdict`, `document.assessment.flags`,
`document.assessment.acknowledged`, facet `document.assessment.flags`.

## States

Document state is four independent fields, never collapsed
(`item_model.md` §3):

| Field | Values | Source of truth | Changed by |
| --- | --- | --- | --- |
| `state` | `ACTIVE`, `DELETED` | `items.deleted_at` | DeleteItem / UndeleteItem |
| `document.contentState` | `PENDING`, `AVAILABLE`, `FAILED` | derived: `items.current_revision_id` set → `AVAILABLE`, else `item_uploads.status = failed` → `FAILED`, else `PENDING` | upload completion |
| `document.publicationState` | `PUBLISHED`, `UNPUBLISHED` | `items.is_published` | PublishItem / UnpublishItem, contribution approval, source policy |
| `document.indexingState` | `PENDING`, `RUNNING`, `ANALYZED`, `HELD`, `SUCCEEDED`, `FAILED`, `OUTDATED`, `UNSUPPORTED` | `item_index_states.index_status` + `processed_version` | ingestion runs only (publishing enqueues one, "Analysis and indexing") |

`indexingState` maps `index_status`: `pending` → `PENDING`, `processing` →
`RUNNING`, `analyzed` → `ANALYZED` (analysis done, not indexed because
unpublished), `held` → `HELD` (published, assessment needs an acknowledgement;
not indexed), `ready` → `SUCCEEDED`, `failed` → `FAILED`, `unsupported` →
`UNSUPPORTED`; `OUTDATED` is `ready` with another `processing_version()` or
`analyzed` with another `analysis_version()`. `HELD` never reads `OUTDATED`:
it waits for a person first. Unpublishing an indexed document leaves it
`SUCCEEDED` (points kept, payload `published=false`).

Internal `item_index_states.index_status` and `item_uploads.status` keep
storage-oriented values; mapping belongs at the `backend/api` boundary and
must not leak them.

`contentState` transitions are intentionally narrow:

```text
CreateItem                              -> PENDING
CreateItemMedia (validated object)      -> AVAILABLE
CompleteItemUpload (validated object)   -> AVAILABLE
CompleteItemUpload (invalid object)     -> FAILED (also ITEM_TYPE_MISMATCH)
FAILED -> AVAILABLE                     (retry after a valid object is present)
AVAILABLE -> AVAILABLE                  (idempotent completion)
```

`AVAILABLE` does not imply searchable: only a `SUCCEEDED` (or `OUTDATED`
indexed) document has index points, served while it is published. A `SUCCEEDED` document whose
index was built with a different processing version than the current one is
`OUTDATED`, and so is an `ANALYZED` document whose analysis version differs.
The processing version (`processing_version()`, stored as
`item_index_states.processed_version` once indexed) names what the stored index depends
on: the parse profile (parser, chunker and preview representation versions),
the embedding model and the index schema version. The chat models —
classification and contextualization — are not part of it: switching them
never makes indexed documents `OUTDATED` (a document processed again gets
contexts from the new model). Each index point records the model that wrote
its context (`context_model`) and each run its configuration
(`ingestion_runs.configuration.contextualization_model`), for traceability.
`indexingError` and `lastIngestionRun` come from the document's
latest run task: the user-safe reason it was not processed and the run to open
for detail. Processing, re-processing (any state, by naming the document in
`selector.items`) and retrying (`:retry`) are all new Ingestion Runs over the
same stored original — nothing is uploaded again.

Runs retry only what time can fix (storage, index, a provider failing for the
moment — see "Model provider availability"). An embedding provider that
refuses the request itself (HTTP 400/404/413/422: a forbidden or unknown
model, a malformed request) fails the document at once with "The embedding
provider refused the request (HTTP n) …" and stops its run (`FAILED`, the rest
skipped), since every other document would be refused too; after an operator
fixes the configuration, retry the run. A model provider that is
**unavailable** (a rejected key, spent credit or quota, a lasting outage) fails
no document: the task returns to `QUEUED` (its document to `PENDING`) and the
run, still `RUNNING`, pauses — no document starts — for the provider's
`Retry-After` (at most 15 minutes), else 30 s doubling per pause up to 15
minutes, ±20%. Then one document probes the provider; when the provider
serves it, the run resumes, otherwise it pauses again for longer (a probe
that fails for its own content, or an archive expanded without a model call,
tells nothing: the next document probes). An exhausted key thus holds the run
instead of failing every document: raising the limit or fixing the key
resumes it by itself, cancelling it stops it. A document that meets an
unavailable provider three times while the provider served the others fails
with errorClass `provider_unavailable`; meeting a provider that served no
document since it last paused is never held against a document. The
provider's own message, which can carry account details, stays in the worker
log.

A `DELETED` document is never returned to normal callers and never serves
content; only `items.undelete` holders see it (`showDeleted`). Tombstone
storage strategy remains internal.

## Revisions

Every document keeps its content in `item_revisions` (`item_model.md` §4.8).
Upload creates revision 1; approved `NEW_REVISION` contributions, source
versions and `RollbackItem` append revisions, reusing stored objects where
possible. Every revision keeps the Document's file class (`itemType`): a
NEW_REVISION contribution of another class is `FAILED_PRECONDITION` reason
`ITEM_TYPE_MISMATCH` (at create and approve), and a source version of another
class is not appended (the sync reports it). `document.mimeType`, `sizeBytes`
and `fileName` follow the current revision, and a content change resets derived preview metadata and sets
`indexingState: PENDING`; a published document is analyzed and indexed again
by an explicit run — an approved NEW_REVISION is enqueued into the `PUBLISH`
run like a publication — and held when its new revision is flagged and not
acknowledged. `document.indexedRevision` names the revision the analysis and,
once indexed, the search index were built from; citations name their own revision. Revisions are
read with `ListItemRevisions` / `GetItemRevision`.

## Archives

A `.zip`, `.rar` (RAR 4 and 5) or `.7z` may be created like any other file
(`CreateItem` or `CreateItemMedia`) into a **STANDARD collection**, as
`KNOWLEDGE`. Into a PERSONAL collection, or as a `CONVERSATION_ATTACHMENT`, it
is rejected with `INVALID_ARGUMENT` reason `FORMAT_NOT_ALLOWED`. The response
is the archive's own document (`itemType` `ARCHIVE`), pending like any upload.
An archive is an upload record, not knowledge: it is never parsed or indexed
itself.

The web client's Contribute dialog never uploads an archive: contributions
are uploaded to the contributor's PERSONAL collection, where an archive is not
allowed. It opens a dropped or picked ZIP (or folder) in the browser and
uploads each supported member as an ordinary file — flat, at most 100 per
send — so every member is its own document and contribution, reviewed like
any upload. Server-side expansion below serves clients that upload an archive
straight into a STANDARD collection.

An Ingestion Run that includes the archive expands it. Each accepted member
becomes an ordinary pending `KNOWLEDGE` document — published exactly when the
archive is — whose `parentItem` is the
**archive's collection** — its own Item, upload ledger row, revision and
object — and is appended to that same run as a task, so it is analyzed —
and, published, contextually chunked, embedded, indexed and cited — exactly like a file uploaded
directly. Members are collection children, not document children,
because retrieval scopes every chunk by its
governing collection. Lineage is kept on the child's upload ledger row
(`item_uploads.archive_item_id` and `archive_path`; its name is the path's
basename), not on the Item; the archive's revision records
`exports.archive = {status, expanded_at, document_count, skipped_count,
skipped[], error}`.

Safety and limits (defaults), the same for every format: at most 5,000 entries
inspected, 500 documents produced (the rest reported as skipped), 2 GiB
expanded in total, 100 MiB per member, and a 200:1 compression ratio — per
member over 1 MiB for a ZIP, which states each member's compressed size; for
the whole archive, once it expands past 1 MiB, for a RAR or 7z, which do not.
Traversing or absolute paths, symbolic links, encrypted and empty members,
nested archives (`.zip .rar .7z`), hidden files and unsupported formats are
skipped with a reason; archiving debris (`__MACOSX`, `.DS_Store`) is dropped
silently. A bomb, an over-limit expansion or an unreadable archive (an
encrypted RAR or 7z header included) fails the archive's run task and adds no
documents; a member longer than its entry declares fails it too. Member paths
never choose a filesystem location. The format is told by the file's
signature, not its name: ZIP is read with Python's `zipfile`, RAR and 7z with
libarchive (`libarchive-c` over the system `libarchive13`).

Expansion is idempotent: a child's identity derives from the archive and the
member path, so a retried batch resumes rather than duplicating. Every
accepted member is registered first; then the members still without bytes are
extracted in one pass in archive order (a solid RAR or 7z decompresses every
member before the one asked for), each stored and its temporary file deleted
before the next is written.

A successful expansion deletes the archive document (tombstone): what it held
now lives in the collection as ordinary documents. The tombstoned row stays as
the children's lineage and keeps the skip report. A failed expansion keeps
the archive `indexingState: FAILED` with the reason, so it stays visible and
can be processed again. Deleting a child is independent of the archive.

## Bulk ingestion

Large corpora (the HCM-UTE website crawl, a university's document archive)
are loaded by a local, in-process script, `backend/script/ingestion_prod/`
(`python -m script.ingestion_prod <profile> <command>`), never through the web
contribution flow, which stays the path for what members contribute. One
profile per workspace (`utex/`, `ftu/`) names the workspace, the acting
member, the root collection, the data root and its folder-mapping rules; its
ledger (`<root>/ingest/state.sqlite`) and reports (`<root>/reports/`) are
local, outside the repository. `init` seeds the workspace (the seed's
templates, taxonomy and folders, idempotent) and verifies it. The script imports the
application services and acts as a real member principal, so authorization,
audit and idempotency are the API's own:

1. **Plan.** The corpus (its records, "Source metadata" below, or every file) is deduplicated by
   `sha256` (and inode: hard links), files that would certainly fail are left
   out with a reason (empty, a format processing does not read — images
   included —, over `UploadConfig`'s upload or processing limit, a PDF over the
   parser's page cap or unreadable, likely personal data), and every other
   file is mapped to a folder of the collection.
2. **Import.** Each planned file becomes a document in its folder, created
   **UNPUBLISHED** by `CreateItem` (`published=false`, in process only), its
   object stored at the upload key and `CompleteItemUpload`. The `requestId`
   derives from the content; before creating, a live document of the member
   with the same name and size in the folder is taken over when its stored
   bytes have the content, or — still waiting for its bytes — when this
   content's `requestId` created it (an interrupted import), so a re-run never
   duplicates and never binds other bytes. Archives are uploaded whole; their run
   expands them ("Archives") into documents as unpublished as the archive.
3. **Analyze.** Imported documents are analyzed (ANALYZE only: they are
   unpublished, so nothing is embedded) in runs of trigger `BULK`
   (`IngestionRuns.create_bulk`, at most 1000 explicit items each), created
   while the queued and running documents of the open runs stay under a bound.
   The script's own `bulk` lane worker executes them with the model profile of
   `.env.ingestion` ("Run lanes"); the default lane never claims them. Each
   document's task outcome, `errorClass` and assessment verdict and flags are
   kept in the ledger and its reports; stopping the
   script queues its running documents again and the next start resumes the
   open runs; a document whose task a dead worker left (`interrupted`) is
   taken again by the next cohort. A cohort's `requestId` derives from its cohort number and
   documents, so creating it again replays the run; a run created but not
   recorded (the script killed in between) is adopted by the next start from
   the open `BULK` runs holding the ledger's documents.
4. **Publish.** Nothing is published automatically: after review, the
   script's `publish` publishes a chosen scope (a folder, or everything
   analyzed) through PublishItem, one audited call per document, each
   recorded in the ledger as it is published (the next `publish` records the
   documents the database shows published that the ledger missed). It skips
   documents that need an acknowledgement — the current revision's
   assessment is `review` or `reject` and not acknowledged for that revision
   (reported per flag) — unless `--include-flagged --note "…"` acknowledges
   them (the note becomes each one's `assessmentNote`); that option also
   releases the scope's `HELD` published documents. Each publication appends
   its document to a `BULK` run ("Analysis and indexing"), which `publish`
   executes itself in the script's `bulk` lane with the `.env.ingestion`
   profile, waiting until those runs finish (`--no-index` publishes only; the
   next `publish` indexes). Before publishing, it re-runs in a `BULK` run the
   published documents an earlier `publish` left unindexed (a cancelled run, a
   dead lane), and records failed ones in the ledger (`retry`, `process`).
   `--qdrant-bulk` belongs to `publish`: analysis writes no index points.
   `status` and `report` also write `reports/review-<ts>.csv` (record id,
   title, folder, verdict, flags, reasons, duplicates, item link
   `<web origin>/doc/<id>`).

The source URL of a crawled file stays in the data root's records and the
ledger, not on the document (a record's URL is in its `source_metadata`).
Legacy Office files are processed through their PDF
conversion (`.doc`, `.ppt`) or as workbooks (`.xls`) ("Formats").

**Source metadata (records layout).** A crawl writes one normalised record per
document or catalogue entry to `<root>/records/<source>.jsonl` (raw fields in
`source_metadata`, normalised ones beside them, never merged) and the source's
classification nodes to `categories/<source>.jsonl`; the ledger moves to
`<root>/ingest/state.sqlite`. The plan reads the records instead of walking
the tree: each downloaded file of a document role becomes a document, a
metadata-only record one generated Markdown document (its catalogue card);
contents are deduplicated by `sha256` across sources, the first source of the
profile's order giving the metadata, and a record keeps its document when its
content changes later (idempotent by record and content). A record's document
is named after the record's title, described by its abstract, and receives
the record whole in `document_profiles.source_metadata` (record id, URL, raw
and normalised fields, categories with their paths) and the profile fields it
states, with field source `source`: number, full issue and effective dates,
the issuing unit (org-unit by label) and applicability (program by MOET code,
else faculty) for the kinds a unit issues or addresses. Extraction never
overwrites a `source` field; a person's edit wins over both. A changed record
is applied again on the next import (its name and summary only while they are
the ones the import set). Source categories are matched to published
concepts by folded label, notation or MOET code; matches become hints of
CLASSIFYING, and an unresolved subject, program or course category with
enough imported records becomes a `new_concept` ConceptProposal with origin
`SOURCE` and the documents as evidence — the import never creates a concept.

## Idempotency

`requestId` (UUID, AIP-155) scope is authenticated actor + workspace +
CreateItem. A retry with the same `requestId` and the same normalized request
returns the first result (the same Item); a `PENDING` document may carry a
refreshed `uploadUri`. Reusing a `requestId` with a different `parentItem`,
`fileName`, `mimeType`, `sizeBytes` or `purpose` is `INVALID_ARGUMENT` reason
`REQUEST_ID_REUSED` and never mutates the existing document. For
`CreateItemMedia`, the first file's normalized metadata and content binding
belong to that `requestId`; a different file under the same `requestId` is
`REQUEST_ID_REUSED` too.
`CompleteItemUpload` is idempotent by itself.

## Errors

Errors are `google.rpc.Status` with `ErrorInfo {reason, domain:
"bomesh.app"}` (`api_design.md` §1).

| Situation | Error | `ErrorInfo.reason` |
| --- | --- | --- |
| Not signed in | `UNAUTHENTICATED` | — |
| `parentItem` unreadable, or missing permission | `PERMISSION_DENIED` | — |
| `parentItem` is a DOCUMENT; missing `mimeType` | `INVALID_ARGUMENT` | — |
| Image outside an attachment, archive outside a STANDARD collection, attachment outside the caller's PERSONAL collection | `INVALID_ARGUMENT` | `FORMAT_NOT_ALLOWED` |
| File above the upload limit | `INVALID_ARGUMENT` | `FILE_TOO_LARGE` |
| `requestId` reused for a different request | `INVALID_ARGUMENT` | `REQUEST_ID_REUSED` |
| Completion before the object is stored | `FAILED_PRECONDITION` | `UPLOAD_INCOMPLETE` |
| Validated content of another file class than `itemType` | upload `FAILED` (`contentState: FAILED`) | `ITEM_TYPE_MISMATCH` (upload error code) |
| NEW_REVISION candidate of another file class than `replacesItem` | `FAILED_PRECONDITION` | `ITEM_TYPE_MISMATCH` |
| Content change while a contribution on the item is open | `FAILED_PRECONDITION` | `CONTRIBUTION_OPEN` |
| Publishing or approving a document whose current-revision assessment is `review`/`reject` and not acknowledged, without `acknowledgeAssessment` | `FAILED_PRECONDITION` (`metadata`: `verdict`, `flags`, `revisionNumber`) | `ASSESSMENT_REVIEW_REQUIRED` |
| `acknowledgeAssessment` without a non-blank `assessmentNote`, a note over 500 characters, or a note without `acknowledgeAssessment` | `INVALID_ARGUMENT` (field `assessmentNote`) | — |
| Stale `etag` | `ABORTED` | `ETAG_MISMATCH` |
| Unknown or deleted item | `NOT_FOUND` | — |
| Throttled | `RESOURCE_EXHAUSTED` | — |

## Implementation gate

Implementation must converge `CreateItem` and `CreateItemMedia` on one
document creation pipeline, keep object storage inside `bomesh.storage`, keep
content lifecycle in Item services, and keep processing in
`ItemIngestionService`, reached only through an Ingestion Run (publishing
enqueues the document into one, never processes it in the request). No public
upload ID and no upload-triggered processing.

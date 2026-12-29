# Unified Item model

Status: **canonical Item-domain design, implemented by the backend.** This
document owns the Item domain decisions; `design.dbml`
is the schema, `openapi.yaml` the contract, `api_design.md` the method
catalogue, and `database_architecture.md` the database principles.

## 1. What existed before the rebuild (legacy)

The "Implemented" column is the legacy code before the rebuild and the evidence for the
refactor. The last two columns are legacy history: what the deleted legacy design
documents described and what the pre-review API draft proposed.

| Concern | Implemented (legacy code) | Legacy history: legacy design docs | Legacy history: pre-review API draft |
| --- | --- | --- | --- |
| Identity | One `items` table, `item_type` `collection`/`document`, adjacency list (`backend/bomesh/db/models/knowledge.py`) | same | `knowledgeBases` + `documents` as two API resources |
| Hierarchy | Trigger: collections only as roots, same tenant, live parent, no cycles, no document → collection (`models/triggers.py`); no move, no restore, no subtree delete | same | `UpdateDocument.knowledgeBase` (move) |
| Roots | Any parentless collection; per-member system collections `personal_uploads`, `conversation_artifacts` (now `services/knowledge_items/item_store.py`) | — | `KnowledgeBase.type PERSONAL` |
| Access | Collection-scoped `role_assignments`, inherited down until `inherit_access=false`, recursive CTE per request, no cache (`identity_access/authorization.py:76-216`) | same | `knowledgeBases:setIamPolicy`, `workspaceMembers` principal |
| Retrieval auth | Qdrant pre-filter `tenant_id` + `collection_item_id ∈ allowed` (`document_index/_qdrant.py:331-361`); the governing collection is frozen into the payload at index time (`item_ingestion.py:184,318`) | same | — |
| Content | `items.storage_key` + private `item_uploads` ledger; `artifact_revisions` used only by assistant artifacts (now `services/artifacts/artifact_store.py`) | same | `documents/{d}/revisions` |
| Review/publication | none | — | `Document.state` mixing `UPLOADING/PRIVATE/DRAFT/PUBLISHED/UNPUBLISHED/DELETED`; `contributions`; approval "starts one ingestion run" |
| Curation | none | — | `collections` (curated lists) + `collections/{c}/items` |
| Ingestion | `ingestion_runs` + `ingestion_run_items` snapshot by `INSERT … SELECT` under an advisory lock (now `services/ingestion/run_engine.py`) | same | `selector {documents, knowledgeBase}` |

UX (`apps/ux_preview/docs/KNOWLEDGE_HUB.md:22-33`, `DOCUMENT_LIFECYCLE.md`):
a document lives in exactly one knowledge base; saved, recent, spaces,
featured and concept labels *reference* it and never grant access; review is separate from processing; no nested-folder UI exists yet.

## 2. Problems found

1. **Two API identities for one row.** The pre-review draft exposed root collections as
   `knowledgeBases` and their documents as `documents`, while the database,
   permissions (`collection.*`), ingestion and citations all key on one Item ID.
   Nested collections had no API resource at all.
2. **"Collection" meant two things.** The DB/legacy Collection is an access
   boundary; the draft/UX "collection" was a curated list that must grant
   nothing. Resolved: `COLLECTION` is only the container and access boundary;
   curated lists are not part of the model.
3. **One status for four concerns.** The draft `Document.state` merged upload,
   privacy, review and publication; the DB overloads `items.status` with
   `deleted`, so a restore cannot know the prior state.
4. **Approval implied ingestion** in the draft, against the inventory/processing split
   (`database_architecture.md`, "Knowledge inventory vs ingestion execution").
   Since 2026-11 the split is by phase instead: analysis is always an explicit
   run (before review), and publishing — approval included — starts only the
   indexing of an analyzed document (4.7, `document_contract.md` "Analysis and
   indexing").
5. **Collection delete did not cascade**: live
   descendants of a deleted collection stayed reachable to tenant-wide roles,
   and their chunks stayed in Qdrant. *Fixed (§8 step 3).*
6. **Moving is unsafe with the current index.** The payload's frozen
   `collection_item_id` would keep a moved document visible to the old
   collection's readers.
7. **Root `inherit_access` defaults to true.** Harmless today, but a root moved
   under another collection would silently start inheriting.
8. **Artifacts are ingestible by accident.** Artifact Items have a
   `storage_key` and no upload row, so ingestion's candidate filter accepts
   them (`ingestion.py:946-950`). *Implemented defect.*
9. **Document revisions have no store.** `artifact_revisions` serves
   artifacts only, so document version history (UX Reader) had nowhere to live.

## 3. Final domain model

```text
Workspace (tenants)
 ├─ Item ─ COLLECTION (root)        UX "knowledge base"; access boundary
 │   ├─ Item ─ COLLECTION (nested)  inherits unless inheritAccess = false
 │   │   └─ Item ─ DOCUMENT
 │   ├─ Item ─ DOCUMENT
 │   │    ├─ revisions/{n}          immutable content (item_revisions)
 │   │    ├─ content                derived reader view (the Structured Document as blocks)
 │   │    └─ Item ─ DOCUMENT        nested under a Document, source sync only
 │   └─ shortcuts/{document} ┄┄▶ DOCUMENT canonically elsewhere (item_shortcuts; no grant)
 ├─ Item ─ COLLECTION type PERSONAL one per member ("My files"); owner-only
 ├─ (hidden) COLLECTION type conversation_artifacts → Assistant `artifacts`
 │
 ├─ Contribution ──item──▶ candidate DOCUMENT ──target──▶ COLLECTION
 ├─ ConceptScheme ── concepts ── labels / broader  (taxonomy, 4.13)
 │    └─ item_concepts ──▶ DOCUMENT   (labels; never grant access)
 ├─ Space ── materials ──ref──▶ Item              (never grants access)
 ├─ Member ── savedItems / recentItems ──ref──▶ Item
 ├─ Source ──targetCollection──▶ COLLECTION; ExternalResource ──▶ DOCUMENT
 └─ IngestionRun ── tasks (snapshot) ──▶ DOCUMENT
```

| Resource | Owns | Lifecycle | Persistence |
| --- | --- | --- | --- |
| Item | identity, kind and type, hierarchy, name, kind facet | `ACTIVE` ⇄ `DELETED` (soft, 30-day retention, subtree cohort) | `items` |
| Item revision | immutable content version | append-only, tombstone | `item_revisions` (renamed `artifact_revisions`) |
| Upload ledger | idempotent upload of a revision's bytes; archive-member lineage | pending → available / failed; private | `item_uploads` |
| Contribution | review of one candidate document | `ANALYZING → IN_REVIEW ⇄ CHANGES_REQUESTED → APPROVED / REJECTED / WITHDRAWN` | `contributions` (new) |
| IAM policy | who holds which role on a collection | grant/revoke (tombstone) | `role_assignments` |
| Source / ExternalResource | provider scope and identity | unchanged | `ingestion_sources`, `external_resources` |
| Ingestion run / task | one processing execution over a snapshot | unchanged | `ingestion_runs`, `ingestion_run_items` |
| Citation | blocks (`refs`) of one Structured Document of one revision, with their quote and location | written with its message, review cell or request; never changed | `message_citations`, citation JSON of review cells and requests |
| Concept scheme / Concept | a taxonomy axis and its concepts, labels and relations | concept `DRAFT → PUBLISHED → DEPRECATED`; scheme versions on publish | `concept_schemes`, `concepts`, `concept_labels`, `concept_relations`, `concept_scheme_versions` |
| Item shortcut | shortcut of a Document inside another Collection | create / soft delete; follows the container's delete cohort | `item_shortcuts` (new) |
| Artifact | assistant output and its revisions | Assistant domain | Item row in a hidden system collection + `item_revisions` |

Document state is four independent fields, never collapsed:

| Field | Values | Source of truth | Changed by |
| --- | --- | --- | --- |
| `state` | `ACTIVE`, `DELETED` | `items.deleted_at` | Delete / Undelete |
| `document.contentState` | `PENDING`, `AVAILABLE`, `FAILED` | derived: `items.current_revision_id` set → `AVAILABLE`, else `item_uploads.status = failed` → `FAILED`, else `PENDING` | upload completion |
| `document.publicationState` | `PUBLISHED`, `UNPUBLISHED` | `items.is_published` | Publish / Unpublish, contribution approval, source policy |
| `document.indexingState` | `PENDING`, `RUNNING`, `ANALYZED`, `HELD`, `SUCCEEDED`, `FAILED`, `OUTDATED`, `UNSUPPORTED` | `item_index_states.index_status` + `processed_version` | ingestion runs only; publishing enqueues the document into a `PUBLISH` run |

Analysis (parse, chunk, metadata, classification, value assessment) is always
an explicit ingestion run, whatever the publication state. Indexing
(contextualization, embedding, index points) happens only for published
documents and is started by publishing (PublishItem, ApproveContribution, the
bulk script's `publish`) or by an explicit run over published documents: an
unpublished document is never embedded. Publishing a document whose value
assessment is not `OK` needs an explicit, audited acknowledgement for its
current revision (`document.assessment`, `document_contract.md` "Value
assessment").

Review state lives on the Contribution, not the Item.

## 4. Decisions

**4.1 One API resource, `workspaces/{workspace}/items/{item}`.** `itemKind`
selects exactly one facet (`collection` or `document`); common fields are
shared. Rejected: `documents` + `collections` as separate resources over one
table (two sources of truth, duplicated list/search/IAM/move code), and a
flat schema with every subtype column nullable. Names are flat (Drive-style,
`parentItem` is a field), so a move never renames an Item, its citations or
its references. The UX keeps its words: a root collection is a "knowledge
base", nested collections are folders, documents are documents.

**4.2 Canonical hierarchy plus item shortcuts (Option B, Documents only).** Every
Item keeps exactly one canonical parent; that parent alone defines
`parentItem`, `ancestors`, inherited access, subtree search, conversation
scope and the `ancestors:` filter of ingestion selectors. An *item shortcut*
(`items/{collection}/shortcuts/{document}`, table `item_shortcuts`) additionally
shows a Document inside another Collection, like a Drive shortcut: same Item
ID, no copied object, no extra embeddings, no grant. It was called an item
link; a URL handed to people is a Share (`resource_shares`,
`database_architecture.md` "Resource shares"), which is never part of the tree.
Decisions:

- Targets are Documents only. Collection targets would allow navigation
  cycles and raise "does a subtree reached through a shortcut belong to this
  collection?" for search, scope and counts; no UX flow needs them.
- A shortcut is shown only to callers who can read both the container and the
  target (invariant 3); otherwise it is absent, never "locked".
- Shortcuts are not hierarchy: they never change `ancestors`, `childCount`,
  `documentCount`, subtree filters or retrieval. Collections expose
  `shortcutCount`; clients list shortcuts with `ListItemShortcuts` next to
  `ListItems`.
- Lifecycle: moving the target keeps its shortcuts; moving it into a
  container that has a shortcut to it removes that shortcut; deleting the
  container tombstones its shortcuts in the same cohort; a deleted target hides
  the shortcut until undelete; MergeItem re-points shortcuts to a duplicate
  onto the kept Document.
- Saved/recent items and space materials remain per-purpose references
  (`KNOWLEDGE_HUB.md:31,88`); a shortcut is governed by its container's access.

**4.3 No synthetic workspace root Item.** Root collections are the access
boundaries; a root Item would make every grant inherit from one place and adds
nothing the workspace scope does not already provide. Roots are listed with
`filter=parentItem=""`. Roots always store `inherit_access = false`.

**4.4 Personal collection stays a Collection** (`itemType PERSONAL`, one per
member, owner grant only, not shareable, not deletable, not movable). It is
created with the membership; `Member.personalCollection` names it. Conversation
attachments live there with `purpose CONVERSATION_ATTACHMENT`. Tenant-wide
roles keep reading it, as today (`services/knowledge_items/item_store.py`).

**4.5 Artifacts stay an Assistant resource; their owner's My files holds a
copy.** They already reuse the Item row and revision table for storage and
previews; exposing them through `items` too would give one row two public
resources. The items API, search and ingestion exclude the hidden Collection
of `item_type` `conversation_artifacts`. Publishing an artifact creates a new
Document Item in a collection (`items.create`).

Everything a member uploads or the assistant makes for them is in their My
files, so every artifact (kinds `FILE`, `DRAFT` — student reports included —
`STUDY_GUIDE`, `QUIZ`, `EVIDENCE_REVIEW`) also has a *copy*: an ordinary
KNOWLEDGE Document in the owner's PERSONAL collection (only the owner's, even
for `audience SPACE`), the member's file from then on.

- Identity: the copy's ID is derived from the artifact
  (`artifact_copy_id(workspace, artifact)`, uuid5 like
  `personal_collection_id`), so no column links them and every sync is
  idempotent. Each copy revision records the artifact revision number it was
  made from in `item_revisions.external_version` (a source's version, which
  the artifact is here). No schema change.
- Content: what the owner would download, rendered as the owner reads the
  artifact then. A `FILE` reuses its revision (`content_id`, no object copy,
  as publishing does); a `DRAFT`, `STUDY_GUIDE` or `QUIZ` is its DOCX export
  (a report in its academic layout, as ExportArtifact makes it); an
  `EVIDENCE_REVIEW` its Markdown. An export is new derived content with its
  own `content_id`. A `FILE` My files refuses as KNOWLEDGE (image, ZIP) gets
  no copy. Display name: the artifact's title when the copy is created;
  later renames on either side are independent.
- When: the first complete revision creates the copy — the generation
  operation completed, or the agent wrote a FILE — and each newer artifact
  revision (assistant, edit, rollback, deleted newest edit) appends one copy
  revision. A person's edits sync after 30 quiet seconds, a newer edit
  restarting the wait, so an autosave burst is one revision. The API process
  schedules syncs after the artifact's commit (the artifact engine's
  background tasks, turned on at startup); a sync never fails the artifact
  write: an artifact that is generating, failed or deleted, whose owner left
  the workspace or cannot read every source now, or a storage error, leaves
  the copy at its last revision (logged), and the next revision tries again.
  Syncs pending when the API stops are dropped; `python -m script.artifact_copies
  <workspace> [--member <user>]` catches up (idempotent).
- Lifecycle: the copy is `PUBLISHED` in My files and waits `PENDING` like an
  upload; nothing processes it until its owner does. Deleting the copy is
  final: later revisions never recreate it (the tombstoned row keeps the ID
  taken). Deleting the artifact keeps the copy — it is the member's file;
  the artifact's undo window does not reach into My files.
- Retrieval: a processed copy feeds retrieval for its owner like any
  personal document, so a later answer may cite what the assistant wrote.
  Accepted explicitly, unmarked: the member processes the copy themselves,
  a citation of it names a PERSONAL document (`document.collectionKind`) the
  owner sees as their own file, and no other member retrieves it.

Rejected: an `artifacts.library_item_id` column (the derived ID already names
the copy; a column would be kept equal by hand); exposing the artifact's own
Item in My files (one row, two resources); a shortcut (shortcuts show
Documents of the tree, and the artifact Item is hidden); a durable queue or a
worker job (copies are idempotent and caught up by the script).

**4.6 Publication is a placement fact plus one flag.** A document is visible
to the readers of its governing collection when it is `PUBLISHED`; editors
also see `UNPUBLISHED` ones. A contributor's draft is a document in their
personal collection, so "private", "draft" and "in review" need no Item
state. `UNPUBLISHED` covers review-first sources and deliberate unpublishing.
The output `document.collectionKind` (`PERSONAL` under a member's My files,
else `STANDARD`) is derived from placement, not stored, and filterable, so a
surface can tell the private scope from shared knowledge even for callers
who read both (tenant admins, §9.2). Browse, the workspace's public knowledge,
lists only `STANDARD`, `PUBLISHED` documents whose processing finished
(`indexingState` `SUCCEEDED` or `OUTDATED`): an upload stays in My files; a
contribution appears once it is approved (moved and published) and indexed.

**4.7 Contributions are a separate resource; analysis comes before review,
indexing after approval.**
A reviewer first analyzes a NEW_DOCUMENT candidate with an explicit Ingestion
Run (Documents → Processing; `contributions.review` on the deciding collection
is enough to name it in `items[]`). The candidate is unpublished, so the run
analyzes only — parse, classification, value assessment, no embedding — and
leaves it `ANALYZED`. Its CLASSIFYING step matches rules against
the target collection, not the contributor's PERSONAL one, and replaces the
contribution's suggested concepts, summary and title, and its assessment
drives the contribution `flags` (`PERSONAL_DATA`, `DUPLICATE`, `JUNK`,
`LOW_VALUE`): the assistant classifies and assesses, the reviewer decides.
Approval requires that analysis (`indexingState` `ANALYZED`, `SUCCEEDED`,
`OUTDATED` or `UNSUPPORTED`, else `CANDIDATE_NOT_PROCESSED`) and, for a
flagged candidate, `acknowledgeAssessment` with a note
(`ASSESSMENT_REVIEW_REQUIRED` otherwise). It moves the candidate into the
target collection and publishes it, or publishes a source candidate in place,
or appends a revision to the replaced document (NEW_REVISION) — and, being a
publication, enqueues the published document into a `PUBLISH` run that reuses
the analysis and indexes it. Rejected: processing everything on approval (the
reviewer would decide without the classification and assessment); an
automatic run on submit (cost for every declined file, and the reviewer
chooses what to analyze); embedding before review (vectors of documents that
may never be published, personal data included).

**4.8 One revision store for every Document.** `artifact_revisions` →
`item_revisions` (rename; same columns plus `contribution_id`,
`external_version`, `restored_from`). Upload creates revision 1; rollback and
approved revisions reuse stored bytes by copying the revision's `content_id`
(the identity the object key is derived from, `database_architecture.md`
"Object storage"), so a purge deletes an object only when no live revision of
a non-purged Item still has that `content_id`. A revision owns everything
about its version — `content_id`, `mime_type`, `size_bytes`, `file_name` and
the derived `exports` (representation, cover, Structured Document manifest) — and
`items.current_revision_id` names the one the Document shows, so `items`
copies none of it and no row stores an object key. The pointer is not derived
data kept by hand: a deferred constraint trigger requires it to be the newest
live revision of the Item and to be set whenever one exists
(`database_architecture.md`, "Current revision pointer"). A pending upload's
promise (`content_id`, type, size, name) is the private `item_uploads` row until
completion turns it into revision 1; a file extracted from a ZIP archive keeps
its lineage there (`archive_item_id`, `archive_path`). `item_index_states.indexed_revision_number`
names the revision the chunks belong to; citations name their own revision. Rejected: a
parallel `document_revisions` table (same shape, duplicate code); copying
`storage_key`/`mime_type`/`size_bytes`/`file_name` onto `items` (four columns
kept equal by hand, and an object key string in two tables); content-addressed
keys (`sha256` of the bytes: a presigned upload would need a staging object
and a server-side copy, or a client-supplied checksum, before its key exists).

**4.9 Moves are a custom method** (`:move`), not an Update of `parentItem`:
they need permission on two places and an index update. Crossing an access
boundary also needs `items.setIamPolicy` on the source boundary, so an editor
cannot widen or narrow who reads content. Source-managed items (including
source contribution candidates), candidates of open contributions and
conversation attachments cannot move. A document may move into the caller's
own personal collection (an owner taking content out); never into another
member's. A collection moved to the root becomes an access boundary.

**4.10 Retrieval: PostgreSQL decides, Qdrant pre-filters.** The payload keeps
`collection_item_id` (governing collection) and gains `published`. Search
pre-filters on `tenant_id`, `is_deleted = false` and
`collection_item_id ∈ readable` with `published = true OR collection_item_id ∈
editable` (both sets computed in PostgreSQL per request; `must_not published =
false`, so points without the key still match during the backfill), then
re-checks every hit in PostgreSQL (invariant 3) before any text reaches the
caller or the agent. Viewer, content and citation reads authorize in
PostgreSQL and then fetch by `item_id`, never by the payload's collection, so
a lagging payload cannot hide content. A document move rewrites its chunks'
`collection_item_id` (no re-embedding); a collection move changes no payload
because governing collections inside the subtree do not change.
Move, publish, unpublish, delete and undelete set `item_index_states.payload_dirty_at` in
their transaction; the payload update runs after commit and a scheduled job
retries dirty rows, so the index converges durably without an outbox table.
Undelete un-tombstones the cohort's points (or sets `index_status pending`
if they were purged). Only documents indexed while published have points:
an unpublished (`analyzed`) or `held` document has none, so search and the
assistant never reach it, and editors find it through PostgreSQL listings and
filters only; the `published` payload flag hides the points of a document
unpublished after indexing.

**4.11 Kind and type are two axes.** `items.item_kind` (API `itemKind`:
`COLLECTION` | `DOCUMENT`) is the structural kind: it decides containment,
content ownership and whether grants are allowed. `items.item_type` (API
`itemType`, output only, UPPER_SNAKE) classifies an Item within its kind. Both
are immutable (the tree trigger rejects a change).

- Collections: `standard` (every Collection a client creates), `personal`
  (a member's My files, server-created) and `conversation_artifacts` (the
  hidden Collection that holds artifacts; never exposed). A non-standard
  Collection is never discoverable and never accepts contributions.
- Documents: the platform file class of the content, derived from the
  validated MIME type and file name by one shared function (the full
  per-extension list is the Format registry in `document_viewer.md`):

  | `item_type` | Formats |
  | --- | --- |
  | `pdf` | `application/pdf` |
  | `word` | DOCX, DOC |
  | `presentation` | PPTX, PPT |
  | `spreadsheet` | XLSX, XLS, CSV, TSV |
  | `markdown` | MD, Markdown, RST |
  | `html` | HTML, HTM |
  | `plain_text` | TXT, LOG, SQL, any other `text/*` |
  | `data` | JSON, JSONL, XML, YAML |
  | `image` | `image/*` |
  | `audio` | `audio/*` |
  | `video` | `video/*` |
  | `archive` | ZIP |
  | `other` | anything else |

  Every revision and pending upload of a Document maps to the same class;
  the exact MIME type stays on the revision or upload. CreateItem derives the
  class from the declared MIME type and file name; completion re-derives it
  from the validated object and fails the upload (`contentState FAILED`, error
  code `ITEM_TYPE_MISMATCH`) when it differs. A NEW_REVISION contribution whose
  candidate has another class than the replaced Document fails at create and
  at approve (`FAILED_PRECONDITION`, reason `ITEM_TYPE_MISMATCH`); an artifact
  revision of another class is `INVALID_ARGUMENT` with the same reason; a
  source version of another class is not appended (the current revision stays)
  and the sync reports the resource as failed.

The type is never a business taxonomy, an Artifact kind, a document purpose or
a tenant setting: subject classification is the concept schemes (4.13).
Rejected: a free-form document type with a per-workspace list of allowed
values (an unchecked string beside the concept schemes, filtered and faceted
like them, with no rule tying it to content); a separate discriminator for
special Collections (a second
discriminator the authorizer and triggers had to read beside the kind).

**4.12 Merge re-points references.** `:merge {targetItem}` keeps one Document
and retires a duplicate in one transaction: every reference to the duplicate
(`item_shortcuts`, `saved_items`, `recent_items`, `space_materials`,
`message_items`) is re-pointed to the kept Document — set-based, deduplicated on
each table's unique key, so a reference the kept Document already has wins —
the duplicate is soft-deleted and an `audit_logs` row (action `merge`, subject
the duplicate, details `{target}`) records the merge. Reads never resolve
merges, so there is no merge pointer column and no merged-from field. Undelete
restores only the duplicate; the moved references stay on the kept Document.
Historical rows (rejected `item_concepts`, audit, notifications) keep naming the
duplicate. Rejected: a merge pointer on the duplicate resolved at read time
(every reference read follows a chain, and readability is checked on a
different Item than the one stored).

**4.13 Taxonomy: faceted SKOS concept schemes.** Subject classification is a
set of independent concept schemes per workspace (`concept_schemes`), forked
from platform templates (`tenant_id` NULL). A *classification* scheme
(domain, function, document type, audience) labels Documents; an *authority*
scheme (org unit, program, course) supplies metadata values (issuer,
applicability, member affiliation) or query and classifier hints, and never
labels. Each scheme carries its cardinality (`min_labels`, `max_labels`,
`has_primary`), `max_depth`, `assign_top_concepts`, section labels, LLM policy
and thresholds.

- **Concepts** (`concepts`): `notation` is the immutable API ID, never reused;
  `draft → published → deprecated` (+ `concept_replacements`); a never
  published draft may be soft-deleted. **Labels** (`concept_labels`):
  pref/alt/hidden per language, matched on `normalized` (diacritics kept;
  accent-insensitive matching folds in code). **Relations**
  (`concept_relations`): `broader` (poly-hierarchy) and `related`.
- **Closure** (`concept_closure`): ancestor/descendant/shortest depth of the
  *published* graph, rebuilt per scheme on publish; hierarchical filters and
  facets roll up through it.
- **Versions** (`concept_scheme_versions`): `:publish` validates, writes an
  immutable snapshot (the classifier's and query mapper's only input), the
  change list and the reclassification scope (`trigger_type = taxonomy` run).
- **Assignments** (`item_concepts`): one row per (Document, concept, section)
  with source, confidence, state (`suggested | accepted | rejected`), version
  and evidence; `item_classifications` records the per-scheme outcome
  (assigned, empty, uncertain, failed). Rules (`concept_rules`), groups,
  mappings (`concept_mappings`: SKOS `exact`, `close`, `broad`, `narrow` or
  `related` match to an external code or another scheme's notation) and
  proposals complete the model.
- **Metadata**: `document_profiles` (issuer, number, dates, applicability),
  `document_applicability`, `document_supersessions`; `member_affiliations`.

| # | Invariant | Enforced by |
| --- | --- | --- |
| I1 | ≤ 1 prefLabel per language per concept | partial unique index |
| I2 | pref/alt/hidden disjoint within a concept (`normalized`) | unique index |
| I3 | no `broader` cycle, multiple parents included | trigger + publish validator |
| I4 | `related` never joins an ancestor and descendant | publish validator |
| I5 | `notation` unique in the scheme over every row, immutable | unique index + trigger |
| I6 | depth ≤ `max_depth` | publish validator |
| I7 | a published concept has a definition and a `vi` prefLabel | publish validator |
| I8 | a deprecated concept has no live narrower; `replacedBy` is published, same scheme, acyclic | publish validator |
| I9 | `color` only on top concepts | trigger (concept write and broader insert) |
| I10 | labels target published concepts of a classification scheme of the Document's tenant; no top concept when `assign_top_concepts` is false | trigger |
| I11 | accepted whole-document labels per scheme ≤ `max_labels`; exactly one primary when `has_primary` and any | deferred constraint trigger |

| # | Warning (never blocks) | Raised by |
| --- | --- | --- |
| W1 | a label shared by two concepts of the same scheme | publish validator (`warnings`), ListSharedLabels |
| W2 | a label shared across schemes (valid: queries resolve it by context) | view `cross_scheme_labels`, ListSharedLabels |
| W3 | a classification scheme with fewer than 8 or more than 20 top concepts | publish validator |
| W4 | a concept reviewers rejected ≥ 3 times in 90 days that has no `scope_note` | publish validator |

An invalid or over-long `match_patterns` entry (RE2) is refused on write
(`INVALID_ARGUMENT`), not warned.

The **course** authority scheme (`authority.COURSE_SCHEME`, seeded for HCM-UTE)
is flat (`max_depth` 1), `llm_policy` never, without thresholds. A concept is
one course: `notation` = the course code lowercased (`INPR130285` →
`inpr130285`), `vi` prefLabel = the Vietnamese course name, `en` altLabel = the
English name, `vi` altLabels = name variants, a one-sentence definition, and
mappings `program:<program notation>:broad` (each program it belongs to),
`domain:<domain notation>:close` (its best domain) and `ddc:<class>:related`
(the dominant Dewey class of its textbooks). Generic course names ("Khóa luận
tốt nghiệp", "Toán 1") are shared by several codes, so W1 is expected there and
tolerated; a course is therefore recognized by its code (any case, an optional
space: `MATH 132401`), or by a name of two or more words only one course
carries. A course is never applicability. It is used by the classifier's course
prior (`document_contract.md` "Processing"), by query interpretation (a named
course joins the authorities in its own pass, taking no words from the
classification terms; ranking then never excludes documents applying to the
course's programs or their faculties) and by bulk ingestion, which matches a
source category to a course by notation.

A **Dewey mapping** (`ddc:<class>:close` on a domain concept) names the DDC
class its courses' reading lists dominate: a class (`621.3`) covers its own
number and every number under it, a range (`620-629`) its interval. Bulk
ingestion matches a library-catalogue `subject` category carrying a Dewey
number to the concept whose close/exact `ddc` mapping covers it, the narrowest
first, and shows the match to the classifier as a source-category hint. The HCM-UTE
fixtures (domain DDC mappings, programs, courses) are rebuilt from the library's
curriculum catalogue by `script.ingestion_prod <profile> taxonomy`
(`script/ingestion_prod/README.md` "Taxonomy build").

Every reference is same-tenant; template rows reference only template rows.
Rejected: one `topics` tree (one axis cannot hold domain, function, type and
audience at once, and their cardinalities differ); labels in `text[]` columns
(no SKOS checks, no reverse lookup); a recursive CTE per query instead of the
closure (facets over thousands of hits).

## 5. Database changes (`design.dbml`)

| # | Change | Legacy limitation | Alternatives considered | Data impact | API impact |
| --- | --- | --- | --- | --- | --- |
| 1 | `items.publication_state` (documents: `published`/`unpublished`) | no way to hide a document from readers without moving or deleting it | `metadata.published` (not constrainable, hot in every read); folding into `status` (mixes concerns) | existing documents become `published`; CHECK set exactly for documents | `document.publicationState`, `:publish`, `:unpublish` |
| 2 | `items.status` dropped; deletion only `deleted_at`; `contentState` derived from `current_revision_id` and `item_uploads.status` | `status = deleted` lost the prior state, and a content status kept equal by hand to the revision pointer and the upload ledger could disagree with both | `status_before_delete` column (legacy proposal; keeps the overload); a content-only `status` column (a third copy of the same fact) | column dropped | `state`, `contentState` (unchanged values) |
| 3 | subtree delete stamps one `deleted_at`; undelete restores that cohort | defect 5 | cohort table (unneeded: one transaction has one `now()`) | none; code change | `DeleteItem force`, `UndeleteItem` |
| 4 | roots `inherit_access = false`; `embedded` dropped; the parent relation follows from the parent's type (the stored relation column is dropped by row 28) | defect 7; relation unchecked | leave as service-only rules | roots normalized; no `embedded` rows; CHECK + trigger | none |
| 5 | `artifact_revisions` → `item_revisions` + `contribution_id`, `external_version`, `restored_from` | problem 9 | new `document_revisions` table | table renamed; revision 1 for every document with `storage_key` (same key, no copy); per-version keys for future source syncs | `items/{item}/revisions`, `:rollback` |
| 6 | `contributions` (new) | no review workflow | `requests` (formerly `approval_requests`) with a new kind (different fields, lifecycle and visibility) | new table | Contribution resource |
| 7 | `ingestion_sources.publishing_policy` | no review-first sources | `config` JSON (connector-owned; this is core behaviour) | default `auto_publish` | `Source.publishingPolicy` |
| 8 | no curated-list tables | curated lists added a second, audience-scoped reference model beside shortcuts, saved items and space materials | curated-list tables (dropped with the feature); Items of a new type (rejected, 4.2) | none | no curated-list resource; Home `featured` is popular documents only |
| 9 | `role_assignments.all_members` | no "everyone in the workspace can view" | a synthetic group per tenant (membership sync burden) | new column, extended principal CHECK | `workspaceMembers` principal |
| 10 | partial index `items (tenant_id, parent_item_id) WHERE deleted_at IS NULL` | children/root listing scans tenant rows | none | new index | ListItems by `parentItem` |
| 11 | `indexed_revision_number` (on `item_index_states` since #24) | the index cannot say which revision it was built from once revisions exist | derive from `processed_version` (that is the configuration, not the content) | nullable; 1 for indexed documents | `document.indexedRevision` |
| 12 | `payload_dirty_at` + partial index (on `item_index_states` since #24) | a failed post-commit Qdrant update after a move/publish/delete is lost | outbox table; Temporal workflow start inside the transaction (not transactional) | nullable | none (consistency) |
| 13 | `saved_items`, `recent_items` (new) | draft `savedItems`/`recentItems` had no store | `users.preferences` JSON (unbounded, no FK, no per-item cleanup) | new tables | SavedItem, RecentItem |
| 14 | `contributions.external_version`; `ingestion_run_items.revision_number`, `error_class`; `ingestion_runs.trigger_type` `platform_retry`; `scope.item_ids` | review-first dedupe, mid-run revision changes, platform retry and error classes had no column | keep in JSON | nullable columns, extended value list | `Contribution.externalVersion`, `IngestionTask.revision`/`errorClass`, `trigger` |
| 15 | `item_shortcuts` (new; first named `item_links`) | a Document can appear only under its one canonical parent | second `parent_item_id` (breaks breadcrumbs, inheritance, moves); copies (duplicate objects and embeddings); reuse a curated-list table (audience model, not in-tree) | new table; same-tenant/type trigger | ItemShortcut resource, `collection.shortcutCount` |
| 16 | no `items.space_id`; Space ↔ Item only through `space_materials` | a Collection-to-Space column duplicated what a Collection material says, so "which Items belong to this space" had two answers | keep the column beside materials (two truths that drift) | none | `Space.collections` = its Collection materials; conversation `scope.spaces` resolves materials |
| 17 | `topics`, `item_topics` — superseded by #39–#41 and #45, dropped | topic IDs sat in `metadata` with no topic table | — | dropped with the faceted taxonomy | Topic resource removed; `document.concepts` |
| 18 | `contribution_topics` — superseded by #45, dropped; `suggestions` keeps only summary, title, collection and their confidences | suggested/proposed topics lived in `suggestions` JSON | — | dropped | `ContributionSuggestions` without topics |
| 19 | `artifacts`, `artifact_source_items`, `evidence_review_cells` (new), keyed by the Artifact's Item; `item_revisions.author` replaces `conversation_id`/`request_id` | Artifact kind, owner, space, audience, sources and evidence review had no store | everything in `items.metadata`: kind/owner/space/audience are filter and authorization inputs, sources need FKs and the audience check, cells are written concurrently and regenerated one by one; a non-Item artifact table (would duplicate revisions, objects and purge) | new tables; the Item row, revisions and objects stay as before | Artifact (Work kinds), `evidenceReview`, ArtifactRevision `author` |
| 20 | `code` on the client-ID resources (`database_architecture.md`) | client-chosen `{resource}Id` values had no column | use the uuid only (cannot honour client-chosen IDs) | new column, unique per parent | `{resource}Id` on Create |
| 21 | `topics` classification signals — superseded by #40 (labels, `match_patterns`, `scope_note`, `examples`) and #42 (`concept_rules`) | CLASSIFYING read only a topic's name and description | — | dropped | Topic signals removed |
| 22 | `topic_corrections` — superseded by #45 (`rejected` + `human` rows of `item_concepts`), dropped | a reviewer's change of the assistant's labels was lost | — | dropped | TopicCorrection resource removed |
| 23 | `items.publication_state` (`published`/`unpublished`) → `items.is_published` boolean | a two-value axis stored as text: wider rows, string compares in every visibility predicate | keep the text values (room for a third value no design asks for) | one non-destructive upgrade (`published` → true); CHECK set exactly for documents | none (`document.publicationState` unchanged) |
| 24 | `item_index_states` (new): `index_status`, `processed_version`, `indexed_revision_number`, `payload_dirty_at` moved off `items` | every processing step and payload sync rewrote the `items` row and moved `updated_at`, so processing changed `updateTime` and the etag and churned the widest table | keep on `items` and stop bumping `updated_at` (the row is still rewritten several times per run); derive from `ingestion_run_items` (filters and facets on `indexingState` need a per-row latest-task lookup, and UNSUPPORTED / `processed_version` still need a home) | 1:1 rows created by the AFTER INSERT trigger `trg_items_index_state`; existing values copied; a trigger rejects rows of Collections | none (`document.indexingState`, `indexedRevision` unchanged) |
| 25 | `items.storage_key`, `mime_type`, `size_bytes` and `metadata.file_name`/`storage`/`preview`/`cover` dropped; `items.current_revision_id` (FK) added; `item_revisions.storage_key` → `content_id` (uuid) + `file_name`; cover moved to `item_revisions.exports.cover`; `item_uploads` gains `content_id`, `mime_type`, `size_bytes`, `file_name` | every content field existed twice (item and revision) and was kept equal by hand in five code paths; object keys were stored strings in three tables and two JSON documents (provider paths and file names inside keys); covers and representations had to compare a `source` key string to tell whether they were current | keep the copies and add CHECKs (still two writes per change); content-addressed keys (staging + copy for presigned uploads); store the key and only drop the copies (a stored key can still drift from its row) | `database_architecture.md` "Object storage": derived keys under `content/`, `derived/`, `assets/`, `exports/`; existing objects need a copy to the new keys (an upgrade script only for an environment that keeps data) | none (`document.mimeType`, `sizeBytes`, `fileName`, revisions unchanged) |
| 26 | `operations.result_object_key` dropped; `tenants.settings.branding.map_background.object_key` → `image_id` | object keys stored as strings | keep them | export and map image keys derived from the operation id and `image_id` | none |
| 27 | `items.metadata` dropped: `description`, `discoverable`, `accepts_contributions` (collections), `purpose`, `summary`, `language_code`, `owner_user_id`, `verification_state`, `verified_by_user_id`, `verified_at`, `next_review_at` (documents) added; the archive member lineage → `item_uploads.archive_item_id`/`archive_path`; `metadata.source`/connector keys → the Document's `external_resources` row (`external_resources.metadata` → `provider_data`; `canonical_external_id` dropped, it always equalled `external_id`); the archive expansion summary → `item_revisions.exports.archive`; `access_sessions.metadata` and `memories` dropped | the keys were authorization inputs (the special Collections in the ancestry CTE, PERSONAL, triggers), filters and facets (owner, language, verification, source) and references (the merge target, the archive) with no type, FK, CHECK or index; provider facts sat on the canonical Item; `owner_summary` was never written and `file_name` was forbidden yet written by file processing | keep the JSON with key CHECKs (still untyped, no FKs, every reader parses text); a promoted subset (two conventions) | one non-destructive upgrade per key; `owner_user_id`/verifier become FKs; CHECKs keep collection-only and document-only columns on their type, a trigger keeps archive sources same-tenant Documents | none (`collection.*`, `document.*`, `origin`, `verification` read the columns; `ownerSummary` stays empty) |
| 28 | `items.parent_relation` and `items.verification_state` dropped | the relation duplicated the parent's `item_type` (`contains` under a Collection, forced by the tree trigger) and nothing behaved differently for the source-sync `child`/`attachment` labels; the verification state was only `verified` or null, tied to `verified_at` by a CHECK | keep both behind CHECKs (two writes per change, nothing reads them); move the provider label to `external_resources.provider_data` (no reader; the connector's own metadata keeps it there already) | columns dropped; verified ⇔ `verified_at IS NOT NULL`; the tree trigger keeps only same-tenant live parents, no cycles and no Document → Collection | `Item.parentRelation` removed; `document.verification.state` unchanged (computed) |
| 29 | `items.item_type` (collection \| document) → `item_kind`; new `item_type` = classification scoped by kind (4.11); the special-Collection discriminator, the free-form document type column and its tenant settings list dropped | the structural kind was called a type, special Collections needed a second discriminator, and a free-form document type duplicated topics with nothing tying it to content | keep a second discriminator beside the kind; keep the document type with a tenant list | `(tenant_id, item_kind, item_type)` index; CHECKs on the collection types; immutability in the tree trigger; revision and upload triggers keep a Document's file class | `itemKind` (required on create), output-only `itemType`; the collection kind field, the document type field and its workspace list removed; filter/facet `itemType` |
| 30 | `items.merged_into_item_id` dropped; MergeItem re-points references (4.12) | read-time resolution followed chains on every reference read | keep the pointer | none | the merge pointer and merged-from fields removed |
| 31 | `items.archive_item_id`/`archive_path` → `item_uploads` | where uploaded bytes came from is a fact of the upload, not of the canonical Item | keep on `items` | CHECK both-or-neither; partial index on `archive_item_id` | none |
| 32 | `topic_correction_changes` — superseded by #45, dropped | UUID arrays had no FK | — | dropped | none |
| 33 | `messages.status`, `groups.status`, `group_memberships.status` dropped | each duplicated a timestamp (`superseded_at`, `deleted_at`) | keep them behind CHECKs | none | none |
| 34 | name columns renamed to `<entity>_name` (`users.login_name`, `users.user_name`, `tenants.tenant_name`, `items.item_name`, …); `items.summary` folded into `description`; `artifacts.owner_user_id`, `created_at`, `updated_at` dropped (the Item's) | `display_name`/`title` on every table read ambiguously in joins; two description columns on one row; artifact owner and times duplicated the Item's | keep the names | none | none (`displayName`, `title`, `summary` unchanged) |
| 35 | `message_citations.chunk_id`, `page`, `excerpt` → `revision_number`, `structure_version`, `refs`, `quote`, `location`, `page` (a `CitationTarget`; the same shape in `evidence_review_cells.citations`, `artifacts.evidence_review.synthesis_citations`, `requests.assistant_context.citations`); `citations` table dropped | a citation named a chunk id that every rechunk renumbered, so old answers opened the wrong passage or none; its geometry lived in a per-chunk `citations` table replaced at each indexing | a new citation-target table (a citation has no identity or lifecycle beyond its message: written with it, read whole with it); a jsonb column (`item_id` needs its FK and index for `citations.item:` and knowledge gaps); storing only `refs` and reading `quote`/`location` from object storage (an object read per cited document on every ListMessages) | columns replaced (local database rebuilt); `quote` and `location` are copies of an immutable target, so they never go stale | `Citation.revision`, `structureVersion`, `refs`, `quote`, `location`, `pageNumber`; `passage`, `excerpt`, ListPassages and GetPassage removed |
| 36 | `item_revisions.exports.structure` (`StructureManifest`: `version`, `fingerprint`, `docling_schema`, `size_bytes`, `nodes`, `pictures`, `pages`) | the parse lived only in memory: every reprocess, agent read and artifact preview downloaded and parsed the original again, and nothing named the parse a citation pointed into | a Structured Document table (one row per content, the same lifecycle and read path as the revision's other derived products); a column on `items` (content belongs to the revision, and a rollback reuses it); storing the JSON in PostgreSQL (megabytes per document in the hot row; object storage serves immutable bytes) | jsonb key, no DDL; copied with `exports` when a revision reuses its `content_id` | `structureVersion` on Citation, ContentReference and ArtifactSnapshot; GetItemContent |
| 37 | `item_revisions.exports.preview` (the artifact viewer's page-image manifest) and its `pages-v1/page-0001.webp` objects dropped; artifact revisions keep only `exports.structure` | a second renderer drew WebP page images of PDF artifacts while every document, artifacts included, is read from its Structured Document; two viewers of one file disagreed and the images were rendered on a request | keep page images for PDF artifacts | jsonb key no longer written or read; existing page objects go with their file's folder at purge | `ArtifactSnapshot.pageAssets` and `ItemPageAsset` removed; the viewer reads `structureVersion` with GetItemContent |
| 38 | `message_citations.page` → `highlights jsonb` (the same key replaces `page` in the citation JSON of review cells, synthesis and request context) | a citation could only name the first page, and only when the parsed bytes were the shown bytes: DOCX, PPTX, HTML and spreadsheets opened with nothing marked, and a second rendering of the document (the Content view) stood in for the file | one row per region in a child table (a region has no identity or lifecycle of its own, is never filtered and is read whole with its citation); keeping `page` beside it (it is the first region's page) | column replaced; a stored page becomes `[{"page": n}]` (the page, no boxes), no page `[]` | `Citation.pageNumber` and `ContentReference.pageNumber` → `highlights[]` (`Highlight`: `pageNumber` + `boxes`, or `sheet` + `cellRange`) |
| 39 | `concept_schemes` (new) | the taxonomy has several axes, each with its own cardinality, thresholds and depth | a `scheme` column on `topics` (no home for the scheme settings) | new table, very small; templates have `tenant_id` NULL | ConceptScheme resource |
| 40 | `concepts` + `concept_labels` (new) | keywords are really labels (alt/hidden, per language); SKOS S14 (one prefLabel per language) and S13 (pref/alt/hidden disjoint) need checks, and lookup goes by `normalized` | `text[]` on the concept (no unique index, no reverse lookup) | ~2,000 label rows for one university | Concept resource |
| 41 | `concept_relations` + `concept_closure` (new) | poly-hierarchy three levels deep, roll-up for filters and facets | a single `parent_id` (no multiple parents); a recursive CTE per query (expensive for facets) | closure of a few thousand rows, rebuilt only on publish | hierarchical `document.concepts` filter |
| 42 | `concept_groups`, `concept_mappings`, `concept_rules` (new) | display groups and query expansion that never classify; closeMatch to MOET / ISCED-F codes; facet rules (T→F/A, unit→F, program→D) replacing topic rule collections and sources | pseudo-concepts (break "groups are never targets"); JSON columns or uuid arrays (no FK, no direction) | small | groups, mappings, ConceptRule resource |
| 43 | `concept_scheme_versions` (new) | version, audit, diff, reclassification scope and the immutable input of the classifier and export | `audit_logs` only (cannot rebuild the published state) | one row per publish (~100 KB–1 MB) | ConceptSchemeVersion, `:publish` |
| 44 | `concept_proposals` (+ `concept_proposal_items`) (new) | proposed concepts have their own lifecycle (open/accepted/rejected) and evidence documents | a `draft` concept (mixed into the tree, no evidence) | replaces PROPOSED topics and `contribution_topics.proposed` | ConceptProposal resource |
| 45 | `item_concepts` (new) | each label needs confidence, source, review state, version, evidence and an optional section | columns on `item_topics` (PK `(item, topic)` cannot hold section labels or rejected history) | replaces `item_topics` and `contribution_topics`; `rejected` + `human` rows replace `topic_corrections*` | `document.concepts[]` |
| 46 | `item_classifications` (new) | "nothing fits" (empty) must differ from "unsure" (pool); not derivable from `item_concepts` | none (the unclassified pool mixes with documents deliberately left empty) | one row per (document, scheme) | uncertain pool |
| 47 | `document_profiles` (+ `document_applicability`, `document_supersessions`) (new) | typed, filterable issuance metadata written by processing without touching `items` | columns on `items` (processing rewrites the widest row and moves its etag); JSON on `items` (forbidden) | 1:1 like `item_index_states` | `document.issuance`, `document.applicability` |
| 48 | `member_affiliations` (new) | boosting and excluding by program/cohort needs a user profile | derive from groups (groups have no program/cohort type) | personal data (`auth_contract.md`) | `Member.affiliation`, `:importAffiliations` |
| 49 | `ingestion_runs.trigger_type` `taxonomy` | reclassification after a publish had no trigger value | reuse `api` (hides why the run exists) | extended value list | `IngestionRun.trigger` |
| 50 | `document_profiles.document_number_key` (new) + btree index; `unresolved_supersedes` holds keys, GIN index | a supersession reference matched numbers through `lower(regexp_replace(document_number))` (no index: two statements and a profile scan per reference), and resolving a new number locked every profile still waiting for any number tenant-wide until the indexing transaction committed — the contention point of a large ingest | an expression index on the SQL normalization (Python and PostgreSQL `lower()` differ on Vietnamese capitals under a C collation, so writer and reader keys could disagree); a child table of pending references (a table without its own lifecycle); keeping printed numbers in `unresolved_supersedes` (no index can normalize array elements) | one column written with `document_number` (CHECK both or neither); pending references keep their key, not their printing | none |
| 51 | `ingestion_runs.trigger_type` `bulk` | the bulk ingestion script's runs must be processed by its own in-process worker (its model profile), never by the deployment's workers, and nothing told them apart | a separate queue table (a second run lifecycle); a `configuration` JSON flag (not indexable for the claim scan, invisible in `trigger`) | extended value list; workers filter claims by lane | `IngestionRun.trigger` BULK (output only) |
| 52 | `document_profiles.source_metadata` (new, jsonb, CHECK object or NULL); `field_sources` value `source`; `concept_proposals.origin` `source` | a batch import of catalogue sources (curricula, theses, journal articles, library MARC records) had nowhere to keep the record a Document came from: its raw fields were lost after the upload, CLASSIFYING could not read the catalogue's title, abstract, keywords and subject categories, profile fields the catalogue states were overwritten by extraction, and unmatched source subjects could not be proposed to curators | `external_resources.provider_data` (needs an ingestion source and connection — batch-imported files are uploads, not synced objects); typed columns per catalogue field (every source has another shape, and no query filters on them: the filterable facts go into the typed profile columns); a new table (no identity or lifecycle of its own, 1:1 with the profile) | nullable, NULL for uploads and synced Documents; extended value lists | none for the column (not exposed); `ConceptProposal.origin` SOURCE |
| 53 | `item_index_states.index_status` values `analyzed`, `held`; `processed_version` holds `analysis_version()` while `analyzed`/`held` | embedding only published documents splits processing into analysis and indexing, and nothing told "analysis done, not indexed because unpublished" or "published but waiting for an assessment acknowledgement" apart from `pending`/`ready` | derive from `processed_version` alone (cannot tell analyzed from indexed with one version string); a second status column per phase (two states to keep consistent for one document); reading `ingestion_run_items` (per-row latest-task lookup in every filter) | extended value list; existing rows keep their values | `document.indexingState` `ANALYZED`, `HELD` |
| 54 | `document_profiles` value assessment: `assessment_verdict` (`ok`/`review`/`reject`), `assessment_value` (`high`/`medium`/`low`/`none`, NULL without a model answer), `assessment_flags text[]`, `assessment jsonb` (`reasons`, `evidence`, `duplicates`, `model`, `prompt_version`), `assessment_revision`, `content_simhash bigint`, acknowledgement `assessment_acknowledged_revision`, `assessment_acknowledged_by_user_id`, `assessment_acknowledged_at`, `assessment_note varchar(500)`; indexes `(assessment_verdict, item_id)` and GIN `assessment_flags` (none on `content_simhash`: a Hamming test needs a scan of the tenant's assessed profiles) | personal-data lists, junk, test files and copies were published and embedded like knowledge; nothing stored a value judgement a publish could be gated on, filtered or acknowledged | a separate `document_assessments` table (1:1 with the profile, written by the same CLASSIFYING step: one more join on every filter); `item_classifications` rows (per scheme, not per document); `qualityIssues` only (no verdict, no acknowledgement); everything in one JSON column (the verdict and flags are filtered and faceted) | nullable columns, `assessment_flags` default `{}`; existing documents get an assessment at their next analysis | `document.assessment`, filters `document.assessment.*`, facet `document.assessment.flags`, PublishItem/ApproveContribution `acknowledgeAssessment`, `assessmentNote`, reason `ASSESSMENT_REVIEW_REQUIRED` |
| 55 | `ingestion_runs.trigger_type` `publish` | publishing must start indexing without a person creating a run, and many single publications must not create many runs | index in the publish request (a long model and embedding call inside an API transaction); a run per publication (thousands of one-document runs); a separate queue table (a second run lifecycle) | extended value list; a publication appends to the tenant's queued `publish` run (≤ 1000 items) | `IngestionRun.trigger` PUBLISH (output only) |
| 56 | `message_citations.markers int[]` | every marker of one document showed the same number and opened its first stored passage: which passage a `[n]` stood for was in the stream's annotations only, so after a reload a chip in a table row opened another row | the reader-facing number per passage (breaks one number per document); character offsets in a JSON column (no typed array, same content); recompute from the text (a marker shows a document, not a passage) | `{}` default (answers stored before keep opening their document) | `Citation.markers` (output only, message citations) |
| 57 | `item_revisions.exports.outline` (artifacts: a quiz's question count and topics; a report's cover title, type label and chapter count) | a list of work showed only names, and quizzes made from one document share theirs: nothing told them apart without reading every text | read each text while listing (an object read per row); columns on `artifacts` (facts of a revision's content, stale after a rollback); the text cover's first lines (no count, a report's are raw header lines) | a key in an existing JSON column, written with the revision and taken over by a revision that reuses its content | `Artifact.outline` (output only) |
| 58 | `artifacts.quiz_draft jsonb` (a quiz's questions while they are written: request, planned parts, one entry per question with its state) | a quiz existed only once every question was written and checked: its owner waited without seeing one, could change nothing, and a run that was stopped or lost its server lost all of it | a revision per question (partial quizzes would be readable, takeable and in the history, and every list would see a revision that is not the quiz); a `quiz_questions` table (no identity or lifecycle beyond its artifact, never filtered, always read and written whole under the artifact's row lock, gone once the quiz is stored); the operation's in-memory activity log (lost with the process, and an operation is not what goes on after a stop); the object store (no lock with the owner's edits) | one nullable column, NULL for every existing row; CHECK only for kind quiz | `Artifact.quizDraft`, EditQuizQuestion, RewriteQuizQuestion |

No item column is a JSON document: every attribute is a typed column, the
provider facts of a synced Document live in `external_resources.provider_data`
and products of content in `item_revisions.exports`
(`database_architecture.md` "JSON columns"). A Document is verified when
`verified_at` is set, else UNVERIFIED; REVIEW_DUE is computed from
`next_review_at`. `document.origin` is the Document's `external_resources` row
(`source_url`, `provider_data.path`, `external_updated_at`) and its Source's
`code`. No uniqueness on `(parent, title)`
(same names are legitimate). Etag = `updated_at`. Persistence of the
non-Item API resources (spaces, requests, syncs, policies, saved searches,
operations, `requestId`) is justified in `database_architecture.md`, "API
resource persistence".

## 6. Authorization invariants

1. Tenant isolation: every Item, revision, contribution, reference and run
   task resolves to one tenant; same-tenant references are trigger-checked.
2. Effective permission on an Item = tenant-scope grants ∪ grants on its
   governing collection chain up to the first `inheritAccess = false`
   collection (`all_members` grants included). Only collections carry grants.
3. A document is visible iff ACTIVE, every ancestor ACTIVE, `items.get` holds
   there, and it is PUBLISHED or the caller holds `items.update` there. This
   is what "readable" means everywhere in the API (lists, search, facets,
   counts, ingestion tasks, attachments, artifact sources, references).
4. Contribution reviewers may GetItem, GetItemPreview, GetItemContent and download (`alt=media`)
   the candidate of an *open* contribution — nothing else: not list, search,
   attach, cite, copy or move it. `relatedItem` links (duplicate flags,
   quality issues) and `ancestors` (field and facet) are shown only for items
   the caller can read.
5. References (item shortcuts, saved, recent, space materials, home, featured,
   shares, citations in artifacts) never grant access; every read re-checks 3
   and an unreadable referenced item answers exactly like an absent one. A link
   to a conversation or an artifact (invariant 13) shows no Item.
6. A move that changes the governing boundary requires `items.setIamPolicy`
   on the source boundary as well as `items.create` on the destination. A
   subtree delete/undelete requires `items.delete`/`items.undelete` on every
   access boundary inside the cohort. DELETED items are visible only to
   `items.undelete` holders (grants resolve through the deleted cohort), and
   their content and bytes are never served.
7. Search and the agent apply 3 in PostgreSQL to every hit before returning
   text; Qdrant filters are a performance pre-filter only. No cache: a grant,
   revoke, move, unpublish or delete is effective at the next request.
8. Signed URLs (`alt=media`, page assets, content pictures, upload URIs) are issued only after
   the matching check, per request, short-lived.
9. Connector-ingested documents inherit from the source's target collection
   like any other document; provider ACLs are not imported.
10. Ingestion: explicit `items[]` are checked one by one (403); the selector
    `filter` silently narrows to collections where the caller holds
    `ingestionRuns.create`, and an item it names must be readable (403);
    personal collections are selected only by `items[]` or an item the filter
    names; the candidate of an open NEW_DOCUMENT contribution may also be named
    in `items[]` by holders of `contributions.review` on its deciding
    collection; attachments, artifacts, unsupported and content-pending documents
    are never selected; tasks are listed only for items readable under 3.
11. A NEW_REVISION contribution targets the governing collection of the
    replaced document (server-set), so only that collection's reviewers can
    change its content.
12. Visitor preview (`auth_contract.md`): a non-member of an ACTIVE PUBLIC
    workspace holds only that workspace's `all_members` grants, and only for
    ListItems and SearchItems without `query`/`relatedItem` in the Browse
    scope (STANDARD collections, PUBLISHED processed documents; rule 3
    applies). Nothing else of an Item — content, preview, revisions,
    snippets, references, Get — reaches a visitor; a filter naming an item
    outside that catalog is PERMISSION_DENIED.
13. A link to a conversation or an artifact (`api_design.md` §4) is read by
    people who hold no grant here, so it is filtered for the workspace: what
    was written from a document, and that document's name, may be shown only
    while the document is live and in the creator's own personal collection or
    readable through the `all_members` grants alone. An artifact of the creator
    (and its My-files copy) counts as the documents it was made from. Checked in
    PostgreSQL on every read; the document itself is never served.

## 7. Workflows

**Create a collection.** `CreateItem {itemKind: COLLECTION, parentItem}` →
`items.create` on the parent (workspace for a root) → row with
`inherit_access` false for roots, true by default for nested → owner grant to
the creator for roots. The row's `item_type` is `standard`.

**Import a folder tree.** `:importCollections {rows[] {path[], description?},
validateOnly}` on a COLLECTION → `items.create` there → the rows are planned
in memory against the live child collections the caller can read (the ListItems
visibility rule; an unreadable folder is absent, so a same-named one may be
created) → whole rows are validated before anything is created (a row is
skipped with its reason, never applied half-way; a new folder under an existing
folder needs `items.create` there) → the missing folders are created in order,
parents first, exactly like CreateItem folders (`inherit_access` true, no owner
grant) → one audit event. `validateOnly` stops after planning (no writes, no
row locks). Existing folders are never renamed, moved or re-described.

**Upload a document.** `CreateItem {itemKind: DOCUMENT, parentItem, document
{fileName, mimeType, sizeBytes}, requestId}` → `items.create` on the
collection → Item (`item_type` = the file class of the declared MIME type and
name; `contentState PENDING`, `publicationState PUBLISHED`, `indexingState
PENDING`) + `uploadUri` → client PUTs bytes to object storage →
`:completeUpload` validates size, type and file class → `item_uploads.available`,
`item_revisions` #1 and `current_revision_id` (`contentState AVAILABLE`), or
`item_uploads.failed` (`contentState FAILED`; `ITEM_TYPE_MISMATCH` when the
class differs). One-call variant: multipart
`/upload/api/v1/…/items`. Nothing is processed.

**Navigate.** Roots: `ListItems filter=parentItem=""` (+`showLocked`).
Children: `filter=parentItem="…/items/{c}"`, `orderBy=itemKind,displayName`.
Breadcrumbs: `GetItem view=FULL` → `ancestors[]`. Subtree search:
`SearchItems filter=ancestors:"…/items/{c}"`.

**Move.** `:move {destinationParent, etag}` → checks (same workspace, live
COLLECTION destination or the workspace for a collection, not into own
subtree, not another member's personal collection, not source-managed, not a
candidate of an open contribution, not an attachment, `items.move` +
`items.create`, boundary rule) → update `parent_item_id` (trigger re-checks
cycles; a new root gets `inherit_access = false`), set `item_index_states.payload_dirty_at` →
after commit, payload `collection_item_id` update for moved documents and
their document children → audit event.

**Contribute and approve.** Member uploads to their personal collection →
`CreateContribution {item, targetCollection?, note}` (candidate ACTIVE and
AVAILABLE; `ANALYZING`, rule suggestions and flags) → `IN_REVIEW`; while
open the candidate cannot move, be deleted or change content → reviewer
analyzes it: `CreateIngestionRun {items: [candidate]}` (ANALYZE only, the
candidate is unpublished; CLASSIFYING rules against the target collection; on
a current analysis the suggested concepts, summary and title replace the
contribution's suggestions and the assessment sets its flags) → reviewer
(`contributions.review` + `items.publish` on target; NEW_DOCUMENT candidate
analyzed, else `CANDIDATE_NOT_PROCESSED`; flagged and unacknowledged →
`ASSESSMENT_REVIEW_REQUIRED` unless `acknowledgeAssessment` + `assessmentNote`)
`:approve {etag, targetCollection, concepts, summary, title,
acknowledgeAssessment, assessmentNote}` → in one transaction the
candidate moves through the Move routine and becomes `PUBLISHED` (or a
revision is appended), the acknowledgement is stored and audited, and the
published document is appended to the workspace's queued `PUBLISH` run →
contribution `APPROVED` → the run indexes it from the stored analysis (an
appended revision is analyzed first). `:requestChanges`,
`:reject`, `:withdraw`, `:resubmit` change only the contribution.

**Publish / unpublish.** `:publish` checks the value gate (current-revision
assessment `review`/`reject` not acknowledged → `ASSESSMENT_REVIEW_REQUIRED`
unless acknowledged in the call), flips `is_published`, sets
`payload_dirty_at` and appends the document to the workspace's queued
`PUBLISH` run (≤ 1000 documents, else a new run) unless its index is current
or it is unsupported; `:publish` with `acknowledgeAssessment` on a `held`
document records the acknowledgement and enqueues it. `:unpublish` flips
`is_published` and sets `payload_dirty_at`; the payload `published` flag
follows; index content is kept.

**Ingest.** `CreateIngestionRun {selector {items[], filter},
classification}` → invariant 10 → one `INSERT … SELECT` snapshot into
`ingestion_run_items` (the filter is the ListItems filter compiled once) →
an ingestion worker claims the QUEUED run (advisory lock; recovered and resumed
by another worker if it dies) and processes it; each task records the revision it started from,
analyzes the document and, when it is published and its assessment is `ok` or
acknowledged, indexes it (`analyzed` when unpublished, `held` when published
but flagged and unacknowledged; `document_contract.md` "Analysis and
indexing"); on finish `item_index_states` (`index_status`, `processed_version`,
`indexed_revision_number`), the CLASSIFYING step's machine `item_concepts` rows
and the `document_profiles` assessment (`document_contract.md` "Processing",
"Value assessment") are written only if the item's current revision and governing
collection are unchanged (else `pending` + dirty payload); retries are new runs
over failed and cancelled tasks with the same classification. Runs never change
`is_published` and never write the `items` row.

**Search and retrieve.** `SearchItems` / agent retrieval → readable and
editable governing collections from PostgreSQL → Qdrant pre-filter (4.10,
optional subtree) → PostgreSQL re-check of hits (invariant 7) → passages of
`indexed_revision_number`, each a content reference (block `refs`, `quote`,
`location` of its Structured Document) that a citation copies.

**Revise.** New content enters as a candidate document +
`CreateContribution {kind: NEW_REVISION, replacesItem}` (target = the
replaced document's governing collection; a candidate of another file class
is `ITEM_TYPE_MISMATCH` at create and approve); approval re-checks that the
document has not moved, appends `item_revisions` n+1 with the candidate's
`content_id` (bytes reused, never copied) and points `current_revision_id` at
it, sets `index_status pending`, deletes the candidate. `:rollback` appends a
revision that reuses an older `content_id`; not on source-managed documents (the
source is the truth). Source syncs under `AUTO_PUBLISH` append a revision per
provider version (a `content_id` derived from the provider version; a version
of another file class is not appended and the sync reports it); under
`REVIEW_FIRST` they create one candidate + contribution per
`(document, external_version)`.

**Shortcut.** `CreateItemShortcut` on the container (`itemShortcuts.create`,
target readable, Document, not an attachment or open-contribution candidate,
not already a canonical child) → `item_shortcuts` row; `ListItemShortcuts`
returns shortcuts whose target the caller can read. `DeleteItemShortcut`
tombstones the row.

**Merge.** `:merge {targetItem}` → in one transaction, set-based `UPDATE`s
re-point the duplicate's shortcuts, saved and recent items, space materials and
message attachments to the target (rows the target already has win), the
duplicate is soft-deleted and an `audit_logs` row records the merge (4.12).
Undelete restores only the duplicate.

**Delete and restore.** `DeleteItem` (non-empty collection needs `force`;
foreign boundaries need their own `items.delete`) → one `deleted_at` on the
item and its live subtree, `payload_dirty_at` set; chunks are excluded at once
(re-check) and tombstoned in Qdrant; citations tombstoned. `:undelete` within
30 days restores the same cohort (parent must be live), un-tombstones its
points and citations (or sets `index_status pending` if purged). Purge after
`purgeTime` removes index points and objects no live revision references,
never the row.

## 8. Refactor sequence

The code moves from the legacy implementation to this design under the
schema-change policy of `database_architecture.md` ("Schema changes"): no
SQL migration files; `bomesh/db/models/` implements `design.dbml`. Existing
local data is not migrated: rebuild it with `make db-reset`, then re-sync
sources and re-ingest. A persistent environment that must keep its data needs
a one-off upgrade script, reviewed with the change and deleted after it runs.
The contract is served under `/api/v1` on the new schema.

1. **Schema (done).** `bomesh/db/models/` implements `design.dbml`:
   `item_kind`/`item_type`, `is_published`, `item_index_states`,
   `all_members`, `publishing_policy`, the contribution/ingestion columns,
   `item_revisions` (replacing `artifact_revisions`), the guarded
   `current_revision_id`, `contributions`, `item_shortcuts`, `saved_items`,
   `recent_items`, the taxonomy tables (4.13), the partial indexes, the tree,
   revision and upload triggers and the tightened CHECKs. Upload creates revision 1; membership creates the
   PERSONAL collection.
2. **Permissions and roles (done).** `bomesh/iam/catalog.py` replaced the
   legacy catalog (`bomesh.iam.sync` writes it); `bomesh/iam/authorizer.py`
   and `visibility.py` implement §6 including `all_members`. Legacy mapping:

   | Legacy code | Permissions | Held by |
   | --- | --- | --- |
   | `collection.read` | `items.get`, `items.list`, `items.search`, `tasks.list`, `tasks.get` | viewer, editor, owner, workspace admin |
   | `collection.update` | `items.create`, `items.update`, `items.move`, `items.publish`, `items.verify` | editor, owner, workspace admin |
   | `collection.delete` | `items.delete`, `items.undelete` | owner, workspace admin |
   | `collection.share` | `items.getIamPolicy`, `items.setIamPolicy`, `contributions.review` | owner, workspace admin |
   | `ingestion.run` | `ingestionRuns.create` | editor, owner, workspace admin |
   | `knowledge.manage` | `items.create` on the workspace (root collections) | workspace admin |
   | `knowledge.read` | `items.list`, `items.search`, `items.testIamPermissions`, `contributions.create`, `savedItems.*`, `recentItems.*` | workspace member |

3. **Fix defects 5 and 8 (done)** (cascade delete with cohort stamp and the
   foreign-boundary check; exclude system collections from ingestion
   selection); switch viewer/citation fetches to `item_id`; add the
   PostgreSQL hit re-check and the `published` payload flag (the filter uses
   `must_not published=false`). `bomesh.services.knowledge_items` serves
   the Item part of the Knowledge interface; `reconcile_dirty_payloads` and
   `purge_deleted_items` run on the ingestion worker's maintenance schedules.
4. **Status and tree normalization (done)** in code: tombstones are
   `deleted_at` and grants resolve through deleted cohorts for undelete;
   `contentState` is derived (no status column); conversation attachments live
   in the owner's personal collection; roots are created with
   `inherit_access = false`.
5. **Derived object keys (done).** No row stores an object key: content is
   `workspaces/{code}/files/{content_id}/original`, a source original's `content_id` is derived
   from its provider version, so a new version never overwrites bytes an older
   revision or a review-first candidate still shows (`database_architecture.md`
   "Object storage").
6. **Serve the API (done)** under `/api/v1` (`openapi.yaml`): `items`, contributions,
   saved/recent items, revisions, `:move`, item shortcuts.
7. **Cut the client over (done):** `apps/web` calls only the `/api/v1`
   contract; the backend serves no other routes.

Breaking for clients: one `items` resource replaces the legacy collection and
document resources; document status → `contentState`; processing state →
`indexingState`; the parent field → `parentItem`; uploads finish with
`:completeUpload`; search scopes use `filter ancestors:`.

## 9. Open decisions and risks

1. **Tenant admins read personal collections** (current behaviour, kept).
   Confirm this is acceptable for "My files" privacy.
2. **No batch move/delete.** Bulk actions issue one call per item; add
   `items:batchMove` only if latency becomes a problem.
3. **Assistant-written copies in My files** (4.5). Once processed, a copy can
   be cited in its owner's later answers as their own file; tenant admins
   (risk 1) read it as they read any personal document. Accepted; revisit
   with a marker if answers must tell assistant-written files apart.

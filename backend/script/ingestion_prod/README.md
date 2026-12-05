# Bulk ingestion (`script.ingestion_prod`)

Loads a large local corpus into one workspace, **in process** on this machine:
documents are created UNPUBLISHED in their folders through the same services
as the API (acting as the profile's member, audited), and processed by this
process's own `bulk` lane worker with the model profile in `.env.ingestion`.
The web contribution flow is not involved; the docker worker (`default` lane)
never takes these runs. Design: `backend/docs_design/document_contract.md`
"Bulk ingestion", "Run lanes" and "Document value gate".

Processing has two phases. `process`/`run` **analyze** the unpublished
documents — parse, chunks, metadata, facets and the value assessment (verdict
`ok | review | reject`, flags `personal_data`, `junk`, `low_value`,
`duplicate`, `test_content`, `unreadable`, short reasons, near-duplicates),
one classification call per document, no contextualization, no embedding, no
Qdrant write. The admin reviews (Knowledge Studio "Cần duyệt" or the review
sheet `status` writes), then `publish` publishes the scope and **indexes** it:
publishing puts each document into a publish run of trigger `BULK` that this
process's bulk lane executes (contextualization, embedding, Qdrant points,
reusing the analysis). A flagged document is published only with an
acknowledgement (`--include-flagged --note "…"`), stored and audited per document.

```bash
cd backend && uv run python -m script.ingestion_prod <profile> <command> [options]
```

| Command | What it does |
| --- | --- |
| `crawl [--sources S …] [--limit N] [--dry-run] [--refresh] [--quiet]` | run the source adapters into the data root (see "Crawl"): records, categories, downloaded files; resumable, incremental |
| `crawl-report [--sources S …]` | per source: records (file / metadata-only / excluded), bytes, categories, failures, frontier, document types, metadata completeness; writes `reports/<ts>-crawl-report.json` |
| `retry-failed [--sources S …]` | retry the entries of `failed/<source>.jsonl` (a source re-queues their checkpoint keys, then runs) |
| `crawl-convert [--keep-in-place]` | once (re-run it after a crash or Ctrl-C: it skips what is converted and ends in the same state): the old website crawler's `manifest.jsonl` + `state.sqlite` → `records/web.jsonl`, `records/drive.jsonl`, `state/` (no download); the old files move to `legacy/` last |
| `init [--password P]` | seed the workspace through `script/seed.py` (platform templates, taxonomy, rules, folders incl. the academic folders; idempotent), then verify target, mapped folders, permissions and the published schemes the import matches against |
| `preflight` | go/no-go: root `.env` + `.env.ingestion`, corpus (records present), DB schema (tables, columns, CHECKs) and IAM catalog, ledger ↔ DB, workspace/member/collection/permissions/target folders, object storage (probe written + deleted), ONE chat call per configured model, ONE embedding call, Qdrant collection config, free disk, bulk lane free |
| `plan [--apply]` | `layout = "records"`: read `records/<source>.jsonl` in `[import] sources` order (files of an imported role; metadata-only records → generated Markdown under `ingest/generated/`; `excluded` records skipped), else walk the tree; dedupe by `sha256`/inode, leave out certain failures (empty, unsupported incl. images, over upload/processing limit, PDF over the page cap or unreadable, held personal data, a record's content changed after import), map each file to its folder; prints counts by format, folder, reason and source. Dry run unless `--apply` (holds the bulk lane; writes `<root>/ingest/state.sqlite` in one transaction and the generated documents) |
| `import [--limit N]` | create the planned documents UNPUBLISHED (CreateItem → object → CompleteItemUpload); archives are expanded later by their run. Idempotent: ledger + content `requestId` + same-content check in the folder (a document still waiting for its bytes only when this content's `requestId` created it) |
| `process` | ANALYZE the imported documents in bulk runs (trigger `BULK`, ≤ `cohort_size` items) while queued+running documents stay ≤ `max_in_flight`; each analyzed document's assessment (verdict, value, flags, reasons, near-duplicates) is copied into the ledger; live line: done/failed/flagged/in flight/rate/ETA/provider pauses; ends with the counts per verdict |
| `run [--limit N]` | import and analyze pipelined |
| `concepts [--apply]` | map source categories (`categories/*.jsonl`) to published concepts by folded label (a label two concepts of a scheme share matches neither), notation, MOET code, course code (`[import.match_schemes] course = ["course", "domain"]`: the course authority by notation = lowercased code) or Dewey number (a `subject` category such as Libol's `ddc/621.3` → the domain concept whose `ddc:` close/exact mapping covers it, narrowest first); writes `reports/concepts-<ts>.md`/`.csv`; `--apply` proposes unresolved subject/program/course categories with ≥ `proposal_min_records` imported records (ConceptProposal origin SOURCE, the documents as evidence; a course proposal is named "name (CODE)") |
| `taxonomy [--apply]` | rebuild the workspace's classification fixtures (`seed_fixtures/<fixtures>/`: `org-unit`, `program`, `course`, `domain` CSVs) from `records/libopac.jsonl` + `categories/libopac.jsonl` (+ `records/aao.jsonl`); see "Taxonomy build". Dry run writes `reports/taxonomy-<ts>.md` and the would-be CSVs under `reports/taxonomy-<ts>/`; `--apply` (only without violations) writes the fixtures and `taxonomy-build-report.csv`, then run `init` to publish |
| `status` / `report` | per source (records layout): discovered, full text, metadata only, downloaded, imported, duplicate/excluded/skipped, failures by reason (crawl `failed/`, import, processing), categories + parent relations, metadata completeness, classification coverage; then ledger + DB summary (state, error class, format, folder, analysis tasks incl. archive members, chunks, phase time, throughput); then the review: documents per verdict and per flag, the top reasons, index states (`analyzed`, `held`, `ready`, …), flagged unpublished / published-but-held / acknowledged counts. Both write the review sheet `reports/review-<ts>.csv` (record id, title, folder, verdict, flags, reasons, duplicates, item link; `reject` and `review` first; UTF-8 with BOM for Excel; links = first `BOMESH_WEB_ORIGINS` entry, else `http://localhost:3000`) and refresh the ledger's copy of the assessments; `report` also writes `reports/<timestamp>.md` |
| `retry --error-class C [C …]` | failed documents of those classes (`'*'` = all) wait for the next cohort; then `process` (a published document's run analyzes and indexes it) |
| `publish --folder P \| --all-processed [--include-flagged --note "…"] [--no-index] [--qdrant-bulk] [--dry-run]` | publish the analyzed, unpublished documents the script imported (and their archive members), one audited PublishItem each, each marked in the ledger as it is published — never automatic. **Flagged** documents (their current revision's assessment is REVIEW/REJECT, not acknowledged) are skipped and counted by flag unless `--include-flagged --note "…"` (≤ 500 chars): then each is published with that acknowledgement (stored on the document, audited as AcknowledgeAssessment) and published documents their index run HELD are released. Then the bulk lane indexes the publish runs until they finish (live line: published, indexed/total, failed, in flight, rate, ETA, pauses; the end lists ready/held/failed). `--no-index`: publish only, the runs wait for the next `publish`. `--qdrant-bulk`: Qdrant indexing threshold 0 while indexing. `--dry-run`: list the scope and the skipped flagged documents |

Every command logs to `<root>/reports/<timestamp>-<command>.log` (keys and
the DB password are masked). Only one import/process/run/retry/publish/`plan
--apply` runs at a time per database (advisory lock).

## Stopping, crashes and resume

Every command is safe to stop at any point — Ctrl-C, SIGTERM, `kill -9`, the
laptop sleeping or the process dying — and the **same command resumes** it.
Nothing needs repairing by hand.

- **Ctrl-C / SIGTERM** (`process`/`run`/`publish`): cohort creation, publishing
  (between two documents) and the lane stop; running documents go back to
  `queued` and the next `process`/`run` (or `publish`) resumes the open runs.
  Ctrl-C twice force-quits, like a hard kill.
- **Hard kill** (`kill -9`, crash, power loss): PostgreSQL frees the bulk lane
  and run locks with the dead connection. At the next start of any worker (this
  script's `bulk` lane or the docker `default` lane) the tasks the dead lane
  left `running` fail as `interrupted` and their documents return to
  `pending`; the next `process`/`run` resumes the open runs and puts those
  documents into its next cohort (the old run's task list keeps
  `failed`/`interrupted`; no `retry` needed). Parse child processes exit within a second of
  their parent's death. A cohort run created just before the kill but not yet
  in the ledger is adopted (its documents are not queued twice; a retried
  creation replays the same run by `requestId`).
- **Paid model work survives**: scanned-page OCR, each contextualization
  window and every classification answer are stored with the file as soon as
  they return, the parse is stored per parse profile; a resumed document only
  pays for what was missing, and indexing reuses the analysis (no re-parse,
  no re-classification). Embeddings of documents in flight are recomputed.
- **`publish --qdrant-bulk`**: the threshold is restored at the end, also on Ctrl-C;
  after a hard kill the next command of this profile (any command, while the
  bulk lane is free) restores it.
- **Durability**: the ledger and the crawl checkpoints commit with
  `synchronous=FULL`; a crawl checkpoint commit first fsyncs the records,
  categories and failures it covers and commits `state/files.sqlite`, so a
  key marked done always has its records on disk and its downloads indexed (a
  hard kill redoes at most the last batch: 200 changes or 5 s). Downloads are
  fsynced before their rename. macOS `fsync` does not flush the drive cache
  (`F_FULLFSYNC`): a sudden power cut, not a kill or a kernel panic, can still
  lose the last seconds — the next run redoes them.

| stage | Ctrl-C | hard kill |
| --- | --- | --- |
| `crawl` (every source) | stores closed, checkpoint committed; resumes | at most the last batch redone (records fsynced before the done mark; sdh catalogues and web article dates re-run until complete) |
| `crawl-convert` | partial records kept, nothing moved; re-run completes it | same, without compaction; legacy files move only at the very end |
| `plan --apply` | previous plan kept | previous plan kept (one transaction, bulk lane held) |
| `import` | finished documents recorded; re-run continues | an Item created without its bytes is taken over by the next run only if this content's `requestId` created it |
| `process` / `run` | running documents requeued, open runs resumed | dead tasks `interrupted` → documents `pending` → reanalyzed; unrecorded cohort run adopted |
| `retry` | ledger only (one statement) | same |
| `publish` | publishing stops between two documents, each marked as published (with its acknowledgement note); the lane gives running documents back to their index runs; the next `publish` (any scope) resumes them | a document published but not yet marked is recorded by the next `publish`; dead index tasks leave their documents `pending`, and the next `publish` runs the published documents left unindexed again (a failed one becomes `failed` in the ledger: `retry` + `process`); its search payload is applied by the default worker's payload reconciliation |
| `concepts --apply` | one proposal per category per transaction | re-run finds the proposals made and only adds new evidence |
| `taxonomy --apply` | fixtures untouched until the end (written last); model answers already returned are cached | same |

## Files

```text
ingestion_prod/
  .env.ingestion        git-ignored model profile (format of eval/.env.bench; never printed)
  utex/profile.toml     HCM-UTE: workspace hcmute, data root ~/Documents/workspace/bomesh_corpus/utex, records layout
  ftu/profile.toml      FTU HCMC: corpus root is SET-ME — the script refuses to run until set
  <root>/ingest/state.sqlite, <root>/ingest/generated/, <root>/reports/   runtime state (outside the repo)
```

`.env.ingestion`:

```text
NINE_ROUTER_BASE_URL=http://localhost:20128/v1   # classification, contextualization, OCR endpoint
NINE_ROUTER_API_KEY=…
BOMESH_CONTEXTUALIZATION_MODEL=cx/gpt-5.6-luna
BOMESH_DOCLING_MODEL=cx/gpt-5.6-luna
BOMESH_EMBEDDING_PROVIDER=openai                 # with the root .env's OPENAI_API_KEY
EMBEDDING_MODEL=openai/text-embedding-3-small
```

It overlays this process only, before the configuration loads; the root `.env`
fills everything else (DB, Qdrant, RustFS). Exported shell variables win over
the root `.env` (use them to point at scratch resources).

## Taxonomy build

`taxonomy [--apply]` (`taxonomy_build.py`) rebuilds a workspace's classification fixtures from its
curriculum catalogue — for utex the library guidebook (`crawl --sources libopac`; `records/aao.jsonl`
adds curriculum names, credits and descriptions when present). The fixture directory is the
workspace's in `script/seed.py` (`hcmute` → `seed_fixtures/hcmute/`); any profile whose workspace has
fixtures and a `libopac`-shaped catalogue (faculty → program with `notation` = MOET code → course
records with `normalized.course`, `reading_list`, `abstract`) can use it.

| scheme | what the build does |
| --- | --- |
| `org-unit` | each catalogue faculty matched by folded label; the rest adjudicated by the model among the existing units (the catalogue name becomes an altVi), else added with a factual definition |
| `program` | reconciled by MOET code (`p-<code>`; `7310403V`-style variants count as the base code): catalogue names → altVi (unless another program carries them), start year → a scope-note sentence; missing programs (master's `8…`, doctoral `9…`) added with level, faculty (`org-unit:<n>`) and the domain concept their specialised courses share (`domainMatch`); disagreements with existing mappings are reported, not changed |
| `course` (authority, flat, `llmPolicy` NEVER) | one concept per course code: `notation` = lowercased code, `prefVi` name, `altVi` variants, `altEn` syllabus English name, `definition` = first sentence of the Vietnamese syllabus description (else "Học phần <name>, <n> tín chỉ, thuộc CTĐT …"), mappings `program:<p>:broad`, `domain:<d>:close`, `ddc:<class>:related` (dominant Dewey class of its textbooks) |
| `domain` | every course mapped to its deepest fitting concept: exact label match, else label containment + Dewey statistics + code prefix + program domain, a clear winner decides; the rest go to the model in batches of 25 (JSON, existing notations only, or an explicit proposal). Proposals are consolidated once; a new concept needs ≥ 3 courses, a level-1/2 parent, a definition and no label clash; a new top concept (a broad field no top covers) needs level-2 children, ≥ 5 courses and fewer than 20 tops. A course name becomes an altLabel (`vi`, or `en` without Vietnamese letters) only when it passes the gates (no digits, no course-title words, no clash) and the model confirms it is a synonym of the whole concept. Each concept gets `ddc:<class>:close` for the Dewey classes its courses' reading lists dominate (≥ 60 % share, ≥ 2 courses; the narrowest class wins at lookup), each confirmed by the model as a closeMatch; rejected classes are listed in the report |

Validation before writing: notation pattern, labels disjoint within a concept (I2), no broader
cycle (I3), depth ≤ 3 (I6), definition + `vi` prefLabel (I7), mapping targets exist, the course
scheme flat; W1 shared labels and W3 top-concept count are reported. The report
(`reports/taxonomy-<ts>.md`) lists counts before/after, coverage, every course decision with its
evidence, unmapped courses with the reason, new concepts, alt labels, DDC mappings and the decisions
a curator must confirm. The model is the profile's `BOMESH_CONTEXTUALIZATION_MODEL`; its answers are
cached in `<root>/state/taxonomy-llm.jsonl` per batch and per course line, so a re-run asks only for
courses whose evidence changed.

## Crawl

All data of a profile lives under its `[corpus] root` (utex: `~/Documents/workspace/bomesh_corpus/utex`):

```text
<root>/
  web/…  <source>/…           downloaded files (web/<host>/<url path>/, web/<host>/_drive/<folder>/, aao/, …)
  records/<source>.jsonl      one record per document or metadata-only item (upsert by id; last line wins)
  categories/<source>.jsonl   the source's classification nodes (name, path, parent, kind, count)
  state/crawl-<source>.sqlite checkpoint: frontier, handled keys, ETag/Last-Modified, cursors
  state/files.sqlite          every stored URL → path + sha256 (all sources): never downloaded twice; shared by sources crawled in parallel processes, so each download commits at once
  failed/<source>.jsonl       failed fetches/parses (retry-failed)
  ingest/state.sqlite         import ledger;  reports/   crawl/import reports, crawl-<source>.log (JSON lines)
  legacy/                     the old crawler's manifest.jsonl, state.sqlite, crawl.log (after crawl-convert)
```

Code: `crawl/` — `http.py` (HTTP/1.1, robots.txt per host, per-host rate + concurrency, retries with
backoff + jitter + Retry-After, conditional GET), `checkpoint.py`, `store.py` (JSONL upsert, atomic
append, compaction; `iter_records` for the importer), `files.py` (streamed download, sha256, type
check by header + magic bytes, content dedupe), `privacy.py` (personal-data markers), `runner.py`,
`sources/<name>.py` (one adapter each: `SOURCE = <Source subclass>` with `async run()`; `_*.py` are
shared helpers). A source is enabled by its `[crawl.sources.<name>]` table.

Record (`records/<source>.jsonl`): `id` (`<source>:<id>`), `source`, `kind` (`file` = has a stored
full text, `record` = metadata only), `url`, `source_page`, `files[]` (`path` relative to the root,
`url`, `sha256`, `bytes`, `mime`, `role`), `source_metadata` (raw source fields), `normalized`
(title, abstract, authors, issued, document_type = crawler kind, identifiers, faculty, program, …;
only what the source says), `categories[]`, optional `body_markdown`, `excluded: {reason}` (personal
data: never imported), `fetched_at`.

| Source | What | Notes |
| --- | --- | --- |
| `web` | every *.hcmute.edu.vn site from the homepage + organisation chart; sitemaps; WordPress media listings | one record per stored file (`web:<sha256[:24]>`) with the page context: new Next.js platform → post title, `publishedAt`, authors, category tree, attachments; old ASP.NET portals → article title, topic (TopicId), listing date, RadMenu tree. `source_metadata.site` = unit from the linking page (bucket `uploads/<unit>/` on the school site; `fit1` = fit; never the `SubDomain/<x>` path — feet stores under `fae`). Hidden form fields are never read as links. Kinds: `luan_an`, `luan_van`, `de_cuong`, `de_thi`, `khoa_luan_do_an`, `bieu_mau`, `quy_che_van_ban`, `chuong_trinh_dao_tao`, `giao_trinh_bai_giang`, `nghien_cuu`, `ke_hoach_thong_bao`, `khac` (article title/topic "đề cương"/"đề thi" decides for every attachment) |
| `drive` | Google Drive / Docs files and folders the web pages link (queued by `web`, runs after it) | Docs/Sheets/Slides exported as DOCX/XLSX/PPTX; folders via embeddedfolderview |
| `thuvienso` | digital library | **off**: its robots.txt disallows every crawler; only `--sources thuvienso --i-have-consent` with the library's written consent |
| `sdh` | Viện Sau đại học (old ASP.NET CMS): dissertation full-text and defense topics, thesis catalogues | GET-only: topic page + every article's "Các tin khác" chain (no postbacks). `sdh:article/<guid>`: the numbered block parsed into title, major + MOET code (only when printed), cohort ("2021-2024"), candidate, supervisors, defense level (`university`/`unit`) and date; PDFs typed from link text / preceding text / file name (`fulltext`, `summary` vi/en, information page → `abstract`, publication list → `attachment`). The PhD and master's Excel catalogues → `sdh:thesis/<doctoral\|master>/<hash>` metadata-only rows (candidate/student ids dropped; MOET code only from the dissertation pages of the same major). Categories: topics with the RadMenu path, `program:<level>:<major>` |
| `stiao` | Phòng KHCN (same CMS): research projects and lecturers' publications | `stiao:project/<code>` merged from the ministry project article ("Tên đề tài / Mã số / Chủ nhiệm / Kinh phí / Thời gian / Tình trạng", results-summary PDF) and every Excel / text-PDF list row naming the code (draft sheets "(2)" dropped, "phe duyet"/"ban in" preferred; scanned PDFs stay documents); funding level (`bo`, `truong`, `sinh_vien`, `nafosted`, `tinh`, `htqt`, …), faculty from the group rows, budget in VND when the unit is printed (or the figure is written out in đồng, ≥ 1,000,000). `stiao:publication/<hash>` per paper (title, authors, venue, year, indexing class). Student ids, e-mails and phone numbers are dropped from every cell |
| `jte` | Journal of Technical Education Science (jte.edu.vn, OJS 3.3) | OAI-PMH `oai_dc` (front-matter sets skipped; incremental `from=`, resumption token saved) + the landing page (DOI, affiliations, keywords, issue, OJS categories, licence, references in `source_metadata`). PDF galleys downloaded only under a stated Creative Commons licence (`normalized.license`), else metadata-only. Categories: `section:<set>`, `issue:<id>`, `category:<path>` (subject, parent as the journal shows it) |
| `aao` | Phòng Đào tạo (old ASP.NET CMS): curricula of every program and cohort, regulation tables | Menu "Chương trình đào tạo" → faculty → program pages (one file per cohort, "khóa 2026/2023/2018") + the cohort index tables (program, managing faculty, variant group); files already under `web/` are reused through the file index. Text-layer PDFs are parsed from their ruled tables (PDFium): header (MOET code, vi/en name, level, duration, credits, managing unit, version), credit blocks, course catalogue, semester plan (semester, phase, prerequisites) and Appendix I descriptions joined by course code/name. `aao:curriculum/<file>` (kind file, program × cohort; scans kept with `parse.status = no_text_layer`), `aao:course/<code>` (kind record, course card over all curricula; per-curriculum occurrences in `source_metadata`), `aao:regulation/<file>` per row of the "Danh mục quy định - quy chế" tables (signing date → `issued`, decision number, signer, effective date, "Hết hiệu lực" status). Categories: `faculty/` (organization) → `program/<MOET>[-variant]` (program, `notation` = MOET code) → `course/<code>` (course; shared courses list their programs in `related`); `regulations/<guid>` (document_type). `only_programs` restricts a run |
| `libopac` | library guidebook "Tra cứu tài liệu theo đề cương môn học" (libopac.hcmute.edu.vn/guidebook, no robots.txt) | Only the read endpoints: course tree (`controller=ChuongTrinhDaoTao`, `var data`), program list (`action=danhsach`: MOET code, start year), `GiaoTrinh&action=load_mon` / `load` JSON per course and `assets/files/<course code>.pdf` (404 = no syllabus); librarian pages, write/delete actions and Google-Form links are never requested. `libopac:course/<code>` (kind record: reading list — textbook/reference, publisher, year, copies, DDC, call number, Libol id → `related_records` `libol:<id>`; syllabus facts read from the PDF's text layer, Vietnamese or English syllabus — `course.name_en`, `course.credits`, `credits_raw`, `prerequisite_courses`, `prior_courses`, `abstract` = the course description, `syllabus_parse` parsed/no_text_layer/unreadable/code_mismatch; programs with `start_year`), `libopac:syllabus/<code>` (kind file, role `syllabus`). Categories: `faculty/<n>` → `program/<n>` (`notation` = MOET code, `start_year`) → `course/<code>`. 1 request/s, one at a time; a re-run without `--refresh` re-parses the stored syllabi without requests |

Rules: robots.txt is honoured for pages, sitemaps and listings; a file linked from a page is
fetched like a reader clicking it. No login, no forms, no CAPTCHA. Files whose name or spreadsheet
header shows Google Form responses (timestamp + e-mail columns) or a student-number column are kept
on disk but recorded with `excluded`. `--dry-run` reads the existing state, fetches pages and
writes nothing (no download). `--refresh` re-reads pages, sitemaps and listings: new files are
downloaded, already stored files only gain the article context (title, topic, date, categories).

```bash
uv run python -m script.ingestion_prod utex crawl-convert             # once, after the old crawler
uv run python -m script.ingestion_prod utex crawl --sources web --limit 20 --dry-run
uv run python -m script.ingestion_prod utex crawl --sources web drive --refresh   # enrich + new files
uv run python -m script.ingestion_prod utex crawl                     # every enabled source
uv run python -m script.ingestion_prod utex crawl-report
uv run python -m script.ingestion_prod utex retry-failed --sources web
```

## profile.toml

| Section | Keys |
| --- | --- |
| `[workspace]` | `code`, `member` (username or e-mail of an active member holding `items.create`, `ingestionRuns.create`, `items.publish` on the collection), `collection` (root collection name) |
| `[corpus]` | `root` (`SET-ME` = not configured), `manifest` (optional JSON lines: `path`, `sha256`, `bytes`, `kind`, `title`, `url`), `include` (path prefixes), `display_name_strip` (regex removed from names) |
| `[limits]` | optional `max_upload_bytes`, `max_processing_bytes`, `max_pdf_pages` — only lower the backend's own |
| `[processing]` | `cohort_size` (≤ 1000), `max_in_flight`, `import_concurrency`, `read_images`, `min_free_gib`, `poll_seconds` |
| `[environment]` | worker capacity of this process only: `BOMESH_INGESTION_*`, `BOMESH_{MODEL,VISION,EMBEDDING}_CONCURRENCY` |
| `[mapping]` | `site_segment`/`site_suffix` (path part naming the site), `units` (site → unit folder), `default`, ordered `[[mapping.rules]]` with `folder` (`{unit}`, `{dir}`) and conditions `sites`, `units`, `kinds`, `exts`, `words` (regex on the name/title slug), `path` (regex); first match wins |
| `[exclude]` | held-back rules: `[[exclude.rules]] reason/pattern` on the path/title slug, `unless`, `student_numbers` |
| `[crawl]` | `rate` (requests/s per host), `concurrency` (per host), `total_concurrency`, `timeout`, `retries`, `max_file_mb`, `user_agent`; `[crawl.hosts."<host>"] rate/concurrency` (wins); `[crawl.sources.<name>]` `enabled`, `module`, `rate`, `concurrency` + the adapter's own keys |

## Real HCM-UTE ingest — operator procedure

The local stack (root `.env`: Postgres `bomesh`, Qdrant `bomesh`, RustFS) is the target.

1. **Rebuild the stores** (this round changed the schema and the index schema;
   there is no upgrade script):
   ```bash
   make db-reset        # schema + IAM catalog + seed: hcmute, hcmute.curator, Kho tài liệu chung folders
   make qdrant-init     # the millions-of-points collection
   make worker          # rebuild the docker default lane on the current code (covers/previews)
   ```
   Keep 9router running on `localhost:20128`; check `.env.ingestion` exists.
2. **Preflight** — fix every ✗ until it says GO:
   ```bash
   cd backend && uv run python -m script.ingestion_prod utex preflight
   ```
3. **Plan** — review the counts by format, folder and reason, then write the ledger:
   ```bash
   uv run python -m script.ingestion_prod utex plan
   uv run python -m script.ingestion_prod utex plan --apply
   uv run python -m script.ingestion_prod utex preflight     # now also checks every planned folder
   ```
4. **Analyze** — import and analyze, pipelined (start with `--limit 50` to watch a first
   cohort); no embedding happens here, so this is the cheap pass over everything:
   ```bash
   uv run python -m script.ingestion_prod utex run
   ```
   Ctrl-C any time; the same command resumes. A provider outage pauses runs
   (shown as `pauses N`); they resume by themselves.
5. **Check** — `status` (or `report`, which also writes `utex/reports/<ts>.md`):
   documents per verdict (`ok`, `review`, `reject`, `not assessed`) and flag, the
   top reasons, and the review sheet `reports/review-<ts>.csv`. Requeue transient
   failures with `retry --error-class timeout provider_unavailable` (classes as the
   report lists them) and `process` again.
6. **Review** — in Knowledge Studio ("Cần duyệt": filter by verdict/flag; the
   documents are unpublished, found by title, metadata, concepts and folder — not
   by semantic search) or in the review sheet (sorted `reject`, `review` first; each
   line links to the document). Delete what must not be published (personal-data
   lists, junk, test files); note the folders that are clean.
7. **Publish → index** — publishing starts indexing automatically: the bulk lane of
   this command contextualizes and embeds the published documents (9router, the
   `.env.ingestion` models) until the index runs finish. Flagged documents are
   skipped unless acknowledged:
   ```bash
   uv run python -m script.ingestion_prod utex publish --folder "Khoa Công nghệ Thông tin" --dry-run
   uv run python -m script.ingestion_prod utex publish --folder "Khoa Công nghệ Thông tin" --qdrant-bulk
   uv run python -m script.ingestion_prod utex publish --folder "Khoa Công nghệ Thông tin" \
       --include-flagged --note "Đã rà soát: danh sách liên hệ của phòng ban, được phép công bố"
   uv run python -m script.ingestion_prod utex publish --all-processed --qdrant-bulk
   ```
   The note (≤ 500 characters) is stored with each flagged document and audited as
   AcknowledgeAssessment. `--no-index` only publishes (the next `publish` indexes).
   Documents the index run HELD (published, then flagged by an analysis made at
   indexing time) are released by `publish --include-flagged --note "…"`.

A ledger belongs to one database: after `make db-reset`, move
`utex/state.sqlite` away before planning again (preflight says so).

# BoMesh benchmark

Design and metric definitions: [`backend/docs_design/evaluation.md`](../docs_design/evaluation.md).

One flow over one **suite**: a folder of documents and questions about them.
`bench` uploads the folder through the API, processes it in one ingestion run,
measures it (time per phase, outputs, citation highlights), then scores the
questions (retrieval, permission leaks, optionally the agent). One report per run.

Requires the API (`--api-only` is enough), the ingestion worker (`make worker`),
PostgreSQL, Qdrant and the models in the root `.env`. Run from `backend/`:

```bash
# Ingest the suite into a fresh Collection (its previous one is deleted), measure it, score it
BOMESH_EVAL_PASSWORD=… uv run python -m eval bench --suite ute-mixed

# Score the last ingestion again without re-ingesting (retrieval settings, after a reindex)
uv run python -m eval bench --suite ute-mixed --reuse --variants fused,rerank --stages retrieval,leak,agent

# Draw new questions from the last ingestion (replaces questions.jsonl with --force)
uv run python -m eval generate --suite ute-mixed --questions 60 --multi-hop 10 --unanswerable 10
```

Reports go to `eval/runs/<suite>/<timestamp>/` (`summary.md`, `summary.json`,
`documents.jsonl`, `results.jsonl`). Both `runs/` and `suites/` are git-ignored.

## Suite layout

```text
eval/suites/<name>/
  files/            the documents, uploaded in name order
  questions.jsonl   {id, question, type, language, gold: [{file, quote}], reference_answer}
  suite.json        {"workspace": "<code>", "user": "<email>"} plus what bench and generate record
```

To start a suite, create `suite.json` with `workspace` and `user`, put the files
in `files/`, run `bench`, then `generate`. Prefer adding files to the existing
suite over starting another: one suite should cover every format.

## `bench` flags

- `--reuse`: skip ingestion; refused when the files changed since the last one.
- `--variants configured,fused,rerank,matches`: retrieval settings compared side by side (default `configured`, the `.env`; `matches` gives the agent its matches without surrounding chunks).
- `--stages retrieval,leak,agent`: default `retrieval,leak`.
- `--no-judge`: traditional metrics only (no LLM cost beyond embeddings and the reranker).
- `--candidates N`, `--top-k K`: override the retrieval settings for every variant.
- `--read-images`: describe pictures during ingestion (vision model).

`--trace` (Langfuse) is a global flag and goes before the command:
`uv run python -m eval --trace bench …`. `bench` exits non-zero when any
permission leak probe finds a result. Model answers are cached in `eval/cache/`
(git-ignored); delete it to re-ask.

## Classification

Scores the facet classifier on a labeled set and recommends per-scheme thresholds
(`auto`: precision ≥ 0.95, `review`: recall ≥ 0.9). Needs PostgreSQL (the
workspace's published taxonomy), Qdrant (kNN) and the `.env` models; not run in CI.

```bash
uv run python -m eval classify --suite example --workspace hcmute
uv run python -m eval classify --suite hcmute --workspace hcmute --concurrency 8
```

Suites are `eval/classification/<name>/labels.jsonl`, one sample per line:
`{id, title, text | path, collection?, labels: {scheme: [notation…]}, primary: {scheme: notation},
empty: [scheme…], metadata: {number, issue_date, effective_date, issuer, level, units, programs, cohorts}}`.
`--limit N` classifies the first N samples. Reports go to
`eval/runs/classification/<suite>/<timestamp>/`.

## File work (course plans → one workbook)

A regression check of the agent's sandbox file work (`docs_design/conversation_loop.md`
"Sandbox file work", "Skills"): one turn asks to aggregate every course-plan PDF
into one Excel file. Needs a running API with the `.env` models and the Docker
sandbox; the script calls only the BoMesh API, never a model.

```bash
# Expected rows = the published PDFs directly in the collection (item name or display name)
BOMESH_EVAL_PASSWORD=… uv run python -m eval.filework --api-url http://127.0.0.1:8001 \
  --workspace <id> --username <user> --source-folder workspaces/<w>/items/<collection>
# Or a fixed count and another prompt
uv run python -m eval.filework --api-url http://127.0.0.1:8001 --workspace <id> \
  --username <user> --expected-rows 12 --prompt "…"
```

It signs in, creates a conversation, streams ConverseConversation to the end
(`--timeout`, default 900 s) and records every tool call with its output, the
skills read, exported artifacts and `runtime_limit` events. The newest revision
of the exported `.xlsx` is downloaded from its `contentUri` and checked: data
rows of the first sheet = expected; no `ref_N`, `[[cite:` or
`workspaces/<uuid>/items/` anywhere; every URL cell is a real hyperlink (at
least one); every used column has a width between 6 and 90, wrapped columns at
least 12; the header row frozen. From the stream: the xlsx skill was read, a
rendered page (`render/…png` or a rendered PDF) was read after a render command,
and an xlsx was exported. The report lists each check, the tool-call timeline
and the limits hit; the run goes to `eval/runs/filework/<timestamp>.json` with
the workbook beside it. Exit code 0 only when every check passes.

## Skill triggers (does the agent read the right skill?)

Each case of `eval/skill_triggers.json` is one prompt sent through BoMesh's own
agent: a new Ask-mode conversation per run, one ConverseConversation turn
against a live API (the `.env` model, the Docker sandbox). A run reads from the
SSE stream whether the case's skill was read (the `tool_progress`
`{"skill": name}` a read of `/skills/<name>/SKILL.md` reports): a `trigger`
case passes when it was, a `no_trigger` case (a near miss) when it was not.
Not part of CI (`tests/eval/test_skill_triggers.py` checks only the case file
and the summary); the script calls only the BoMesh API, never a model.

```json
{"runs": 3, "cases": [{"id": "quiz-word-file-vi", "skill": "quiz-writing", "expect": "trigger",
  "prompt": "…", "attachments": ["<item name, or display name of a DOCUMENT>"]}]}
```

Every skill needs at least three `trigger` and three `no_trigger` cases. The
agent only reads skills when the sandbox is up, and `api.app` with
`--lifespan off` never starts it, while its full lifespan would mark the
running API's unfinished operations abandoned. Run the eval against the
eval-only factory `eval/skills_api.py` (the normal app; on startup only
`AppRuntime.start()`: templates and the sandbox, with a warm pool of its own,
never adopting another process's containers):

```bash
set -a && . ../.env && set +a
uv run uvicorn eval.skills_api:create_app --factory --port 8010   # one instance; stop it afterwards
BOMESH_EVAL_PASSWORD=… uv run python -m eval.skills --api-url http://127.0.0.1:8010 \
  --workspace <id> --username <user> [--skill quiz-writing] [--case <id>] [--runs 3] [--concurrency 3]
```

The report lists per case `passed/runs` and per run the skills read and the
tools called; per skill the trigger rate and the near-miss rate. The run goes
to `eval/runs/skills/<timestamp>.json`; exit code 0 only when every run passes.
Each run leaves a conversation (and whatever the agent made) in the workspace.

## Ingestion benchmark (corpus sample, scratch resources)

Measures the whole ingestion pipeline on a stratified sample of a crawled corpus
(default: the HCM-UTE crawl records under `~/Documents/workspace/bomesh_corpus/utex`) without touching
the configured database, Qdrant collection, bucket, API or worker. Needs the
compose services (`make services`) and the models in the root `.env`.

```bash
# Once: draw the sample (relative paths + sha256, no copies) into eval/suites/ingest-bench/sample.json
uv run python -m eval.bench_ingest sample
# Measure: scratch DB/collection `bomesh_bench`, bucket `bomesh-bench`, API on :8790, instrumented worker;
# one run over the sample, then the same items again (reuse); everything scratch is removed at the end
uv run python -m eval.bench_ingest run
uv run python -m eval.bench_ingest run --limit 10        # smoke test on an evenly spread subset
uv run python -m eval.bench_ingest teardown              # after a crashed run
```

The sample holds 70 PDFs stratified by probing a random pool (scanned: < 50
characters per page on the first pages, large: > 50 pages, notice: ≤ 5 pages,
regular), and per format 20 doc, 20 docx, 10 xls, 10 xlsx, 6 pptx, 3 ppt,
2 docm, 5 zip and 4 rar (small archives; a format the corpus has fewer of is
taken whole), interleaved by the records'
`document_type`; records marked `excluded` (personal data) are left out. `run` refuses files
whose sha256 changed. Worker settings come from the environment, so
`BOMESH_INGESTION_MAX_CONCURRENT_DOCUMENTS=8 uv run python -m eval.bench_ingest run`
measures another setting on the identical sample.

`run` refuses to start when the OpenRouter key has less than `--min-credit`
(USD 2) left (`GET /api/v1/key`), and stops a run whose model calls of one kind
fail 20 times in a row (no model is ever switched); what was done until then is
still reported. Each pass is saved as it ends, so `report` can always rebuild
the summary (prices fetched again):

```bash
uv run python -m eval.bench_ingest report eval/runs/ingest-bench/<timestamp>
```

A run directory `eval/runs/ingest-bench/<timestamp>/` holds `run.json`
(settings, models, machine), `uploads.json`, `pass-first.json` and
`pass-second.json` (run, tasks with phases, item states, model calls, worker
counters, RSS/CPU samples, database/Qdrant/bucket deltas, key spend),
`probes.jsonl` (every model call with its usage, and the worker's counters), the
API, worker and seed logs, and the report: `summary.md`, `summary.json`,
`documents.jsonl` (per document: upload, task phases of each pass, outcome).
The summary has throughput, phase p50/p95, per-format outcomes and failure
reasons, model calls and tokens per kind (classification, contextualization,
vision-ocr for scanned pages, vision-pictures, embedding) with finish reasons,
the prompt-cache hit ratio and the cost (as OpenRouter reports it, priced from
its public model list, and the key's spend), SQL statements, storage
operations, HTTP calls by host, Qdrant points and stored objects, RSS/CPU of
the API, the worker and Gotenberg, the worker's most frequent warnings, the
reuse of the second pass, and an extrapolation to the whole corpus (mean task
time per format, PDFs per stratum, weighted by the records' counts).

### LLM profile (local proxy)

`--llm-profile <env file>` sends the benchmark's model calls somewhere other
than the root `.env` says, for the scratch API and worker only (never this
process, the `.env` or the user's services). The user keeps the profile in the
git-ignored `backend/eval/.env.bench` (`AGENTS.md` "LLM model usage"):

```text
NINE_ROUTER_BASE_URL=http://localhost:20128/v1   # OpenAI-compatible endpoint for classification, contextualization and vision
NINE_ROUTER_API_KEY=…                            # its key (never printed or recorded)
BOMESH_CONTEXTUALIZATION_MODEL=…                 # classification + contextualization
BOMESH_DOCLING_MODEL=…                           # scanned pages and pictures
BOMESH_EMBEDDING_PROVIDER=openai                 # embeddings from OpenAI with the root .env's OPENAI_API_KEY
EMBEDDING_MODEL=openai/text-embedding-3-small
```

```bash
uv run python -m eval.bench_ingest run --llm-profile eval/.env.bench
```

The endpoint and key become `OPEN_ROUTER_BASE_URL`/`OPENROUTER_API_KEY` of the
scratch processes (`script/llm_profile.py`, the overlay the bulk ingestion
script uses too), whose transport sends the plain OpenAI request to any
endpoint that is not OpenRouter (no `session_id`); every other variable applies
as written. The OpenRouter credit check and key spend are skipped, and a cost
is reported only for models the provider prices or OpenRouter's list names.
`summary.json` keeps the profile's file, endpoint, models and variable names,
never a key.

"""Ingestion benchmark on a stratified sample of a large corpus, on scratch resources.

``uv run python -m eval.bench_ingest <command>`` from ``backend/``:

- ``sample``: draw a stratified sample of a crawled corpus (``records/web.jsonl``, ``records/drive.jsonl``)
  into ``eval/suites/<suite>/sample.json`` (relative paths and SHA-256 only, the
  files stay in the corpus), so every later run measures the identical files.
- ``run``: create a scratch database, Qdrant collection and bucket, seed them,
  start the API and an instrumented ingestion worker on a free port, upload
  the sample into the workspace, process it in one ingestion run with the
  default settings (classification included), then process the same items
  again (reuse), write ``eval/runs/<suite>/<timestamp>/summary.{md,json}`` and
  tear every scratch resource down. The user's API, worker, database,
  collection and bucket are never touched.
- ``teardown``: remove the scratch resources a crashed ``run`` left behind.
- ``worker``: the ingestion worker with the benchmark's probes (started by ``run``).

The worker's probes record every model call (classification, chunk
contextualization, vision, embeddings) with its usage and duration, and count
SQL statements, object-storage operations and HTTP requests by host; ``run``
samples the API's and the worker's RSS and CPU, Gotenberg's container,
``pg_stat_database``, the collection's points and the bucket's objects.
"""

from __future__ import annotations

import argparse
import asyncio
import atexit
import hashlib
import inspect
import json
import os
import platform
import random
import re
import signal
import subprocess
import sys
import threading
import time
import zipfile
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

from eval.ingest import PHASES, _ok, _task_timing, _tasks, _upload, _workspace
from eval.metrics import mean, percentile
from eval.report import markdown_table
from script.ingestion_prod.crawl.store import iter_records
from script.llm_profile import LlmProfile, load_llm_profile

EVAL_ROOT = Path(__file__).resolve().parent
BACKEND_ROOT = EVAL_ROOT.parent
REPO_ROOT = BACKEND_ROOT.parent
SUITES_ROOT = EVAL_ROOT / "suites"
RUNS_ROOT = EVAL_ROOT / "runs"
DEFAULT_SUITE = "ingest-bench"
DEFAULT_CORPUS = Path.home() / "Documents" / "workspace" / "bomesh_corpus" / "utex"
DEFAULT_SCRATCH = "bomesh_bench"
DEFAULT_PASSWORD = "19102003"  # script/seed.py DEFAULT_PASSWORD

#: Files per extension; a format the corpus has fewer of is taken whole (``shortfall``).
QUOTAS = {".pdf": 70, ".doc": 20, ".docx": 20, ".xls": 10, ".xlsx": 10,
          ".pptx": 6, ".ppt": 3, ".docm": 2, ".zip": 5, ".rar": 4}
#: PDFs per stratum (sum = the ``.pdf`` quota); see :func:`_pdf_stratum`.
PDF_STRATA = {"scanned": 14, "large": 14, "notice": 18, "regular": 24}
MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # bomesh.services.DEFAULT_MAX_UPLOAD_BYTES
#: Archives small enough that one does not dominate the run.
MAX_ARCHIVE_BYTES = 30 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 40
MAX_PDF_PROBES = 1500

#: Prompt cache keys of the two model calls of indexing (``document_index.semantic_contextualizer``).
CALL_KINDS = {"document-profile:": "classification", "chunk-context:": "contextualization"}
#: Consecutive failures of one call kind after which the run is stopped (a model that keeps failing).
MAX_CONSECUTIVE_FAILURES = 20
SNAPSHOT_SECONDS = 2.0
#: The worker's probes file; set only in the environment of the worker ``run`` starts.
PROBES_ENV = "BOMESH_BENCH_PROBES"
_TERMINAL = {"SUCCEEDED", "FAILED", "CANCELLED"}
OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"
OPENROUTER_KEY_URL = "https://openrouter.ai/api/v1/key"
#: Credit (USD) a full run of the default sample needs with margin (first pass ≈ $0.65, second ≈ $0.15).
DEFAULT_MIN_CREDIT = 2.0


# --------------------------------------------------------------------------- sample


def _pdf_probe(path: Path) -> dict[str, Any] | None:
    """Pages and text characters per page (first three pages); ``None`` when unreadable."""

    import pypdfium2 as pdfium

    try:
        pdf = pdfium.PdfDocument(str(path))
    except Exception:  # noqa: BLE001 - encrypted or broken: not a candidate
        return None
    try:
        pages = len(pdf)
        if pages == 0:
            return None
        read = min(pages, 3)
        characters = 0
        for index in range(read):
            page = pdf[index]
            text = page.get_textpage()
            characters += len(text.get_text_range().strip())
            text.close()
            page.close()
        return {"pages": pages, "chars_per_page": round(characters / read)}
    finally:
        pdf.close()


def _pdf_stratum(probe: dict[str, Any]) -> str:
    if probe["chars_per_page"] < 50:
        return "scanned"
    if probe["pages"] > 50:
        return "large"
    if probe["pages"] <= 5:
        return "notice"
    return "regular"


def _archive_members(path: Path) -> int | None:
    if path.suffix.casefold() == ".zip":
        try:
            with zipfile.ZipFile(path) as archive:
                return sum(not info.is_dir() for info in archive.infolist())
        except (zipfile.BadZipFile, OSError):
            return None
    listing = subprocess.run(["bsdtar", "-tf", str(path)], capture_output=True, text=True, check=False)
    return len([line for line in listing.stdout.splitlines() if not line.endswith("/")]) if listing.returncode == 0 else None


def _round_robin(records: list[dict[str, Any]], rng: random.Random) -> Iterable[dict[str, Any]]:
    """Records interleaved by ``kind`` (each kind shuffled), so a sample spans the kinds."""

    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        groups[record.get("kind") or "khac"].append(record)
    queues = [rng.sample(group, len(group)) for _, group in sorted(groups.items())]
    rng.shuffle(queues)
    while queues:
        for queue in list(queues):
            yield queue.pop()
            if not queue:
                queues.remove(queue)


def _sample(args: argparse.Namespace) -> None:
    root: Path = args.corpus.expanduser()
    rng = random.Random(args.seed)
    unique = [
        {"path": ref["path"], "sha256": ref["sha256"], "bytes": ref["bytes"],
         "kind": (record.get("normalized") or {}).get("document_type"),
         "host": (record.get("source_metadata") or {}).get("host")}
        for record in iter_records(root, ("web", "drive"))
        if not record.get("excluded")  # personal data stays out of the sample
        for ref in record.get("files") or ()
        if ref.get("path") and not ref.get("duplicate_of")
    ]
    corpus_counts = Counter(Path(record["path"]).suffix.casefold() for record in unique)
    candidates: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in unique:
        path = root / record["path"]
        if record["bytes"] > MAX_UPLOAD_BYTES or not path.is_file():
            continue
        candidates[path.suffix.casefold()].append(record)

    chosen: list[dict[str, Any]] = []
    names: set[str] = set()

    def take(pool: Iterable[dict[str, Any]], count: int, extra: dict[str, dict[str, Any]]) -> int:
        taken = 0
        for record in pool:
            if taken == count:
                break
            name = Path(record["path"]).name
            if name.casefold() in names:  # uploads are named by file name
                continue
            names.add(name.casefold())
            chosen.append({
                "path": record["path"], "sha256": record["sha256"], "bytes": record["bytes"],
                "ext": Path(name).suffix.casefold(), "kind": record.get("kind"), "host": record.get("host"),
                **extra.get(record["sha256"], {}),
            })
            taken += 1
        return taken

    shortfall: dict[str, int] = {}
    # PDFs: probe a random pool to stratify (and to estimate the strata of the whole corpus).
    probes: dict[str, dict[str, Any]] = {}
    strata: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in rng.sample(candidates[".pdf"], len(candidates[".pdf"])):
        if len(probes) >= MAX_PDF_PROBES or all(
            len(strata[name]) >= 4 * quota for name, quota in PDF_STRATA.items()
        ):
            break
        probe = _pdf_probe(root / record["path"])
        if probe is None:
            continue
        probe["stratum"] = _pdf_stratum(probe)
        probes[record["sha256"]] = probe
        strata[probe["stratum"]].append(record)
    for name, quota in PDF_STRATA.items():
        if (got := take(_round_robin(strata[name], rng), quota, probes)) < quota:
            shortfall[f".pdf/{name}"] = quota - got
    pdf_share = {name: len(records) / len(probes) for name, records in strata.items()} if probes else {}

    for extension, quota in QUOTAS.items():
        if extension == ".pdf":
            continue
        pool = candidates[extension]
        extra: dict[str, dict[str, Any]] = {}
        if extension in {".zip", ".rar"}:
            small = []
            for record in rng.sample(pool, len(pool)):
                if record["bytes"] > MAX_ARCHIVE_BYTES:
                    continue
                members = _archive_members(root / record["path"])
                if members is None or members > MAX_ARCHIVE_MEMBERS:
                    continue
                extra[record["sha256"]] = {"members": members}
                small.append(record)
                if len(small) >= 4 * quota:
                    break
            pool = small
        if (got := take(_round_robin(pool, rng), quota, extra)) < quota:
            shortfall[extension] = quota - got

    for row in chosen:  # the record's hash must still name the file on disk
        actual = hashlib.sha256((root / row["path"]).read_bytes()).hexdigest()
        if actual != row["sha256"]:
            raise SystemExit(f"{row['path']}: sha256 {actual} differs from its record")
    sample = {
        "name": args.suite,
        "created": datetime.now(UTC).isoformat(timespec="seconds"),
        "corpus": str(root).replace(str(Path.home()), "~", 1),
        "seed": args.seed,
        "workspace": "hcmute",
        "user": "nguyendqduy@gmail.com",
        "quotas": QUOTAS,
        "pdf_strata": PDF_STRATA,
        "shortfall": shortfall,
        "corpus_counts": dict(sorted(corpus_counts.items())),
        "pdf_probed": len(probes),
        "pdf_strata_share": {name: round(value, 4) for name, value in sorted(pdf_share.items())},
        "files": sorted(chosen, key=lambda row: (row["ext"], row.get("stratum") or "", row["path"])),
    }
    path = SUITES_ROOT / args.suite / "sample.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(sample, ensure_ascii=False, indent=2) + "\n", "utf-8")
    counts = Counter(row["ext"] for row in chosen)
    print(f"{len(chosen)} files → {path}")
    print("  " + ", ".join(f"{ext} {n}" for ext, n in sorted(counts.items())))
    print(f"  pdf strata (probed {len(probes)}): " + ", ".join(f"{k} {v:.0%}" for k, v in sorted(pdf_share.items())))
    if shortfall:
        print(f"  shortfall: {shortfall}")


# --------------------------------------------------------------------------- worker probes


class _Probes:
    """Model calls (one JSONL line each) and running counters (snapshot lines) of the worker.

    The worker installs them when it starts (:data:`PROBES_ENV` names the file);
    its parsing processes (forkserver children, which preload this module)
    install them on import, so their vision calls are recorded too. Counters
    (SQL, storage, HTTP) are the worker process's own.
    """

    installed = False

    def __init__(self, path: Path) -> None:
        self._out = path.open("a", buffering=1, encoding="utf-8")
        self._lock = threading.Lock()
        self.counters: Counter[str] = Counter()

    def emit(self, record: dict[str, Any]) -> None:
        line = json.dumps(record, ensure_ascii=False)
        with self._lock:
            self._out.write(line + "\n")

    def count(self, key: str, value: float = 1) -> None:
        with self._lock:
            self.counters[key] += value

    def snapshot(self) -> None:
        with self._lock:
            counters = dict(self.counters)
        self.emit({"type": "counters", "t": time.time(), "counters": counters})

    def install(self, *, snapshots: bool) -> None:
        if _Probes.installed:
            return
        _Probes.installed = True
        from sqlalchemy import event
        from sqlalchemy.engine import Engine

        from bomesh.agent.transports.openai import OpenAITransport
        from bomesh.agent.transports.openrouter import OpenRouterTransport
        from bomesh.storage.aws_s3 import S3DocumentStorage

        probes = self
        responses = OpenRouterTransport.responses

        async def timed_responses(self: Any, *, input: Any, model: str | None = None, **params: Any) -> Any:
            key = str(params.get("prompt_cache_key") or "")
            kind = next((name for prefix, name in CALL_KINDS.items() if key.startswith(prefix)), "other")
            record = {"type": "call", "kind": kind, "model": model or self.model, "t": time.time()}
            started = time.perf_counter()
            try:
                response = await responses(self, input=input, model=model, **params)
            except Exception as exc:
                probes.emit({**record, "seconds": time.perf_counter() - started, "error": _error_name(exc)})
                raise
            usage = getattr(response, "usage", None)
            extra = (getattr(usage, "model_extra", None) or {}) if usage is not None else {}
            probes.emit({
                **record, "seconds": time.perf_counter() - started,
                "input_tokens": getattr(usage, "input_tokens", 0) or 0,
                "cached_tokens": getattr(getattr(usage, "input_tokens_details", None), "cached_tokens", 0) or 0,
                "output_tokens": getattr(usage, "output_tokens", 0) or 0,
                "reasoning_tokens": getattr(getattr(usage, "output_tokens_details", None), "reasoning_tokens", 0) or 0,
                "cost": extra.get("cost"),
            })
            return response

        def timed_embeddings(embeddings: Callable[..., Any]) -> Callable[..., Any]:
            """OpenRouter's raw payload (a dict) or the OpenAI SDK's response object."""

            async def embed(self: Any, *, input: Any, model: str | None = None, **params: Any) -> Any:
                texts = [input] if isinstance(input, str) else list(input)
                # The model identity (``openai/…``), whatever id the provider is sent.
                record = {"type": "call", "kind": "embedding", "model": self.embedding_model or model,
                          "t": time.time(), "inputs": len(texts), "characters": sum(len(text) for text in texts)}
                started = time.perf_counter()
                try:
                    payload = await embeddings(self, input=input, model=model, **params)
                except Exception as exc:
                    probes.emit({**record, "seconds": time.perf_counter() - started, "error": _error_name(exc)})
                    raise
                usage = payload.get("usage") if isinstance(payload, dict) else getattr(payload, "usage", None)
                read = usage.get if isinstance(usage, dict) else lambda key, default=None: getattr(usage, key, default)
                probes.emit({**record, "seconds": time.perf_counter() - started,
                             "input_tokens": read("prompt_tokens", 0) or 0, "cost": read("cost", None)})
                return payload
            return embed

        OpenRouterTransport.responses = timed_responses  # type: ignore[method-assign]
        OpenRouterTransport.embeddings = timed_embeddings(OpenRouterTransport.embeddings)  # type: ignore[method-assign]
        OpenAITransport.embeddings = timed_embeddings(OpenAITransport.embeddings)  # type: ignore[method-assign]

        # The vision model (scanned pages and pictures) posts chat completions on a
        # sync httpx client (connector.processing.vision.VisionClient).
        from bomesh.connector.processing.transcription import TRANSCRIPTION_PROMPT

        def vision_kind(body: dict[str, Any]) -> str:
            parts = [part for message in body.get("messages") or [] for part in message.get("content") or []
                     if isinstance(part, dict)]
            ocr = any(part.get("text") == TRANSCRIPTION_PROMPT for part in parts)
            return "vision-ocr" if ocr else "vision-pictures"

        def timed_chat(post: Callable[..., Any]) -> Callable[..., Any]:
            def timed_post(self: Any, url: Any, *args: Any, **kwargs: Any) -> Any:
                if not str(url).endswith("/chat/completions"):
                    return post(self, url, *args, **kwargs)
                body = kwargs.get("json") or {}
                record = {"type": "call", "kind": vision_kind(body), "model": body.get("model"), "t": time.time()}
                started = time.perf_counter()
                try:
                    response = post(self, url, *args, **kwargs)
                except Exception as exc:
                    probes.emit({**record, "seconds": time.perf_counter() - started, "error": _error_name(exc)})
                    raise
                ok = 200 <= response.status_code < 300
                payload: dict[str, Any] = {}
                if ok:
                    try:
                        payload = response.json()
                    except ValueError:
                        payload = {}
                usage = payload.get("usage") or {}
                choices = payload.get("choices") or [{}]
                probes.emit({
                    **record, "seconds": time.perf_counter() - started,
                    **({} if ok else {"error": f"HTTP {response.status_code}"}),
                    "finish_reason": choices[0].get("finish_reason"),
                    "input_tokens": usage.get("prompt_tokens", 0),
                    "cached_tokens": (usage.get("prompt_tokens_details") or {}).get("cached_tokens", 0),
                    "output_tokens": usage.get("completion_tokens", 0),
                    "cost": usage.get("cost"),
                })
                return response
            return timed_post

        httpx.Client.post = timed_chat(httpx.Client.post)  # type: ignore[method-assign]

        # Requests by host (Qdrant, Gotenberg, OpenRouter …), async and sync clients.
        def by_host(send: Callable[..., Any], *, is_async: bool) -> Callable[..., Any]:
            if is_async:
                async def asend(self: Any, request: httpx.Request, *args: Any, **kwargs: Any) -> Any:
                    started = time.perf_counter()
                    try:
                        return await send(self, request, *args, **kwargs)
                    finally:
                        host = f"{request.url.host}:{request.url.port or ''}".rstrip(":")
                        probes.count(f"http.{host}.calls")
                        probes.count(f"http.{host}.seconds", time.perf_counter() - started)
                return asend

            def ssend(self: Any, request: httpx.Request, *args: Any, **kwargs: Any) -> Any:
                started = time.perf_counter()
                try:
                    return send(self, request, *args, **kwargs)
                finally:
                    host = f"{request.url.host}:{request.url.port or ''}".rstrip(":")
                    probes.count(f"http.{host}.calls")
                    probes.count(f"http.{host}.seconds", time.perf_counter() - started)
            return ssend

        httpx.AsyncClient.send = by_host(httpx.AsyncClient.send, is_async=True)  # type: ignore[method-assign]
        httpx.Client.send = by_host(httpx.Client.send, is_async=False)  # type: ignore[method-assign]

        # Object storage operations (the boto3 calls behind S3DocumentStorage).
        def storage_op(name: str, method: Callable[..., Any], *, size: Callable[..., int] | None = None) -> Callable[..., Any]:
            if inspect.iscoroutinefunction(method):
                async def awrapped(self: Any, *args: Any, **kwargs: Any) -> Any:
                    probes.count(f"s3.{name}")
                    return await method(self, *args, **kwargs)
                return awrapped

            def wrapped(self: Any, *args: Any, **kwargs: Any) -> Any:
                probes.count(f"s3.{name}")
                if size is not None:
                    probes.count(f"s3.{name}.bytes", size(*args, **kwargs))
                return method(self, *args, **kwargs)
            return wrapped

        S3DocumentStorage.put_bytes = storage_op("put_bytes", S3DocumentStorage.put_bytes, size=lambda data, *a, **k: len(data))  # type: ignore[method-assign]
        S3DocumentStorage.put_path = storage_op("put_path", S3DocumentStorage.put_path, size=lambda path, *a, **k: Path(path).stat().st_size)  # type: ignore[method-assign]
        for name in ("head", "read", "read_prefix", "download_to_path", "list_keys", "delete", "delete_prefix"):
            setattr(S3DocumentStorage, name, storage_op(name, getattr(S3DocumentStorage, name)))

        @event.listens_for(Engine, "before_cursor_execute")
        def count_statement(_conn: Any, _cursor: Any, statement: str, _params: Any, _context: Any, executemany: bool) -> None:
            verb = statement.lstrip().split(None, 1)[0].upper() if statement.strip() else "?"
            probes.count(f"sql.{verb}")
            if executemany:
                probes.count("sql.executemany")

        if not snapshots:
            return

        def snapshot_loop() -> None:
            while True:
                time.sleep(SNAPSHOT_SECONDS)
                self.snapshot()

        threading.Thread(target=snapshot_loop, name="bench-probes", daemon=True).start()
        atexit.register(self.snapshot)


def _error_name(exc: BaseException) -> str:
    status = getattr(exc, "status_code", None) or getattr(getattr(exc, "response", None), "status_code", None)
    return f"{type(exc).__name__}{f' HTTP {status}' if status else ''}"


def _worker() -> None:
    if not os.environ.get(PROBES_ENV):
        raise SystemExit(f"{PROBES_ENV} must name the probes file (python -m eval.bench_ingest run sets it)")
    from bomesh.services.ingestion import worker

    asyncio.run(worker._main())


def _install_probes_from_environment() -> None:
    """The worker (``__main__``) records counters too; its parsing processes only their calls."""

    if path := os.environ.get(PROBES_ENV):
        _Probes(Path(path)).install(snapshots=__name__ == "__main__")


# --------------------------------------------------------------------------- scratch resources


@dataclass(frozen=True, slots=True)
class Scratch:
    """The benchmark's own database, Qdrant collection and bucket, next to the user's."""

    name: str
    database_url: str  # the scratch database
    admin_url: str  # the server's maintenance database (CREATE/DROP DATABASE)
    qdrant_url: str
    s3_endpoint: str
    s3_region: str
    s3_key: str
    s3_secret: str

    @property
    def database(self) -> str:
        return self.name

    @property
    def collection(self) -> str:
        return self.name

    @property
    def bucket(self) -> str:
        return self.name.replace("_", "-")

    @classmethod
    def from_environment(cls, name: str) -> Scratch:
        """Read the user's ``.env`` and refuse a scratch name equal to any of its resources."""

        from sqlalchemy.engine import make_url

        load_dotenv(REPO_ROOT / ".env", override=False)
        configured = make_url(os.environ["DATABASE_URL"])
        if not re.fullmatch(r"[a-z][a-z0-9_]{2,40}", name):
            raise SystemExit(f"scratch name {name!r}: lower-case letters, digits and _ only")
        mine = {name, name.replace("_", "-")}
        theirs = {configured.database, os.environ.get("QDRANT_COLLECTION"),
                  os.environ.get("BOMESH_OBJECT_STORAGE_BUCKET"), os.environ.get("BOMESH_S3_BUCKET")}
        if mine & theirs:
            raise SystemExit(f"refusing: scratch name {name!r} is one of the configured resources")
        return cls(
            name=name,
            database_url=configured.set(database=name).render_as_string(hide_password=False),
            admin_url=configured.set(drivername="postgresql", database="postgres").render_as_string(hide_password=False),
            qdrant_url=os.environ.get("QDRANT_URL", "http://127.0.0.1:6333").rstrip("/"),
            s3_endpoint=os.environ["BOMESH_S3_ENDPOINT_URL"],
            s3_region=os.environ.get("BOMESH_S3_REGION", "us-east-1"),
            s3_key=os.environ["RUSTFS_ACCESS_KEY"],
            s3_secret=os.environ["RUSTFS_SECRET_KEY"],
        )

    def environment(self, port: int) -> dict[str, str]:
        """What the scratch API and worker read instead of the user's resources."""

        return {
            "DATABASE_URL": self.database_url,
            "BOMESH_INGESTION_LOCK_DATABASE_URL": "",
            "QDRANT_COLLECTION": self.collection,
            "BOMESH_OBJECT_STORAGE_BUCKET": self.bucket,
            "BOMESH_S3_BUCKET": "",
            "BOMESH_HOST": "127.0.0.1",
            "BOMESH_PORT": str(port),
            # Nothing of the benchmark reaches the user's traces or sandbox containers.
            "BOMESH_SANDBOX_ENABLED": "false",
            "LANGFUSE_PUBLIC_KEY": "",
            "LANGFUSE_SECRET_KEY": "",
        }

    def s3(self) -> Any:
        import boto3
        from botocore.config import Config

        return boto3.client(
            "s3", endpoint_url=self.s3_endpoint, region_name=self.s3_region,
            aws_access_key_id=self.s3_key, aws_secret_access_key=self.s3_secret,
            config=Config(s3={"addressing_style": "path"}),
        )

    async def provision(self) -> None:
        import asyncpg

        admin = await asyncpg.connect(self.admin_url)
        try:
            await admin.execute(f'DROP DATABASE IF EXISTS "{self.database}" WITH (FORCE)')
            await admin.execute(f'CREATE DATABASE "{self.database}"')
        finally:
            await admin.close()
        # Makefile db-init: the ORM schema and the IAM catalog.
        from bomesh.db.engine import get_engine, get_session_factory
        from bomesh.db.models import Base
        from bomesh.iam.sync import sync_catalog

        engine = get_engine(self.database_url)
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with get_session_factory(engine)() as session, session.begin():
            await sync_catalog(session)
        await engine.dispose()
        # Makefile qdrant-init itself (one definition of the collection); -o services: they run already.
        await asyncio.to_thread(subprocess.run, [
            "make", "--no-print-directory", "-o", "services", "qdrant-init",
            f"QDRANT_COLLECTION={self.collection}", f"LOCAL_QDRANT_URL={self.qdrant_url}",
        ], cwd=REPO_ROOT, check=True, stdout=subprocess.DEVNULL)
        s3 = self.s3()
        self._empty_bucket(s3)
        s3.create_bucket(Bucket=self.bucket)

    def _empty_bucket(self, s3: Any) -> bool:
        from botocore.exceptions import ClientError

        try:
            s3.head_bucket(Bucket=self.bucket)
        except ClientError:
            return False
        for page in s3.get_paginator("list_objects_v2").paginate(Bucket=self.bucket):
            keys = [{"Key": entry["Key"]} for entry in page.get("Contents", [])]
            if keys:
                s3.delete_objects(Bucket=self.bucket, Delete={"Objects": keys, "Quiet": True})
        return True

    async def teardown(self) -> None:
        import asyncpg

        admin = await asyncpg.connect(self.admin_url)
        try:
            await admin.execute(f'DROP DATABASE IF EXISTS "{self.database}" WITH (FORCE)')
        finally:
            await admin.close()
        async with httpx.AsyncClient(base_url=self.qdrant_url, timeout=30, trust_env=False) as qdrant:
            await qdrant.delete(f"/collections/{self.collection}")
        s3 = self.s3()
        if self._empty_bucket(s3):
            s3.delete_bucket(Bucket=self.bucket)

    # ------------------------------------------------------------ measurements

    async def database_stats(self) -> dict[str, int]:
        import asyncpg

        connection = await asyncpg.connect(self.admin_url)
        try:
            row = await connection.fetchrow(
                "SELECT xact_commit, xact_rollback, tup_returned, tup_fetched, tup_inserted, tup_updated,"
                " tup_deleted, blks_read, blks_hit, temp_bytes, pg_database_size(datname) AS size_bytes"
                " FROM pg_stat_database WHERE datname = $1", self.database,
            )
        finally:
            await connection.close()
        return dict(row) if row else {}

    async def points(self) -> int:
        async with httpx.AsyncClient(base_url=self.qdrant_url, timeout=30, trust_env=False) as qdrant:
            response = await qdrant.post(f"/collections/{self.collection}/points/count", json={"exact": True})
            response.raise_for_status()
            return int(response.json()["result"]["count"])

    def objects(self) -> dict[str, dict[str, int]]:
        """Objects and bytes in the bucket, by what they are (``files/<id>/<kind>``, else the top folder)."""

        kinds: dict[str, dict[str, int]] = defaultdict(lambda: {"count": 0, "bytes": 0})
        for page in self.s3().get_paginator("list_objects_v2").paginate(Bucket=self.bucket):
            for entry in page.get("Contents", []):
                parts = entry["Key"].split("/")
                kind = parts[parts.index("files") + 2] if "files" in parts[:-2] else parts[min(2, len(parts) - 1)]
                kinds[kind]["count"] += 1
                kinds[kind]["bytes"] += entry["Size"]
        return dict(kinds)


def _delta(after: dict[str, Any], before: dict[str, Any]) -> dict[str, Any]:
    keys = set(after) | set(before)
    return {key: after.get(key, 0) - before.get(key, 0) for key in sorted(keys)}


def _objects_delta(after: dict[str, dict[str, int]], before: dict[str, dict[str, int]]) -> dict[str, dict[str, int]]:
    return {
        kind: {"count": after.get(kind, {}).get("count", 0) - before.get(kind, {}).get("count", 0),
               "bytes": after.get(kind, {}).get("bytes", 0) - before.get(kind, {}).get("bytes", 0)}
        for kind in sorted(set(after) | set(before))
    }


# --------------------------------------------------------------------------- processes


@dataclass
class _Sampler:
    """RSS and CPU of the API and the worker (with children) each second; Gotenberg's container every few."""

    pids: dict[str, int]
    gotenberg: str | None = "bomesh-gotenberg-1"
    samples: list[dict[str, Any]] = field(default_factory=list)
    _stop: threading.Event = field(default_factory=threading.Event)

    def start(self) -> None:
        threading.Thread(target=self._processes, name="bench-ps", daemon=True).start()
        if self.gotenberg:
            threading.Thread(target=self._container, name="bench-docker", daemon=True).start()

    def stop(self) -> None:
        self._stop.set()

    def _processes(self) -> None:
        import psutil

        handles = {name: psutil.Process(pid) for name, pid in self.pids.items()}
        for handle in handles.values():
            handle.cpu_percent(None)
        children: dict[int, psutil.Process] = {}
        while not self._stop.wait(1.0):
            sample: dict[str, Any] = {"t": time.time()}
            for name, handle in handles.items():
                try:
                    rss, cpu = handle.memory_info().rss, handle.cpu_percent(None)
                    for child in handle.children(recursive=True):
                        known = children.setdefault(child.pid, child)
                        rss += known.memory_info().rss
                        cpu += known.cpu_percent(None)
                    sample[f"{name}_rss"], sample[f"{name}_cpu"] = rss, cpu
                    sample[f"{name}_threads"] = handle.num_threads()
                except psutil.Error:
                    continue
            self.samples.append(sample)

    def _container(self) -> None:
        units = {"b": 1, "kib": 1024, "mib": 1024**2, "gib": 1024**3, "kb": 1e3, "mb": 1e6, "gb": 1e9}
        while not self._stop.wait(5.0):
            result = subprocess.run(
                ["docker", "stats", "--no-stream", "--format", "{{.CPUPerc}}|{{.MemUsage}}", self.gotenberg],
                capture_output=True, text=True, check=False,
            )
            if result.returncode != 0 or "|" not in result.stdout:
                continue
            cpu, memory = result.stdout.strip().split("|", 1)
            match = re.match(r"([\d.]+)\s*([a-zA-Z]+)", memory.split("/")[0].strip())
            rss = float(match.group(1)) * units.get(match.group(2).casefold(), 1) if match else None
            self.samples.append({"t": time.time(), "gotenberg_cpu": float(cpu.rstrip("%") or 0), "gotenberg_rss": rss})


class _SignIn(httpx.Auth):
    """Bearer token of a password session, signed in again when it expires (runs outlast it)."""

    requires_response_body = True

    def __init__(self, url: str, email: str, password: str) -> None:
        self._url, self._email, self._password = url, email, password
        self._token: str | None = None

    def auth_flow(self, request: httpx.Request) -> Any:
        if self._token is None:
            yield from self._sign_in()
        request.headers["Authorization"] = f"Bearer {self._token}"
        response = yield request
        if response.status_code == 401:
            yield from self._sign_in()
            request.headers["Authorization"] = f"Bearer {self._token}"
            yield request

    def _sign_in(self) -> Any:
        response = yield httpx.Request("POST", self._url, json={
            "credential": {"password": {"email": self._email, "password": self._password}}})
        if response.is_error:
            raise SystemExit(f"sign-in as {self._email}: {response.status_code} {response.text[:300]}")
        self._token = response.json()["accessToken"]


def _start(command: Sequence[str], *, env: dict[str, str], log: Path) -> subprocess.Popen[bytes]:
    handle = log.open("ab")
    return subprocess.Popen(command, cwd=BACKEND_ROOT, env=env, stdout=handle, stderr=subprocess.STDOUT,
                            start_new_session=True)


def _stop(process: subprocess.Popen[bytes] | None, *, grace: float = 40) -> None:
    if process is None or process.poll() is not None:
        return
    process.send_signal(signal.SIGTERM)
    try:
        process.wait(timeout=grace)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


async def _healthy(url: str, process: subprocess.Popen[bytes], *, timeout: float = 120) -> None:
    deadline = time.monotonic() + timeout
    async with httpx.AsyncClient(timeout=5, trust_env=False) as client:
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise SystemExit(f"the scratch API exited ({process.returncode}); see api.log")
            try:
                if (await client.get(url)).status_code < 500:
                    return
            except httpx.HTTPError:
                pass
            await asyncio.sleep(1)
    raise SystemExit(f"the scratch API did not answer {url} within {timeout:.0f}s")


# --------------------------------------------------------------------------- probes file


class _ProbeLog:
    """Reads the worker's probe lines as they are written."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.calls: list[dict[str, Any]] = []
        self.snapshots: list[dict[str, Any]] = []
        self._offset = 0
        self._streak: Counter[str] = Counter()

    def poll(self) -> str | None:
        """Read new lines; the kind that failed :data:`MAX_CONSECUTIVE_FAILURES` times in a row, if any."""

        if not self.path.exists():
            return None
        with self.path.open("rb") as handle:
            handle.seek(self._offset)
            data = handle.read()
        complete = data.rfind(b"\n") + 1
        self._offset += complete
        for line in data[:complete].decode("utf-8").splitlines():
            record = json.loads(line)
            if record["type"] == "counters":
                self.snapshots.append(record)
                continue
            self.calls.append(record)
            self._streak[record["kind"]] = self._streak[record["kind"]] + 1 if record.get("error") else 0
        return next((kind for kind, streak in self._streak.items() if streak >= MAX_CONSECUTIVE_FAILURES), None)

    def counters_at(self, moment: float) -> dict[str, float]:
        before = [snapshot for snapshot in self.snapshots if snapshot["t"] <= moment]
        return before[-1]["counters"] if before else {}

    def last_failures(self, kind: str, count: int = 3) -> list[str]:
        return [call["error"] for call in self.calls if call["kind"] == kind and call.get("error")][-count:]


# --------------------------------------------------------------------------- one pass


async def _process(
    api: httpx.AsyncClient, workspace: str, items: list[str], *, scratch: Scratch, probes: _ProbeLog,
    sampler: _Sampler, label: str, poll_seconds: float, timeout: float, openrouter: bool,
) -> dict[str, Any]:
    """One ingestion run over ``items``, measured from its creation to its end.

    A model kind failing :data:`MAX_CONSECUTIVE_FAILURES` times in a row, or the
    timeout, cancels the run; what it did until then is still measured
    (``stopped`` says why).
    """

    before = {"database": await scratch.database_stats(), "points": await scratch.points(),
              "objects": scratch.objects(), "key": await _key_usage() if openrouter else None}
    probes.poll()
    started = time.time()
    counters_before = probes.counters_at(started)
    response = await api.post(f"/{workspace}/ingestionRuns", json={"selector": {"items": items}})
    if response.is_error:
        raise SystemExit(f"CreateIngestionRun ({label}): {response.status_code} {response.text[:500]}")
    run = response.json()
    print(f"[{label}] run {run['name']}: {len(items)} items selected")
    shown = stopped = None
    cancelled = False
    while True:
        run = await _ok(api.get(f"/{run['name']}"))
        counts = run.get("counts", {})
        progress = ", ".join(f"{key.removesuffix('Count')} {value}" for key, value in counts.items() if value)
        if progress != shown:
            print(f"  [{time.time() - started:7.1f}s] {run['state']}: {progress}", flush=True)
            shown = progress
        if run["state"] in _TERMINAL:
            break
        if stopped is None and (failing := probes.poll()):
            stopped = (f"{failing} model calls failed {MAX_CONSECUTIVE_FAILURES} times in a row "
                       f"({probes.last_failures(failing)}); the run was stopped, no model was switched")
        elif stopped is None and time.time() - started > timeout:
            stopped = f"the run did not finish within {timeout:.0f}s; it was stopped"
        if stopped is not None and not cancelled:
            print(f"[{label}] {stopped}")
            await api.post(f"/{run['name']}:cancel", json={})
            cancelled = True
        await asyncio.sleep(poll_seconds)
    await asyncio.sleep(SNAPSHOT_SECONDS * 2)  # the worker's last counter snapshot
    probes.poll()
    ended = time.time()
    tasks = await _tasks(api, run["name"])
    after = {"database": await scratch.database_stats(), "points": await scratch.points(),
             "objects": scratch.objects(), "key": await _key_usage() if openrouter else None}
    return {
        "label": label,
        "run": run,
        "stopped": stopped,
        "tasks": tasks,
        "items": await _item_states(api, [*items, *(task["item"] for task in tasks)]),
        "window": [started, ended],
        "calls": [call for call in probes.calls if started <= call["t"] <= ended],
        "counters": _delta(probes.counters_at(ended), counters_before),
        "resources": [sample for sample in sampler.samples if started <= sample["t"] <= ended],
        "database": _delta(after["database"], before["database"]),
        "database_size_bytes": after["database"].get("size_bytes"),
        "points": after["points"],
        "points_added": after["points"] - before["points"],
        "objects": after["objects"],
        "objects_added": _objects_delta(after["objects"], before["objects"]),
        # The key's spend over the pass (anything else using the same key counts too).
        "key_spend_usd": (after["key"]["usage"] - before["key"]["usage"]
                          if before["key"] and after["key"] and before["key"].get("usage") is not None
                          and after["key"].get("usage") is not None else None),
    }


async def _key_usage() -> dict[str, Any] | None:
    """The OpenRouter key's spend and limit (``GET /key``); ``None`` when it cannot be read."""

    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        return None
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.get(OPENROUTER_KEY_URL, headers={"Authorization": f"Bearer {key}"})
            response.raise_for_status()
            data = response.json()["data"]
    except (httpx.HTTPError, KeyError, ValueError):
        return None
    return {"usage": data.get("usage"), "limit": data.get("limit"), "limit_remaining": data.get("limit_remaining")}


async def _item_states(api: httpx.AsyncClient, items: Iterable[str]) -> dict[str, dict[str, Any]]:
    """What the API says of each item now: file, size and processing outcome."""

    states = {}
    for item in dict.fromkeys(items):
        response = await api.get(f"/{item}")
        document = response.json().get("document", {}) if response.is_success else {}
        states[item] = {"status": response.status_code, **{
            key: document.get(key) for key in ("fileName", "mimeType", "sizeBytes", "indexingState", "indexingError")}}
    return states


def _documents(uploads: list[dict[str, Any]], passes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One row per document: the uploaded files and the members their archives added.

    States are the first pass's outcome (what the format table reports).
    """

    rows = {row["item"]: dict(row) for row in uploads if "item" in row}
    by_item: dict[str, dict[str, Any]] = {}
    for measured in passes:
        for task in measured["tasks"]:
            by_item.setdefault(task["item"], {})[measured["label"]] = _task_timing(task)
    for item in by_item:
        rows.setdefault(item, {"item": item, "archive_member": True})
    states = passes[0]["items"]
    documents = [dict(row) for row in uploads if "item" not in row]  # rejected at upload
    for item, row in rows.items():
        state = states.get(item, {})
        name = row.get("file") or state.get("fileName") or item
        row.update(
            file=name,
            extension=row.get("extension") or (Path(name).suffix.casefold() or "(none)"),
            size_bytes=row.get("size_bytes") or int(state.get("sizeBytes") or 0),
            mime_type=row.get("mime_type") or state.get("mimeType"),
            indexing_state=state.get("indexingState"),
            indexing_error=state.get("indexingError"),
            passes=by_item.get(item, {}),
        )
        documents.append(row)
    return documents


# --------------------------------------------------------------------------- summary


def _stats(values: Sequence[float]) -> dict[str, float | None]:
    return {"n": len(values), "total": round(sum(values), 2) if values else 0.0, "mean": mean(values),
            "p50": percentile(values, 50), "p95": percentile(values, 95), "max": max(values, default=None)}


def _price(call: dict[str, Any], prices: dict[str, dict[str, float]]) -> float | None:
    price = prices.get(call.get("model") or "")
    if not price or call.get("error"):
        return None
    cached = call.get("cached_tokens", 0) or 0
    uncached = max((call.get("input_tokens", 0) or 0) - cached, 0)
    return (uncached * price.get("prompt", 0) + cached * price.get("input_cache_read", price.get("prompt", 0))
            + (call.get("output_tokens", 0) or 0) * price.get("completion", 0))


def _call_summary(calls: list[dict[str, Any]], prices: dict[str, dict[str, float]]) -> dict[str, Any]:
    kinds: dict[str, Any] = {}
    for kind in sorted({call["kind"] for call in calls}):
        group = [call for call in calls if call["kind"] == kind]
        ok = [call for call in group if not call.get("error")]
        input_tokens = sum(call.get("input_tokens", 0) or 0 for call in ok)
        cached = sum(call.get("cached_tokens", 0) or 0 for call in ok)
        reported = [call["cost"] for call in ok if call.get("cost") is not None]
        priced = [cost for call in ok if (cost := _price(call, prices)) is not None]
        kinds[kind] = {
            "models": sorted({call.get("model") or "?" for call in group}),
            "calls": len(group),
            "errors": dict(Counter(call["error"] for call in group if call.get("error"))),
            "input_tokens": input_tokens,
            "cached_tokens": cached,
            "cache_hit_ratio": cached / input_tokens if input_tokens else None,
            "output_tokens": sum(call.get("output_tokens", 0) or 0 for call in ok),
            "reasoning_tokens": sum(call.get("reasoning_tokens", 0) or 0 for call in ok),
            "finish_reasons": dict(Counter(call["finish_reason"] for call in ok if call.get("finish_reason"))),
            "inputs": sum(call.get("inputs", 0) or 0 for call in ok),
            "seconds": _stats([call["seconds"] for call in group]),
            "cost_reported_usd": round(sum(reported), 6) if reported else None,
            "cost_reported_calls": len(reported),
            "cost_priced_usd": round(sum(priced), 6) if priced else None,
        }
    return kinds


def _resource_summary(samples: list[dict[str, Any]]) -> dict[str, Any]:
    summary: dict[str, Any] = {}
    for name in ("api", "worker", "gotenberg"):
        rss = [sample[f"{name}_rss"] for sample in samples if sample.get(f"{name}_rss") is not None]
        cpu = [sample[f"{name}_cpu"] for sample in samples if sample.get(f"{name}_cpu") is not None]
        if rss:
            summary[name] = {"peak_rss_mb": max(rss) / 2**20, "mean_rss_mb": mean(rss) / 2**20,
                             "mean_cpu_percent": mean(cpu), "p95_cpu_percent": percentile(cpu, 95),
                             "peak_cpu_percent": max(cpu, default=None)}
    threads = [sample["worker_threads"] for sample in samples if "worker_threads" in sample]
    if threads and "worker" in summary:
        summary["worker"]["peak_threads"] = max(threads)
    return summary


def _pass_summary(measured: dict[str, Any], documents: list[dict[str, Any]], prices: dict[str, dict[str, float]]) -> dict[str, Any]:
    label, run = measured["label"], measured["run"]
    timings = [row["passes"][label] for row in documents if label in row.get("passes", {})]
    processed = [timing for timing in timings if timing["task_seconds"] is not None]
    created, ended = run.get("createTime"), run.get("endTime")
    run_seconds = (datetime.fromisoformat(ended) - datetime.fromisoformat(created)).total_seconds() if created and ended else None
    busy = sum(timing["task_seconds"] for timing in processed)
    phases = {
        phase: _stats(values) | {"share": sum(values) / busy if busy else None}
        for phase in PHASES
        if (values := [timing["phases"][phase] for timing in processed if phase in timing["phases"]])
    }
    calls = _call_summary(measured["calls"], prices)
    counters = measured["counters"]
    return {
        "run": run["name"],
        "state": run["state"],
        "counts": run.get("counts"),
        "tasks": len(timings),
        "task_states": dict(Counter(timing["task_state"] for timing in timings)),
        "error_classes": dict(Counter(timing["error_class"] for timing in timings if timing.get("error_class"))),
        "run_seconds": run_seconds,
        "documents_per_hour": 3600 * len(processed) / run_seconds if run_seconds else None,
        "parallelism": busy / run_seconds if run_seconds else None,
        "first_task_wait_seconds": min((t["queue_seconds"] for t in processed if t.get("queue_seconds") is not None), default=None),
        "task_seconds": _stats([timing["task_seconds"] for timing in processed]),
        "queue_seconds": _stats([t["queue_seconds"] for t in processed if t.get("queue_seconds") is not None]),
        "phases": phases,
        "calls": calls,
        "cost_usd": _cost(calls),
        "sql": {key.removeprefix("sql."): value for key, value in counters.items() if key.startswith("sql.")},
        "storage_ops": {key.removeprefix("s3."): value for key, value in counters.items() if key.startswith("s3.")},
        "http": _http(counters),
        "database": measured["database"],
        "database_size_bytes": measured["database_size_bytes"],
        "points_total": measured["points"],
        "points_added": measured["points_added"],
        "objects_total": measured["objects"],
        "objects_added": measured["objects_added"],
        "resources": _resource_summary(measured["resources"]),
        "key_spend_usd": measured.get("key_spend_usd"),
    }


def _cost(calls: dict[str, Any]) -> dict[str, Any]:
    """Totals only when every kind that made calls has a cost; ``unpriced`` names the others."""

    def total(key: str) -> float | None:
        values = [kind[key] for kind in calls.values() if kind["calls"] > sum(kind["errors"].values())]
        return None if not values or None in values else round(sum(values), 6)

    unpriced = sorted(name for name, kind in calls.items()
                      if kind["cost_reported_usd"] is None and kind["cost_priced_usd"] is None
                      and kind["calls"] > sum(kind["errors"].values()))
    return {"reported": total("cost_reported_usd"), "priced": total("cost_priced_usd"), "unpriced": unpriced}


def _http(counters: dict[str, float]) -> dict[str, dict[str, float]]:
    hosts: dict[str, dict[str, float]] = defaultdict(dict)
    for key, value in counters.items():
        if key.startswith("http."):
            host, metric = key.removeprefix("http.").rsplit(".", 1)
            hosts[host][metric] = round(value, 2)
    return dict(hosts)


def _formats(documents: list[dict[str, Any]], label: str) -> dict[str, Any]:
    formats: dict[str, Any] = {}
    for extension in sorted({row["extension"] for row in documents}):
        group = [row for row in documents if row["extension"] == extension]
        timings = [row["passes"][label] for row in group if label in row.get("passes", {})]
        seconds = [timing["task_seconds"] for timing in timings if timing["task_seconds"] is not None]
        reasons = Counter(
            f"{timing.get('error_class') or timing['task_state']}: {(timing.get('error') or '')[:160]}"
            for timing in timings if timing["task_state"] != "SUCCEEDED"
        )
        reasons.update(f"upload: {row['error'][:160]}" for row in group if row.get("error") and "item" not in row)
        reasons.update(
            f"not selected ({row.get('indexing_state')}): {(row.get('indexing_error') or '')[:160]}"
            for row in group if "item" in row and label not in row.get("passes", {})
        )
        formats[extension] = {
            "files": len(group),
            "archive_members": sum(bool(row.get("archive_member")) for row in group),
            "megabytes": sum(row.get("size_bytes") or 0 for row in group) / 1e6,
            "upload_rejected": sum(1 for row in group if "item" not in row),
            "unsupported": sum(1 for row in group if row.get("indexing_state") == "UNSUPPORTED"),
            "not_selected": sum(1 for row in group if "item" in row and label not in row.get("passes", {})),
            "succeeded": sum(timing["task_state"] == "SUCCEEDED" for timing in timings),
            "failed": sum(timing["task_state"] == "FAILED" for timing in timings),
            "other": sum(timing["task_state"] not in {"SUCCEEDED", "FAILED"} for timing in timings),
            "task_seconds": _stats(seconds),
            "reasons": dict(reasons.most_common()),
        }
    return formats


async def _openrouter_prices(models: Iterable[str]) -> dict[str, Any]:
    """USD per token for ``models`` from OpenRouter's public model list (the source the cost estimate cites)."""

    wanted = set(models)
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.get(OPENROUTER_MODELS_URL)
            response.raise_for_status()
            listing = response.json()["data"]
            embeddings = await client.get(OPENROUTER_MODELS_URL, params={"output_modalities": "embeddings"})
            if embeddings.is_success:
                listing += embeddings.json().get("data", [])
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        return {"source": OPENROUTER_MODELS_URL, "error": type(exc).__name__, "prices": {}}
    prices = {
        entry["id"]: {key: float(value) for key, value in (entry.get("pricing") or {}).items()
                      if key in {"prompt", "completion", "input_cache_read", "input_cache_write"} and value not in (None, "")}
        for entry in listing if entry.get("id") in wanted
    }
    return {"source": OPENROUTER_MODELS_URL, "fetched": datetime.now(UTC).isoformat(timespec="seconds"), "prices": prices}


def _extrapolate(sample: dict[str, Any], documents: list[dict[str, Any]], first: dict[str, Any]) -> dict[str, Any]:
    """Corpus time and cost from per-format (PDF: per-stratum) means of the first pass.

    Mean task seconds per format, weighted by the corpus's file counts (PDF strata
    by the probed shares), divided by the parallelism the run achieved; cost per
    document from the run's model cost divided over the processed documents.
    """

    label = "first"
    uploaded = [row for row in documents if not row.get("archive_member")]
    paths = {Path(entry["path"]).name.casefold(): entry for entry in sample["files"]}

    def task_seconds(rows: Iterable[dict[str, Any]]) -> float | None:
        values = [row["passes"][label]["task_seconds"] for row in rows
                  if label in row.get("passes", {}) and row["passes"][label]["task_seconds"] is not None]
        return mean(values)

    # An archive's time includes its members' tasks.
    members = [row for row in documents if row.get("archive_member")]
    per_file: dict[str, float] = {}
    for extension in sample["corpus_counts"]:
        rows = [row for row in uploaded if row["extension"] == extension]
        if extension == ".pdf":
            seconds = 0.0
            for stratum, share in sample["pdf_strata_share"].items():
                stratum_rows = [row for row in rows if paths.get(row["file"].casefold(), {}).get("stratum") == stratum]
                seconds += share * (task_seconds(stratum_rows) or task_seconds(rows) or 0.0)
            per_file[extension] = seconds
        elif extension == ".zip":
            own = task_seconds(rows) or 0.0
            per_file[extension] = own + (sum(task_seconds([row]) or 0.0 for row in members) / len(rows) if rows else 0.0)
        else:
            per_file[extension] = task_seconds(rows) or 0.0
    busy = sum(per_file[extension] * count for extension, count in sample["corpus_counts"].items())
    files = sum(sample["corpus_counts"].values())
    parallelism = first["parallelism"] or 1.0
    processed = sum(1 for row in documents if label in row.get("passes", {}))
    cost = first["cost_usd"]["reported"] if first["cost_usd"]["reported"] is not None else first["cost_usd"]["priced"]
    per_thousand = 1000 * cost / processed if cost is not None and processed else None
    return {
        "corpus_files": files,
        "corpus_counts": sample["corpus_counts"],
        "mean_task_seconds_by_format": {key: round(value, 2) for key, value in per_file.items()},
        "busy_hours": busy / 3600,
        "parallelism": parallelism,
        "wall_hours": busy / parallelism / 3600,
        "wall_hours_naive": files / first["documents_per_hour"] if first["documents_per_hour"] else None,
        "cost_per_1000_documents_usd": per_thousand,
        "cost_corpus_usd": per_thousand * files / 1000 if per_thousand is not None else None,
    }


_LOG_LINE = re.compile(r"^\S+ \S+ (WARNING|ERROR|CRITICAL) (\S+) (.*)$")
_LOG_MASK = re.compile(r"[0-9a-f]{8}-[0-9a-f-]{27}|\d+(\.\d+)?")


def _log_findings(path: Path, top: int = 20) -> list[tuple[str, str, int]]:
    """The worker's most frequent warning and error messages, ids and numbers masked."""

    if not path.exists():
        return []
    found: Counter[tuple[str, str]] = Counter()
    for line in path.read_text("utf-8", errors="replace").splitlines():
        if match := _LOG_LINE.match(line):
            message = _LOG_MASK.sub("#", match.group(3))[:200]
            found[(match.group(1), f"{match.group(2)}: {message}")] += 1
    return [(level, message, count) for (level, message), count in found.most_common(top)]


def _number(value: Any, digits: int = 1) -> str:
    return "—" if value is None else f"{value:,.{digits}f}"


def _render(summary: dict[str, Any]) -> list[str]:
    first, second = summary["passes"]["first"], summary["passes"].get("second")
    lines = [f"# Ingestion benchmark {summary['suite']} ({summary['started']})", "",
             f"{summary['sample']['files']} sampled files ({summary['sample']['megabytes']:.1f} MB) of "
             f"`{summary['sample']['corpus']}`, seed {summary['sample']['seed']}; scratch `{summary['scratch']}`; "
             f"models {', '.join(f'{k} `{v}`' for k, v in summary['models'].items())}; worker settings "
             f"{', '.join(f'{k}={v}' for k, v in summary['worker_settings'].items())}; "
             f"{summary['machine']['cpus']} CPUs, {summary['machine']['memory_gb']:.0f} GB, {summary['machine']['system']}.", "",
             f"Upload: {summary['upload']['files']} files in {summary['upload']['seconds']:.0f}s "
             f"({summary['upload']['rejected']} rejected).", "", "## Throughput", ""]
    if profile := summary.get("llm_profile"):
        lines[-2:-2] = [f"LLM profile `{profile['file']}`: model calls through `{profile['endpoint']}` "
                        f"({', '.join(f'{k}={v}' for k, v in profile['models'].items())}); costs are blank "
                        "where neither the provider nor OpenRouter's price list names the model.", ""]
    passes = [("first", first)] + ([("second (process again)", second)] if second else [])
    lines += markdown_table(
        ["Pass", "State", "Tasks", "Run s", "Docs/hour", "Parallelism", "First wait s", "Task p50 s", "Task p95 s",
         "Task max s", "Cost USD (reported)", "Cost USD (priced)", "Key spend USD"],
        [[name, p["state"], str(p["tasks"]), _number(p["run_seconds"]), _number(p["documents_per_hour"]),
          _number(p["parallelism"], 2), _number(p["first_task_wait_seconds"]), _number(p["task_seconds"]["p50"]),
          _number(p["task_seconds"]["p95"]), _number(p["task_seconds"]["max"]),
          _number(p["cost_usd"]["reported"], 4), _number(p["cost_usd"]["priced"], 4),
          _number(p["key_spend_usd"], 4)] for name, p in passes],
    )
    for name, reason in summary.get("stopped", {}).items():
        lines += [f"**The {name} pass was stopped:** {reason}", ""]
    for name, p in passes:
        lines += [f"## Phases — {name}", ""]
        lines += markdown_table(
            ["Phase", "Docs", "Total s", "Mean s", "p50 s", "p95 s", "Max s", "Share"],
            [[phase, str(v["n"]), _number(v["total"]), _number(v["mean"], 2), _number(v["p50"], 2),
              _number(v["p95"], 2), _number(v["max"], 1), "—" if v["share"] is None else f"{100 * v['share']:.0f}%"]
             for phase, v in p["phases"].items()],
        )
        lines += [f"## Model calls — {name}", ""]
        lines += markdown_table(
            ["Kind", "Model", "Calls", "Errors", "Input tok", "Cached tok", "Cache hit", "Output tok", "Reasoning tok",
             "Call s p50", "Call s p95", "Call s total", "Cost reported", "Cost priced"],
            [[kind, ", ".join(v["models"]), str(v["calls"]), str(sum(v["errors"].values())), f"{v['input_tokens']:,}",
              f"{v['cached_tokens']:,}", "—" if v["cache_hit_ratio"] is None else f"{100 * v['cache_hit_ratio']:.1f}%",
              f"{v['output_tokens']:,}", f"{v['reasoning_tokens']:,}", _number(v["seconds"]["p50"], 2),
              _number(v["seconds"]["p95"], 2), _number(v["seconds"]["total"], 0), _number(v["cost_reported_usd"], 4),
              _number(v["cost_priced_usd"], 4)] for kind, v in p["calls"].items()],
        )
        errors = {kind: v["errors"] for kind, v in p["calls"].items() if v["errors"]}
        if errors:
            lines += [f"Call errors: `{json.dumps(errors)}`", ""]
        finishes = {kind: v["finish_reasons"] for kind, v in p["calls"].items() if v["finish_reasons"]}
        if finishes:
            lines += [f"Finish reasons: `{json.dumps(finishes)}`", ""]
    lines += ["## Formats — first pass", ""]
    lines += markdown_table(
        ["Ext", "Files", "Archive members", "MB", "Upload rejected", "Unsupported", "Not selected", "Succeeded",
         "Failed", "Other", "Task p50 s", "Task p95 s", "Task max s"],
        [[ext, str(v["files"]), str(v["archive_members"]), _number(v["megabytes"], 1), str(v["upload_rejected"]),
          str(v["unsupported"]), str(v["not_selected"]), str(v["succeeded"]), str(v["failed"]), str(v["other"]),
          _number(v["task_seconds"]["p50"]), _number(v["task_seconds"]["p95"]), _number(v["task_seconds"]["max"])]
         for ext, v in summary["formats"].items()],
    )
    reasons = [(ext, reason, count) for ext, v in summary["formats"].items() for reason, count in v["reasons"].items()]
    if reasons:
        lines += ["Failure and unsupported reasons:", ""]
        lines += markdown_table(["Ext", "Count", "Reason"], [[ext, str(count), reason.replace("|", "\\|")] for ext, reason, count in reasons])
    if summary.get("pdf_strata"):
        lines += ["## PDF strata — first pass", ""]
        lines += markdown_table(
            ["Stratum", "Files", "Corpus share", "Succeeded", "Task p50 s", "Task p95 s", "Pages p50"],
            [[name, str(v["files"]), f"{100 * v['corpus_share']:.0f}%", str(v["succeeded"]), _number(v["task_seconds"]["p50"]),
              _number(v["task_seconds"]["p95"]), _number(v["pages_p50"], 0)] for name, v in summary["pdf_strata"].items()],
        )
    lines += ["## Resources", ""]
    lines += markdown_table(
        ["Pass", "Process", "Peak RSS MB", "Mean RSS MB", "Mean CPU %", "p95 CPU %", "Peak CPU %"],
        [[name, process, _number(r["peak_rss_mb"], 0), _number(r["mean_rss_mb"], 0), _number(r["mean_cpu_percent"], 0),
          _number(r["p95_cpu_percent"], 0), _number(r["peak_cpu_percent"], 0)]
         for name, p in passes for process, r in p["resources"].items()],
    )
    lines += markdown_table(
        ["Pass", "SQL statements (worker)", "Commits", "Rows inserted", "Rows updated", "Rows deleted", "Rows read",
         "DB size MB", "Qdrant points added", "Qdrant points", "Objects added", "MB added"],
        [[name, f"{sum(v for k, v in p['sql'].items() if k != 'executemany'):,.0f} ({', '.join(f'{k} {v:,.0f}' for k, v in sorted(p['sql'].items(), key=lambda i: -i[1])[:5])})",
          f"{p['database'].get('xact_commit', 0):,}", f"{p['database'].get('tup_inserted', 0):,}",
          f"{p['database'].get('tup_updated', 0):,}", f"{p['database'].get('tup_deleted', 0):,}",
          f"{p['database'].get('tup_returned', 0) + p['database'].get('tup_fetched', 0):,}",
          _number((p["database_size_bytes"] or 0) / 1e6, 0), f"{p['points_added']:,}", f"{p['points_total']:,}",
          f"{sum(v['count'] for v in p['objects_added'].values()):,}",
          _number(sum(v["bytes"] for v in p["objects_added"].values()) / 1e6, 1)] for name, p in passes],
    )
    lines += ["Objects stored after the first pass (count / MB): " + ", ".join(
        f"{kind} {v['count']} / {v['bytes'] / 1e6:.1f}" for kind, v in first["objects_total"].items()), ""]
    lines += ["Storage operations (worker), first pass: " + ", ".join(
        f"{k} {v:,.0f}" for k, v in sorted(first["storage_ops"].items())), ""]
    lines += ["HTTP by host (worker), first pass: " + ", ".join(
        f"{host} {v.get('calls', 0):,.0f} calls / {v.get('seconds', 0):,.0f}s" for host, v in first["http"].items()), ""]
    if second:
        reuse = summary["reuse"]
        lines += ["## Reuse (second pass vs first)", ""]
        lines += markdown_table(
            ["Measure", "First", "Second", "Avoided"],
            [[name, _number(a, 0), _number(b, 0), "—" if not a else f"{100 * (1 - b / a):.0f}%"] for name, (a, b) in reuse.items()],
        )

    extrapolation = summary["extrapolation"]
    if summary.get("log_findings"):
        lines += ["## Worker warnings and errors (both passes)", ""]
        lines += markdown_table(["Count", "Level", "Message (numbers and ids masked)"],
                                [[str(count), level, message.replace("|", "\\|")]
                                 for level, message, count in summary["log_findings"]])

    lines += ["## Extrapolation to the corpus", "",
              f"{extrapolation['corpus_files']:,} unique files in the crawl records "
              f"({', '.join(f'{k} {v:,}' for k, v in extrapolation['corpus_counts'].items())}). "
              f"Format-weighted: {_number(extrapolation['busy_hours'])} task-hours ÷ parallelism "
              f"{_number(extrapolation['parallelism'], 2)} = **{_number(extrapolation['wall_hours'])} h** wall "
              f"(naive docs/hour: {_number(extrapolation['wall_hours_naive'])} h). "
              f"Model cost: **${_number(extrapolation['cost_per_1000_documents_usd'], 2)} per 1000 documents**, "
              f"**${_number(extrapolation['cost_corpus_usd'], 0)}** for the corpus.", "",
              (f"Unpriced call kinds (first pass): {', '.join(first['cost_usd']['unpriced'])} — no corpus cost.\n\n"
                 if first["cost_usd"].get("unpriced") else "")
              + f"Prices: {summary['prices']['source']} (fetched {summary['prices'].get('fetched', '—')}): "
              + ", ".join(f"`{model}` " + " ".join(f"{k} ${v * 1e6:.3f}/M" for k, v in p.items())
                          for model, p in summary["prices"]["prices"].items()), ""]
    return lines


def _reuse(first: dict[str, Any], second: dict[str, Any]) -> dict[str, tuple[float, float]]:
    def calls(p: dict[str, Any], kind: str, key: str = "calls") -> float:
        return p["calls"].get(kind, {}).get(key, 0) or 0

    rows = {"run seconds": (first["run_seconds"] or 0, second["run_seconds"] or 0),
            "task seconds (sum)": (first["task_seconds"]["total"], second["task_seconds"]["total"])}
    for kind in sorted(set(first["calls"]) | set(second["calls"])):
        rows[f"{kind} calls"] = (calls(first, kind), calls(second, kind))
        rows[f"{kind} input tokens"] = (calls(first, kind, "input_tokens"), calls(second, kind, "input_tokens"))
    for phase in PHASES:
        if phase in first["phases"] or phase in second["phases"]:
            rows[f"{phase} seconds (sum)"] = (first["phases"].get(phase, {}).get("total", 0),
                                              second["phases"].get(phase, {}).get("total", 0))
    rows["Qdrant points added"] = (first["points_added"], second["points_added"])
    rows["objects added"] = (sum(v["count"] for v in first["objects_added"].values()),
                             sum(v["count"] for v in second["objects_added"].values()))
    rows["SQL statements"] = (sum(v for k, v in first["sql"].items() if k != "executemany"),
                              sum(v for k, v in second["sql"].items() if k != "executemany"))
    return rows


# --------------------------------------------------------------------------- run


def _load_sample(suite: str, limit: int | None) -> dict[str, Any]:
    path = SUITES_ROOT / suite / "sample.json"
    if not path.exists():
        raise SystemExit(f"{path} does not exist: run `python -m eval.bench_ingest sample` first")
    sample = json.loads(path.read_text("utf-8"))
    if limit:
        files = sample["files"]
        step = max(len(files) // limit, 1)
        sample["files"] = files[::step][:limit]
    return sample


def _sample_files(sample: dict[str, Any]) -> list[Path]:
    root = Path(sample["corpus"]).expanduser()
    paths = []
    for entry in sample["files"]:
        path = root / entry["path"]
        if not path.is_file():
            raise SystemExit(f"{path} is missing from the corpus")
        if hashlib.sha256(path.read_bytes()).hexdigest() != entry["sha256"]:
            raise SystemExit(f"{path} changed since the sample was drawn (sha256)")
        paths.append(path)
    return paths


def _save(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1, default=str) + "\n", "utf-8")


async def _run(args: argparse.Namespace) -> None:
    """Provision, measure (each pass saved as it ends), report, tear down."""

    sample = _load_sample(args.suite, args.limit)
    files = _sample_files(sample)
    scratch = Scratch.from_environment(args.scratch)
    profile: LlmProfile | None = load_llm_profile(args.llm_profile) if args.llm_profile else None
    # OpenRouter's credit check only when OpenRouter serves the model calls.
    on_openrouter = profile is None or profile.openrouter
    key = await _key_usage() if on_openrouter else None
    if key and key.get("limit_remaining") is not None and key["limit_remaining"] < args.min_credit:
        raise SystemExit(
            f"the OpenRouter key has ${key['limit_remaining']:.2f} left of its ${key['limit']} limit; "
            f"a run needs about ${args.min_credit:.2f} (--min-credit)"
        )
    started = datetime.now()
    directory = RUNS_ROOT / args.suite / f"{started:%Y%m%d-%H%M%S}"
    directory.mkdir(parents=True, exist_ok=True)
    # The profile reaches only the scratch API and worker, never this process or the .env.
    env = {**os.environ, **scratch.environment(args.port), **(profile.environment if profile else {}),
           "PYTHONUNBUFFERED": "1"}
    os.environ.update(scratch.environment(args.port))  # this process's own ORM calls (schema)
    meta: dict[str, Any] = {
        "suite": args.suite,
        "limit": args.limit,
        "started": f"{started:%Y-%m-%d %H:%M}",
        "scratch": scratch.name,
        "api_url": f"http://127.0.0.1:{args.port}",
        "machine": {"cpus": os.cpu_count(), "memory_gb": _memory_gb(), "system": platform.platform()},
        "models": {"classification/contextualization": env.get("BOMESH_CONTEXTUALIZATION_MODEL"),
                   "embedding": env.get("EMBEDDING_MODEL"), "vision": env.get("BOMESH_DOCLING_MODEL")},
        "llm_profile": profile.record() if profile else None,
        "worker_settings": {name: env.get(name, "default") for name in (
            "BOMESH_INGESTION_MAX_CONCURRENT_DOCUMENTS", "BOMESH_INGESTION_RUN_PARALLELISM",
            "BOMESH_INGESTION_BATCH_MAX_ITEMS", "BOMESH_CONTEXTUALIZATION_ENABLED")},
        "key_at_start": key,
    }
    print(f"scratch {scratch.name}: database, Qdrant collection, bucket {scratch.bucket}; results {directory}")
    api_process = worker_process = None
    sampler: _Sampler | None = None
    try:
        provisioned = time.perf_counter()
        await scratch.provision()
        seeded = time.perf_counter()
        subprocess.run([sys.executable, "script/seed.py"], cwd=BACKEND_ROOT, env=env, check=True,
                       stdout=(directory / "seed.log").open("wb"), stderr=subprocess.STDOUT)
        meta["setup"] = {"provision_seconds": seeded - provisioned, "seed_seconds": time.perf_counter() - seeded}
        print(f"provisioned in {meta['setup']['provision_seconds']:.0f}s, seeded in {meta['setup']['seed_seconds']:.0f}s")

        probes_path = directory / "probes.jsonl"
        api_process = _start([sys.executable, "-c", "import asyncio, main; asyncio.run(main.main(with_worker=False))"],
                             env=env, log=directory / "api.log")
        worker_process = _start([sys.executable, "-m", "eval.bench_ingest", "worker"],
                                env={**env, PROBES_ENV: str(probes_path)}, log=directory / "worker.log")
        await _healthy(f"{meta['api_url']}/health", api_process)
        sampler = _Sampler({"api": api_process.pid, "worker": worker_process.pid})
        sampler.start()
        probes = _ProbeLog(probes_path)

        auth = _SignIn(f"{meta['api_url']}/api/v1/sessions", sample["user"], args.password)
        async with httpx.AsyncClient(base_url=f"{meta['api_url']}/api/v1", timeout=300, trust_env=False, auth=auth) as api, \
                httpx.AsyncClient(timeout=300, trust_env=False) as raw:
            workspace = await _workspace(api, sample["workspace"])
            collection = await _ok(api.post(f"/{workspace}/items", json={
                "itemKind": "COLLECTION", "displayName": f"Ingestion benchmark {started:%Y-%m-%d %H:%M}"}))
            uploading = time.perf_counter()
            gate = asyncio.Semaphore(args.upload_concurrency)

            async def upload(path: Path) -> dict[str, Any]:
                async with gate:
                    return await _upload(api, raw, workspace, collection["name"], path)

            uploads = list(await asyncio.gather(*(upload(path) for path in files)))
            meta["upload"] = {"files": len(uploads), "seconds": time.perf_counter() - uploading,
                              "megabytes": sum(path.stat().st_size for path in files) / 1e6,
                              "rejected": sum(1 for row in uploads if row.get("content_state") != "AVAILABLE")}
            _save(directory / "run.json", meta)
            _save(directory / "uploads.json", uploads)
            items = [row["item"] for row in uploads if row.get("content_state") == "AVAILABLE"]
            if not items:
                raise SystemExit("no file uploaded")

            first = await _process(api, workspace, items, scratch=scratch, probes=probes, sampler=sampler,
                                   label="first", poll_seconds=args.poll_seconds, timeout=args.timeout,
                                   openrouter=on_openrouter)
            _save(directory / "pass-first.json", first)
            if not args.no_reuse_pass and first["stopped"] is None:
                # "Process again" on every document the first run processed; archives
                # (expanded at upload, their members are documents of their own) had no task.
                tasked = {task["item"] for task in first["tasks"]}
                again = [item for item, state in first["items"].items()
                         if item in tasked and state.get("indexingState") in {"SUCCEEDED", "FAILED", "OUTDATED"}]
                second = await _process(api, workspace, again, scratch=scratch, probes=probes, sampler=sampler,
                                        label="second", poll_seconds=args.poll_seconds, timeout=args.timeout,
                                        openrouter=on_openrouter)
                _save(directory / "pass-second.json", second)
    finally:
        if sampler is not None:
            sampler.stop()
        _stop(worker_process)
        _stop(api_process)
        if args.keep:
            print(f"kept scratch {scratch.name}; remove it with: uv run python -m eval.bench_ingest teardown --scratch {scratch.name}")
        else:
            await scratch.teardown()
            print(f"removed scratch database, collection and bucket {scratch.name}")
        if (directory / "pass-first.json").exists():
            await _report(directory)


async def _report(directory: Path) -> None:
    """``summary.md``/``summary.json``/``documents.jsonl`` from what a run saved."""

    meta = json.loads((directory / "run.json").read_text("utf-8"))
    uploads = json.loads((directory / "uploads.json").read_text("utf-8"))
    passes = [json.loads(path.read_text("utf-8"))
              for name in ("first", "second") if (path := directory / f"pass-{name}.json").exists()]
    sample = _load_sample(meta["suite"], meta.get("limit"))
    documents = _documents(uploads, passes)
    calls = [call for measured in passes for call in measured["calls"]]
    prices = await _openrouter_prices({model for model in meta["models"].values() if model}
                                      | {call.get("model") for call in calls if call.get("model")})
    summaries = {measured["label"]: _pass_summary(measured, documents, prices["prices"]) for measured in passes}
    sample_rows = {Path(entry["path"]).name.casefold(): entry for entry in sample["files"]}
    pdf_strata = {}
    for stratum, share in sample.get("pdf_strata_share", {}).items():
        rows = [row for row in documents if sample_rows.get(row["file"].casefold(), {}).get("stratum") == stratum]
        timings = [row["passes"]["first"] for row in rows if "first" in row["passes"]]
        pdf_strata[stratum] = {
            "files": len(rows), "corpus_share": share,
            "succeeded": sum(t["task_state"] == "SUCCEEDED" for t in timings),
            "task_seconds": _stats([t["task_seconds"] for t in timings if t["task_seconds"] is not None]),
            "pages_p50": percentile([sample_rows[row["file"].casefold()]["pages"] for row in rows], 50),
        }
    summary = {
        **meta,
        "sample": {"files": len(sample["files"]), "megabytes": meta["upload"]["megabytes"],
                   "corpus": sample["corpus"], "seed": sample["seed"], "limit": meta.get("limit")},
        "passes": summaries,
        "stopped": {measured["label"]: measured["stopped"] for measured in passes if measured["stopped"]},
        "formats": _formats(documents, "first"),
        "pdf_strata": pdf_strata,
        "reuse": _reuse(summaries["first"], summaries["second"]) if "second" in summaries else None,
        "prices": prices,
        "log_findings": _log_findings(directory / "worker.log"),
    }
    summary["extrapolation"] = _extrapolate(sample, documents, summaries["first"])
    markdown = _render(summary)
    _save(directory / "summary.json", summary)
    (directory / "summary.md").write_text("\n".join(markdown) + "\n", "utf-8")
    with (directory / "documents.jsonl").open("w", encoding="utf-8") as handle:
        for row in documents:
            handle.write(json.dumps(row, ensure_ascii=False, default=str) + "\n")
    print("\n".join(markdown))
    print(f"results: {directory}")


def _memory_gb() -> float:
    import psutil

    return psutil.virtual_memory().total / 2**30


async def _teardown(args: argparse.Namespace) -> None:
    scratch = Scratch.from_environment(args.scratch)
    await scratch.teardown()
    print(f"removed scratch database, collection and bucket {scratch.name}")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m eval.bench_ingest", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    sample = commands.add_parser("sample", help="draw the stratified sample into eval/suites/<suite>/sample.json")
    sample.add_argument("--suite", default=DEFAULT_SUITE)
    sample.add_argument("--corpus", type=Path, default=DEFAULT_CORPUS)
    sample.add_argument("--seed", type=int, default=7)
    run = commands.add_parser("run", help="measure the pipeline on the sample, on scratch resources")
    run.add_argument("--suite", default=DEFAULT_SUITE)
    run.add_argument("--scratch", default=DEFAULT_SCRATCH, help="name of the scratch database and collection (bucket: _ → -)")
    run.add_argument("--port", type=int, default=8790)
    run.add_argument("--password", default=os.environ.get("BOMESH_EVAL_PASSWORD", DEFAULT_PASSWORD),
                     help="the seeded account's password (seed default)")
    run.add_argument("--limit", type=int, help="an evenly spread subset of N files (smoke test)")
    run.add_argument("--upload-concurrency", type=int, default=6)
    run.add_argument("--poll-seconds", type=float, default=5.0)
    run.add_argument("--timeout", type=float, default=8 * 3600, help="seconds per pass before the run is stopped")
    run.add_argument("--no-reuse-pass", action="store_true", help="skip the second (process again) pass")
    run.add_argument("--keep", action="store_true", help="keep the scratch resources")
    run.add_argument("--min-credit", type=float, default=DEFAULT_MIN_CREDIT,
                     help="refuse to start when the OpenRouter key has less credit left (USD)")
    run.add_argument("--llm-profile", type=Path,
                     help="env file overlaid on the scratch API and worker only (e.g. eval/.env.bench): "
                          "NINE_ROUTER_BASE_URL/NINE_ROUTER_API_KEY serve classification, contextualization "
                          "and vision; other variables (models, embedding provider) apply as written")
    report = commands.add_parser("report", help="write the summary of a run directory again (prices fetched anew)")
    report.add_argument("directory", type=Path)
    teardown = commands.add_parser("teardown", help="remove scratch resources a crashed run left")
    teardown.add_argument("--scratch", default=DEFAULT_SCRATCH)
    commands.add_parser("worker", help=f"(started by run) the ingestion worker with the probes ({PROBES_ENV})")
    return parser


def main() -> int:
    args = _parser().parse_args()
    if args.command == "sample":
        _sample(args)
    elif args.command == "worker":
        _worker()
    else:
        asyncio.run({"run": _run, "teardown": _teardown, "report": lambda a: _report(a.directory)}[args.command](args))
    return 0


_install_probes_from_environment()


if __name__ == "__main__":
    raise SystemExit(main())

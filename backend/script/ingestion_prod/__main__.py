"""Bulk ingestion of a local corpus into a workspace, in process, through the bulk lane.

    cd backend && uv run python -m script.ingestion_prod <profile> <command> [options]

Commands (see README.md for the operator procedure):

    crawl [--sources S ...] [--limit N] [--dry-run] [--refresh]
                                   crawl sources into the data root (records/, categories/, files)
    crawl-report [--sources S ...] what the data root holds per source; reports/*-crawl-report.json
    retry-failed [--sources S ...] retry the failed/<source>.jsonl entries
    crawl-convert                  once: old crawler manifest/state → records/ + state/ (no downloads)
    init [--password P]            seed the workspace (templates, taxonomy, folders) and verify it
    preflight                      go/no-go: environment, schema, stores, models, disk, lane
    plan [--apply]                 scan, dedupe, pre-filter, map; --apply writes the ledger
    import [--limit N]             create the planned documents UNPUBLISHED in their folders
    process                        ANALYZE the imported (unpublished) documents in bulk cohort runs:
                                   parse, metadata, facets, value assessment — no embedding
    run [--limit N]                import and analyze, pipelined
    concepts [--apply]             map source categories to concepts; --apply proposes the rest
    taxonomy [--apply]             rebuild the classification fixtures (org-unit, program, course,
                                   domain) from the curriculum catalogue; reports/taxonomy-<ts>.md
    status | report                ledger + database summary, verdicts/flags/top reasons; both write
                                   reports/review-<ts>.csv (report also reports/*.md)
    retry --error-class C [C ...]  queue failed documents of those classes again ('*' = all)
    publish (--folder P | --all-processed) [--include-flagged --note TEXT] [--no-index]
            [--qdrant-bulk] [--dry-run]
                                   publish the analyzed scope (flagged documents skipped unless
                                   acknowledged), then index it in the bulk lane until done
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import signal
import sys
from collections import Counter, defaultdict
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from typing import Any

from script.ingestion_prod.console import Console, table
from script.ingestion_prod.crawl.cli import CRAWL_COMMANDS, add_crawl_commands, crawl_command
from script.ingestion_prod.corpus import (
    DUPLICATE,
    EXCLUDED,
    IMPORT,
    CorpusFile,
    PlannedFile,
    backend_rules,
    cached_pages,
    count_pages,
    fill_hashes,
    needs_pages,
    plan_files,
    scan_tree,
)
from script.ingestion_prod.environment import (
    prepare_environment,
    secrets_in_environment,
    start_log,
)
from script.ingestion_prod.ledger import Ledger
from script.ingestion_prod.profile import (
    Profile,
    ProfileError,
    known_profiles,
    load_profile,
)
from script.ingestion_prod.records import (
    RecordRow,
    load_categories,
    record_sources,
    scan_records,
)
from script.llm_profile import LlmProfile

log = logging.getLogger("script.ingestion_prod")

INTERRUPTED = 130
#: The longest acknowledgement note the API stores (``assessmentNote``).
MAX_NOTE = 500


def parser() -> argparse.ArgumentParser:
    main = argparse.ArgumentParser(
        prog="python -m script.ingestion_prod",
        description=__doc__.split("\n\n")[0],
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__.split("\n\n", 2)[2],
    )
    main.add_argument("profile", help="profile folder: " + ", ".join(known_profiles()))
    commands = main.add_subparsers(dest="command", required=True)
    init = commands.add_parser("init", help="seed the workspace, its taxonomy and folders; verify")
    init.add_argument("--password", help="password of the seeded accounts (default: the seed's)")
    commands.add_parser("preflight", help="check everything a bulk ingest needs; go/no-go")
    plan = commands.add_parser("plan", help="scan the corpus and plan the import (dry run by default)")
    plan.add_argument("--apply", action="store_true", help="write the plan to the ledger")
    plan.add_argument("--threads", type=int, default=4, help="files hashed / PDFs counted at once")
    imports = commands.add_parser("import", help="create the planned documents, unpublished")
    imports.add_argument("--limit", type=int, help="import at most N documents")
    commands.add_parser("process", help="analyze the imported documents (no embedding)")
    run = commands.add_parser("run", help="import and analyze, pipelined")
    run.add_argument("--limit", type=int, help="import at most N documents")
    concepts = commands.add_parser("concepts", help="map source categories to published concepts")
    concepts.add_argument("--apply", action="store_true", help="propose unresolved categories to curators")
    taxonomy = commands.add_parser("taxonomy", help="rebuild the classification fixtures from the curriculum catalogue")
    taxonomy.add_argument("--apply", action="store_true", help="write the fixture CSVs (then run init)")
    commands.add_parser("status", help="print the ledger, database and review summary; write the review CSV")
    commands.add_parser("report", help="write reports/<timestamp>.md and the review CSV")
    retry = commands.add_parser("retry", help="queue failed documents of the given error classes again")
    retry.add_argument("--error-class", nargs="+", required=True, metavar="CLASS", help="'*' = every class")
    publish = commands.add_parser("publish", help="publish analyzed documents of a reviewed scope, then index them")
    scope = publish.add_mutually_exclusive_group(required=True)
    scope.add_argument("--folder", help="folder path under the collection (subfolders included)")
    scope.add_argument("--all-processed", action="store_true", help="every analyzed document imported")
    publish.add_argument(
        "--include-flagged",
        action="store_true",
        help="also publish documents whose assessment needs review (and release held ones), with --note",
    )
    publish.add_argument("--note", help=f"acknowledgement stored and audited per flagged document (≤ {MAX_NOTE} chars)")
    publish.add_argument("--no-index", action="store_true", help="only publish; the next publish runs the index runs")
    publish.add_argument("--qdrant-bulk", action="store_true", help="Qdrant indexing threshold 0 while indexing")
    publish.add_argument("--dry-run", action="store_true", help="list the scope, publish nothing")
    add_crawl_commands(commands)
    return main


# --------------------------------------------------------------------------- plan


def plan(profile: Profile, console: Console, *, apply: bool, threads: int) -> int:
    if not apply:
        return plan_corpus(profile, console, apply=False, threads=threads)
    from config import get_config
    from script.ingestion_prod.lock import BulkLaneLock

    async def locked() -> int:
        # Holds the bulk lane for the whole scan: no import/process changes the ledger meanwhile.
        async with BulkLaneLock(get_config()):
            return plan_corpus(profile, console, apply=True, threads=threads)

    return asyncio.run(locked())


def plan_corpus(profile: Profile, console: Console, *, apply: bool, threads: int) -> int:
    root = profile.require_corpus()
    if not root.is_dir():
        raise SystemExit(f"corpus root {root} is not a folder")
    rules = backend_rules(profile)
    ledger = Ledger.open(profile.ledger_path, workspace=profile.workspace) if apply or profile.ledger_path.exists() else None
    cache = ledger.cache() if ledger else {}
    records: list[RecordRow] = []
    stored: list[RecordRow] | None = None
    if profile.layout == "records":
        files, records, stored = scan_layout(profile, root, console, write=apply)
    else:
        console.say(f"scanning {root}")
        files = scan_tree(root, profile.include, skip=[root / "ingest", root / "reports"])
    console.say(f"{len(files)} files; hashing what is not known yet")
    files = fill_hashes(
        root, files, cache, threads=threads, on_progress=lambda d, t: console.progress(f"hashed {d}/{t}")
    )
    pages = cached_pages(files, cache)
    counting = list(needs_pages(files, rules, cache))
    if counting:
        console.say(f"counting pages of {len(counting)} PDFs")
        pages.update(
            count_pages(
                root, counting, processes=threads, on_progress=lambda d, t: console.progress(f"pages {d}/{t}")
            )
        )
    planned = plan_files(files, rules, profile, pages, kept=ledger.kept() if ledger else None)
    verdicts = record_verdicts(planned)
    print_plan(console, planned)
    if records:
        print_records(console, records, verdicts)
    if not apply:
        console.say("dry run: nothing written (plan --apply writes the ledger)")
        return 0
    assert ledger is not None
    changes = ledger.apply_plan(planned, records=stored, verdicts=verdicts)
    console.say(
        f"ledger {profile.ledger_path}: {changes.added} new, {changes.updated} updated, "
        f"{changes.dropped} no longer planned"
    )
    for path, old, new in changes.moved_after_import[:20]:
        console.say(f"  already imported into {old!r}, the plan now says {new!r}: {path}")
    if len(changes.moved_after_import) > 20:
        console.say(f"  … {len(changes.moved_after_import) - 20} more imported documents the plan would move")
    return 0


def scan_layout(
    profile: Profile, root: Path, console: Console, *, write: bool
) -> tuple[list[CorpusFile], list[RecordRow], list[RecordRow] | None]:
    """The records layout: each record's files (in source preference order) and the
    records without their snapshots; ``write`` (``--apply``) also writes the generated
    record documents and returns the full records the ledger stores with the plan."""
    sources = record_sources(root, profile.imports)
    if not sources:
        raise SystemExit(f"no records under {root / 'records'} (crawl first)")
    console.say(f"reading records of {', '.join(sources)} under {root / 'records'}")
    categories = load_categories(root, sources)
    files: list[CorpusFile] = []
    light: list[RecordRow] = []
    stored: list[RecordRow] | None = [] if write else None
    for row, found in scan_records(root, sources, profile.imports, categories, write=write):
        files.extend(found)
        light.append(replace(row, snapshot=None))
        if stored is not None:
            stored.append(row)
        if len(light) % 5000 == 0:
            console.progress(f"records {len(light)}")
    console.say(f"{len(light)} records, {len(categories)} categories")
    return files, light, stored


def record_verdicts(planned: Sequence[PlannedFile]) -> dict[str, tuple[str, str | None]]:
    """A record is imported when one of its files is, a duplicate when all its files
    are other records' contents, else excluded with its first file's reason."""
    by_record: dict[str, list[PlannedFile]] = defaultdict(list)
    for entry in planned:
        if entry.file.record_id:
            by_record[entry.file.record_id].append(entry)
    verdicts: dict[str, tuple[str, str | None]] = {}
    for record_id, entries in by_record.items():
        if any(entry.verdict == IMPORT for entry in entries):
            verdicts[record_id] = ("import", None)
        elif all(entry.verdict == DUPLICATE for entry in entries):
            verdicts[record_id] = ("duplicate", entries[0].reason)
        else:
            reason = next(entry.reason for entry in entries if entry.verdict == EXCLUDED)
            verdicts[record_id] = ("excluded", reason)
    return verdicts


def print_records(
    console: Console, records: Sequence[RecordRow], verdicts: dict[str, tuple[str, str | None]]
) -> None:
    from script.ingestion_prod.report import reason_group

    counts: dict[str, Counter[str]] = defaultdict(Counter)
    reasons: Counter[str] = Counter()
    for row in records:
        verdict, reason = (
            ("excluded", row.excluded) if row.excluded else ("skipped", row.empty) if row.empty
            else verdicts.get(row.id, ("skipped", "no file"))
        )
        counts[row.source][verdict] += 1
        counts[row.source][row.kind] += 1
        if verdict in ("excluded", "skipped"):
            reasons[f"{row.source}: {reason_group(reason)}"] += 1
    columns = ("file", "record", "import", "duplicate", "excluded", "skipped")
    console.say("\nrecords by source:")
    for line in table(
        [(source, *(counts[source][column] for column in columns)) for source in counts],
        ("source", *columns),
    ):
        console.say("  " + line)
    if reasons:
        console.say("\nrecords left out:")
        for line in table(reasons.most_common(30), ("source: reason", "records")):
            console.say("  " + line)


def print_plan(console: Console, planned: Sequence[PlannedFile]) -> None:
    from script.ingestion_prod.report import reason_group

    verdicts = Counter(entry.verdict for entry in planned)
    console.say(
        f"plan: {verdicts[IMPORT]} to import, {verdicts[EXCLUDED]} left out, {verdicts[DUPLICATE]} duplicates"
    )
    imports = [entry for entry in planned if entry.verdict == IMPORT]
    by_format = Counter(entry.file.ext or "(none)" for entry in imports)
    console.say("\nby format (to import):")
    for line in table(sorted(by_format.items(), key=lambda kv: -kv[1]), ("format", "files")):
        console.say("  " + line)
    by_folder = Counter(entry.folder or "(collection root)" for entry in imports)
    console.say("\nby folder (to import):")
    for line in table(sorted(by_folder.items(), key=lambda kv: -kv[1]), ("folder", "files")):
        console.say("  " + line)
    reasons = Counter(reason_group(entry.reason) for entry in planned if entry.verdict == EXCLUDED)
    if reasons:
        console.say("\nleft out:")
        for line in table(sorted(reasons.items(), key=lambda kv: -kv[1]), ("reason", "files")):
            console.say("  " + line)


# --------------------------------------------------------------------------- commands on the stack


class Session:
    """The runtime, the target and the ledger of a command that works on the stack."""

    def __init__(self, profile: Profile, llm: LlmProfile, console: Console) -> None:
        from bomesh.runtime import AppRuntime
        from config import get_config

        self.profile = profile
        self.llm = llm
        self.console = console
        self.config = get_config()
        self.runtime = AppRuntime(self.config)
        self.ledger = Ledger.open(profile.ledger_path, workspace=profile.workspace)
        self.stop = asyncio.Event()
        self.interrupts = 0

    def install_interrupt(self) -> None:
        loop = asyncio.get_running_loop()
        loop.set_default_executor(
            ThreadPoolExecutor(
                max_workers=max(32, 4 * self.config.ingestion_worker.max_concurrent_documents),
                thread_name_prefix="bulk-ingestion",
            )
        )

        def interrupted() -> None:
            self.interrupts += 1
            if self.interrupts == 1:
                self.console.say(
                    "\nstopping: running documents are given back to their runs "
                    "(Ctrl-C again to force-quit)"
                )
                self.stop.set()
            else:
                loop.remove_signal_handler(signal.SIGINT)
                signal.raise_signal(signal.SIGINT)

        loop.add_signal_handler(signal.SIGINT, interrupted)
        loop.add_signal_handler(signal.SIGTERM, self.stop.set)

    async def target(self) -> Any:
        from script.ingestion_prod.workspace import resolve_target

        return await resolve_target(self.runtime, self.profile)

    async def close(self) -> None:
        await self.runtime.aclose()
        self.ledger.close()

    async def restore_qdrant(self) -> None:
        """Restore the Qdrant indexing threshold an interrupted ``--qdrant-bulk`` command
        left at 0 (when the bulk lane is free); a failure only warns, the next command tries again."""
        from script.ingestion_prod.qdrant import restore_stale_threshold

        try:
            restored = await restore_stale_threshold(self.config, self.ledger)
        except Exception as error:  # noqa: BLE001 - search still works; indexing waits
            log.warning("qdrant threshold restore failed", exc_info=True)
            self.console.say(f"! could not restore the Qdrant indexing threshold ({type(error).__name__}: {error})")
            return
        if restored:
            self.console.say(f"restored the Qdrant indexing threshold an interrupted run left at 0 ({restored})")


async def preflight(session: Session) -> int:
    from script.ingestion_prod.preflight import FAIL, WARN, Preflight

    console = session.console
    console.say(f"preflight {session.profile.name}: workspace {session.profile.workspace}")
    checker = Preflight(session.runtime, session.profile, session.ledger, session.llm)

    def show(check: Any) -> None:
        mark = {FAIL: "✗", WARN: "!"}.get(check.status, "✓")
        console.say(f"  {mark} {check.name:<18} {check.detail}")

    go = await checker.run(show)
    console.say("\nGO" if go else "\nNO-GO: fix the ✗ lines first")
    return 0 if go else 1


async def do_import(session: Session, *, limit: int | None) -> int:
    from script.ingestion_prod.importer import ImportAborted, Importer
    from script.ingestion_prod.lock import BulkLaneLock

    root = session.profile.require_corpus()
    async with BulkLaneLock(session.config):
        target = await session.target()
        importer = Importer(
            session.runtime,
            target,
            session.ledger,
            root,
            concurrency=session.profile.processing.import_concurrency,
            settings=session.profile.imports,
            on_change=lambda progress: session.console.progress(progress.line()),
        )
        try:
            progress = await importer.run(session.stop, limit=limit)
        except ImportAborted as error:
            session.console.say(f"import stopped: {error}")
            return 1
    session.console.progress(progress.line(), force=True)
    session.console.say(progress.line())
    if session.stop.is_set():
        return INTERRUPTED
    return 1 if progress.failed else 0


async def do_process(session: Session, *, pipelined: bool = False, limit: int | None = None) -> int:
    """``process``, or with ``pipelined`` ``run``: the import feeds cohorts as it goes.
    The documents are unpublished: the runs analyze them (no embedding, no Qdrant write)."""
    from script.ingestion_prod.importer import ImportAborted, Importer
    from script.ingestion_prod.lock import BulkLaneLock
    from script.ingestion_prod.processing import Processor

    console = session.console
    async with BulkLaneLock(session.config):
        target = await session.target()
        processor = Processor(session.runtime, target, session.ledger, session.profile, console)
        import_task = None
        busy = asyncio.Event()
        if pipelined:
            importer = Importer(
                session.runtime,
                target,
                session.ledger,
                session.profile.require_corpus(),
                concurrency=session.profile.processing.import_concurrency,
                settings=session.profile.imports,
            )
            busy.set()
            import_task = asyncio.create_task(importer.run(session.stop, limit=limit))
            import_task.add_done_callback(lambda _: busy.clear())
        summary = await processor.run(session.stop, importing=busy if import_task else None)
        if import_task is not None:
            try:
                progress = await import_task
                console.say(progress.line())
            except ImportAborted as error:
                console.say(f"import stopped: {error}")
                return 1
    verdicts = ", ".join(f"{verdict or 'not assessed'} {count}" for verdict, count in summary.verdicts.items())
    console.say(
        f"cohorts created {summary.cohorts}; documents analyzed {summary.analyzed}"
        + (f" ({verdicts})" if verdicts else "")
        + f", failed {summary.failed}, not selected {summary.not_selected}"
    )
    console.say("next: status (review sheet) → review in Knowledge Studio or the CSV → publish")
    if summary.interrupted:
        console.say("interrupted: the next process/run resumes the open runs")
        return INTERRUPTED
    return 0


async def concepts(session: Session, *, apply: bool) -> int:
    """Map the source categories to published concepts; ``apply`` proposes the unresolved."""
    from datetime import datetime

    from script.ingestion_prod.catalogue import (
        ConceptIndex,
        category_rows,
        propose,
        write_mapping,
    )

    profile, console = session.profile, session.console
    root = profile.require_corpus()
    target = await session.target()
    index = await ConceptIndex.load(session.runtime, target.workspace_id)
    categories = load_categories(root, record_sources(root, profile.imports))
    rows = category_rows(profile, session.ledger, categories, index)
    created = await propose(session.runtime, target.workspace_id, rows, index, profile.imports, apply=apply)
    statuses = Counter(row.status for row in rows)
    for line in table(sorted(statuses.items(), key=lambda kv: -kv[1]), ("status", "categories")):
        console.say("  " + line)
    markdown, spreadsheet = write_mapping(profile, rows, created=datetime.now())
    console.say(f"mapping written: {markdown} and {spreadsheet.name}")
    if apply:
        console.say(f"concept proposals created: {created} (origin SOURCE; curators decide in Knowledge Studio)")
    else:
        console.say(
            f"dry run: {statuses['to propose']} categories would be proposed (concepts --apply proposes them; "
            f"at least {profile.imports.proposal_min_records} imported records each)"
        )
    return 0


async def init(profile: Profile, console: Console, *, password: str | None) -> int:
    """Seed through ``script/seed.py`` (idempotent), then verify what the profile needs."""
    from bomesh.db.engine import transaction_scope
    from bomesh.runtime import AppRuntime
    from bomesh.services.taxonomy.snapshot import load_published
    from config import get_config
    from script import seed
    from script.ingestion_prod.workspace import (
        TargetError,
        missing_permissions,
        resolve_target,
    )

    secret = password or seed.DEFAULT_PASSWORD
    console.say(f"seeding {profile.workspace} (templates, taxonomy, rules, folders) — idempotent")
    seeded = await seed.seed_identity(password=secret)
    for line in seeded.lines:
        console.say("  " + line)
    for line in await seed.seed_structure(seeded, password=secret, workspaces=(profile.workspace,)):
        console.say("  " + line)
    runtime = AppRuntime(get_config())
    failures = 0
    try:
        try:
            target = await resolve_target(runtime, profile)
        except TargetError as error:
            console.say(f"  ✗ target            {error}")
            return 1
        console.say(f"  ✓ target            {profile.workspace} / {profile.member} / {profile.collection}")
        missing = target.missing(list(profile.target_folders()))
        mark = "✗" if missing else "✓"
        console.say(f"  {mark} folders           {len(profile.target_folders()) - len(missing)}/{len(profile.target_folders())} mapped folders exist")
        for folder in missing[:20]:
            console.say(f"      missing: {folder}")
        failures += bool(missing)
        lacking = await missing_permissions(runtime, target)
        console.say(f"  {'✗' if lacking else '✓'} permissions       {', '.join(lacking) or 'create, run, publish on the collection'}")
        failures += bool(lacking)
        async with transaction_scope(runtime.sessions()) as session:
            taxonomy = await load_published(session, target.workspace_id)
        wanted = {
            scheme
            for schemes in profile.imports.match_schemes.values()
            for scheme in schemes
        } | set(profile.imports.proposal_schemes.values())
        absent = sorted(wanted - set(taxonomy.schemes))
        console.say(
            f"  {'✗' if absent else '✓'} taxonomy          published: "
            + ", ".join(f"{code} v{scheme.version}" for code, scheme in sorted(taxonomy.schemes.items()))
            + (f"; missing {', '.join(absent)}" if absent else "")
        )
        failures += bool(absent)
    finally:
        await runtime.aclose()
    console.say("\ninit: ready" if not failures else "\ninit: fix the ✗ lines")
    return 1 if failures else 0


async def status(session: Session, *, write: bool) -> int:
    """The ledger, cohort-run and review summary; writes the review sheet (``report``: also the markdown)."""
    from script.ingestion_prod.report import (
        add_database,
        ledger_summary,
        render,
        write_report,
    )
    from script.ingestion_prod.review import (
        refresh_ledger,
        review_rows,
        summarize,
        web_origin,
        write_review_csv,
    )

    summary = ledger_summary(session.profile, session.ledger)
    try:
        await add_database(summary, session.runtime, session.ledger)
        reviewed = await review_rows(session.runtime, await session.target(), session.ledger)
        refresh_ledger(session.ledger, reviewed)
        summary.review = summarize(reviewed)
        summary.review.sheet = write_review_csv(
            session.profile, reviewed, origin=web_origin(session.config), created=summary.created
        )
    except Exception as error:  # the ledger part is still useful
        log.warning("database part of the summary failed", exc_info=True)
        session.console.say(f"(database unavailable: {type(error).__name__}: {error})")
    for line in render(summary, markdown=False):
        session.console.say(line)
    if write:
        path = write_report(session.profile, summary)
        session.console.say(f"\nreport written: {path}")
    return 0


async def retry(session: Session, classes: Sequence[str]) -> int:
    from script.ingestion_prod.lock import BulkLaneLock

    async with BulkLaneLock(session.config):
        count = session.ledger.requeue(classes)
    session.console.say(
        f"{count} failed documents ({', '.join(classes)}) wait for the next cohort: run process"
    )
    return 0


async def publish(
    session: Session,
    *,
    folder: str | None,
    include_flagged: bool,
    note: str | None,
    index: bool,
    qdrant_bulk: bool,
    dry_run: bool,
) -> int:
    """Publish the analyzed scope (flagged documents only with ``include_flagged`` + ``note``),
    then run this process's bulk lane until the index runs have indexed it."""
    from script.ingestion_prod.lock import BulkLaneLock
    from script.ingestion_prod.publish import (
        Indexer,
        PublishProgress,
        candidates,
        open_index_runs,
        reindex,
        settle_published,
        stranded,
    )
    from script.ingestion_prod.publish import publish as publish_scope
    from script.ingestion_prod.qdrant import bulk_indexing

    console = session.console
    async with BulkLaneLock(session.config):
        target = await session.target()
        if settled := await settle_published(session.runtime, target, session.ledger):
            console.say(f"{settled} documents an interrupted publish published are now marked in the ledger")
        scope = await candidates(
            session.runtime, target, session.ledger, folder=folder, include_flagged=include_flagged
        )
        where = repr(folder) if folder is not None else "every folder"
        held = sum(candidate.held for candidate in scope.publish)
        console.say(
            f"{len(scope.publish) - held} analyzed, unpublished documents to publish in {where}"
            + (f"; {held} held documents to release" if held else "")
            + (f" ({scope.acknowledged} flagged, acknowledged with the note)" if scope.acknowledged else "")
        )
        if scope.skipped:
            flags = Counter(flag for candidate in scope.skipped for flag in candidate.flags)
            console.say(
                f"{len(scope.skipped)} flagged documents skipped (assessment needs review"
                + (": " + ", ".join(f"{flag} {count}" for flag, count in flags.most_common()) if flags else "")
                + ') — review them (status writes the review sheet), then publish --include-flagged --note "…"'
            )
        if dry_run:
            for candidate in scope.publish[:50]:
                mark = f"  [{candidate.verdict or 'held'}: {' '.join(candidate.flags)}]" if candidate.flagged else ""
                console.say(f"  {candidate.folder or '(collection root)'} / {candidate.name}{mark}")
            if len(scope.publish) > 50:
                console.say(f"  … {len(scope.publish) - 50} more")
            for candidate in scope.skipped[:20]:
                console.say(
                    f"  skipped: {candidate.folder or '(collection root)'} / {candidate.name}"
                    f"  [{candidate.verdict or 'held'}: {' '.join(candidate.flags)}]"
                )
            console.say("dry run: nothing published")
            return 0
        if index:
            rerun, failed = await stranded(session.runtime, target, session.ledger)
            if recorded := session.ledger.record_index_outcomes(failed):
                console.say(
                    f"{recorded} published documents failed indexing in an earlier publish: "
                    "retry --error-class … then process indexes them again"
                )
            if rerun:
                await reindex(
                    session.runtime, target, rerun, read_images=session.profile.processing.read_images
                )
                console.say(f"{len(rerun)} published documents an interrupted publish left unindexed run again")
            waiting = len(await open_index_runs(session.runtime, target.workspace_id, session.ledger))
            if waiting:
                console.say(f"{waiting} index runs open (earlier publishes included): indexed now")
        progress = PublishProgress(len(scope.publish))
        publishing = asyncio.Event()
        publishing.set()
        indexer = Indexer(
            session.runtime,
            target,
            session.ledger,
            console,
            poll_seconds=session.profile.processing.poll_seconds,
        )
        async with bulk_indexing(session.config, session.ledger, enabled=qdrant_bulk and index):
            indexing = (
                asyncio.create_task(indexer.run(session.stop, publishing=publishing, status=progress.line))
                if index
                else None
            )
            try:
                await publish_scope(
                    session.runtime,
                    target,
                    session.ledger,
                    scope.publish,
                    note=note,
                    stop=session.stop,
                    progress=progress,
                )
            except BaseException:
                session.stop.set()
                if indexing is not None:
                    await asyncio.gather(indexing, return_exceptions=True)
                raise
            finally:
                publishing.clear()
            summary = await indexing if indexing is not None else None
    console.say(
        f"published {progress.published} (acknowledged {progress.acknowledged}); "
        f"flagged since the listing, skipped {len(progress.skipped)}; failed {len(progress.failures)}"
    )
    for candidate, error in progress.failures[:20]:
        console.say(f"  ✗ {candidate.folder} / {candidate.name}: {error}")
    if summary is not None:
        console.say(
            f"index runs {summary.runs}: tasks "
            + (", ".join(f"{status} {count}" for status, count in summary.tasks.most_common()) or "none")
            + "; documents "
            + (", ".join(f"{state} {count}" for state, count in summary.states.most_common()) or "none")
        )
        if summary.states["held"]:
            console.say(
                f"  {summary.states['held']} held: the index run's analysis flagged them — review, then "
                'publish --include-flagged --note "…" releases them'
            )
        if summary.task_errors:
            console.say(
                "  failed by class: "
                + ", ".join(f"{error} {count}" for error, count in summary.task_errors.most_common())
                + " — retry --error-class … then process indexes them again"
            )
    elif not session.stop.is_set():
        console.say("--no-index: the published documents wait in publish runs; the next publish indexes them")
    if session.stop.is_set():
        console.say("interrupted: the next publish continues publishing and resumes the publish runs")
        return INTERRUPTED
    return 1 if progress.failures else 0


async def on_stack(args: argparse.Namespace, profile: Profile, llm: LlmProfile, console: Console) -> int:
    session = Session(profile, llm, console)
    session.install_interrupt()
    try:
        if not (args.command == "publish" and args.qdrant_bulk and not args.no_index):
            await session.restore_qdrant()
        match args.command:
            case "preflight":
                return await preflight(session)
            case "import":
                return await do_import(session, limit=args.limit)
            case "process":
                return await do_process(session)
            case "run":
                return await do_process(session, pipelined=True, limit=args.limit)
            case "status":
                return await status(session, write=False)
            case "report":
                return await status(session, write=True)
            case "concepts":
                return await concepts(session, apply=args.apply)
            case "retry":
                return await retry(session, args.error_class)
            case "publish":
                return await publish(
                    session,
                    folder=args.folder,
                    include_flagged=args.include_flagged,
                    note=args.note.strip() if args.note else None,
                    index=not args.no_index,
                    qdrant_bulk=args.qdrant_bulk,
                    dry_run=args.dry_run,
                )
        raise AssertionError(args.command)
    finally:
        await session.close()


def publish_problem(args: argparse.Namespace) -> str | None:
    """What is wrong with ``publish``'s acknowledgement options (``None``: nothing)."""
    if args.command != "publish":
        return None
    note = (args.note or "").strip()
    if args.include_flagged and not note:
        return "--include-flagged needs --note: the acknowledgement stored with each flagged document"
    if note and not args.include_flagged:
        return "--note acknowledges flagged documents: use it with --include-flagged"
    if len(note) > MAX_NOTE:
        return f"--note is {len(note)} characters; at most {MAX_NOTE}"
    return None


def main(argv: Sequence[str] | None = None) -> int:
    cli = parser()
    args = cli.parse_args(argv)
    if problem := publish_problem(args):
        cli.error(problem)
    console = Console()
    try:
        profile = load_profile(args.profile)
        if args.command != "init":
            profile.require_corpus()
    except ProfileError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    if args.command in CRAWL_COMMANDS:
        return crawl_command(args, profile, console)
    llm = prepare_environment(profile)
    log_path = start_log(profile, args.command, secrets_in_environment(llm))
    log.info("command=%s profile=%s llm=%s", args.command, profile.name, llm.record())
    console.say(f"log: {log_path}")
    try:
        if args.command == "plan":
            return plan(profile, console, apply=args.apply, threads=args.threads)
        if args.command == "init":
            return asyncio.run(init(profile, console, password=args.password))
        if args.command == "taxonomy":
            from script.ingestion_prod.taxonomy_build import build_taxonomy

            return asyncio.run(build_taxonomy(profile, console, llm, apply=args.apply))
        return asyncio.run(on_stack(args, profile, llm, console))
    except KeyboardInterrupt:
        console.say("force-quit: open runs resume on the next start")
        return INTERRUPTED
    except Exception:
        log.exception("command failed")
        raise


if __name__ == "__main__":
    sys.exit(main())


__all__ = ["main", "parser", "publish_problem"]

"""``preflight``: is everything in place for a bulk ingest? Prints a go/no-go.

Checks, in order: the environment (root ``.env`` + model profile), the corpus,
the database schema (tables, columns, CHECKs, the IAM catalog), the ledger
against the database, the workspace, member, collection, permissions and
target folders, object storage (a probe object written and deleted), the
Qdrant collection's configuration, ONE call to the configured chat model, ONE
embedding call, free disk space and the bulk lane lock.
"""

from __future__ import annotations

import asyncio
import re
import shutil
import tempfile
from collections import defaultdict
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import func, select, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable

from bomesh.agent.transports.openrouter import OpenRouterTransport
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Base, Item, Role, RolePermission
from bomesh.db.models import Permission as PermissionRow
from bomesh.db.models.ingestion import RUN_TRIGGERS
from bomesh.iam.catalog import PERMISSIONS, PREDEFINED_ROLES
from bomesh.runtime import AppRuntime
from bomesh.storage.keys import IMMUTABLE_CACHE_CONTROL
from script.ingestion_prod import qdrant
from script.ingestion_prod.ledger import Ledger
from script.ingestion_prod.lock import lane_is_free
from script.ingestion_prod.profile import Profile
from script.ingestion_prod.workspace import (
    Target,
    TargetError,
    missing_permissions,
    resolve_target,
)
from script.llm_profile import LlmProfile

OK, WARN, FAIL = "ok", "warn", "FAIL"
_CHECK = re.compile(r"CONSTRAINT (\w+) CHECK")


@dataclass(frozen=True, slots=True)
class Check:
    name: str
    status: str
    detail: str


class Preflight:
    def __init__(self, runtime: AppRuntime, profile: Profile, ledger: Ledger, llm: LlmProfile) -> None:
        self._runtime = runtime
        self._config = runtime.config
        self._profile = profile
        self._ledger = ledger
        self._llm = llm
        self.checks: list[Check] = []
        self._target: Target | None = None
        self._dimensions: int | None = None

    @property
    def go(self) -> bool:
        return all(check.status != FAIL for check in self.checks)

    async def run(self, on_check: Callable[[Check], None] | None = None) -> bool:
        steps: list[tuple[str, Callable[[], Awaitable[tuple[str, str]]]]] = [
            ("environment", self._environment),
            ("corpus", self._corpus),
            ("database schema", self._schema),
            ("IAM catalog", self._catalog),
            ("workspace", self._workspace),
            ("ledger", self._ledger_matches),
            ("object storage", self._storage),
            ("chat model", self._chat),
            ("embeddings", self._embeddings),
            ("qdrant collection", self._qdrant),
            ("disk space", self._disk),
            ("bulk lane", self._lane),
        ]
        for name, step in steps:
            try:
                status, detail = await step()
            except Exception as error:  # noqa: BLE001 - one failed check, the others still run
                status, detail = FAIL, f"{type(error).__name__}: {error}"
            check = Check(name, status, detail)
            self.checks.append(check)
            if on_check:
                on_check(check)
        return self.go

    # -- checks ----------------------------------------------------------------

    async def _environment(self) -> tuple[str, str]:
        model = self._config.model
        parts = [f"models via {self._llm.endpoint}"] + [
            f"{name}={value}" for name, value in self._llm.models.items()
        ]
        status = OK
        if not model.openrouter_api_key:
            return FAIL, "no key for the model endpoint (NINE_ROUTER_API_KEY in .env.ingestion)"
        if not model.contextualization_enabled:
            status = WARN
            parts.append("BOMESH_CONTEXTUALIZATION_ENABLED is off: chunks get no model context")
        if self._runtime.vision_model() is None:
            status = WARN
            parts.append("no vision model: scanned PDF pages cannot be read")
        return status, "; ".join(parts)

    async def _corpus(self) -> tuple[str, str]:
        root = self._profile.require_corpus()
        if not root.is_dir():
            return FAIL, f"{root} is not a folder"
        detail = f"{root}"
        if self._profile.layout == "records":
            from script.ingestion_prod.records import record_sources

            sources = record_sources(root, self._profile.imports)
            if not sources:
                return FAIL, f"no records under {root / 'records'} (crawl first)"
            detail += f", records of {', '.join(sources)}"
        else:
            detail += ", every file (walk)"
        planned = self._ledger.meta("planned_at")
        if planned is None:
            return WARN, detail + "; no plan applied yet (plan --apply)"
        return OK, detail + f"; plan applied {planned}"

    async def _schema(self) -> tuple[str, str]:
        dialect = postgresql.dialect()
        async with transaction_scope(self._runtime.sessions()) as session:
            columns: dict[str, set[str]] = defaultdict(set)
            for table, column in await session.execute(
                text(
                    "SELECT table_name, column_name FROM information_schema.columns"
                    " WHERE table_schema = current_schema()"
                )
            ):
                columns[table].add(column)
            # .all(): dict() of a Result would take it for a mapping (it has keys()).
            checks = dict(
                (
                    await session.execute(
                        text(
                            "SELECT c.conname, pg_get_constraintdef(c.oid) FROM pg_constraint c"
                            " JOIN pg_namespace n ON n.oid = c.connamespace"
                            " WHERE n.nspname = current_schema() AND c.contype = 'c'"
                        )
                    )
                ).tuples().all()
            )
        problems: list[str] = []
        trigger_check = None
        for table in Base.metadata.sorted_tables:
            if table.name not in columns:
                problems.append(f"table {table.name} missing")
                continue
            missing = [column.name for column in table.columns if column.name not in columns[table.name]]
            if missing:
                problems.append(f"{table.name}: columns {', '.join(missing)} missing")
            ddl = str(CreateTable(table).compile(dialect=dialect))
            for name in _CHECK.findall(ddl):
                if name not in checks:
                    problems.append(f"{table.name}: CHECK {name} missing")
                elif table.name == "ingestion_runs" and "trigger" in name:
                    trigger_check = checks[name]
        if trigger_check is not None:
            absent = [value for value in RUN_TRIGGERS if f"'{value}'" not in trigger_check]
            if absent:
                problems.append(
                    "ingestion_runs.trigger_type CHECK lacks " + ", ".join(absent)
                )
        if problems:
            listed = "; ".join(problems[:8]) + (" …" if len(problems) > 8 else "")
            return FAIL, f"the database predates the models ({listed}): run make db-reset"
        return OK, f"{len(Base.metadata.tables)} tables match the models"

    async def _catalog(self) -> tuple[str, str]:
        async with transaction_scope(self._runtime.sessions()) as session:
            codes = set(await session.scalars(select(PermissionRow.code)))
            rows = (
                await session.execute(
                    select(Role.code, RolePermission.permission_code)
                    .join(RolePermission, RolePermission.role_id == Role.id)
                    .where(Role.tenant_id.is_(None), RolePermission.deleted_at.is_(None))
                )
            ).all()
        held: dict[str, set[str]] = defaultdict(set)
        for role, permission in rows:
            held[role].add(permission)
        problems = [f"permission {p.name} missing" for p in PERMISSIONS if p.name not in codes]
        problems += [
            f"role {role.role_id} differs from the catalog"
            for role in PREDEFINED_ROLES
            if held.get(role.role_id, set()) != set(role.permissions)
        ]
        if problems:
            return FAIL, "; ".join(problems[:5]) + " (make db-init / script/seed.py syncs the catalog)"
        return OK, f"{len(PERMISSIONS)} permissions, {len(PREDEFINED_ROLES)} predefined roles"

    async def _workspace(self) -> tuple[str, str]:
        try:
            target = await resolve_target(self._runtime, self._profile)
        except TargetError as error:
            return FAIL, str(error)
        self._target = target
        lacking = await missing_permissions(self._runtime, target)
        if lacking:
            return FAIL, f"{target.member} lacks {', '.join(lacking)} on {self._profile.collection!r}"
        folders = self._ledger.planned_folders() or list(self._profile.target_folders())
        missing = target.missing(folders)
        if missing:
            return FAIL, f"{len(missing)} target folders missing, e.g. {missing[:3]}"
        async with transaction_scope(self._runtime.sessions()) as session:
            paused = await session.scalar(
                text("SELECT ingestion_paused_at IS NOT NULL FROM tenants WHERE id = :id"),
                {"id": target.workspace_id},
            )
            outdated = await session.scalar(
                select(func.count())
                .select_from(Item)
                .where(
                    Item.tenant_id == target.workspace_id,
                    Item.item_kind == "document",
                    Item.deleted_at.is_(None),
                    Item.index_status == "ready",
                    Item.processed_version != self._runtime.processing_version(),
                )
            )
        if paused:
            return FAIL, f"ingestion is paused in {self._profile.workspace!r}"
        detail = (
            f"{self._profile.workspace} as {target.member}; {len(folders)} target folders exist"
            f" in {self._profile.collection!r}"
        )
        if outdated:
            return WARN, detail + f"; {outdated} indexed documents are OUTDATED for this processing version"
        return OK, detail

    async def _ledger_matches(self) -> tuple[str, str]:
        known = [UUID(item) for item in list(self._ledger.by_item())[:500]]
        if not known:
            return OK, f"{self._ledger.path.name}: nothing imported yet"
        async with transaction_scope(self._runtime.sessions()) as session:
            found = await session.scalar(
                select(func.count()).select_from(Item).where(Item.id.in_(known))
            )
        if not found:
            return FAIL, (
                f"none of {len(known)} imported documents exist in this database: the ledger "
                "belongs to another database (move state.sqlite away to start over)"
            )
        if found < len(known):
            return WARN, f"{len(known) - int(found)} of {len(known)} sampled documents are gone (re-imported)"
        return OK, f"{len(self._ledger.by_item())} imported documents found in the database"

    async def _storage(self) -> tuple[str, str]:
        storage = self._runtime.object_storage()
        key = f"workspaces/{self._profile.workspace}/bulk-ingestion-preflight"
        await asyncio.to_thread(
            storage.put_bytes, b"ok", key, content_type="text/plain", cache_control=IMMUTABLE_CACHE_CONTROL
        )
        stored = await storage.head(key)
        await storage.delete(key)
        where = f"{getattr(storage, 'provider', 'storage')} bucket {getattr(storage, 'bucket', '?')}"
        return OK, f"{where}: wrote, read and deleted a {stored.size_bytes}-byte probe"

    async def _chat(self) -> tuple[str, str]:
        model = self._config.model
        names = list(dict.fromkeys(name for name in (model.contextualization_model, model.docling_model) if name))
        if not names:
            return FAIL, "no BOMESH_CONTEXTUALIZATION_MODEL configured"
        transport = OpenRouterTransport(api_key=model.openrouter_api_key, base_url=model.openrouter_base_url)
        try:
            answers = []
            for name in names:
                response = await transport.responses(input="Reply with the single word: ok", model=name)
                answers.append(f"{name} → {(response.output_text or '').strip()[:20]!r}")
        finally:
            await transport.aclose()
        return OK, "; ".join(answers)

    async def _embeddings(self) -> tuple[str, str]:
        vectors = await self._runtime.item_index().embed_texts(["preflight"])
        self._dimensions = len(vectors[0])
        return OK, f"{self._config.model.embedding_model}: {self._dimensions} dimensions"

    async def _qdrant(self) -> tuple[str, str]:
        name = self._config.vector_index.collection
        info = await qdrant.collection_info(self._config)
        if info is None:
            return FAIL, f"collection {name!r} does not exist (make qdrant-init)"
        problems = qdrant.configuration_problems(info, self._dimensions)
        if problems:
            return FAIL, f"{name}: " + "; ".join(problems) + " (make qdrant-init)"
        threshold = qdrant.indexing_threshold(info)
        stale = self._ledger.meta(qdrant.RESTORE_KEY)
        detail = f"{name}: {info.get('points_count', 0)} points, indexing_threshold {threshold}"
        if stale is not None:
            return WARN, detail + (
                f"; a --qdrant-bulk command holds it (or its restore failed); the next command restores {stale}"
            )
        return OK, detail

    async def _disk(self) -> tuple[str, str]:
        floor = self._profile.processing.min_free_gib
        places = {"profile": self._profile.directory, "temp": tempfile.gettempdir()}
        free = {label: shutil.disk_usage(path).free / 2**30 for label, path in places.items()}
        detail = ", ".join(f"{label} {value:.0f} GiB free" for label, value in free.items())
        if min(free.values()) < floor:
            return FAIL, detail + f" (needs {floor:.0f} GiB: RustFS, Qdrant and PostgreSQL grow on it)"
        return OK, detail

    async def _lane(self) -> tuple[str, str]:
        if await lane_is_free(self._config):
            return OK, "no other bulk ingestion process holds the lane"
        return FAIL, "another bulk ingestion process holds the bulk lane"


__all__ = ["FAIL", "OK", "WARN", "Check", "Preflight"]

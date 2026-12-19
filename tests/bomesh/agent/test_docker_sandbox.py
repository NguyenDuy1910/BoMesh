"""The Docker sandbox: warm pool, per-conversation reuse, limits and file I/O.

Unit tests drive the real ``DockerSandbox`` and ``SandboxWorkspace`` over an
in-memory Docker client and session store. One integration test runs against
the local Docker daemon when it and the sandbox image are available.
"""

from __future__ import annotations

import asyncio
import io
import json
import re
import sys
import tarfile
import time
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest

_TESTS_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_TESTS_ROOT.parent / "backend"))

from docker.errors import NotFound

from bomesh.agent import ResourceRef, ShellCommandResult, ShellRun
from bomesh.agent.tools.run_shell import _render
from bomesh.iam import Authorizer, Principal, WorkspaceAccess
from bomesh.services import (
    ArtifactValidationError,
    SandboxManifestResource,
    SandboxMaterializedFile,
    SandboxSessionState,
)
from bomesh.services.agent_runtime.docker_sandbox import DockerSandbox
from bomesh.services.agent_runtime.sandbox_workspace import (
    SandboxWorkspace,
    sandbox_path,
)
from bomesh.services.artifacts.artifact_store import GeneratedArtifact, WorkspaceSource
from config import SandboxConfig

# -- In-memory Docker -----------------------------------------------------------


class FakeContainer:
    def __init__(self, client: FakeDocker, name: str, labels: dict[str, str]) -> None:
        self._client = client
        self.id = uuid4().hex
        self.name = name
        self.labels = labels
        self.status = "running"
        # Home-relative keys below /home/sandbox, absolute ones elsewhere.
        self.files: dict[str, bytes] = {}
        # (uid, mode) of every copied file and directory, by the same keys.
        self.owners: dict[str, tuple[int, int]] = {}

    def rename(self, name: str) -> None:
        self.name = name

    def remove(self, force: bool = False) -> None:
        self._client.removed.append(self.id)
        self._client.containers_by_id.pop(self.id, None)

    def start(self) -> None:
        self.status = "running"


class FakeContainers:
    def __init__(self, client: FakeDocker) -> None:
        self._client = client

    def run(self, image: str, **kwargs: Any) -> FakeContainer:
        self._client.run_kwargs.append(kwargs)
        container = FakeContainer(self._client, kwargs["name"], dict(kwargs["labels"]))
        self._client.containers_by_id[container.id] = container
        return container

    def get(self, reference: str) -> FakeContainer:
        for container in self._client.containers_by_id.values():
            if reference in (container.id, container.name):
                return container
        raise NotFound(f"no container {reference}")

    def list(self, all: bool = False, filters: dict[str, Any] | None = None) -> list[FakeContainer]:
        return list(self._client.containers_by_id.values())


def _key(path: str) -> str:
    normalized = path.rstrip("/") or "/"
    return normalized.removeprefix("/home/sandbox/")


class FakeApi:
    """The low-level exec/archive calls ``DockerSandbox`` makes."""

    def __init__(self, client: FakeDocker) -> None:
        self._client = client
        self._execs: dict[str, tuple[str, list[str]]] = {}
        self._exit: dict[str, int] = {}
        self.exec_kwargs: list[dict[str, Any]] = []
        self.argvs: list[list[str]] = []

    def _container(self, container_id: str) -> FakeContainer:
        container = self._client.containers_by_id.get(container_id)
        if container is None:
            raise NotFound("gone")
        return container

    def exec_create(self, container_id: str, argv: list[str], **kwargs: Any) -> dict[str, str]:
        self._container(container_id)
        exec_id = uuid4().hex
        self._execs[exec_id] = (container_id, argv)
        self.exec_kwargs.append(kwargs)
        self.argvs.append(argv)
        return {"Id": exec_id}

    def exec_start(self, exec_id: str, stream: bool = False, demux: bool = False) -> Any:
        container_id, argv = self._execs[exec_id]
        if argv[0] == "find":
            return b"report.csv\n"
        if argv[3] == "bomesh-render":
            return self._render(exec_id, argv)
        # bash -c <script> bomesh-run mark timeout out err out-limit err-limit command
        command = argv[-1]
        self._client.commands.append((container_id, command))
        self._client.events.append(("start", command))
        stdout, stderr, exit_code, delay = self._client.script.get(command, (b"", b"", 0, 0.0))
        if delay:
            time.sleep(delay)
        self._client.events.append(("end", command))
        container = self._container(container_id)
        # The script keeps a spill file only when the stream exceeds its limit.
        for data, path, limit in ((stdout, argv[6], argv[8]), (stderr, argv[7], argv[9])):
            if len(data) > int(limit):
                container.files[_key(path)] = data
        self._exit[exec_id] = exit_code
        return iter([(stdout, None), (None, stderr)])

    def _render(self, exec_id: str, argv: list[str]) -> Any:
        path, first, last = argv[5], int(argv[6]), int(argv[7])
        self._client.rendered.append((path, first, last))
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as archive:
            for page in range(first, last + 1):
                data = self._client.pdf_pages.get(page)
                if data is None:
                    continue
                info = tarfile.TarInfo(name=f"./page-{page:02d}.png")
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        self._exit[exec_id] = 0
        return iter([(buffer.getvalue(), None)])

    def exec_inspect(self, exec_id: str) -> dict[str, int]:
        return {"ExitCode": self._exit[exec_id]}

    def put_archive(self, container_id: str, path: str, data: bytes) -> bool:
        container = self._container(container_id)
        self._client.archives.append(path)
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            for member in archive.getmembers():
                key = _key(f"{path.rstrip('/')}/{member.name}")
                container.owners[key] = (member.uid, member.mode)
                if member.isdir():
                    continue
                extracted = archive.extractfile(member)
                assert extracted is not None
                container.files[key] = extracted.read()
        return True

    def get_archive(self, container_id: str, path: str) -> tuple[Any, dict[str, int]]:
        container = self._container(container_id)
        name = _key(path)
        if name not in container.files:
            raise NotFound("no such file")
        data = container.files[name]
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as archive:
            info = tarfile.TarInfo(name=Path(name).name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
        return iter([buffer.getvalue()]), {"size": len(data), "mode": 0o644}

    def inspect_container(self, container_id: str) -> dict[str, str]:
        self._container(container_id)
        return {"Id": container_id}


class FakeDocker:
    def __init__(self) -> None:
        self.containers_by_id: dict[str, FakeContainer] = {}
        self.run_kwargs: list[dict[str, Any]] = []
        self.removed: list[str] = []
        self.commands: list[tuple[str, str]] = []
        self.events: list[tuple[str, str]] = []
        self.archives: list[str] = []
        self.script: dict[str, tuple[bytes, bytes, int, float]] = {}
        self.pdf_pages: dict[int, bytes] = {}
        self.rendered: list[tuple[str, int, int]] = []
        self.containers = FakeContainers(self)
        self.api = FakeApi(self)
        self.images = type("Images", (), {"get": staticmethod(lambda image: image)})()

    def ping(self) -> bool:
        return True

    def close(self) -> None:
        return None

    def claimed(self) -> list[FakeContainer]:
        return [
            container
            for container in self.containers_by_id.values()
            if container.name.startswith("bomesh-sandbox-")
        ]

    def warm(self) -> list[FakeContainer]:
        return [
            container
            for container in self.containers_by_id.values()
            if container.name.startswith("bomesh-warm-")
        ]


# -- In-memory session store and artifacts -------------------------------------


class FakeSessions:
    def __init__(self) -> None:
        self.active_rows: dict[UUID, SandboxSessionState] = {}
        self.expired_rows: dict[UUID, SandboxSessionState] = {}
        self.idle: set[UUID] = set()

    def _conversation_of(self, session_id: UUID) -> UUID:
        return next(key for key, row in self.active_rows.items() if row.id == session_id)

    async def active(self, _: WorkspaceAccess, *, conversation_id: UUID, provider: str):
        return self.active_rows.get(conversation_id)

    async def recoverable(self, _: WorkspaceAccess, *, conversation_id: UUID, provider: str):
        return self.expired_rows.get(conversation_id)

    async def ensure(self, _: WorkspaceAccess, *, conversation_id: UUID, provider: str):
        if conversation_id not in self.active_rows:
            self.active_rows[conversation_id] = SandboxSessionState(
                id=uuid4(), provider=provider, status="active"
            )
        return self.active_rows[conversation_id]

    async def bind_container(
        self, _: WorkspaceAccess, *, session_id: UUID, container_id: str, replaces: str | None
    ):
        conversation = self._conversation_of(session_id)
        row = self.active_rows[conversation]
        if row.container_id == replaces:
            row = replace(row, container_id=container_id, materialized_files=())
            self.active_rows[conversation] = row
        return row

    async def record_materialization(
        self,
        _: WorkspaceAccess,
        *,
        session_id: UUID,
        container_id: str,
        resource: SandboxManifestResource,
        files: tuple[SandboxMaterializedFile, ...],
    ):
        conversation = self._conversation_of(session_id)
        row = self.active_rows[conversation]
        manifest = row.manifest
        if all(item.resource_id != resource.resource_id for item in manifest):
            manifest = (*manifest, resource)
        row = replace(row, manifest=manifest, materialized_files=(*row.materialized_files, *files))
        self.active_rows[conversation] = row
        return row

    async def record_resource(
        self, _: WorkspaceAccess, *, session_id: UUID, resource: SandboxManifestResource
    ):
        conversation = self._conversation_of(session_id)
        row = self.active_rows[conversation]
        row = replace(row, manifest=(*row.manifest, resource))
        self.active_rows[conversation] = row
        return row

    async def expire_idle(self, *, provider: str, idle_before: Any) -> tuple[str, ...]:
        expired: list[str] = []
        for conversation in tuple(self.idle):
            row = self.active_rows.pop(conversation)
            self.expired_rows[conversation] = replace(row, status="expired")
            if row.container_id is not None:
                expired.append(row.container_id)
        self.idle.clear()
        return tuple(expired)

    async def active_container_ids(self, *, provider: str) -> frozenset[str]:
        return frozenset(
            row.container_id for row in self.active_rows.values() if row.container_id
        )


class FakeArtifacts:
    def __init__(self, sources: dict[str, WorkspaceSource] | None = None) -> None:
        self.sources = sources or {}
        self.generated: list[dict[str, Any]] = []

    async def source_file(self, _: WorkspaceAccess, document_id: UUID) -> WorkspaceSource:
        return self.sources[str(document_id)]

    async def record_generated(self, _: WorkspaceAccess, **fields: Any) -> GeneratedArtifact:
        self.generated.append(fields)
        return GeneratedArtifact(
            artifact_id=UUID(int=44),
            name=f"workspaces/{UUID(int=1)}/artifacts/{UUID(int=44)}",
            display_name=fields["file_name"],
            file_name=fields["file_name"].rsplit("/", 1)[-1],
            mime_type=fields["mime_type"],
            revision=len(self.generated),
            size_bytes=len(fields["data"]),
            update_time=datetime(2026, 10, 15, tzinfo=UTC),
        )


def _access() -> WorkspaceAccess:
    # The fakes below never consult the authorizer, so it has no database.
    return WorkspaceAccess(Principal(uuid4()), uuid4(), Authorizer(None))  # type: ignore[arg-type]


async def _started(
    docker: Any, sessions: FakeSessions, **overrides: Any
) -> DockerSandbox:
    sandbox = DockerSandbox(
        SandboxConfig(**{"warm_pool_size": 2, **overrides}),
        sessions=sessions,  # type: ignore[arg-type]
        client_factory=lambda: docker,
        reap_interval_seconds=3600,
    )
    await sandbox.start()
    await _pool_filled(docker, overrides.get("warm_pool_size", 2))
    return sandbox


async def _pool_filled(docker: FakeDocker, size: int) -> None:
    for _ in range(200):
        if len(docker.warm()) >= size:
            return
        await asyncio.sleep(0.01)
    raise AssertionError("warm pool was not replenished")


_SKILLS = (
    ("xlsx/SKILL.md", b"---\nname: xlsx\ndescription: Workbooks\n---\nBody\n"),
    ("xlsx/scripts/verify.py", b"print('ok')\n"),
)


def _workspace(
    sandbox: DockerSandbox,
    sessions: FakeSessions,
    conversation_id: UUID,
    artifacts: FakeArtifacts | None = None,
) -> SandboxWorkspace:
    return SandboxWorkspace(
        access=_access(),
        conversation_id=conversation_id,
        sandbox=sandbox,
        sessions=sessions,  # type: ignore[arg-type]
        artifacts=artifacts or FakeArtifacts(),  # type: ignore[arg-type]
        max_export_bytes=1024,
        skills=lambda: _SKILLS,
    )


# -- Pool and reuse -------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_claimed_container_is_never_reused_by_another_conversation() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    sandbox = await _started(docker, sessions)
    first_conversation, second_conversation = uuid4(), uuid4()
    try:
        warm_before = {container.id for container in docker.warm()}
        await _workspace(sandbox, sessions, first_conversation).run_commands(
            ("echo a",), timeout_seconds=None
        )
        await _workspace(sandbox, sessions, second_conversation).run_commands(
            ("echo b",), timeout_seconds=None
        )
        await _pool_filled(docker, 2)

        first = sessions.active_rows[first_conversation].container_id
        second = sessions.active_rows[second_conversation].container_id
        # Both claims were served warm: no container was started on the request.
        assert {first, second} == warm_before
        assert first != second
        # The pool was replenished with fresh containers, never the claimed ones.
        assert {container.id for container in docker.warm()}.isdisjoint({first, second})
        assert {container.name for container in docker.claimed()} == {
            f"bomesh-sandbox-{sessions.active_rows[first_conversation].id}",
            f"bomesh-sandbox-{sessions.active_rows[second_conversation].id}",
        }
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_the_same_conversation_reuses_its_container_across_requests() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    sandbox = await _started(docker, sessions)
    conversation = uuid4()
    try:
        await _workspace(sandbox, sessions, conversation).run_commands(
            ("echo one",), timeout_seconds=None
        )
        await _pool_filled(docker, 2)
        started = len(docker.run_kwargs)
        await _workspace(sandbox, sessions, conversation).run_commands(
            ("echo two",), timeout_seconds=None
        )

        container = sessions.active_rows[conversation].container_id
        assert [command for _, command in docker.commands] == ["echo one", "echo two"]
        assert {owner for owner, _ in docker.commands} == {container}
        assert len(docker.run_kwargs) == started
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_containers_are_isolated_and_resource_limited() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    sandbox = await _started(docker, sessions, warm_pool_size=1, memory="512m", cpus=0.5)
    try:
        kwargs = docker.run_kwargs[0]
        assert kwargs["network_mode"] == "none"
        assert kwargs["user"] == "sandbox"
        assert kwargs["cap_drop"] == ["ALL"]
        assert kwargs["security_opt"] == ["no-new-privileges"]
        assert kwargs["privileged"] is False
        assert (kwargs["mem_limit"], kwargs["nano_cpus"], kwargs["pids_limit"]) == (
            "512m",
            500_000_000,
            256,
        )
        assert kwargs["command"] == ["sleep", "infinity"]
        assert kwargs["labels"]["bomesh.sandbox"] == "1"
    finally:
        await sandbox.aclose()


def _workbook() -> bytes:
    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["month", "total"])
    sheet.append(["Jan", 10])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


@pytest.mark.asyncio
async def test_a_lost_container_is_rebuilt_from_the_durable_manifest() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    revenue_id = str(UUID(int=33))
    workbook = _workbook()
    artifacts = FakeArtifacts({
        revenue_id: WorkspaceSource(
            document_id=revenue_id, title="Revenue", file_name="revenue.xlsx",
            mime_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            data=workbook,
        ),
    })
    sandbox = await _started(docker, sessions)
    conversation = uuid4()
    try:
        workspace = _workspace(sandbox, sessions, conversation, artifacts)
        materialized = await workspace.materialize_resource(
            ResourceRef(id=revenue_id, name="revenue.xlsx", mime_type="application/xlsx")
        )
        old = sessions.active_rows[conversation].container_id
        docker.containers.get(old).remove(force=True)

        await _workspace(sandbox, sessions, conversation, artifacts).run_commands(
            ("cat ~/inputs/revenue.csv",), timeout_seconds=None
        )

        new = sessions.active_rows[conversation].container_id
        # The original and its per-sheet CSV sit side by side in ~/inputs.
        assert materialized.paths == ("~/inputs/revenue.xlsx", "~/inputs/revenue.csv")
        assert new != old
        rebuilt = docker.containers.get(new)
        assert rebuilt.files == {
            "inputs/revenue.xlsx": workbook,
            "inputs/revenue.csv": b"month,total\nJan,10\n",
            # The skills come back with every newly bound container.
            "/skills/xlsx/SKILL.md": _SKILLS[0][1],
            "/skills/xlsx/scripts/verify.py": _SKILLS[1][1],
        }
        # Inputs are root-owned and read-only for the sandbox user.
        assert rebuilt.owners["inputs"] == (0, 0o555)
        assert rebuilt.owners["inputs/revenue.xlsx"] == (0, 0o444)
        assert rebuilt.owners["inputs/revenue.csv"] == (0, 0o444)
        assert sessions.active_rows[conversation].materialized_files == (
            SandboxMaterializedFile(path="inputs/revenue.xlsx", resource_id=revenue_id),
            SandboxMaterializedFile(path="inputs/revenue.csv", resource_id=revenue_id),
        )
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_a_bound_container_gets_the_file_layout_and_read_only_skills() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    sandbox = await _started(docker, sessions)
    conversation = uuid4()
    try:
        workspace = _workspace(sandbox, sessions, conversation)
        assert workspace.bound is False
        await workspace.run_commands(("true",), timeout_seconds=None)
        assert workspace.bound is True
        container = docker.containers.get(sessions.active_rows[conversation].container_id)

        assert {key: container.owners[key] for key in (
            "inputs", "work", "work/.tool-output", "outputs",
            "/skills", "/skills/xlsx", "/skills/xlsx/scripts",
            "/skills/xlsx/SKILL.md", "/skills/xlsx/scripts/verify.py",
        )} == {
            "inputs": (0, 0o555),
            "work": (1000, 0o755),
            "work/.tool-output": (1000, 0o755),
            "outputs": (1000, 0o755),
            "/skills": (0, 0o555),
            "/skills/xlsx": (0, 0o555),
            "/skills/xlsx/scripts": (0, 0o555),
            "/skills/xlsx/SKILL.md": (0, 0o444),
            "/skills/xlsx/scripts/verify.py": (0, 0o555),
        }
        # Layout and skills arrive in one archive copy, before the command.
        assert docker.archives == ["/"]

        # A later request reuses the container without laying it out again.
        await _workspace(sandbox, sessions, conversation).run_commands(
            ("true",), timeout_seconds=None
        )
        assert docker.archives == ["/"]
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_the_reaper_removes_idle_containers_and_orphans() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    sandbox = await _started(docker, sessions)
    idle_conversation = uuid4()
    try:
        await _workspace(sandbox, sessions, idle_conversation).run_commands(
            ("true",), timeout_seconds=None
        )
        idle = sessions.active_rows[idle_conversation].container_id
        sessions.idle.add(idle_conversation)

        await sandbox.reap_once()

        assert idle in docker.removed
        assert idle_conversation in sessions.expired_rows
        assert docker.claimed() == []
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_without_docker_the_sandbox_is_simply_unavailable() -> None:
    def broken() -> Any:
        from docker.errors import DockerException

        raise DockerException("no daemon")

    sandbox = DockerSandbox(
        SandboxConfig(), sessions=FakeSessions(), client_factory=broken  # type: ignore[arg-type]
    )
    await sandbox.start()
    try:
        assert sandbox.available is False
    finally:
        await sandbox.aclose()


class MissingImage:
    """An image store without the sandbox image; ``pull`` adds it unless told to fail."""

    def __init__(self, *, pull_error: Exception | None = None) -> None:
        self.present: set[str] = set()
        self.pulled: list[tuple[str, dict[str, str] | None]] = []
        self._pull_error = pull_error

    def get(self, image: str) -> str:
        from docker.errors import ImageNotFound

        if image not in self.present:
            raise ImageNotFound(f"no image {image}")
        return image

    def pull(self, image: str, auth_config: dict[str, str] | None = None) -> str:
        self.pulled.append((image, auth_config))
        if self._pull_error is not None:
            raise self._pull_error
        self.present.add(image)
        return image


@pytest.mark.asyncio
async def test_a_missing_image_is_pulled_with_the_registry_login_before_tools_are_offered() -> None:
    docker = FakeDocker()
    docker.images = MissingImage()
    sandbox = DockerSandbox(
        SandboxConfig(
            image="registry.example/sandbox:sha-1",
            warm_pool_size=1,
            registry_username="robot",
            registry_password="secret",
        ),
        sessions=FakeSessions(),  # type: ignore[arg-type]
        client_factory=lambda: docker,
        reap_interval_seconds=3600,
    )
    await sandbox.start()
    try:
        await _pool_filled(docker, 1)
        assert docker.images.pulled == [
            ("registry.example/sandbox:sha-1", {"username": "robot", "password": "secret"})
        ]
        assert sandbox.available is True
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_an_image_that_cannot_be_pulled_leaves_the_sandbox_unavailable() -> None:
    from docker.errors import APIError

    docker = FakeDocker()
    docker.images = MissingImage(pull_error=APIError("denied"))
    sandbox = DockerSandbox(
        SandboxConfig(warm_pool_size=1),
        sessions=FakeSessions(),  # type: ignore[arg-type]
        client_factory=lambda: docker,
        reap_interval_seconds=3600,
    )
    await sandbox.start()
    try:
        assert docker.images.pulled == [(SandboxConfig().image, None)]
        assert sandbox.available is False
        assert docker.warm() == []
    finally:
        await sandbox.aclose()


# -- Commands and output --------------------------------------------------------


@pytest.mark.asyncio
async def test_a_command_past_its_timeout_reports_timed_out() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    docker.script["sleep 5"] = (b"", b"", 124, 0.6)
    docker.script["echo after"] = (b"after\n", b"", 0, 0.0)
    sandbox = await _started(docker, sessions)
    try:
        run = await _workspace(sandbox, sessions, uuid4()).run_commands(
            ("sleep 5", "echo after"), timeout_seconds=1
        )

        assert run.results[0].timed_out is True
        assert run.results[0].exit_code is None
        assert run.results[1] == ShellCommandResult(
            command="echo after", stdout="after\n", stderr="", exit_code=0
        )
        assert run.failed is True
        assert run.changed_files == ("report.csv",)
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_long_output_keeps_head_and_tail_and_names_the_spill_file() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    noisy = b"START\n" + b"line\n" * 10_000 + b"END"
    docker.script["python3 noisy.py"] = (noisy, b"Traceback\nValueError: bad\n", 1, 0.0)
    sandbox = await _started(docker, sessions, max_output_characters=2_000)
    conversation = uuid4()
    try:
        run = await _workspace(sandbox, sessions, conversation).run_commands(
            ("python3 noisy.py",), timeout_seconds=None
        )

        result = run.results[0]
        assert result.stdout.startswith("START")
        assert result.stdout.endswith("END")
        assert "bytes truncated" in result.stdout
        assert len(result.stdout) < 1_100
        assert result.stderr == "Traceback\nValueError: bad\n"
        assert result.exit_code == 1
        # The cut stream names its full copy and how many lines were left out.
        assert result.stdout_path is not None
        assert re.fullmatch(r"~/work/\.tool-output/[0-9a-f]{8}-0\.out", result.stdout_path)
        assert result.stdout_omitted_lines == 10_001 - 79 - 120
        assert (result.stderr_path, result.stderr_omitted_lines) == (None, 0)
        container = docker.containers.get(sessions.active_rows[conversation].container_id)
        assert container.files[result.stdout_path.removeprefix("~/")] == noisy
        payload = result.payload()
        assert payload["stdout_full"] == result.stdout_path
        assert payload["stdout_omitted_lines"] == result.stdout_omitted_lines
        assert "stderr_full" not in payload and "stderr_omitted_lines" not in payload
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_commands_run_in_work_with_one_exec_each() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    sandbox = await _started(docker, sessions)
    try:
        await _workspace(sandbox, sessions, uuid4()).run_commands(
            ("pwd", "ls"), timeout_seconds=7
        )

        runs = [argv for argv in docker.api.argvs if argv[0] != "find"]
        assert [argv[-1] for argv in runs] == ["pwd", "ls"]
        for index, argv in enumerate(runs):
            assert argv[:2] == ["bash", "-c"]
            assert "cd /home/sandbox/work" in argv[2]
            # Only the first command stamps the batch start for changed files.
            assert argv[4:6] == ["1" if index == 0 else "0", "7"]
            assert argv[6].startswith("/home/sandbox/work/.tool-output/")
            assert argv[6].endswith(f"-{index}.out")
            assert argv[7] == argv[6].removesuffix(".out") + ".err"
        assert all(kwargs["user"] == "sandbox" for kwargs in docker.api.exec_kwargs)
        # changed_files ignores hidden paths, the spill directory included.
        find = next(argv for argv in docker.api.argvs if argv[0] == "find")
        assert find[find.index("-not") + 1 : find.index("-not") + 3] == ["-path", "*/.*"]
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_a_kill_before_the_deadline_is_not_a_timeout() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    docker.script["python3 big.py"] = (b"", b"Killed\n", 137, 0.0)
    sandbox = await _started(docker, sessions)
    try:
        run = await _workspace(sandbox, sessions, uuid4()).run_commands(
            ("python3 big.py",), timeout_seconds=30
        )

        assert (run.results[0].timed_out, run.results[0].exit_code) == (False, 137)
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_concurrent_calls_on_one_workspace_never_interleave() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    docker.script["first"] = (b"", b"", 0, 0.2)
    docker.script["second"] = (b"", b"", 0, 0.0)
    sandbox = await _started(docker, sessions)
    try:
        workspace = _workspace(sandbox, sessions, uuid4())
        await asyncio.gather(
            workspace.run_commands(("first",), timeout_seconds=None),
            workspace.run_commands(("second",), timeout_seconds=None),
        )

        assert docker.events == [
            ("start", "first"), ("end", "first"), ("start", "second"), ("end", "second"),
        ]
        assert len(docker.claimed()) == 1
    finally:
        await sandbox.aclose()


def test_the_run_shell_observation_is_json_that_fits_the_tool_budget() -> None:
    run = ShellRun(
        results=(
            ShellCommandResult(command="a", stdout="\n" * 6_000, stderr="", exit_code=0),
            ShellCommandResult(command="b", stdout="", stderr='"' * 6_000, exit_code=2),
        ),
        changed_files=("out.csv",),
    )

    rendered = _render(run, 2_000)
    payload = json.loads(rendered)

    assert len(rendered) <= 2_000
    assert [result["exit_code"] for result in payload["results"]] == [0, 2]
    assert payload["changed_files"] == ["out.csv"]
    assert "truncated" in payload["results"][1]["stderr"]


# -- Paths and export -----------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    ["../etc/passwd", "/etc/passwd", "out/../../x", "~/../x", "a//b", "", "a\\b", "x\x00"],
)
def test_sandbox_paths_cannot_escape_the_home_directory(path: str) -> None:
    with pytest.raises(ArtifactValidationError):
        sandbox_path(path)


def test_home_relative_spellings_name_the_same_file() -> None:
    assert sandbox_path("~/out/report.csv") == "out/report.csv"
    assert sandbox_path("/home/sandbox/out/report.csv") == "out/report.csv"
    assert sandbox_path(" out/report.csv ") == "out/report.csv"


def test_skills_paths_are_accepted_only_for_reads() -> None:
    assert sandbox_path("/skills/xlsx/SKILL.md", allow_skills=True) == "/skills/xlsx/SKILL.md"
    with pytest.raises(ArtifactValidationError):
        sandbox_path("/skills/xlsx/SKILL.md")
    for path in ("/skills/../etc/passwd", "/skillsx/a", "/etc/passwd"):
        with pytest.raises(ArtifactValidationError):
            sandbox_path(path, allow_skills=True)


@pytest.mark.asyncio
async def test_read_and_write_files_respect_the_read_only_areas() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    sandbox = await _started(docker, sessions)
    conversation = uuid4()
    try:
        workspace = _workspace(sandbox, sessions, conversation)
        written = await workspace.write_file("~/work/notes/plan.md", b"# Plan\n")
        container = docker.containers.get(sessions.active_rows[conversation].container_id)

        assert written == "~/work/notes/plan.md"
        assert container.files["work/notes/plan.md"] == b"# Plan\n"
        assert container.owners["work/notes"] == (1000, 0o755)
        assert container.owners["work/notes/plan.md"] == (1000, 0o644)
        assert await workspace.read_file("work/notes/plan.md", max_bytes=100) == b"# Plan\n"
        assert await workspace.read_file("/skills/xlsx/SKILL.md", max_bytes=1_000) == (
            _SKILLS[0][1]
        )
        with pytest.raises(ArtifactValidationError, match="byte limit"):
            await workspace.read_file("~/work/notes/plan.md", max_bytes=3)
        with pytest.raises(ArtifactValidationError, match="does not exist"):
            await workspace.read_file("/skills/pdf/SKILL.md", max_bytes=1_000)
        for refused in ("~/inputs/revenue.csv", "inputs", "/skills/xlsx/SKILL.md"):
            with pytest.raises(ArtifactValidationError, match="read-only"):
                await workspace.write_file(refused, b"x")
        with pytest.raises(ArtifactValidationError):
            await workspace.write_file("/etc/passwd", b"x")
        assert container.files["/skills/xlsx/SKILL.md"] == _SKILLS[0][1]
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_pdf_pages_render_in_the_sandbox_four_at_most() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    docker.pdf_pages = {page: f"png {page}".encode() for page in range(1, 7)}
    docker.pdf_pages[7] = b"x" * (4 * 1024 * 1024 + 1)
    sandbox = await _started(docker, sessions)
    try:
        workspace = _workspace(sandbox, sessions, uuid4())

        pages = await workspace.render_pdf_pages("~/inputs/report.pdf", first=2, last=5)

        assert pages == tuple((page, f"png {page}".encode()) for page in range(2, 6))
        assert docker.rendered == [("/home/sandbox/inputs/report.pdf", 2, 5)]
        render = next(argv for argv in docker.api.argvs if argv[3] == "bomesh-render")
        assert "pdftoppm -r 110 -png" in render[2]
        with pytest.raises(ArtifactValidationError, match="at most 4 pages"):
            await workspace.render_pdf_pages("~/inputs/report.pdf", first=1, last=5)
        with pytest.raises(ArtifactValidationError):
            await workspace.render_pdf_pages("~/inputs/report.pdf", first=0, last=1)
        with pytest.raises(ArtifactValidationError, match="larger than"):
            await workspace.render_pdf_pages("~/inputs/report.pdf", first=7, last=7)
        assert len(docker.rendered) == 2
    finally:
        await sandbox.aclose()


@pytest.mark.asyncio
async def test_export_reads_an_output_file_and_rejects_other_or_bad_ones() -> None:
    docker, sessions = FakeDocker(), FakeSessions()
    artifacts = FakeArtifacts()
    sandbox = await _started(docker, sessions)
    conversation = uuid4()
    try:
        workspace = _workspace(sandbox, sessions, conversation, artifacts)
        with pytest.raises(ArtifactValidationError, match="no files yet"):
            await workspace.promote_file("outputs/report.csv", summary="Saved", source_ids=())
        await workspace.run_commands(("true",), timeout_seconds=None)
        container = docker.containers.get(sessions.active_rows[conversation].container_id)
        container.files["outputs/report.csv"] = b"month,total\n"
        container.files["outputs/big.bin"] = b"0" * 2_048
        container.files["work/draft.csv"] = b"draft\n"
        container.files["report.csv"] = b"month,total\n"

        source = uuid4()
        exported = await workspace.promote_file(
            "~/outputs/report.csv",
            summary="Saved",
            source_ids=(str(source), "ref_9", str(source)),
        )

        assert artifacts.generated[0]["data"] == b"month,total\n"
        # The artifact keeps the base name, so a re-export is a new revision.
        assert artifacts.generated[0]["file_name"] == "report.csv"
        # The documents the turn read become the file's sources (non-ids dropped).
        assert artifacts.generated[0]["source_ids"] == (source,)
        assert exported.name == "report.csv"
        assert workspace.artifacts == (exported,)
        draft = await workspace.promote_file("work/draft.csv", summary="Draft", source_ids=())
        assert draft.name == "draft.csv"
        for outside in ("report.csv", "~/inputs/revenue.csv"):
            with pytest.raises(ArtifactValidationError, match="from ~/outputs/"):
                await workspace.promote_file(outside, summary="Saved", source_ids=())
        with pytest.raises(ArtifactValidationError, match="byte limit"):
            await workspace.promote_file("outputs/big.bin", summary="Saved", source_ids=())
        with pytest.raises(ArtifactValidationError, match="does not exist"):
            await workspace.promote_file("outputs/missing.csv", summary="Saved", source_ids=())
    finally:
        await sandbox.aclose()


# -- Real Docker ----------------------------------------------------------------


def _docker_with_image() -> bool:
    try:
        import docker

        client = docker.from_env()
        try:
            client.images.get(SandboxConfig().image)
        finally:
            client.close()
    except Exception:  # noqa: BLE001 - no daemon or no image: skip
        return False
    return True


@pytest.mark.asyncio
@pytest.mark.skipif(not _docker_with_image(), reason="Docker and the sandbox image are required")
async def test_real_docker_claim_run_python_and_export() -> None:
    sessions = FakeSessions()
    artifacts = FakeArtifacts()
    sandbox = DockerSandbox(
        SandboxConfig(warm_pool_size=1), sessions=sessions  # type: ignore[arg-type]
    )
    await sandbox.start()
    conversation = uuid4()
    try:
        assert sandbox.available
        for _ in range(300):
            if sandbox._warm:
                break
            await asyncio.sleep(0.1)
        workspace = _workspace(sandbox, sessions, conversation, artifacts)
        workspace._max_export_bytes = 1_000_000

        started = time.monotonic()
        run = await workspace.run_commands(
            (
                (
                    "python3 -c \"import pandas as pd; pd.DataFrame({'a': [1, 2]})"
                    ".to_csv('out.csv', index=False); print('ok')\""
                ),
                (
                    "python3 -c \"import urllib.request; urllib.request.urlopen("
                    "'https://example.com', timeout=2)\" 2>/dev/null || echo offline"
                ),
                "whoami",
            ),
            timeout_seconds=30,
        )
        first_call_seconds = time.monotonic() - started
        exported = await workspace.promote_file("work/out.csv", summary="Saved", source_ids=())
        again = await _workspace(sandbox, sessions, conversation, artifacts).run_commands(
            ("cat out.csv",), timeout_seconds=None
        )
        layout = await workspace.run_commands(
            (
                "pwd",
                "touch ~/inputs/x 2>/dev/null || echo denied",
                "cat /skills/xlsx/SKILL.md",
                "seq 1 100000",
            ),
            timeout_seconds=None,
        )
        written = await workspace.write_file("outputs/notes/a.txt", b"hello\n")

        assert run.results[0].stdout.strip() == "ok", run.results[0].stderr
        assert "offline" in run.results[1].stdout
        assert run.results[2].stdout.strip() == "sandbox"
        assert "work/out.csv" in run.changed_files
        assert artifacts.generated[0]["data"] == b"a\n1\n2\n"
        assert exported.name == "out.csv"
        # The same conversation's container still has the file on a new request.
        assert again.results[0].stdout == "a\n1\n2\n"
        assert [result.stdout for result in layout.results[:3]] == [
            "/home/sandbox/work\n", "denied\n", _SKILLS[0][1].decode(),
        ], [result.stderr for result in layout.results]
        spill = layout.results[3].stdout_path
        assert spill is not None and layout.results[3].stdout_omitted_lines > 90_000
        full = await workspace.read_file(spill, max_bytes=1_000_000)
        assert full == "".join(f"{n}\n" for n in range(1, 100_001)).encode()
        # Spill files never count as changed files.
        assert not any(".tool-output" in path for path in layout.changed_files)
        assert written == "~/outputs/notes/a.txt"
        assert await workspace.read_file(written, max_bytes=100) == b"hello\n"
        assert await workspace.read_file("/skills/xlsx/SKILL.md", max_bytes=1_000) == (
            _SKILLS[0][1]
        )
        # A warm claim keeps the first call well under a container start.
        assert first_call_seconds < 10
    finally:
        container_id = (
            sessions.active_rows[conversation].container_id
            if conversation in sessions.active_rows
            else None
        )
        if container_id is not None:
            await sandbox.discard(container_id)
        await sandbox.aclose()

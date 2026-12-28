"""Coordinate one request's sandbox container, files and artifact promotion."""

from __future__ import annotations

import asyncio
import logging
import mimetypes
from collections.abc import Awaitable, Callable
from pathlib import PurePosixPath
from typing import TypeVar
from uuid import UUID

from bomesh.agent import (
    ResourceRef,
    SandboxArtifact,
    SandboxMaterialization,
    ShellRun,
)
from bomesh.agent.execution import (
    INPUTS_DIR,
    OUTPUTS_DIR,
    SANDBOX_HOME,
    SKILLS_ROOT,
    WORK_DIR,
)
from bomesh.errors import NotFound, PermissionDenied
from bomesh.iam import WorkspaceAccess
from bomesh.services import (
    ArtifactValidationError,
    DocumentNotFoundError,
    SandboxManifestResource,
    SandboxMaterializedFile,
    SandboxSessionState,
    timestamp,
)
from bomesh.services.agent_runtime.docker_sandbox import (
    PROVIDER,
    DockerSandbox,
    SandboxContainerGone,
)
from bomesh.services.agent_runtime.sandbox_renditions import renditions
from bomesh.services.artifacts.artifact_store import ArtifactService
from bomesh.services.conversations.sandbox_session import SandboxSessionService

_log = logging.getLogger(__name__)

_INPUTS_PATH = f"{SANDBOX_HOME}/{INPUTS_DIR}"
#: Directories a deliverable may be exported from.
_EXPORTABLE = (f"{OUTPUTS_DIR}/", f"{WORK_DIR}/")
MAX_RENDERED_PAGES = 4
MAX_PAGE_IMAGE_BYTES = 4 * 1024 * 1024
_T = TypeVar("_T")


class SandboxWorkspace:
    """Use durable resources in the conversation's container without exposing it.

    The workspace is request-scoped. It binds a container only when a sandbox
    tool actually needs one, so ordinary chat never claims a container or
    creates a sandbox session. Container ids and host details never leave it.
    """

    def __init__(
        self,
        *,
        access: WorkspaceAccess,
        conversation_id: UUID,
        sandbox: DockerSandbox,
        sessions: SandboxSessionService,
        artifacts: ArtifactService,
        max_export_bytes: int,
        skills: Callable[[], tuple[tuple[str, bytes], ...]] | None = None,
    ) -> None:
        self._access = access
        self._conversation_id = conversation_id
        self._sandbox = sandbox
        self._sessions = sessions
        self._artifacts = artifacts
        self._max_export_bytes = max_export_bytes
        self._skills = skills
        self._state: SandboxSessionState | None = None
        self._container_id: str | None = None
        self._exported: dict[str, SandboxArtifact] = {}
        # Parallel tool calls may share this workspace; their container work
        # never interleaves.
        self._lock = asyncio.Lock()

    @property
    def guidance(self) -> str:
        return self._sandbox.guidance

    @property
    def artifacts(self) -> tuple[SandboxArtifact, ...]:
        return tuple(self._exported.values())

    @property
    def read_item_ids(self) -> tuple[str, ...]:
        # Files stay in the conversation's sandbox: any turn that uses it may read them again.
        files = self._state.materialized_files if self._state is not None and self.bound else ()
        return tuple(dict.fromkeys(file.resource_id for file in files))

    @property
    def bound(self) -> bool:
        """Whether this request already uses a container (no claim needed)."""

        return self._container_id is not None

    async def run_commands(
        self, commands: tuple[str, ...], *, timeout_seconds: int | None
    ) -> ShellRun:
        """Run a command batch in the conversation's container."""

        timeout = timeout_seconds or self._sandbox.default_timeout_seconds
        async with self._lock:
            return await self._in_container(
                lambda container_id: self._sandbox.run(
                    container_id, commands, timeout_seconds=timeout
                )
            )

    async def read_file(self, path: str, *, max_bytes: int) -> bytes:
        """Read one regular file below ``~`` or ``/skills``, size-capped."""

        target = sandbox_path(path, allow_skills=True)
        async with self._lock:
            return await self._in_container(
                lambda container_id: self._sandbox.read_file(
                    container_id, target, max_bytes=max_bytes
                )
            )

    async def write_file(self, path: str, content: bytes) -> str:
        """Write one file below ``~`` (parents created); return its ``~/`` path."""

        target = sandbox_path(path, allow_skills=True)
        if target == SKILLS_ROOT or target.startswith(f"{SKILLS_ROOT}/"):
            raise ArtifactValidationError(
                f"{SKILLS_ROOT} is read-only; copy the file to ~/{WORK_DIR}/ and "
                "change the copy"
            )
        if target == INPUTS_DIR or target.startswith(f"{INPUTS_DIR}/"):
            raise ArtifactValidationError(
                f"~/{INPUTS_DIR}/ is read-only; write under ~/{WORK_DIR}/ or "
                f"~/{OUTPUTS_DIR}/ instead"
            )
        async with self._lock:
            await self._in_container(
                lambda container_id: self._sandbox.write_tree(
                    container_id, SANDBOX_HOME, ((target, content),), read_only=False
                )
            )
        return f"~/{target}"

    async def render_pdf_pages(
        self, path: str, *, first: int, last: int
    ) -> tuple[tuple[int, bytes], ...]:
        """PNG images of PDF pages ``first..last`` (1-based), rendered in the sandbox."""

        target = sandbox_path(path, allow_skills=True)
        if first < 1 or last < first:
            raise ArtifactValidationError(
                "pages are numbered from 1 and the last page cannot come before the first"
            )
        if last - first + 1 > MAX_RENDERED_PAGES:
            raise ArtifactValidationError(
                f"render at most {MAX_RENDERED_PAGES} pages per call"
            )
        async with self._lock:
            return await self._in_container(
                lambda container_id: self._sandbox.render_pdf_pages(
                    container_id,
                    target,
                    first=first,
                    last=last,
                    max_page_bytes=MAX_PAGE_IMAGE_BYTES,
                )
            )

    async def materialize_resource(
        self, resource: ResourceRef
    ) -> SandboxMaterialization:
        """Copy one authorized Item into ``~/inputs`` read-only; return its paths."""

        async with self._lock:
            container_id = await self._container()
            state = self._bound_state()
            if not any(file.resource_id == resource.id for file in state.materialized_files):
                try:
                    await self._materialize(container_id, resource)
                except SandboxContainerGone:
                    self._container_id = None
                    container_id = await self._container()
                    if not any(
                        file.resource_id == resource.id
                        for file in self._bound_state().materialized_files
                    ):
                        await self._materialize(container_id, resource)
            return SandboxMaterialization(
                resource=resource,
                paths=tuple(
                    f"~/{file.path}"
                    for file in self._bound_state().materialized_files
                    if file.resource_id == resource.id
                ),
            )

    async def promote_file(
        self, file_name: str, *, summary: str, source_ids: tuple[str, ...]
    ) -> SandboxArtifact:
        """Export one sandbox file into the durable artifact lifecycle.

        Only files under ``~/outputs/`` or ``~/work/`` are exported; the
        artifact's file name is the base name, so exporting the same name again
        adds a revision. Its sources are ``source_ids`` (what the turn retrieved
        or was given) plus every resource materialized into the sandbox: the
        file may be built from any of them.
        """

        requested_name = sandbox_path(file_name)
        if not requested_name.startswith(_EXPORTABLE):
            raise ArtifactValidationError(
                f"export a file from ~/{OUTPUTS_DIR}/; write or copy it there first"
            )
        async with self._lock:
            return await self._promote(requested_name, summary, source_ids)

    async def _promote(
        self, requested_name: str, summary: str, source_ids: tuple[str, ...]
    ) -> SandboxArtifact:
        container_id = await self._existing_container()
        if container_id is None:
            raise ArtifactValidationError(
                "the sandbox has no files yet; create the file with run_shell first"
            )
        try:
            data = await self._sandbox.read_file(
                container_id, requested_name, max_bytes=self._max_export_bytes
            )
        except SandboxContainerGone as exc:
            self._container_id = None
            raise ArtifactValidationError(
                "the sandbox was reset and that file is gone; its durable inputs "
                "are restored on the next run_shell call, so recreate the file"
            ) from exc
        mime_type = mimetypes.guess_type(requested_name)[0] or "application/octet-stream"
        artifact = await self._artifacts.record_generated(
            self._access,
            conversation_id=self._conversation_id,
            file_name=PurePosixPath(requested_name).name,
            mime_type=mime_type,
            data=data,
            summary=summary,
            source_ids=self._sources(source_ids),
        )
        artifact_id = str(artifact.artifact_id)
        self._state = await self._sessions.record_resource(
            self._access,
            session_id=self._bound_state().id,
            resource=SandboxManifestResource(
                resource_id=artifact_id,
                name=artifact.file_name,
                mime_type=artifact.mime_type,
                size_bytes=artifact.size_bytes,
            ),
        )
        exported = SandboxArtifact(
            id=artifact_id,
            title=artifact.display_name,
            name=artifact.file_name,
            mime_type=artifact.mime_type,
            revision=artifact.revision,
            size_bytes=artifact.size_bytes,
            updated_at=timestamp(artifact.update_time),
        )
        # One entry per file, first-exported order, carrying its newest revision.
        self._exported[artifact_id] = exported
        return exported

    def _sources(self, source_ids: tuple[str, ...]) -> tuple[UUID, ...]:
        materialized = (
            tuple(file.resource_id for file in self._state.materialized_files)
            if self._state is not None
            else ()
        )
        sources: list[UUID] = []
        for value in dict.fromkeys((*source_ids, *materialized)):
            try:
                sources.append(UUID(value))
            except ValueError:
                continue
        return tuple(sources)

    async def _in_container(self, operation: Callable[[str], Awaitable[_T]]) -> _T:
        """Run ``operation`` on the conversation's container, rebinding once."""

        try:
            return await operation(await self._container())
        except SandboxContainerGone:
            # Removed underneath this request (reaper, daemon restart): rebuild
            # once from the durable manifest and retry there.
            self._container_id = None
            return await operation(await self._container())

    # -- Container binding ----------------------------------------------------

    async def _existing_container(self) -> str | None:
        """The bound container, without claiming one when there is none."""

        if self._container_id is not None:
            return self._container_id
        state = await self._sessions.active(
            self._access, conversation_id=self._conversation_id, provider=PROVIDER
        )
        if state is None:
            return None
        container_id = await self._sandbox.resolve(
            session_id=state.id, container_id=state.container_id
        )
        if container_id is not None and container_id == state.container_id:
            self._state = state
            self._container_id = container_id
        return self._container_id

    async def _container(self) -> str:
        """The conversation's running container, claiming and rebuilding as needed."""

        if self._container_id is not None:
            return self._container_id
        state = await self._sessions.ensure(
            self._access, conversation_id=self._conversation_id, provider=PROVIDER
        )
        async with self._sandbox.lock(state.id):
            container_id = await self._sandbox.resolve(
                session_id=state.id, container_id=state.container_id
            )
            if container_id is not None and container_id == state.container_id:
                self._state = state
                self._container_id = container_id
                return container_id
            claimed = container_id or await self._sandbox.claim(session_id=state.id)
            bound = await self._sessions.bind_container(
                self._access,
                session_id=state.id,
                container_id=claimed,
                replaces=state.container_id,
            )
            if bound.container_id != claimed and bound.container_id is not None:
                # Another process bound this session first; use its container.
                await self._sandbox.discard(claimed)
                self._state = bound
                self._container_id = bound.container_id
                return bound.container_id
            self._state = bound
            self._container_id = claimed
            await self._sandbox.prepare(claimed, skills=await self._skill_bundle())
            await self._rebuild(claimed, bound)
            return claimed

    async def _skill_bundle(self) -> tuple[tuple[str, bytes], ...]:
        if self._skills is None:
            return ()
        # The first call may read the skill files from disk.
        return await asyncio.to_thread(self._skills)

    async def _rebuild(self, container_id: str, state: SandboxSessionState) -> None:
        """Restore every durable input the conversation had in an earlier container."""

        manifest = list(state.manifest)
        previous = await self._sessions.recoverable(
            self._access, conversation_id=self._conversation_id, provider=PROVIDER
        )
        if previous is not None:
            known = {resource.resource_id for resource in manifest}
            manifest.extend(
                resource for resource in previous.manifest if resource.resource_id not in known
            )
        for resource in manifest:
            try:
                await self._materialize(
                    container_id,
                    ResourceRef(
                        id=resource.resource_id,
                        name=resource.name,
                        mime_type=resource.mime_type,
                        size_bytes=resource.size_bytes,
                    ),
                )
            except (
                ArtifactValidationError,
                DocumentNotFoundError,
                NotFound,
                PermissionDenied,
            ):
                # Deleted or no longer readable: it simply does not come back.
                _log.info("sandbox rebuild skipped resource %s", resource.resource_id)

    async def _materialize(self, container_id: str, resource: ResourceRef) -> None:
        try:
            resource_id = UUID(resource.id)
        except ValueError as exc:
            raise ArtifactValidationError("resource cannot be materialized") from exc
        source = await self._artifacts.source_file(self._access, resource_id)
        taken = {
            file.path
            for file in self._bound_state().materialized_files
            if file.resource_id != resource.id
        }
        # The original and its renditions sit side by side in ~/inputs.
        files = tuple(
            (_free_name(_base_name(name), taken, resource.id), data)
            for name, data in (
                (source.file_name, source.data),
                *(
                    (copy.file_name, copy.data)
                    for copy in renditions(source.file_name, source.data)
                ),
            )
        )
        await self._sandbox.write_tree(container_id, _INPUTS_PATH, files, read_only=True)
        self._state = await self._sessions.record_materialization(
            self._access,
            session_id=self._bound_state().id,
            container_id=container_id,
            resource=SandboxManifestResource(
                resource_id=resource.id,
                name=source.file_name,
                mime_type=source.mime_type,
                size_bytes=source.size_bytes,
            ),
            files=tuple(
                SandboxMaterializedFile(path=f"{INPUTS_DIR}/{name}", resource_id=resource.id)
                for name, _ in files
            ),
        )

    def _bound_state(self) -> SandboxSessionState:
        if self._state is None:
            raise RuntimeError("sandbox workspace has no bound session")
        return self._state


def sandbox_path(value: str, *, allow_skills: bool = False) -> str:
    """Normalize a model-supplied path to one relative to the sandbox home.

    ``~/x``, ``x`` and ``/home/sandbox/x`` name the same file. With
    ``allow_skills`` (reads), ``/skills/...`` is accepted too and returned
    absolute. Other absolute paths, ``..`` segments and control characters
    are rejected before any container call.
    """

    normalized = value.strip()
    skills = allow_skills and (
        normalized == SKILLS_ROOT or normalized.startswith(f"{SKILLS_ROOT}/")
    )
    if normalized.startswith("~/"):
        normalized = normalized[2:]
    elif normalized.startswith(f"{SANDBOX_HOME}/"):
        normalized = normalized[len(SANDBOX_HOME) + 1 :]
    elif skills:
        normalized = normalized[1:]
    if not normalized or "\\" in normalized or any(ord(char) < 32 for char in normalized):
        raise ArtifactValidationError("sandbox file path is invalid")
    path = PurePosixPath(normalized)
    if path.is_absolute():
        raise ArtifactValidationError(
            "use the file's path relative to the sandbox home directory (~)"
            + (f" or below {SKILLS_ROOT}" if allow_skills else "")
        )
    if any(part in {"", ".", ".."} for part in normalized.split("/")):
        raise ArtifactValidationError("sandbox file path is invalid")
    if len(normalized) > 255:
        raise ArtifactValidationError("sandbox file path is invalid")
    return f"/{normalized}" if skills else normalized


def _base_name(value: str) -> str:
    name = PurePosixPath(value.replace("\\", "/")).name.strip()
    name = "".join(char for char in name if ord(char) >= 32)
    if name in {"", ".", ".."}:
        return "file"
    return name[:200]


def _free_name(name: str, taken: set[str], resource_id: str) -> str:
    """Keep the original name unless another resource already uses it in ~/inputs."""

    chosen = name if f"{INPUTS_DIR}/{name}" not in taken else f"{resource_id[:8]}-{name}"
    taken.add(f"{INPUTS_DIR}/{chosen}")
    return chosen


__all__ = [
    "MAX_PAGE_IMAGE_BYTES",
    "MAX_RENDERED_PAGES",
    "SandboxWorkspace",
    "sandbox_path",
]

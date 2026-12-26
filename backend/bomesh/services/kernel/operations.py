"""Long-running operations (AIP-151): create, progress, complete and fail ``operations`` rows.

The method permission is checked on ``target`` (the resource name the
operation acts on) by the starting service; reads are own-only and served by
the Operations interface, which renders ``response`` from
``result_name`` (or, for an export, the CSV at
``bomesh.storage.keys.export_key(workspace_code, id)``) with the ``@type`` named in
:data:`OPERATION_TYPES` (``x-operation-info`` of ``openapi.yaml``).

The interface owning a verb registers its hooks in :data:`OPERATION_HANDLERS`
from the module that defines them (``artifacts.artifacts``,
``workspaces.workspaces``), so they exist whenever that module is imported:

- **result loader** (verbs whose result is a resource, ``result_name``):
  ``async (runtime, result_name) -> record``. The HTTP layer maps the record
  to the ``@type`` message (``api.dto.operations.register_response_message``).
  Exports need none.
- **cancel hook**: ``async (runtime, operation) -> None``, called after
  CancelOperation committed the cancellation, to signal the running work. A
  verb is cancellable exactly when it has one.
- **abandon hook**: ``async (runtime, operation) -> None``, called after the
  startup reconciler failed an operation whose process died, to restore the
  owning resource's state.

Work that later tries to settle a finished (cancelled, abandoned) operation
gets ``FailedPrecondition`` from :meth:`Operations.complete` / ``fail``.

**Activity.** While an operation runs in this process its work records what it
is doing as :class:`OperationStep` rows of an in-memory log
(:data:`OPERATION_ACTIVITY`), published to :meth:`Operations.watch` as
:class:`OperationEvent` (``step``, ``progress``, ``done``) for WatchOperation.
The job owner opens the log (``ArtifactService.start``); ``complete`` and
``fail`` end it when their transaction commits — so a watcher reading the
operation on ``done`` sees it finished — and the log is dropped
:data:`ACTIVITY_RETENTION` later. Nothing of it is stored.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal
from uuid import UUID

from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.models import Operation
from bomesh.errors import FailedPrecondition, ServiceError, rpc_status
from bomesh.iam.authorizer import Principal

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime

Verb = Literal[
    "createWorkspace",
    "exportAuditEvents",
    "exportUsage",
    "createArtifact",
    "reviseArtifact",
    "publishConceptScheme",
]

#: Finished operations are deleted this long after ``finished_at``.
RETENTION = timedelta(days=30)
#: A finished operation's activity log is kept this long for late watchers.
ACTIVITY_RETENTION = timedelta(seconds=60)

StepKind = Literal["READ", "SEARCH", "OUTLINE", "WRITE", "CHECK", "SAVE"]
StepState = Literal["RUNNING", "DONE", "FAILED"]


@dataclass(frozen=True, slots=True)
class StepCount:
    """Progress inside a step: questions written, questions solved, cells filled."""

    done: int
    total: int


@dataclass(frozen=True, slots=True)
class OperationStep:
    """One thing the work of an operation did (``OperationStep`` of WatchOperation).

    ``id`` is the step's sequence within its operation; a later record with the
    same id replaces the earlier one (a newer ``state``, ``count`` or ``items``).
    """

    id: str
    kind: StepKind
    state: StepState
    start_time: datetime
    #: The document, chapter, question or query the step is about.
    subject: str | None = None
    count: StepCount | None = None
    #: Resource names of the documents read or found, only ones the caller can read.
    items: tuple[str, ...] = ()
    end_time: datetime | None = None


@dataclass(frozen=True, slots=True)
class OperationEvent:
    """What a watcher receives: a step (new or updated), a progress write, or the end."""

    type: Literal["step", "progress", "done"]
    step: OperationStep | None = None
    percent: int | None = None


class _ActivityLog:
    """The steps of one operation, in first-appearance order, and who is listening."""

    __slots__ = ("done", "percent", "steps", "subscribers")

    def __init__(self) -> None:
        self.steps: dict[str, OperationStep] = {}
        self.percent = 0
        self.done = False
        self.subscribers: set[asyncio.Queue[OperationEvent]] = set()

    def publish(self, event: OperationEvent) -> None:
        for queue in self.subscribers:
            queue.put_nowait(event)


class OperationActivity:
    """The in-memory activity logs of the operations running in this process."""

    def __init__(self, *, retention: timedelta = ACTIVITY_RETENTION) -> None:
        self._logs: dict[UUID, _ActivityLog] = {}
        self._retention = retention.total_seconds()

    def open(self, operation_id: UUID) -> None:
        """Start the log of an operation whose work runs here (idempotent)."""
        self._logs.setdefault(operation_id, _ActivityLog())

    def is_open(self, operation_id: UUID) -> bool:
        """Whether the operation's work runs (or has just run) in this process."""
        return operation_id in self._logs

    def step(self, operation_id: UUID, step: OperationStep) -> None:
        """Record ``step`` (replacing the record with its id) and tell every watcher."""
        log = self._logs.setdefault(operation_id, _ActivityLog())
        if log.done:
            return
        log.steps[step.id] = step
        log.publish(OperationEvent("step", step=step))

    def progress(self, operation_id: UUID, percent: int) -> None:
        log = self._logs.get(operation_id)
        if log is None or log.done or percent == log.percent:
            return
        log.percent = percent
        log.publish(OperationEvent("progress", percent=percent))

    def finish(self, operation_id: UUID, *, succeeded: bool) -> None:
        """End the log: a step still running is DONE when the operation ``succeeded``
        (its last save) and FAILED otherwise (a failure, a cancellation); then ``done``
        goes out and the log is dropped after the retention."""
        log = self._logs.get(operation_id)
        if log is None or log.done:
            return
        log.done = True
        now = datetime.now(UTC)
        for step in list(log.steps.values()):
            if step.state == "RUNNING":
                ended = replace(step, state="DONE" if succeeded else "FAILED", end_time=now)
                log.steps[step.id] = ended
                log.publish(OperationEvent("step", step=ended))
        log.publish(OperationEvent("done"))
        asyncio.get_running_loop().call_later(self._retention, self._logs.pop, operation_id, None)

    async def watch(self, operation_id: UUID) -> AsyncIterator[OperationEvent]:
        """Every step recorded so far (latest record of each, in order), then the live
        events until ``done``; a finished log gives ``done`` alone; no log gives nothing."""
        log = self._logs.get(operation_id)
        if log is None:
            return
        if log.done:
            yield OperationEvent("done")
            return
        queue: asyncio.Queue[OperationEvent] = asyncio.Queue()
        log.subscribers.add(queue)
        try:
            for step in list(log.steps.values()):
                yield OperationEvent("step", step=step)
            while True:
                event = await queue.get()
                yield event
                if event.type == "done":
                    return
        finally:
            log.subscribers.discard(queue)


#: The process-wide activity logs.
OPERATION_ACTIVITY = OperationActivity()


@dataclass(frozen=True, slots=True)
class OperationTypes:
    """Message names of ``Operation.response`` and ``Operation.metadata``."""

    response: str
    metadata: str


OPERATION_TYPES: dict[str, OperationTypes] = {
    "createWorkspace": OperationTypes("Workspace", "CreateWorkspaceMetadata"),
    "exportAuditEvents": OperationTypes("WorkspaceExportResponse", "WorkspaceExportMetadata"),
    "exportUsage": OperationTypes("WorkspaceExportResponse", "WorkspaceExportMetadata"),
    "createArtifact": OperationTypes("Artifact", "ArtifactOperationMetadata"),
    "reviseArtifact": OperationTypes("Artifact", "ArtifactOperationMetadata"),
    "publishConceptScheme": OperationTypes(
        "ConceptSchemeVersion", "PublishConceptSchemeMetadata"
    ),
}


def operation_name(operation_id: UUID) -> str:
    return f"operations/{operation_id}"


#: Loads the resource an operation produced (``result_name``), unauthorized: reads are own-only.
ResultLoader = Callable[["AppRuntime", str], Awaitable[Any]]
#: Signals or repairs the work of one operation (cancel and abandon hooks).
OperationHook = Callable[["AppRuntime", Operation], Awaitable[None]]


class OperationHandlers:
    """Per-verb result loaders, cancel hooks and abandon hooks."""

    def __init__(self) -> None:
        self._loaders: dict[str, ResultLoader] = {}
        self._cancel_hooks: dict[str, OperationHook] = {}
        self._abandon_hooks: dict[str, OperationHook] = {}

    def register_result(self, verb: Verb, loader: ResultLoader) -> None:
        self._loaders[verb] = loader

    def register_cancel(self, verb: Verb, hook: OperationHook) -> None:
        self._cancel_hooks[verb] = hook

    def register_abandon(self, verb: Verb, hook: OperationHook) -> None:
        self._abandon_hooks[verb] = hook

    def result_loader(self, verb: str) -> ResultLoader | None:
        return self._loaders.get(verb)

    def cancel_hook(self, verb: str) -> OperationHook | None:
        return self._cancel_hooks.get(verb)

    def abandon_hook(self, verb: str) -> OperationHook | None:
        return self._abandon_hooks.get(verb)

    def snapshot(self) -> Mapping[str, dict[str, Any]]:
        """A copy of every registration (tests restore it with :meth:`restore`)."""
        return {
            "loaders": dict(self._loaders),
            "cancel": dict(self._cancel_hooks),
            "abandon": dict(self._abandon_hooks),
        }

    def restore(self, snapshot: Mapping[str, dict[str, Any]]) -> None:
        self._loaders = dict(snapshot["loaders"])
        self._cancel_hooks = dict(snapshot["cancel"])
        self._abandon_hooks = dict(snapshot["abandon"])


#: The process-wide registry.
OPERATION_HANDLERS = OperationHandlers()


class Operations:
    """Operation lifecycle inside the caller's transaction (and the activity log beside it)."""

    def __init__(self, session: AsyncSession, *, activity: OperationActivity = OPERATION_ACTIVITY) -> None:
        self._session = session
        self._activity = activity

    async def create(
        self,
        principal: Principal,
        *,
        verb: Verb,
        target: str,
        workspace_id: UUID | None,
    ) -> Operation:
        """Start an operation owned by ``principal`` acting on ``target`` (a resource name)."""
        now = datetime.now(UTC)
        operation = Operation(
            user_id=principal.user_id,
            tenant_id=workspace_id,
            verb=verb,
            target=target,
            created_at=now,
            expires_at=now + RETENTION,
        )
        self._session.add(operation)
        await self._session.flush()
        return operation

    async def progress(self, operation_id: UUID, percent: int) -> Operation:
        operation = await self._running(operation_id)
        operation.progress_percent = max(0, min(100, percent))
        await self._session.flush()
        self._activity.progress(operation_id, operation.progress_percent)
        return operation

    @staticmethod
    def step(operation_id: UUID, step: OperationStep) -> None:
        """Record (or update) one step of the operation's work for its watchers."""
        OPERATION_ACTIVITY.step(operation_id, step)

    @staticmethod
    def watch(operation_id: UUID) -> AsyncIterator[OperationEvent]:
        """The recorded steps, then the live events of an operation running here (:class:`OperationActivity`)."""
        return OPERATION_ACTIVITY.watch(operation_id)

    async def complete(
        self,
        operation_id: UUID,
        *,
        result_name: str | None = None,
        result_expires_at: datetime | None = None,
    ) -> Operation:
        """Finish successfully with the response's resource name, or an export's expiry.

        An export's CSV is ``export_key(operation.workspace_code, operation.id)``,
        already stored by the caller.
        """
        if (result_name is None) == (result_expires_at is None):
            raise ValueError("an operation result is exactly one of a name or an export expiry")
        operation = await self._running(operation_id)
        operation.result_name = result_name
        operation.result_expires_at = result_expires_at
        operation.progress_percent = 100
        self._finish(operation, succeeded=True)
        await self._session.flush()
        return operation

    async def fail(self, operation_id: UUID, error: ServiceError) -> Operation:
        """Finish with a user-safe ``google.rpc.Status`` (also used for cancellation)."""
        operation = await self._running(operation_id)
        operation.error = rpc_status(error)
        self._finish(operation, succeeded=False)
        await self._session.flush()
        return operation

    async def _running(self, operation_id: UUID) -> Operation:
        operation = await self._session.scalar(
            select(Operation).where(Operation.id == operation_id).with_for_update()
        )
        if operation is None:
            raise LookupError(f"operation {operation_id} does not exist")
        if operation.finished_at is not None:
            raise FailedPrecondition("The operation has already finished.")
        return operation

    def _finish(self, operation: Operation, *, succeeded: bool) -> None:
        operation.finished_at = datetime.now(UTC)
        operation.expires_at = operation.finished_at + RETENTION
        activity, operation_id = self._activity, operation.id
        # Watchers learn of the end once it is committed, so their read of the operation sees it.
        event.listen(
            self._session.sync_session,
            "after_commit",
            lambda _: activity.finish(operation_id, succeeded=succeeded),
            once=True,
        )


__all__ = [
    "ACTIVITY_RETENTION",
    "OPERATION_ACTIVITY",
    "OPERATION_HANDLERS",
    "OPERATION_TYPES",
    "RETENTION",
    "OperationActivity",
    "OperationEvent",
    "OperationHandlers",
    "OperationHook",
    "OperationStep",
    "OperationTypes",
    "Operations",
    "ResultLoader",
    "StepCount",
    "StepKind",
    "StepState",
    "Verb",
    "operation_name",
]

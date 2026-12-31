"""The turns being answered in this process (`conversation_loop.md` "A turn runs on its own").

A turn runs in a task of its own from the moment its question is stored: the
request that started it, and every client that watches it, only read what it
has produced. A client that goes away (a reload, a closed tab, a lost network)
changes nothing; only :meth:`Turns.interrupt` stops a turn. Everything a turn
sent is kept in memory while it runs and for :data:`RETENTION_SECONDS` after,
so a client that comes back reads it from the event it stopped at. Nothing of
it is stored: the turn's messages are.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator, Awaitable, Callable
from uuid import UUID

import anyio

from bomesh.agent import AgentStreamEvent
from bomesh.agent.protocol import IncompleteDetails, ResponseCreatedEvent, ResponseIncompleteEvent
from bomesh.errors import FailedPrecondition

_log = logging.getLogger(__name__)

#: A finished turn can still be watched this long: a client that reloads as it ends reads the end from here.
RETENTION_SECONDS = 60.0


class RunningTurn:
    """One turn's events, in order; ``events[n]`` has ``sequence_number`` ``n + 1``."""

    __slots__ = ("_error", "_news", "_scope", "done", "events", "task")

    def __init__(self) -> None:
        self.events: list[AgentStreamEvent] = []
        self.done = False
        self.task: asyncio.Task[None] | None = None
        self._error: BaseException | None = None
        self._news = asyncio.Event()
        # An anyio scope, not ``Task.cancel``: a native cancel would break into the turn's shielded store.
        self._scope = anyio.CancelScope()

    async def changed(self) -> None:
        """Wait until there is an event, or the end, after the ones ``events`` holds now."""
        if not self.done:
            await self._news.wait()

    def raise_if_broken(self) -> None:
        """Raise what broke the turn (it could not even be stored), once it is ``done``."""
        if self._error is not None:
            raise self._error

    def _tell(self) -> None:
        self._news.set()
        self._news = asyncio.Event()

    async def _run(self, events: AsyncGenerator[AgentStreamEvent, None]) -> None:
        try:
            with self._scope:
                async for event in events:
                    self.events.append(event)
                    self._tell()
            if self._scope.cancelled_caught:
                # The turn closed itself on the way out (its partial answer is stored); its watchers get the end too.
                self._append_interrupted()
        except Exception as error:  # noqa: BLE001 - reported to whoever watches; nobody may
            _log.exception("a conversation turn broke")
            self._error = error
        finally:
            with anyio.CancelScope(shield=True):
                await events.aclose()
            self.done = True
            self._tell()

    def _append_interrupted(self) -> None:
        first = self.events[0] if self.events else None
        if not isinstance(first, ResponseCreatedEvent):
            return
        self.events.append(
            ResponseIncompleteEvent(
                response=first.response.model_copy(
                    update={
                        "status": "incomplete",
                        "incomplete_details": IncompleteDetails(reason="interrupted"),
                    }
                ),
                sequence_number=len(self.events) + 1,
            )
        )

    async def _interrupt(self) -> None:
        self._scope.cancel()
        if self.task is not None:
            await asyncio.gather(self.task, return_exceptions=True)


class Turns:
    """The process's running turns, one per conversation, found by the question they answer."""

    def __init__(self) -> None:
        self._by_question: dict[UUID, RunningTurn] = {}
        #: Conversations answering now, from before their question is stored.
        self._answering: set[UUID] = set()

    async def start(
        self,
        conversation_id: UUID,
        question_id: UUID,
        begin: Callable[[], Awaitable[AsyncGenerator[AgentStreamEvent, None]]],
    ) -> RunningTurn:
        """Run the turn ``begin`` stores the question of; FAILED_PRECONDITION ``TURN_RUNNING``
        while the conversation's last question is still being answered."""
        if conversation_id in self._answering:
            raise FailedPrecondition(
                "The conversation's last question is still being answered.", reason="TURN_RUNNING"
            )
        self._answering.add(conversation_id)
        try:
            events = await begin()
        except BaseException:
            self._answering.discard(conversation_id)
            raise
        turn = RunningTurn()
        self._by_question[question_id] = turn
        turn.task = asyncio.create_task(turn._run(events))
        turn.task.add_done_callback(lambda _: self._ended(conversation_id, question_id))
        return turn

    def get(self, question_id: UUID) -> RunningTurn | None:
        """The turn answering ``question_id`` here, or one that ended a moment ago."""
        return self._by_question.get(question_id)

    async def interrupt(self, question_id: UUID) -> None:
        """Stop the turn, if it runs, and return once its partial answer is stored."""
        turn = self._by_question.get(question_id)
        if turn is not None and not turn.done:
            await turn._interrupt()

    async def aclose(self) -> None:
        """Interrupt every turn: what each had written is stored before the process goes."""
        await asyncio.gather(
            *(turn._interrupt() for turn in list(self._by_question.values()) if not turn.done)
        )

    def _ended(self, conversation_id: UUID, question_id: UUID) -> None:
        self._answering.discard(conversation_id)
        asyncio.get_running_loop().call_later(
            RETENTION_SECONDS, self._by_question.pop, question_id, None
        )


__all__ = ["RETENTION_SECONDS", "RunningTurn", "Turns"]

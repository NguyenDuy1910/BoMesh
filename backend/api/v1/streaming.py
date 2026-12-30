"""The Server-Sent Events response of a method that streams what its service yields."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator, AsyncIterator, Callable
from typing import TypeVar

import anyio
from fastapi.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from api.v1.conversations import HEARTBEAT_SECONDS

T = TypeVar("T")


class EventStream(StreamingResponse):
    """One frame per event of ``events``, then the response ends.

    Like the chat turn's stream: every event frame carries ``id:`` (its
    sequence on this connection, which ``frame`` is given) and a ``: ping``
    comment goes out after ``HEARTBEAT_SECONDS`` of silence. The events are
    drained by a task of their own, so a heartbeat's timeout never interrupts
    the service's iterator; when the client goes away that task is cancelled,
    and awaited, before the request ends.
    """

    media_type = "text/event-stream"

    def __init__(self, events: AsyncIterator[T], frame: Callable[[int, T], str]) -> None:
        self._events = events
        self._frame = frame
        self._pump: asyncio.Task[None] | None = None
        super().__init__(
            self._frames(), headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
        )

    async def _run(self, queue: asyncio.Queue[T | None]) -> None:
        try:
            async for event in self._events:
                queue.put_nowait(event)
        finally:
            queue.put_nowait(None)

    async def _frames(self) -> AsyncGenerator[str, None]:
        queue: asyncio.Queue[T | None] = asyncio.Queue()
        self._pump = asyncio.create_task(self._run(queue))
        sequence = 0
        while True:
            try:
                async with asyncio.timeout(HEARTBEAT_SECONDS):
                    event = await queue.get()
            except TimeoutError:
                yield ": ping\n\n"
                continue
            if event is None:
                await self._pump  # a stream that broke fails the response
                return
            sequence += 1
            yield self._frame(sequence, event)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            if self._pump is not None and not self._pump.done():
                self._pump.cancel()
                # Shielded: this runs when the client has gone and the request is being cancelled.
                with anyio.CancelScope(shield=True):
                    await asyncio.gather(self._pump, return_exceptions=True)

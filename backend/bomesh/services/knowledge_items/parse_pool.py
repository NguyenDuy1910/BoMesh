"""Parse originals in child processes that can be killed.

Docling, PDFium and the legacy-workbook rewrite are native or CPU-bound code
that a thread cannot stop: a file that makes them hang or grow would hold a
worker slot and its memory forever. :class:`ParsePool` runs
``FileProcessor.parse_path`` in up to ``processes`` children instead, one file
per child at a time:

* On Linux a child is forked from a ``forkserver`` that imported the
  processing stack once (``preload``), so a new child starts in milliseconds
  and shares those pages copy-on-write. On macOS a child is spawned (a fresh
  interpreter importing the stack itself): Apple's frameworks are not
  fork-safe, and PDFium draws Type 1 fonts through CoreGraphics, which crashed
  forked children at random (SIGSEGV in ``_os_log_preferences_refresh``).
* A cancelled parse (the document's deadline, a run cancel, a shutdown) kills
  its child; the next parse starts a fresh one.
* A child whose resident memory passes ``memory_bytes`` exits at once
  (:class:`ParseMemoryExceeded`); one that dies otherwise (a native crash, the
  kernel's OOM killer) is :class:`ParseProcessDied`. A child killed by a
  signal parses the file once more in a fresh child before that is raised.
* A child is retired after ``tasks_per_process`` parses, which returns what
  the allocator kept.
* A child exits on its own, even mid-parse, once the parent is gone: a parent
  killed by SIGKILL (or the OOM killer) cannot stop its children itself.

The processor is pickled when the pool is made (before it ever parsed, so no
converter or HTTP client is in it) and each child unpickles its own copy. The
``transcripts`` cache stays in the parent: the child's stand-in forwards every
method call over the child's pipe and the parent answers it. Model calls made
while parsing (scanned pages, pictures) run in the child, so its provider
gates (``bomesh.provider_gate``) are per child; ``initializer`` (picklable,
run once in each child) configures them. The AI use of those calls crosses the
pipe as it is reported and is counted by the parent, under the document's scope
(``bomesh.services.ai_usage.metering``).

Time a parse waits for a free child is not the document's: inside
:func:`excluding_parse_waits`, the given ``asyncio.Timeout`` moves later by
that wait.
"""

from __future__ import annotations

import asyncio
import contextvars
import logging
import multiprocessing
import os
import pickle
import resource
import signal
import sys
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import AbstractContextManager, contextmanager
from multiprocessing.connection import Connection, wait
from multiprocessing.process import BaseProcess
from pathlib import Path
from typing import Any

from docling_core.types.doc import DoclingDocument

from bomesh.services.ai_usage.metering import UsageReport, count_report, forward_usage

log = logging.getLogger(__name__)

#: Imported once by the forkserver (Linux); every child shares it.
DEFAULT_PRELOAD = ("bomesh.connector.file.processing",)
#: How children start: forked from a preloaded forkserver, or spawned where
#: forking a process that loaded the platform's frameworks is unsafe (macOS).
START_METHOD = "spawn" if sys.platform == "darwin" else "forkserver"
#: The exit status of a child that passed its memory limit.
MEMORY_EXIT_CODE = 86
#: How often a child compares its resident memory with the limit.
MEMORY_POLL_SECONDS = 0.5
#: How often a child checks that it was not re-parented (its parent died).
PARENT_POLL_SECONDS = 1.0
#: How long a retired child may take to exit before it is killed.
_RETIRE_SECONDS = 5.0

#: Inside :func:`excluding_parse_waits`: the block a wait for a free child runs in.
_on_wait: contextvars.ContextVar[Callable[[], AbstractContextManager[None]] | None] = (
    contextvars.ContextVar("parse_pool_on_wait", default=None)
)


class ParseProcessDied(RuntimeError):
    """The child parsing the file died before it answered (a crash, a kill)."""

    def __init__(self, exitcode: int | None) -> None:
        super().__init__(f"the parsing process exited with status {exitcode}")
        self.exitcode = exitcode

    @property
    def crashed(self) -> bool:
        """Killed by a signal (a native crash, the OOM killer), not by its own exit."""
        return self.exitcode is not None and self.exitcode < 0


class ParseMemoryExceeded(ParseProcessDied):
    """The child parsing the file passed its memory limit and stopped."""


class _Raised(Exception):
    """The child's ``parse_path`` raised ``error``; the child itself is fine."""

    def __init__(self, error: BaseException) -> None:
        super().__init__(str(error))
        self.error = error


@contextmanager
def excluding_parse_waits(timeout: asyncio.Timeout) -> Iterator[None]:
    """Suspend ``timeout`` while a parse inside this block waits for a free child;
    it then expires that much later."""

    @contextmanager
    def waiting() -> Iterator[None]:
        when = timeout.when()
        if when is None or timeout.expired():
            yield
            return
        loop = asyncio.get_running_loop()
        started = loop.time()
        timeout.reschedule(None)
        try:
            yield
        finally:
            timeout.reschedule(when + (loop.time() - started))

    token = _on_wait.set(waiting)
    try:
        yield
    finally:
        _on_wait.reset(token)


class _Child:
    """One parsing process and the parent's end of its pipe."""

    def __init__(self, process: BaseProcess, connection: Connection) -> None:
        self.process = process
        self.connection = connection
        self.parses = 0

    def kill(self) -> None:
        if self.process.is_alive():
            self.process.kill()
        self.process.join(_RETIRE_SECONDS)
        self.connection.close()

    def retire(self) -> None:
        """Ask the child to exit after its last parse; killed if it does not."""
        try:
            self.connection.send(None)
        except OSError:
            pass
        self.process.join(_RETIRE_SECONDS)
        self.kill()

    def died(self) -> ParseProcessDied:
        self.process.join(_RETIRE_SECONDS)
        exitcode = self.process.exitcode
        if exitcode == MEMORY_EXIT_CODE:
            return ParseMemoryExceeded(exitcode)
        return ParseProcessDied(exitcode)


class ParsePool:
    """Up to ``processes`` children, each parsing one file at a time."""

    def __init__(
        self,
        processor: object,
        *,
        processes: int,
        tasks_per_process: int,
        memory_bytes: int,
        preload: Sequence[str] = DEFAULT_PRELOAD,
        initializer: Callable[[], object] | None = None,
    ) -> None:
        if min(processes, tasks_per_process, memory_bytes) < 1:
            raise ValueError("parse pool limits must be positive")
        self._processor = pickle.dumps(processor)
        self._initializer = initializer
        self._processes = processes
        self._tasks_per_process = tasks_per_process
        self._memory_bytes = memory_bytes
        self._context = multiprocessing.get_context(START_METHOD)
        if START_METHOD == "forkserver":
            # Every child imports the parent's ``__main__`` module again (as
            # ``__mp_main__``): loaded once in the forkserver, that is a cheap re-run.
            main = getattr(sys.modules.get("__main__"), "__spec__", None)
            modules = [*preload, *([main.name] if main is not None and main.name else [])]
            self._context.set_forkserver_preload(modules)
        self._idle: list[_Child] = []
        self._slots: asyncio.Semaphore | None = None

    async def parse(
        self,
        path: Path,
        *,
        file_name: str,
        read_images: bool,
        transcripts: object | None,
    ) -> DoclingDocument:
        """``processor.parse_path(path, …)`` in a child; what it raises is raised here.

        A cancel kills the child. :class:`ParseProcessDied` (or
        :class:`ParseMemoryExceeded`) when the child stopped without answering;
        a child killed by a signal is first replaced and the file parsed once
        more.
        """

        if self._slots is None:
            self._slots = asyncio.Semaphore(self._processes)
        waiting = _on_wait.get()
        if self._slots.locked() and waiting is not None:
            with waiting():
                await self._slots.acquire()
        else:
            await self._slots.acquire()
        request = (str(path), file_name, read_images, transcripts is not None)
        try:
            for attempt in (1, 2):
                reuse = attempt == 1 and self._idle
                child = self._idle.pop() if reuse else await asyncio.to_thread(self._start)
                try:
                    document = await self._exchange(child, request, transcripts)
                except _Raised as raised:
                    self._release(child)
                    raise raised.error from None
                except ParseProcessDied as died:
                    await asyncio.to_thread(child.kill)
                    if attempt == 1 and died.crashed:
                        log.warning(
                            "parsing process crashed (status %s) on %s; parsing it again"
                            " in a fresh process",
                            died.exitcode,
                            file_name,
                        )
                        continue
                    raise
                except BaseException:
                    # Cancelled mid-parse: the child's state is unknown.
                    await asyncio.to_thread(child.kill)
                    raise
                self._release(child)
                return document
            raise AssertionError("unreachable")  # pragma: no cover
        finally:
            self._slots.release()

    async def aclose(self) -> None:
        """Stop every idle child (a parse in flight stops its own)."""
        idle, self._idle = self._idle, []
        for child in idle:
            await asyncio.to_thread(child.retire)

    def _start(self) -> _Child:
        parent, child_end = self._context.Pipe(duplex=True)
        process = self._context.Process(
            target=_serve,
            args=(child_end, self._processor, self._memory_bytes, self._initializer),
            name="bomesh-parse",
            daemon=True,
        )
        process.start()
        child_end.close()
        return _Child(process, parent)

    def _release(self, child: _Child) -> None:
        child.parses += 1
        if child.parses >= self._tasks_per_process:
            threading.Thread(target=child.retire, name="bomesh-parse-retire", daemon=True).start()
        else:
            self._idle.append(child)

    async def _exchange(
        self, child: _Child, request: tuple[Any, ...], transcripts: object | None
    ) -> DoclingDocument:
        connection = child.connection
        connection.send(request)
        while True:
            await _readable(connection.fileno(), child.process.sentinel)
            if not connection.poll():
                # Exited without a word (the forkserver may still hold the
                # child's end of the pipe, so no EOF is guaranteed).
                raise child.died()
            try:
                message = await asyncio.to_thread(connection.recv)
            except (EOFError, OSError):
                raise child.died() from None
            kind = message[0]
            if kind == "done":
                return message[1]
            if kind == "raised":
                raise _Raised(message[1])
            if kind == "usage":
                count_report(message[1])
                continue
            if kind == "call" and transcripts is not None:
                _, name, args, kwargs = message
                try:
                    value = await asyncio.to_thread(getattr(transcripts, name), *args, **kwargs)
                    reply: tuple[str, Any] = ("ok", value)
                except Exception as exc:  # noqa: BLE001 - raised in the child instead
                    reply = ("raised", _portable(exc))
                await asyncio.to_thread(connection.send, reply)
                continue
            raise RuntimeError(f"unexpected message from a parsing process: {kind!r}")


async def _readable(*descriptors: int) -> None:
    """Wait on the event loop until one of ``descriptors`` is readable."""

    loop = asyncio.get_running_loop()
    ready = loop.create_future()
    for descriptor in descriptors:
        loop.add_reader(descriptor, lambda: ready.done() or ready.set_result(None))
    try:
        await ready
    finally:
        for descriptor in descriptors:
            loop.remove_reader(descriptor)


def _portable(error: BaseException) -> BaseException:
    """``error`` when it survives pickling, else a ``RuntimeError`` with its text."""

    try:
        pickle.loads(pickle.dumps(error))
    except Exception:  # noqa: BLE001 - any unpicklable error is reported by its text
        return RuntimeError(f"{type(error).__name__}: {error}")
    return error


# -- The child --------------------------------------------------------------------


class _Transcripts:
    """The parent's transcript cache, seen from the child: each call crosses the pipe."""

    def __init__(self, connection: Connection, lock: threading.Lock) -> None:
        self._connection = connection
        self._lock = lock

    def __getattr__(self, name: str) -> Callable[..., Any]:
        if name.startswith("_"):
            raise AttributeError(name)

        def call(*args: Any, **kwargs: Any) -> Any:
            with self._lock:
                self._connection.send(("call", name, args, kwargs))
                kind, value = self._connection.recv()
            if kind == "raised":
                raise value
            return value

        return call


def _without_inherited_thread_pools() -> None:
    """Stop native libraries a forkserver loaded from using their thread pools.

    A pool set up before the fork is unusable in the child: OpenCV (imported
    with Docling; it encodes the pictures of PPTX and DOCX files) crashed
    forked children with SIGSEGV on its first parallel call. One file per
    child needs no such parallelism.
    """

    cv2 = sys.modules.get("cv2")
    if cv2 is not None:
        cv2.setNumThreads(0)


def _serve(
    connection: Connection,
    processor: bytes,
    memory_bytes: int,
    initializer: Callable[[], object] | None,
) -> None:
    """A child's loop: parse each requested file and answer, until told to stop."""

    # A terminal's Ctrl-C reaches the whole process group: the parent decides
    # (it gives the documents back and stops or kills its children), so a parse
    # in flight must neither fail with KeyboardInterrupt nor print a traceback.
    signal.signal(signal.SIGINT, signal.SIG_IGN)

    threading.Thread(
        target=_watch_memory, args=(memory_bytes,), name="bomesh-parse-memory", daemon=True
    ).start()
    exit_with_parent()
    if initializer is not None:
        initializer()
    file_processor = pickle.loads(processor)
    lock = threading.Lock()

    def send_usage(report: UsageReport) -> None:
        with lock:
            connection.send(("usage", report))

    forward_usage(send_usage)
    while True:
        try:
            request = connection.recv()
        except (EOFError, OSError):
            return
        if request is None:
            return
        path, file_name, read_images, has_transcripts = request
        try:
            document = file_processor.parse_path(
                Path(path),
                file_name=file_name,
                read_images=read_images,
                transcripts=_Transcripts(connection, lock) if has_transcripts else None,
            )
        except BaseException as exc:  # noqa: BLE001 - every failure is the parent's to judge
            answer: tuple[str, Any] = ("raised", _portable(exc))
        else:
            answer = ("done", document)
        with lock:
            connection.send(answer)
        del answer


def _watch_memory(limit: int) -> None:
    while True:
        if _resident_bytes() > limit:
            os._exit(MEMORY_EXIT_CODE)
        time.sleep(MEMORY_POLL_SECONDS)


def exit_with_parent() -> None:
    """In a multiprocessing child: exit at once, whatever it is doing, when the
    parent process dies — even by SIGKILL, which gives the parent no chance to
    stop its children (daemonic children are stopped only by a parent that
    exits normally). Usable as a process pool's ``initializer``."""

    threading.Thread(target=_watch_parent, name="bomesh-parent-watch", daemon=True).start()


def _watch_parent() -> None:
    """``os._exit`` once the parent is gone.

    The parent holds the write end of the sentinel pipe multiprocessing gives
    each child (inheritable by no spawned process), so the pipe reaches EOF
    when the parent dies however it died. Being re-parented counts too: a
    forked sibling may hold that end, and a forkserver child's parent is the
    forkserver, which exits with the parent.
    """

    parent = multiprocessing.parent_process()
    if parent is None:  # pragma: no cover - always set in a child
        return
    parent_pid = os.getppid()
    while not wait([parent.sentinel], timeout=PARENT_POLL_SECONDS):
        if os.getppid() != parent_pid:
            break
    os._exit(1)


def _resident_bytes() -> int:
    """This process's resident memory: current on Linux, peak elsewhere."""

    try:
        with open("/proc/self/statm", encoding="ascii") as statm:
            return int(statm.read().split()[1]) * os.sysconf("SC_PAGE_SIZE")
    except OSError:
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return peak if sys.platform == "darwin" else peak * 1024


__all__ = [
    "DEFAULT_PRELOAD",
    "ParseMemoryExceeded",
    "ParsePool",
    "ParseProcessDied",
    "excluding_parse_waits",
    "exit_with_parent",
]

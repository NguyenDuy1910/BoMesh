"""Parsing in killable child processes: deadlines kill, memory limits stop, the parent keeps the cache."""

from __future__ import annotations

import asyncio
import os
import signal
import subprocess
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from uuid import uuid4

import pytest
import pytest_asyncio

from bomesh.provider_gate import ProviderUnavailableError
from bomesh.services.knowledge_items.parse_pool import (
    ParseMemoryExceeded,
    ParsePool,
    ParseProcessDied,
    excluding_parse_waits,
)
from bomesh.services.ai_usage.metering import AI_USAGE, ai_usage_scope
from parse_support import ScriptedProcessor

pytestmark = pytest.mark.asyncio


class _Transcripts:
    """The parent's transcript cache."""

    def __init__(self) -> None:
        self.stored = {"page-1": "stored page"}

    def get(self, key: str) -> str | None:
        return self.stored.get(key)

    def put(self, key: str, document_json: str) -> None:
        self.stored[key] = document_json


@pytest_asyncio.fixture
async def make_pool() -> AsyncIterator[object]:
    pools: list[ParsePool] = []

    def make(**options: int) -> ParsePool:
        settings = {"processes": 1, "tasks_per_process": 10, "memory_bytes": 4 << 30, **options}
        pool = ParsePool(ScriptedProcessor(), preload=(), **settings)
        pools.append(pool)
        return pool

    yield make
    for pool in pools:
        await pool.aclose()


def _file(tmp_path: Path, name: str, text: str) -> Path:
    path = tmp_path / name
    path.write_text(text)
    return path


def _text(document: object) -> list[str]:
    return document.texts[0].text.split("|")  # type: ignore[attr-defined]


async def test_a_child_converts_pictures_with_opencv(tmp_path: Path) -> None:
    # Docling and OpenCV loaded by a forkserver: OpenCV's thread pool does not
    # survive the fork, so a child converting a PPTX/DOCX picture used to die.
    pool = ParsePool(ScriptedProcessor(), processes=1, tasks_per_process=10, memory_bytes=4 << 30)
    try:
        document = await pool.parse(
            _file(tmp_path, "slides.txt", "picture"),
            file_name="slides.txt",
            read_images=False,
            transcripts=None,
        )
    finally:
        await pool.aclose()

    assert _text(document)[0] == "picture"


async def test_a_child_killed_by_a_signal_is_replaced_and_the_file_parsed_again(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool()  # type: ignore[operator]
    path = _file(tmp_path, "scan.txt", "crash-once")

    document = await pool.parse(path, file_name="scan.txt", read_images=False, transcripts=None)

    crashed = int(path.with_suffix(".crashed").read_text())
    text, _, pid = _text(document)
    assert text == "crash-once"
    assert int(pid) != crashed


async def test_a_ctrl_c_reaching_the_child_does_not_fail_its_parse(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool()  # type: ignore[operator]
    path = _file(tmp_path, "notice.txt", "interrupt")

    document = await pool.parse(path, file_name="notice.txt", read_images=False, transcripts=None)

    assert _text(document)[0] == "interrupt"



async def test_a_child_crashing_twice_on_a_file_reports_the_crash(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool()  # type: ignore[operator]

    with pytest.raises(ParseProcessDied) as raised:
        await pool.parse(
            _file(tmp_path, "scan.txt", "crash"), file_name="scan.txt", read_images=False, transcripts=None
        )

    assert raised.value.crashed
    assert not isinstance(raised.value, ParseMemoryExceeded)
    # The pool still parses the next file.
    after = await pool.parse(
        _file(tmp_path, "next.txt", "fine"), file_name="next.txt", read_images=False, transcripts=None
    )
    assert _text(after)[0] == "fine"


async def _gone(pid: int, timeout: float = 5.0) -> bool:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        await asyncio.sleep(0.05)
    return False


async def test_a_child_parses_while_the_transcripts_stay_in_the_parent(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool(tasks_per_process=2)  # type: ignore[operator]
    transcripts = _Transcripts()
    path = _file(tmp_path, "a.txt", "hello")

    first = await pool.parse(path, file_name="a.txt", read_images=False, transcripts=transcripts)
    second = await pool.parse(path, file_name="a.txt", read_images=False, transcripts=None)
    third = await pool.parse(path, file_name="a.txt", read_images=False, transcripts=None)

    text, stored, pid = _text(first)
    assert (text, stored) == ("hello", "stored page")
    assert int(pid) != os.getpid()
    # The child's put landed in the parent's cache.
    assert transcripts.stored["page-2"] == "read a.txt"
    # One child for two parses, then a fresh one.
    assert _text(second)[2] == pid
    assert _text(third)[2] != pid


async def test_a_hung_parse_is_killed_at_its_deadline_and_the_next_parse_gets_a_new_child(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool()  # type: ignore[operator]
    hung = _file(tmp_path, "hung.txt", "hang")

    with pytest.raises(TimeoutError):
        async with asyncio.timeout(3):
            await pool.parse(hung, file_name="hung.txt", read_images=False, transcripts=None)

    pid = int(hung.with_suffix(".pid").read_text())
    assert await _gone(pid)
    after = await pool.parse(
        _file(tmp_path, "b.txt", "fine"), file_name="b.txt", read_images=False, transcripts=None
    )
    assert _text(after)[0] == "fine"
    assert int(_text(after)[2]) != pid


async def test_a_child_past_its_memory_limit_stops_and_reports_it(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool(memory_bytes=512 << 20)  # type: ignore[operator]

    with pytest.raises(ParseMemoryExceeded):
        async with asyncio.timeout(60):
            await pool.parse(
                _file(tmp_path, "big.txt", "grow"),
                file_name="big.txt",
                read_images=False,
                transcripts=None,
            )


async def test_an_unavailable_provider_crosses_back_as_itself(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool()  # type: ignore[operator]

    with pytest.raises(ProviderUnavailableError) as raised:
        await pool.parse(
            _file(tmp_path, "scan.txt", "unavailable"),
            file_name="scan.txt",
            read_images=False,
            transcripts=None,
        )

    assert (raised.value.reason, raised.value.retry_after) == ("quota", 12.0)
    # A failure the parser raised leaves its child in service.
    assert len(pool._idle) == 1


async def test_waiting_for_a_free_child_does_not_count_against_the_deadline(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool()  # type: ignore[operator]
    slow = asyncio.create_task(
        pool.parse(
            _file(tmp_path, "slow.txt", "slow"),
            file_name="slow.txt",
            read_images=False,
            transcripts=None,
        )
    )
    await asyncio.sleep(0.2)

    # The only child is busy for about a second; the parse itself is quick.
    async with asyncio.timeout(0.6) as deadline:
        with excluding_parse_waits(deadline):
            quick = await pool.parse(
                _file(tmp_path, "c.txt", "quick"),
                file_name="c.txt",
                read_images=False,
                transcripts=None,
            )

    assert _text(quick)[0] == "quick"
    assert _text(await slow)[0] == "slow"


_PARENT = """
import asyncio, sys
from pathlib import Path
from bomesh.services.knowledge_items.parse_pool import ParsePool
from parse_support import ScriptedProcessor

async def main() -> None:
    pool = ParsePool(
        ScriptedProcessor(), processes=2, tasks_per_process=10, memory_bytes=4 << 30, preload=()
    )
    paths = [Path(argument) for argument in sys.argv[1:]]
    await asyncio.gather(
        *(pool.parse(path, file_name=path.name, read_images=False, transcripts=None) for path in paths)
    )

asyncio.run(main())
"""


async def test_children_exit_when_their_parent_is_killed(tmp_path: Path) -> None:
    # A hard kill (kill -9, the OOM killer) gives the parent no chance to stop
    # its children: each must notice on its own, even mid-parse.
    hung = [_file(tmp_path, f"hung-{n}.txt", "hang") for n in (1, 2)]
    parent = subprocess.Popen(
        [sys.executable, "-c", _PARENT, *map(str, hung)],
        env={**os.environ, "PYTHONPATH": os.pathsep.join(sys.path)},
    )
    try:
        deadline = asyncio.get_running_loop().time() + 60
        while not all(path.with_suffix(".pid").exists() for path in hung):
            assert parent.poll() is None, "the parent process stopped early"
            assert asyncio.get_running_loop().time() < deadline, "the children never started"
            await asyncio.sleep(0.1)
        pids = [int(path.with_suffix(".pid").read_text()) for path in hung]
    finally:
        parent.send_signal(signal.SIGKILL)
        parent.wait()

    try:
        for pid in pids:
            assert await _gone(pid)
    finally:
        for pid in pids:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass


async def test_what_a_child_used_counts_for_the_document_being_parsed(
    make_pool: object, tmp_path: Path
) -> None:
    pool = make_pool()  # type: ignore[operator]
    workspace = uuid4()

    with ai_usage_scope(tenant_id=workspace, user_id=None, purpose="document_processing"):
        document = await pool.parse(
            _file(tmp_path, "scan.txt", "metered"),
            file_name="scan.txt",
            read_images=True,
            transcripts=_Transcripts(),
        )

    assert _text(document)[0] == "metered"
    [(key, count)] = AI_USAGE.take().items()
    assert (key.tenant_id, key.user_id, key.purpose) == (workspace, None, "document_processing")
    assert (key.provider, key.model) == ("openrouter", "vision-1")
    assert (count.requests, count.input_tokens, count.output_tokens) == (1, 300, 20)

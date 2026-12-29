"""A processor a :class:`~bomesh.services.knowledge_items.parse_pool.ParsePool`
child unpickles: an importable top-level class standing in for ``FileProcessor``.

What it does depends on the file's text: ``hang`` never returns (it writes its
pid to ``<file>.pid`` first), ``slow`` answers after a second, ``grow`` takes
memory until it is stopped, ``unavailable`` meets an out-of-credit vision
provider, ``picture`` converts a picture with OpenCV as Docling does, ``metered`` reports the
AI use of one page read, ``crash``
kills its process with a signal and ``crash-once`` does so only the first time
(it leaves ``<file>.crashed``); anything else becomes a document holding the
text, what the transcripts answered for ``page-1`` and the child's pid
(``page-2`` is stored).
"""

from __future__ import annotations

import os
import signal
import time
from pathlib import Path
from typing import Any

from docling_core.types.doc import DocItemLabel, DoclingDocument

from bomesh.provider_gate import ProviderUnavailableError
from bomesh.services.ai_usage.metering import record_usage


class ScriptedProcessor:
    def parse_path(
        self,
        path: Path,
        *,
        file_name: str,
        read_images: bool = False,
        transcripts: Any = None,
    ) -> DoclingDocument:
        text = path.read_text()
        if text == "hang":
            path.with_suffix(".pid").write_text(str(os.getpid()))
            while True:
                time.sleep(1)
        if text == "slow":
            time.sleep(1.0)
        if text == "grow":
            hoard = []
            while True:
                # Random bytes: memory compression (macOS) cannot hide them.
                hoard.append(os.urandom(32 * 1024 * 1024))
                time.sleep(0.02)
        if text == "picture":
            import cv2
            import numpy as np

            cv2.cvtColor(np.zeros((2048, 2048, 3), dtype=np.uint8), cv2.COLOR_RGB2BGR)
        if text == "crash" or (text == "crash-once" and not path.with_suffix(".crashed").exists()):
            path.with_suffix(".crashed").write_text(str(os.getpid()))
            os.kill(os.getpid(), signal.SIGKILL)
        if text == "metered":
            record_usage(
                "openrouter", {"prompt_tokens": 300, "completion_tokens": 20, "cost": 0.001}, model="vision-1"
            )
        if text == "unavailable":
            raise ProviderUnavailableError("vision", "quota", retry_after=12.0, status_code=402)
        if text == "interrupt":
            os.kill(os.getpid(), signal.SIGINT)  # a terminal's Ctrl-C reaches the child too
        stored = transcripts.get("page-1") if transcripts is not None else None
        if transcripts is not None:
            transcripts.put("page-2", f"read {file_name}")
        document = DoclingDocument(name=file_name)
        document.add_text(label=DocItemLabel.TEXT, text=f"{text}|{stored}|{os.getpid()}")
        return document

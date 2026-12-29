"""Suite-wide test environment."""

import os
import sys
from pathlib import Path

import pytest

# Tests that enter the FastAPI lifespan must not start sandbox containers in
# the developer's Docker; sandbox tests build their own DockerSandbox.
os.environ.setdefault("BOMESH_SANDBOX_ENABLED", "false")
# The API harness modules (``fakes``, ``harness``) are importable from every test.
sys.path.insert(0, str(Path(__file__).resolve().parent / "v1"))


@pytest.fixture(autouse=True)
def _fresh_provider_gates(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each test starts with untripped process-wide provider gates: a spent key
    one test simulates must not refuse the model calls of the next."""

    import bomesh.provider_gate as provider_gate

    monkeypatch.setattr(provider_gate, "_gates", {})


@pytest.fixture(autouse=True)
def _fresh_ai_usage() -> None:
    """Each test starts with nothing counted: the buffer of AI use is process-wide."""

    from bomesh.services.ai_usage.metering import AI_USAGE

    AI_USAGE.take()
    AI_USAGE.written()
    AI_USAGE.take()
    AI_USAGE.written()

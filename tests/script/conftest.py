"""The script tests reuse the API harness fixtures (``tests/v1/conftest.py``):
``database``, ``sessions``, ``fakes``, ``runtime`` and ``world``."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

_PATH = Path(__file__).resolve().parents[1] / "v1" / "conftest.py"
_SPEC = importlib.util.spec_from_file_location("_v1_harness_fixtures", _PATH)
assert _SPEC is not None and _SPEC.loader is not None
_harness = importlib.util.module_from_spec(_SPEC)
sys.modules[_SPEC.name] = _harness
_SPEC.loader.exec_module(_harness)

database = _harness.database
sessions = _harness.sessions
fakes = _harness.fakes
runtime = _harness.runtime
world = _harness.world

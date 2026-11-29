"""Model-call profiles for local scripts: an env file overlaid on one process's environment.

The benchmark (``eval/bench_ingest.py --llm-profile``) and the bulk ingestion
script (``script/ingestion_prod``) send their model calls somewhere other than
the root ``.env`` says, for their own processes only (``AGENTS.md`` "LLM model
usage"). A profile is a dotenv file the user keeps git-ignored:

    NINE_ROUTER_BASE_URL   OpenAI-compatible endpoint serving classification,
                           contextualization and vision (OPEN_ROUTER_BASE_URL)
    NINE_ROUTER_API_KEY    its key (OPENROUTER_API_KEY); never printed or recorded
    anything else          applied as written (models, embedding provider)

:func:`apply_llm_profile` writes the overlay into ``os.environ`` of the current
process; it must run before ``config.get_config()`` is first called (the
configuration is cached), and before the root ``.env`` is loaded without
override, so the profile wins over the root ``.env``.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from dotenv import dotenv_values

#: Profile variable → the application variable it becomes.
RENAMED = {
    "NINE_ROUTER_BASE_URL": "OPEN_ROUTER_BASE_URL",
    "NINE_ROUTER_API_KEY": "OPENROUTER_API_KEY",
}
#: Variables a report may show with their value; every other one only by name.
MODEL_VARIABLES = (
    "BOMESH_CONTEXTUALIZATION_MODEL",
    "BOMESH_DOCLING_MODEL",
    "BOMESH_EMBEDDING_PROVIDER",
    "EMBEDDING_MODEL",
)
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"


@dataclass(frozen=True, slots=True)
class LlmProfile:
    """A loaded profile: the overlay and what may be shown of it."""

    path: Path
    #: Application variables the profile sets (secrets included: never print it).
    environment: dict[str, str]

    @property
    def endpoint(self) -> str:
        """The model endpoint, without query or fragment."""
        url = httpx.URL(self.environment.get("OPEN_ROUTER_BASE_URL", OPENROUTER_BASE_URL))
        return str(url.copy_with(query=None, fragment=None))

    @property
    def openrouter(self) -> bool:
        """Whether OpenRouter itself serves the calls (credit checks apply)."""
        return (httpx.URL(self.endpoint).host or "").endswith("openrouter.ai")

    @property
    def models(self) -> dict[str, str]:
        return {name: self.environment[name] for name in MODEL_VARIABLES if name in self.environment}

    def record(self) -> dict[str, Any]:
        """What logs and reports keep: file, endpoint, models, variable names — never a key."""
        return {
            "file": str(self.path),
            "endpoint": self.endpoint,
            "models": self.models,
            "variables": sorted(self.environment),
        }

    def secrets(self) -> tuple[str, ...]:
        """Values a log must never show."""
        return tuple(
            value for name, value in self.environment.items() if name.endswith("_KEY") and value
        )


def load_llm_profile(path: Path) -> LlmProfile:
    """Read ``path``; :class:`SystemExit` when it does not exist."""
    if not path.is_file():
        raise SystemExit(f"LLM profile {path}: no such file")
    values = {name: value for name, value in dotenv_values(path).items() if value is not None}
    environment: dict[str, str] = {}
    for name, target in RENAMED.items():
        if value := values.pop(name, None):
            environment[target] = value
    environment.update(values)
    return LlmProfile(path=path, environment=environment)


def apply_llm_profile(profile: LlmProfile) -> None:
    """Overlay ``profile`` on this process's environment (before the configuration loads)."""
    os.environ.update(profile.environment)


__all__ = ["LlmProfile", "apply_llm_profile", "load_llm_profile"]

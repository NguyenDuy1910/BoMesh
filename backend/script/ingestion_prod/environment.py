"""This process's environment and logging, set up before the application configuration loads.

Order matters: the model profile (``.env.ingestion``) overlays the process
environment first, the profile's ``[environment]`` capacity settings fill what
the shell did not set, and only then is the root ``.env`` loaded without
override — so the root ``.env`` never replaces a profile value, and
``config.get_config()`` (cached) sees the final environment.
"""

from __future__ import annotations

import logging
import os
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv

from script.ingestion_prod.profile import LLM_PROFILE, Profile
from script.llm_profile import LlmProfile, apply_llm_profile, load_llm_profile

BACKEND_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_ROOT.parent
ROOT_ENV = REPO_ROOT / ".env"
#: Loggers whose INFO lines are request chatter (URLs only; never keys, but noise).
_QUIET = ("httpx", "httpcore", "openai", "botocore", "boto3", "urllib3", "docling", "pdfminer")


def prepare_environment(profile: Profile, *, llm_profile: Path = LLM_PROFILE) -> LlmProfile:
    """Overlay the model profile and the profile's settings; load the root ``.env``."""
    if not ROOT_ENV.is_file():
        raise SystemExit(f"{ROOT_ENV} is missing: the script reads the local stack from it")
    llm = load_llm_profile(llm_profile)
    apply_llm_profile(llm)
    for name, value in profile.environment.items():
        os.environ.setdefault(name, value)
    os.environ["BOMESH_INGESTION_RUN_LANE"] = "bulk"
    load_dotenv(ROOT_ENV, override=False)
    return llm


class _Redact(logging.Filter):
    """Masks every secret value in a record (keys, the database password)."""

    def __init__(self, secrets: tuple[str, ...]) -> None:
        super().__init__()
        self._secrets = tuple(secret for secret in secrets if len(secret) >= 6)

    def filter(self, record: logging.LogRecord) -> bool:
        if self._secrets:
            message = record.getMessage()
            masked = message
            for secret in self._secrets:
                masked = masked.replace(secret, "***")
            if masked != message:
                record.msg, record.args = masked, None
        return True


def secrets_in_environment(llm: LlmProfile) -> tuple[str, ...]:
    """Every value of this process that a log must never show."""
    from sqlalchemy.engine import make_url

    values = set(llm.secrets())
    for name, value in os.environ.items():
        if value and (name.endswith(("_KEY", "_SECRET", "_PASSWORD", "_TOKEN"))):
            values.add(value)
    for name in ("DATABASE_URL", "BOMESH_INGESTION_LOCK_DATABASE_URL"):
        if url := os.environ.get(name):
            try:
                password = make_url(url).password
            except Exception:  # noqa: BLE001 - an unparsable URL has nothing to mask
                password = None
            if password:
                values.add(str(password))
    return tuple(sorted(values, key=len, reverse=True))


def start_log(profile: Profile, command: str, secrets: tuple[str, ...]) -> Path:
    """Send every log record of this run to ``reports/<timestamp>-<command>.log``."""
    profile.reports.mkdir(parents=True, exist_ok=True)
    path = profile.reports / f"{datetime.now():%Y%m%d-%H%M%S}-{command}.log"
    handler = logging.FileHandler(path, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    handler.addFilter(_Redact(secrets))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(logging.INFO)
    for name in _QUIET:
        logging.getLogger(name).setLevel(logging.WARNING)
    return path


__all__ = ["BACKEND_ROOT", "REPO_ROOT", "ROOT_ENV", "prepare_environment", "secrets_in_environment", "start_log"]

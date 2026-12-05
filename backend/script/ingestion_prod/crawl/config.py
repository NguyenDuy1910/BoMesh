"""The ``[crawl]`` part of a profile: data root, default sources, politeness, per-source tables.

```toml
[crawl]
# `crawl` without --sources runs every [crawl.sources.<name>] whose `enabled` is true (default).
rate = 2.0                        # request starts per second per host (default)
concurrency = 4                   # requests in flight per host (default)
total_concurrency = 32            # requests in flight overall
timeout = 60                      # seconds per request
retries = 4                       # attempts for network errors / 429 / 5xx
max_file_mb = 300                 # larger downloads are refused
user_agent = "…"                  # optional

[crawl.hosts."library.hcmute.edu.vn"]   # per-host override, wins over source defaults
rate = 1.0
concurrency = 1

[crawl.sources.libol]
enabled = true                    # false: only runs when named in --sources … and still refused
module = "libol"                  # crawl/sources/<module>.py (default: the source name)
rate = 1.0                        # defaults for the hosts this source requests
concurrency = 1
# any other key → ctx.settings
```
"""

from __future__ import annotations

import tomllib
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from script.ingestion_prod.crawl.http import (
    DEFAULT_USER_AGENT,
    HostPolicy,
    HttpSettings,
)
from script.ingestion_prod.profile import Profile, ProfileError

RESERVED = frozenset({"enabled", "module", "rate", "concurrency"})


@dataclass(frozen=True, slots=True)
class SourceConfig:
    name: str
    enabled: bool
    module: str
    policy: HostPolicy
    settings: Mapping[str, Any]


@dataclass(frozen=True, slots=True)
class CrawlConfig:
    root: Path
    sources: tuple[str, ...]
    http: HttpSettings
    max_file_bytes: int
    configured: Mapping[str, SourceConfig] = field(default_factory=dict)

    def source(self, name: str) -> SourceConfig:
        config = self.configured.get(name)
        if config is None:
            raise ProfileError(
                f"source {name!r} has no [crawl.sources.{name}] table (configured: {', '.join(self.configured) or 'none'})"
            )
        return config


def _policy(table: Mapping[str, Any], default: HostPolicy, where: str) -> HostPolicy:
    try:
        return HostPolicy(
            rate=float(table.get("rate", default.rate)),
            concurrency=int(table.get("concurrency", default.concurrency)),
        )
    except (TypeError, ValueError) as error:
        raise ProfileError(f"{where}: {error}") from None


def load_crawl_config(profile: Profile) -> CrawlConfig:
    path = profile.directory / "profile.toml"
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as error:
        raise ProfileError(f"{path}: {error}") from None
    return parse_crawl_config(profile.require_corpus(), data.get("crawl", {}))


def parse_crawl_config(root: Path, crawl: Mapping[str, Any]) -> CrawlConfig:
    if not isinstance(crawl, Mapping):
        raise ProfileError("[crawl] must be a table")
    default = _policy(crawl, HostPolicy(), "[crawl]")
    hosts = {
        str(host).lower(): _policy(table, default, f"[crawl.hosts.{host}]")
        for host, table in (crawl.get("hosts") or {}).items()
    }
    configured: dict[str, SourceConfig] = {}
    for name, table in (crawl.get("sources") or {}).items():
        if not isinstance(table, Mapping):
            raise ProfileError(f"[crawl.sources.{name}] must be a table")
        module = str(table.get("module") or name)
        if module.startswith("_") or not module.replace("_", "").isalnum():
            raise ProfileError(
                f"[crawl.sources.{name}] module {module!r}: a crawl/sources/<module>.py name"
            )
        configured[str(name)] = SourceConfig(
            name=str(name),
            enabled=bool(table.get("enabled", True)),
            module=module,
            policy=_policy(table, default, f"[crawl.sources.{name}]"),
            settings={
                key: value for key, value in table.items() if key not in RESERVED
            },
        )
    default_sources = [n for n, c in configured.items() if c.enabled]
    try:
        http = HttpSettings(
            user_agent=str(crawl.get("user_agent") or DEFAULT_USER_AGENT),
            timeout=float(crawl.get("timeout", 60)),
            retries=int(crawl.get("retries", 4)),
            total_concurrency=int(crawl.get("total_concurrency", 32)),
            default=default,
            hosts=hosts,
        )
        max_file_bytes = int(crawl.get("max_file_mb", 300)) << 20
    except (TypeError, ValueError) as error:
        raise ProfileError(f"[crawl]: {error}") from None
    return CrawlConfig(
        root=root,
        sources=tuple(str(s) for s in default_sources),
        http=http,
        max_file_bytes=max_file_bytes,
        configured=configured,
    )


__all__ = ["CrawlConfig", "SourceConfig", "load_crawl_config", "parse_crawl_config"]

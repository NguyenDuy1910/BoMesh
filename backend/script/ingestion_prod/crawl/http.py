"""The polite HTTP client every source shares.

* HTTP/1.1 only (the IIS unit sites reset HTTP/2 streams), one connection pool and cookie jar per run.
* robots.txt read once per host and honoured for every request that asks for it (401/403 → all
  disallowed; missing or unreachable → nothing disallowed, as before).
* Per host: a minimum interval between request starts (``rate`` requests/s) and at most
  ``concurrency`` requests in flight; overall at most ``total_concurrency``.
* Retries on network errors and 429/5xx with exponential backoff + jitter; ``Retry-After`` pauses the
  whole host. Other 4xx fail at once.
* Conditional GET from the ETag / Last-Modified the source's checkpoint keeps.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import random
import re
import time
from collections import Counter
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.robotparser import RobotFileParser

import httpx

from script.ingestion_prod.crawl.checkpoint import Checkpoint
from script.ingestion_prod.crawl.urls import host_of

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36"
)
RETRY_STATUS = frozenset({429, 500, 502, 503, 504})
PAGE_LIMIT = 25 << 20


class FetchError(Exception):
    """A request that did not give a usable answer (after retries for transient failures)."""

    def __init__(self, url: str, reason: str, status: int | None = None) -> None:
        super().__init__(
            f"{reason} ({url})"
            if status is None
            else f"HTTP {status}: {reason} ({url})"
        )
        self.url = url
        self.status = status
        self.reason = reason


class RobotsDisallowed(FetchError):
    def __init__(self, url: str) -> None:
        super().__init__(url, "disallowed by robots.txt")


class InvalidFile(FetchError):
    """The answer is not the document it should be (HTML error page, wrong type, too large, empty)."""


@dataclass(frozen=True, slots=True)
class HostPolicy:
    rate: float = 2.0  # request starts per second; 0 = no spacing
    concurrency: int = 4


@dataclass(frozen=True, slots=True)
class HttpSettings:
    user_agent: str = DEFAULT_USER_AGENT
    timeout: float = 60.0
    retries: int = 4
    total_concurrency: int = 32
    default: HostPolicy = HostPolicy()
    hosts: Mapping[str, HostPolicy] = field(default_factory=dict)
    #: Hosts under these domains whose certificate is broken are retried over plain http.
    http_fallback_domains: tuple[str, ...] = ("hcmute.edu.vn",)


@dataclass(slots=True)
class Fetched:
    """A fully read answer; duck-types the parts of ``httpx.Response`` sources use."""

    url: str
    status_code: int
    headers: httpx.Headers
    content: bytes
    encoding: str | None = None

    @property
    def mime(self) -> str:
        return self.headers.get("content-type", "").split(";")[0].strip().lower()

    @property
    def text(self) -> str:
        return self.content.decode(
            self.encoding or _sniff_charset(self.content) or "utf-8", errors="replace"
        )

    def json(self) -> Any:
        return json.loads(self.text.replace("\ufeff", "").strip())

    @property
    def not_modified(self) -> bool:
        return self.status_code == 304


def _sniff_charset(body: bytes) -> str | None:
    match = re.search(
        rb"<meta[^>]+charset=[\"']?([A-Za-z0-9_-]+)", body[:4096], re.IGNORECASE
    )
    if not match:
        return None
    name = match.group(1).decode("ascii", "ignore")
    try:
        "".encode(name)
    except LookupError:
        return None
    return name


def retry_after_seconds(value: str | None) -> float:
    value = (value or "").strip()
    if not value:
        return 0.0
    if value.isdigit():
        return float(value)
    try:
        return max(0.0, parsedate_to_datetime(value).timestamp() - time.time())
    except (TypeError, ValueError):
        return 0.0


class _Host:
    def __init__(self, policy: HostPolicy) -> None:
        self.policy = policy
        self.slots = asyncio.Semaphore(max(1, policy.concurrency))
        self.next_start = 0.0
        self.paused_until = 0.0

    async def turn(self) -> None:
        now = time.monotonic()
        start = max(now, self.next_start, self.paused_until)
        self.next_start = start + (
            1.0 / self.policy.rate if self.policy.rate > 0 else 0.0
        )
        if start > now:
            await asyncio.sleep(start - now)

    def pause(self, seconds: float) -> None:
        self.paused_until = max(self.paused_until, time.monotonic() + seconds)


class PoliteClient:
    """Shared by every source of a run; sources talk to it through :class:`SourceHttp`."""

    def __init__(
        self,
        settings: HttpSettings,
        *,
        stats: Counter[str] | None = None,
        log: logging.Logger | None = None,
    ) -> None:
        self.settings = settings
        self.stats: Counter[str] = stats if stats is not None else Counter()
        self.log = log or logging.getLogger("script.ingestion_prod.crawl.http")
        self.client = httpx.AsyncClient(
            headers={
                "User-Agent": settings.user_agent,
                "Accept-Language": "vi,en;q=0.8",
            },
            follow_redirects=True,
            http1=True,
            http2=False,
            timeout=httpx.Timeout(
                settings.timeout, connect=min(20.0, settings.timeout)
            ),
            limits=httpx.Limits(
                max_connections=settings.total_concurrency * 2,
                max_keepalive_connections=settings.total_concurrency,
            ),
        )
        self.total = asyncio.Semaphore(settings.total_concurrency)
        self.hosts: dict[str, _Host] = {}
        self.robots: dict[str, RobotFileParser] = {}
        self.robots_locks: dict[str, asyncio.Lock] = {}
        self.http_only: set[str] = set()

    def host(self, name: str, fallback: HostPolicy | None = None) -> _Host:
        state = self.hosts.get(name)
        if state is None:
            policy = self.settings.hosts.get(name) or fallback or self.settings.default
            state = self.hosts[name] = _Host(policy)
        return state

    # ---------------------------------------------------------------- robots
    async def robots_for(self, host: str) -> RobotFileParser:
        parser = self.robots.get(host)
        if parser is not None:
            return parser
        async with self.robots_locks.setdefault(host, asyncio.Lock()):
            if host in self.robots:
                return self.robots[host]
            parser = RobotFileParser()
            lines: list[str] = []
            scheme = "http" if host in self.http_only else "https"
            try:
                response = await self.client.get(
                    f"{scheme}://{host}/robots.txt", timeout=20
                )
                text = response.text
                if response.status_code in (401, 403):
                    lines = ["User-agent: *", "Disallow: /"]
                elif response.status_code == 200 and "<html" not in text[:500].lower():
                    lines = text.splitlines()
            except httpx.HTTPError:
                pass  # unreachable robots.txt: nothing is disallowed
            parser.parse(lines)
            self.robots[host] = parser
            return parser

    async def allowed(self, url: str) -> bool:
        host = host_of(url)
        if not host:
            return False
        return (await self.robots_for(host)).can_fetch(self.settings.user_agent, url)

    # ------------------------------------------------------------------ http
    @asynccontextmanager
    async def stream(
        self,
        url: str,
        *,
        method: str = "GET",
        params: Mapping[str, Any] | None = None,
        headers: Mapping[str, str] | None = None,
        data: Any = None,
        robots: bool = True,
        follow_redirects: bool = True,
        policy: HostPolicy | None = None,
        accept_status: frozenset[int] = frozenset({304}),
    ) -> AsyncIterator[httpx.Response]:
        """A streaming response with status < 400 (or in ``accept_status``); the host slot is held
        until the block exits. Raises :class:`FetchError` / :class:`RobotsDisallowed`."""
        if robots and not await self.allowed(url):
            self.stats["robots_disallowed"] += 1
            raise RobotsDisallowed(url)
        host_name = host_of(url)
        host = self.host(host_name, policy)
        retries = max(1, self.settings.retries)
        last = "no attempt"
        response: httpx.Response | None = None
        for attempt in range(1, retries + 1):
            await host.turn()
            await host.slots.acquire()
            await self.total.acquire()
            try:
                request = self.client.build_request(
                    method, url, params=params, headers=headers, data=data
                )
                response = await self.client.send(
                    request, stream=True, follow_redirects=follow_redirects
                )
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                self.total.release()
                host.slots.release()
                last = f"{type(exc).__name__}: {exc}"
                if (
                    url.startswith("https://")
                    and "CERTIFICATE" in str(exc).upper()
                    and any(
                        host_name == d or host_name.endswith("." + d)
                        for d in self.settings.http_fallback_domains
                    )
                ):
                    self.http_only.add(
                        host_name
                    )  # broken certificate: the site also answers on http
                    url = "http://" + url[len("https://") :]
                    continue
                self.stats["retried"] += 1
                await asyncio.sleep(self._backoff(attempt))
                continue
            status = response.status_code
            if status in RETRY_STATUS:
                await response.aclose()
                self.total.release()
                host.slots.release()
                wait = max(
                    retry_after_seconds(response.headers.get("retry-after")),
                    self._backoff(attempt),
                )
                host.pause(wait)
                self.stats["throttled"] += 1
                last = f"HTTP {status}"
                response = None
                continue
            if status >= 400 and status not in accept_status:
                await response.aclose()
                self.total.release()
                host.slots.release()
                raise FetchError(url, response.reason_phrase or "error", status)
            self.stats["requests"] += 1
            break
        if response is None:
            raise FetchError(url, f"gave up after {retries} attempts: {last}")
        try:
            yield response
        finally:
            await response.aclose()
            self.total.release()
            host.slots.release()

    @staticmethod
    def _backoff(attempt: int) -> float:
        return min(60.0, 2.0**attempt) * (0.5 + random.random())

    async def read(self, response: httpx.Response, limit: int = PAGE_LIMIT) -> bytes:
        chunks: list[bytes] = []
        size = 0
        async for chunk in response.aiter_bytes(1 << 16):
            chunks.append(chunk)
            size += len(chunk)
            if size > limit:
                break
        body = b"".join(chunks)
        if (
            body[:2] == b"\x1f\x8b"
        ):  # gzip served without Content-Encoding (sitemap.xml.gz)
            try:
                body = gzip.decompress(body)
            except (OSError, EOFError):
                pass
        return body

    async def aclose(self) -> None:
        await self.client.aclose()


class SourceHttp:
    """``ctx.http``: the shared client with this source's host policy and checkpoint."""

    def __init__(
        self, client: PoliteClient, checkpoint: Checkpoint, policy: HostPolicy
    ) -> None:
        self.client = client
        self.checkpoint = checkpoint
        self.policy = policy

    @property
    def stats(self) -> Counter[str]:
        return self.client.stats

    async def allowed(self, url: str) -> bool:
        return await self.client.allowed(url)

    def stream(self, url: str, **kwargs: Any):
        kwargs.setdefault("policy", self.policy)
        return self.client.stream(url, **kwargs)

    async def request(
        self,
        method: str,
        url: str,
        *,
        params: Mapping[str, Any] | None = None,
        headers: Mapping[str, str] | None = None,
        data: Any = None,
        conditional: bool = False,
        robots: bool = True,
        max_bytes: int = PAGE_LIMIT,
        referer: str | None = None,
        follow_redirects: bool = True,
    ) -> Fetched:
        sent = dict(headers or {})
        if referer:
            sent.setdefault("Referer", referer)
        if conditional:
            etag, modified = self.checkpoint.validators(url)
            if etag:
                sent["If-None-Match"] = etag
            if modified:
                sent["If-Modified-Since"] = modified
        async with self.client.stream(
            url,
            method=method,
            params=params,
            headers=sent,
            data=data,
            robots=robots,
            follow_redirects=follow_redirects,
            policy=self.policy,
            accept_status=frozenset({304, 301, 302, 303, 307, 308})
            if not follow_redirects
            else frozenset({304}),
        ) as response:
            body = (
                b""
                if response.status_code == 304
                else await self.client.read(response, max_bytes)
            )
            fetched = Fetched(
                str(response.url),
                response.status_code,
                response.headers,
                body,
                response.charset_encoding,
            )
        if conditional and fetched.status_code == 200:
            self.checkpoint.set_validators(
                url, fetched.headers.get("etag"), fetched.headers.get("last-modified")
            )
        if fetched.status_code == 304:
            self.client.stats["not_modified"] += 1
        return fetched

    async def get(self, url: str, **kwargs: Any) -> Fetched:
        return await self.request("GET", url, **kwargs)

    async def post(self, url: str, *, data: Any = None, **kwargs: Any) -> Fetched:
        return await self.request("POST", url, data=data, **kwargs)

    async def get_text(self, url: str, **kwargs: Any) -> str:
        return (await self.get(url, **kwargs)).text

    async def get_json(self, url: str, **kwargs: Any) -> Any:
        """JSON body; leading BOMs / whitespace (libopac sends several U+FEFF) are tolerated."""
        return (await self.get(url, **kwargs)).json()


__all__ = [
    "DEFAULT_USER_AGENT",
    "FetchError",
    "Fetched",
    "HostPolicy",
    "HttpSettings",
    "InvalidFile",
    "PoliteClient",
    "RobotsDisallowed",
    "SourceHttp",
]

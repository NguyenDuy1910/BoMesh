"""Where a BoMesh request spends its time, layer by layer (standard library only).

    python3 backend/script/latency_layers.py https://bomesh.bodangdiet.org
    python3 backend/script/latency_layers.py https://bomesh.bodangdiet.org --login you@example.com --together 12

Read-only: GET requests, plus one sign-in with ``--login`` (its session is ended
afterwards). The password is asked for, or read from BOMESH_PASSWORD.

Each request reuses an open connection, as a browser does. Its wait for the first
byte is split into:

- ``edge``:   this machine to the nearest Cloudflare data center and back
  (``/cdn-cgi/trace``, answered there); 0 without Cloudflare;
- ``tunnel``: what remains: Cloudflare to the server and back, through
  cloudflared and Traefik (without Cloudflare, the network to the server);
- ``app``:    the API outside SQL: Python, Qdrant, waiting for the one API process
  or a connection (``Server-Timing`` app - db);
- ``db``:     the request's SQL statements (``Server-Timing`` db).

Next.js pages send no ``Server-Timing``: their server time is inside ``tunnel``.
``--together N`` sends N requests at once, like opening a page: when ``app`` and
``db`` grow with N, the server is the bottleneck, not the network.
"""

from __future__ import annotations

import argparse
import getpass
import http.client
import json
import os
import re
import ssl
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from threading import Barrier
from time import perf_counter
from urllib.parse import quote, urlsplit

PUBLIC = ("/health", "/api/v1/samples?pageSize=1", "/chat")
_METRIC = re.compile(r"(app|db);dur=([\d.]+)")


@dataclass(frozen=True, slots=True)
class Sample:
    total: float
    app: float | None
    db: float | None
    status: int
    data_center: str


class Client:
    """One keep-alive connection."""

    def __init__(self, base: str, token: str | None = None) -> None:
        url = urlsplit(base)
        if url.scheme == "https":
            self._http: http.client.HTTPConnection = http.client.HTTPSConnection(
                url.netloc, timeout=60, context=ssl.create_default_context()
            )
        else:
            self._http = http.client.HTTPConnection(url.netloc, timeout=60)
        self._headers = {"User-Agent": "bomesh-latency-layers"}
        if token:
            self._headers["Authorization"] = f"Bearer {token}"
        self._http.connect()

    def request(self, method: str, path: str, body: object = None) -> tuple[Sample, bytes]:
        headers = dict(self._headers)
        payload = None
        if body is not None:
            payload = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        started = perf_counter()
        self._http.request(method, path, body=payload, headers=headers)
        response = self._http.getresponse()
        total = (perf_counter() - started) * 1000
        content = response.read()
        metrics = dict(_METRIC.findall(response.headers.get("Server-Timing") or ""))
        ray = response.headers.get("CF-RAY") or ""
        sample = Sample(
            total=total,
            app=float(metrics["app"]) if "app" in metrics else None,
            db=float(metrics["db"]) if "db" in metrics else None,
            status=response.status,
            data_center=ray.rpartition("-")[2],
        )
        return sample, content

    def close(self) -> None:
        self._http.close()


def percentile(values: Sequence[float], share: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def measure_edge(base: str, runs: int) -> float:
    """Median round trip to Cloudflare, 0 when the address is not behind it."""
    client = Client(base)
    try:
        client.request("GET", "/health")  # the first request also warms the connection
        samples = [client.request("GET", "/cdn-cgi/trace")[0] for _ in range(runs)]
    finally:
        client.close()
    if samples[0].status != 200 or not samples[0].data_center:
        return 0.0
    return percentile([sample.total for sample in samples], 0.5)


def one_by_one(base: str, token: str | None, path: str, runs: int) -> list[Sample]:
    client = Client(base, token)
    try:
        client.request("GET", path)
        return [client.request("GET", path)[0] for _ in range(runs)]
    finally:
        client.close()


def together(base: str, token: str | None, paths: Sequence[str], runs: int, count: int) -> dict[str, list[Sample]]:
    """``count`` connections sending at the same moment, ``runs`` times."""
    barrier = Barrier(count)

    def worker(number: int) -> tuple[str, list[Sample]]:
        path = paths[number % len(paths)]
        client = Client(base, token)
        try:
            client.request("GET", path)
            samples = []
            for _ in range(runs):
                barrier.wait(timeout=120)
                samples.append(client.request("GET", path)[0])
            return path, samples
        except BaseException:
            barrier.abort()
            raise
        finally:
            client.close()

    results: dict[str, list[Sample]] = {}
    with ThreadPoolExecutor(max_workers=count) as pool:
        for path, samples in pool.map(worker, range(count)):
            results.setdefault(path, []).extend(samples)
    return results


def report(title: str, results: dict[str, list[Sample]], edge: float) -> None:
    print(f"\n{title}\n{'total p50':>10}{'p95':>8} |{'edge':>7}{'tunnel':>8}{'app':>7}{'db':>7}  ms, median of each layer")
    for path, samples in results.items():
        total = percentile([s.total for s in samples], 0.5)
        network = percentile([max(0.0, s.total - edge - (s.app or 0.0)) for s in samples], 0.5)
        line = f"{total:10.0f}{percentile([s.total for s in samples], 0.95):8.0f} |{edge:7.0f}{network:8.0f}"
        if samples[0].app is None:
            line += f"{'-':>7}{'-':>7}"
        else:
            # Statements of one request may overlap, so their sum can exceed its elapsed time.
            code = percentile([max(0.0, (s.app or 0.0) - (s.db or 0.0)) for s in samples], 0.5)
            line += f"{code:7.0f}{percentile([s.db or 0.0 for s in samples], 0.5):7.0f}"
        statuses = {s.status for s in samples}
        note = "" if statuses == {200} else f"  HTTP {', '.join(map(str, sorted(statuses)))}"
        centers = "/".join(sorted({s.data_center for s in samples} - {""}))
        print(f"{line}  {path[:90]}{f'  [{centers}]' if centers else ''}{note}")


def sign_in(base: str, login: str) -> tuple[str, str]:
    password = os.environ.get("BOMESH_PASSWORD") or getpass.getpass(f"Password of {login}: ")
    identity = {"email": login} if "@" in login else {"username": login}
    client = Client(base)
    try:
        sample, content = client.request(
            "POST", "/api/v1/sessions", {"credential": {"password": {**identity, "password": password}}}
        )
    finally:
        client.close()
    if sample.status != 200:
        raise SystemExit(f"Sign-in failed: HTTP {sample.status}")
    session = json.loads(content)
    return session["accessToken"], session["name"]


def member_paths(base: str, token: str) -> tuple[str, ...]:
    """Reads that open with a member's page, in the first workspace of the account."""
    client = Client(base, token)
    try:
        query = f"filter={quote('membership = ACTIVE')}&pageSize=1"
        workspaces = json.loads(client.request("GET", f"/api/v1/workspaces?{query}")[1]).get("workspaces", [])
    finally:
        client.close()
    if not workspaces:
        raise SystemExit("The account is a member of no workspace.")
    root = f"/api/v1/{workspaces[0]['name']}"
    documents = quote("itemKind = DOCUMENT AND document.publicationState = PUBLISHED")
    return (
        f"{root}/members/me",
        f"{root}/assistant",
        f"{root}/conversations?pageSize=20",
        f"{root}/spaces?pageSize=21",
        f"{root}/items?pageSize=1&filter={documents}",
        f"{root}/items?pageSize=24&filter={documents}",
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("base", help="address to measure, e.g. https://bomesh.bodangdiet.org")
    parser.add_argument("--login", help="email or username: measure a member's reads too")
    parser.add_argument("--path", action="append", help="measure this path instead (repeatable)")
    parser.add_argument("--runs", type=int, default=20)
    parser.add_argument("--together", type=int, default=0, metavar="N", help="also send N requests at once")
    options = parser.parse_args()
    if options.runs < 1 or options.together < 0:
        parser.error("--runs must be at least 1 and --together at least 0")
    base = options.base.rstrip("/")

    token, session = sign_in(base, options.login) if options.login else (None, None)
    try:
        members = member_paths(base, token) if token and not options.path else ()
        paths = tuple(options.path or (*PUBLIC, *members))
        edge = measure_edge(base, options.runs)
        report("One request at a time", {p: one_by_one(base, token, p, options.runs) for p in paths}, edge)
        if options.together:
            reads = members or paths
            results = together(base, token, reads, options.runs, options.together)
            report(f"{options.together} requests at once", results, edge)
    finally:
        if session:
            client = Client(base, token)
            client.request("DELETE", f"/api/v1/{session}")
            client.close()


if __name__ == "__main__":
    main()

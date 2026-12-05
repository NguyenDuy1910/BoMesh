"""The crawl commands of ``python -m script.ingestion_prod <profile> …``."""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys

from script.ingestion_prod.console import Console
from script.ingestion_prod.profile import Profile, ProfileError

CRAWL_COMMANDS = frozenset({"crawl", "crawl-report", "retry-failed", "crawl-convert"})
INTERRUPTED = 130


def add_crawl_commands(commands: argparse._SubParsersAction) -> None:
    crawl = commands.add_parser(
        "crawl", help="crawl sources into the data root (records, categories, files)"
    )
    crawl.add_argument(
        "--sources",
        nargs="+",
        metavar="SOURCE",
        help="default: every enabled [crawl.sources.*]",
    )
    crawl.add_argument("--limit", type=int, help="stop each source after N records")
    crawl.add_argument(
        "--dry-run", action="store_true", help="fetch pages, download and write nothing"
    )
    crawl.add_argument(
        "--refresh",
        action="store_true",
        help="re-read pages/listings for new or changed items",
    )
    crawl.add_argument("--quiet", action="store_true", help="progress line only")
    crawl.add_argument(
        "--i-have-consent",
        dest="consent",
        action="store_true",
        help="the site owner allowed bulk download although robots.txt disallows it (thuvienso only)",
    )
    report = commands.add_parser(
        "crawl-report", help="what the data root holds per source"
    )
    report.add_argument("--sources", nargs="+", metavar="SOURCE")
    retry = commands.add_parser(
        "retry-failed", help="retry the failed/<source>.jsonl entries"
    )
    retry.add_argument(
        "--sources", nargs="+", metavar="SOURCE", help="default: every enabled source"
    )
    retry.add_argument("--quiet", action="store_true")
    convert = commands.add_parser(
        "crawl-convert", help="once: old crawler manifest/state → records/ + state/"
    )
    convert.add_argument(
        "--keep-in-place",
        action="store_true",
        help="do not move the old files to legacy/",
    )


def crawl_command(args: argparse.Namespace, profile: Profile, console: Console) -> int:
    from script.ingestion_prod.crawl.config import load_crawl_config
    from script.ingestion_prod.crawl.runner import (
        CrawlOptions,
        crawl_report,
        run_sources,
    )

    logging.basicConfig(
        level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s"
    )
    try:
        config = load_crawl_config(profile)
        if args.command == "crawl-report":
            return crawl_report(config, console, tuple(args.sources or ()))
        if args.command == "crawl-convert":
            from script.ingestion_prod.crawl.convert import convert

            return convert(config, console, move=not args.keep_in_place)
        options = CrawlOptions(
            sources=tuple(args.sources or ()),
            limit=getattr(args, "limit", None),
            dry_run=getattr(args, "dry_run", False),
            refresh=getattr(args, "refresh", False),
            quiet=getattr(args, "quiet", False),
            consent=getattr(args, "consent", False),
        )
        return asyncio.run(
            run_sources(config, options, console, retry=args.command == "retry-failed")
        )
    except ProfileError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        console.say("interrupted — run the same command again to resume")
        return INTERRUPTED


__all__ = ["CRAWL_COMMANDS", "add_crawl_commands", "crawl_command"]

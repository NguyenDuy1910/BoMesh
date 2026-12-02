"""The review of what ``process`` analyzed: every imported document's value assessment.

A cohort run analyzes each unpublished document and stores its assessment in
``document_profiles`` (verdict ``ok | review | reject``, value, flags, reasons,
near-duplicates; ``document_contract.md`` "Document value gate"). This module
reads it for the documents the ledger imported and the members their archives
expanded into: the ledger copy after each poll of ``process``, the counts of
``status``/``report`` and the admin's review sheet ``reports/review-<ts>.csv``.

A document is *flagged* when its current revision's assessment is not OK and no
acknowledgement covers that revision (``needs_acknowledgement``): ``publish``
skips it unless ``--include-flagged --note``.
"""

from __future__ import annotations

import csv
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from uuid import UUID

from sqlalchemy import or_, select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import DocumentProfile, Item, ItemRevision, ItemUpload
from bomesh.runtime import AppRuntime
from bomesh.services.taxonomy.assessment import is_acknowledged, needs_acknowledgement
from config import AppConfig
from script.ingestion_prod.ledger import ANALYZED, Assessment, Ledger
from script.ingestion_prod.profile import Profile
from script.ingestion_prod.workspace import Target

_CHUNK = 1000
#: Where the review sheet's links point when ``BOMESH_WEB_ORIGINS`` names no web app.
DEFAULT_WEB_ORIGIN = "http://localhost:3000"
#: The verdict column of a document no assessment covers (not analyzed, or an older revision's).
NOT_ASSESSED = "not assessed"
#: Review sheet order: what needs a decision first.
_SEVERITY = {"reject": 0, "review": 1, NOT_ASSESSED: 2, "ok": 3}
CSV_COLUMNS = ("record id", "title", "folder", "verdict", "flags", "reasons", "duplicates", "item link")


@dataclass(frozen=True, slots=True)
class ReviewRow:
    """One document of the review: an imported one or an archive member."""

    item_id: UUID
    record_id: str | None
    title: str
    folder: str
    published: bool
    index_status: str | None
    #: The current revision's assessment; ``None`` when none covers it.
    assessment: Assessment | None
    acknowledged: bool
    #: Publishing needs an acknowledgement (``--include-flagged --note``).
    flagged: bool

    @property
    def verdict(self) -> str:
        return self.assessment.verdict if self.assessment else NOT_ASSESSED


def web_origin(config: AppConfig) -> str:
    """The web app the review sheet links to: the first ``BOMESH_WEB_ORIGINS`` entry."""
    origins = config.server.web_origins
    return (origins[0] if origins else DEFAULT_WEB_ORIGIN).rstrip("/")


def item_link(origin: str, item_id: UUID | str) -> str:
    """The document's page in the web app (reader + Studio actions for editors)."""
    return f"{origin}/doc/{item_id}"


def _assessment(profile: DocumentProfile | None, revision: int | None) -> Assessment | None:
    if profile is None or profile.assessment_verdict is None or profile.assessment_revision != revision:
        return None
    details = profile.assessment or {}
    return Assessment(
        verdict=profile.assessment_verdict,
        value=profile.assessment_value,
        flags=tuple(profile.assessment_flags or ()),
        reasons=tuple(str(reason) for reason in details.get("reasons") or ()),
        duplicates=tuple(str(item) for item in details.get("duplicates") or ()),
    )


async def assessments(runtime: AppRuntime, item_ids: Sequence[str]) -> dict[str, Assessment | None]:
    """Each item's assessment for its current revision (``None``: none covers it)."""
    found: dict[str, Assessment | None] = {}
    ids = [UUID(item) for item in item_ids]
    for start in range(0, len(ids), _CHUNK):
        chunk = ids[start : start + _CHUNK]
        async with transaction_scope(runtime.sessions()) as session:
            rows = (
                await session.execute(
                    select(Item.id, ItemRevision.revision_number, DocumentProfile)
                    .outerjoin(ItemRevision, ItemRevision.id == Item.current_revision_id)
                    .outerjoin(DocumentProfile, DocumentProfile.item_id == Item.id)
                    .where(Item.id.in_(chunk))
                )
            ).all()
        found.update({str(item_id): _assessment(profile, revision) for item_id, revision, profile in rows})
    return found


async def sync_assessments(runtime: AppRuntime, ledger: Ledger) -> int:
    """Copy into the ledger the assessments of the analyzed documents it does not hold yet; how many."""
    pending = ledger.unassessed()
    if not pending:
        return 0
    found = await assessments(runtime, pending)
    ledger.record_assessments({item: found.get(item) for item in pending})
    return len(pending)


async def review_rows(runtime: AppRuntime, target: Target, ledger: Ledger) -> list[ReviewRow]:
    """Every live document the ledger imported (archive members included), most severe first."""
    imported = ledger.by_item()
    folders = {item_id: path for path, item_id in target.folders.items()}
    ids = [UUID(item) for item in imported]
    rows: list[ReviewRow] = []
    for start in range(0, len(ids), _CHUNK):
        chunk = ids[start : start + _CHUNK]
        async with transaction_scope(runtime.sessions()) as session:
            found = (
                await session.execute(
                    select(
                        Item.id,
                        Item.item_name,
                        Item.parent_item_id,
                        Item.is_published,
                        Item.index_status,
                        ItemUpload.archive_item_id,
                        ItemRevision.revision_number,
                        DocumentProfile,
                    )
                    .outerjoin(ItemUpload, ItemUpload.item_id == Item.id)
                    .outerjoin(ItemRevision, ItemRevision.id == Item.current_revision_id)
                    .outerjoin(DocumentProfile, DocumentProfile.item_id == Item.id)
                    .where(
                        Item.tenant_id == target.workspace_id,
                        or_(Item.id.in_(chunk), ItemUpload.archive_item_id.in_(chunk)),
                        Item.item_kind == "document",
                        Item.deleted_at.is_(None),
                    )
                )
            ).all()
        for item_id, name, parent, published, index_status, archive, revision, profile in found:
            origin = imported.get(str(item_id)) or imported.get(str(archive))
            rows.append(
                ReviewRow(
                    item_id=item_id,
                    record_id=origin.record_id if origin else None,
                    title=name,
                    folder=folders.get(parent, origin.folder if origin else ""),
                    published=bool(published),
                    index_status=index_status,
                    assessment=_assessment(profile, revision),
                    acknowledged=is_acknowledged(profile, revision),
                    flagged=needs_acknowledgement(profile, revision),
                )
            )
    return sorted(rows, key=lambda row: (_SEVERITY.get(row.verdict, 2), row.folder, row.title))


def refresh_ledger(ledger: Ledger, rows: Iterable[ReviewRow]) -> None:
    """Bring the ledger's copy of the analyzed documents' assessments in line with the database."""
    analyzed = {doc.item_id for doc in ledger.documents((ANALYZED,)) if doc.item_id}
    ledger.record_assessments({str(row.item_id): row.assessment for row in rows if str(row.item_id) in analyzed})


@dataclass
class ReviewSummary:
    documents: int = 0
    verdicts: Counter[str] = field(default_factory=Counter)
    flags: Counter[str] = field(default_factory=Counter)
    reasons: Counter[str] = field(default_factory=Counter)
    #: ``index_status`` → documents (analyzed, held, ready, …).
    index: Counter[str] = field(default_factory=Counter)
    #: Unpublished documents ``publish`` skips without ``--include-flagged``.
    flagged_unpublished: int = 0
    #: Published but held: flagged after publishing; ``publish --include-flagged`` releases them.
    held: int = 0
    acknowledged: int = 0
    sheet: Path | None = None


def summarize(rows: Iterable[ReviewRow]) -> ReviewSummary:
    summary = ReviewSummary()
    for row in rows:
        summary.documents += 1
        summary.verdicts[row.verdict] += 1
        summary.index[row.index_status or "unknown"] += 1
        if row.assessment is not None:
            summary.flags.update(row.assessment.flags)
            summary.reasons.update(row.assessment.reasons)
        if row.flagged and not row.published:
            summary.flagged_unpublished += 1
        if row.published and row.index_status == "held":
            summary.held += 1
        summary.acknowledged += row.acknowledged
    return summary


def render_review(summary: ReviewSummary, *, markdown: bool, top: int = 10) -> list[str]:
    """The review block of ``status``/``report``: verdicts, flags, top reasons, index states."""
    lines = ["## Review (value assessment)" if markdown else "\nReview (value assessment)"]
    if not summary.documents:
        return [*lines, "no imported document in the workspace yet"]

    def pairs(counter: Counter[str], label: str) -> list[str]:
        if markdown:
            return [f"| {label} | documents |", "| --- | ---: |"] + [
                f"| {key} | {value} |" for key, value in counter.most_common()
            ]
        width = max([len(key) for key in counter] + [len(label)])
        return [f"  {key.ljust(width)}  {value}" for key, value in counter.most_common()]

    lines += pairs(summary.verdicts, "verdict")
    if summary.flags:
        lines.append("" if markdown else "  flags:")
        lines += pairs(summary.flags, "flag")
    if summary.reasons:
        lines.append("\ntop reasons:" if markdown else "  top reasons:")
        lines += [
            f"{'- ' if markdown else '  '}{reason} ({count})" for reason, count in summary.reasons.most_common(top)
        ]
    lines.append("" if markdown else "  index states:")
    lines += pairs(summary.index, "index state")
    lines.append(
        f"flagged, unpublished (publish skips them without --include-flagged): {summary.flagged_unpublished}; "
        f"published but held: {summary.held}; acknowledged: {summary.acknowledged}"
    )
    if summary.sheet is not None:
        lines.append(f"review sheet: {summary.sheet}")
    return lines


def write_review_csv(profile: Profile, rows: Sequence[ReviewRow], *, origin: str, created: datetime) -> Path:
    """``reports/review-<ts>.csv``: one line per document, most severe first (UTF-8 with BOM for Excel)."""
    profile.reports.mkdir(parents=True, exist_ok=True)
    path = profile.reports / f"review-{created:%Y%m%d-%H%M%S}.csv"
    titles = {str(row.item_id): row.title for row in rows}
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(CSV_COLUMNS)
        for row in rows:
            held = row.assessment
            writer.writerow(
                (
                    row.record_id or "",
                    row.title,
                    row.folder or "(collection root)",
                    row.verdict,
                    " ".join(held.flags) if held else "",
                    "; ".join(held.reasons) if held else "",
                    "; ".join(
                        f"{titles[item]} {item_link(origin, item)}" if item in titles else item_link(origin, item)
                        for item in (held.duplicates if held else ())
                    ),
                    item_link(origin, row.item_id),
                )
            )
    return path


__all__ = [
    "CSV_COLUMNS",
    "NOT_ASSESSED",
    "ReviewRow",
    "ReviewSummary",
    "assessments",
    "item_link",
    "refresh_ledger",
    "render_review",
    "review_rows",
    "summarize",
    "sync_assessments",
    "web_origin",
    "write_review_csv",
]

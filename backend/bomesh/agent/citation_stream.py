from __future__ import annotations

from collections.abc import Mapping

from bomesh.agent.models import CitationReferences, Evidence
from bomesh.agent.protocol import (
    DOCUMENT_CITATION_TYPE,
    Annotation,
    MessageItem,
    OutputText,
    ResponseContentPartDoneEvent,
    ResponseOutputItemDoneEvent,
    ResponseOutputTextAnnotationAddedEvent,
    ResponseOutputTextDeltaEvent,
    ResponseOutputTextDoneEvent,
    ResponseStreamEvent,
)
from bomesh.knowledge import CitationResolver

_PartKey = tuple[int, int]
_CITATION_PREFIX = "[[cite:"
#: The longest model marker held back while it may still close (``[[cite:`` plus a
#: 36-character id plus ``]]`` fits): a longer run is shown as text at once, so the
#: projection never holds the stream back for more than a few deltas.
_MAX_MARKER_LENGTH = 64


class CitationProjection:
    """Rewrite one response stream so citations become inline annotations.

    An internal ``[[cite:ref_1]]`` marker becomes the reader-facing ``[1]`` at
    the exact position the model placed it, plus one annotation whose index
    range brackets that marker. Position therefore survives serialization: the
    client renders a chip where the claim is, not a list at the end.
    """

    def __init__(
        self,
        evidence: Mapping[str, Evidence],
        *,
        workspace_id: str,
        references: CitationReferences | None = None,
    ) -> None:
        self._evidence = evidence
        self._workspace_id = workspace_id
        self._references = references or CitationReferences()
        self._buffers: dict[_PartKey, str] = {}
        self._text: dict[_PartKey, list[str]] = {}
        self._annotations: dict[_PartKey, list[Annotation]] = {}
        self._used_evidence_ids: set[str] = set()

    @property
    def used_evidence_ids(self) -> frozenset[str]:
        """Every evidence id the model actually cited."""

        return frozenset(self._used_evidence_ids)

    def project(self, event: ResponseStreamEvent) -> tuple[ResponseStreamEvent, ...]:
        """Return the events to forward in place of one incoming event."""

        if not self._evidence:
            return (event,)
        if isinstance(event, ResponseOutputTextDeltaEvent):
            return self._delta(event)
        if isinstance(event, ResponseOutputTextDoneEvent):
            key = (event.output_index, event.content_index)
            flushed = self._flush(event)
            return (
                *flushed,
                event.model_copy(update={"text": self._value(key)}),
            )
        if isinstance(event, ResponseContentPartDoneEvent) and isinstance(
            event.part, OutputText
        ):
            key = (event.output_index, event.content_index)
            if key not in self._text:
                return (event,)
            return (
                event.model_copy(
                    update={
                        "part": OutputText(
                            text=self._value(key),
                            annotations=self._merged(key, event.part.annotations),
                        )
                    }
                ),
            )
        if isinstance(event, ResponseOutputItemDoneEvent) and isinstance(
            event.item, MessageItem
        ):
            return (
                event.model_copy(
                    update={"item": self._message(event.output_index, event.item)}
                ),
            )
        return (event,)

    def _delta(
        self, event: ResponseOutputTextDeltaEvent
    ) -> tuple[ResponseStreamEvent, ...]:
        key = (event.output_index, event.content_index)
        events: list[ResponseStreamEvent] = []
        for visible_text, evidence_id in self._push(key, event.delta):
            if visible_text:
                self._text.setdefault(key, []).append(visible_text)
                events.append(event.model_copy(update={"delta": visible_text}))
            if evidence_id:
                events.extend(self._citation_events(event, key, evidence_id))
        self._text.setdefault(key, [])
        return tuple(events)

    def _flush(
        self, event: ResponseOutputTextDoneEvent
    ) -> tuple[ResponseStreamEvent, ...]:
        key = (event.output_index, event.content_index)
        trailing = self._buffers.pop(key, "")
        if not trailing:
            return ()
        # The text ended: a marker still open (``[[cite:ref_1`` or ``[[cite:ref_1]``) is
        # read as written, never shown as a marker.
        fragments, _ = _process_citation_buffer(trailing, self._evidence, final=True)
        self._used_evidence_ids.update(evidence_id for _, evidence_id in fragments if evidence_id)
        delta = ResponseOutputTextDeltaEvent(
            item_id=event.item_id,
            output_index=event.output_index,
            content_index=event.content_index,
            delta="",
        )
        events: list[ResponseStreamEvent] = []
        for visible_text, evidence_id in fragments:
            if visible_text:
                self._text.setdefault(key, []).append(visible_text)
                events.append(delta.model_copy(update={"delta": visible_text}))
            if evidence_id:
                events.extend(self._citation_events(delta, key, evidence_id))
        return tuple(events)

    def _push(self, key: _PartKey, delta: str) -> list[tuple[str, str | None]]:
        fragments, self._buffers[key] = _process_citation_buffer(
            self._buffers.get(key, "") + delta, self._evidence
        )
        self._used_evidence_ids.update(
            evidence_id for _, evidence_id in fragments if evidence_id
        )
        return fragments

    def _citation_events(
        self,
        event: ResponseOutputTextDeltaEvent,
        key: _PartKey,
        evidence_id: str,
    ) -> tuple[ResponseStreamEvent, ...]:
        """Emit the reader-facing marker and the annotation that locates it.

        The marker is one whole delta, so a client never sees a half-written
        citation even though the model's own marker arrived split across
        several deltas. Passages of one document share its number, so a second
        passage cited right after the first adds no visible ``[1][1]``: its
        annotation points at the marker already shown.
        """

        number = self._references.number(evidence_id)
        marker = f"[{number}]"
        text = self._value(key)
        settled = text.rstrip()
        repeated = settled.endswith(marker)
        start = len(settled) - len(marker) if repeated else len(text)
        if not repeated:
            self._text.setdefault(key, []).append(marker)
        annotations = self._annotations.setdefault(key, [])
        annotation = _document_citation(
            self._evidence[evidence_id],
            workspace_id=self._workspace_id,
            number=number,
            start=start,
            end=start + len(marker),
        )
        annotations.append(annotation)
        added = ResponseOutputTextAnnotationAddedEvent(
            item_id=event.item_id,
            output_index=event.output_index,
            content_index=event.content_index,
            annotation_index=len(annotations) - 1,
            annotation=annotation,
        )
        if repeated:
            return (added,)
        return (event.model_copy(update={"delta": marker}), added)

    def _message(self, output_index: int, item: MessageItem) -> MessageItem:
        content = tuple(
            OutputText(
                text=self._value((output_index, content_index)),
                annotations=self._merged((output_index, content_index), part.annotations),
            )
            if isinstance(part, OutputText)
            and (output_index, content_index) in self._text
            else part
            for content_index, part in enumerate(item.content)
        )
        return item.model_copy(update={"content": content})

    def _merged(
        self, key: _PartKey, existing: tuple[Annotation, ...]
    ) -> tuple[Annotation, ...]:
        merged = list(existing)
        for annotation in self._annotations.get(key, ()):
            if annotation not in merged:
                merged.append(annotation)
        return tuple(merged)

    def _value(self, key: _PartKey) -> str:
        return "".join(self._text.get(key, ()))


def _document_citation(
    evidence: Evidence,
    *,
    workspace_id: str,
    number: int,
    start: int,
    end: int,
) -> Annotation:
    """Build the one BoMesh annotation type from an evidence record.

    Everything comes from the evidence retrieval issued, never from the model:
    the model only picks which issued reference it cites. The citation names
    its document ``workspaces/{w}/items/{item}``, the cited revision, and the
    blocks (``refs``) of that revision's Structured Document
    (``GetItemContent?revision={n}&version={structure_version}&anchor={ref}``).
    Short-lived preview URLs are deliberately absent: the client resolves
    those per click through the authorized knowledge API.
    """

    target = evidence.target
    item = f"workspaces/{workspace_id}/items/{target.item_id}"
    return {
        "type": DOCUMENT_CITATION_TYPE,
        "start_index": start,
        "end_index": end,
        "citation": {
            "id": evidence.id,
            "reference": evidence.id,
            "number": number,
            "item": item,
            "title": evidence.title,
            "revision": f"{item}/revisions/{target.revision_number}",
            "structure_version": target.structure_version,
            "refs": list(target.refs),
            "quote": target.quote,
            "location": target.location,
            "highlights": [highlight.to_wire() for highlight in target.highlights],
            "original_url": (
                CitationResolver.original_url(evidence.source)
                if evidence.source is not None
                else None
            ),
        },
    }


def _process_citation_buffer(
    buffer: str, evidence: Mapping[str, Evidence], *, final: bool = False
) -> tuple[list[tuple[str, str | None]], str]:
    """Split ``buffer`` into visible text and cited evidence ids, plus what to hold.

    Only a run that can still close as a marker is held: ``[[`` then reference
    characters, at most ``_MAX_MARKER_LENGTH`` long. Any other character ends it at
    once — a closing ``]]``, a single ``]`` the model sometimes writes instead
    (``[[cite:ref_1]`` followed by text), or prose (``[[a b]]`` stays text). With
    ``final`` (the text ended) nothing is held.
    """

    remaining = buffer
    emitted: list[tuple[str, str | None]] = []
    while remaining:
        start = remaining.find("[[")
        if start < 0:
            if remaining.endswith("[") and not final:
                if remaining[:-1]:
                    emitted.append((remaining[:-1], None))
                return emitted, "["
            emitted.append((remaining, None))
            return emitted, ""
        if start:
            emitted.append((remaining[:start], None))
        candidate = remaining[start:]
        end = 2
        while end < len(candidate) and _is_reference_character(candidate[end]):
            end += 1
        if end < len(candidate) and candidate[end] != "]":
            # Prose between double brackets: shown as written.
            emitted.append((candidate[:end], None))
            remaining = candidate[end:]
            continue
        if end == len(candidate) or (end + 1 == len(candidate) and not final):
            # Still open (``[[cite:ref_1`` or ``[[cite:ref_1]``): held while it may close.
            if final:
                fragment = _resolve(candidate, candidate[2:].removesuffix("]"), evidence)
                emitted.append(fragment)
                return emitted, ""
            if len(candidate) <= _MAX_MARKER_LENGTH:
                return emitted, candidate
            emitted.append((candidate, None))
            return emitted, ""
        close = end + 2 if candidate[end + 1 : end + 2] == "]" else end + 1
        emitted.append(_resolve(candidate[:close], candidate[2:end], evidence))
        remaining = candidate[close:]
    return emitted, ""


def _resolve(marker: str, body: str, evidence: Mapping[str, Evidence]) -> tuple[str, str | None]:
    """One closed marker: the citation it names, dropped, or its text."""

    evidence_id = body.removeprefix(_CITATION_PREFIX[2:])
    if body.startswith(_CITATION_PREFIX[2:]):
        # A citation marker only grounds anything when retrieval issued the
        # reference. An invented or stale one is dropped rather than shown:
        # the reader must never see an internal marker as prose, and it
        # must never become a clickable citation.
        return ("", evidence_id) if evidence_id in evidence and _is_reference(evidence_id) else ("", None)
    if evidence_id in evidence and _is_reference(evidence_id):
        # The model sometimes drops the ``cite:`` of the marker; an issued
        # reference between brackets can only mean that citation.
        return "", evidence_id
    return marker, None


def _is_reference_character(character: str) -> bool:
    return character.isalnum() or character in "_.:-"


def _is_reference(text: str) -> bool:
    return bool(text) and all(_is_reference_character(character) for character in text)


__all__ = ["CitationProjection"]

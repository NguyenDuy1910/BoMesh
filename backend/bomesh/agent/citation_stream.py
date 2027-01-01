from __future__ import annotations

from collections.abc import Mapping

from bomesh.agent.answer_links import AnswerLinks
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
from bomesh.agent.citation_alignment import MIN_CLAIM_TERMS, Passages, claim_text, terms
from bomesh.knowledge import CitationResolver

_PartKey = tuple[int, int]
#: What a marker's reference may start with (``[[cite:ref_1]]``); optional, models drop it.
_CITE = "cite:"
#: The longest model marker held back while it may still close (``[[cite:`` plus a
#: 36-character id plus ``]]`` fits): a longer run is shown as text at once, so the
#: projection never holds the stream back for more than a few deltas.
_MAX_MARKER_LENGTH = 64
#: OpenAI models' own marker, written now and then instead of the one asked for:
#: ``cite`` and its references between private-use characters, invisible to a reader.
_NATIVE_OPEN, _NATIVE_CLOSE, _NATIVE_SEPARATOR = "\ue200", "\ue201", "\ue202"
#: The longest native marker held back; it may name a document by its title.
_MAX_NATIVE_LENGTH = 512


class CitationProjection:
    """Rewrite one response stream so citations become inline annotations.

    An internal ``[[cite:ref_1]]`` marker becomes the reader-facing ``[1]`` at
    the exact position the model placed it, plus one annotation whose index
    range brackets that marker. Position therefore survives serialization: the
    client renders a chip where the claim is, not a list at the end.

    The claim a marker closes (the text since the previous marker, on its line)
    decides what the citation shows (:class:`~bomesh.agent.citation_alignment.Passages`):
    the issued passage that states it, and the part of that passage quoted.
    Markers written back to back share one claim.

    ``links`` corrects the answer's links first, so a citation's position counts
    the text as the reader gets it.
    """

    def __init__(
        self,
        evidence: Mapping[str, Evidence],
        *,
        workspace_id: str,
        references: CitationReferences | None = None,
        links: AnswerLinks | None = None,
    ) -> None:
        self._evidence = evidence
        self._workspace_id = workspace_id
        self._references = references or CitationReferences()
        self._links = links
        self._buffers: dict[_PartKey, str] = {}
        self._text: dict[_PartKey, list[str]] = {}
        self._annotations: dict[_PartKey, list[Annotation]] = {}
        self._used_evidence_ids: set[str] = set()
        self._passages = Passages(evidence)
        #: Per part: where the last marker ended, the claim it closed, and the
        #: evidence attached to it while no text has followed (one visible marker).
        self._marker_end: dict[_PartKey, int] = {}
        self._claims: dict[_PartKey, str] = {}
        self._group: dict[_PartKey, list[str]] = {}

    @property
    def used_evidence_ids(self) -> frozenset[str]:
        """Every evidence id the model actually cited."""

        return frozenset(self._used_evidence_ids)

    def project(self, event: ResponseStreamEvent) -> tuple[ResponseStreamEvent, ...]:
        """Return the events to forward in place of one incoming event."""

        if isinstance(event, ResponseOutputTextDeltaEvent):
            return self._delta(event)
        if isinstance(event, ResponseOutputTextDoneEvent):
            key = (event.output_index, event.content_index)
            if key not in self._text:
                return (event,)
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
        text = self._links.push(key, event.delta) if self._links is not None else event.delta
        for visible_text, evidence_id in self._push(key, text):
            if visible_text:
                self._append_text(key, visible_text)
                events.append(event.model_copy(update={"delta": visible_text}))
            if evidence_id:
                events.extend(self._citation_events(event, key, evidence_id))
        self._text.setdefault(key, [])
        return tuple(events)

    def _flush(
        self, event: ResponseOutputTextDoneEvent
    ) -> tuple[ResponseStreamEvent, ...]:
        key = (event.output_index, event.content_index)
        trailing = self._buffers.pop(key, "") + (self._links.flush(key) if self._links is not None else "")
        if not trailing:
            return ()
        # The text ended: a marker still open (``[[cite:ref_1`` or ``[[cite:ref_1]``) is
        # read as written, never shown as a marker.
        fragments, _ = _process_citation_buffer(trailing, self._evidence, final=True)
        delta = ResponseOutputTextDeltaEvent(
            item_id=event.item_id,
            output_index=event.output_index,
            content_index=event.content_index,
            delta="",
        )
        events: list[ResponseStreamEvent] = []
        for visible_text, evidence_id in fragments:
            if visible_text:
                self._append_text(key, visible_text)
                events.append(delta.model_copy(update={"delta": visible_text}))
            if evidence_id:
                events.extend(self._citation_events(delta, key, evidence_id))
        return tuple(events)

    def _push(self, key: _PartKey, delta: str) -> list[tuple[str, str | None]]:
        fragments, self._buffers[key] = _process_citation_buffer(
            self._buffers.get(key, "") + delta, self._evidence
        )
        return fragments

    def _append_text(self, key: _PartKey, text: str) -> None:
        self._text.setdefault(key, []).append(text)
        if text.strip():
            # Text after a marker: the next marker closes a claim of its own.
            self._group.pop(key, None)

    def _claim(self, key: _PartKey) -> str:
        """The claim the marker about to be placed closes: the text since the previous marker,
        on its line (a line too short to say anything takes the line before as well). Markers
        written back to back close the same claim."""

        if self._group.get(key):
            return self._claims.get(key, "")
        text = self._value(key)
        since = self._marker_end.get(key, 0)
        end = len(text.rstrip())
        line = text.rfind("\n", 0, end) + 1
        start = max(since, line)
        if len(set(terms(claim_text(text[start:end])))) < MIN_CLAIM_TERMS and since < line:
            start = max(since, text.rfind("\n", 0, max(line - 1, 0)) + 1)
        claim = text[start:end]
        self._claims[key] = claim
        return claim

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

        claim = self._claim(key)
        group = self._group.setdefault(key, [])
        evidence_id = self._passages.align(evidence_id, claim, taken=group)
        if evidence_id in group:
            return ()
        group.append(evidence_id)
        self._used_evidence_ids.add(evidence_id)
        number = self._references.number(evidence_id)
        marker = f"[{number}]"
        text = self._value(key)
        settled = text.rstrip()
        repeated = settled.endswith(marker)
        start = len(settled) - len(marker) if repeated else len(text)
        if not repeated:
            self._text.setdefault(key, []).append(marker)
        self._marker_end[key] = start + len(marker)
        annotations = self._annotations.setdefault(key, [])
        annotation = _document_citation(
            self._evidence[evidence_id],
            workspace_id=self._workspace_id,
            number=number,
            start=start,
            end=start + len(marker),
            quote=self._passages.quote(evidence_id, claim),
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
    quote: str | None = None,
) -> Annotation:
    """Build the one BoMesh annotation type from an evidence record.

    Everything comes from the evidence retrieval issued, never from the model:
    the model only picks which issued reference it cites. The citation names
    its document ``workspaces/{w}/items/{item}``, the cited revision, and the
    blocks (``refs``) of that revision's Structured Document
    (``GetItemContent?revision={n}&version={structure_version}&anchor={ref}``).
    ``quote`` is the part of the passage that states the claim (else the
    passage's own quote, its beginning). Short-lived preview URLs are
    deliberately absent: the client resolves those per click through the
    authorized knowledge API.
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
            "quote": quote or target.quote,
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

    A marker is one or two ``[``, an optional ``cite:``, a reference and one or
    two ``]``: models write ``[[cite:ref_1]]``, ``[[ref_1]]``, ``[cite:ref_1]``
    or ``[ref_1]``. Only a run that can still become one is held: its text after
    the brackets is a prefix of ``cite:`` + reference characters or of an issued
    reference, at most ``_MAX_MARKER_LENGTH`` long. Anything else (``[3``,
    ``[Điều 5]``, ``[[a b]]``) is shown at once. With ``final`` (the text ended)
    nothing is held. A native marker (``_NATIVE_OPEN``) is read the same way: its
    issued references are citations and the rest of it is never shown.
    """

    remaining = buffer
    emitted: list[tuple[str, str | None]] = []
    while remaining:
        start = next(
            (i for i, character in enumerate(remaining) if character in ("[", _NATIVE_OPEN)), -1
        )
        if start < 0:
            emitted.append((remaining, None))
            return emitted, ""
        if start:
            emitted.append((remaining[:start], None))
        candidate = remaining[start:]
        if candidate[0] == _NATIVE_OPEN:
            length = _native_length(candidate)
            if length is None:
                if not final and len(candidate) <= _MAX_NATIVE_LENGTH:
                    return emitted, candidate
                length = len(candidate) if final else 1
            emitted.extend(_resolve_native(candidate[:length], evidence))
            remaining = candidate[length:]
            continue
        opening = 2 if candidate.startswith("[[") else 1
        end = opening
        while end < len(candidate) and _is_reference_character(candidate[end]):
            end += 1
        body = candidate[opening:end]
        if (end < len(candidate) and candidate[end] != "]") or not _may_be_marker(body, evidence):
            # Prose between brackets: shown as written, the brackets included.
            shown = max(end, opening)
            emitted.append((candidate[:shown], None))
            remaining = candidate[shown:]
            continue
        if end == len(candidate) or (opening == 2 and end + 1 == len(candidate) and not final):
            # Still open (``[ref_1``, ``[[cite:ref_1`` or ``[[cite:ref_1]``): held while it may close.
            if final:
                emitted.append(_resolve(candidate, body, evidence))
                return emitted, ""
            if len(candidate) <= _MAX_MARKER_LENGTH:
                return emitted, candidate
            emitted.append((candidate, None))
            return emitted, ""
        close = end + 2 if opening == 2 and candidate[end + 1 : end + 2] == "]" else end + 1
        emitted.append(_resolve(candidate[:close], body, evidence))
        remaining = candidate[close:]
    return emitted, ""


def _native_length(candidate: str) -> int | None:
    """How much of ``candidate`` is the native marker it opens with; ``None`` while still open.

    A marker never spans lines: one left unclosed ends with its line.
    """

    for index, character in enumerate(candidate):
        if character == _NATIVE_CLOSE:
            return index + 1
        if character == "\n":
            return index
    return None


def _resolve_native(marker: str, evidence: Mapping[str, Evidence]) -> list[tuple[str, str | None]]:
    """The citations a native marker names; what retrieval never issued is dropped."""

    names = marker.strip(_NATIVE_OPEN + _NATIVE_CLOSE).split(_NATIVE_SEPARATOR)[1:]
    ids = (name.strip().removeprefix(_CITE) for name in names)
    return [("", name) for name in ids if name in evidence and _is_reference(name)]


def _may_be_marker(body: str, evidence: Mapping[str, Evidence]) -> bool:
    """Whether the text after a marker's brackets can still be (or is) a marker's."""

    if _CITE.startswith(body) or body.startswith(_CITE):
        return True
    return any(evidence_id.startswith(body) for evidence_id in evidence)


def _resolve(marker: str, body: str, evidence: Mapping[str, Evidence]) -> tuple[str, str | None]:
    """One closed marker: the citation it names, dropped, or its text."""

    evidence_id = body.removeprefix(_CITE)
    if body.startswith(_CITE):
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

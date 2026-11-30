"""Build immutable retrieval chunks from canonical connector chunks."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Mapping, Sequence

from bomesh.connector.protocol import (
    AccessPolicy,
    Chunk,
    DocumentItem,
    EffectiveAccess,
    Hierarchy,
    SourceIdentity,
)
from bomesh.document_index import (
    ChunkContext,
    ChunkContextGenerator,
    ClassificationCache,
    ClassificationRequest,
    ContextCache,
    ContextualChunk,
    DocumentClassification,
    IndexProgress,
    ModelUsage,
)
from bomesh.provider_gate import ProviderUnavailableError

log = logging.getLogger(__name__)

_DOCUMENT_CONTEXT_MAX_CHARACTERS = 12_000
_DOCUMENT_CONTEXT_METADATA_MAX_CHARACTERS = 3_000
_DOCUMENT_CONTEXT_CHUNK_MAX_CHARACTERS = 2_000
#: The line of a classification context after which the chunk excerpts follow;
#: the lines before it are the Document's metadata.
CLASSIFICATION_EXCERPTS_HEADING = "Leading canonical chunk excerpts:"
#: A window is the run of neighbouring chunks one contextualization prompt
#: shows in full; one call asks for the context of every chunk of it (the
#: window is sent once, not once per batch). Kept well under the provider's
#: 32k-token price tier.
_WINDOW_MAX_CHUNKS = 24
_WINDOW_MAX_CHARACTERS = 14_000
#: The leading excerpt that situates a window that does not start the document.
_OVERVIEW_LEADING_CHARACTERS = 3_000
#: Windows contextualized at the same time for one document (every call also
#: waits for a slot of the process's model gate).
_WINDOW_CONCURRENCY = 4
#: A document this short is its own context: title, section and summary say
#: what a model would. (Ingest bench 2026-11-29: 4 of 158 documents had at most
#: 2 chunks, 26 had 3-6; with one call per window a short document costs one
#: small call, so the threshold stays.)
_TINY_DOCUMENT_CHUNKS = 2
#: A document whose chunks are at least this share tables (a spreadsheet, a
#: roster, a schedule) gets no model context on its table chunks.
_TABULAR_DOCUMENT_SHARE = 0.8
#: Part of every reuse key: a change of the contextualization prompt or of how
#: windows are built must not reuse contexts written the old way.
CONTEXT_PROMPT_VERSION = "window-v1"
#: Source record hints (``services.taxonomy.profiles.classification_hints``) in
#: the order the document part shows them.
_SOURCE_HINTS = (
    ("source_title", "Source catalogue title"),
    ("source_categories", "Source catalogue categories"),
    ("source_keywords", "Source catalogue keywords"),
    ("source_abstract", "Source catalogue abstract"),
)


class ContextualChunkBuilder:
    """Assemble one retrieval chunk without changing canonical evidence."""

    def contextualize(
        self,
        chunk: Chunk,
        *,
        title: str | None,
        source: SourceIdentity,
        hierarchy: Hierarchy,
        access: AccessPolicy | EffectiveAccess,
        revision_number: int,
        structure_version: str,
        document_summary: str | None = None,
        semantic_context: str | None = None,
        semantic_key: str | None = None,
    ) -> ContextualChunk:
        semantic = semantic_context.strip() if semantic_context and semantic_context.strip() else None
        context = ChunkContext(
            section_path=list(chunk.section_path),
            summary=document_summary,
            semantic=semantic,
            semantic_key=semantic_key if semantic else None,
        )
        prefix = []
        if title:
            prefix.append(f"Document: {title}")
        if chunk.section_path:
            prefix.append(f"Section: {' > '.join(chunk.section_path)}")
        retrieval_context = semantic or document_summary
        if retrieval_context:
            prefix.append(f"Context: {retrieval_context}")
        contextual_text = "\n".join(prefix)
        contextual_text = (
            f"{contextual_text}\n\n{chunk.chunk_text}"
            if contextual_text
            else chunk.chunk_text
        )
        effective_access = (
            access.effective if isinstance(access, AccessPolicy) else access
        )
        return ContextualChunk(
            id=chunk.id,
            item_id=chunk.item_id,
            chunk_index=chunk.chunk_index,
            content_type=chunk.content_type,
            chunk_text=chunk.chunk_text,
            contextual_text=contextual_text,
            context=context,
            title=title,
            source=source,
            hierarchy=hierarchy,
            access=effective_access,
            refs=chunk.refs,
            quote=chunk.quote,
            location=chunk.location,
            highlights=chunk.highlights,
            revision_number=revision_number,
            structure_version=structure_version,
        )


async def build_contextual_chunks(
    chunks: Sequence[Chunk],
    item: DocumentItem,
    *,
    revision_number: int,
    structure_version: str,
    semantic_contextualizer: ChunkContextGenerator | None = None,
    classification: ClassificationRequest | None = None,
    progress: IndexProgress | None = None,
    known_contexts: Mapping[str, str] | None = None,
    classification_cache: ClassificationCache | None = None,
    context_cache: ContextCache | None = None,
) -> tuple[list[ContextualChunk], DocumentClassification | None]:
    """Build retrieval text without modifying the chunks' block refs.

    ``revision_number`` and ``structure_version`` name the Structured Document
    the chunks were cut from; every retrieval chunk carries them.

    With a ``classification`` the Document is first classified (step 0, the
    CLASSIFYING step, :func:`_classification_step`); the model's summary
    stands in for a missing item summary in every chunk's structural context. Then the
    chunks are contextualized window by window (:func:`_windows`): one call
    per window asks for all its chunks. ``known_contexts`` maps a
    reuse key (:func:`_context_key`) to a context written before — the
    Document's previous index — so unchanged chunks cost no model call. Tiny
    and tabular content is not sent (:func:`_needs_context`). Returns the
    chunks and the classification, ``None`` when none was made or it failed.
    ``classification_cache`` holds the Document's earlier classification
    answers: an unchanged document, taxonomy and model cost no model call.
    ``context_cache`` keeps each window's answer as soon as it arrives, so a
    processing that stopped before the points were written loses none of them.
    """

    validated = _validate_chunks(chunks, item)
    chunk_builder = ContextualChunkBuilder()
    own_summary = _metadata_scalar(item.metadata, "summary")
    classified = await _classification_step(
        semantic_contextualizer,
        item,
        validated,
        classification=classification,
        summary=own_summary,
        cache=classification_cache,
        progress=progress,
    )
    summary = own_summary
    if summary is None and classified is not None:
        summary = classified.summary

    semantic: dict[int, tuple[str, str]] = {}
    if semantic_contextualizer is not None:
        semantic = await _contextualize(
            semantic_contextualizer,
            item,
            validated,
            # The model's summary changes from run to run: it would change every
            # reuse key, so windows are situated by the Document's own summary only.
            own_summary=own_summary,
            known=known_contexts or {},
            cache=context_cache,
            progress=progress,
        )
    contextual = []
    for chunk in validated:
        semantic_context, semantic_key = semantic.get(chunk.chunk_index, (None, None))
        contextual.append(
            chunk_builder.contextualize(
                chunk,
                title=item.title,
                source=item.source,
                hierarchy=item.hierarchy,
                access=item.access,
                revision_number=revision_number,
                structure_version=structure_version,
                document_summary=summary,
                semantic_context=semantic_context,
                semantic_key=semantic_key,
            )
        )
    return contextual, classified


async def classify_chunks(
    chunks: Sequence[Chunk],
    item: DocumentItem,
    *,
    semantic_contextualizer: ChunkContextGenerator | None,
    classification: ClassificationRequest,
    classification_cache: ClassificationCache | None = None,
    progress: IndexProgress | None = None,
) -> DocumentClassification | None:
    """Step 0 alone (classifyOnly runs): exactly what :func:`build_contextual_chunks`
    does before contextualizing, without contextualizing anything."""

    return await _classification_step(
        semantic_contextualizer,
        item,
        _validate_chunks(chunks, item),
        classification=classification,
        summary=_metadata_scalar(item.metadata, "summary"),
        cache=classification_cache,
        progress=progress,
    )


async def _classification_step(
    generator: ChunkContextGenerator | None,
    item: DocumentItem,
    chunks: Sequence[Chunk],
    *,
    classification: ClassificationRequest | None,
    summary: str | None,
    cache: ClassificationCache | None,
    progress: IndexProgress | None,
) -> DocumentClassification | None:
    """Step 0: the model's answer when ``classification`` asks it and a
    contextualizer is configured; an empty answer when nothing is asked (the
    rules settled every scheme); ``None`` when no classification was asked for,
    the model is needed but not configured, or the call failed (best effort).
    An unavailable provider is not a failed call: it propagates."""

    if classification is None:
        return None
    if not classification.needs_model:
        return DocumentClassification()
    if generator is None:
        return None
    if progress is not None:
        progress("classifying", 0, 1)
    classified = None
    try:
        classified = await generator.classify(
            document_context=classification_context(item, chunks, summary=summary),
            request=classification,
            title=item.title,
            cache=cache,
        )
    except ProviderUnavailableError:
        raise
    except Exception as exc:  # noqa: BLE001 - classification is best effort
        log.warning(
            "document classification failed for item %s; indexing it unclassified: %s",
            item.id,
            type(exc).__name__,
        )
    if progress is not None:
        progress("classifying", 1, 1)
    return classified


async def _contextualize(
    generator: ChunkContextGenerator,
    item: DocumentItem,
    chunks: Sequence[Chunk],
    *,
    own_summary: str | None,
    known: Mapping[str, str],
    cache: ContextCache | None,
    progress: IndexProgress | None,
) -> dict[int, tuple[str, str]]:
    """``chunk_index`` → (context, reuse key) for every chunk that got one.

    A window's answer is read from ``cache`` when it holds it (the same
    window asked for the same chunks) and stored there as soon as it arrives.
    """

    needed = _needs_context(chunks)
    total = len(chunks)
    done = total - len(needed)
    if progress is not None:
        progress("contextualizing", done, total)
    result: dict[int, tuple[str, str]] = {}
    asked: list[tuple[str, list[Chunk], list[int], dict[int, str], str]] = []
    reused = 0
    for window in _windows(chunks):
        overview = _overview(item, chunks, window, own_summary=own_summary)
        window_key = _window_key(generator.model_name, item.title, overview, window)
        keys = {
            chunk.chunk_index: _context_key(window_key, chunk)
            for chunk in window
            if chunk.chunk_index in needed
        }
        targets = []
        for index, key in keys.items():
            previous = known.get(key)
            if previous:
                result[index] = (previous, key)
                reused += 1
            else:
                targets.append(index)
        if targets:
            asked.append((overview, list(window), targets, keys, _answer_key(window_key, targets)))
    done += reused
    if progress is not None:
        progress("contextualizing", done, total)

    gate = asyncio.Semaphore(_WINDOW_CONCURRENCY)
    usage = ModelUsage()

    async def run(
        overview: str,
        window: list[Chunk],
        targets: list[int],
        keys: dict[int, str],
        answer_key: str,
    ) -> None:
        nonlocal done, reused, usage
        async with gate:
            contexts = await _stored_contexts(cache, answer_key, targets) if cache is not None else None
            if contexts is not None:
                reused += len(contexts)
            else:
                try:
                    answer = await generator.describe_window(
                        title=item.title, overview=overview, window=window, targets=targets
                    )
                except ProviderUnavailableError:
                    raise
                except Exception as exc:  # noqa: BLE001 - enrichment is best effort
                    log.warning(
                        "semantic context generation failed for a window of item %s; "
                        "using structural context: %s",
                        item.id,
                        type(exc).__name__,
                    )
                    answer = None
                if answer is not None:
                    usage += answer.usage
                    contexts = answer.contexts
                    if cache is not None and contexts:
                        await _store_contexts(cache, answer_key, contexts)
        for index, context in (contexts or {}).items():
            if index in keys:
                result[index] = (context, keys[index])
        done += len(targets)
        if progress is not None:
            progress("contextualizing", done, total)

    await asyncio.gather(*(run(*window) for window in asked))
    log.info(
        "contextualization: item %s, %d chunks, %d needed context, %d reused, %d written,"
        " %d windows, %d calls, input %d tokens (%d cached), output %d tokens",
        item.id,
        total,
        len(needed),
        reused,
        len(result) - reused,
        len(asked),
        usage.calls,
        usage.input_tokens,
        usage.cached_tokens,
        usage.output_tokens,
    )
    return result


def _needs_context(chunks: Sequence[Chunk]) -> set[int]:
    """The chunks worth a model call (``chunk_index``).

    None in a tiny document (its title, section and summary already situate
    it); in a mostly tabular document (spreadsheets, rosters, schedules), none
    of its table chunks: each row block would cost a call for a context the
    sheet name, section and header already give.
    """

    if len(chunks) <= _TINY_DOCUMENT_CHUNKS:
        return set()
    tables = sum(1 for chunk in chunks if chunk.content_type == "table")
    tabular = tables >= _TABULAR_DOCUMENT_SHARE * len(chunks)
    return {
        chunk.chunk_index
        for chunk in chunks
        if not (tabular and chunk.content_type == "table")
    }


def _windows(chunks: Sequence[Chunk]) -> list[list[Chunk]]:
    """Consecutive chunks in document order, at most ``_WINDOW_MAX_CHUNKS`` and
    about ``_WINDOW_MAX_CHARACTERS`` each (a single larger chunk is its own window)."""

    windows: list[list[Chunk]] = []
    current: list[Chunk] = []
    size = 0
    for chunk in sorted(chunks, key=lambda value: value.chunk_index):
        length = min(len(chunk.chunk_text), _DOCUMENT_CONTEXT_CHUNK_MAX_CHARACTERS)
        if current and (len(current) >= _WINDOW_MAX_CHUNKS or size + length > _WINDOW_MAX_CHARACTERS):
            windows.append(current)
            current, size = [], 0
        current.append(chunk)
        size += length
    if current:
        windows.append(current)
    return windows


def _overview(
    item: DocumentItem,
    chunks: Sequence[Chunk],
    window: Sequence[Chunk],
    *,
    own_summary: str | None,
) -> str:
    """What situates one window: the Document's kind, own summary and sections,
    and — when the window does not start the document — its leading excerpt."""

    kind = (
        item.document_kind.value
        if hasattr(item.document_kind, "value")
        else str(item.document_kind)
    )
    lines = [f"Document kind: {kind}"]
    if own_summary:
        lines.append(f"Summary: {own_summary}")
    sections = list(
        dict.fromkeys(" > ".join(chunk.section_path) for chunk in chunks if chunk.section_path)
    )
    if sections:
        lines.append(f"Sections: {'; '.join(sections)}")
    metadata = _prompt_text_prefix("\n".join(lines), _DOCUMENT_CONTEXT_METADATA_MAX_CHARACTERS)
    first = min(chunk.chunk_index for chunk in chunks)
    if window[0].chunk_index == first:
        return metadata
    leading: list[str] = []
    remaining = _OVERVIEW_LEADING_CHARACTERS
    for chunk in sorted(chunks, key=lambda value: value.chunk_index):
        if remaining <= 0 or chunk.chunk_index >= window[0].chunk_index:
            break
        excerpt = _prompt_text_prefix(chunk.chunk_text, remaining)
        leading.append(excerpt)
        remaining -= _prompt_text_length(excerpt) + 1
    return f"{metadata}\nDocument opening:\n" + "\n".join(leading)


def _window_key(
    model: str | None, title: str | None, overview: str, window: Sequence[Chunk]
) -> str:
    """Everything a window's prompt is built from, hashed."""

    digest = hashlib.sha256()
    for part in (CONTEXT_PROMPT_VERSION, model or "", title or "", overview):
        digest.update(part.encode())
        digest.update(b"\x00")
    for chunk in window:
        digest.update(f"{chunk.chunk_index}\x00{' > '.join(chunk.section_path)}\x00".encode())
        digest.update(chunk.chunk_text.encode())
        digest.update(b"\x00")
    return digest.hexdigest()


def _context_key(window_key: str, chunk: Chunk) -> str:
    """The reuse key of one chunk's context: its window's key and its own index."""

    return hashlib.sha256(f"{window_key}:{chunk.chunk_index}".encode()).hexdigest()


def _answer_key(window_key: str, targets: Sequence[int]) -> str:
    """The reuse key of one window's answer: its window's key and the chunks it asks for."""

    asked = ",".join(str(index) for index in targets)
    return hashlib.sha256(f"{window_key}:answer:{asked}".encode()).hexdigest()


async def _stored_contexts(
    cache: ContextCache, key: str, targets: Sequence[int]
) -> dict[int, str] | None:
    """The contexts stored under ``key``; an unreadable store or entry is none."""

    try:
        stored = await cache.get(key)
    except Exception as exc:  # noqa: BLE001 - reuse is best effort
        log.warning("stored window contexts %s unavailable: %s", key, type(exc).__name__)
        return None
    if stored is None:
        return None
    try:
        decoded = json.loads(stored)
    except ValueError:
        decoded = None
    wanted = set(targets)
    contexts = (
        {
            int(index): text
            for index, text in decoded.items()
            if index.isdigit() and int(index) in wanted and isinstance(text, str) and text
        }
        if isinstance(decoded, dict)
        else {}
    )
    if not contexts:
        log.warning("stored window contexts %s are unreadable; asking again", key)
        return None
    return contexts


async def _store_contexts(cache: ContextCache, key: str, contexts: Mapping[int, str]) -> None:
    try:
        await cache.put(
            key, json.dumps({str(index): contexts[index] for index in sorted(contexts)}, ensure_ascii=False)
        )
    except Exception as exc:  # noqa: BLE001 - storing is best effort
        log.warning("could not store window contexts %s: %s", key, type(exc).__name__)


def classification_context(
    item: DocumentItem,
    chunks: Sequence[Chunk],
    *,
    summary: str | None = None,
) -> str:
    """Bounded metadata and the leading canonical chunks: what CLASSIFYING reads.

    The metadata includes the hints of the Document's source record when a
    batch import created it (``source_*`` envelope keys): the catalogue's title,
    abstract, keywords and categories with their paths."""

    metadata = [f"Document: {item.title or item.id}"]
    kind = (
        item.document_kind.value
        if hasattr(item.document_kind, "value")
        else str(item.document_kind)
    )
    metadata.append(f"Document kind: {kind}")
    if summary:
        metadata.append(f"Summary: {summary}")
    for key, label in _SOURCE_HINTS:
        value = item.metadata.get(key)
        text = "; ".join(value) if isinstance(value, list) else value
        if text and text.strip():
            metadata.append(f"{label}: {text.strip()}")
    sections = list(
        dict.fromkeys(
            " > ".join(chunk.section_path) for chunk in chunks if chunk.section_path
        )
    )
    if sections:
        metadata.append(f"Sections: {'; '.join(sections)}")
    metadata_text = _prompt_text_prefix(
        "\n".join(metadata),
        _DOCUMENT_CONTEXT_METADATA_MAX_CHARACTERS,
    )
    lines = [metadata_text, CLASSIFICATION_EXCERPTS_HEADING]
    remaining = _DOCUMENT_CONTEXT_MAX_CHARACTERS - sum(
        _prompt_text_length(line) + 1 for line in lines
    )
    for chunk in sorted(chunks, key=lambda chunk: chunk.chunk_index):
        if remaining <= 0:
            break
        section = " > ".join(chunk.section_path)
        label = f"[{chunk.chunk_index}{f' | {section}' if section else ''}] "
        excerpt = label + chunk.chunk_text[:_DOCUMENT_CONTEXT_CHUNK_MAX_CHARACTERS]
        bounded = _prompt_text_prefix(excerpt, remaining)
        lines.append(bounded)
        remaining -= _prompt_text_length(bounded) + 1
    return "\n".join(lines)


def sample_document_context(title: str, text: str) -> str:
    """The bounded document context of a sample (TestClassification): the
    same shape and budget CLASSIFYING reads for a processed document."""

    lines = [
        _prompt_text_prefix(f"Document: {title}", _DOCUMENT_CONTEXT_METADATA_MAX_CHARACTERS),
        CLASSIFICATION_EXCERPTS_HEADING,
    ]
    remaining = _DOCUMENT_CONTEXT_MAX_CHARACTERS - sum(
        _prompt_text_length(line) + 1 for line in lines
    )
    if text.strip():
        lines.append(_prompt_text_prefix(text.strip(), remaining))
    return "\n".join(lines)


def _prompt_text_length(value: str) -> int:
    """Measure text after the prompt renderer escapes XML tag delimiters."""

    return sum(5 if char == "&" else 4 if char in "<>" else 1 for char in value)


def _prompt_text_prefix(value: str, budget: int) -> str:
    if budget <= 0:
        return ""
    consumed = 0
    for end, char in enumerate(value, start=1):
        consumed += 5 if char == "&" else 4 if char in "<>" else 1
        if consumed > budget:
            return value[: end - 1]
    return value


def _validate_chunks(chunks: Sequence[Chunk], item: DocumentItem) -> tuple[Chunk, ...]:
    if not isinstance(item, DocumentItem):
        raise TypeError("item must be a DocumentItem")
    resolved = tuple(chunks)
    if not resolved:
        raise ValueError(f"Document item {item.id!r} has no connector chunks")

    seen_ids: set[str] = set()
    seen_indexes: set[int] = set()
    for chunk in resolved:
        if not isinstance(chunk, Chunk):
            raise TypeError("chunks must contain only connector Chunk values")
        if chunk.item_id != item.id:
            raise ValueError(
                f"Chunk {chunk.id!r} belongs to item {chunk.item_id!r}, not {item.id!r}"
            )
        if chunk.id in seen_ids:
            raise ValueError(f"Duplicate chunk id {chunk.id!r} for item {item.id!r}")
        if chunk.chunk_index in seen_indexes:
            raise ValueError(
                f"Duplicate chunk index {chunk.chunk_index} for item {item.id!r}"
            )
        seen_ids.add(chunk.id)
        seen_indexes.add(chunk.chunk_index)
    return resolved


def _metadata_scalar(metadata: dict[str, str | list[str]], key: str) -> str | None:
    value = metadata.get(key)
    if isinstance(value, list):
        return value[0].strip() if value and value[0].strip() else None
    return value.strip() if isinstance(value, str) and value.strip() else None


__all__ = [
    "ContextualChunkBuilder",
    "build_contextual_chunks",
    "classification_context",
    "classify_chunks",
    "sample_document_context",
]

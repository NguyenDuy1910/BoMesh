"""Coordinate bounded knowledge retrieval for one agent tool call."""

from __future__ import annotations

import asyncio
from dataclasses import replace
from time import perf_counter
from typing import Any

from bomesh.agent.models import CitationReferences
from bomesh.knowledge import (
    ContextBuilder,
    Evidence,
    EvidenceContextBuilder,
    KnowledgeRetriever,
    QueryInterpretation,
    Retrieval,
    RetrievalContext,
)
from bomesh.observability import NoopTracer, Tracer, TraceSerializer, TraceSpan
from bomesh.services.agent_runtime import (
    MAX_KNOWLEDGE_SEARCH_QUERY_CHARACTERS,
    AgentKnowledgeSearchResult,
)

_EMPTY_CONTENT = (
    "No matching access-permitted enterprise documents were found. Search covers only "
    "indexed documents: files the user uploaded, and others not indexed yet, are found by "
    "listing their collection with read_resource."
)
_TIMEOUT_ERROR = "Knowledge search timed out. Please try again."
_FAILURE_ERROR = "Knowledge search is temporarily unavailable. Please try again."
_READING_INTRODUCTION = (
    "How the queries were read against the workspace taxonomy. Say how you read the "
    "question when it matters; when a term has several readings, the evidence is "
    "grouped per reading (its Reading line): answer per reading or ask which one "
    "the user means.\n"
)


class AgentKnowledgeSearchService:
    """Build a model-safe, citable retrieval observation for one agent step."""

    def __init__(
        self,
        retriever: KnowledgeRetriever,
        *,
        result_limit: int = 5,
        context_chunks: int = 0,
        max_queries: int = 3,
        timeout_seconds: float = 25.0,
        max_context_characters: int = 16_000,
        max_evidence_characters: int = 1_600,
        context_builder: ContextBuilder | None = None,
        tracer: Tracer | None = None,
    ) -> None:
        if not isinstance(retriever, KnowledgeRetriever):
            raise TypeError("retriever must implement the KnowledgeRetriever protocol")
        if result_limit < 1:
            raise ValueError("result_limit must be at least one")
        if max_queries < 1:
            raise ValueError("max_queries must be at least one")
        if timeout_seconds <= 0:
            raise ValueError("timeout_seconds must be greater than zero")
        if max_context_characters < 1 or max_evidence_characters < 1:
            raise ValueError("context limits must be greater than zero")
        if context_chunks < 0:
            raise ValueError("context_chunks must not be negative")

        self._retriever = retriever
        self._result_limit = result_limit
        self._context_chunks = context_chunks
        self._max_queries = max_queries
        self._timeout_seconds = timeout_seconds
        self._context_builder = context_builder or EvidenceContextBuilder(
            max_characters=max_context_characters,
            max_evidence_characters=max_evidence_characters,
        )
        self._tracer = tracer or NoopTracer()

    async def search(
        self,
        arguments: dict[str, Any],
        *,
        context: RetrievalContext,
        references: CitationReferences,
        call_id: str,
    ) -> AgentKnowledgeSearchResult:
        """Return a single bounded result for model-supplied search arguments."""

        queries, validation_error = self._validated_queries(arguments)
        if validation_error is not None:
            return AgentKnowledgeSearchResult(
                content="",
                error=validation_error,
                outcome="invalid_input",
            )

        started_at = perf_counter()
        retrieval, failure = await self._retrieve(queries, context, call_id)
        evidence = _referenced(retrieval.evidence, references)
        reading = _reading_text(retrieval.interpretations)
        duration_ms = self._duration_ms(started_at)

        built = self._context_builder.build(evidence) if evidence else None
        if built is not None and built.evidence:
            return AgentKnowledgeSearchResult(
                content=reading + built.text,
                evidence=built.evidence,
                outcome="success",
                success_criteria_met=True,
                duration_ms=duration_ms,
            )
        if failure is not None:
            timed_out = failure == "timeout"
            return AgentKnowledgeSearchResult(
                content="",
                error=_TIMEOUT_ERROR if timed_out else _FAILURE_ERROR,
                outcome="timeout" if timed_out else "retrieval_failure",
                duration_ms=duration_ms,
            )
        return AgentKnowledgeSearchResult(
            content=reading + _EMPTY_CONTENT,
            outcome="empty",
            success_criteria_met=False,
            duration_ms=duration_ms,
        )

    async def _retrieve(
        self,
        queries: list[str],
        context: RetrievalContext,
        call_id: str,
    ) -> tuple[Retrieval, str | None]:
        """One retrieval for every query: fused candidates, one ranking (one list per
        reading of an ambiguous query), and how the queries were read."""

        started_at = perf_counter()
        with self._tracer.span(
            "knowledge.retrieve",
            attributes={"result_limit": self._result_limit, "tool_call_id": call_id},
            input=TraceSerializer.full(
                TraceSerializer.retrieval_input(
                    queries=queries, result_limit=self._result_limit
                )
            ),
        ) as trace:
            try:
                async with asyncio.timeout(self._timeout_seconds):
                    retrieval = await self._retriever.search_interpreted(
                        queries,
                        limit=self._result_limit,
                        ctx=context,
                        context_chunks=self._context_chunks,
                    )
            except TimeoutError:
                return Retrieval(evidence=[]), self._failed(trace, "timeout", started_at)
            except ValueError:
                return Retrieval(evidence=[]), self._failed(trace, "invalid_query", started_at)
            except Exception:  # noqa: BLE001 - retrieval errors are model observations
                return Retrieval(evidence=[]), self._failed(trace, "retrieval_failure", started_at)

            evidence = retrieval.evidence

            trace.set_output(
                TraceSerializer.full(
                    TraceSerializer.retrieval_output(
                        outcome="success" if evidence else "empty",
                        result_count=len(evidence),
                        source_types=[
                            item.source.provider.value
                            for item in evidence
                            if item.source is not None
                        ],
                        duration_ms=self._duration_ms(started_at),
                        results=evidence,
                    )
                )
            )
            return retrieval, None

    def _failed(
        self,
        trace: TraceSpan,
        category: str,
        started_at: float,
    ) -> str:
        trace.set_output(
            TraceSerializer.full(
                TraceSerializer.retrieval_output(
                    outcome=category,
                    result_count=0,
                    source_types=(),
                    duration_ms=self._duration_ms(started_at),
                )
            )
        )
        return category

    def _validated_queries(
        self, arguments: dict[str, Any]
    ) -> tuple[list[str], str | None]:
        raw_queries = arguments.get("queries")
        if not isinstance(raw_queries, list) or not raw_queries:
            return [], "knowledge_search requires at least one query."
        if len(raw_queries) > self._max_queries:
            return [], f"knowledge_search accepts at most {self._max_queries} queries."

        queries: list[str] = []
        seen_queries: set[str] = set()
        for raw_query in raw_queries:
            if not isinstance(raw_query, str):
                return [], "knowledge_search queries must be strings."
            query = " ".join(raw_query.split())
            if not query:
                return [], "knowledge_search queries must not be empty."
            if len(query) > MAX_KNOWLEDGE_SEARCH_QUERY_CHARACTERS:
                return [], (
                    "knowledge_search queries must not exceed "
                    f"{MAX_KNOWLEDGE_SEARCH_QUERY_CHARACTERS} characters."
                )
            query_key = query.casefold()
            if query_key not in seen_queries:
                seen_queries.add(query_key)
                queries.append(query)
        return queries, None

    @staticmethod
    def _duration_ms(started_at: float) -> int:
        return round((perf_counter() - started_at) * 1_000)


def _referenced(evidence: list[Evidence], references: CitationReferences) -> list[Evidence]:
    """Every match and context part with its run-scoped reference; matches are numbered first."""

    def cite(item: Evidence) -> Evidence:
        return replace(item, id=references.reference(item.item_id, item.chunk_id))

    matches = [cite(item) for item in evidence]
    return [
        replace(
            match,
            context_before=tuple(cite(part) for part in match.context_before),
            context_after=tuple(cite(part) for part in match.context_after),
        )
        for match in matches
    ]


def _reading_text(interpretations: tuple[QueryInterpretation, ...]) -> str:
    """The queries' readings for the model, before the evidence; empty when none names
    a concept."""
    lines: list[str] = []
    for interpretation in interpretations:
        parts = list(interpretation.concepts)
        if interpretation.ambiguity is not None:
            options = "; ".join(f'"{option}"' for option in interpretation.options)
            parts.append(f'"{interpretation.ambiguity}" has several readings: {options}')
        if parts:
            lines.append(f'- "{interpretation.query}": ' + "; ".join(parts))
    if not lines:
        return ""
    return _READING_INTRODUCTION + "\n".join(lines) + "\n\n"


__all__ = ["AgentKnowledgeSearchService"]

"""Controlled execution lifecycle for calls produced by one StepContext."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Sequence
from time import perf_counter
from typing import TYPE_CHECKING, Any

from bomesh.agent import ResourceRef, SandboxRuntime, duration_ms
from bomesh.agent.execution import TOOL_OUTPUT_DIR
from bomesh.agent.models import ToolObservation, ToolResult
from bomesh.agent.protocol import FunctionCallOutputItem, ToolCall
from bomesh.agent.tools import (
    ToolCallSource,
    ToolExecutionBatch,
    ToolInvocation,
    ToolPayload,
    ToolProgressReporter,
)
from bomesh.observability import NoopTracer, TraceSerializer, Tracer

if TYPE_CHECKING:
    from bomesh.agent import Session, StepContext, TurnContext
    from bomesh.agent.tools.core.router import ToolRouter

_log = logging.getLogger(__name__)

_UNEXECUTED_OUTCOMES = frozenset(
    {"duplicate_call", "invalid_arguments", "tool_call_limit", "tool_not_exposed", "unknown_tool"}
)
#: Room kept at the end of a cut result for the truncation notice.
_NOTICE_RESERVE = 160


class ToolOrchestrator:
    """Validate, execute and normalize calls without owning turn control flow."""

    def __init__(
        self,
        *,
        timeout_seconds: float,
        max_output_characters: int,
        tracer: Tracer | None = None,
    ) -> None:
        self._timeout_seconds = timeout_seconds
        self._max_output_characters = max_output_characters
        self._tracer = tracer or NoopTracer()

    async def execute(
        self,
        calls: Sequence[ToolCall],
        *,
        session: "Session",
        turn: "TurnContext",
        step_context: "StepContext",
        tool_router: "ToolRouter",
        resources: tuple[ResourceRef, ...],
        remaining_calls: int,
        on_progress: ToolProgressReporter | None = None,
    ) -> ToolExecutionBatch:
        """Execute calls only when their originating runtime router exposed them."""

        observations: list[ToolObservation | None] = [None] * len(calls)
        pending: list[tuple[int, ToolCall, ToolInvocation, Any]] = []
        for index, call in enumerate(calls):
            arguments = _decoded_arguments(call)
            if arguments is None:
                observations[index] = _error_observation(call, "Invalid arguments for tool.", "invalid_arguments")
                continue
            if not tool_router.is_exposed(call.name):
                observations[index] = _error_observation(call, "Tool is not exposed for this sampling step.", "tool_not_exposed")
                continue
            executor = tool_router.registry.get(call.name)
            if executor is None:
                observations[index] = _error_observation(call, f"Unknown tool: {call.name}", "unknown_tool")
                continue
            if not tool_router.registry.arguments_are_valid(call.name, arguments):
                observations[index] = _error_observation(call, f"Invalid arguments for tool: {call.name}", "invalid_arguments")
                continue
            signature = _tool_signature(call.name, arguments)
            if signature in turn.executed_tool_signatures and not executor.spec().repeatable:
                observations[index] = _error_observation(call, "This exact tool request was already executed in this run.", "duplicate_call")
                continue
            if len(pending) >= remaining_calls:
                observations[index] = _error_observation(call, "The tool-call limit was reached for this run.", "tool_call_limit")
                continue
            turn.executed_tool_signatures.add(signature)
            pending.append((index, call, ToolInvocation(
                session=session,
                turn=turn,
                step_context=step_context,
                call_id=call.call_id,
                tool_name=call.name,
                source=ToolCallSource.MODEL,
                payload=ToolPayload(arguments=arguments),
                resources=resources,
                progress_reporter=on_progress,
            ), executor))

        tasks = [
            asyncio.create_task(self._execute_one(index, call, invocation, executor))
            for index, call, invocation, executor in pending
        ]
        try:
            for task in asyncio.as_completed(tasks):
                index, observation = await task
                observations[index] = observation
        finally:
            for task in tasks:
                if not task.done():
                    task.cancel()

        completed = tuple(item for item in observations if item is not None)
        for observation in completed:
            for source in observation.output.evidence:
                existing = turn.evidence.get(source.id)
                if existing is None or (
                    source.relevance_score is not None
                    and (existing.relevance_score is None or source.relevance_score > existing.relevance_score)
                ):
                    turn.evidence[source.id] = source
            turn.add_found_resources(observation.output.evidence)
            # Trace start: bind each completed tool result to its next-step observation.
            with self._tracer.span(
                "observation",
                attributes={
                    "tool_name": observation.call.name,
                    "tool_call_id": observation.call.call_id,
                },
                input=TraceSerializer.full(
                    TraceSerializer.observation(
                        call=observation.call,
                        result=observation.result,
                        included_in_next_step=True,
                    )
                ),
            ) as trace:
                trace.set_output(
                    TraceSerializer.full(
                        {
                            "status": observation.status,
                            "duration_ms": observation.duration_ms,
                            "included_in_next_step": True,
                        }
                    )
                )
            # Trace end: this observation is ready for the next context.build span.
        return ToolExecutionBatch(
            output_items=tuple([
                await _output_item(item, self._max_output_characters, sandbox=session.sandbox)
                for item in completed
            ]),
            model_content=tuple(
                content
                for observation in completed
                for content in observation.result.model_content
            ),
            duration_ms=sum(item.duration_ms for item in completed),
            executed_call_count=sum(item.output.metadata.get("outcome") not in _UNEXECUTED_OUTCOMES for item in completed),
        )

    async def _execute_one(
        self, index: int, call: ToolCall, invocation: ToolInvocation, executor: Any
    ) -> tuple[int, ToolObservation]:
        started_at = perf_counter()
        await invocation.report_progress("started", {})
        # Trace start: capture the exact model-requested tool call and arguments.
        with self._tracer.span(
            f"tool.execute: {call.name}",
            attributes={"tool_name": call.name, "tool_call_id": call.call_id},
            input=TraceSerializer.full(
                TraceSerializer.tool_input(
                    tool_name=call.name, arguments=invocation.payload.arguments
                )
            ),
        ) as trace:
            try:
                output = await asyncio.wait_for(
                    executor.handle(invocation), timeout=self._budget_for(executor)
                )
            except TimeoutError:
                output = ToolResult(content="", error="Tool execution timed out.", metadata={"outcome": "timeout", "result_count": 0})
            except Exception:  # noqa: BLE001 - tools expose only safe failures
                _log.exception("tool_failed name=%s call_id=%s", call.name, call.call_id)
                output = ToolResult(content="", error="Tool execution failed.", metadata={"outcome": "failed", "result_count": 0})
            trace.set_output(TraceSerializer.full(TraceSerializer.tool_output(output)))
            # Trace end: the safe structured tool result is attached before closing.
        observation = ToolObservation(
            call=call,
            result=output,
            duration_ms=duration_ms(started_at),
        )
        await invocation.report_progress(
            "completed",
            {
                "status": observation.status,
                "sources": _found_sources(output, invocation.agent_context.tenant_id),
            },
        )
        return index, observation


    def _budget_for(self, executor: Any) -> float:
        """The wall-clock budget for one call, honouring a tool's own declaration."""

        declared = getattr(executor.spec(), "timeout_seconds", None)
        return declared if declared is not None else self._timeout_seconds


#: What a completed tool reports as found: enough for a card per document, never more than the reader can open.
_MAX_SOURCES = 8


def _found_sources(result: ToolResult, workspace_id: str) -> list[dict[str, Any]]:
    """The documents of ``result.evidence`` in result order: what each is, where it lives, how fresh, and where
    its best match is (the first evidence of the document: result order is relevance order)."""

    found: dict[str, dict[str, Any]] = {}
    for evidence in result.evidence:
        target = evidence.target
        item = f"workspaces/{workspace_id}/items/{target.item_id}"
        if item in found or len(found) == _MAX_SOURCES:
            continue
        facts = evidence.document
        found[item] = {
            "item": item,
            "title": evidence.title,
            "mime_type": facts.mime_type if facts else None,
            "file_name": facts.file_name if facts else None,
            "collection": facts.collection_title if facts else None,
            "update_time": facts.updated_at.isoformat() if facts and facts.updated_at else None,
            "revision": f"{item}/revisions/{target.revision_number}",
            "structure_version": target.structure_version,
            "refs": list(target.refs),
            "quote": target.quote,
            "location": target.location,
            "highlights": [highlight.to_wire() for highlight in target.highlights],
        }
    return list(found.values())


def _decoded_arguments(call: ToolCall) -> dict[str, Any] | None:
    try:
        return call.parsed_arguments()
    except ValueError:
        return None


def _tool_signature(name: str, arguments: dict[str, Any]) -> str:
    return f"{name}:{json.dumps(arguments, ensure_ascii=False, sort_keys=True, separators=(',', ':'))}"


def _error_observation(call: ToolCall, error: str, outcome: str) -> ToolObservation:
    return ToolObservation(call=call, result=ToolResult(content="", error=error, metadata={"outcome": outcome, "result_count": 0}), duration_ms=0)


async def _output_item(
    observation: ToolObservation, max_characters: int, *, sandbox: SandboxRuntime | None
) -> FunctionCallOutputItem:
    content = f"Tool error: {observation.output.error}" if observation.output.error else observation.output.content or "Tool completed without a textual result."
    if len(content) > max_characters:
        content = await _truncated(content, max_characters, call_id=observation.call.call_id, sandbox=sandbox)
    return FunctionCallOutputItem(id=f"tool-output:{observation.call.call_id}", call_id=observation.call.call_id, output=content, status="completed")


async def _truncated(
    content: str, max_characters: int, *, call_id: str, sandbox: SandboxRuntime | None
) -> str:
    """Cut ``content`` at a line end within the budget and say what was left out.

    With a bound sandbox the full text goes to ``~/work/.tool-output/<call_id>.txt``
    (never claiming a container just for this), so the model can page through it.
    """

    head = content[: max(1, max_characters - _NOTICE_RESERVE)]
    line_end = head.rfind("\n")
    if line_end > len(head) // 2:
        head = head[:line_end]
    omitted = len(content[len(head) :].lstrip("\n").splitlines())
    spill = await _spill(content, call_id=call_id, sandbox=sandbox)
    where = f"full output in {spill}" if spill else "the rest was omitted"
    return f"{head.rstrip()}\n[output truncated: {omitted} more lines; {where}]"


async def _spill(content: str, *, call_id: str, sandbox: SandboxRuntime | None) -> str | None:
    if sandbox is None or not sandbox.bound:
        return None
    name = re.sub(r"[^A-Za-z0-9_.-]", "_", call_id).strip(".") or "output"
    try:
        return await sandbox.write_file(f"~/{TOOL_OUTPUT_DIR}/{name}.txt", content.encode("utf-8"))
    except Exception as exc:  # noqa: BLE001 - a spill is best-effort; the cut result stands
        _log.warning("tool_output_spill_failed call_id=%s error=%s", call_id, type(exc).__name__)
        return None


__all__ = ["ToolOrchestrator"]

"""Run one user turn as repeated provider-neutral sampling steps."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from time import monotonic, perf_counter

from bomesh.agent import (
    PRESENT_TOOL_NAME,
    AgentExecutionError,
    AgentStreamEvent,
    ModelInput,
    StepContext,
    TurnContext,
    TurnLimits,
    duration_ms,
)
from bomesh.agent.answer_links import AnswerLinks, LinkTarget
from bomesh.agent.artifact_stream import ArtifactProjection
from bomesh.agent.citation_stream import CitationProjection
from bomesh.agent.hooks import HookContext, finish_nudge
from bomesh.agent.protocol import (
    TERMINAL_EVENT_TYPES,
    InputText,
    MessageItem,
    Response,
    ResponseOutputItemAddedEvent,
    ResponseOutputItemDoneEvent,
    ResponseOutputTextDeltaEvent,
    ResponseStreamEvent,
    RuntimeLimitEvent,
    RuntimeLimitKind,
    ToolCall,
    ToolCompletedEvent,
    ToolProgressEvent,
    ToolStartedEvent,
)
from bomesh.agent.reducer import ResponseReducer
from bomesh.agent.sampling import sample
from bomesh.agent.session import WRAP_UP_STEPS, Session
from bomesh.agent.sources import write_sources_manifest
from bomesh.agent.tools import ToolExecutionBatch, ToolOrchestrator, ToolProgress
from bomesh.observability import TraceSerializer

_log = logging.getLogger(__name__)

#: Calls a turn may still make once its budget is spent (presenting outputs).
WRAP_UP_CALLS = 4


async def run_turn(session: Session, turn: TurnContext) -> AsyncIterator[AgentStreamEvent]:
    """Stream one turn, recapturing StepContext before every model request.

    When the budget (steps, tool calls, deadline) runs out the turn wraps up:
    a developer note asks for the valid outputs and an answer, only the
    present action still executes, and the last wrap-up step has no tools.
    A final answer is checked by the finish hooks, which may send the model
    back to work (at most ``MAX_NUDGES_PER_TURN`` times a turn).
    """

    orchestrator = ToolOrchestrator(
        timeout_seconds=session.configuration.tool_timeout_seconds,
        max_output_characters=session.configuration.max_tool_result_characters,
        tracer=session.tracer,
    )
    limits = session.limits(turn)
    if turn.deadline is None and limits.max_turn_seconds is not None:
        turn.deadline = monotonic() + limits.max_turn_seconds
    hooks = HookContext(turn=turn, sandbox=session.sandbox, skills=session.services.skills)
    previous_response_id: str | None = None
    while True:
        if turn.limit is not None and turn.model_iteration >= turn.limit_step + WRAP_UP_STEPS:
            raise AgentExecutionError("the turn did not answer after its budget was spent")
        turn.model_iteration += 1
        limit_event = _check_budget(session, turn, limits)
        if limit_event is not None:
            yield limit_event
        step_context = await session.capture_step_context(turn)
        model_input = session.build_model_input(step_context)
        response: Response | None = None
        async for event, settled in run_sampling_request(
            session,
            turn,
            step_context,
            model_input,
            previous_response_id=previous_response_id,
        ):
            response = settled or response
            yield event
        if response is None:
            raise AgentExecutionError("provider stream ended without a response")
        if response.status != "completed":
            return

        previous_response_id = response.id
        session.record(response.output)
        if response.function_calls:
            # Past the limits the step's router executes nothing (or only the
            # present action); refused calls become observations, not failures.
            turn.tool_round += 1
            if _uses_sandbox(session, response.function_calls):
                # The batch binds a container anyway: its first command must find the sources.
                await write_sources_manifest(
                    session.sandbox, turn, web_base_url=session.configuration.web_base_url, claim=True
                )
            batch: ToolExecutionBatch | None = None
            async for activity, completed_batch in _execute_tools(
                orchestrator,
                response.function_calls,
                session=session,
                turn=turn,
                step_context=step_context,
                remaining_calls=_remaining_calls(turn, limits),
            ):
                if activity is not None:
                    yield activity
                else:
                    batch = completed_batch
            assert batch is not None
            turn.tool_call_count += batch.executed_call_count
            turn.tool_duration_ms += batch.duration_ms
            session.record(batch.output_items)
            if batch.model_content:
                session.record((
                    MessageItem(role="user", content=batch.model_content),
                ))
            for output_index, item in enumerate(
                batch.output_items, start=len(response.output)
            ):
                yield ResponseOutputItemAddedEvent(output_index=output_index, item=item)
                yield ResponseOutputItemDoneEvent(output_index=output_index, item=item)
            await write_sources_manifest(
                session.sandbox, turn, web_base_url=session.configuration.web_base_url
            )
            continue

        answer = response.final_answer_text.strip()
        if not answer or session.tool_registry.is_tool_arguments_payload(
            answer, step_context.tool_names
        ):
            raise AgentExecutionError("model returned neither a final answer nor a valid tool call")
        nudge = await finish_nudge(session.services.hooks, hooks) if _can_continue(turn) else None
        if nudge is None:
            return
        session.record((MessageItem(role="developer", content=(InputText(text=nudge),)),))


def _check_budget(
    session: Session, turn: TurnContext, limits: TurnLimits
) -> RuntimeLimitEvent | None:
    """Start wrapping up the first time a budget is spent; report it once."""

    if turn.limit is not None:
        return None
    kind = _spent(turn, limits)
    if kind is None:
        return None
    turn.limit, turn.limit_step, turn.limit_calls = kind, turn.model_iteration, turn.tool_call_count
    message = _limit_message(kind, limits)
    if session.offers(turn, PRESENT_TOOL_NAME):
        instruction = (
            "Do not start new work. Present the valid output files you already "
            f"have with {PRESENT_TOOL_NAME}, then answer: say what is done and "
            "state clearly what is unfinished."
        )
    else:
        instruction = (
            "Do not call more tools. Answer now with what you have and state "
            "clearly what is unfinished."
        )
    session.record((
        MessageItem(
            role="developer",
            content=(InputText(text=f"Runtime limit reached: {message} {instruction}"),),
        ),
    ))
    _log.info(
        "agent_turn_limit request_id=%s limit=%s step=%d tool_calls=%d",
        turn.environment.agent_context.request_id, kind, turn.model_iteration, turn.tool_call_count,
    )
    if not turn.first_report(kind):
        return None
    return RuntimeLimitEvent(limit=kind, message=message)


def _spent(turn: TurnContext, limits: TurnLimits) -> RuntimeLimitKind | None:
    if turn.deadline is not None and monotonic() >= turn.deadline:
        return "deadline"
    if turn.tool_call_count >= limits.max_tool_calls:
        return "tool_calls"
    if turn.tool_round >= limits.max_tool_rounds or turn.model_iteration >= limits.max_model_turns:
        return "steps"
    return None


def _limit_message(kind: RuntimeLimitKind, limits: TurnLimits) -> str:
    if kind == "deadline":
        seconds = limits.max_turn_seconds
        return f"The turn reached its time limit ({seconds:g} seconds)." if seconds else (
            "The turn reached its time limit."
        )
    if kind == "tool_calls":
        return f"The turn used its tool-call budget ({limits.max_tool_calls} calls)."
    return (
        f"The turn used its step budget (model steps: {limits.max_model_turns}, "
        f"tool rounds: {limits.max_tool_rounds})."
    )


def _remaining_calls(turn: TurnContext, limits: TurnLimits) -> int:
    remaining = limits.max_tool_calls - turn.tool_call_count
    if turn.limit is not None:
        remaining = max(remaining, turn.limit_calls + WRAP_UP_CALLS - turn.tool_call_count)
    return max(0, remaining)


def _can_continue(turn: TurnContext) -> bool:
    """Whether one more step fits before the hard stop (a nudge needs one)."""

    return turn.limit is None or turn.model_iteration < turn.limit_step + WRAP_UP_STEPS


def _uses_sandbox(session: Session, calls: tuple[ToolCall, ...]) -> bool:
    """Whether a call of the batch runs a tool that works in the sandbox."""

    return any(
        (tool := session.tool_registry.get(call.name)) is not None and tool.spec().requires_sandbox
        for call in calls
    )


async def _execute_tools(
    orchestrator: ToolOrchestrator,
    calls: tuple[ToolCall, ...],
    *,
    session: Session,
    turn: TurnContext,
    step_context: StepContext,
    remaining_calls: int,
) -> AsyncIterator[tuple[AgentStreamEvent | None, ToolExecutionBatch | None]]:
    """Forward actual runtime activity while tool calls execute concurrently."""

    progress: asyncio.Queue[ToolProgress] = asyncio.Queue()

    async def report(update: ToolProgress) -> None:
        await progress.put(update)

    execution = asyncio.create_task(
        orchestrator.execute(
            calls,
            session=session,
            turn=turn,
            step_context=step_context,
            tool_router=session.tool_router(step_context),
            resources=step_context.resources,
            remaining_calls=remaining_calls,
            on_progress=report,
        )
    )
    next_update = asyncio.create_task(progress.get())
    try:
        while not execution.done():
            complete, _ = await asyncio.wait(
                (execution, next_update), return_when=asyncio.FIRST_COMPLETED
            )
            if next_update in complete:
                yield _runtime_activity_event(next_update.result()), None
                next_update = asyncio.create_task(progress.get())
        if next_update.done():
            yield _runtime_activity_event(next_update.result()), None
        else:
            next_update.cancel()
        while not progress.empty():
            yield _runtime_activity_event(progress.get_nowait()), None
        yield None, await execution
    finally:
        if not next_update.done():
            next_update.cancel()
        if not execution.done():
            execution.cancel()


def _runtime_activity_event(update: ToolProgress) -> AgentStreamEvent:
    if update.event_type == "started":
        return ToolStartedEvent(call_id=update.call_id, tool_name=update.tool_name)
    if update.event_type == "completed":
        status = update.data.get("status")
        return ToolCompletedEvent(
            call_id=update.call_id,
            tool_name=update.tool_name,
            status=status if status in {"completed", "failed", "timeout", "skipped"} else "failed",
            sources=update.data.get("sources") or [],
        )
    if update.event_type == "runtime_limit":
        # A tool ran into a sandbox limit; the tool reports each kind once a turn.
        return RuntimeLimitEvent(
            limit=update.data["limit"], message=str(update.data["message"])
        )
    return ToolProgressEvent(
        call_id=update.call_id,
        tool_name=update.tool_name,
        data=update.data,
    )


def _link_targets(session: Session, turn: TurnContext, step: StepContext) -> tuple[LinkTarget, ...]:
    """The files an answer of this step can link: the turn's resources and the conversation's Work."""

    creator = session.services.work_creator
    works = {
        artifact.id: LinkTarget(artifact.id, artifact.title, f"/work/{artifact.id}")
        for artifact in (
            *turn.environment.agent_context.artifacts,
            *(creator.artifacts if creator is not None else ()),
        )
    }
    files = {
        resource.id: LinkTarget(resource.id, resource.name, resource.address)
        for resource in (*step.resources, *turn.resources)
    }
    return (*works.values(), *files.values())


async def run_sampling_request(
    session: Session,
    turn: TurnContext,
    step_context: StepContext,
    model_input: ModelInput,
    *,
    previous_response_id: str | None,
) -> AsyncIterator[tuple[ResponseStreamEvent, Response | None]]:
    """Stream exactly one sampling request and reconstruct canonical output."""

    started_at = perf_counter()
    reducer = ResponseReducer()
    projection = CitationProjection(
        turn.evidence,
        workspace_id=turn.environment.agent_context.tenant_id,
        references=turn.references,
        links=AnswerLinks(lambda: _link_targets(session, turn, step_context)),
    )
    artifacts = ArtifactProjection(
        tuple(
            artifact
            for artifact in (session.sandbox.artifacts if session.sandbox is not None else ())
            if (artifact.id, artifact.revision) not in turn.presented_artifacts
        )
    )
    prompt = model_input.prompt(previous_response_id=previous_response_id)
    # Trace start: this generation contains the normalized and provider request.
    with session.tracer.generation(
        "model.sample",
        model=prompt.model,
        attributes={
            "step": turn.model_iteration,
            "tool_round": turn.tool_round,
            "provider": session.model.provider,
        },
        input=TraceSerializer.full(
            TraceSerializer.model_input(
                prompt,
                step_context=step_context,
            )
        ),
    ) as generation_trace:
        first_token_seen = False
        try:
            async for event in sample(
                session.model,
                prompt,
                max_retries=session.configuration.max_sampling_retries,
                retry_base_delay_seconds=session.configuration.sampling_retry_base_delay_seconds,
            ):
                for projected in projection.project(event):
                    reduced = reducer.apply(artifacts.project(projected))
                    if not first_token_seen and isinstance(reduced, ResponseOutputTextDeltaEvent) and reduced.delta:
                        first_token_seen = True
                        generation_trace.mark_first_token()
                    settled = reducer.response if reduced.type in _SETTLING_TYPES else None
                    yield reduced, settled
        finally:
            turn.used_evidence_ids.update(projection.used_evidence_ids)
            turn.presented_artifacts.update(
                (artifact.id, artifact.revision) for artifact in artifacts.presented
            )
            turn.model_duration_ms += duration_ms(started_at)
        if reducer.response is not None:
            generation_trace.set_output(
                TraceSerializer.full(TraceSerializer.model_output(reducer.response))
            )
            usage = reducer.response.usage
            if usage is not None:
                generation_trace.set_usage(usage)
                _log.info(
                    "agent_step_usage request_id=%s step=%d input_tokens=%d "
                    "cached_tokens=%d output_tokens=%d reasoning_tokens=%d",
                    turn.environment.agent_context.request_id,
                    turn.model_iteration,
                    usage.input_tokens,
                    usage.input_tokens_details.cached_tokens,
                    usage.output_tokens,
                    usage.output_tokens_details.reasoning_tokens,
                )
        # Trace end: the settled response and token timing are now available.


_SETTLING_TYPES = TERMINAL_EVENT_TYPES | {"error"}


__all__ = ["run_sampling_request", "run_turn"]

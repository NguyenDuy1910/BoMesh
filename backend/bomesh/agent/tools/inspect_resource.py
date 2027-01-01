"""Inspect metadata for one resource: an available Item or a sandbox file."""

from __future__ import annotations

import json
from dataclasses import asdict

from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec
from bomesh.agent.tools.sandbox_files import inspect_sandbox_file, resource_sandbox_path
from bomesh.observability import TraceSerializer
from bomesh.services import ArtifactValidationError


class InspectResource(Tool):
    """Expose safe resource metadata without reading or parsing its content."""

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="inspect_resource",
            description=(
                "Inspect a resource's metadata without reading its contents. "
                "resource_id is either an available resource id, the id of one of this "
                "conversation's Work artifacts, or a sandbox path "
                "(~/…, /home/sandbox/…, /skills/<skill>/…). A document or collection returns "
                "its name, type, whether it is the user's, when it was added and changed, and "
                "a file's size and format. For a sandbox path it "
                "returns kind, size, a MIME type guess and, when they apply, the line "
                "count of text, the page count of a PDF, image dimensions or the "
                "number of directory entries. Use it to decide how to read a resource."
            ),
            input_schema={
                "type": "object",
                "properties": {"resource_id": {"type": "string", "minLength": 1}},
                "required": ["resource_id"],
                "additionalProperties": False,
            },
            repeatable=True,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        resource_id = str(invocation.payload.arguments["resource_id"])
        artifact = invocation.artifact(resource_id)
        if artifact is not None:
            return ToolResult(
                content=json.dumps(asdict(artifact), ensure_ascii=False, sort_keys=True),
                metadata={"outcome": "success", "result_count": 1},
            )
        resource = invocation.resource(resource_id)
        if resource is None:
            try:
                path = resource_sandbox_path(resource_id)
            except ArtifactValidationError as exc:
                return ToolResult(content="", error=str(exc), metadata={"outcome": "invalid_input", "result_count": 0})
            if path is None:
                return ToolResult(
                    content="",
                    error=(
                        "Resource is not available in this turn. Pass an available resource "
                        "id or a sandbox path such as ~/work/data.csv."
                    ),
                    metadata={"outcome": "not_found", "result_count": 0},
                )
            return await inspect_sandbox_file(invocation, path)
        resolver = invocation.resource_resolver
        if resolver is None:
            return ToolResult(content="", error="Resource inspection is unavailable.", metadata={"outcome": "unavailable", "result_count": 0})
        # Trace start: inspect resource metadata within the originating tool call.
        with invocation.session.tracer.span(
            "resource.inspect",
            attributes={"resolver": type(resolver).__name__},
            input=TraceSerializer.full(TraceSerializer.resource_input(resource)),
        ) as trace:
            details = await resolver.inspect(resource)
            trace.set_output(
                TraceSerializer.full(
                    TraceSerializer.resource_output(
                        action="inspect",
                        content_count=len(details),
                        representation=details,
                    )
                )
            )
            # Trace end: the inspected representation is recorded before closing.
        return ToolResult(
            content=json.dumps(details, ensure_ascii=False, sort_keys=True),
            metadata={"outcome": "success", "result_count": 1},
        )


__all__ = ["InspectResource"]

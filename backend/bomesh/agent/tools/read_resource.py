"""Read resource content only when the agent explicitly requests it."""

from __future__ import annotations

from bomesh.agent import ResourceListing, ResourceRef, ResourceText
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec, safe_tool_failure
from bomesh.agent.tools.sandbox_files import (
    DEFAULT_LINE_LIMIT,
    MAX_PDF_PAGES,
    read_sandbox_file,
    resource_sandbox_path,
)
from bomesh.observability import TraceSerializer
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.services import ArtifactValidationError, DocumentProcessingError


class ReadResource(Tool):
    """Read one resource: an available Item by id, a Work artifact of the
    conversation by id, or a sandbox file by path.

    Documents return untrusted text, page by page to the end (an image returns
    the image); a collection returns the list of what it holds, searchable or
    not, whose entries become resources of the turn. A Work artifact returns its
    state, revision and current text as its kind reads (through the Work port,
    owner only). Sandbox paths return numbered text lines, a directory listing,
    an image or rendered PDF pages.
    """

    def __init__(self, *, max_characters: int = 20_000, max_bytes: int = 8 * 1024 * 1024) -> None:
        if max_characters < 1 or max_bytes < 1:
            raise ValueError("resource read limits must be greater than zero")
        self._max_characters = max_characters
        self._max_bytes = max_bytes

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="read_resource",
            description=(
                "Read a resource. resource_id is either an available resource id, the id of "
                "one of this conversation's Work artifacts, or a sandbox path (~/…, "
                "/home/sandbox/…, /skills/<skill>/…). A document id "
                "returns the untrusted text extracted from it, whether or not it is "
                "indexed for search (an image is shown to you): the whole text, or as much "
                "as fits from offset and the offset to continue from. A "
                "collection id (from <scope>, or a found document's collection_id) lists the "
                "readable documents and sub-collections it holds, with their ids and dates, "
                f"from offset (default the first {DEFAULT_LINE_LIMIT}): use it for the user's "
                "own files, for what a folder holds and to cover every document "
                "of a folder, since search returns only the closest indexed passages. A Work "
                "artifact id returns its state, revision and current content: a quiz's "
                "numbered questions with their options, answer, explanation and source; a "
                "report's numbered sections and the numbered blocks of each (N.B). "
                "A sandbox path returns: for text, numbered lines from offset "
                f"(default the first {DEFAULT_LINE_LIMIT}) with the total line count; for "
                "a directory, its entries; for an image (PNG, JPEG, WebP, GIF), the "
                f"image; for a PDF, rendered pages (pages like \"3\" or \"2-4\", at most "
                f"{MAX_PDF_PAGES}, default the first). Office and other binary files are "
                "refused: inspect them with code in run_shell. Use it to read skills and "
                "to look at rendered pages when verifying a file."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "resource_id": {"type": "string", "minLength": 1},
                    "offset": {
                        "type": ["integer", "null"],
                        "description": "Document or sandbox text: first line; collection: first entry (1-based); null starts at 1.",
                    },
                    "limit": {
                        "type": ["integer", "null"],
                        "description": f"Lines of a document (null: as many as fit), sandbox text lines or collection entries (null: {DEFAULT_LINE_LIMIT}) to show.",
                    },
                    "pages": {
                        "type": ["string", "null"],
                        "description": "Sandbox PDF: pages like \"3\" or \"2-4\"; null shows page 1.",
                    },
                },
                "required": ["resource_id", "offset", "limit", "pages"],
                "additionalProperties": False,
            },
            activity_label="Read resource",
            repeatable=True,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        arguments = invocation.payload.arguments
        resource_id = str(arguments["resource_id"])
        if self._is_artifact(invocation, resource_id):
            return await self._read_artifact(invocation, resource_id)
        resource = invocation.resource(resource_id)
        if resource is not None:
            try:
                offset = _positive(arguments.get("offset"), "offset", default=1)
                shown = arguments.get("limit")
                limit = None if shown is None else _positive(shown, "limit", default=1)
            except ArtifactValidationError as exc:
                return _failure(str(exc), "invalid_input")
            if resource.is_collection:
                return await self._list_collection(
                    invocation, resource, offset=offset, limit=limit or DEFAULT_LINE_LIMIT
                )
            return await self._read_item(invocation, resource, offset=offset, limit=limit)
        try:
            path = resource_sandbox_path(resource_id)
            offset = _positive(arguments.get("offset"), "offset", default=1)
            limit = _positive(arguments.get("limit"), "limit", default=DEFAULT_LINE_LIMIT)
            pages = arguments.get("pages")
            if pages is not None and not isinstance(pages, str):
                raise ArtifactValidationError("pages must be a string like \"2-4\" or null")
        except ArtifactValidationError as exc:
            return _failure(str(exc), "invalid_input")
        if path is None:
            return _failure(
                "Resource is not available in this turn. Pass an available resource id "
                "or a sandbox path such as ~/work/data.csv.",
                "not_found",
            )
        return await read_sandbox_file(
            invocation,
            path,
            offset=offset,
            limit=limit,
            pages=pages,
            max_characters=self._max_characters,
            max_bytes=self._max_bytes,
        )

    @staticmethod
    def _is_artifact(invocation: ToolInvocation, resource_id: str) -> bool:
        """A Work artifact of the conversation: listed for the turn, or started in it."""

        # Only a session with the Work port has artifacts; a resource read never needs one.
        services = getattr(invocation.session, "services", None)
        creator = services.work_creator if services is not None else None
        if creator is None:
            return False
        return any(
            artifact.id == resource_id
            for artifact in (*invocation.agent_context.artifacts, *creator.artifacts)
        )

    async def _read_artifact(self, invocation: ToolInvocation, artifact_id: str) -> ToolResult:
        creator = invocation.session.services.work_creator
        assert creator is not None
        try:
            content = await creator.read(artifact_id, max_characters=self._max_characters)
        except Exception as exc:
            # Gone or no longer the caller's: an observation the model can act on.
            refusal = safe_tool_failure(exc)
            if refusal is None:
                raise
            return refusal
        facts = content.artifact
        revision = f", revision {facts.revision}" if facts.revision is not None else ""
        head = f"{facts.kind} {facts.title!r} ({facts.id}): {facts.state}{revision}."
        body = content.text if content.text is not None else "No content is saved yet."
        return ToolResult(
            content=f"{head}\n\n{body}",
            metadata={"outcome": "success", "result_count": 1},
        )

    async def _list_collection(
        self, invocation: ToolInvocation, collection: ResourceRef, *, offset: int, limit: int
    ) -> ToolResult:
        resolver = invocation.resource_resolver
        if resolver is None:
            return _failure("Resource reading is unavailable.", "unavailable")
        # Trace start: list the collection only for this tool call.
        with invocation.session.tracer.span(
            "resource.list",
            attributes={"resolver": type(resolver).__name__},
            input=TraceSerializer.full(TraceSerializer.resource_input(collection)),
        ) as trace:
            try:
                listing = await resolver.list(collection, offset=offset, limit=limit)
            except Exception as exc:
                # No access or gone: an observation the model can act on, else the generic failure.
                failure = safe_tool_failure(exc)
                if failure is None:
                    raise
                return failure
            trace.set_output(
                TraceSerializer.full(
                    TraceSerializer.resource_output(
                        action="list",
                        content_count=len(listing.entries),
                        representation={"type": "listing", "total": listing.total},
                    )
                )
            )
            # Trace end: record what the page holds before closing.
        # Listed entries become resources of the turn, so they can be read or copied.
        invocation.turn.add_resources(entry.resource for entry in listing.entries)
        return ToolResult(
            content=_listing_text(collection, listing, self._max_characters),
            metadata={"outcome": "success", "result_count": len(listing.entries)},
        )

    async def _read_item(
        self, invocation: ToolInvocation, resource: ResourceRef, *, offset: int, limit: int | None
    ) -> ToolResult:
        resolver = invocation.resource_resolver
        if resolver is None:
            return _failure("Resource reading is unavailable.", "unavailable")
        if resource.is_image:
            # Trace start: materialize only the image representation for this call.
            with invocation.session.tracer.span(
                "resource.materialize",
                attributes={"resolver": type(resolver).__name__},
                input=TraceSerializer.full(TraceSerializer.resource_input(resource)),
            ) as trace:
                images = await resolver.materialize(resource)
                trace.set_output(
                    TraceSerializer.full(
                        TraceSerializer.resource_output(
                            action="materialize",
                            content_count=len(images),
                            representation=images,
                        )
                    )
                )
                # Trace end: record the model-visible representation before closing.
            return ToolResult(
                content=f"{resource.name}: image attached below.",
                metadata={"outcome": "success", "result_count": 1},
                model_content=images,
            )
        # Trace start: resolve the referenced resource only for this tool call.
        with invocation.session.tracer.span(
            "resource.resolve",
            attributes={"resolver": type(resolver).__name__},
            input=TraceSerializer.full(TraceSerializer.resource_input(resource)),
        ) as trace:
            try:
                content = await resolver.read(
                    resource, offset=offset, limit=limit, max_characters=self._max_characters
                )
            except (DocumentProcessingError, ProviderUnavailableError) as exc:
                # Both say, in words meant to be shown, why this file has no text now.
                return _failure(f"{resource.name} cannot be read: {exc}", "unreadable")
            trace.set_output(
                TraceSerializer.full(
                    TraceSerializer.resource_output(
                        action="read",
                        content_count=len(content.text),
                        representation={"type": "text", "character_count": len(content.text)},
                    )
                )
            )
            # Trace end: record the safe resolved representation before closing.
        return ToolResult(
            content=_document_text(resource, content),
            metadata={"outcome": "success", "result_count": 1},
        )


def _positive(value: object, name: str, *, default: int) -> int:
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ArtifactValidationError(f"{name} must be a positive integer or null")
    return value


def _document_text(resource: ResourceRef, content: ResourceText) -> str:
    """The text alone when it is the whole document, else which part it is and how to go on."""

    if content.total_lines == 0:
        return "Resource contains no readable text."
    if content.last_line < content.first_line:
        return f"{resource.name} ends at line {content.total_lines}."
    if content.first_line == 1 and content.last_line == content.total_lines:
        return content.text
    head = f"{resource.name}, lines {content.first_line}-{content.last_line} of {content.total_lines}:"
    more = (
        f"\n\nNot the end: read it again with offset {content.last_line + 1}."
        if content.last_line < content.total_lines
        else ""
    )
    return f"{head}\n\n{content.text}{more}"


def _listing_text(collection: ResourceRef, listing: ResourceListing, max_characters: int) -> str:
    """One line per entry, its name and id first, within the character budget."""

    if not listing.entries:
        return f"{collection.name} holds no readable documents" + (
            f" from entry {listing.offset} on (it holds {listing.total})." if listing.total else "."
        )
    lines: list[str] = []
    used = 0
    for entry in listing.entries:
        resource = entry.resource
        facts = [
            f"{resource.name} (id {resource.id})",
            "collection" if resource.is_collection else entry.file_type or resource.mime_type,
        ]
        if entry.added_at is not None:
            facts.append(f"added {entry.added_at.date().isoformat()}")
        if entry.copies > 1:
            facts.append(f"uploaded {entry.copies} times")
        if entry.made_by_assistant:
            facts.append("made by the assistant, not uploaded")
        line = "- " + " | ".join(facts)
        if used + len(line) + 1 > max_characters - 300:
            break
        lines.append(line)
        used += len(line) + 1
    last = listing.offset + len(lines) - 1
    head = (
        f"{collection.name} (collection) holds {listing.total} readable entries; "
        f"entries {listing.offset}-{last}. Use an entry's own id, copied from its line:"
    )
    more = (
        f"\nMore entries: read it again with offset {last + 1}." if last < listing.total else ""
    )
    return "\n".join((head, *lines)) + more


def _failure(message: str, outcome: str) -> ToolResult:
    return ToolResult(content="", error=message, metadata={"outcome": outcome, "result_count": 0})


__all__ = ["ReadResource"]

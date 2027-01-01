"""Find resources by what is known about them: name, type, whose, when, where."""

from __future__ import annotations

from datetime import date
from typing import Any

from bomesh.agent import RESOURCE_TYPES, ResourceListing, ResourceQuery, ResourceRef, ResourceResolver
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec, safe_tool_failure
from bomesh.observability import TraceSerializer

_DEFAULT_LIMIT = 20
_MAX_LIMIT = 200
#: Collections of a name that are looked in, or offered to choose from.
_MAX_PLACES = 20


class FindResources(Tool):
    """The one way to enumerate resources: collections, documents and the caller's Work alike.

    ``knowledge_search`` finds passages by meaning among indexed documents; this
    finds the resources themselves by their facts, indexed or not, already
    filtered and ordered, so the model never has to sift a list. What it finds
    become resources of the turn. A new kind of resource is a new type, never a
    new tool.
    """

    def __init__(self, *, max_characters: int = 20_000) -> None:
        self._max_characters = max_characters

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="find_resources",
            description=(
                "Find documents, collections and work made for the user (quizzes, reports) by "
                "what is known about them: words of the name, type, whose, when added, where. "
                "It covers everything this conversation can read, indexed or not, and returns "
                "each with its id, type, place and date, in the order asked, with the total. "
                "Use it when the user means things themselves rather than what they say: a file "
                "they had, the latest one, all of a kind, what a folder holds, how many there "
                "are. Set the filters the request implies instead of reading a long list: 'the "
                "last quiz I made' is types [quiz], origin made, order newest, limit 1. Use "
                "knowledge_search to find what documents say."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "name": {
                        "type": ["string", "null"],
                        "description": (
                            "Words the name should hold, in the user's language: only what "
                            "identifies it (its subject, code), never its type or 'latest', "
                            "'my'. null: any name."
                        ),
                    },
                    "types": {
                        "type": ["array", "null"],
                        "items": {"type": "string", "enum": list(RESOURCE_TYPES)},
                        "description": "Only these types; null: any.",
                    },
                    "origin": {
                        "type": ["string", "null"],
                        "enum": ["mine", "uploaded", "made", None],
                        "description": (
                            "uploaded: what the user uploaded; made: what the assistant made "
                            "for them; mine: both; null: everyone's."
                        ),
                    },
                    "within": {
                        "type": ["string", "null"],
                        "description": (
                            "Id or name of a collection to look in, at any depth; null: everything the "
                            "conversation covers."
                        ),
                    },
                    "added_from": {
                        "type": ["string", "null"],
                        "description": "First day it was added, YYYY-MM-DD; null: no limit.",
                    },
                    "added_to": {
                        "type": ["string", "null"],
                        "description": "Last day it was added, YYYY-MM-DD; null: no limit.",
                    },
                    "order": {"type": "string", "enum": ["newest", "oldest", "name"]},
                    "offset": {
                        "type": ["integer", "null"],
                        "description": "First entry to show (1-based); null: 1.",
                    },
                    "limit": {
                        "type": ["integer", "null"],
                        "description": f"Entries to show, at most {_MAX_LIMIT}; null: {_DEFAULT_LIMIT}. 1 for 'the latest'.",
                    },
                },
                "required": [
                    "name", "types", "origin", "within", "added_from", "added_to", "order", "offset", "limit",
                ],
                "additionalProperties": False,
            },
            activity_label="Find resources",
            activity_category="retrieval",
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        arguments = invocation.payload.arguments
        resolver = invocation.resource_resolver
        if resolver is None:
            return _failure("Finding resources is unavailable.", "unavailable")
        try:
            query = _query(arguments)
        except ValueError as exc:
            return _failure(str(exc), "invalid_input")
        within = _scope(invocation)
        named = str(arguments.get("within") or "").strip()
        # Trace start: one query over the readable resources.
        with invocation.session.tracer.span(
            "resource.find",
            attributes={"resolver": type(resolver).__name__},
            input=TraceSerializer.full(dict(arguments)),
        ) as trace:
            try:
                if named:
                    places, others = await _places(invocation, resolver, named, within)
                    if not places:
                        # What it can be becomes usable at once: the next call names one by id.
                        invocation.turn.add_resources(others)
                        return _failure(_which_place(named, others), "not_found")
                    within = places
                listing = await resolver.find(query, within=within)
            except Exception as exc:
                # No access or gone: an observation the model can act on, else the generic failure.
                failure = safe_tool_failure(exc)
                if failure is None:
                    raise
                return failure
            trace.set_output(
                TraceSerializer.full(
                    TraceSerializer.resource_output(
                        action="find",
                        content_count=len(listing.entries),
                        representation={"type": "listing", "total": listing.total},
                    )
                )
            )
            # Trace end: record what the page holds before closing.
        # What was found can be read, inspected, copied, used as a source or linked.
        invocation.turn.add_resources(entry.resource for entry in listing.entries)
        return ToolResult(
            content=_listing_text(query, listing, self._max_characters),
            metadata={"outcome": "success", "result_count": len(listing.entries)},
        )


def _scope(invocation: ToolInvocation) -> tuple[ResourceRef, ...]:
    """What the conversation is limited to; nothing when it covers all the user can read
    (its scope then names only their own My files)."""

    scope = invocation.agent_context.scope
    return () if all(resource.personal for resource in scope) else scope


async def _places(
    invocation: ToolInvocation, resolver: ResourceResolver, named: str, scope: tuple[ResourceRef, ...]
) -> tuple[tuple[ResourceRef, ...], tuple[ResourceRef, ...]]:
    """The collections ``named`` means (one of the turn, else every one of exactly that name, else
    the only one near it), and when it means none, those it could."""

    known = invocation.resource(named)
    if known is not None:
        return ((known,), ()) if known.is_collection else ((), ())
    found = await resolver.find(
        ResourceQuery(name=named, types=("collection",), order="name", limit=_MAX_PLACES), within=scope
    )
    near = tuple(entry.resource for entry in found.entries)
    exact = tuple(place for place in near if place.name.casefold() == named.casefold())
    if exact or (len(near) == 1 and not found.partial):
        return exact or near, ()
    return (), near


def _which_place(named: str, others: tuple[ResourceRef, ...]) -> str:
    if not others:
        return f"No collection {named!r} here. Find it by other words (types [collection]), or leave within null."
    return f"No collection is named exactly {named!r}. Use the id of one of these: " + "; ".join(
        f"{place.name} (id {place.id})" for place in others
    )


def _query(arguments: dict[str, Any]) -> ResourceQuery:
    limit = arguments.get("limit") or _DEFAULT_LIMIT
    offset = arguments.get("offset") or 1
    if limit < 1 or offset < 1:
        raise ValueError("offset and limit must be positive or null")
    return ResourceQuery(
        name=(arguments.get("name") or "").strip() or None,
        types=tuple(arguments.get("types") or ()),
        origin=arguments.get("origin"),
        added_from=_day(arguments, "added_from"),
        added_to=_day(arguments, "added_to"),
        order=arguments.get("order") or "newest",
        offset=offset,
        limit=min(limit, _MAX_LIMIT),
    )


def _day(arguments: dict[str, Any], name: str) -> date | None:
    value = arguments.get(name)
    if value is None:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{name} must be a day like 2026-01-31, or null") from exc


def _listing_text(query: ResourceQuery, listing: ResourceListing, max_characters: int) -> str:
    """One line per entry, its name and id first, within the character budget."""

    if not listing.entries:
        if listing.total:
            return f"Nothing from entry {query.offset} on: {listing.total} found."
        return "Nothing found. Try fewer or other words of the name, or fewer filters."
    lines: list[str] = []
    used = 0
    for entry in listing.entries:
        facts = [f"{entry.resource.name} (id {entry.resource.id})", entry.type]
        if entry.location:
            facts.append(f"in {entry.location}")
        if entry.added_at is not None:
            facts.append(f"added {entry.added_at.date().isoformat()}")
        if entry.copies > 1:
            facts.append(f"uploaded {entry.copies} times")
        if entry.made_by_assistant:
            facts.append("made by the assistant")
        line = "- " + " | ".join(facts)
        if lines and used + len(line) + 1 > max_characters - 400:
            break
        lines.append(line)
        used += len(line) + 1
    last = listing.offset + len(lines) - 1
    order = {"newest": "the newest first", "oldest": "the oldest first", "name": "by name"}[query.order]
    head = f"{listing.total} found; {listing.offset}-{last}, {order}."
    if listing.partial:
        head += " No name holds every word asked for: these hold some of them, the closest first."
    more = f"\nMore: ask again with offset {last + 1}." if last < listing.total else ""
    return "\n".join((head, *lines)) + more


def _failure(message: str, outcome: str) -> ToolResult:
    return ToolResult(content="", error=message, metadata={"outcome": outcome, "result_count": 0})


__all__ = ["FindResources"]

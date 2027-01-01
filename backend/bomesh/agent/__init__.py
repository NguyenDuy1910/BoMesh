"""Provider-neutral contracts for BoMesh's single-agent turn runtime."""

from __future__ import annotations

import posixpath
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime
from time import perf_counter
from typing import TYPE_CHECKING, Any, Literal, Protocol, TypeAlias
from uuid import UUID, uuid4

from bomesh.agent.execution import SANDBOX_HOME, SKILLS_ROOT, ShellCommandResult, ShellRun
from bomesh.agent.models import (
    AgentContext,
    CitationReferences,
    Evidence,
)
from bomesh.agent.protocol import (
    InputImage,
    InputText,
    FunctionCallOutputItem,
    Item,
    Prompt,
    Reasoning,
    ReasoningEffort,
    Tool,
    RuntimeActivityEvent,
    RuntimeLimitKind,
    ResponseStreamEvent,
)


ModelContent: TypeAlias = InputText | InputImage
"""Concrete, provider-neutral content the runtime sends to a model."""

#: The media type of a collection resource: its content is the list of what it holds.
COLLECTION_MIME_TYPE = "application/vnd.bomesh.collection"


@dataclass(frozen=True, slots=True)
class ResourceRef:
    """A stable, access-checked resource identity; never a storage path."""

    id: str
    name: str
    mime_type: str
    size_bytes: int | None = None
    #: Search readiness is deliberately distinct from byte availability.
    index_status: str | None = None
    #: The caller's own My files collection.
    personal: bool = False
    #: The Work artifact this file is the copy of (a quiz or a report), opened on its own page.
    work_id: str | None = None

    def __post_init__(self) -> None:
        if not self.id.strip() or not self.name.strip() or not self.mime_type.strip():
            raise ValueError("resource id, name, and mime type must not be blank")
        if self.size_bytes is not None and self.size_bytes < 0:
            raise ValueError("resource size must not be negative")
        if self.index_status is not None and self.index_status not in {
            "pending",
            "processing",
            "analyzed",
            "held",
            "ready",
            "failed",
            "unsupported",
        }:
            raise ValueError("resource index status is invalid")

    @property
    def address(self) -> str:
        """The page of the app that opens it: a collection in Browse, work on its own page."""

        if self.is_collection:
            return "/knowledge/library?tab=files" if self.personal else f"/knowledge?kb={self.id}"
        return f"/work/{self.work_id}" if self.work_id else f"/doc/{self.id}"

    @property
    def is_image(self) -> bool:
        return self.mime_type.casefold().startswith("image/")

    @property
    def is_collection(self) -> bool:
        return self.mime_type == COLLECTION_MIME_TYPE


#: What a resource can be, as a listing names it and ``find_resources`` filters it: a folder, a kind
#: of Work, else the file's class (``Item.item_type``). A new kind of resource is a new value here.
RESOURCE_TYPES = (
    "collection",
    "quiz",
    "report",
    "study_guide",
    "evidence_review",
    "pdf",
    "word",
    "presentation",
    "spreadsheet",
    "markdown",
    "plain_text",
    "image",
    "data",
    "archive",
    "other",
)

ResourceOrder: TypeAlias = Literal["newest", "oldest", "name"]
#: Whose a resource is: the caller's (either way it came to be), what they uploaded, what the
#: assistant made for them.
ResourceOrigin: TypeAlias = Literal["mine", "uploaded", "made"]


@dataclass(frozen=True, slots=True)
class ResourceQuery:
    """What to find among the resources a caller can read, by their facts (never their text)."""

    #: Words of the name, in any order; accents may be left out.
    name: str | None = None
    #: Values of ``RESOURCE_TYPES``; empty: any.
    types: tuple[str, ...] = ()
    origin: ResourceOrigin | None = None
    #: The days it may have been added on, both included.
    added_from: date | None = None
    added_to: date | None = None
    order: ResourceOrder = "newest"
    offset: int = 1
    limit: int = 20

    def __post_init__(self) -> None:
        if self.offset < 1 or self.limit < 1:
            raise ValueError("resource query offset and limit must be positive")


@dataclass(frozen=True, slots=True)
class ListedResource:
    """One resource found: the resource and what tells it from its neighbours."""

    resource: ResourceRef
    #: One of ``RESOURCE_TYPES``.
    type: str
    #: The collection holding it; ``None`` at the top.
    location: str | None = None
    added_at: datetime | None = None
    #: Uploads of the same file this entry stands for (My files only); ``resource`` is one of them.
    copies: int = 1
    #: The file the assistant's work left in My files (``item_model.md`` §4.5), not an upload.
    made_by_assistant: bool = False


@dataclass(frozen=True, slots=True)
class ResourceText:
    """Consecutive lines of a document's text, and where they sit in the whole."""

    text: str
    #: 1-based; ``last_line`` is ``first_line - 1`` when ``first_line`` is past the end.
    first_line: int
    last_line: int
    total_lines: int


@dataclass(frozen=True, slots=True)
class ResourceListing:
    """One page of the resources a query found, in its order."""

    entries: tuple[ListedResource, ...]
    #: Every resource it found, across pages.
    total: int
    #: 1-based position of the first entry of this page.
    offset: int = 1
    #: No name holds every word asked for: these hold some of them, the most first.
    partial: bool = False

    def __post_init__(self) -> None:
        if self.total < len(self.entries) or self.offset < 1:
            raise ValueError("resource listing bounds are invalid")


@dataclass(frozen=True, slots=True)
class SandboxMaterialization:
    """A durable resource copied into the conversation sandbox's home directory."""

    resource: ResourceRef
    # Where the shell finds it: the original first, then any renditions.
    paths: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class SandboxArtifact:
    """A deliberately exported sandbox file, now a durable Item artifact."""

    id: str
    title: str
    name: str
    mime_type: str
    revision: int
    size_bytes: int
    updated_at: str | None

    def __post_init__(self) -> None:
        if not all(
            value.strip() for value in (self.id, self.title, self.name, self.mime_type)
        ):
            raise ValueError("sandbox artifact fields must not be blank")
        if self.revision < 1:
            raise ValueError("sandbox artifact revision must be positive")
        if self.size_bytes < 0:
            raise ValueError("sandbox artifact size must not be negative")

    def reference(self) -> dict[str, Any]:
        """The client-facing description of this revision; never its content."""

        return {
            "id": self.id,
            "title": self.title,
            "file_name": self.name,
            "mime_type": self.mime_type,
            "revision": self.revision,
            "size_bytes": self.size_bytes,
            "updated_at": self.updated_at or "",
        }


@dataclass(frozen=True, slots=True)
class AttachmentRef:
    """A current-turn attachment relationship to one accessible resource."""

    resource: ResourceRef


@dataclass(frozen=True, slots=True)
class TextInput:
    """Text entered by the user in the current turn."""

    text: str

    def __post_init__(self) -> None:
        if not self.text.strip():
            raise ValueError("text input must not be blank")


@dataclass(frozen=True, slots=True)
class ImageInput:
    """An image resource the runtime may materialize as native model input."""

    resource: ResourceRef


@dataclass(frozen=True, slots=True)
class AttachmentInput:
    """A generic current-turn attachment that remains lazy by default."""

    attachment: AttachmentRef


@dataclass(frozen=True, slots=True)
class ResourceInput:
    """An existing accessible resource explicitly referenced by the user."""

    resource: ResourceRef


UserInput: TypeAlias = TextInput | ImageInput | AttachmentInput | ResourceInput


@dataclass(frozen=True, slots=True)
class UserTurn:
    """Everything that entered one user turn, before runtime resolution."""

    inputs: tuple[UserInput, ...]

    def __post_init__(self) -> None:
        if not self.inputs:
            raise ValueError("a user turn must contain at least one input")

    @property
    def text(self) -> str:
        return "\n".join(
            input_.text.strip()
            for input_ in self.inputs
            if isinstance(input_, TextInput)
        )

    @property
    def resources(self) -> tuple[ResourceRef, ...]:
        """Current-turn resources in first-reference order."""

        resources: list[ResourceRef] = []
        seen: set[str] = set()
        for input_ in self.inputs:
            resource = (
                input_.resource
                if isinstance(input_, (ImageInput, ResourceInput))
                else input_.attachment.resource
                if isinstance(input_, AttachmentInput)
                else None
            )
            if resource is not None and resource.id not in seen:
                seen.add(resource.id)
                resources.append(resource)
        return tuple(resources)


class ResourceResolver(Protocol):
    """Resolve an accessible resource only for an explicit runtime capability."""

    async def inspect(self, resource: ResourceRef) -> dict[str, Any]: ...

    async def read(
        self, resource: ResourceRef, *, offset: int, limit: int | None, max_characters: int
    ) -> ResourceText:
        """A document's text from line ``offset``: whole lines, at most ``limit`` and
        ``max_characters``, indexed or not."""
        ...

    async def materialize(self, resource: ResourceRef) -> tuple[ModelContent, ...]: ...

    async def find(
        self, query: ResourceQuery, *, within: tuple[ResourceRef, ...] = ()
    ) -> ResourceListing:
        """The readable resources ``query`` describes, indexed or not: everywhere, or ``within``
        documents and collections (at any depth)."""
        ...

    @property
    def read_item_ids(self) -> tuple[str, ...]:
        """The documents whose content was read in this request, each once, in order."""
        ...


class SandboxRuntime(Protocol):
    """Request-scoped sandbox actions available to the generic agent loop."""

    @property
    def guidance(self) -> str:
        """Model-visible runtime facts; constant for a conversation."""
        ...

    async def run_commands(
        self, commands: tuple[str, ...], *, timeout_seconds: int | None
    ) -> ShellRun: ...

    async def materialize_resource(
        self, resource: ResourceRef
    ) -> SandboxMaterialization: ...

    async def promote_file(
        self, file_name: str, *, summary: str, source_ids: tuple[str, ...]
    ) -> SandboxArtifact:
        """Export a file; ``source_ids`` are the documents the turn read or found."""
        ...

    @property
    def artifacts(self) -> tuple[SandboxArtifact, ...]:
        """Files exported in this request, newest revision of each, in order."""
        ...

    @property
    def read_item_ids(self) -> tuple[str, ...]:
        """The resources whose files this request's container holds, when it used one."""
        ...

    @property
    def bound(self) -> bool:
        """A container is attached to this request already (no claim needed)."""
        ...

    async def read_file(self, path: str, *, max_bytes: int) -> bytes:
        """Bytes of a home path or ``/skills/...``; ``ArtifactValidationError`` when unreadable."""
        ...

    async def write_file(self, path: str, content: bytes) -> str:
        """Write a home file (never ``inputs/`` or ``/skills``); returns its ``~/…`` path."""
        ...

    async def render_pdf_pages(
        self, path: str, *, first: int, last: int
    ) -> tuple[tuple[int, bytes], ...]:
        """PNG bytes per 1-based page, rendered in the sandbox (at most 4 pages)."""
        ...


QuizDifficulty: TypeAlias = Literal["easy", "balanced", "hard"]


@dataclass(frozen=True, slots=True)
class QuizRequest:
    """One quiz the agent asks for, already validated by the ``create_quiz`` tool.

    ``request_id`` makes the creation idempotent: the same id never makes a
    second quiz. ``source_ids`` are documents of the turn (0–5); with none the
    quiz is on a topic alone, which ``focus`` then names. ``template`` is the
    key of a QUIZ template whose number and level apply where ``question_count``
    and ``difficulty`` are ``None``; ``question_count`` is 1–40, or ``None`` to
    leave the number to the template, else to the generator; ``difficulty``
    ``None`` is the template's, else balanced.
    """

    request_id: UUID
    source_ids: tuple[str, ...]
    title: str
    question_count: int | None
    difficulty: QuizDifficulty | None
    focus: str | None = None
    template: str | None = None


@dataclass(frozen=True, slots=True)
class ReportRequest:
    """One report the agent asks for, already validated by the ``create_report`` tool.

    ``request_id`` makes the creation idempotent, as for a quiz. ``title`` is
    the topic; ``type`` the key of a report template (a report profile) or
    ``auto`` (the generator picks). ``source_ids`` are documents of the turn to
    write from, ``draft_id`` the author's own unfinished text to continue (a
    document of the turn too), ``layout`` the page layout read from a
    department's sample (the keys of the report header's ``layout``) and
    ``requirements`` the lecturer's or the author's words, as given.
    """

    request_id: UUID
    title: str
    type: str
    source_ids: tuple[str, ...]
    draft_id: str | None
    requirements: str | None
    layout: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class ReviseRequest:
    """One change the agent asks of a Work artifact, validated by ``revise_artifact``.

    ``instructions`` are ReviseArtifact's request lines and the person's words;
    ``request_id`` makes the request idempotent like a creation's.
    """

    request_id: UUID
    artifact_id: str
    instructions: str


@dataclass(frozen=True, slots=True)
class StartedArtifact:
    """A Work artifact whose generation (or revision) has started; its operation finishes it."""

    id: str
    kind: str
    title: str
    #: The generation's ``operations/{id}``.
    operation: str

    def reference(self) -> dict[str, Any]:
        """The client-facing description (the ``artifact`` tool-progress payload)."""

        return {
            "id": self.id,
            "kind": self.kind,
            "title": self.title,
            "operation": self.operation,
        }


@dataclass(frozen=True, slots=True)
class ArtifactRef:
    """A Work artifact of the conversation as the turn context lists it."""

    id: str
    #: ``QUIZ``, ``DRAFT``, ``STUDY_GUIDE`` or ``EVIDENCE_REVIEW``.
    kind: str
    title: str
    #: ``GENERATING``, ``ACTIVE`` or ``FAILED``.
    state: str
    #: The current revision's number; ``None`` before the first one is saved.
    revision: int | None


@dataclass(frozen=True, slots=True)
class ArtifactContent:
    """What ``read_resource`` shows of a Work artifact: its facts and its current text.

    ``text`` is the current revision as the model reads it (a quiz's numbered
    questions with answers and explanations, a report's numbered sections and
    blocks), ``None`` while no revision is saved yet.
    """

    artifact: ArtifactRef
    text: str | None


class WorkCreator(Protocol):
    """Request-scoped Work artifacts of one conversation turn, as its caller.

    Creates (``create_quiz``, ``create_report``), revises (``revise_artifact``)
    and reads (``read_resource``) through the artifact service, which owns every
    rule (Work module, permissions, readable sources, owner only, state,
    idempotency, audit); the agent only asks.
    """

    async def create_quiz(self, request: QuizRequest) -> StartedArtifact: ...

    async def create_report(self, request: ReportRequest) -> StartedArtifact: ...

    async def revise(self, request: ReviseRequest) -> StartedArtifact: ...

    async def read(self, artifact_id: str, *, max_characters: int) -> ArtifactContent: ...

    async def conversation_artifacts(self) -> tuple[ArtifactRef, ...]:
        """The caller's Work artifacts the conversation's active answers link, first link first."""
        ...

    @property
    def artifacts(self) -> tuple[StartedArtifact, ...]:
        """The artifacts started or revised in this request, each once, in order."""
        ...

    @property
    def read_item_ids(self) -> tuple[str, ...]:
        """The artifacts whose content was read in this request, each once, in order."""
        ...


if TYPE_CHECKING:
    from bomesh.agent.hooks import TurnHook
    from bomesh.agent.skills import SkillRegistry
    from bomesh.observability import Tracer

#: The "present" action: the one tool a turn keeps once its budget is spent.
PRESENT_TOOL_NAME = "export_sandbox_file"


class AgentExecutionError(RuntimeError):
    """The agent could not safely complete a request."""


AgentStreamEvent: TypeAlias = ResponseStreamEvent | RuntimeActivityEvent


@dataclass(frozen=True, slots=True)
class TurnLimits:
    """The step, tool-call and wall-clock budget of one turn.

    Once any of them is spent the loop keeps only the present action
    (``export_sandbox_file``) and asks the model to wrap up.
    """

    max_model_turns: int
    max_tool_rounds: int
    max_tool_calls: int
    max_turn_seconds: float | None = None

    def __post_init__(self) -> None:
        if self.max_model_turns < 1:
            raise ValueError("max_model_turns must be at least one")
        if self.max_tool_rounds < 0:
            raise ValueError("max_tool_rounds must be non-negative")
        if self.max_tool_rounds >= self.max_model_turns:
            raise ValueError("max_tool_rounds must be lower than max_model_turns")
        if self.max_tool_calls < 1:
            raise ValueError("max_tool_calls must be at least one")
        if self.max_turn_seconds is not None and self.max_turn_seconds <= 0:
            raise ValueError("max_turn_seconds must be greater than zero")


#: The budget of a turn that works on files (the turn has file work enabled).
FILE_WORK_LIMITS = TurnLimits(
    max_model_turns=40, max_tool_rounds=36, max_tool_calls=60, max_turn_seconds=600.0
)


@dataclass(frozen=True, slots=True)
class SessionConfiguration:
    """Static configuration shared by every turn in one runtime session.

    ``max_model_turns``, ``max_tool_rounds``, ``max_tool_calls`` and
    ``max_turn_seconds`` budget a chat turn; ``file_work_limits`` budget a turn
    with file work enabled (:meth:`limits`).
    """

    model: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    max_model_turns: int = 12
    max_tool_rounds: int = 8
    max_tool_calls: int = 6
    max_turn_seconds: float | None = None
    file_work_limits: TurnLimits = FILE_WORK_LIMITS
    max_history_messages: int = 24
    max_history_characters: int = 24_000
    # Fits a knowledge_search result (BOMESH_RETRIEVAL_CONTEXT_CHARACTERS) and a
    # run_shell result (BOMESH_SANDBOX_MAX_OUTPUT_CHARACTERS); longer results are
    # cut, their full text spilled into the sandbox when one is bound.
    max_tool_result_characters: int = 24_000
    # Observations kept in one turn's input before older ones are elided, then
    # evicted; generous so the request prefix stays append-only within a turn.
    max_tool_context_characters: int = 60_000
    max_user_message_characters: int = 4_000
    # Budget of the static <skills> index (estimated at four characters a token).
    skills_index_max_tokens: int = 1_200
    # Base of the reader-facing document links in ~/sources.json (``/doc/{id}``).
    web_base_url: str = "http://localhost:3000"
    # ``None`` omits ``reasoning`` from the request; ``none`` turns it off.
    reasoning_effort: ReasoningEffort | None = "none"
    # Wraps each tool execution, so it must stay above a tool's own budget
    # (knowledge_search allows 25s) or the executor cancels before the tool can
    # report its own timeout outcome.
    tool_timeout_seconds: float = 30.0
    max_sampling_retries: int = 2
    sampling_retry_base_delay_seconds: float = 0.5

    def __post_init__(self) -> None:
        self.limits(file_work=False)  # validates the chat budget
        if (
            min(
                self.max_history_messages,
                self.max_history_characters,
                self.max_tool_result_characters,
                self.max_tool_context_characters,
                self.max_user_message_characters,
                self.skills_index_max_tokens,
            )
            < 1
        ):
            raise ValueError("agent context limits must be at least one")
        if not self.web_base_url.strip():
            raise ValueError("web_base_url must not be blank")
        if self.tool_timeout_seconds <= 0:
            raise ValueError("tool timeout must be greater than zero")
        if self.max_tokens is not None and self.max_tokens < 1:
            raise ValueError("max_tokens must be at least one")
        if self.max_sampling_retries < 0:
            raise ValueError("max_sampling_retries must be non-negative")
        if self.sampling_retry_base_delay_seconds <= 0:
            raise ValueError("sampling_retry_base_delay_seconds must be greater than zero")

    def limits(self, *, file_work: bool) -> TurnLimits:
        """The budget of one turn: file work gets the larger one."""

        if file_work:
            return self.file_work_limits
        return TurnLimits(
            max_model_turns=self.max_model_turns,
            max_tool_rounds=self.max_tool_rounds,
            max_tool_calls=self.max_tool_calls,
            max_turn_seconds=self.max_turn_seconds,
        )


@dataclass(slots=True)
class ConversationState:
    """The one ordered, model-visible interaction history for an active turn."""

    items: tuple[Item, ...] = ()
    initial_item_count: int = 0
    # Replacement of an elided item, by its index in ``items``: once elided an
    # item stays elided, so the request prefix changes only when more must go.
    elided: dict[int, Item] = field(default_factory=dict)

    @property
    def initialized(self) -> bool:
        return self.initial_item_count > 0

    @property
    def observations(self) -> tuple[Item, ...]:
        """Tool outputs acquired during this turn, in interaction order."""

        return tuple(
            item for item in self.items if isinstance(item, FunctionCallOutputItem)
        )

    def initialize(self, items: tuple[Item, ...]) -> None:
        if self.initialized:
            return
        self.items = items
        self.initial_item_count = len(items)

    def record(self, items: tuple[Item, ...]) -> None:
        self.items = (*self.items, *items)


@dataclass(frozen=True, slots=True)
class SessionServices:
    """Session-scoped dependencies; these never become model context."""

    model: object
    tool_registry: object
    resource_resolver: ResourceResolver | None = None
    sandbox_runtime: SandboxRuntime | None = None
    tracer: Tracer | None = None
    skills: SkillRegistry | None = None
    # Pre-finish hooks, asked in order when the model returns a final answer.
    hooks: tuple[TurnHook, ...] = ()
    # Request-scoped CreateArtifact of Work artifacts (``create_quiz``,
    # ``create_report``), bound to the caller.
    work_creator: WorkCreator | None = None


@dataclass(frozen=True, slots=True)
class ResolvedStepSettings:
    """Exact model and sampling settings used by one sampling request."""

    model: str | None
    temperature: float | None
    max_output_tokens: int | None
    parallel_tool_calls: bool
    reasoning_effort: ReasoningEffort | None = None
    # The conversation id: routes every request of one conversation to a warm
    # provider prompt cache.
    prompt_cache_key: str | None = None
    provider_options: dict[str, Any] = field(default_factory=dict)


def sandbox_path(path: str) -> str:
    """A sandbox path as ``~/…`` (home-relative) or ``/skills/…``.

    ``x``, ``~/x`` and ``/home/sandbox/x`` name the same home file. This only
    normalizes for bookkeeping; the sandbox validates every path it is given.
    """

    value = path.strip()
    if value == SKILLS_ROOT or value.startswith(f"{SKILLS_ROOT}/"):
        return posixpath.normpath(value)
    if value == SANDBOX_HOME or value.startswith(f"{SANDBOX_HOME}/"):
        value = value[len(SANDBOX_HOME) :]
    elif value.startswith("~"):
        value = value[1:]
    normalized = posixpath.normpath(f"/{value.lstrip('/')}")
    return "~" if normalized == "/" else f"~{normalized}"


#: Renditions a reader looks at to verify a file: page images and PDFs.
_RENDITION_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf"})


@dataclass(slots=True)
class FileActivity:
    """What the turn wrote, looked at and checked, on one monotonic sequence.

    Paths are normalized with :func:`sandbox_path`. A file counts as verified
    when, after its last write, the turn read it back or read a page rendered
    from it (an image or PDF with the same name stem, or in a folder named after
    it). Scripted checks are recorded too, but only reading the result back
    verifies it: a script cannot see a column that is too narrow to read.
    """

    sequence: int = 0
    _writes: dict[str, int] = field(default_factory=dict)
    _views: dict[str, int] = field(default_factory=dict)
    _checks: dict[str, int] = field(default_factory=dict)

    def record_write(self, path: str) -> None:
        self._writes[sandbox_path(path)] = self._next()

    def record_view(self, path: str) -> None:
        self._views[sandbox_path(path)] = self._next()

    def record_check(self, path: str) -> None:
        self._checks[sandbox_path(path)] = self._next()

    def last_write(self, path: str) -> int | None:
        return self._writes.get(sandbox_path(path))

    def verified_since_write(self, path: str) -> bool:
        target = sandbox_path(path)
        written = self._writes.get(target, 0)
        stem = _stem(target)
        for candidate, sequence in self._views.items():
            if sequence <= written:
                continue
            if candidate == target or (
                posixpath.splitext(candidate)[1].lower() in _RENDITION_SUFFIXES
                and (
                    _rendered_from(_stem(candidate), stem)
                    # A renderer's page in a folder named after the file (render/<stem>/page-1.png).
                    or posixpath.basename(posixpath.dirname(candidate)).casefold() == stem
                )
            ):
                return True
        return False

    def written_under(self, prefix: str) -> tuple[str, ...]:
        """Files written this turn below ``prefix``, in first-write order."""

        root = sandbox_path(prefix).rstrip("/") + "/"
        return tuple(path for path in self._writes if path.startswith(root))

    def _next(self) -> int:
        self.sequence += 1
        return self.sequence


def _stem(path: str) -> str:
    return posixpath.splitext(posixpath.basename(path))[0].casefold()


def _rendered_from(candidate: str, stem: str) -> bool:
    """``report-1`` or ``report.page2`` renders ``report``; ``reports`` does not."""

    return bool(stem) and (
        candidate == stem
        or (candidate.startswith(stem) and candidate[len(stem)] in "-_. ")
    )


@dataclass(frozen=True, slots=True)
class TurnEnvironmentSnapshot:
    """Stable request environment captured for a sampling step."""

    agent_context: AgentContext


@dataclass(slots=True)
class TurnContext:
    """Mutable runtime state for one user-initiated agent turn.

    This state is deliberately broader than a model request. ContextManager
    selects and compacts it into an immutable StepContext before every sample.
    """

    user_turn: UserTurn
    environment: TurnEnvironmentSnapshot
    initial_settings: ResolvedStepSettings
    current_settings: ResolvedStepSettings
    id: str = field(default_factory=lambda: f"turn_{uuid4().hex}")
    model_iteration: int = 0
    tool_round: int = 0
    tool_call_count: int = 0
    model_duration_ms: int = 0
    tool_duration_ms: int = 0
    resources: tuple[ResourceRef, ...] = ()
    evidence: dict[str, Evidence] = field(default_factory=dict)
    used_evidence_ids: set[str] = field(default_factory=set)
    executed_tool_signatures: set[str] = field(default_factory=set)
    references: CitationReferences = field(default_factory=CitationReferences)
    # (artifact id, revision) already attached to an answer in this turn.
    presented_artifacts: set[tuple[str, int]] = field(default_factory=set)
    # Skills whose SKILL.md the model read this turn, in first-read order.
    skills_read: list[str] = field(default_factory=list)
    files: FileActivity = field(default_factory=FileActivity)
    # Corrective developer messages (pre-present refusals and pre-finish
    # hooks) recorded this turn; capped by ``hooks.MAX_NUDGES_PER_TURN``.
    nudges: int = 0
    # How many evidence entries ``~/sources.json`` held when last written.
    sources_written: int = 0
    # ``time.monotonic()`` after which the turn wraps up; ``None``: no deadline.
    deadline: float | None = None
    # The budget that ran out first, and the step and call count at that moment.
    limit: RuntimeLimitKind | None = None
    limit_step: int = 0
    limit_calls: int = 0
    # Every limit kind already reported to the client (once per kind per turn).
    limits_reported: set[str] = field(default_factory=set)
    # Path of each file exported this turn -> ``files.sequence`` at export.
    exported_files: dict[str, int] = field(default_factory=dict)
    # Paths whose export a pre-present check refused once already.
    refused_exports: set[str] = field(default_factory=set)
    # Resources discovered this turn (found by search or listed in a collection).
    found_resource_ids: set[str] = field(default_factory=set)

    def add_resources(self, resources: Iterable[ResourceRef]) -> None:
        """Make discovered resources available to this turn's resource tools.

        One resource concept: a found document, its collection or a listed entry
        can be read, inspected, listed or copied into the sandbox like an
        attachment. Nothing is granted: every resource tool re-checks access.
        """

        known = {resource.id for resource in self.resources}
        added: list[ResourceRef] = []
        for resource in resources:
            self.found_resource_ids.add(resource.id)
            if resource.id not in known:
                known.add(resource.id)
                added.append(resource)
        if added:
            self.resources = (*self.resources, *added)

    def add_found_resources(self, evidence: Iterable[Evidence]) -> None:
        """Every document retrieval returned, and the collection it lives in."""

        found: list[ResourceRef] = []
        for source in evidence:
            facts = source.document
            found.append(
                ResourceRef(
                    id=str(source.item_id),
                    name=(facts.file_name if facts and facts.file_name else source.title) or str(source.item_id),
                    mime_type=(facts.mime_type if facts and facts.mime_type else "application/octet-stream"),
                )
            )
            if facts and facts.collection_id:
                found.append(
                    ResourceRef(
                        id=facts.collection_id,
                        name=facts.collection_title or facts.collection_id,
                        mime_type=COLLECTION_MIME_TYPE,
                    )
                )
        self.add_resources(found)

    def record_skill(self, name: str) -> bool:
        """Note that a skill's body was read; True the first time this turn."""

        if name in self.skills_read:
            return False
        self.skills_read.append(name)
        return True

    def first_report(self, limit: RuntimeLimitKind) -> bool:
        """True the first time ``limit`` is reported this turn."""

        if limit in self.limits_reported:
            return False
        self.limits_reported.add(limit)
        return True


@dataclass(frozen=True, slots=True)
class StepContext:
    """Immutable runtime snapshot used to build exactly one model request."""

    turn_id: str
    step_index: int
    settings: ResolvedStepSettings
    # Static per conversation: present whenever a sandbox serves the session.
    sandbox_guidance: str | None
    resources: tuple[ResourceRef, ...]
    tool_names: tuple[str, ...]
    # Static per workspace: the workspace's assistant guidance.
    workspace_instructions: str = ""
    # Static per conversation: the conversation's mode instructions and the
    # skills whose instructions it preloads.
    mode_instructions: str = ""
    mode_skills: tuple[str, ...] = ()
    # False once a turn's tool limits are reached: the tools stay declared
    # (stable request prefix) but the model is told not to call them.
    tools_enabled: bool = True
    # The message came with a file nothing has been read from yet: the model must act before it answers.
    tool_required: bool = False
    # The spent budget, once one is: only the present action still executes.
    limit: RuntimeLimitKind | None = None


@dataclass(frozen=True, slots=True)
class ModelInput:
    """The exact provider-neutral context materialized for one sampling step."""

    turn_id: str
    step_index: int
    settings: ResolvedStepSettings
    sandbox_guidance: str | None
    instructions: str
    input_items: tuple[Item, ...]
    tools: tuple[Tool, ...]
    tools_enabled: bool = True
    tool_required: bool = False

    def prompt(self, *, previous_response_id: str | None) -> Prompt:
        """Project the materialized agent context onto the transport contract."""

        effort = self.settings.reasoning_effort
        return Prompt(
            input=self.input_items,
            model=self.settings.model,
            instructions=self.instructions,
            tools=self.tools,
            tool_choice=(
                None
                if not self.tools
                else "none"
                if not self.tools_enabled
                else "required"
                if self.tool_required
                else "auto"
            ),
            parallel_tool_calls=(
                self.settings.parallel_tool_calls if self.tools else None
            ),
            temperature=self.settings.temperature,
            max_output_tokens=self.settings.max_output_tokens,
            reasoning=Reasoning(effort=effort) if effort is not None else None,
            prompt_cache_key=self.settings.prompt_cache_key,
            previous_response_id=previous_response_id,
            provider_options=self.settings.provider_options,
        )


def duration_ms(started_at: float) -> int:
    return round((perf_counter() - started_at) * 1_000)


# Import primary runtime classes only after the shared package contracts exist.
from bomesh.agent.context_manager import ContextManager  # noqa: E402
from bomesh.agent.session import Session  # noqa: E402
from bomesh.agent.agent import Agent  # noqa: E402

__all__ = [
    "Agent",
    "ArtifactContent",
    "ArtifactRef",
    "AgentExecutionError",
    "AgentStreamEvent",
    "COLLECTION_MIME_TYPE",
    "ConversationState",
    "ContextManager",
    "FILE_WORK_LIMITS",
    "FileActivity",
    "PRESENT_TOOL_NAME",
    "QuizDifficulty",
    "QuizRequest",
    "ReportRequest",
    "ReviseRequest",
    "ShellCommandResult",
    "ShellRun",
    "AttachmentInput",
    "AttachmentRef",
    "ImageInput",
    "ModelContent",
    "ModelInput",
    "ResourceInput",
    "ListedResource",
    "RESOURCE_TYPES",
    "ResourceListing",
    "ResourceQuery",
    "ResourceRef",
    "ResourceText",
    "ResourceResolver",
    "SandboxArtifact",
    "SandboxMaterialization",
    "SandboxRuntime",
    "StartedArtifact",
    "ResolvedStepSettings",
    "Session",
    "SessionConfiguration",
    "SessionServices",
    "StepContext",
    "TurnContext",
    "TurnEnvironmentSnapshot",
    "TurnLimits",
    "TextInput",
    "UserInput",
    "UserTurn",
    "WorkCreator",
    "duration_ms",
    "sandbox_path",
]

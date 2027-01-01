"""read_resource / inspect_resource over Items and sandbox paths, with a fake sandbox."""

from __future__ import annotations

import asyncio
import base64
import io
import shlex
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest

_TESTS_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_TESTS_ROOT.parent / "backend"))

from PIL import Image

from bomesh.agent import (
    COLLECTION_MIME_TYPE,
    ListedResource,
    ResolvedStepSettings,
    ResourceListing,
    ResourceQuery,
    ResourceRef,
    ResourceText,
    TextInput,
    TurnContext,
    TurnEnvironmentSnapshot,
    UserTurn,
)
from bomesh.agent.execution import ShellCommandResult, ShellRun
from bomesh.agent.models import AgentContext, ToolResult
from bomesh.agent.protocol import InputImage, InputText
from bomesh.agent.tools import ToolCallSource, ToolInvocation, ToolPayload, ToolProgress
from bomesh.agent.tools.find_resources import FindResources
from bomesh.agent.tools.inspect_resource import InspectResource
from bomesh.agent.tools.read_resource import ReadResource
from bomesh.agent.tools.sandbox_files import MAX_IMAGE_EDGE, normalize_sandbox_path
from bomesh.document_structure import CitationTarget
from bomesh.knowledge import DocumentFacts, Evidence
from bomesh.observability import NoopTracer
from bomesh.services import ArtifactValidationError

_HOME = "/home/sandbox"


class FakeSandbox:
    """A sandbox whose home is a local directory; ``/skills`` maps to another one."""

    def __init__(self, home: Path, skills: Path) -> None:
        self.home = home
        self.skills = skills
        self.listings: dict[str, str] = {}
        self.pdf_pages: dict[str, int] = {}
        self.rendered: list[tuple[str, int, int]] = []
        self.commands: list[str] = []

    def _local(self, path: str) -> Path:
        if path.startswith("/skills"):
            return self.skills / path.removeprefix("/skills").lstrip("/")
        return self.home / normalize_sandbox_path(path).removeprefix("~").lstrip("/")

    async def read_file(self, path: str, *, max_bytes: int) -> bytes:
        local = self._local(path)
        if not local.exists():
            raise ArtifactValidationError(f"{path} does not exist")
        if not local.is_file():
            raise ArtifactValidationError(f"{path} is not a regular file")
        if local.stat().st_size > max_bytes:
            raise ArtifactValidationError(f"{path} exceeds the {max_bytes} byte limit")
        return local.read_bytes()

    async def render_pdf_pages(self, path: str, *, first: int, last: int) -> tuple[tuple[int, bytes], ...]:
        self.rendered.append((path, first, last))
        if not self._local(path).is_file():
            raise ArtifactValidationError(f"{path} does not exist")
        count = self.pdf_pages.get(path, 1)
        pages = []
        for number in range(first, min(last, count) + 1):
            buffer = io.BytesIO()
            Image.new("RGB", (910, 1286), "white").save(buffer, format="PNG")
            pages.append((number, buffer.getvalue()))
        return tuple(pages)

    async def run_commands(self, commands: tuple[str, ...], *, timeout_seconds: int | None) -> ShellRun:
        (command,) = commands
        self.commands.append(command)
        if command.startswith("python3 -c "):
            # The metadata probe is plain Python: run it here against the local home.
            argv = shlex.split(command)
            target = argv[-1]
            local = str(self.skills / target.removeprefix("/skills").lstrip("/")) if target.startswith("/skills") else target.replace(_HOME, str(self.home), 1)
            completed = await asyncio.to_thread(
                subprocess.run, [sys.executable, "-c", argv[2], local], capture_output=True, text=True, check=False
            )
            return ShellRun(results=(ShellCommandResult(command, completed.stdout, completed.stderr, completed.returncode),))
        for path, stdout in self.listings.items():
            if shlex.quote(path) in command:
                return ShellRun(results=(ShellCommandResult(command, stdout, "", 0),))
        return ShellRun(results=(ShellCommandResult(command, "__bomesh_not_a_directory__\n", "", 0),))


class FakeResolver:
    def __init__(self) -> None:
        self.materialized: list[ResourceRef] = []
        self.entries: tuple[ListedResource, ...] = ()
        self.lines: tuple[str, ...] | None = None

    async def inspect(self, resource: ResourceRef) -> dict[str, object]:
        return {"id": resource.id, "name": resource.name}

    async def read(
        self, resource: ResourceRef, *, offset: int, limit: int | None, max_characters: int
    ) -> ResourceText:
        lines = self.lines or (f"text of {resource.name}",)
        shown = lines[offset - 1 : None if limit is None else offset - 1 + limit]
        return ResourceText("\n".join(shown), offset, offset - 1 + len(shown), len(lines))

    async def materialize(self, resource: ResourceRef) -> tuple[InputImage, ...]:
        self.materialized.append(resource)
        return (InputImage(image_url="data:image/png;base64,AAAA"),)

    async def find(self, query: ResourceQuery, *, within: tuple[ResourceRef, ...] = ()) -> ResourceListing:
        self.asked = (query, within)
        page = self.entries[query.offset - 1 : query.offset - 1 + query.limit]
        return ResourceListing(entries=page, total=len(self.entries), offset=query.offset)


def _turn() -> TurnContext:
    settings = ResolvedStepSettings(model=None, temperature=None, max_output_tokens=None, parallel_tool_calls=True)
    return TurnContext(
        user_turn=UserTurn(inputs=(TextInput(text="Make the report"),)),
        environment=TurnEnvironmentSnapshot(agent_context=AgentContext(user_id="u", tenant_id="t")),
        initial_settings=settings,
        current_settings=settings,
    )


@pytest.fixture
def sandbox(tmp_path: Path) -> FakeSandbox:
    home, skills = tmp_path / "home", tmp_path / "skills"
    (home / "work").mkdir(parents=True)
    (skills / "xlsx").mkdir(parents=True)
    (skills / "xlsx" / "SKILL.md").write_text("---\nname: xlsx\ndescription: x\n---\n# Excel\n", encoding="utf-8")
    return FakeSandbox(home, skills)


class Harness:
    def __init__(self, sandbox: FakeSandbox | None, resources: tuple[ResourceRef, ...] = ()) -> None:
        self.resolver = FakeResolver()
        self.session = SimpleNamespace(sandbox=sandbox, tracer=NoopTracer(), resource_resolver=self.resolver)
        self.turn = _turn()
        self.resources = resources
        self.progress: list[ToolProgress] = []

    def cover(self, *scope: ResourceRef) -> None:
        self.turn.environment = TurnEnvironmentSnapshot(
            agent_context=AgentContext(user_id="u", tenant_id="t", scope=scope)
        )

    async def _report(self, progress: ToolProgress) -> None:
        self.progress.append(progress)

    async def call(self, tool: Any, **arguments: Any) -> ToolResult:
        name = tool.spec().name
        if name == "read_resource":
            arguments = {"offset": None, "limit": None, "pages": None, **arguments}
        invocation = ToolInvocation(
            session=self.session,  # type: ignore[arg-type]
            turn=self.turn,
            step_context=None,  # type: ignore[arg-type]
            call_id="call_1",
            tool_name=name,
            source=ToolCallSource.MODEL,
            payload=ToolPayload(arguments=arguments),
            resources=self.resources,
            progress_reporter=self._report,
        )
        return await tool.handle(invocation)


def _write(sandbox: FakeSandbox, path: str, content: bytes | str) -> None:
    local = sandbox.home / path
    local.parent.mkdir(parents=True, exist_ok=True)
    local.write_bytes(content.encode("utf-8") if isinstance(content, str) else content)


def _png(width: int, height: int) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), "navy").save(buffer, format="PNG")
    return buffer.getvalue()


def _decoded(image: InputImage) -> Image.Image:
    assert image.image_url is not None
    header, _, data = image.image_url.partition(",")
    assert header.startswith("data:image/") and header.endswith(";base64")
    return Image.open(io.BytesIO(base64.b64decode(data)))


def test_specs_are_strict_repeatable_and_mention_paths() -> None:
    read, inspect = ReadResource().spec(), InspectResource().spec()

    assert read.repeatable and inspect.repeatable
    assert read.input_schema["required"] == ["resource_id", "offset", "limit", "pages"]
    assert "sandbox path" in read.description and "resource id" in read.description
    assert "sandbox path" in inspect.description


@pytest.mark.asyncio
async def test_text_ranges_have_line_numbers_and_totals(sandbox: FakeSandbox) -> None:
    _write(sandbox, "work/notes.txt", "".join(f"line {number}\n" for number in range(1, 501)))
    harness = Harness(sandbox)

    first = await harness.call(ReadResource(), resource_id="~/work/notes.txt")
    window = await harness.call(ReadResource(), resource_id="/home/sandbox/work/notes.txt", offset=499, limit=10)
    past = await harness.call(ReadResource(), resource_id="work/notes.txt", offset=900)

    lines = first.content.splitlines()
    assert lines[0] == "~/work/notes.txt — lines 1-400 of 500"
    assert lines[1] == "     1\tline 1"
    assert lines[-1] == "… 100 more lines; read it again with offset=401 to continue"
    assert window.content.splitlines() == [
        "~/work/notes.txt — lines 499-500 of 500",
        "   499\tline 499",
        "   500\tline 500",
    ]
    assert past.error == "offset 900 is past the end of ~/work/notes.txt, which has 500 lines"
    assert harness.turn.files.verified_since_write("~/work/notes.txt")


@pytest.mark.asyncio
async def test_text_is_cut_to_the_character_budget(sandbox: FakeSandbox) -> None:
    _write(sandbox, "work/wide.csv", "".join(f"{number},{'x' * 90}\n" for number in range(1, 400)))

    result = await Harness(sandbox).call(ReadResource(max_characters=2_000), resource_id="~/work/wide.csv")

    assert len(result.content) <= 2_000
    assert "more lines; read it again with offset=" in result.content


@pytest.mark.asyncio
async def test_directory_listing(sandbox: FakeSandbox) -> None:
    sandbox.listings["/home/sandbox/work"] = "3\nd\t4096\trender\nf\t2048\treport.xlsx\nf\t12\tnotes.txt\n"
    harness = Harness(sandbox)

    result = await harness.call(ReadResource(), resource_id="~/work")
    trailing = await harness.call(ReadResource(), resource_id="~/work/")

    assert result.error is None
    assert result.content.splitlines() == [
        "~/work/ — 3 entries",
        "render/\tdirectory",
        "report.xlsx\t2.0 KB",
        "notes.txt\t12 B",
    ]
    assert trailing.content == result.content


@pytest.mark.asyncio
async def test_large_listing_says_how_many_are_shown(sandbox: FakeSandbox) -> None:
    sandbox.listings["/home/sandbox"] = "250\n" + "".join(f"f\t1\tfile{index}\n" for index in range(200))

    result = await Harness(sandbox).call(ReadResource(), resource_id="~")

    assert result.content.splitlines()[0] == "~/ — 250 entries, first 200 by name shown; narrow it with run_shell (find/ls)"


@pytest.mark.asyncio
async def test_large_image_is_downscaled_into_a_data_url(sandbox: FakeSandbox) -> None:
    _write(sandbox, "work/render/chart.png", _png(3000, 1500))
    harness = Harness(sandbox)

    result = await harness.call(ReadResource(), resource_id="~/work/render/chart.png")

    assert result.error is None
    (image,) = result.model_content
    assert isinstance(image, InputImage) and image.detail == "auto"
    decoded = _decoded(image)
    assert max(decoded.size) <= MAX_IMAGE_EDGE
    assert decoded.size == (1568, 784)
    assert "downscaled from 3000×1500" in result.content
    assert harness.turn.files.verified_since_write("~/work/render/chart.png")


@pytest.mark.asyncio
async def test_small_jpeg_is_sent_unchanged(sandbox: FakeSandbox) -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (200, 100), "red").save(buffer, format="JPEG")
    _write(sandbox, "inputs/photo.jpg", buffer.getvalue())

    result = await Harness(sandbox).call(ReadResource(), resource_id="~/inputs/photo.jpg")

    (image,) = result.model_content
    assert isinstance(image, InputImage)
    assert image.image_url == "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()


@pytest.mark.asyncio
async def test_pdf_pages_are_rendered_in_the_sandbox(sandbox: FakeSandbox) -> None:
    _write(sandbox, "outputs/report.pdf", b"%PDF-1.7 fake")
    sandbox.pdf_pages["~/outputs/report.pdf"] = 9
    harness = Harness(sandbox)

    default = await harness.call(ReadResource(), resource_id="~/outputs/report.pdf")
    capped = await harness.call(ReadResource(), resource_id="~/outputs/report.pdf", pages="2-9")
    past = await harness.call(ReadResource(), resource_id="~/outputs/report.pdf", pages="12")
    invalid = await harness.call(ReadResource(), resource_id="~/outputs/report.pdf", pages="two")

    assert sandbox.rendered[:2] == [("~/outputs/report.pdf", 1, 1), ("~/outputs/report.pdf", 2, 5)]
    assert len(default.model_content) == 1
    assert len(capped.model_content) == 4
    assert "- page 5: PNG 910×1286 px" in capped.content
    assert 'request pages "6-9" next' in capped.content
    assert past.error == "~/outputs/report.pdf has no page 12"
    assert invalid.metadata["outcome"] == "invalid_input"
    assert harness.turn.files.verified_since_write("~/outputs/report.pdf")


@pytest.mark.asyncio
async def test_pdf_without_extension_is_detected_by_content(sandbox: FakeSandbox) -> None:
    _write(sandbox, "work/download", b"%PDF-1.4 data")

    result = await Harness(sandbox).call(ReadResource(), resource_id="~/work/download")

    assert len(result.model_content) == 1
    assert sandbox.rendered == [("~/work/download", 1, 1)]


@pytest.mark.asyncio
async def test_skill_read_is_recorded_and_reported_once(sandbox: FakeSandbox) -> None:
    harness = Harness(sandbox)

    first = await harness.call(ReadResource(), resource_id="/skills/xlsx/SKILL.md")
    second = await harness.call(ReadResource(), resource_id="/skills/xlsx/SKILL.md")

    assert "# Excel" in first.content and second.error is None
    assert harness.turn.skills_read == ["xlsx"]
    assert [(event.event_type, event.data) for event in harness.progress] == [("skill", {"skill": "xlsx"})]


@pytest.mark.asyncio
async def test_binary_and_oversized_files_are_refused_with_a_hint(sandbox: FakeSandbox) -> None:
    _write(sandbox, "inputs/book.xlsx", b"PK\x03\x04\x00\x00binary")
    _write(sandbox, "work/big.txt", "x" * 2_000)
    harness = Harness(sandbox)

    binary = await harness.call(ReadResource(), resource_id="~/inputs/book.xlsx")
    big = await harness.call(ReadResource(max_bytes=1_000), resource_id="~/work/big.txt")
    missing = await harness.call(ReadResource(), resource_id="~/work/none.txt")

    assert binary.error is not None and "binary file" in binary.error and "run_shell" in binary.error
    assert big.error is not None and "exceeds" in big.error and "run_shell" in big.error
    assert missing.error == "~/work/none.txt does not exist"
    assert binary.metadata == {"outcome": "invalid_input", "result_count": 0}
    assert not harness.turn.files.verified_since_write("~/inputs/book.xlsx")


@pytest.mark.asyncio
@pytest.mark.parametrize("resource_id", ["/etc/passwd", "~/../etc/passwd", "~root/x", "work/../../x", "~/a\x00b"])
async def test_paths_outside_the_sandbox_are_refused(sandbox: FakeSandbox, resource_id: str) -> None:
    for tool in (ReadResource(), InspectResource()):
        result = await Harness(sandbox).call(tool, resource_id=resource_id)
        assert result.metadata["outcome"] == "invalid_input", resource_id


@pytest.mark.asyncio
async def test_unknown_ids_and_missing_sandbox(sandbox: FakeSandbox) -> None:
    unknown = await Harness(sandbox).call(ReadResource(), resource_id="file-9")
    no_sandbox = await Harness(None).call(ReadResource(), resource_id="~/work/a.txt")
    no_sandbox_inspect = await Harness(None).call(InspectResource(), resource_id="~/work/a.txt")

    assert unknown.metadata["outcome"] == "not_found"
    assert "sandbox path such as ~/work/data.csv" in (unknown.error or "")
    assert no_sandbox.metadata["outcome"] == "unavailable"
    assert no_sandbox_inspect.metadata["outcome"] == "unavailable"


@pytest.mark.asyncio
async def test_items_keep_text_reads_and_images_become_image_content(sandbox: FakeSandbox) -> None:
    document = ResourceRef(id="file-1", name="plan.docx", mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    photo = ResourceRef(id="file-2", name="photo.png", mime_type="image/png")
    harness = Harness(sandbox, resources=(document, photo))

    text = await harness.call(ReadResource(), resource_id="file-1")
    image = await harness.call(ReadResource(), resource_id="file-2")
    details = await harness.call(InspectResource(), resource_id="file-1")

    assert text.content == "text of plan.docx" and not text.model_content
    assert image.content == "photo.png: image attached below."
    assert harness.resolver.materialized == [photo]
    assert isinstance(image.model_content[0], InputImage)
    assert '"name": "plan.docx"' in details.content


@pytest.mark.asyncio
async def test_a_document_is_read_on_to_its_end(sandbox: FakeSandbox) -> None:
    document = ResourceRef(id="file-1", name="notes.docx", mime_type="text/plain")
    harness = Harness(sandbox, resources=(document,))
    harness.resolver.lines = ("one", "two", "three")

    first = await harness.call(ReadResource(), resource_id="file-1", limit=2)
    last = await harness.call(ReadResource(), resource_id="file-1", offset=3)
    past = await harness.call(ReadResource(), resource_id="file-1", offset=4)
    refused = await harness.call(ReadResource(), resource_id="file-1", offset=0)

    assert first.content == "notes.docx, lines 1-2 of 3:\n\none\ntwo\n\nNot the end: read it again with offset 3."
    assert last.content == "notes.docx, lines 3-3 of 3:\n\nthree"
    assert past.content == "notes.docx ends at line 3."
    assert refused.metadata["outcome"] == "invalid_input"


@pytest.mark.asyncio
async def test_a_name_or_an_id_copied_wrong_names_the_one_document_it_can_mean(sandbox: FakeSandbox) -> None:
    routing = ResourceRef(id="8f14d5f1-7445-551c-a8ed-50c55cdab120", name="Routing", mime_type="application/pdf")
    twins = tuple(
        ResourceRef(id=f"25ec560c-0e25-4f62-917e-c65a053a830{end}", name=f"Twin {end}", mime_type="application/pdf")
        for end in "ab"
    )
    harness = Harness(sandbox, resources=(routing, *twins))

    near = await harness.call(ReadResource(), resource_id="8f14d5f1-7445-551f-a8ed-50c55cdab120")
    named = await harness.call(ReadResource(), resource_id="Routing")
    ambiguous = await harness.call(ReadResource(), resource_id="25ec560c-0e25-4f62-917e-c65a053a830f")
    unknown = await harness.call(ReadResource(), resource_id="99999999-7445-551c-a8ed-50c55cdab120")

    assert near.content == named.content == "text of Routing"
    assert [refused.metadata["outcome"] for refused in (ambiguous, unknown)] == ["not_found", "not_found"]


@pytest.mark.asyncio
async def test_a_found_documents_collection_lists_every_document_as_a_resource(sandbox: FakeSandbox) -> None:
    # Search found one plan; its collection holds three. Listing the collection makes
    # every plan a resource of the turn, so each can be read or copied into the sandbox.
    found = Evidence(
        id="ref_1", item_id="8c1f2d3e-0000-4000-8000-00000000000a", chunk_id="c1", title="Plan A", content="…",
        target=CitationTarget(item_id=UUID("8c1f2d3e-0000-4000-8000-00000000000a"), revision_number=1, structure_version="0123456789abcdef", refs=("texts/1",)),
        document=DocumentFacts(mime_type="application/pdf", file_name="a.pdf", collection_title="Course plans", collection_id="col-1"),
    )
    harness = Harness(sandbox)
    harness.turn.add_found_resources([found])
    harness.resources = harness.turn.resources
    harness.resolver.entries = (
        *(
            ListedResource(ResourceRef(id=f"plan-{letter}", name=f"Plan {letter}", mime_type="application/pdf"), "pdf", "Course plans")
            for letter in "AB"
        ),
        ListedResource(
            ResourceRef(id="plan-C", name="Plan C", mime_type="application/pdf"), "quiz", copies=2, made_by_assistant=True
        ),
    )

    assert [(r.id, r.is_collection) for r in harness.turn.resources] == [
        ("8c1f2d3e-0000-4000-8000-00000000000a", False), ("col-1", True),
    ]
    refused = await harness.call(ReadResource(), resource_id="col-1")
    first = await harness.call(FindResources(), within="col-1", order="name", limit=2)
    rest = await harness.call(FindResources(), within="col-1", order="name", offset=3)

    assert refused.error is not None and "find_resources" in refused.error
    assert [place.id for place in harness.resolver.asked[1]] == ["col-1"]

    assert first.content.splitlines()[1:3] == [
        "- Plan A (id plan-A) | pdf | in Course plans", "- Plan B (id plan-B) | pdf | in Course plans",
    ]
    assert first.content.endswith("More: ask again with offset 3.")
    assert rest.content.splitlines()[1:] == [
        "- Plan C (id plan-C) | quiz | uploaded 2 times | made by the assistant",
    ]
    assert {"plan-A", "plan-B", "plan-C"} <= {r.id for r in harness.turn.resources}
    assert {"plan-A", "plan-B", "plan-C"} <= harness.turn.found_resource_ids

@pytest.mark.asyncio
async def test_finding_stays_in_what_the_conversation_covers(sandbox: FakeSandbox) -> None:
    own = ResourceRef(id="mine", name="My files", mime_type=COLLECTION_MIME_TYPE, personal=True)
    course = ResourceRef(id="course", name="Course", mime_type=COLLECTION_MIME_TYPE)
    harness = Harness(sandbox)

    # Without a scope only My files is named, and everything the user can read is covered.
    harness.cover(own)
    await harness.call(FindResources(), name="routing", types=["quiz"], origin="made", order="newest", limit=1)
    query, within = harness.resolver.asked
    assert within == () and (query.name, query.types, query.origin, query.limit) == ("routing", ("quiz",), "made", 1)
    # A scoped conversation looks only there.
    harness.cover(course)
    await harness.call(FindResources(), order="newest")
    assert harness.resolver.asked[1] == (course,)
    # A collection can be named: every one of that name, else those near it are offered.
    folders = tuple(
        ListedResource(ResourceRef(id=f"f{n}", name=name, mime_type=COLLECTION_MIME_TYPE), "collection")
        for n, name in enumerate(("Plans", "Plans 2026"))
    )
    harness.resolver.entries = folders
    await harness.call(FindResources(), within="plans", order="name")
    assert harness.resolver.asked[1] == (folders[0].resource,)
    offered = await harness.call(FindResources(), within="pla", order="name")
    assert "f0" in str(offered.error) and "f0" in {r.id for r in harness.turn.resources}
    harness.resolver.entries = ()
    assert "No collection" in str((await harness.call(FindResources(), within="elsewhere", order="name")).error)
    # A day that is none is said.
    assert "added_from" in str((await harness.call(FindResources(), added_from="last week", order="name")).error)


@pytest.mark.asyncio
async def test_inspect_sandbox_paths_returns_metadata_only(sandbox: FakeSandbox) -> None:
    _write(sandbox, "work/data.csv", "a,b\n1,2\n3,4")
    _write(sandbox, "work/chart.png", _png(40, 20))
    harness = Harness(sandbox)

    text = await harness.call(InspectResource(), resource_id="~/work/data.csv")
    image = await harness.call(InspectResource(), resource_id="~/work/chart.png")
    directory = await harness.call(InspectResource(), resource_id="~/work")
    skill = await harness.call(InspectResource(), resource_id="/skills/xlsx/SKILL.md")
    missing = await harness.call(InspectResource(), resource_id="~/work/none.csv")

    assert '"line_count": 3' in text.content and '"mime_type": "text/csv"' in text.content
    assert '"kind": "file"' in text.content and '"size_bytes": 11' in text.content
    assert "1,2" not in text.content
    assert '"width": 40' in image.content and '"mime_type": "image/png"' in image.content
    assert '"kind": "directory"' in directory.content and '"entries": 2' in directory.content
    assert '"path": "/skills/xlsx/SKILL.md"' in skill.content
    assert missing.metadata["outcome"] == "not_found"
    assert not harness.turn.files.verified_since_write("~/work/data.csv")
    assert all(isinstance(item, InputText) for item in text.model_content)

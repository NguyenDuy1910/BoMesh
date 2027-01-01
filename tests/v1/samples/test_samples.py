"""Samples: what ships is sound, anyone reads it, and a copy is the caller's own content."""

from __future__ import annotations

import asyncio
import re
from functools import cache
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
import pytest_asyncio
import yaml
from sqlalchemy import func, select

from bomesh.connector.processing.highlights import PdfTextLayer, fold
from bomesh.db.models import Artifact, AuditLog, Item, Tenant, User
from bomesh.document_structure import StructureView, decode_json
from bomesh.runtime import AppRuntime
from bomesh.samples import BUILT, Sample, SampleCitation, SampleSource, samples
from bomesh.services.artifacts.artifact_store import current_revision
from bomesh.services.artifacts.quiz import QuizQuestion, answer_stands_out, read_quiz
from bomesh.services.artifacts.report import checks, parse
from harness import ApiClient, Sessions, World

pytestmark = pytest.mark.asyncio

QUIZZES = {sample.id: {"quick": 5, "deep": 10, "exam": 15}[sample.template or ""] for sample in samples() if sample.kind == "QUIZ"}
FEATURED = ["academic-warning", "network-exam", "chatgpt-survey-thesis"]
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"


def cited(sample: Sample) -> list[SampleCitation]:
    return [*sample.citations, *(question.citation for question in sample.questions)]


def by_id(sample_id: str) -> Sample:
    return next(sample for sample in samples() if sample.id == sample_id)


@cache
def pages(source_id: str) -> PdfTextLayer:
    return PdfTextLayer(BUILT / "sources" / f"{source_id}.pdf")


# -- What ships ---------------------------------------------------------------------------------


async def test_every_template_has_a_document_a_quick_start_can_attach(runtime: AppRuntime) -> None:
    offered = {sample.template: sample.mode for sample in samples() if sample.template}
    offered |= {start.template: sample.mode for sample in samples() for start in sample.starts}
    modes = {"QUIZ": "practice", "DRAFT": "report"}
    assert offered == {template.key: modes[template.kind] for template in runtime.artifact_templates()}


async def test_every_subject_can_be_practised_in_every_way() -> None:
    """New chat lists the subjects whose document fits every practice template; a quiz's subject is its own."""
    quizzes = [sample for sample in samples() if sample.kind == "QUIZ"]
    for sample in quizzes:
        assert {sample.template, *(start.template for start in sample.starts)} == {"exam", "quick", "deep"}
    assert len({sample.source.subject["vi"] for sample in quizzes}) == len(quizzes)


async def test_every_document_says_whose_it_is_and_what_allows_sharing_it() -> None:
    for source in {sample.source.id: sample.source for sample in samples()}.values():
        origin = source.origin
        assert origin.title and origin.authors and origin.uri.startswith("https://")
        # Open to reuse and change, commercial use included: no NC, no ND.
        assert origin.license_uri or "không thuộc phạm vi bảo hộ" in origin.license or "public domain" in origin.license.lower()
        assert not {"NC", "ND"} & set(re.split(r"[\s-]", origin.license))
        last_page = pages(source.id).region(source.page_count, (0, 0, 1, 1)).joined
        assert fold(origin.license) in last_page


async def test_the_samples_ship_featured_first() -> None:
    assert [sample.id for sample in samples()][:3] == FEATURED
    assert [sample.featured for sample in samples()] == [True] * 3 + [False] * (len(samples()) - 3)


async def test_the_build_is_the_one_of_the_results() -> None:
    """``built/`` follows ``results/``: run script/build_samples.py after changing either folder."""
    results = BUILT.parent / "results"
    written = {path.stem: yaml.safe_load(path.read_text(encoding="utf-8")) for path in results.glob("*.yaml")}
    assert set(written) == {sample.id for sample in samples()}
    for sample in samples():
        spec = written[sample.id]
        assert (sample.display_name, sample.prompt, sample.source.id) == (
            spec["displayName"], spec["prompt"], spec["source"],
        )  # fmt: skip
        quotes = spec.get("citations") or [question["quote"] for question in spec["questions"]]
        assert [citation.quote for citation in cited(sample)] == quotes
        if sample.kind == "REPORT":
            assert sample.report == (results / f"{sample.id}.md").read_text(encoding="utf-8")


@pytest.mark.parametrize("sample", samples(), ids=lambda sample: sample.id)
async def test_every_quote_is_in_the_source_and_marked_on_its_page(sample: Sample) -> None:
    layer = pages(sample.source.id)
    view = StructureView(decode_json(sample.source.structured_document()))
    assert cited(sample)
    for citation in cited(sample):
        assert all(ref in view for ref in citation.refs)
        marked = ""
        for highlight in citation.highlights:
            assert highlight.page is not None and 1 <= highlight.page <= sample.source.page_count
            assert highlight.boxes
            for box in highlight.boxes:
                assert all(0 <= side <= 1 for side in box)
                assert box[0] < box[2] and box[1] < box[3]
                slack = (box[0] - 0.002, box[1] - 0.002, box[2] + 0.002, box[3] + 0.002)
                marked += layer.region(highlight.page, slack).joined
        assert fold(citation.quote) in marked


@pytest.mark.parametrize("sample_id", QUIZZES)
async def test_a_quiz_keeps_the_rules(sample_id: str) -> None:
    sample = by_id(sample_id)
    assert len(sample.questions) == QUIZZES[sample_id]
    letters = [question.answer for question in sample.questions]
    for question in sample.questions:
        assert len({" ".join(option.split()).casefold() for option in question.options}) == 4
        assert question.answer in range(4)
        assert question.explanation
        assert not answer_stands_out(
            QuizQuestion(question.topic, question.text, question.options, question.answer, "", None)
        )
    # Every letter is right somewhere, and none more than twice its share.
    assert set(letters) == {0, 1, 2, 3}
    assert max(letters.count(letter) for letter in range(4)) <= len(letters) / 2


@pytest.mark.parametrize("sample", [s for s in samples() if s.kind == "REPORT"], ids=lambda sample: sample.id)
async def test_a_report_has_nothing_left_to_fill_in(sample: Sample) -> None:
    assert sample.report is not None
    assert "[CẦN BỔ SUNG" not in sample.report
    report = parse(sample.report)
    assert checks(report) == ()
    assert report.header.references and sample.chapters


async def test_a_sample_names_a_template_people_can_start_from(runtime: AppRuntime) -> None:
    kinds = {"QUIZ": "QUIZ", "REPORT": "DRAFT"}
    offered = {(template.kind, template.key) for template in runtime.artifact_templates()}
    made = {(kinds[sample.kind], sample.template) for sample in samples() if sample.kind != "ANSWER"}
    assert made <= offered


async def test_the_built_files_stay_small() -> None:
    assert sum(path.stat().st_size for path in Path(BUILT).rglob("*") if path.is_file()) < 12 * 1024 * 1024


# -- Public reads (the runtime of these tests is never asked for a session or a row) ----------------


async def test_anyone_lists_samples_with_previews_only(client: ApiClient) -> None:
    response = await client.get("/api/v1/samples")
    assert response.status_code == 200
    listed = response.json()["samples"]
    assert [entry["name"] for entry in listed][:3] == [f"samples/{sample_id}" for sample_id in FEATURED]
    assert not any({"answer", "quiz", "report"} & entry.keys() for entry in listed)
    answer, quiz, report = listed[:3]
    assert answer["preview"]["prompt"] == answer["prompt"]
    assert "[1]" not in answer["preview"]["text"] and "**" not in answer["preview"]["text"]
    assert quiz["preview"]["question"]["question"] == by_id(FEATURED[1]).questions[0].text
    assert quiz["outline"] == {"questionCount": 15, "difficulty": "BALANCED", "timeLimitMinutes": 30}
    assert quiz["source"]["subject"] == {"vi": "Mạng máy tính", "en": "Computer networks"}
    assert quiz["source"]["origin"]["license"] == "CC BY 3.0"
    assert report["outline"]["chapterCount"] == len(report["preview"]["text"].splitlines())


async def test_the_list_is_paged(client: ApiClient) -> None:
    first = (await client.get("/api/v1/samples", params={"pageSize": 15})).json()
    second = (
        await client.get("/api/v1/samples", params={"pageSize": 15, "pageToken": first["nextPageToken"]})
    ).json()
    assert [entry["name"] for entry in [*first["samples"], *second["samples"]]] == [
        f"samples/{sample.id}" for sample in samples()
    ]
    assert "nextPageToken" not in second


@pytest.mark.parametrize("sample", samples(), ids=lambda sample: sample.id)
async def test_anyone_reads_a_sample_and_its_files(client: ApiClient, sample: Sample) -> None:
    message = (await client.get(f"/api/v1/samples/{sample.id}")).json()
    contents = {"ANSWER": "answer", "QUIZ": "quiz", "REPORT": "report"}[sample.kind]
    assert {"answer", "quiz", "report"} & message.keys() == {contents}
    url = f"/api/v1/samples/{sample.id}:readFile"
    source = await client.get(url, params={"file": "SOURCE"})
    assert source.status_code == 200
    assert source.headers["content-type"] == PDF and source.content.startswith(b"%PDF")
    assert "public" in source.headers["cache-control"]
    again = await client.get(url, params={"file": "SOURCE"}, headers={"If-None-Match": source.headers["etag"]})
    assert (again.status_code, again.content) == (304, b"")
    cover = await client.get(url, params={"file": "SOURCE_COVER"})
    assert (cover.status_code, cover.headers["content-type"]) == (200, "image/webp")
    for which, mime_type in (("REPORT_PDF", PDF), ("REPORT_DOCX", DOCX)):
        report = await client.get(url, params={"file": which})
        if sample.kind == "REPORT":
            assert (report.status_code, report.headers["content-type"]) == (200, mime_type)
        else:
            assert (report.status_code, report.json()["error"]["status"]) == (400, "INVALID_ARGUMENT")


async def test_an_unknown_sample_is_not_found(client: ApiClient) -> None:
    assert (await client.get("/api/v1/samples/nothing")).status_code == 404
    assert (await client.get("/api/v1/samples/nothing:readFile", params={"file": "SOURCE"})).status_code == 404


# -- Copies -------------------------------------------------------------------------------------


@pytest_asyncio.fixture
async def workspace(world: World) -> Tenant:
    return await world.make_workspace(await world.make_user())


@pytest_asyncio.fixture
async def member(world: World, workspace: Tenant) -> User:
    return await world.add_member(workspace)


async def copy(api: ApiClient, workspace: Tenant, sample_id: str, *, result: bool = True) -> dict[str, Any]:
    response = await api.post(
        f"/api/v1/workspaces/{workspace.id}:copySample",
        json={"sample": f"samples/{sample_id}", "includeResult": result},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_a_copied_quiz_is_taken_edited_and_opens_its_passages(
    client: ApiClient, workspace: Tenant, member: User
) -> None:
    api = await client.as_(member)
    made = await copy(api, workspace, "circuits-quick")

    item = (await api.get(f"/api/v1/{made['sourceItem']}")).json()
    assert item["document"]["purpose"] == "CONVERSATION_ATTACHMENT"
    assert item["document"]["contentState"] == "AVAILABLE"
    artifact = (await api.get(f"/api/v1/{made['artifact']}")).json()
    assert (artifact["state"], artifact["kind"]) == ("ACTIVE", "QUIZ")
    assert artifact["sourceItems"] == [made["sourceItem"]]
    assert artifact["outline"]["questionCount"] == 5

    sample = by_id("circuits-quick")
    paper = (await api.get(f"/api/v1/{made['artifact']}:readQuizPaper")).json()
    assert [question["text"] for question in paper["questions"]] == [q.text for q in sample.questions]
    answers = [
        {"question": number, "choice": "ABCD"[question.answer]}
        for number, question in enumerate(sample.questions, start=1)
    ]
    graded = await api.post(
        f"/api/v1/{made['artifact']}:gradeQuiz", json={"revision": paper["revision"], "answers": answers}
    )
    grades = graded.json()["grades"]
    assert all(grade["correct"] for grade in grades)
    source_id = made["sourceItem"].rsplit("/", 1)[1]
    assert all(grade["source"]["uri"].startswith(f"/doc/{source_id}?rev=1&ver=") for grade in grades)

    # Nothing was parsed for it: the copy carries the Structured Document its citations point into.
    content = (await api.get(f"/api/v1/{made['sourceItem']}/content")).json()
    assert content["structureVersion"] == sample.source.structure.fingerprint

    revision = (await api.get(f"/api/v1/{made['artifact']}/revisions/1")).json()["snapshot"]["text"]
    edited = revision.replace(sample.questions[0].text, "KVL thể hiện định luật bảo toàn nào?")
    assert edited != revision and read_quiz(edited) is not None
    committed = await api.post(
        f"/api/v1/{made['artifact']}:commit", json={"text": edited, "etag": artifact["etag"]}
    )
    assert committed.status_code == 200, committed.text
    # The edited quiz is still their copy of the sample.
    assert await copy(api, workspace, "circuits-quick") == made


async def test_asking_again_returns_the_live_copies(
    client: ApiClient, workspace: Tenant, member: User, sessions: Sessions
) -> None:
    api = await client.as_(member)
    source = await copy(api, workspace, "database-deep", result=False)
    assert "artifact" not in source
    first = await copy(api, workspace, "database-deep")
    assert first["sourceItem"] == source["sourceItem"]
    assert await copy(api, workspace, "database-deep") == first
    # Another sample of the same document rests on the same copy of it.
    assert await copy(api, workspace, "third-normal-form") == source

    assert (await api.delete(f"/api/v1/{first['artifact']}")).status_code == 200
    renewed = await copy(api, workspace, "database-deep")
    assert renewed["sourceItem"] == first["sourceItem"] and renewed["artifact"] != first["artifact"]
    assert (await api.delete(f"/api/v1/{first['sourceItem']}")).status_code == 200
    anew = await copy(api, workspace, "database-deep")
    assert anew["sourceItem"] != first["sourceItem"]
    # The quiz resting on the deleted document can no longer be read, so it is no copy to return.
    assert anew["artifact"] != renewed["artifact"]

    async with sessions() as session:
        events = await session.scalar(
            select(func.count()).select_from(AuditLog).where(AuditLog.action == "CopySample")
        )
    assert events == 5  # 2 documents, 3 artifacts; a copy returned again changes nothing


async def test_copying_twice_at_once_makes_one_copy(
    client: ApiClient, workspace: Tenant, member: User, sessions: Sessions
) -> None:
    api = await client.as_(member)
    made = await asyncio.gather(*(copy(api, workspace, "glostars-internship-report") for _ in range(3)))
    assert made[0] == made[1] == made[2]
    async with sessions() as session:
        assert await session.scalar(select(func.count()).select_from(Artifact)) == 1


async def test_a_copied_report_is_the_sample_with_its_sources_open(
    client: ApiClient, workspace: Tenant, member: User
) -> None:
    api = await client.as_(member)
    made = await copy(api, workspace, "labour-contract-report")
    artifact = (await api.get(f"/api/v1/{made['artifact']}")).json()
    assert (artifact["kind"], artifact["state"]) == ("DRAFT", "ACTIVE")
    text = (await api.get(f"/api/v1/{made['artifact']}/revisions/1")).json()["snapshot"]["text"]
    report = parse(text)
    assert checks(report) == ()
    source_id = made["sourceItem"].rsplit("/", 1)[1]
    assert {reference.source for reference in report.header.references.values()} == {f"/doc/{source_id}"}
    assert report.body == parse(by_id("labour-contract-report").report or "").body


async def test_an_answer_has_no_result_to_copy(client: ApiClient, workspace: Tenant, member: User) -> None:
    made = await copy(await client.as_(member), workspace, "academic-warning")
    assert set(made) == {"sourceItem"}


async def test_a_copy_is_its_owner_s_alone(
    client: ApiClient, world: World, workspace: Tenant, member: User, sessions: Sessions
) -> None:
    made = await copy(await client.as_(member), workspace, "circuits-quick")
    other = await client.as_(await world.add_member(workspace))
    assert (await other.get(f"/api/v1/{made['sourceItem']}")).status_code == 403
    assert (await other.get(f"/api/v1/{made['artifact']}")).status_code == 404
    theirs = await copy(other, workspace, "circuits-quick")
    assert theirs["sourceItem"] != made["sourceItem"] and theirs["artifact"] != made["artifact"]
    async with sessions() as session:
        item = await session.get(Item, UUID(made["artifact"].rsplit("/", 1)[1]))
        assert item is not None and item.owner_user_id == member.id


async def test_a_copy_needs_a_member_and_a_known_sample(
    client: ApiClient, world: World, workspace: Tenant, member: User
) -> None:
    url = f"/api/v1/workspaces/{workspace.id}:copySample"
    assert (await client.post(url, json={"sample": "samples/circuits-quick"})).status_code == 401
    outsider = await client.as_(await world.make_user())
    assert (await outsider.post(url, json={"sample": "samples/circuits-quick"})).status_code == 403
    api = await client.as_(member)
    assert (await api.post(url, json={"sample": "samples/nothing"})).status_code == 404
    assert (await api.post(url, json={"sample": "circuits-quick"})).status_code == 400


async def test_the_copy_is_read_whole_without_processing(
    client: ApiClient, workspace: Tenant, member: User, runtime: AppRuntime, sessions: Sessions
) -> None:
    """What create_quiz and read_resource read: the shipped Structured Document, cut as processing cuts it."""
    made = await copy(await client.as_(member), workspace, "economics-exam", result=False)
    async with sessions() as session:
        item = await session.get(Item, UUID(made["sourceItem"].rsplit("/", 1)[1]))
        assert item is not None
        revision = await current_revision(session, item.id)
    assert revision is not None
    read = await runtime.ingestion_service().revision_chunks(item, revision, convert=False)
    source: SampleSource = by_id("economics-exam").source
    assert read.structure.ref.fingerprint == source.structure.fingerprint
    assert "revenue is maximized at the point where elasticity is unit elastic" in " ".join(chunk.chunk_text for chunk in read.chunks)
    assert all(chunk.highlights for chunk in read.chunks)

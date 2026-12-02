"""The bulk ingestion script's pure parts: profile, scan, dedupe, pre-filter, mapping,
cohorting and the ledger's resume rules (no database, no models)."""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from uuid import uuid4

import pytest

from script.ingestion_prod.corpus import (
    DUPLICATE,
    EXCLUDED,
    IMPORT,
    UNREADABLE_PDF,
    Cached,
    CorpusFile,
    PlannedFile,
    Rules,
    display_name,
    exclusion,
    fill_hashes,
    held,
    plan_files,
    scan_tree,
    target_folder,
)
from script.ingestion_prod.ledger import (
    ANALYZED,
    DROPPED,
    FAILED,
    IMPORT_FAILED,
    IMPORTED,
    NOT_SELECTED,
    PLANNED,
    QUEUED,
    Assessment,
    Ledger,
    LedgerError,
    Outcome,
)
from script.ingestion_prod.processing import cohort_request_id, next_cohort_size
from script.ingestion_prod.profile import (
    PACKAGE_ROOT,
    ProfileError,
    load_profile,
    parse_profile,
)
from script.ingestion_prod.records import RecordRow
from script.llm_profile import load_llm_profile

RULES = Rules(
    max_upload_bytes=100,
    max_processing_bytes=50,
    max_pdf_pages=10,
    archive_exts=frozenset({".zip", ".rar", ".7z"}),
    processable=lambda name: Path(name).suffix.lower() in {".pdf", ".doc", ".md"},
)
UTEX = load_profile("utex")
COLLECTIONS = PACKAGE_ROOT.parents[0] / "seed_fixtures" / "hcmute" / "collections.json"


def profile(**overrides: object) -> object:
    data: dict[str, object] = {
        "workspace": {"code": "w", "member": "curator", "collection": "Library"},
        "corpus": {"root": "/tmp/corpus"},
        "mapping": {"rules": [{"folder": "{dir}"}]},
    }
    data.update(overrides)
    return parse_profile("test", Path("/tmp/profile"), data)


def file(path: str, size: int = 10, **facts: object) -> CorpusFile:
    return CorpusFile(path=path, size=size, **facts)  # type: ignore[arg-type]


# --------------------------------------------------------------------------- profile


def test_the_ftu_profile_refuses_to_run_until_its_corpus_root_is_set() -> None:
    ftu = load_profile("ftu")
    assert ftu.corpus_root is None
    with pytest.raises(ProfileError, match="SET-ME"):
        ftu.require_corpus()


def test_a_profile_may_set_worker_capacity_but_never_models_or_resources() -> None:
    assert profile(environment={"BOMESH_INGESTION_MAX_CONCURRENT_DOCUMENTS": 8}).environment == {  # type: ignore[attr-defined]
        "BOMESH_INGESTION_MAX_CONCURRENT_DOCUMENTS": "8"
    }
    for name in ("EMBEDDING_MODEL", "DATABASE_URL", "BOMESH_INGESTION_RUN_LANE"):
        with pytest.raises(ProfileError):
            profile(environment={name: "x"})
    with pytest.raises(ProfileError, match="cohort_size"):
        profile(processing={"cohort_size": 1001})


def test_every_folder_the_utex_mapping_names_exists_in_the_hcmute_collection_tree() -> None:
    tree = json.loads(COLLECTIONS.read_text(encoding="utf-8"))
    paths: set[str] = {""}

    def walk(folders: list[dict[str, object]], prefix: str) -> None:
        for folder in folders:
            path = f"{prefix}/{folder['name']}" if prefix else str(folder["name"])
            paths.add(path)
            walk(folder.get("folders", []), path)  # type: ignore[arg-type]

    walk(tree["folders"], "")
    assert set(UTEX.target_folders()) <= paths


# --------------------------------------------------------------------------- mapping


@pytest.mark.parametrize(
    ("path", "kind", "title", "folder"),
    [
        ("web/fit.hcmute.edu.vn/x/de.pdf", "de_thi", None, "Khoa Công nghệ Thông tin/Đề thi & đáp án"),
        ("web/fme.hcmute.edu.vn/x/slide.pptx", "giao_trinh_bai_giang", None, "Khoa Cơ khí Chế tạo máy/Bài giảng & slide"),
        ("web/fme.hcmute.edu.vn/x/book.pdf", "giao_trinh_bai_giang", None, "Khoa Cơ khí Chế tạo máy/Giáo trình & tài liệu tham khảo"),
        ("web/ite.hcmute.edu.vn/_drive/list.xlsx", "khac", None, "Viện Sư phạm Kỹ thuật"),
        ("web/civiltech.hcmute.edu.vn/a/lv.pdf", "luan_van", None, "Khoa Xây dựng/Đồ án, khóa luận & luận văn"),
        ("web/aao.hcmute.edu.vn/a/tb.pdf", "ke_hoach_thong_bao", None, "Văn bản & quy định của Trường/Đào tạo"),
        ("web/www.hcmute.edu.vn/a/de-an-tuyen-sinh-2025.pdf", "khac", None, "Văn bản & quy định của Trường/Tuyển sinh"),
        ("web/www.hcmute.edu.vn/a/ctdt.pdf", "chuong_trinh_dao_tao", None, "Văn bản & quy định của Trường/Đào tạo"),
        ("web/www.hcmute.edu.vn/a/x.pdf", "bieu_mau", None, "Văn bản & quy định của Trường"),
        ("web/lib.hcmute.edu.vn/a/x.pdf", "khac", None, "Văn bản & quy định của Trường/Hạ tầng số, thông tin & thư viện"),
    ],
)
def test_the_utex_mapping_follows_site_kind_and_keywords(
    path: str, kind: str, title: str | None, folder: str
) -> None:
    assert target_folder(file(path, kind=kind, title=title), UTEX.mapping) == folder


def test_dir_rules_mirror_the_corpus_tree_and_a_root_file_goes_to_the_collection() -> None:
    mapping = profile().mapping  # type: ignore[attr-defined]
    assert target_folder(file("Handbook/Policies/leave.md"), mapping) == "Handbook/Policies"
    assert target_folder(file("readme.md"), mapping) == ""
    assert target_folder(file("a.md"), profile(mapping={"rules": [{"folder": "X", "exts": ".pdf"}]}).mapping) is None  # type: ignore[attr-defined]


def test_display_names_drop_upload_ids() -> None:
    name = "web/www.x/4f4c2de2-d794-4537-b64d-3bfa7e541034_cvdi-617-Bieu-mau-19.pdf"
    assert display_name(file(name), UTEX.display_name_strip) == "cvdi-617-Bieu-mau-19"
    assert display_name(file("a/b/Quy chế.docx"), None) == "Quy chế"


# --------------------------------------------------------------------------- pre-filter


@pytest.mark.parametrize(
    ("name", "size", "pages", "exists", "reason"),
    [
        ("a.pdf", 10, 3, True, None),
        ("a.DOC", 50, None, True, None),
        ("a.rar", 90, None, True, None),  # archives: only the upload limit
        ("a.md", 0, None, True, "empty file"),
        ("a.png", 10, None, True, "unsupported format (.png)"),
        ("a", 10, None, True, "unsupported format (none)"),
        ("a.rar", 101, None, True, "over the upload limit (0 MiB)"),
        ("a.pdf", 60, None, True, "over the processing limit (0 MiB)"),
        ("a.pdf", 10, 11, True, "over the page limit (11 pages)"),
        ("a.pdf", 10, UNREADABLE_PDF, True, "unreadable PDF (password-protected or damaged)"),
        ("a.pdf", 10, None, False, "missing on disk"),
    ],
)
def test_certain_failures_are_left_out_before_upload(
    name: str, size: int, pages: int | None, exists: bool, reason: str | None
) -> None:
    assert exclusion(file(name, size, exists=exists), RULES, pages) == reason


def test_likely_personal_data_is_held_back_except_course_outlines() -> None:
    rules = UTEX.exclusions
    assert held(file("web/x/Ho so (File responses)/a.pdf"), rules) == "form upload (File responses)"
    assert held(file("web/x/Ho so (File responses)/de-cuong.pdf"), rules) is None
    assert held(file("web/x/CCCD Nguyen Van A.pdf"), rules) == "personal document"
    assert held(file("web/x/bai-tap-21142340.pdf"), rules) == "student number in file name"
    assert held(file("web/x/thong-bao-20240315.pdf"), rules) is None  # a date
    assert held(file("web/x/ke-hoach-20252026.pdf"), rules) is None  # a school year


# --------------------------------------------------------------------------- scan and dedupe


def test_dedupe_keeps_the_first_path_of_a_content_or_an_inode() -> None:
    files = [
        file("a/one.md", sha256="s1", inode="1:1"),
        file("b/two.md", sha256="s1", inode="1:2"),  # same content
        file("c/link.md", sha256="s3", inode="1:1"),  # hard link of one.md
        file("d/new.md", sha256="s4", inode="1:4"),
    ]
    planned = plan_files(files, RULES, profile())  # type: ignore[arg-type]
    assert [(entry.verdict, entry.reason, entry.folder) for entry in planned] == [
        (IMPORT, None, "a"),
        (DUPLICATE, "a/one.md", None),
        (DUPLICATE, "a/one.md", None),
        (IMPORT, None, "d"),
    ]
    assert [entry.position for entry in planned] == [0, 1, 2, 3]


def test_a_file_no_rule_maps_is_left_out() -> None:
    narrow = profile(mapping={"rules": [{"folder": "Pdfs", "exts": [".pdf"]}]})
    (entry,) = plan_files([file("x.md", sha256="s")], RULES, narrow)  # type: ignore[arg-type]
    assert (entry.verdict, entry.reason) == (EXCLUDED, "no target folder")


def test_scanning_a_tree_hashes_once_per_inode_and_reuses_the_cache(tmp_path: Path) -> None:
    (tmp_path / "a").mkdir()
    (tmp_path / "a" / "one.md").write_text("hello")
    os.link(tmp_path / "a" / "one.md", tmp_path / "a" / "link.md")
    (tmp_path / "b.md").write_text("world")
    (tmp_path / ".hidden").write_text("x")
    files = scan_tree(tmp_path)
    assert [f.path for f in files] == ["b.md", "a/link.md", "a/one.md"]  # hidden files skipped
    hashed = {f.path: f for f in fill_hashes(tmp_path, files, {})}
    assert hashed["a/one.md"].sha256 == hashed["a/link.md"].sha256
    b = hashed["b.md"]
    cached = {"b.md": Cached(b.size, b.mtime_ns, "from-cache", None)}
    again = {f.path: f for f in fill_hashes(tmp_path, files, cached)}
    assert again["b.md"].sha256 == "from-cache"


def test_a_record_hash_is_trusted_only_while_the_size_matches(tmp_path: Path) -> None:
    from script.ingestion_prod.profile import ImportSettings
    from script.ingestion_prod.records import scan_records

    (tmp_path / "records").mkdir()
    (tmp_path / "web").mkdir()
    (tmp_path / "web" / "a.pdf").write_bytes(b"12345")
    (tmp_path / "web" / "b.pdf").write_bytes(b"12345")
    lines = [
        {"id": "web:a", "kind": "file", "normalized": {"title": "A", "document_type": "de_thi"},
         "files": [{"path": "web/a.pdf", "sha256": "good", "bytes": 5, "url": "u"}]},
        {"id": "web:b", "kind": "file", "files": [{"path": "web/b.pdf", "sha256": "stale", "bytes": 4}]},
        {"id": "web:gone", "kind": "file", "files": [{"path": "web/gone.pdf", "sha256": "x", "bytes": 3}]},
        {"id": "web:card", "kind": "record", "normalized": {"title": "Card"}},
        {"id": "web:held", "kind": "file", "excluded": {"reason": "personal document"}},
    ]
    (tmp_path / "records" / "web.jsonl").write_text("\n".join(json.dumps(line) for line in lines) + "\n")
    scanned = list(scan_records(tmp_path, ["web"], ImportSettings(), {}, write=False))
    files = {f.path: f for _row, found in scanned for f in found}
    assert (files["web/a.pdf"].sha256, files["web/a.pdf"].kind, files["web/a.pdf"].title) == ("good", "de_thi", "A")
    assert files["web/b.pdf"].sha256 is None
    assert not files["web/gone.pdf"].exists
    assert files["ingest/generated/web/card.md"].generated
    assert [row.excluded for row, _found in scanned][-1] == "personal document"


def test_plan_apply_stores_the_records_with_their_verdicts_settled(tmp_path: Path) -> None:
    from script.ingestion_prod.__main__ import plan_corpus
    from script.ingestion_prod.console import Console

    (tmp_path / "records").mkdir()
    (tmp_path / "web").mkdir()
    (tmp_path / "web" / "a.md").write_bytes(b"# A\n\nalpha\n")
    (tmp_path / "web" / "copy.md").write_bytes(b"# A\n\nalpha\n")
    lines = [
        {"id": "web:a", "kind": "file", "files": [{"path": "web/a.md", "bytes": 11, "url": "u"}]},
        {"id": "web:copy", "kind": "file", "files": [{"path": "web/copy.md", "bytes": 11, "url": "v"}]},
    ]
    (tmp_path / "records" / "web.jsonl").write_text("\n".join(json.dumps(line) for line in lines) + "\n")
    plan_profile = profile(corpus={"root": str(tmp_path), "layout": "records"})
    assert plan_corpus(plan_profile, Console(), apply=True, threads=1) == 0  # type: ignore[arg-type]
    ledger = Ledger.open(plan_profile.ledger_path, workspace="w")  # type: ignore[attr-defined]
    verdicts = {row["id"]: row["verdict"] for row in ledger.query("SELECT id, verdict FROM records")}
    assert verdicts == {"web:a": "import", "web:copy": "duplicate"}
    assert [doc.path for doc in ledger.documents((PLANNED,))] == ["web/a.md"]


# --------------------------------------------------------------------------- cohorts


@pytest.mark.parametrize(
    ("in_flight", "pending", "more", "size"),
    [
        (0, 5000, False, 300),  # bounded by max_in_flight
        (250, 5000, False, 50),  # tops the queue up
        (300, 5000, False, 0),
        (0, 10, True, 10),  # nothing runs: start with what is imported
        (280, 5000, True, 0),  # the import still feeds: wait for a quarter of the room
        (200, 5000, True, 100),
        (0, 0, False, 0),
    ],
)
def test_cohorts_keep_queued_and_running_documents_bounded(
    in_flight: int, pending: int, more: bool, size: int
) -> None:
    assert (
        next_cohort_size(
            in_flight=in_flight, pending=pending, cohort_size=1000, max_in_flight=300, more_coming=more
        )
        == size
    )


def test_a_cohort_never_exceeds_the_run_selection_limit() -> None:
    assert next_cohort_size(in_flight=0, pending=9000, cohort_size=1000, max_in_flight=5000, more_coming=False) == 1000


# --------------------------------------------------------------------------- ledger


def planned(path: str, sha: str, folder: str | None = "F", verdict: str = IMPORT, position: int = 0) -> PlannedFile:
    return PlannedFile(
        file("x/" + path, sha256=sha, inode=None),
        verdict,
        None if verdict == IMPORT else "excluded",
        folder if verdict == IMPORT else None,
        path,
        None,
        position,
    )


def test_a_ledger_belongs_to_one_workspace(tmp_path: Path) -> None:
    Ledger.open(tmp_path / "state.sqlite", workspace="a").close()
    with pytest.raises(LedgerError):
        Ledger.open(tmp_path / "state.sqlite", workspace="b")


def test_reapplying_a_plan_updates_what_is_not_imported_and_never_moves_what_is(tmp_path: Path) -> None:
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    changes = ledger.apply_plan([planned("a.md", "a"), planned("b.md", "b", position=1), planned("c.md", "c", position=2)])
    assert changes.added == 3
    ledger.mark_imported("a", "item-a")
    ledger.mark_import_failed("b", "boom")
    changes = ledger.apply_plan(
        [planned("a.md", "a", folder="G"), planned("b.md", "b", folder="G"), planned("c.md", "c", verdict=EXCLUDED)]
    )
    assert (changes.added, changes.updated, changes.dropped) == (0, 1, 1)
    assert changes.moved_after_import == (("x/a.md", "F", "G"),)
    states = {doc.sha256: (doc.state, doc.folder) for doc in ledger.documents()}
    assert states == {"a": (IMPORTED, "F"), "b": (IMPORT_FAILED, "G"), "c": (DROPPED, "F")}
    # Planned again later: a dropped document comes back.
    ledger.apply_plan([planned("c.md", "c")])
    assert ledger.documents((PLANNED,))[0].sha256 == "c"
    assert ledger.cache()["x/c.md"].sha256 == "c"


def test_outcomes_resume_and_settle_each_document_of_a_cohort(tmp_path: Path) -> None:
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    ledger.apply_plan([planned(f"{n}.md", n, position=i) for i, n in enumerate("abcde")])
    for sha in "abcde":
        ledger.mark_imported(sha, f"i-{sha}")
    assert ledger.record_run("run-1", ["i-a", "i-b", "i-c", "i-d", "i-e"]) == 1
    assert ledger.count(QUEUED) == 5 and ledger.open_runs() == ["run-1"]

    # Still running: only finished tasks settle; a restarted script reads the same.
    ledger.record_outcomes("run-1", {"i-a": Outcome("succeeded"), "i-b": Outcome("running")}, run_status="running", finished=False)
    reopened = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    assert {d.sha256: d.state for d in reopened.documents()} == {"a": ANALYZED, "b": QUEUED, "c": QUEUED, "d": QUEUED, "e": QUEUED}
    assert reopened.open_runs() == ["run-1"]

    # The run ends: a failure keeps its class, a cancelled or never-started task is taken again,
    # a document the run did not select is reported.
    reopened.record_outcomes(
        "run-1",
        {
            "i-b": Outcome("failed", "timeout", "deadline"),
            "i-c": Outcome("cancelled"),
            "i-d": Outcome("queued"),
        },
        run_status="cancelled",
        finished=True,
    )
    states = {d.sha256: (d.state, d.error_class, d.run_id) for d in reopened.documents()}
    assert states == {
        "a": (ANALYZED, None, "run-1"),
        "b": (FAILED, "timeout", "run-1"),
        "c": (IMPORTED, None, None),
        "d": (IMPORTED, None, None),
        "e": (NOT_SELECTED, None, "run-1"),
    }
    assert reopened.open_runs() == []

    assert reopened.requeue(["parse_error"]) == 0
    assert reopened.requeue(["timeout"]) == 1
    assert reopened.count(IMPORTED) == 3


def test_a_task_its_dead_worker_left_is_taken_again_not_failed(tmp_path: Path) -> None:
    """A hard kill fails the dead worker's running tasks as ``interrupted``: the next
    cohort retakes those documents instead of leaving them to ``retry``."""
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    ledger.apply_plan([planned("a.md", "a"), planned("b.md", "b", position=1)])
    ledger.mark_imported("a", "i-a")
    ledger.mark_imported("b", "i-b")
    ledger.record_run("run-1", ["i-a", "i-b"])
    ledger.record_outcomes(
        "run-1",
        {"i-a": Outcome("failed", "interrupted", "worker stopped"), "i-b": Outcome("failed", "parse_error", "bad")},
        run_status="running",
        finished=False,
    )
    states = {d.sha256: (d.state, d.run_id) for d in ledger.documents()}
    assert states == {"a": (IMPORTED, None), "b": (FAILED, "run-1")}


def test_adopting_and_replanning_follow_the_database(tmp_path: Path) -> None:
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    ledger.apply_plan([planned("a.md", "a"), planned("b.md", "b", position=1), planned("c.md", "c", position=2)])
    for sha in "abc":
        ledger.mark_imported(sha, f"i-{sha}")
    # An unrecorded run (killed between creating it and the ledger write) holds a and c.
    ledger.adopt("i-a", "run-x")
    ledger.adopt("i-c", "run-x")
    ledger.replan("b")
    docs = {d.sha256: d for d in ledger.documents()}
    assert (docs["a"].state, docs["a"].run_id) == (QUEUED, "run-x")
    assert (docs["c"].state, docs["c"].run_id) == (QUEUED, "run-x")
    assert ledger.open_runs() == ["run-x"]
    assert [(row["run_id"], row["cohort"], row["item_count"]) for row in ledger.runs()] == [("run-x", 1, 2)]
    assert (docs["b"].state, docs["b"].item_id) == (PLANNED, None)


def record_row(record_id: str, position: int = 0) -> RecordRow:
    return RecordRow(record_id, "web", "file", f"d-{record_id}", record_id, None, None, (), 1.0, "{}", position)


def test_a_plan_is_applied_whole_or_not_at_all(tmp_path: Path) -> None:
    """Records, files, documents and record verdicts land in one transaction: a plan
    killed while it is written leaves the previous plan, never pending verdicts."""
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    ledger.apply_plan(
        [planned("a.md", "a")], records=[record_row("web:a")], verdicts={"web:a": ("import", None)}
    )
    assert [tuple(row) for row in ledger.query("SELECT id, verdict FROM records")] == [("web:a", "import")]

    def killed() -> Iterator[RecordRow]:
        yield record_row("web:b")
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        ledger.apply_plan([planned("b.md", "b")], records=killed(), verdicts={"web:b": ("import", None)})
    assert [tuple(row) for row in ledger.query("SELECT id, verdict FROM records")] == [("web:a", "import")]
    assert [doc.sha256 for doc in ledger.documents()] == ["a"]
    assert list(ledger.cache()) == ["x/a.md"]


def test_a_cohort_created_again_replays_its_run_and_a_new_cohort_never_does() -> None:
    workspace = uuid4()
    items = [uuid4() for _ in range(3)]
    first = cohort_request_id(workspace, 4, items)
    assert cohort_request_id(workspace, 4, list(reversed(items))) == first
    # The same documents in a later cohort (retried failures) are a new run.
    assert cohort_request_id(workspace, 5, items) != first
    assert cohort_request_id(workspace, 4, items[:2]) != first


def test_publication_is_marked_once_per_document(tmp_path: Path) -> None:
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    ledger.apply_plan([planned("a.md", "a"), planned("b.md", "b", position=1)])
    ledger.mark_imported("a", "i-a")
    ledger.mark_imported("b", "i-b")
    ledger.mark_published("i-a")
    stamp = ledger.documents()[0].published_at
    ledger.mark_published("i-a")
    assert [doc.published_at for doc in ledger.documents()] == [stamp, None]
    # Releasing a held document keeps the first publication time and records the note.
    ledger.mark_published("i-a", note="đã kiểm tra")
    assert [(doc.published_at, doc.acknowledged_note) for doc in ledger.documents()] == [
        (stamp, "đã kiểm tra"),
        (None, None),
    ]


def test_a_schema_2_ledger_is_upgraded_in_place(tmp_path: Path) -> None:
    path = tmp_path / "state.sqlite"
    ledger = Ledger.open(path, workspace="w")
    ledger.apply_plan([planned("a.md", "a")])
    ledger.mark_imported("a", "i-a")
    for column in ("verdict", "assessment_value", "flags", "reasons", "duplicates", "assessed_at", "acknowledged_note"):
        ledger.query(f"ALTER TABLE documents DROP COLUMN {column}")
    ledger.query("UPDATE documents SET state = 'processed'")
    ledger.set_meta("schema_version", "2")
    ledger.close()
    upgraded = Ledger.open(path, workspace="w")
    assert upgraded.meta("schema_version") == "3"
    (doc,) = upgraded.documents()
    assert (doc.state, doc.verdict, doc.flags) == (ANALYZED, None, ())
    assert upgraded.unassessed() == ["i-a"]
    upgraded.set_meta("schema_version", "1")
    upgraded.close()
    with pytest.raises(LedgerError):
        Ledger.open(path, workspace="w")


def test_analyzed_documents_carry_their_assessment_until_analyzed_again(tmp_path: Path) -> None:
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    ledger.apply_plan([planned("a.md", "a"), planned("b.md", "b", position=1)])
    ledger.mark_imported("a", "i-a")
    ledger.mark_imported("b", "i-b")
    ledger.record_run("run-1", ["i-a", "i-b"])
    assert ledger.unassessed() == []  # queued documents have nothing to copy yet
    ledger.record_outcomes(
        "run-1", {"i-a": Outcome("succeeded"), "i-b": Outcome("succeeded")}, run_status="succeeded", finished=True
    )
    assert ledger.unassessed() == ["i-a", "i-b"]
    flagged = Assessment("review", "low", ("personal_data", "duplicate"), ("Danh sách điểm sinh viên",), ("i-x",))
    ledger.record_assessments({"i-a": flagged, "i-b": None})
    assert ledger.unassessed() == []
    docs = {doc.item_id: doc for doc in ledger.documents()}
    assert (docs["i-a"].verdict, docs["i-a"].assessment_value, docs["i-a"].flags) == (
        "review",
        "low",
        ("personal_data", "duplicate"),
    )
    assert (docs["i-a"].reasons, docs["i-a"].duplicates) == (("Danh sách điểm sinh viên",), ("i-x",))
    assert (docs["i-b"].verdict, docs["i-b"].flags) == (None, ())
    assert ledger.group_counts("verdict", where="state = 'analyzed'") == [(None, 1), ("review", 1)]
    # Retried in a new cohort: its assessment is copied again once the run settles it.
    ledger.record_run("run-2", ["i-a"])
    ledger.record_outcomes("run-2", {"i-a": Outcome("succeeded")}, run_status="succeeded", finished=True)
    assert ledger.unassessed() == ["i-a"]


def test_index_outcomes_of_published_documents_feed_retry(tmp_path: Path) -> None:
    """An index run's failed task makes the document ``failed`` (retry + process index it
    again); an interrupted one stays ``analyzed`` (the next publish runs it again), as do
    successes and documents the script did not publish."""
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    ledger.apply_plan([planned(f"{n}.md", n, position=i) for i, n in enumerate("abcd")])
    for sha in "abcd":
        ledger.mark_imported(sha, f"i-{sha}")
    ledger.record_run("run-1", ["i-a", "i-b", "i-c", "i-d"])
    ledger.record_outcomes(
        "run-1", {f"i-{sha}": Outcome("succeeded") for sha in "abcd"}, run_status="succeeded", finished=True
    )
    for sha in "abc":
        ledger.mark_published(f"i-{sha}")
    failed = ledger.record_index_outcomes(
        {
            "i-a": Outcome("succeeded"),
            "i-b": Outcome("failed", "provider_unavailable", "503"),
            "i-c": Outcome("failed", "interrupted", "worker stopped"),
            "i-d": Outcome("failed", "timeout", "not published by the script"),
            "i-member": Outcome("failed", "parse_error"),
        }
    )
    assert failed == 1
    states = {doc.item_id: (doc.state, doc.error_class) for doc in ledger.documents()}
    assert states == {
        "i-a": (ANALYZED, None),
        "i-b": (FAILED, "provider_unavailable"),
        "i-c": (ANALYZED, None),
        "i-d": (ANALYZED, None),
    }
    assert ledger.requeue(["provider_unavailable"]) == 1 and ledger.count(IMPORTED) == 1


@pytest.mark.asyncio
async def test_a_stale_qdrant_threshold_is_restored_only_while_the_bulk_lane_is_free(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from script.ingestion_prod import qdrant

    applied: list[int] = []
    free = [False]

    class Lane:
        def __init__(self, config: object) -> None:
            pass

        async def acquire(self) -> bool:
            return free[0]

        async def release(self) -> None:
            pass

    async def set_threshold(config: object, threshold: int) -> None:
        applied.append(threshold)

    monkeypatch.setattr(qdrant, "BulkLaneLock", Lane)
    monkeypatch.setattr(qdrant, "set_indexing_threshold", set_threshold)
    ledger = Ledger.open(tmp_path / "state.sqlite", workspace="w")
    assert await qdrant.restore_stale_threshold(object(), ledger) is None  # nothing left at 0
    ledger.set_meta(qdrant.RESTORE_KEY, "20000")
    # A running --qdrant-bulk command holds the lane: it owns the threshold.
    assert await qdrant.restore_stale_threshold(object(), ledger) is None
    assert applied == [] and ledger.meta(qdrant.RESTORE_KEY) == "20000"
    free[0] = True
    assert await qdrant.restore_stale_threshold(object(), ledger) == 20000
    assert applied == [20000] and ledger.meta(qdrant.RESTORE_KEY) is None


# --------------------------------------------------------------------------- review and publish options


def review_row(title: str, verdict: str | None, *, flags: tuple[str, ...] = (), **facts: object) -> object:
    from script.ingestion_prod.review import ReviewRow

    values: dict[str, object] = {
        "item_id": uuid4(),
        "record_id": f"web:{title}",
        "title": title,
        "folder": "Khoa CNTT",
        "published": False,
        "index_status": "analyzed",
        "assessment": Assessment(verdict, flags=flags) if verdict else None,
        "acknowledged": False,
        "flagged": verdict in ("review", "reject"),
    }
    values.update(facts)
    return ReviewRow(**values)  # type: ignore[arg-type]


def test_the_review_counts_verdicts_flags_reasons_and_index_states() -> None:
    from script.ingestion_prod.review import render_review, summarize

    rows = [
        review_row("a", "ok"),
        review_row("b", "review", flags=("personal_data",)),
        review_row("c", "reject", flags=("junk", "test_content")),
        review_row("d", None, index_status="pending"),
        review_row("e", "review", flags=("personal_data",), published=True, index_status="held"),
        review_row("f", "review", flags=("duplicate",), published=True, index_status="ready", acknowledged=True, flagged=False),
    ]
    rows[1] = replace(rows[1], assessment=Assessment("review", flags=("personal_data",), reasons=("Danh sách điểm",)))  # type: ignore[type-var]
    summary = summarize(rows)  # type: ignore[arg-type]
    assert summary.verdicts == {"ok": 1, "review": 3, "reject": 1, "not assessed": 1}
    assert summary.flags == {"personal_data": 2, "junk": 1, "test_content": 1, "duplicate": 1}
    assert summary.reasons == {"Danh sách điểm": 1}
    assert summary.index == {"analyzed": 3, "pending": 1, "held": 1, "ready": 1}
    assert (summary.flagged_unpublished, summary.held, summary.acknowledged) == (2, 1, 1)
    text = "\n".join(render_review(summary, markdown=False))
    assert "personal_data  2" in text and "Danh sách điểm (1)" in text
    assert "flagged, unpublished (publish skips them without --include-flagged): 2" in text
    assert "| verdict | documents |" in render_review(summary, markdown=True)


def test_the_review_sheet_lists_every_document_with_its_link(tmp_path: Path) -> None:
    import csv
    from datetime import datetime

    from script.ingestion_prod.review import CSV_COLUMNS, item_link, write_review_csv

    original = review_row("Bảng điểm K22", "ok")
    duplicate = review_row(
        "Bảng điểm K22 (bản sao)",
        "review",
        flags=("duplicate", "personal_data"),
        folder="",
    )
    duplicate = replace(  # type: ignore[type-var]
        duplicate,
        assessment=Assessment(
            "review",
            flags=("duplicate", "personal_data"),
            reasons=("Trùng nội dung", "Có số CCCD"),
            duplicates=(str(original.item_id), "00000000-0000-0000-0000-000000000001"),  # type: ignore[attr-defined]
        ),
    )
    target = profile(corpus={"root": str(tmp_path)})
    path = write_review_csv(
        target,  # type: ignore[arg-type]
        [duplicate, original],  # type: ignore[list-item]
        origin="https://bomesh.example",
        created=datetime(2026, 11, 30, 9, 5, 7),
    )
    assert path.parent == tmp_path / "reports"
    assert path.name == "review-20261130-090507.csv"
    with path.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.reader(handle))
    assert tuple(rows[0]) == CSV_COLUMNS
    assert rows[1] == [
        "web:Bảng điểm K22 (bản sao)",
        "Bảng điểm K22 (bản sao)",
        "(collection root)",
        "review",
        "duplicate personal_data",
        "Trùng nội dung; Có số CCCD",
        (
            f"Bảng điểm K22 https://bomesh.example/doc/{original.item_id}; "  # type: ignore[attr-defined]
            "https://bomesh.example/doc/00000000-0000-0000-0000-000000000001"
        ),
        item_link("https://bomesh.example", duplicate.item_id),  # type: ignore[attr-defined]
    ]
    assert rows[2][3:6] == ["ok", "", ""]


@pytest.mark.parametrize(
    ("options", "problem"),
    [
        ([], None),
        (["--include-flagged", "--note", "Đã rà soát, không có dữ liệu cá nhân"], None),
        (["--include-flagged"], "--include-flagged needs --note"),
        (["--include-flagged", "--note", "   "], "--include-flagged needs --note"),
        (["--note", "ok"], "--note acknowledges flagged documents"),
        (["--include-flagged", "--note", "x" * 501], "--note is 501 characters; at most 500"),
    ],
)
def test_flagged_documents_are_published_only_with_an_acknowledgement_note(
    options: list[str], problem: str | None
) -> None:
    from script.ingestion_prod.__main__ import parser, publish_problem

    args = parser().parse_args(["utex", "publish", "--all-processed", *options])
    found = publish_problem(args)
    assert (found is None) if problem is None else (found is not None and found.startswith(problem))


def test_process_no_longer_takes_the_qdrant_threshold_publish_does() -> None:
    from script.ingestion_prod.__main__ import parser

    with pytest.raises(SystemExit):
        parser().parse_args(["utex", "process", "--qdrant-bulk"])
    args = parser().parse_args(["utex", "publish", "--folder", "Khoa CNTT", "--no-index", "--qdrant-bulk"])
    assert (args.folder, args.no_index, args.qdrant_bulk, args.include_flagged) == ("Khoa CNTT", True, True, False)


# --------------------------------------------------------------------------- model profile


def test_the_model_profile_maps_the_proxy_and_never_exposes_its_key(tmp_path: Path) -> None:
    path = tmp_path / ".env.ingestion"
    path.write_text(
        "NINE_ROUTER_BASE_URL=http://localhost:20128/v1\nNINE_ROUTER_API_KEY=secret-key-123\n"
        "BOMESH_CONTEXTUALIZATION_MODEL=m1\nEMBEDDING_MODEL=e1\n"
    )
    loaded = load_llm_profile(path)
    assert loaded.environment["OPEN_ROUTER_BASE_URL"] == "http://localhost:20128/v1"
    assert loaded.environment["OPENROUTER_API_KEY"] == "secret-key-123"
    assert not loaded.openrouter
    assert "secret-key-123" not in json.dumps(loaded.record())
    assert loaded.secrets() == ("secret-key-123",)

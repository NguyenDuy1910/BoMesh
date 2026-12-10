"""Sandbox files as resources: path addressing, bounded reads and metadata for the resource tools."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import mimetypes
import shlex
from dataclasses import dataclass
from pathlib import PurePosixPath

from bomesh.agent import SandboxRuntime
from bomesh.agent.execution import SANDBOX_HOME, SKILLS_ROOT
from bomesh.agent.models import ToolResult
from bomesh.agent.protocol import InputImage
from bomesh.agent.skills import skill_name_from_path
from bomesh.agent.tools import ToolInvocation, format_size
from bomesh.services import ArtifactValidationError

_log = logging.getLogger(__name__)

#: Long edge, in pixels, of an image shown to the model.
MAX_IMAGE_EDGE = 1568
#: PDF pages rendered by one read.
MAX_PDF_PAGES = 4
DEFAULT_LINE_LIMIT = 400
MAX_LISTING_ENTRIES = 200
_MAX_LINE_CHARACTERS = 2_000
_BINARY_HINT = (
    "inspect it with code in run_shell instead (for example Python with pandas, "
    "openpyxl, python-docx, python-pptx or pypdf); the matching skill under "
    f"{SKILLS_ROOT} explains how"
)
_NOT_A_DIRECTORY = "__bomesh_not_a_directory__"
_IMAGE_TYPES = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp", "GIF": "image/gif"}
# Runs in the sandbox's Python: metadata of one path, printed as JSON, no content.
_INSPECT_SCRIPT = r"""
import json, os, stat, sys
path = sys.argv[1]
info = {}
try:
    st = os.lstat(path)
except OSError as exc:
    print(json.dumps({"error": exc.strerror or "cannot access"})); sys.exit(0)
if stat.S_ISLNK(st.st_mode):
    info["kind"] = "link"
elif stat.S_ISDIR(st.st_mode):
    info["kind"] = "directory"
    try:
        info["entries"] = len(os.listdir(path))
    except OSError:
        pass
elif stat.S_ISREG(st.st_mode):
    info["kind"] = "file"
    info["size_bytes"] = st.st_size
    with open(path, "rb") as handle:
        head = handle.read(8192)
    if head.startswith(b"%PDF-"):
        info["format"] = "pdf"
        try:
            import pypdf
            reader = pypdf.PdfReader(path)
            info["encrypted"] = bool(reader.is_encrypted)
            info["page_count"] = len(reader.pages)
        except Exception as exc:
            info["page_error"] = type(exc).__name__
    elif head[:4] == b"PK\x03\x04":
        info["format"] = "zip container (office document or archive)"
    elif head.startswith((b"\x89PNG", b"\xff\xd8\xff", b"GIF8")) or head[8:12] == b"WEBP":
        info["format"] = "image"
        try:
            from PIL import Image
            with Image.open(path) as image:
                info["width"], info["height"] = image.size
        except Exception:
            pass
    elif b"\x00" not in head:
        try:
            head.decode("utf-8")
            text = True
        except UnicodeDecodeError as exc:
            text = exc.start >= len(head) - 4
        if text:
            info["format"] = "text"
            lines, last = 0, b"\n"
            with open(path, "rb") as handle:
                for block in iter(lambda: handle.read(1 << 20), b""):
                    lines += block.count(b"\n")
                    last = block[-1:]
            info["line_count"] = lines + (0 if last == b"\n" else 1)
        else:
            info["format"] = "binary"
    else:
        info["format"] = "binary"
else:
    info["kind"] = "other"
info["modified"] = int(st.st_mtime)
print(json.dumps(info))
"""


def resource_sandbox_path(resource_id: str) -> str | None:
    """The normalized sandbox path ``resource_id`` names, or ``None`` when it is not a path.

    Paths start with ``~``, ``/`` (``/home/sandbox/…`` or ``/skills/…``) or
    contain ``/`` (home-relative, like ``work/data.csv``). An invalid path —
    ``..``, control characters, another absolute path — raises
    ``ArtifactValidationError``.
    """

    raw = resource_id.strip()
    if not raw.startswith(("~", "/")) and "/" not in raw:
        return None
    return normalize_sandbox_path(raw)


def normalize_sandbox_path(value: str) -> str:
    """``x``, ``~/x`` and ``/home/sandbox/x`` → ``~/x``; ``/skills/…`` is kept.

    ``~`` is the home directory itself. ``..``, control characters and other
    absolute paths raise ``ArtifactValidationError``.
    """

    raw = value.strip()
    if not raw or "\\" in raw or any(ord(char) < 32 or ord(char) == 127 for char in raw):
        raise ArtifactValidationError("the sandbox path is empty or contains invalid characters")
    home = SANDBOX_HOME.rstrip("/")
    skills = SKILLS_ROOT.rstrip("/")
    if raw == "~" or raw.startswith("~/"):
        prefix, rest = "~", raw[1:]
    elif raw == home or raw.startswith(f"{home}/"):
        prefix, rest = "~", raw[len(home) :]
    elif raw == skills or raw.startswith(f"{skills}/"):
        prefix, rest = skills, raw[len(skills) :]
    elif raw.startswith(("/", "~")):
        raise ArtifactValidationError(
            f"{raw} is outside the sandbox; use a path under ~ (for example "
            f"~/work/data.csv) or {skills}/<skill>/…"
        )
    else:
        prefix, rest = "~", f"/{raw}"
    parts = [part for part in rest.split("/") if part not in {"", "."}]
    if ".." in parts:
        raise ArtifactValidationError("'..' is not allowed in sandbox paths")
    normalized = "/".join([prefix, *parts])
    if len(normalized) > 1024:
        raise ArtifactValidationError("the sandbox path is too long")
    return normalized


def absolute_path(path: str) -> str:
    """``~/x`` → ``/home/sandbox/x`` for shell commands; ``/skills/…`` unchanged."""

    if path == "~":
        return SANDBOX_HOME
    if path.startswith("~/"):
        return f"{SANDBOX_HOME.rstrip('/')}/{path[2:]}"
    return path


@dataclass(frozen=True, slots=True)
class PreparedImage:
    """An image ready for the model: within ``MAX_IMAGE_EDGE``, PNG/JPEG/WebP/GIF."""

    mime_type: str
    data: bytes
    width: int
    height: int
    original_width: int
    original_height: int

    @property
    def model_content(self) -> InputImage:
        encoded = base64.b64encode(self.data).decode("ascii")
        return InputImage(image_url=f"data:{self.mime_type};base64,{encoded}", detail="auto")

    def describe(self) -> str:
        scaled = (
            f", downscaled from {self.original_width}×{self.original_height}"
            if (self.width, self.height) != (self.original_width, self.original_height)
            else ""
        )
        return f"{self.mime_type.removeprefix('image/').upper()} {self.width}×{self.height} px{scaled}"


async def read_sandbox_file(
    invocation: ToolInvocation,
    path: str,
    *,
    offset: int,
    limit: int,
    pages: str | None,
    max_characters: int,
    max_bytes: int,
) -> ToolResult:
    """Read a normalized sandbox path: numbered text, a listing, an image or PDF pages.

    Records the view (and a first ``SKILL.md`` read) on the turn when it succeeds.
    """

    sandbox = invocation.session.sandbox
    if sandbox is None:
        return _failure("Sandbox paths need the sandbox, which is unavailable in this conversation.", "unavailable")
    try:
        if path in {"~", SKILLS_ROOT.rstrip("/")}:
            result = await _listing(sandbox, path) or _failure(f"{path} is not a directory", "invalid_input")
        elif PurePosixPath(path).suffix.lower() == ".pdf":
            result = await _pdf(sandbox, path, pages)
        else:
            result = await _file(
                sandbox,
                path,
                offset=offset,
                limit=limit,
                pages=pages,
                max_characters=max_characters,
                max_bytes=max_bytes,
            )
    except ArtifactValidationError as exc:
        return _failure(str(exc), "invalid_input")
    if result.error is None:
        invocation.turn.files.record_view(path)
        skill = skill_name_from_path(path)
        if skill is not None and invocation.turn.record_skill(skill):
            await invocation.report_progress("skill", {"skill": skill})
    _log.debug("sandbox_file_read path=%s outcome=%s", path, result.metadata.get("outcome"))
    return result


async def inspect_sandbox_file(invocation: ToolInvocation, path: str) -> ToolResult:
    """Metadata of a normalized sandbox path (kind, size, mime guess, lines, pages); no content."""

    sandbox = invocation.session.sandbox
    if sandbox is None:
        return _failure("Sandbox paths need the sandbox, which is unavailable in this conversation.", "unavailable")
    command = f"python3 -c {shlex.quote(_INSPECT_SCRIPT)} {shlex.quote(absolute_path(path))}"
    run = await sandbox.run_commands((command,), timeout_seconds=60)
    result = run.results[0] if run.results else None
    if result is None or result.timed_out or result.exit_code != 0:
        detail = result.stderr.strip().splitlines()[-1:] if result is not None else []
        return _failure(f"{path} could not be inspected: {detail[0] if detail else 'unknown error'}", "failed")
    try:
        details = json.loads(result.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return _failure(f"{path} could not be inspected: unexpected output", "failed")
    if not isinstance(details, dict):
        return _failure(f"{path} could not be inspected: unexpected output", "failed")
    if "error" in details:
        return _failure(f"{path}: {details['error']}", "not_found")
    details = {"path": path, **details}
    if details.get("kind") == "file":
        mime_type, _ = mimetypes.guess_type(PurePosixPath(path).name)
        details["mime_type"] = mime_type or (
            "text/plain" if details.get("format") == "text" else "application/octet-stream"
        )
    return ToolResult(
        content=json.dumps(details, ensure_ascii=False, sort_keys=True),
        metadata={"outcome": "success", "result_count": 1, "path": path},
    )


async def _file(
    sandbox: SandboxRuntime,
    path: str,
    *,
    offset: int,
    limit: int,
    pages: str | None,
    max_characters: int,
    max_bytes: int,
) -> ToolResult:
    try:
        data = await sandbox.read_file(path, max_bytes=max_bytes)
    except ArtifactValidationError as exc:
        listing = await _listing(sandbox, path)
        if listing is not None:
            return listing
        message = str(exc)
        if any(word in message.lower() for word in ("larger", "exceed", "too large", "too big")):
            message = f"{message}; {_BINARY_HINT}"
        return _failure(message, "invalid_input")
    if data.startswith(b"%PDF-"):
        return await _pdf(sandbox, path, pages)
    if _image_format(data) is not None:
        try:
            image = await asyncio.to_thread(prepare_image, data)
        except (OSError, ValueError) as exc:
            return _failure(f"{path} could not be decoded as an image ({exc}); {_BINARY_HINT}", "invalid_input")
        return ToolResult(
            content=f"{path}: {image.describe()}, attached below.",
            metadata={"outcome": "success", "result_count": 1, "path": path},
            model_content=(image.model_content,),
        )
    text = _decode_text(data)
    if text is None:
        return _failure(f"{path} is a binary file ({format_size(len(data))}); {_BINARY_HINT}", "invalid_input")
    return _text_result(path, text, offset=offset, limit=limit, max_characters=max_characters)


async def _pdf(sandbox: SandboxRuntime, path: str, pages: str | None) -> ToolResult:
    first, last, note = page_range(pages)
    rendered = await sandbox.render_pdf_pages(path, first=first, last=last)
    if not rendered:
        return _failure(f"{path} has no page {first}", "invalid_input")
    images: list[InputImage] = []
    lines = [f"{path}: {len(rendered)} page(s) rendered, attached below in order."]
    for number, png in rendered:
        try:
            image = await asyncio.to_thread(prepare_image, png)
        except (OSError, ValueError) as exc:
            return _failure(f"page {number} of {path} could not be rendered ({exc})", "failed")
        images.append(image.model_content)
        lines.append(f"- page {number}: {image.describe()}")
    if note:
        lines.append(note)
    return ToolResult(
        content="\n".join(lines),
        metadata={"outcome": "success", "result_count": len(images), "path": path},
        model_content=tuple(images),
    )


async def _listing(sandbox: SandboxRuntime, path: str) -> ToolResult | None:
    """The directory's entries, or ``None`` when ``path`` is not a directory."""

    target = shlex.quote(absolute_path(path))
    command = (
        f"if [ -d {target} ]; then "
        f"find {target} -mindepth 1 -maxdepth 1 | wc -l; "
        f"find {target} -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\n' "
        f"| LC_ALL=C sort -t \"$(printf '\\t')\" -k3 | head -n {MAX_LISTING_ENTRIES}; "
        f"else echo {_NOT_A_DIRECTORY}; fi"
    )
    run = await sandbox.run_commands((command,), timeout_seconds=30)
    if not run.results:
        return None
    result = run.results[0]
    if result.timed_out or result.exit_code != 0:
        return _failure(f"{path} could not be listed: {result.stderr.strip() or 'unknown error'}", "failed")
    lines = result.stdout.splitlines()
    if not lines or lines[0].strip() == _NOT_A_DIRECTORY:
        return None
    try:
        total = int(lines[0].strip())
    except ValueError:
        total = len(lines) - 1
    entries: list[str] = []
    for line in lines[1:]:
        kind, _, rest = line.partition("\t")
        size, _, name = rest.partition("\t")
        if kind == "d":
            entries.append(f"{name}/\tdirectory")
        elif kind == "l":
            entries.append(f"{name}\tlink")
        elif kind == "f":
            entries.append(f"{name}\t{format_size(int(size)) if size.isdigit() else size}")
        else:
            entries.append(f"{name}\tother")
    header = f"{path}/ — {total} entr{'y' if total == 1 else 'ies'}"
    if total > len(entries):
        header += f", first {len(entries)} by name shown; narrow it with run_shell (find/ls)"
    body = "\n".join(entries) if entries else "(empty directory)"
    return ToolResult(
        content=f"{header}\n{body}",
        metadata={"outcome": "success", "result_count": len(entries), "path": path},
    )


def _text_result(path: str, text: str, *, offset: int, limit: int, max_characters: int) -> ToolResult:
    lines = text.splitlines()
    total = len(lines)
    if total == 0:
        return ToolResult(
            content=f"{path}: empty file",
            metadata={"outcome": "success", "result_count": 0, "path": path},
        )
    if offset > total:
        return _failure(f"offset {offset} is past the end of {path}, which has {total} lines", "invalid_input")
    budget = max(200, max_characters - 300)
    shown: list[str] = []
    used = 0
    end = min(total, offset + limit - 1)
    for number in range(offset, end + 1):
        line = lines[number - 1]
        if len(line) > _MAX_LINE_CHARACTERS:
            line = f"{line[:_MAX_LINE_CHARACTERS]}…[line truncated, {len(line)} characters]"
        rendered = f"{number:>6}\t{line}"
        if shown and used + len(rendered) + 1 > budget:
            break
        shown.append(rendered)
        used += len(rendered) + 1
    last = offset + len(shown) - 1
    parts = [f"{path} — lines {offset}-{last} of {total}", *shown]
    if last < total:
        parts.append(f"… {total - last} more lines; read it again with offset={last + 1} to continue")
    return ToolResult(
        content="\n".join(parts),
        metadata={"outcome": "success", "result_count": len(shown), "path": path},
    )


def _decode_text(data: bytes) -> str | None:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return data.decode("utf-16")
        except UnicodeDecodeError:
            return None
    if b"\x00" in data[:8192]:
        return None
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None


def _image_format(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG"
    if data.startswith(b"\xff\xd8\xff"):
        return "JPEG"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "GIF"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP"
    return None


def prepare_image(data: bytes) -> PreparedImage:
    """Downscale so the long edge is at most ``MAX_IMAGE_EDGE``; re-encode only when changed.

    PNG and JPEG keep their format (a JPEG is also turned upright from its EXIF
    orientation); a WebP or GIF that must shrink becomes a PNG of its first frame.
    """

    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(data)) as opened:
        source_format = (opened.format or "").upper()
        if source_format not in _IMAGE_TYPES:
            raise ValueError(f"unsupported image format {source_format or 'unknown'}")
        original = opened.size
        orientation = opened.getexif().get(0x0112, 1) if source_format in {"JPEG", "PNG"} else 1
        oversized = max(original) > MAX_IMAGE_EDGE
        if orientation == 1 and not oversized:
            return PreparedImage(_IMAGE_TYPES[source_format], data, *original, *original)
        if source_format == "JPEG" and oversized:
            # Decode at a reduced scale directly; thumbnail() finishes the resize.
            opened.draft("RGB", (MAX_IMAGE_EDGE, MAX_IMAGE_EDGE))
        image = ImageOps.exif_transpose(opened) if orientation != 1 else opened.copy()
        image.thumbnail((MAX_IMAGE_EDGE, MAX_IMAGE_EDGE), Image.Resampling.LANCZOS)
        buffer = io.BytesIO()
        if source_format == "JPEG":
            if image.mode not in {"RGB", "L"}:
                image = image.convert("RGB")
            image.save(buffer, format="JPEG", quality=85, optimize=True)
            mime_type = "image/jpeg"
        else:
            if image.mode not in {"RGB", "RGBA", "L", "LA", "P", "1"}:
                image = image.convert("RGBA")
            image.save(buffer, format="PNG", optimize=True)
            mime_type = "image/png"
        if orientation in {5, 6, 7, 8}:
            original = (original[1], original[0])
        return PreparedImage(mime_type, buffer.getvalue(), *image.size, *original)


def page_range(value: str | None) -> tuple[int, int, str | None]:
    """``"3"`` / ``"2-4"`` → (first, last, note); more than ``MAX_PDF_PAGES`` is capped with a note."""

    if value is None or not value.strip():
        return 1, 1, None
    text = value.strip().replace(" ", "")
    first_text, separator, last_text = text.partition("-")
    try:
        first = int(first_text)
        last = int(last_text) if separator else first
    except ValueError as exc:
        raise ArtifactValidationError(f"pages {value!r} must look like \"3\" or \"2-4\"") from exc
    if first < 1 or last < first:
        raise ArtifactValidationError(f"pages {value!r} must be 1-based and ascending, like \"2-4\"")
    if last - first + 1 > MAX_PDF_PAGES:
        capped = first + MAX_PDF_PAGES - 1
        return first, capped, (
            f"Only {MAX_PDF_PAGES} pages are shown per read; request pages "
            f"\"{capped + 1}-{last}\" next."
        )
    return first, last, None


def _failure(message: str, outcome: str) -> ToolResult:
    return ToolResult(content="", error=message, metadata={"outcome": outcome, "result_count": 0})


__all__ = [
    "DEFAULT_LINE_LIMIT",
    "MAX_IMAGE_EDGE",
    "MAX_LISTING_ENTRIES",
    "MAX_PDF_PAGES",
    "PreparedImage",
    "absolute_path",
    "inspect_sandbox_file",
    "normalize_sandbox_path",
    "page_range",
    "prepare_image",
    "read_sandbox_file",
    "resource_sandbox_path",
]

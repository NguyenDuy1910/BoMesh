"""The configured vision model, its one HTTP client, and the text it reads inside pictures.

Scanned PDF pages (:mod:`.transcription`) and pictures inside documents —
slides saved as images, diagrams, screenshots — are read through one
:class:`VisionClient` per processor, so every request reuses its connections.
Each request holds a slot of the process's vision gate and is asked again
while the provider fails transiently (:mod:`bomesh.provider_gate`); a provider
that cannot serve anyone raises :class:`~bomesh.provider_gate.ProviderUnavailableError`
unchanged, never as the document's failure. Pictures are read one call per
distinct picture, only for a run that asks for it (``IngestionRun.readImages``).
"""

from __future__ import annotations

import base64
import hashlib
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from dataclasses import dataclass
from io import BytesIO

import httpx
from docling_core.types.doc import (
    DescriptionAnnotation,
    DescriptionMetaField,
    DoclingDocument,
    PictureItem,
    PictureMeta,
)
from PIL.Image import Image

from bomesh.provider_gate import VISION_GATE, call_with_retries_sync, provider_gate
from bomesh.services.ai_usage.metering import record_usage

from . import DoclingTranscriptionError

#: Narrower or shorter pictures are icons, bullets and rules: nothing to read.
MIN_PICTURE_PIXELS = 32
#: Larger pictures are scaled down first; vision models downsample anyway.
MAX_PICTURE_PIXELS = 2048
#: The model's whole reply when a picture has no text (models describe a blank
#: image instead of replying with nothing).
_NO_TEXT = "NO_TEXT"
_PICTURE_PROMPT = (
    "Transcribe every visible text in this image exactly, in reading order and in "
    "its original language; use Markdown headings, lists and tables. Do not "
    "summarize, translate, describe or invent anything. Output only the Markdown. "
    f"If the image has no text, reply with exactly {_NO_TEXT}."
)

#: PNG bytes → the text in the picture ("" when it has none).
PictureReader = Callable[[bytes], str]


@dataclass(frozen=True, slots=True)
class VisionModel:
    """The configured vision model (``BOMESH_DOCLING_MODEL``) on an OpenAI-compatible endpoint."""

    api_key: str
    base_url: str
    model: str
    #: Who serves it (``AiProvider`` ID): its use is counted under that provider.
    provider: str = "openrouter"
    timeout_seconds: float = 120.0
    #: Pages of one document read at once (``BOMESH_VISION_CONCURRENCY``); the
    #: process's vision gate bounds the requests of every document together.
    concurrency: int = 4
    max_tokens: int = 8192

    def __post_init__(self) -> None:
        if not self.api_key.strip() or not self.model.strip():
            raise ValueError("the vision model needs an API key and a model")
        if self.timeout_seconds <= 0 or self.concurrency < 1 or self.max_tokens < 1:
            raise ValueError("vision model limits must be positive")


#: The model stopped before the end: its output limit, or content withheld.
INCOMPLETE_FINISH_REASONS = frozenset({"length", "content_filter"})


@dataclass(frozen=True, slots=True)
class VisionReply:
    """What the model wrote for one image, and why it stopped (``finish_reason``)."""

    text: str
    finish_reason: str

    @property
    def complete(self) -> bool:
        return self.finish_reason not in INCOMPLETE_FINISH_REASONS


class VisionClient:
    """The vision model behind one HTTP client, shared by every page and picture request.

    Safe to use from several threads at once. Built on first use, never
    pickled: a processor creates it lazily in the process that reads.
    """

    def __init__(self, vision: VisionModel, *, transport: httpx.BaseTransport | None = None) -> None:
        self.vision = vision
        self._client = httpx.Client(
            base_url=vision.base_url.rstrip("/"),
            headers={"Authorization": f"Bearer {vision.api_key}"},
            timeout=vision.timeout_seconds,
            transport=transport,
        )

    def read(self, png: bytes, prompt: str) -> VisionReply:
        """The model's reply to ``prompt`` about the PNG image ``png``.

        Any reply that is not a finished or cut-short answer — an HTTP error
        after the retries, a body without a choice, a provider error inside a
        200 — is a :class:`DoclingTranscriptionError`: never an empty text.
        """

        image = f"data:image/png;base64,{base64.b64encode(png).decode('ascii')}"
        body = {
            "model": self.vision.model,
            "max_tokens": self.vision.max_tokens,
            "temperature": 0,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": image}},
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
        }
        try:
            with provider_gate(VISION_GATE).slot_sync():
                response = call_with_retries_sync(
                    self.vision.provider,
                    lambda: self._client.post("/chat/completions", json=body).raise_for_status(),
                )
            payload = response.json()
            # Counted before the answer is judged: an unusable one was paid for too.
            record_usage(
                self.vision.provider,
                payload.get("usage"),
                model=payload.get("model") or self.vision.model,
            )
            failed = bool(payload.get("error"))
            choice = payload["choices"][0]
            finish_reason = str(choice.get("finish_reason") or "")
            text = str((choice.get("message") or {}).get("content") or "").strip()
        except (httpx.HTTPError, ValueError, LookupError, TypeError, AttributeError) as exc:
            raise DoclingTranscriptionError("the vision model did not answer") from exc
        if failed or finish_reason == "error" or not (finish_reason or text):
            # OpenRouter reports a provider failing mid-answer as a 200 whose
            # choice finished with "error": that empty text is not the image's.
            raise DoclingTranscriptionError("the vision model did not finish its answer")
        return VisionReply(text=text, finish_reason=finish_reason)


def picture_reader(client: VisionClient) -> PictureReader:
    """Read one picture through ``client``; any failure is a :class:`DoclingTranscriptionError`."""

    def read(png: bytes) -> str:
        reply = client.read(png, _PICTURE_PROMPT)
        if not reply.complete:
            raise DoclingTranscriptionError("the vision model did not finish reading a picture")
        return "" if reply.text == _NO_TEXT else reply.text

    return read


def read_pictures(
    document: DoclingDocument, read: PictureReader, *, concurrency: int, created_by: str
) -> None:
    """Give every readable picture of ``document`` the text the model reads in it.

    The text is the picture's description (``meta.description``, by
    ``created_by``), so the picture block carries it in the Structured
    Document and chunking serializes it with the picture: chunks and citations
    land on the picture's block. Identical pictures (a logo on every slide)
    are read once.
    """

    pngs = {
        picture.self_ref: png
        for picture in document.pictures
        if (png := _png(picture.get_image(document))) is not None
    }
    digests = {ref: hashlib.sha256(png).hexdigest() for ref, png in pngs.items()}
    distinct = {digests[ref]: png for ref, png in pngs.items()}
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        # Each read in a copy of this context: its AI use counts for the same document.
        reads = [pool.submit(copy_context().run, read, png) for png in distinct.values()]
        texts = dict(zip(distinct, (done.result() for done in reads), strict=True))
    for picture in document.pictures:
        text = texts.get(digests.get(picture.self_ref, ""), "")
        if text:
            _describe(picture, text, created_by=created_by)


def _describe(picture: PictureItem, text: str, *, created_by: str) -> None:
    meta = picture.meta or PictureMeta()
    meta.description = DescriptionMetaField(text=text, created_by=created_by)
    picture.meta = meta


def picture_descriptions(picture: PictureItem) -> list[str]:
    """The text a picture carries: its description annotations and ``meta.description``."""
    # ``annotations`` is read from the instance dict: the field is deprecated, and
    # reading it through the attribute warns.
    texts = [
        annotation.text
        for annotation in picture.__dict__.get("annotations", ())
        if isinstance(annotation, DescriptionAnnotation)
    ]
    if picture.meta is not None and picture.meta.description is not None:
        texts.append(picture.meta.description.text)
    return texts


def _png(image: Image | None) -> bytes | None:
    if image is None or min(image.size) < MIN_PICTURE_PIXELS:
        return None
    if max(image.size) > MAX_PICTURE_PIXELS:
        image = image.copy()
        image.thumbnail((MAX_PICTURE_PIXELS, MAX_PICTURE_PIXELS))
    if image.mode not in ("RGB", "RGBA", "L", "LA"):
        image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


__all__ = [
    "INCOMPLETE_FINISH_REASONS",
    "PictureReader",
    "VisionClient",
    "VisionModel",
    "VisionReply",
    "picture_descriptions",
    "picture_reader",
    "read_pictures",
]

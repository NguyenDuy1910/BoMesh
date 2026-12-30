"""A report's header: the cover, the page layout, the front parts and the reference list.

The header is the YAML between the two ``---`` lines that open a report's text.
Reading takes any YAML that ``yaml.safe_load`` reads into plain scalars, lists
and maps; anchors, aliases, tags, several documents, keys that are not text and
keys written twice are refused before anything is built, and every value then
goes through strict models (a message names the key).

Writing (:func:`dump_header`) is deterministic and stays inside a small subset
a client can read without a YAML library:

- keys in the order of :class:`Header`; a key that is ``None`` is not written,
  ``students`` / ``abbreviations`` / ``references`` only when they hold something;
- every scalar on one line, plain or in double quotes. Plain only when the
  text starts with a letter or ``/``, has no blank at either end, none of
  ``: # , ? [ ] { }``, no tab or line break, and is not a word YAML reads as a
  boolean or null (``yes``, ``no``, ``on``, ``off``, ``true``, ``false``,
  ``null``, ``y``, ``n``, any case). Everything else is double-quoted with the
  escapes ``\\\\``, ``\\"``, ``\\n`` and ``\\t`` only;
- ``layout``, each student and each reference as a one-line flow map, ``front``
  as a one-line flow list, ``abbreviations`` as a block map of one-line entries
  (two-space indentation, like the students and the references);
- numbers only in ``layout``: ``size`` without a needless ``.0`` (``13``,
  ``13.5``), line spacing and margins always with a decimal (``1.5``, ``3.0``).

Pure: no I/O.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping
from typing import Annotated, Any, Literal, get_args
from uuid import UUID

import yaml
from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, ValidationError, field_validator

#: Bytes (UTF-8) a header may take in the text, its two ``---`` lines included.
HEADER_BYTES = 64 * 1024
#: Characters of a one-line text (a cover line, a student's field, a reference, an abbreviation).
ONE_LINE_CHARACTERS = 500
#: Characters of a front part's text and of the statement on AI use.
LONG_TEXT_CHARACTERS = 20_000
MAX_STUDENTS = 10
MAX_REFERENCES = 300
MAX_ABBREVIATIONS = 300
#: Containers a valid header nests: the header, ``references``, one reference.
_MAX_DEPTH = 3

FrontPart = Literal[
    "declaration",
    "acknowledgements",
    "summary",
    "contents",
    "figures",
    "tables",
    "abbreviations",
    "assignments",
    "supervisor_comments",
]
#: Every front part a report may list in ``front``.
FRONT_PARTS: tuple[str, ...] = get_args(FrontPart)
#: Front parts whose text the author writes in the header.
FRONT_TEXTS: tuple[str, ...] = ("declaration", "acknowledgements", "summary")
#: Header keys printed on the cover, in the order written. An absent text is not on the cover; the students always are.
COVER_KEYS: tuple[str, ...] = (
    "school",
    "faculty",
    "kind_label",
    "course",
    "title",
    "supervisor",
    "class_code",
    "students",
    "place_date",
    "logo",
)

_TYPE_KEY = re.compile(r"[a-z][a-z0-9_-]{0,31}")
_REFERENCE_KEY = re.compile(r"[A-Za-z0-9_-]{1,40}")
#: A reader address, as the quiz and the web write them.
DOC_ADDRESS = re.compile(r"/doc/[^\s()]+")
#: The document a reader address opens (its Item id), whatever revision or place it names.
_DOC_ITEM = re.compile(r"/doc/([0-9a-fA-F-]{36})(?![0-9a-fA-F-])")
#: Characters a header never stores: controls other than tab and line feed, line separators, the byte-order mark.
_UNSTORABLE = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\ud800-\udfff\ufeff\ufffe\uffff]")
#: ``?`` too: inside ``{…}`` PyYAML ends a plain scalar there, so ``/doc/x?rev=3`` is written in quotes.
_PLAIN_BREAKERS = re.compile(r"[:#,?\[\]{}\t\n]")
_RESERVED_WORDS = frozenset({"y", "n", "yes", "no", "on", "off", "true", "false", "null"})


class ReportError(ValueError):
    """A report text or header that cannot be read; ``message`` is English and names the key."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def _storable(value: str) -> str:
    if _UNSTORABLE.search(value):
        raise ValueError("holds a control character")
    return value


def _one_line(value: str) -> str:
    if "\n" in value:
        raise ValueError("must be one line")
    return _storable(value)


def _type_key(value: str) -> str:
    if not _TYPE_KEY.fullmatch(value):
        raise ValueError("must be a lowercase key such as course or thesis")
    return value


def _reference_key(value: str) -> str:
    if not _REFERENCE_KEY.fullmatch(value):
        raise ValueError("must be 1 to 40 letters, digits, - or _")
    return value


def _doc_address(value: str) -> str:
    if not DOC_ADDRESS.fullmatch(value):
        raise ValueError("must be a /doc/… address")
    return value


def _int_only(value: Any) -> Any:
    # True == 1 == 1.0: only the integer is the format version.
    if type(value) is not int:
        raise ValueError("must be 1")
    return value


def _empty_as_absent(value: Any) -> Any:
    return None if value == "" else value


#: A ``/doc/…`` address that is optional where it stands: written empty, it is absent.
_Address = Annotated[
    Annotated[str, Field(max_length=ONE_LINE_CHARACTERS), AfterValidator(_one_line), AfterValidator(_doc_address)]
    | None,
    BeforeValidator(_empty_as_absent),
]


OneLine = Annotated[str, Field(max_length=ONE_LINE_CHARACTERS), AfterValidator(_one_line)]
LongText = Annotated[str, Field(max_length=LONG_TEXT_CHARACTERS), AfterValidator(_storable)]
_Centimetres = Annotated[float, Field(strict=True, ge=1, le=5)]


class _Model(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid", allow_inf_nan=False)


class Layout(_Model):
    """What departments differ on; every other look is fixed by the Word export."""

    font: Literal["Times New Roman", "Arial"] = "Times New Roman"
    size: Annotated[float, Field(strict=True, ge=12, le=14)] = 13.0
    line: Annotated[float, Field(strict=True, ge=1, le=2)] = 1.5
    top: _Centimetres = 2.5
    bottom: _Centimetres = 2.5
    left: _Centimetres = 3.0
    right: _Centimetres = 2.0
    page_number: Literal["bottom-center", "bottom-right", "top-center", "top-right"] = "bottom-center"
    header: Literal["chapter", "title", "none"] = "chapter"


def layout_schema() -> dict[str, Any]:
    """:class:`Layout` as a strict JSON schema — every key required, no other key — for a
    tool that sets a report's page layout (the agent's ``create_report``)."""
    properties = {
        key: {name: value for name, value in field.items() if name not in ("default", "title")}
        for key, field in Layout.model_json_schema()["properties"].items()
    }
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


class Student(_Model):
    name: OneLine = ""
    student_id: OneLine = ""
    work: OneLine = ""
    share: OneLine = ""


class Reference(_Model):
    text: OneLine = ""
    #: The cited document in the reader.
    source: _Address = None


class Header(_Model):
    """The header's keys in the order they are written. ``None`` is an absent key."""

    report: Annotated[Literal[1], BeforeValidator(_int_only)] = 1
    type: Annotated[str, AfterValidator(_type_key)]
    language: Literal["vi", "en"] = "vi"
    school: OneLine | None = None
    faculty: OneLine | None = None
    kind_label: OneLine | None = None
    course: OneLine | None = None
    title: OneLine | None = None
    supervisor: OneLine | None = None
    class_code: OneLine | None = None
    students: tuple[Student, ...] = Field(default=(), max_length=MAX_STUDENTS)
    place_date: OneLine | None = None
    #: A picture's ``/doc/…`` address; present and empty is a logo still to add.
    logo: OneLine | None = None
    #: The author's own unfinished file this report was continued from: never cited, never evidence.
    draft: _Address = None
    layout: Layout = Layout()
    front: tuple[FrontPart, ...] = ()
    declaration: LongText | None = None
    acknowledgements: LongText | None = None
    summary: LongText | None = None
    abbreviations: dict[
        Annotated[str, Field(min_length=1, max_length=ONE_LINE_CHARACTERS), AfterValidator(_one_line)], OneLine
    ] = Field(default_factory=dict, max_length=MAX_ABBREVIATIONS)
    references: dict[Annotated[str, AfterValidator(_reference_key)], Reference] = Field(
        default_factory=dict, max_length=MAX_REFERENCES
    )
    ai_statement: LongText | None = None

    @field_validator("logo")
    @classmethod
    def _logo_address(cls, value: str | None) -> str | None:
        return _doc_address(value) if value else value

    @field_validator("front")
    @classmethod
    def _front_once(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        repeated = next((part for i, part in enumerate(value) if part in value[:i]), None)
        if repeated is not None:
            raise ValueError(f"lists {repeated} twice")
        return value


def address_item(address: str | None) -> UUID | None:
    """The document (Item id) a ``/doc/{item}`` address opens, or ``None``."""
    match = _DOC_ITEM.match(address or "")
    if match is None:
        return None
    try:
        return UUID(match.group(1))
    except ValueError:
        return None


# -- reading ------------------------------------------------------------------------------------------


def read_header(source: str, *, first_line: int = 1) -> Header:
    """The header written as YAML ``source``; ``first_line`` is its line in the text, for messages."""
    data = _plain_yaml(source, first_line)
    if not isinstance(data, dict):
        raise ReportError("header: must be a map of keys")
    return _validated(_empty_values(data))


def validated(header: Header) -> Header:
    """``header`` checked again: a copy made with ``model_copy(update=…)`` skips validation."""
    # A copy may hold a list where a tuple is declared; that is for the validation to judge, not for a warning.
    return _validated(header.model_dump(warnings=False))


def _validated(data: Mapping[str, Any]) -> Header:
    try:
        return Header.model_validate(data)
    except ValidationError as error:
        raise ReportError(_message(error)) from None


#: Pydantic's wording for the refusals a person meets most.
_REASONS = {
    "extra_forbidden": "unknown key",
    "missing": "is required",
    "string_type": "must be text (put the value in quotes)",
    "float_type": "must be a number",
    "finite_number": "must be a number",
    "model_type": "must be a map of keys",
    "model_attributes_type": "must be a map of keys",
    "dict_type": "must be a map of keys",
    "tuple_type": "must be a list",
}
_SUBJECT = re.compile(r"^(?:Input|String|Tuple|List|Dictionary|Value) should ")
_COUNTED = re.compile(r" after validation, not \d+$")


def _message(error: ValidationError) -> str:
    """``key: reason`` for the first problem, e.g. ``layout.size: must be less than or equal to 14``."""
    first = error.errors(include_url=False, include_context=False, include_input=False)[0]
    reason = _REASONS.get(first["type"])
    if reason is None:
        reason = _COUNTED.sub("", _SUBJECT.sub("must ", first["msg"].removeprefix("Value error, ")))
    location = list(first["loc"])
    if location and location[-1] == "[key]":
        # A map's own key failed: the map is where it is, the key is what is wrong.
        reason = f'the key "{location[-2]}" {reason}'
        del location[-2:]
    path = ""
    for part in location:
        path += f"[{part}]" if isinstance(part, int) else f".{part}" if path else str(part)
    return f"{path or 'header'}: {reason}"


def _plain_yaml(source: str, first_line: int) -> Any:
    try:
        _refuse_beyond_plain(source)
        data = yaml.safe_load(source)
    except yaml.MarkedYAMLError as error:
        line = f"line {error.problem_mark.line + first_line}: " if error.problem_mark else ""
        raise ReportError(f"header: not valid YAML ({line}{error.problem or 'cannot be read'})") from None
    except yaml.YAMLError:
        raise ReportError("header: not valid YAML (a character that cannot be read)") from None
    _refuse_other_types(data, "")
    return data


def _refuse_beyond_plain(source: str) -> None:
    """Refuses what ``safe_load`` would accept but a header never holds.

    An alias makes a small text stand for a huge value (and ``safe_load`` builds
    it), a repeated key silently drops one of its values, a tag changes a type,
    a merge key (``<<``) copies another map: none of them is a plain scalar,
    list or map.
    """
    documents = 0
    #: One entry per open collection: the keys of a map so far, ``None`` for a list.
    open_keys: list[set[str] | None] = []
    #: Whether the next node of the innermost map is a key.
    key_next: list[bool] = []
    for event in yaml.parse(source, Loader=yaml.SafeLoader):
        if isinstance(event, yaml.DocumentStartEvent):
            documents += 1
            if documents > 1 or event.version or event.tags:
                raise ReportError("header: must be one plain YAML document")
        if getattr(event, "anchor", None) is not None:
            raise ReportError("header: anchors and aliases (& and *) are not accepted")
        if getattr(event, "tag", None) is not None:
            raise ReportError("header: tags (!) are not accepted")
        if isinstance(event, yaml.CollectionEndEvent):
            open_keys.pop()
            key_next.pop()
            continue
        if not isinstance(event, yaml.NodeEvent):
            continue
        is_key = bool(open_keys) and open_keys[-1] is not None and key_next[-1]
        if open_keys and open_keys[-1] is not None:
            key_next[-1] = not key_next[-1]
        if isinstance(event, yaml.ScalarEvent):
            keys = open_keys[-1] if is_key else None
            if keys is not None:
                if event.value == "<<" and event.implicit[0]:
                    raise ReportError("header: merge keys (<<) are not accepted")
                if event.value in keys:
                    raise ReportError(f"header: the key {event.value} is written twice")
                keys.add(event.value)
            continue
        if is_key:
            raise ReportError("header: a key must be text")
        if len(open_keys) >= _MAX_DEPTH:
            raise ReportError("header: values are nested too deep")
        open_keys.append(set() if isinstance(event, yaml.MappingStartEvent) else None)
        key_next.append(True)


def _refuse_other_types(value: Any, path: str) -> None:
    """Only text, numbers, booleans, empty values, lists and maps with text keys go on to the models."""
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ReportError(f"{path or 'header'}: the key {key} must be text (put it in quotes)")
            _refuse_other_types(item, f"{path}.{key}" if path else key)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            _refuse_other_types(item, f"{path}[{index}]")
    elif value is not None and not isinstance(value, str | int | float | bool):
        # ``2026-12-25`` unquoted is a date to YAML.
        raise ReportError(f"{path or 'header'}: must be text (put the value in quotes)")


_COLLECTION_KEYS = frozenset({"students", "front", "abbreviations", "references"})


def _empty_values(data: dict[str, Any]) -> dict[str, Any]:
    """An empty value (``course:``) is a present, empty text, and an empty collection where one is expected.

    In the models ``None`` means the key is absent, which a key written without a
    value is not: it is on the cover, still to fill in.
    """
    out: dict[str, Any] = {}
    for key, value in data.items():
        if value is None:
            if key in _COLLECTION_KEYS:
                continue
            value = ""
        elif key == "students" and isinstance(value, list):
            value = [_filled(student) for student in value]
        elif key == "references" and isinstance(value, dict):
            value = {name: _filled(reference) for name, reference in value.items()}
        elif key == "abbreviations":
            value = _filled(value)
        out[key] = value
    return out


def _filled(value: Any) -> Any:
    if not isinstance(value, dict):
        return value
    return {key: "" if item is None else item for key, item in value.items()}


# -- writing ------------------------------------------------------------------------------------------


def dump_header(header: Header) -> str:
    """The header as YAML lines (each ending in a line feed), in the subset the module docstring describes."""
    return "".join(f"{line}\n" for line in _lines(header))


def _lines(header: Header) -> Iterator[str]:
    yield f"report: {header.report}"
    yield f"type: {_scalar(header.type)}"
    yield f"language: {header.language}"
    for key in ("school", "faculty", "kind_label", "course", "title", "supervisor", "class_code"):
        yield from _text_line(header, key)
    if header.students:
        yield "students:"
        for student in header.students:
            yield f"  - {_flow_map(student.model_dump())}"
    yield from _text_line(header, "place_date")
    yield from _text_line(header, "logo")
    yield from _text_line(header, "draft")
    yield f"layout: {_flow_map(header.layout.model_dump())}"
    yield f"front: [{', '.join(header.front)}]"
    for key in FRONT_TEXTS:
        yield from _text_line(header, key)
    if header.abbreviations:
        yield "abbreviations:"
        for short, meaning in header.abbreviations.items():
            yield f"  {_scalar(short)}: {_scalar(meaning)}"
    if header.references:
        yield "references:"
        for name, reference in header.references.items():
            yield f"  {_scalar(name)}: {_flow_map(reference.model_dump(exclude_none=True))}"
    yield from _text_line(header, "ai_statement")


def _text_line(header: Header, key: str) -> Iterator[str]:
    value = getattr(header, key)
    if value is not None:
        yield f"{key}: {_scalar(value)}"


def _flow_map(values: Mapping[str, Any]) -> str:
    return "{" + ", ".join(f"{key}: {_value(key, value)}" for key, value in values.items()) + "}"


def _value(key: str, value: str | float) -> str:
    if isinstance(value, str):
        return _scalar(value)
    # A font size reads as "13"; a spacing or a margin keeps its decimal ("3.0") so it is seen to be a measure.
    return f"{value:g}" if key == "size" else repr(float(value))


def _scalar(text: str) -> str:
    return text if _is_plain(text) else _quoted(text)


def _is_plain(text: str) -> bool:
    return (
        bool(text)
        and (text[0].isalpha() or text[0] == "/")
        and text == text.strip()
        and not _PLAIN_BREAKERS.search(text)
        and text.lower() not in _RESERVED_WORDS
    )


def _quoted(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\t", "\\t")
    return f'"{escaped}"'

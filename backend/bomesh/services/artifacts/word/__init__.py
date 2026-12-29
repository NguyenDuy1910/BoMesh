"""Word documents of exported artifacts (ExportArtifact, ``api_design.md`` §7).

- :mod:`.base` — the look, defined once in styles: page, fonts for every
  script slot, list definitions, tables, fields. Every renderer starts from
  ``new_document``.
- :mod:`.inline` — Markdown inline text as runs: emphasis, code, a link as
  its label, gaps highlighted, ``$latex$`` as an equation, and handlers for a
  document type's own notations.
- :mod:`.math` — LaTeX → Office Math.
- :mod:`.markdown` — any ordinary Markdown text as a document.
- :mod:`.quiz` — a quiz as an exam paper with its answer key.
- :mod:`.pdf` — a Word file as PDF through the converter.

A new document type is one more module built on :mod:`.base` and
:mod:`.inline`; nothing here knows the types that exist.
"""

from bomesh.services.artifacts.word.base import PageLook, new_document
from bomesh.services.artifacts.word.inline import InlineWriter, Look, TextPattern
from bomesh.services.artifacts.word.markdown import markdown_docx, write_markdown
from bomesh.services.artifacts.word.math import latex_to_omml
from bomesh.services.artifacts.word.pdf import docx_to_pdf
from bomesh.services.artifacts.word.quiz import quiz_docx

__all__ = [
    "InlineWriter",
    "Look",
    "PageLook",
    "TextPattern",
    "docx_to_pdf",
    "latex_to_omml",
    "markdown_docx",
    "new_document",
    "quiz_docx",
    "write_markdown",
]

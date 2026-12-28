"""A student report as text: the only form a report is stored in.

A report is a ``DRAFT`` artifact whose Markdown revision opens with a YAML
header holding ``report: 1`` (the cover, the layout, the front parts, the
references), followed by the body: headings, paragraphs, lists, code, tables
and figures. Numbers are never stored; they are computed here, like the list
of what the author still has to fill in. Everything in this package is pure:
no I/O, no model, no database, no Word.

``header`` reads and writes the header, ``text`` splits and joins the two
halves, ``body`` reads the blocks, ``inline`` the marks in their prose,
``outline`` sections, numbers and the fixed words, ``edit`` the changes that
keep every other byte, ``checklist`` what is still missing.
"""

from bomesh.services.artifacts.report.body import Block, blocks
from bomesh.services.artifacts.report.checklist import Check, checks
from bomesh.services.artifacts.report.edit import replace_block, replace_section_text, section_markdown
from bomesh.services.artifacts.report.header import (
    FRONT_PARTS,
    Header,
    Layout,
    Reference,
    ReportError,
    Student,
    layout_schema,
)
from bomesh.services.artifacts.report.inline import GAP
from bomesh.services.artifacts.report.outline import Numbering, Section, labels, numbering, sections
from bomesh.services.artifacts.report.text import (
    ReportText,
    is_report,
    new_report,
    parse,
    serialize,
    with_body,
    with_header,
)

__all__ = [
    "FRONT_PARTS",
    "GAP",
    "Block",
    "Check",
    "Header",
    "Layout",
    "Numbering",
    "Reference",
    "ReportError",
    "ReportText",
    "Section",
    "Student",
    "blocks",
    "checks",
    "is_report",
    "labels",
    "layout_schema",
    "new_report",
    "numbering",
    "parse",
    "replace_block",
    "replace_section_text",
    "section_markdown",
    "sections",
    "serialize",
    "with_body",
    "with_header",
]

"""Changes to one place of a report's body that leave every other byte alone.

A section's own text is what lies between its heading and the next heading of
any level; a block is addressed by its 1-based position in that text. New text
never changes the outline: a heading in it, or a code block left open that
would swallow the headings below, is refused. Pure: no I/O.
"""

from __future__ import annotations

from bomesh.services.artifacts.report.body import Block, parse_blocks
from bomesh.services.artifacts.report.header import ReportError
from bomesh.services.artifacts.report.outline import Section, sections_of
from bomesh.services.artifacts.report.text import ReportText, with_body

_BLANK = " \t\r\n"


def section_markdown(report: ReportText, index: int) -> str:
    """The own text of section ``index`` as written, without its heading; empty for an empty section."""
    own = _section(parse_blocks(report.body), index).blocks
    return report.body[own[0].start : own[-1].end] if own else ""


def replace_section_text(report: ReportText, index: int, markdown: str) -> ReportText:
    """``report`` with the own text of section ``index`` replaced; its heading and deeper sections stay."""
    body = report.body
    blocks = parse_blocks(body)
    section = _section(blocks, index)
    text = _trimmed(markdown)
    if section.blocks:
        first, last = section.blocks[0], section.blocks[-1]
        # Emptied, the section keeps only the blank lines that set it apart from what follows.
        changed = body[: first.start if text else section.heading.end] + text + body[last.end :]
    elif text:
        following = next((block.start for block in blocks if block.start > section.heading.end), None)
        after = "\n" if following is None else f"\n\n{body[following:]}"
        changed = f"{body[: section.heading.end]}\n\n{text}{after}"
    else:
        return report
    return _with_same_outline(report, blocks, changed)


def replace_block(report: ReportText, index: int, block: int, markdown: str) -> ReportText:
    """``report`` with block ``block`` (1-based) of section ``index`` replaced; empty text removes the block."""
    body = report.body
    blocks = parse_blocks(body)
    own = _section(blocks, index).blocks
    if not 1 <= block <= len(own):
        raise ReportError(f"section {index} has {len(own)} blocks: there is no block {block}")
    target = own[block - 1]
    text = _trimmed(markdown)
    if text:
        changed = body[: target.start] + text + body[target.end :]
    elif (following := next((other.start for other in blocks if other.start > target.start), None)) is not None:
        # The block goes with the blank lines after it.
        changed = body[: target.start] + body[following:]
    else:
        # The last block of the body goes with the blank lines before it.
        before = max((other.end for other in blocks if other.end <= target.start), default=0)
        changed = body[:before] + body[target.end :]
    return _with_same_outline(report, blocks, changed)


def _section(blocks: tuple[Block, ...], index: int) -> Section:
    found = sections_of(blocks)
    if not 1 <= index <= len(found):
        raise ReportError(f"the report has {len(found)} sections: there is no section {index}")
    return found[index - 1]


def _trimmed(markdown: str) -> str:
    """New text without the blank lines around it, with line feeds only."""
    lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    while lines and not lines[0].strip(_BLANK):
        del lines[0]
    return "\n".join(lines).rstrip(_BLANK)


def _with_same_outline(report: ReportText, before: tuple[Block, ...], body: str) -> ReportText:
    headings = [block.text for block in parse_blocks(body) if block.kind == "heading"]
    if headings != [block.text for block in before if block.kind == "heading"]:
        raise ReportError("the text would change the outline: it holds a heading or a code block left open")
    return with_body(report, body)

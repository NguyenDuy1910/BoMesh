"""Builds the standard report template: every rule lives in Word styles, sections and fields."""
import sys
from dataclasses import dataclass
from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH as AL, WD_LINE_SPACING, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor



@dataclass(frozen=True)
class Layout:
    """What departments differ on. Everything else in the template is shared."""
    font: str = "Times New Roman"
    size: float = 13
    line: float = 1.5
    top: float = 2.5
    bottom: float = 2.5
    left: float = 3.0
    right: float = 2.0
    page_number: str = "bottom-center"  # bottom-center | bottom-right | top-center | top-right
    header: str = "chapter"  # chapter | title | none
    chapter_word: str = "CHƯƠNG"

    @property
    def width(self) -> float: return 21 - self.left - self.right


def el(tag, **attrs):
    node = OxmlElement(tag)
    for key, value in attrs.items():
        node.set(qn("w:" + key), str(value))
    return node


def field(paragraph, code, shown="", dirty=False):
    """A complex field with its cached result, so it reads right before Word updates it."""
    for kind in ("begin", "code", "separate", "text", "end"):
        run = paragraph.add_run(shown if kind == "text" else "")
        if kind == "code":
            node = el("w:instrText"); node.set(qn("xml:space"), "preserve"); node.text = f" {code} "
            run._r.append(node)
        elif kind != "text":
            run._r.append(el("w:fldChar", fldCharType=kind))


def style(doc, look, name, base=None, size=None, bold=False, italic=False, caps=False, align=None, before=0, after=0,
          line=None, first=0.0, left=0.0, keep_next=False, page_break=False, nxt=None, outline=None):
    try:
        s = doc.styles[name]
    except KeyError:
        s = doc.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
    if base is not None:
        s.base_style = doc.styles[base] if base else None
    f, line, size, FONT = s.font, line or look.line, size or look.size, look.font
    f.name, f.size, f.bold, f.italic, f.all_caps = FONT, Pt(size), bold, italic, caps
    f.color.rgb = RGBColor(0, 0, 0)
    fonts = s.element.get_or_add_rPr().get_or_add_rFonts()
    for a in list(fonts.attrib):
        if "Theme" in a: del fonts.attrib[a]
    for a in ("ascii", "hAnsi", "eastAsia", "cs"): fonts.set(qn("w:" + a), FONT)
    p = s.paragraph_format
    p.space_before, p.space_after, p.line_spacing = Pt(before), Pt(after), line
    p.first_line_indent, p.left_indent = Cm(first), Cm(left)
    p.keep_with_next, p.page_break_before, p.widow_control = keep_next, page_break, True
    if align is not None: p.alignment = align
    if nxt: s.next_paragraph_style = doc.styles[nxt]
    s.quick_style, s.hidden = True, False
    if outline is not None: s.element.get_or_add_pPr().append(el("w:outlineLvl", val=outline))
    return s


def heading_numbering(doc, look):
    """CHƯƠNG 1. / 1.1. / 1.1.1. as one multilevel list tied to Heading 1-3; a bullet and a numbered list."""
    root = doc.part.numbering_part.element
    for child in list(root): root.remove(child)
    levels = [(f"{look.chapter_word} %1.", 1), ("%1.%2.", 2), ("%1.%2.%3.", 3)]
    xml = "".join(
        f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="Heading{n}"/>'
        f'<w:suff w:val="space"/><w:lvlText w:val="{text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="0" w:firstLine="0"/></w:pPr></w:lvl>'
        for i, (text, n) in enumerate(levels))
    root.append(parse_xml(f'<w:abstractNum {nsdecls("w")} w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>{xml}</w:abstractNum>'))
    for number, fmt, text in ((2, "bullet", "–"), (3, "decimal", "%1.")):
        root.append(parse_xml(
            f'<w:abstractNum {nsdecls("w")} w:abstractNumId="{number}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/>'
            f'<w:numFmt w:val="{fmt}"/><w:lvlText w:val="{text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="964" w:hanging="397"/></w:pPr></w:lvl></w:abstractNum>'))
    for number in (1, 2, 3):
        root.append(parse_xml(f'<w:num {nsdecls("w")} w:numId="{number}"><w:abstractNumId w:val="{number}"/></w:num>'))
    for name, num, lvl in (("Heading 1", 1, 0), ("Heading 2", 1, 1), ("Heading 3", 1, 2), ("List Bullet", 2, 0), ("List Number", 3, 0)):
        ppr = doc.styles[name].element.get_or_add_pPr()
        for old in ppr.findall(qn("w:numPr")): ppr.remove(old)
        node = el("w:numPr"); node.append(el("w:ilvl", val=lvl)); node.append(el("w:numId", val=num))
        ppr._insert_numPr(node)


def page(section, look, start=None, fmt=None):
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.top_margin, section.bottom_margin = Cm(look.top), Cm(look.bottom)
    section.left_margin, section.right_margin = Cm(look.left), Cm(look.right)
    section.header_distance = section.footer_distance = Cm(1.25)
    if fmt:
        pr = section._sectPr
        for old in pr.findall(qn("w:pgNumType")): pr.remove(old)
        node = el("w:pgNumType", fmt=fmt)
        if start: node.set(qn("w:start"), str(start))
        pr.insert_element_before(node, "w:cols", "w:docGrid")


def running(section, look, words):
    """Header words and the page number, each only where the layout asks for it."""
    section.header.is_linked_to_previous = section.footer.is_linked_to_previous = False
    top, bottom = section.header.paragraphs[0], section.footer.paragraphs[0]
    top.style, bottom.style = "Header", "Footer"
    edge, side = look.page_number.split("-")
    number = bottom if edge == "bottom" else top
    number.alignment = AL.CENTER if side == "center" else AL.RIGHT
    if look.header != "none":
        line = section.header.add_paragraph(style="Header") if number is top else top
        words(line); line.alignment = AL.RIGHT
        border = el("w:pBdr"); border.append(el("w:bottom", val="single", sz=4, space=4, color="808080"))
        line._p.get_or_add_pPr().insert_element_before(border, "w:shd", "w:tabs", "w:spacing", "w:ind", "w:jc", "w:rPr")
    field(number, "PAGE", "1")


def build(look=Layout()):
    doc = Document()
    for p in list(doc.paragraphs): p._p.getparent().remove(p._p)
    J, C, L, R = AL.JUSTIFY, AL.CENTER, AL.LEFT, AL.RIGHT
    style(doc, look, "Normal", size=13)
    style(doc, look, "Body Text", "Normal", align=J, first=1.0, after=6)
    style(doc, look, "Heading 1", "Normal", 16, True, caps=True, align=C, after=18, line=1.3, keep_next=True, page_break=True, nxt="Body Text")
    style(doc, look, "Heading 2", "Normal", 14, True, align=L, before=12, after=6, line=1.3, keep_next=True, nxt="Body Text")
    style(doc, look, "Heading 3", "Normal", 13, True, True, align=L, before=8, after=4, line=1.3, keep_next=True, nxt="Body Text")
    style(doc, look, "Front Heading", "Normal", 16, True, caps=True, align=C, after=18, line=1.3, keep_next=True, page_break=True, nxt="Body Text")
    style(doc, look, "List Bullet", "Normal", align=J, after=3, left=1.7, first=-.7); style(doc, look, "List Number", "Normal", align=J, after=3, left=1.7, first=-.7)
    style(doc, look, "Caption", "Normal", 12, italic=True, align=C, before=6, after=6, line=1.2)
    style(doc, look, "Figure", "Normal", align=C, before=8, line=1.0, keep_next=True)
    style(doc, look, "Table Text", "Normal", 12, align=L, before=3, after=3, line=1.15)
    style(doc, look, "Reference", "Normal", align=J, after=6, line=1.3, first=-1.0, left=1.0)
    style(doc, look, "Note", "Normal", 13, align=J, after=6)
    for lvl, left in ((1, 0), (2, .6), (3, 1.2)):
        s = style(doc, look, f"TOC {lvl}", "Normal", 13, bold=lvl == 1, caps=lvl == 1, left=left, after=3, line=1.3)
        s.paragraph_format.tab_stops.add_tab_stop(Cm(look.width), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
    s = style(doc, look, "Table of Figures", "Normal", 13, after=3, line=1.3)
    s.paragraph_format.tab_stops.add_tab_stop(Cm(look.width), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
    style(doc, look, "Header", "Normal", 11, italic=True, align=R, line=1.0); style(doc, look, "Footer", "Normal", 12, align=C, line=1.0)
    for name in ("Header", "Footer"):
        ppr = doc.styles[name].element.pPr
        for t in ppr.findall(qn("w:tabs")): ppr.remove(t)
    style(doc, look, "Cover", "Normal", 14, align=C, line=1.3); style(doc, look, "Cover Title", "Normal", 20, True, caps=True, align=C, line=1.3)
    style(doc, look, "Cover Kind", "Normal", 18, True, caps=True, align=C, line=1.3)
    heading_numbering(doc, look)

    def say(text, name, bold=None, before=None, after=None):
        p = doc.add_paragraph(style=name); run = p.add_run(text); run.bold = bold
        if before is not None: p.paragraph_format.space_before = Pt(before)
        if after is not None: p.paragraph_format.space_after = Pt(after)
        return p

    cover = doc.sections[0]; page(cover, look)
    pr = cover._sectPr
    borders = el("w:pgBorders", offsetFrom="text")
    for side in ("top", "left", "bottom", "right"): borders.append(el(f"w:{side}", val="double", sz=6, space=12, color="000000"))
    pr.insert_element_before(borders, "w:lnNumType", "w:pgNumType", "w:cols", "w:docGrid")
    say("{{school}}", "Cover", True); say("{{faculty}}", "Cover", True, after=24)
    say("{{logo}}", "Cover", after=44)
    say("{{kind_label}}", "Cover Kind", after=4); say("Môn học: {{course}}", "Cover", after=48)
    say("Đề tài", "Cover", True, after=2); say("{{title}}", "Cover Title", after=60)
    say("{{details}}", "Cover", after=0)
    last = say("{{place_date}}", "Cover", True)  # a frame keeps place and date at the foot of the page
    last._p.get_or_add_pPr().insert_element_before(
        el("w:framePr", w=int(look.width * 567), hSpace=0, wrap="notBeside", vAnchor="margin", hAnchor="margin", xAlign="center", yAlign="bottom"),
        "w:widowControl", "w:numPr", "w:spacing", "w:ind", "w:jc", "w:rPr")

    front = doc.add_section(WD_SECTION.NEW_PAGE); page(front, look, 1, "lowerRoman")
    for old in front._sectPr.findall(qn("w:pgBorders")): front._sectPr.remove(old)
    running(front, look, lambda p: p.add_run("{{running_title}}"))
    doc.add_paragraph("{{front}}", style="Normal")
    body = doc.add_section(WD_SECTION.NEW_PAGE); page(body, look, 1, "decimal")
    chapter = lambda p: field(p, 'STYLEREF "Heading 1"', "{{chapter}}")
    running(body, look, chapter if look.header == "chapter" else lambda p: p.add_run("{{running_title}}"))
    doc.add_paragraph("{{body}}", style="Normal")
    doc.settings.element.find(qn('w:zoom')).set(qn('w:percent'), '100')
    props = doc.core_properties; props.title, props.author, props.language = "Mẫu báo cáo chuẩn", "", "vi-VN"
    lang = doc.styles.element.find(f'.//{qn("w:rPrDefault")}//{qn("w:lang")}')
    if lang is not None: lang.set(qn("w:val"), "vi-VN")
    return doc


if __name__ == "__main__": build().save(sys.argv[1])

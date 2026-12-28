"""Markdown with a small header -> an editable Word report, laid out by a .docx template.

Reference implementation. The template owns every look; this file only places content into its styles.
"""
from __future__ import annotations
import copy, re, subprocess, sys, tempfile
from dataclasses import dataclass, field as dfield
from pathlib import Path
import yaml
from docx.oxml.ns import qn
from docx.shared import Cm, Pt
from docx.table import Table
from docx.text.paragraph import Paragraph
from markdown_it import MarkdownIt
from pypdf import PdfReader
from make_template import Layout, build as build_template, el, field

GAP = re.compile(r"(\[(?:CẦN BỔ SUNG|Họ tên|Mã lớp)[^\]]*\])")
CITE = re.compile(r"\[@([\w-]+)\]")
CROSS = re.compile(r"\[#([\w-]+)\]")  # [#erd] in a sentence -> "Hình 2.1", a REF field in Word
NAMED = re.compile(r"\s*\{#([\w-]+)\}\s*$")  # {#erd} at the end of a caption
FRONT = {"contents": "Mục lục", "figures": "Danh mục hình", "tables": "Danh mục bảng",
         "abbreviations": "Danh mục chữ viết tắt", "assignments": "Bảng phân công nhiệm vụ", "declaration": "Lời cam đoan",
         "acknowledgements": "Lời cảm ơn", "summary": "Tóm tắt", "supervisor_comments": "Nhận xét của giảng viên"}


@dataclass
class Marks:
    """What the contents lists need: (level, text, bookmark) and captions; pages come from a first render."""
    headings: list = dfield(default_factory=list)
    captions: dict = dfield(default_factory=lambda: {"Hình": [], "Bảng": []})


class Writer:
    def __init__(self, source: str, pages: dict[str, str] | None = None, *, folder: Path = Path(), live: bool = True):
        self.folder = folder
        # LibreOffice cannot evaluate STYLEREF \\s, so the copy it prints carries plain caption numbers.
        self.live = live
        head, body = re.match(r"---\n(.*?)\n---\n(.*)", source, re.S).groups()
        self.meta, self.tokens = yaml.safe_load(head), MarkdownIt("commonmark").enable("table").parse(body)
        self.look = Layout(**(self.meta.get("layout") or {}))
        self.doc, self.pages, self.marks = build_template(self.look), pages or {}, Marks()
        self.names = self.number_captions()
        self.cites: list[str] = []; self.listed = False
        self.chapter, self.counts, self.ids = 0, {"Hình": 0, "Bảng": 0}, 0

    def number_captions(self) -> dict[str, str]:
        """Label of every named figure and table, read ahead so a sentence can point forward."""
        names, chapter, counts = {}, 0, {}
        for i, t in enumerate(self.tokens):
            if t.type == "heading_open" and t.tag == "h1" and not self.tokens[i + 1].content.endswith("{-}"): chapter += 1; counts = {}
            image = next((c for c in t.children or () if c.type == "image"), None)
            kind = "Hình" if image is not None else "Bảng" if t.type == "inline" and t.content.startswith("Bảng: ") else None
            if kind:
                counts[kind] = counts.get(kind, 0) + 1
                name = NAMED.search(image.content if image is not None else t.content)
                if name: names[name[1]] = f"{kind} {chapter}.{counts[kind]}"
        return names

    # -- placing blocks ---------------------------------------------------------------------
    def slot(self, name) -> Paragraph:
        return next(p for p in self.doc.paragraphs if p.text.strip() == "{{%s}}" % name)

    def para(self, style, text="") -> Paragraph:
        p = self.doc.add_paragraph(style=style); self.at._p.addprevious(p._p)
        if text: self.inline(p, text)
        return p

    def table(self, rows, widths, header=True, grid=True) -> Table:
        t = self.doc.add_table(len(rows), len(rows[0])); t.autofit = False; t.alignment = 1
        if grid: t.style = "Table Grid"
        self.at._p.addprevious(t._tbl)
        for col, w in zip(t._tbl.tblGrid.findall(qn("w:gridCol")), widths): col.set(qn("w:w"), str(int(w * 567)))
        for r, row in enumerate(rows):
            pr = t.rows[r]._tr.get_or_add_trPr(); pr.append(el("w:cantSplit"))
            if header and r == 0: pr.append(el("w:tblHeader"))
            for c, text in enumerate(row):
                cell = t.cell(r, c); cell.width = Cm(widths[c]); cell.vertical_alignment = 1
                p = cell.paragraphs[0]; p.style = "Table Text"; self.inline(p, text)
                p.paragraph_format.keep_with_next = grid and r < len(rows) - 1 and len(rows) <= 12  # short tables stay whole
                if header and r == 0:
                    p.alignment = 1
                    for run in p.runs: run.bold = True
                    cell._tc.get_or_add_tcPr().insert_element_before(el("w:shd", val="clear", color="auto", fill="EDEDED"), "w:vAlign")
        return t

    def mark(self, p) -> str:
        self.ids += 1; name = f"_Toc{900000 + self.ids}"
        start, end = el("w:bookmarkStart", id=self.ids, name=name), el("w:bookmarkEnd", id=self.ids)
        first = p._p.pPr
        first.addnext(start) if first is not None else p._p.insert(0, start)
        p._p.append(end); return name

    def run(self, p, text, bold=None, italic=None, code=False):
        for part in GAP.split(text):
            if not part: continue
            r = p.add_run(part); r.bold, r.italic = bold, italic
            if GAP.fullmatch(part): r.font.highlight_color = 7
            if code: r.font.name, r.font.size = "Courier New", Pt(11)

    def inline(self, p, text):
        bold = italic = None
        for t in MarkdownIt().parseInline(text)[0].children:
            if t.type == "strong_open": bold = True
            elif t.type == "strong_close": bold = None
            elif t.type == "em_open": italic = True
            elif t.type == "em_close": italic = None
            elif t.type == "code_inline": self.run(p, t.content, code=True)
            elif t.type in ("softbreak", "hardbreak"): self.run(p, " ")
            elif t.type == "text":
                for i, part in enumerate(CITE.split(t.content)):
                    if i % 2 == 0:
                        for k, piece in enumerate(CROSS.split(part)):
                            if k % 2 == 0: self.run(p, piece, bold, italic)
                            elif piece not in self.names: raise ValueError(f"unknown figure or table {piece}")
                            elif self.live: field(p, f"REF fig_{piece} \\h", self.names[piece])
                            else: self.run(p, self.names[piece], bold, italic)
                        continue
                    if part not in self.meta["references"]: raise ValueError(f"unknown source {part}")
                    if part not in self.cites: self.cites.append(part)
                    link = el("w:hyperlink", anchor=f"ref_{part}"); r = p.add_run(f"[{self.cites.index(part) + 1}]")
                    p._p.append(link); link.append(r._r)

    def caption(self, kind, text):
        self.counts[kind] += 1; n = f"{self.chapter}.{self.counts[kind]}"
        name = NAMED.search(text); text = NAMED.sub("", text)
        p = self.para("Caption")
        if name: self.ids += 1; label = self.ids; p._p.append(el("w:bookmarkStart", id=label, name=f"fig_{name[1]}"))
        p.add_run(f"{kind} ")
        if self.live:
            field(p, "STYLEREF 1 \\s", str(self.chapter)); p.add_run(".")
            field(p, f"SEQ {kind} \\* ARABIC \\s 1", str(self.counts[kind]))
        else: p.add_run(n)
        if name: p._p.append(el("w:bookmarkEnd", id=label))
        p.add_run(". "); self.inline(p, text)
        self.marks.captions[kind].append((f"{kind} {n}. {text}", self.mark(p)))
        p.paragraph_format.keep_with_next = kind == "Bảng"

    def heading(self, level, text):
        plain = text.endswith("{-}"); text = text.removesuffix("{-}").strip()
        p = self.para(f"Heading {level}", text); number = ""
        if plain: # same style, so contents and the running header still pick it up; only the number is off
            node = el("w:numPr"); node.append(el("w:ilvl", val=0)); node.append(el("w:numId", val=0)); p._p.get_or_add_pPr()._insert_numPr(node)
        else:
            if level == 1: self.chapter += 1; self.counts = dict.fromkeys(self.counts, 0); self.sub = [0, 0]
            elif level == 2: self.sub = [self.sub[0] + 1, 0]
            else: self.sub[1] += 1
            number = [f"{self.look.chapter_word} {self.chapter}. ", f"{self.chapter}.{self.sub[0]}. ", f"{self.chapter}.{self.sub[0]}.{self.sub[1]}. "][level - 1]
        self.marks.headings.append((level, number + text, self.mark(p)))

    # -- parts -----------------------------------------------------------------------------
    def body(self):
        self.at = self.slot("body"); tokens, i, pending = self.tokens, 0, None
        lists: list[str] = []
        while i < len(tokens):
            t = tokens[i]
            if t.type == "heading_open" and tokens[i + 1].content.lower().startswith("phụ lục"): self.references()  # appendices come last
            if t.type == "heading_open": self.heading(int(t.tag[1]), tokens[i + 1].content); i += 3; continue
            if t.type in ("bullet_list_open", "ordered_list_open"): lists.append("List Bullet" if t.type[0] == "b" else "List Number")
            elif t.type.endswith("list_close"): lists.pop()
            elif t.type == "fence":
                box = self.table([[""]], [self.look.width - .5], header=False); cell = box.cell(0, 0).paragraphs[0]; cell.paragraph_format.line_spacing = 1.0
                for k, line in enumerate(t.content.rstrip("\n").split("\n")):
                    r = cell.add_run(line); r.font.name, r.font.size = "Courier New", Pt(10.5)
                    if k < t.content.rstrip("\n").count("\n"): r.add_break()
                self.para("Body Text").paragraph_format.space_after = Pt(0)
            elif t.type == "inline":
                image = next((c for c in t.children if c.type == "image"), None)
                if image is not None:
                    if image.attrs["src"]:
                        self.para("Figure").add_run().add_picture(str(self.folder / image.attrs["src"]), width=Cm(13))
                        self.caption("Hình", image.content); i += 1; continue
                    box = self.table([["[CẦN BỔ SUNG: chèn hình tại đây]"]], [13], header=False)
                    box.rows[0].height = Cm(5); box.cell(0, 0).paragraphs[0].alignment = 1; box.cell(0, 0).paragraphs[0].paragraph_format.keep_with_next = True
                    self.caption("Hình", image.content)
                elif t.content.startswith("Bảng: "): self.caption("Bảng", t.content[6:])
                else: self.para(lists[-1] if lists else "Body Text", t.content)
            elif t.type == "table_open":
                rows, end = [], next(k for k in range(i, len(tokens)) if tokens[k].type == "table_close")
                for c in tokens[i:end]:
                    if c.type == "tr_open": rows.append([])
                    elif c.type == "inline": rows[-1].append(c.content)
                size = [max(8, min(45, max(len(r[k]) for r in rows))) for k in range(len(rows[0]))]
                self.table(rows, [(self.look.width - .5) * s / sum(size) for s in size]); self.para("Body Text").paragraph_format.space_after = Pt(0); i = end
            i += 1
        self.references(); self.at._p.getparent().remove(self.at._p)

    def references(self):
        if self.listed or not self.cites: return
        self.listed = True
        if self.meta.get("ai_statement"): self.heading(2, "Khai báo sử dụng AI {-}"); self.para("Body Text", self.meta["ai_statement"])
        self.heading(1, "Tài liệu tham khảo {-}")
        for n, key in enumerate(self.cites, 1):
            p = self.para("Reference"); p.add_run(f"[{n}]\t"); self.inline(p, self.meta["references"][key]["text"])
            p.paragraph_format.tab_stops.add_tab_stop(Cm(1)); self.ids += 1
            p._p.pPr.addnext(el("w:bookmarkStart", id=self.ids, name=f"ref_{key}")); p._p.append(el("w:bookmarkEnd", id=self.ids))

    def contents(self, code, entries):
        """A real Word field around entries already filled in, so it is right at once and updates with F9."""
        for k, (style, text, name) in enumerate(entries):
            p = self.para(style)
            if k == 0:
                for kind in ("begin", None, "separate"):
                    r = p.add_run()
                    if kind: r._r.append(el("w:fldChar", fldCharType=kind))
                    else: node = el("w:instrText"); node.set(qn("xml:space"), "preserve"); node.text = f" {code} "; r._r.append(node)
            link = el("w:hyperlink", anchor=name, history=1); p._p.append(link); before = len(p._p)
            p.add_run(text + "\t"); field(p, f"PAGEREF {name} \\h", self.pages.get(name, "1"))
            for node in list(p._p)[before:]: link.append(node)
            if k == len(entries) - 1: p.add_run()._r.append(el("w:fldChar", fldCharType="end"))

    def front(self):
        self.at = self.slot("front"); m = self.meta; first = True
        for part in m["front"]:
            figures = {"figures": "Hình", "tables": "Bảng"}.get(part)
            if figures and not self.marks.captions[figures]: continue
            title = self.para("Front Heading", FRONT[part]); title.paragraph_format.page_break_before = not first; first = False
            if part == "contents": self.contents('TOC \\o "1-3" \\h \\z \\u', [(f"TOC {l}", t, b) for l, t, b in self.marks.headings])
            elif figures: self.contents(f'TOC \\h \\z \\c "{figures}"', [("Table of Figures", t, b) for t, b in self.marks.captions[figures]])
            elif part == "abbreviations": self.table([["Chữ viết tắt", "Ý nghĩa"], *[[k, v] for k, v in sorted(m[part].items())]], [4.5, self.look.width - 5])
            elif part == "assignments": self.table([["STT", "Họ và tên", "MSSV", "Nhiệm vụ", "Tỷ lệ"], *[[str(i), s["name"], s["student_id"], s["work"], s["share"]] for i, s in enumerate(m["students"], 1)]], [1.2, 4, 2.4, self.look.width - 9.9, 1.8])
            elif part == "supervisor_comments":
                for _ in range(18):
                    line = self.para("Note"); line.add_run("\t"); line.paragraph_format.tab_stops.add_tab_stop(Cm(self.look.width), 2, 1)
            else:
                for text in str(m.get(part) or "[CẦN BỔ SUNG]").split("\n\n"): self.para("Body Text", text)
        self.at._p.getparent().remove(self.at._p)

    def cover(self):
        m = self.meta; mark = self.slot("logo")
        if m.get("logo"): mark.runs[0].text = ""; mark.runs[0].add_picture(str(self.folder / m["logo"]), height=Cm(2.6))
        else: mark.runs[0].text = "[Logo trường]"; mark.runs[0].font.highlight_color = 7
        self.at = self.slot("details")
        rows = [["Giảng viên hướng dẫn:", m["supervisor"]], ["Lớp học phần:", m["class_code"]]]
        rows += [["Sinh viên thực hiện:" if i == 0 else "", f"{s['name']} – {s['student_id']}"] for i, s in enumerate(m["students"])]
        t = self.table(rows, [5.6, 7.4], header=False, grid=False)
        for row in t.rows:
            for k, cell in enumerate(row.cells):
                for r in cell.paragraphs[0].runs: r.font.size = Pt(14); r.bold = k == 0
        self.at._p.getparent().remove(self.at._p)
        values = {**m, "running_title": m["title"], "chapter": ""}
        parts = [self.doc.element.body] + [x._element for s in self.doc.sections for x in (s.header, s.footer)]
        for part in parts:
            for node in list(part.iter(qn("w:t"))):
                if node.text == "{{school}}":  # a long school name breaks where the student put the bar
                    head, _, tail = m["school"].partition(" | "); node.text = head
                    if tail:
                        br, more = el("w:br"), el("w:t"); more.text = tail; node.addnext(br); br.addnext(more)
                    continue
                node.text = re.sub(r"\{\{(\w+)\}\}", lambda k: str(values.get(k[1], k[0])), node.text or "")
        p = self.doc.core_properties; p.title, p.author, p.subject = m["title"], ", ".join(s["name"] for s in m["students"]), m["course"]

    def build(self): self.body(); self.front(); self.cover(); return self


def pdf_of(docx: Path) -> Path:
    subprocess.run(["soffice", "--headless", "--convert-to", "pdf", "--outdir", str(docx.parent), str(docx)], check=True, capture_output=True)
    return docx.with_suffix(".pdf")


def page_labels(pdf: Path, marks: Marks) -> dict[str, str]:
    """Bookmark -> printed page number. The main part starts at the first heading of the body."""
    norm = lambda s: re.sub(r"\s+", "", s).casefold()
    texts = [norm(p.extract_text()) for p in PdfReader(str(pdf)).pages]
    first = next(i for i, t in enumerate(texts) if norm(marks.headings[0][1]) in t and "....." not in t and i > 1)
    found, at = {}, first
    for _, text, name in marks.headings:
        at = next(i for i in range(at, len(texts)) if norm(text) in texts[i]); found[name] = str(at - first + 1)
    for entries in marks.captions.values():
        for text, name in entries: found[name] = str(next(i for i in range(first, len(texts)) if norm(text) in texts[i]) - first + 1)
    return found


def render(source: str, out: Path, folder: Path = Path()) -> None:
    """Writes ``out`` (Word, live fields) and the same report as PDF beside it."""
    with tempfile.TemporaryDirectory() as tmp:
        draft = Path(tmp) / "draft.docx"
        w = Writer(source, folder=folder, live=False).build(); w.doc.save(draft)
        pages = page_labels(pdf_of(draft), w.marks)
        Writer(source, pages, folder=folder, live=False).build().doc.save(draft)
        out.with_suffix(".pdf").write_bytes(pdf_of(draft).read_bytes())
    Writer(source, pages, folder=folder).build().doc.save(out)


if __name__ == "__main__": render(Path(sys.argv[1]).read_text(), Path(sys.argv[2]), Path(sys.argv[1]).parent)

"""LaTeX formulas as Word equations (Office Math, ``m:oMath``).

The subset school and university material uses: fractions, scripts, roots,
Greek letters, operators and relations, sums / products / integrals with
limits, limits, named functions, ``\\left … \\right`` delimiters, text,
accents, matrices and ``cases``. :func:`latex_to_omml` never raises and
never drops what it was given: a command it does not know prints as its
name, a brace that never closes simply ends, and what is nested deeper than
:data:`MAX_DEPTH` is written as linear text inside the equation.

Pure: a string in, an lxml element out. Every character reaches the XML
through ``.text`` or an attribute value, so a formula is always data.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

from docx.oxml import OxmlElement
from docx.oxml.ns import qn

from bomesh.services.artifacts.word.base import clean

#: The face Word sets equations in; each run names it, as Word itself writes them.
MATH_FONT = "Cambria Math"
#: How deep constructs may nest before the rest prints as linear text (two steps per level).
MAX_DEPTH = 32

_TOKEN = re.compile(r"\\[A-Za-z]+|\\.|\s+|.", re.DOTALL)
#: A stop that stands for "any relation": where the operand of a sum or an integral ends.
_RELATION = "relation"

_GREEK = {
    "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ϵ", "varepsilon": "ε",
    "zeta": "ζ", "eta": "η", "theta": "θ", "vartheta": "ϑ", "iota": "ι", "kappa": "κ",
    "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "varpi": "ϖ", "rho": "ρ",
    "varrho": "ϱ", "sigma": "σ", "varsigma": "ς", "tau": "τ", "upsilon": "υ", "phi": "ϕ",
    "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω", "Gamma": "Γ", "Delta": "Δ",
    "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π", "Sigma": "Σ", "Upsilon": "Υ",
    "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
}  # fmt: skip
_RELATIONS = {
    "le": "≤", "leq": "≤", "leqslant": "≤", "ge": "≥", "geq": "≥", "geqslant": "≥", "ne": "≠",
    "neq": "≠", "approx": "≈", "equiv": "≡", "sim": "∼", "simeq": "≃", "cong": "≅",
    "propto": "∝", "ll": "≪", "gg": "≫", "in": "∈", "notin": "∉", "ni": "∋", "subset": "⊂",
    "supset": "⊃", "subseteq": "⊆", "supseteq": "⊇", "perp": "⊥", "parallel": "∥", "mid": "∣",
    "to": "→", "rightarrow": "→", "leftarrow": "←", "gets": "←", "leftrightarrow": "↔",
    "Rightarrow": "⇒", "implies": "⇒", "Leftarrow": "⇐", "Leftrightarrow": "⇔", "iff": "⇔",
    "mapsto": "↦", "longrightarrow": "⟶", "longleftarrow": "⟵", "Longrightarrow": "⟹",
    "rightleftharpoons": "⇌", "leftrightharpoons": "⇋",
}  # fmt: skip
_SYMBOLS = {
    **_GREEK,
    **_RELATIONS,
    "times": "×", "cdot": "⋅", "div": "÷", "pm": "±", "mp": "∓", "ast": "∗", "star": "⋆",
    "circ": "∘", "bullet": "∙", "oplus": "⊕", "otimes": "⊗", "cup": "∪", "cap": "∩",
    "setminus": "∖", "wedge": "∧", "land": "∧", "vee": "∨", "lor": "∨", "neg": "¬", "lnot": "¬",
    "infty": "∞", "partial": "∂", "nabla": "∇", "forall": "∀", "exists": "∃", "nexists": "∄",
    "emptyset": "∅", "varnothing": "∅", "degree": "°", "angle": "∠", "triangle": "△",
    "prime": "′", "ldots": "…", "dots": "…", "dotsc": "…", "cdots": "⋯", "dotsb": "⋯",
    "vdots": "⋮", "ddots": "⋱", "hbar": "ℏ", "ell": "ℓ", "Re": "ℜ", "Im": "ℑ", "aleph": "ℵ",
    "therefore": "∴", "because": "∵", "backslash": "\\", "uparrow": "↑", "downarrow": "↓",
    "langle": "⟨", "rangle": "⟩", "lfloor": "⌊", "rfloor": "⌋", "lceil": "⌈", "rceil": "⌉",
    "lvert": "|", "rvert": "|", "vert": "|", "lVert": "‖", "rVert": "‖", "Vert": "‖",
    "lbrace": "{", "rbrace": "}", "lbrack": "[", "rbrack": "]", "top": "⊤", "bot": "⊥",
    "Box": "□", "square": "□", "checkmark": "✓", "euro": "€", "pounds": "£", "copyright": "©",
    "quad": "\u2003", "qquad": "\u2003\u2003", "enspace": "\u2002", "thinspace": "\u2009",
    ",": "\u2009", ":": "\u2005", ";": "\u2004", ">": "\u2005", " ": " ", "{": "{", "}": "}",
    "|": "‖", "%": "%", "$": "$", "#": "#", "&": "&", "_": "_",
}  # fmt: skip
#: Plain characters that print as another: a real minus, a centred asterisk, a prime, a hard space.
_CHARACTERS = {"-": "−", "*": "∗", "'": "′", "~": "\u00a0"}
#: Sums and integrals: the sign, and whether its limits sit under and over it.
_NARY = {
    "sum": ("∑", True), "prod": ("∏", True), "coprod": ("∐", True), "bigcup": ("⋃", True),
    "bigcap": ("⋂", True), "bigoplus": ("⨁", True), "bigotimes": ("⨂", True),
    "int": ("∫", False), "iint": ("∬", False), "iiint": ("∭", False), "oint": ("∮", False),
}  # fmt: skip
#: Named functions, upright; the second group takes what is under it as a limit.
_FUNCTIONS = frozenset(
    "sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp det dim ker "
    "deg gcd arg hom tg cotg ctg sh ch th".split()
)
_LIMIT_FUNCTIONS = frozenset("lim max min sup inf limsup liminf".split())
#: Function names LibreOffice (which makes the PDF) sets upright itself. It ignores the
#: upright letter style, so any other upright word is written as ordinary text (:data:`_WORD`).
_SELF_UPRIGHT = frozenset(
    "sin cos tan cot sinh cosh tanh coth arcsin arccos arctan ln exp log lim liminf limsup".split()
)
#: The style of words inside a formula: ordinary upright text (``m:nor``).
_WORD = "nor"
#: Accents: the combining character Word puts over the base.
_ACCENTS = {
    "vec": "\u20d7", "overrightarrow": "\u20d7", "hat": "\u0302", "widehat": "\u0302",
    "tilde": "\u0303", "widetilde": "\u0303", "bar": "\u0304", "dot": "\u0307", "ddot": "\u0308",
    "check": "\u030c", "breve": "\u0306", "acute": "\u0301", "grave": "\u0300",
    "overleftarrow": "\u20d6",
}  # fmt: skip
_BARS = {"overline": "top", "underline": "bot"}
_FRACTIONS = frozenset({"frac", "dfrac", "tfrac", "cfrac"})
#: Commands whose braces hold words, spaces kept.
_TEXT = frozenset({"text", "textrm", "textnormal", "mbox", "hbox", "textbf", "textit", "textsf", "texttt"})
#: Commands that set their argument in another letter style (``None`` keeps it).
_STYLES = {
    "mathrm": _WORD, "operatorname": _WORD, "mathsf": _WORD, "mathtt": _WORD, "mathfrak": _WORD,
    "mathbf": "b", "boldsymbol": "bi", "bm": "bi", "mathit": None, "mathnormal": None,
    "mathbb": "p", "mathcal": "p", "mathscr": "p",
}  # fmt: skip
#: Sizing and layout hints: they carry no content.
_IGNORED = frozenset(
    "displaystyle textstyle scriptstyle scriptscriptstyle limits nolimits big Big bigg Bigg bigl "
    "bigr Bigl Bigr biggl biggr Biggl Biggr bigm Bigm middle ! allowbreak nonumber notag hfill "
    "mathstrut strut centering \\ cr newline".split()
)
_DELIMITERS = {
    "\\{": "{", "\\}": "}", "\\lbrace": "{", "\\rbrace": "}", "\\langle": "⟨", "\\rangle": "⟩",
    "\\|": "‖", "\\Vert": "‖", "\\lVert": "‖", "\\rVert": "‖", "\\vert": "|", "\\lvert": "|",
    "\\rvert": "|", "\\lfloor": "⌊", "\\rfloor": "⌋", "\\lceil": "⌈", "\\rceil": "⌉",
    "\\lbrack": "[", "\\rbrack": "]", "\\backslash": "\\", ".": "", "<": "⟨", ">": "⟩",
}  # fmt: skip
#: Environments: the brackets around the grid, and whether its columns are set flush left.
_ENVIRONMENTS = {
    "pmatrix": ("(", ")", False), "bmatrix": ("[", "]", False), "Bmatrix": ("{", "}", False),
    "vmatrix": ("|", "|", False), "Vmatrix": ("‖", "‖", False), "cases": ("{", "", True),
}  # fmt: skip
#: Environments that open with a column specification to skip.
_WITH_COLUMNS = frozenset({"array", "tabular"})
#: Environments that are a bare grid, and those among all whose columns are set flush left.
_GRIDS = frozenset({"matrix", "smallmatrix", "array", "aligned", "align", "split", "gathered", "gather"})
_FLUSH_LEFT = frozenset({"aligned", "align", "split"})
_DOUBLE_STRUCK = {"C": "ℂ", "H": "ℍ", "N": "ℕ", "P": "ℙ", "Q": "ℚ", "R": "ℝ", "Z": "ℤ"}
_SCRIPT = {"B": "ℬ", "E": "ℰ", "F": "ℱ", "H": "ℋ", "I": "ℐ", "L": "ℒ", "M": "ℳ", "R": "ℛ"}
#: ``\%`` and the like inside ``\text{…}``: the character itself.
_ESCAPED = re.compile(r"\\([^A-Za-z])")
_RELATION_TOKENS = frozenset({"=", "<", ">", *(f"\\{name}" for name in _RELATIONS)})
#: Operators that are written as a run of their own (:class:`_Text`).
_OPERATORS = frozenset("+=<>")
#: What may follow a function name as its operand without brackets: ``\sin 2x``, ``\ln\frac{a}{b}``.
_OPERAND_COMMANDS = frozenset(
    {*(f"\\{name}" for name in _GREEK), *(f"\\{name}" for name in _FRACTIONS), "\\sqrt", "\\left"}
)


@dataclass(slots=True)
class _Text:
    """Characters of one letter style, not yet a run (neighbours of one style join).

    ``alone`` keeps a character in a run of its own: LibreOffice, which makes
    the PDF, sets ``+`` and ``=`` as operators only then (inside a longer run
    they print in the text face, and a formula would mix both). Word reads
    runs the same either way.
    """

    text: str
    style: str | None = None
    alone: bool = False


#: What a container holds before it is written: pending text and finished elements.
_Items = list[Any]


def latex_to_omml(latex: str) -> Any:
    """``latex`` (the text between ``$…$``) as an ``m:oMath`` element."""
    parser = _Parser(_TOKEN.findall(clean(latex)))
    return _fill(_m("oMath"), parser.sequence(frozenset()))


# -- Elements -----------------------------------------------------------------------------------


def _m(tag: str, *children: Any, **attrs: str) -> Any:
    node = OxmlElement(f"m:{tag}")
    for key, value in attrs.items():
        node.set(qn(f"m:{key}"), value)
    for child in children:
        node.append(child)
    return node


def _letters(style: str) -> Any:
    """The ``m:rPr`` of a style: :data:`_WORD` is ordinary text, any other value a letter style."""
    return _m("rPr", _m("nor") if style == _WORD else _m("sty", val=style))


def _function_name(name: str) -> _Text:
    return _Text(name, "p" if name in _SELF_UPRIGHT else _WORD)


def _run(text: _Text) -> Any:
    run = _m("r")
    if text.style is not None:
        run.append(_letters(text.style))
    properties = OxmlElement("w:rPr")
    fonts = OxmlElement("w:rFonts")
    fonts.set(qn("w:ascii"), MATH_FONT)
    fonts.set(qn("w:hAnsi"), MATH_FONT)
    properties.append(fonts)
    run.append(properties)
    content = _m("t")
    content.text = text.text
    if text.text != text.text.strip():
        content.set(qn("xml:space"), "preserve")
    run.append(content)
    return run


def _fill(container: Any, items: Iterable[Any]) -> Any:
    """Append ``items`` to ``container``, joining neighbouring text of one style into one run."""
    pending: _Text | None = None
    for item in items:
        if isinstance(item, _Text):
            if not item.text:
                continue
            joins = pending is not None and not pending.alone and not item.alone
            if pending is not None and joins and pending.style == item.style:
                pending.text += item.text
                continue
            if pending is not None:
                container.append(_run(pending))
            pending = _Text(item.text, item.style, item.alone)
            continue
        if pending is not None:
            container.append(_run(pending))
            pending = None
        container.append(item)
    if pending is not None:
        container.append(_run(pending))
    return container


def _part(tag: str, items: Iterable[Any]) -> Any:
    return _fill(_m(tag), items)


def _scripted(base: _Items, sub: _Items | None, sup: _Items | None) -> Any:
    if sub is not None and sup is not None:
        return _m("sSubSup", _part("e", base), _part("sub", sub), _part("sup", sup))
    if sub is not None:
        return _m("sSub", _part("e", base), _part("sub", sub))
    return _m("sSup", _part("e", base), _part("sup", sup or []))


def _delimited(opening: str, closing: str, items: Iterable[Any]) -> Any:
    properties = _m("dPr", _m("begChr", val=opening), _m("endChr", val=closing))
    return _m("d", properties, _part("e", items))


def _matrix(rows: Sequence[Sequence[_Items]], *, flush_left: bool) -> Any:
    columns = max(len(row) for row in rows)
    column = _m("mc", _m("mcPr", _m("count", val=str(columns)), _m("mcJc", val="left" if flush_left else "center")))
    matrix = _m("m", _m("mPr", _m("mcs", column), _m("plcHide", val="1")))
    for row in rows:
        cells = [*row, *([[]] * (columns - len(row)))]
        matrix.append(_m("mr", *(_part("e", cell) for cell in cells)))
    return matrix


def _restyle(items: _Items, style: str) -> _Items:
    """``items`` with every letter that has no style of its own set in ``style``."""
    for item in items:
        if isinstance(item, _Text):
            item.style = item.style or style
            continue
        for run in item.iter(qn("m:r")):
            if run.find(qn("m:rPr")) is None:
                run.insert(0, _letters(style))
    return items


# -- Reading ------------------------------------------------------------------------------------


def _is_command(token: str) -> bool:
    return len(token) > 1 and token[0] == "\\"


def _linear(tokens: Iterable[str]) -> str:
    """Tokens as readable text: symbols as their characters, other commands as their names."""
    parts: list[str] = []
    for token in tokens:
        if _is_command(token):
            name = token[1:]
            parts.append(_SYMBOLS.get(name, _NARY.get(name, (name,))[0]))
        elif token.isspace():
            parts.append(" ")
        else:
            parts.append(token)
    return "".join(parts)


class _Parser:
    """Recursive descent over the tokens of one formula; ``position`` is the next token."""

    def __init__(self, tokens: Sequence[str]) -> None:
        self.tokens = tokens
        self.position = 0
        self._depth = 0
        self._brackets: dict[int, int] | None = None

    # -- Tokens -------------------------------------------------------------

    def _peek(self) -> str | None:
        """The next token that is not white space (not consumed)."""
        while self.position < len(self.tokens) and self.tokens[self.position].isspace():
            self.position += 1
        return self.tokens[self.position] if self.position < len(self.tokens) else None

    def _take(self) -> str | None:
        token = self._peek()
        if token is not None:
            self.position += 1
        return token

    def _stopped(self, token: str, stops: frozenset[str]) -> bool:
        return token in stops or (_RELATION in stops and token in _RELATION_TOKENS)

    def _chunk(self) -> list[str]:
        """The next token, or a whole ``{…}`` when it opens one (consumed, not read)."""
        start = self.position
        if self._take() == "{":
            self._skip_group()
        return list(self.tokens[start : self.position])

    def _skip_group(self) -> None:
        """Move past the ``}`` matching an already consumed ``{`` (or to the end)."""
        open_ = 1
        while self.position < len(self.tokens) and open_:
            token = self.tokens[self.position]
            open_ += (token == "{") - (token == "}")
            self.position += 1

    def _raw_group(self) -> str:
        """The source between ``{`` and its ``}``, spaces kept (``""`` when no group follows)."""
        if self._peek() != "{":
            return ""
        start = self.position + 1
        self.position = start
        self._skip_group()
        closed = self.position > start and self.tokens[self.position - 1] == "}"
        return "".join(self.tokens[start : self.position - 1 if closed else self.position])

    # -- Grammar ------------------------------------------------------------

    def sequence(self, stops: frozenset[str]) -> _Items:
        """Terms up to a token of ``stops`` (left in place) or the end."""
        items: _Items = []
        while (token := self._peek()) is not None and not self._stopped(token, stops):
            items += self._term(stops)
        return items

    def _term(self, stops: frozenset[str]) -> _Items:
        """One term with its scripts: ``x``, ``x_i^2``, ``\\frac{a}{b}``, ``\\sum_{i=1}^{n} …``."""
        if self._depth >= MAX_DEPTH:
            return [_Text(_linear(self._chunk()), _WORD)]
        self._depth += 1
        try:
            token = self._peek()
            name = token[1:] if token is not None and _is_command(token) else ""
            if name in _NARY:
                self.position += 1
                return self._nary(name, stops)
            if name in _FUNCTIONS or name in _LIMIT_FUNCTIONS:
                self.position += 1
                base = self._function(name, stops)
            else:
                base = [] if token in ("^", "_") else self._nucleus(self._take())
            sub, sup = self._scripts()
            if sub is None and sup is None:
                return base
            if base:
                return [_scripted(base, sub, sup)]
            return self._prescripted(sub, sup, stops)
        finally:
            self._depth -= 1

    def _prescripted(self, sub: _Items | None, sup: _Items | None, stops: frozenset[str]) -> _Items:
        """Scripts with nothing before them belong to what follows: ``{}^{14}_{6}C``."""
        token = self._peek()
        following = [] if token is None or self._stopped(token, stops) else self._term(stops)
        if following:
            return [_m("sPre", _part("sub", sub or []), _part("sup", sup or []), _part("e", following))]
        linear: _Items = []
        if sub is not None:
            linear += [_Text("_", _WORD), *sub]
        if sup is not None:
            linear += [_Text("^", _WORD), *sup]
        return linear

    def _scripts(self) -> tuple[_Items | None, _Items | None]:
        """Every ``_…`` and ``^…`` that follows; a repeated one continues the first."""
        sub: _Items | None = None
        sup: _Items | None = None
        while (token := self._peek()) is not None:
            if _is_command(token) and token[1:] in ("limits", "nolimits"):
                self.position += 1
            elif token == "_":
                self.position += 1
                sub = (sub or []) + self._argument()
            elif token == "^":
                self.position += 1
                sup = (sup or []) + self._argument()
            else:
                break
        return sub, sup

    def _argument(self) -> _Items:
        """What a command or a script applies to: a ``{…}`` or the single next token."""
        if self._depth >= MAX_DEPTH:
            return [_Text(_linear(self._chunk()), _WORD)] if self._peek() is not None else []
        self._depth += 1
        try:
            token = self._take()
            if token is None or token == "}":
                if token == "}":
                    self.position -= 1  # it closes a group that is waiting for it
                return []
            return self._nucleus(token)
        finally:
            self._depth -= 1

    def _nucleus(self, token: str | None) -> _Items:
        """What one already consumed token stands for, without scripts."""
        if token is None:
            return []
        if token == "{":
            items = self.sequence(frozenset({"}"}))
            if self._peek() == "}":
                self.position += 1
            return items
        if not _is_command(token):
            return [_Text(_CHARACTERS.get(token, token), alone=token in _OPERATORS)]
        return self._command(token[1:])

    def _command(self, name: str) -> _Items:
        if name in _FRACTIONS:
            numerator, denominator = self._argument(), self._argument()
            if not numerator and not denominator:
                return [_Text(name, _WORD)]
            return [_m("f", _part("num", numerator), _part("den", denominator))]
        if name == "binom":
            upper, lower = self._argument(), self._argument()
            stack = _m("f", _m("fPr", _m("type", val="noBar")), _part("num", upper), _part("den", lower))
            return [_delimited("(", ")", [stack])]
        if name == "sqrt":
            return self._root()
        if name in _ACCENTS or name in _BARS or name == "boxed":
            return self._decorated(name)
        if name in _TEXT:
            return [_Text(_ESCAPED.sub(r"\1", self._raw_group()), _WORD)]
        if name in _STYLES:
            return self._styled(name)
        if name == "left":
            return [self._left()]
        if name == "right":
            return [_Text(self._delimiter())]
        if name == "begin":
            return self._environment()
        if name in ("overset", "stackrel", "underset"):
            mark, base = self._argument(), self._argument()
            tag = "limLow" if name == "underset" else "limUpp"
            return [_m(tag, _part("e", base), _part("lim", mark))]
        if name in ("xrightarrow", "xleftarrow"):
            arrow = _Text("→" if name == "xrightarrow" else "←")
            return [_m("limUpp", _part("e", [arrow]), _part("lim", self._argument()))]
        if name == "not":
            following = self._argument()
            if following and isinstance(following[0], _Text) and following[0].text:
                first = following[0]
                first.text = f"{first.text[0]}\u0338{first.text[1:]}"
                return following
            return [_Text("¬"), *following]
        if name in ("bmod", "mod"):
            return [_Text(" mod ", _WORD)]
        if name == "pmod":
            return [_Text("(mod ", _WORD), *self._argument(), _Text(")", _WORD)]
        if name in _NARY:
            return [_Text(_NARY[name][0])]
        if name in _FUNCTIONS or name in _LIMIT_FUNCTIONS:
            return [_function_name(name)]
        if name in _SYMBOLS:
            return [_Text(_SYMBOLS[name])]
        if name in _IGNORED:
            return []
        return [_Text(name, _WORD)]  # unknown: its name, readable

    def _decorated(self, name: str) -> _Items:
        """An accent, a bar or a box over its argument; with nothing to sit on, the name."""
        base = self._argument()
        if not base:
            return [_Text(name, _WORD)]  # Word shows an empty base as a dotted box
        if name in _ACCENTS:
            return [_m("acc", _m("accPr", _m("chr", val=_ACCENTS[name])), _part("e", base))]
        if name in _BARS:
            return [_m("bar", _m("barPr", _m("pos", val=_BARS[name])), _part("e", base))]
        return [_m("borderBox", _part("e", base))]

    def _root(self) -> _Items:
        degree: _Items = []
        if self._peek() == "[":
            self.position += 1
            degree = self.sequence(frozenset({"]", "}"}))
            if self._peek() == "]":
                self.position += 1
        radicand = self._argument()
        if not radicand:
            return [_Text("√"), *degree]  # a root over nothing: its sign, then what was read
        if degree:
            return [_m("rad", _part("deg", degree), _part("e", radicand))]
        return [_m("rad", _m("radPr", _m("degHide", val="1")), _m("deg"), _part("e", radicand))]

    def _styled(self, name: str) -> _Items:
        if name == "operatorname" and self._peek() == "*":
            self.position += 1
        items = self._argument()
        letters = {"mathbb": _DOUBLE_STRUCK, "mathcal": _SCRIPT, "mathscr": _SCRIPT}.get(name)
        if letters is not None:
            for item in items:
                if isinstance(item, _Text):
                    item.text = "".join(letters.get(letter, letter) for letter in item.text)
        style = _STYLES[name]
        return _restyle(items, style) if style is not None else items

    def _delimiter(self) -> str:
        """The bracket after ``\\left`` or ``\\right``; ``.`` and a missing one are no bracket."""
        token = self._peek()
        if token is None:
            return ""
        if token in _DELIMITERS:
            self.position += 1
            return _DELIMITERS[token]
        if _is_command(token) or token in "{}^_&":
            return ""
        self.position += 1
        return token

    def _left(self) -> Any:
        opening = self._delimiter()
        items = self.sequence(frozenset({"\\right", "}"}))
        closing = ""
        if self._peek() == "\\right":
            self.position += 1
            closing = self._delimiter()
        return _delimited(opening, closing, items)

    def _environment(self) -> _Items:
        """``\\begin{name} a & b \\\\ c & d \\end{name}`` as a grid in the brackets of ``name``."""
        name = self._raw_group().strip().rstrip("*")
        if name in _WITH_COLUMNS:
            self._raw_group()
        stops = frozenset({"&", "\\\\", "\\end", "}"})
        rows: list[list[_Items]] = [[]]
        self._depth += 1  # a grid nests deeper in the file than any other construct
        try:
            while True:
                rows[-1].append(self.sequence(stops))
                token = self._peek()
                if token == "&":
                    self.position += 1
                elif token == "\\\\":
                    self.position += 1
                    rows.append([])
                else:
                    if token == "\\end":
                        self.position += 1
                        self._raw_group()
                    break
        finally:
            self._depth -= 1
        if len(rows) > 1 and not any(rows[-1]):
            rows.pop()
        opening, closing, flush_left = _ENVIRONMENTS.get(name, ("", "", name in _FLUSH_LEFT))
        matrix = _matrix(rows, flush_left=flush_left)
        grid = _delimited(opening, closing, [matrix]) if opening or closing else matrix
        known = name in _ENVIRONMENTS or name in _GRIDS
        return [grid] if known else [_Text(name, _WORD), grid]

    def _nary(self, name: str, stops: frozenset[str]) -> _Items:
        """A sum or an integral with its limits and, as its operand, what follows up to a relation."""
        sign, under_over = _NARY[name]
        sub, sup = self._scripts()
        operand = self.sequence(stops | {_RELATION})
        if not operand:  # Word shows an empty operand as a dotted box: the bare sign reads better
            return [_scripted([_Text(sign)], sub, sup)] if sub is not None or sup is not None else [_Text(sign)]
        properties = _m(
            "naryPr",
            _m("chr", val=sign),
            _m("limLoc", val="undOvr" if under_over else "subSup"),
            _m("subHide", val="0" if sub is not None else "1"),
            _m("supHide", val="0" if sup is not None else "1"),
        )
        return [_m("nary", properties, _part("sub", sub or []), _part("sup", sup or []), _part("e", operand))]

    def _function(self, name: str, stops: frozenset[str]) -> _Items:
        """``\\sin x``, ``\\log_2 8``, ``\\lim_{x \\to 0} f(x)``: an upright name and its operand."""
        sub, sup = self._scripts()
        label: _Items = [_function_name(name)]
        if sub is not None and name in _LIMIT_FUNCTIONS:
            label, sub = [_m("limLow", _part("e", label), _part("lim", sub))], None
        if sub is not None or sup is not None:
            label = [_scripted(label, sub, sup)]
        operand = self._operand(stops)
        if not operand:
            return label
        return [_m("func", _part("fName", label), _part("e", operand))]

    def _operand(self, stops: frozenset[str]) -> _Items:
        """What a function applies to: a bracketed group, else the letters and numbers after it."""
        token = self._peek()
        if token == "(" and (closing := self._closing_bracket()) is not None:
            inner = _Parser(self.tokens[self.position + 1 : closing])
            inner._depth = self._depth
            self.position = closing + 1
            return [_delimited("(", ")", inner.sequence(frozenset()))]
        items: _Items = []
        while (token := self._peek()) is not None and not self._stopped(token, stops):
            if not (token.isalnum() or token == "{" or token in _OPERAND_COMMANDS):
                break
            items += self._term(stops)
            if token == "\\left":
                break
        return items

    def _closing_bracket(self) -> int | None:
        """Where the ``)`` matching the ``(`` at ``position`` is, within the same braces."""
        if self._brackets is None:
            self._brackets = _bracket_pairs(self.tokens)
        return self._brackets.get(self.position)


def _bracket_pairs(tokens: Sequence[str]) -> dict[int, int]:
    """Every ``(`` with the ``)`` that closes it inside the same ``{…}`` (one pass)."""
    pairs: dict[int, int] = {}
    levels: list[list[int]] = [[]]
    for index, token in enumerate(tokens):
        if token == "{":
            levels.append([])
        elif token == "}":
            if len(levels) > 1:
                levels.pop()
            else:
                levels[0].clear()  # a brace that closes nothing ends what was open before it
        elif token == "(":
            levels[-1].append(index)
        elif token == ")" and levels[-1]:
            pairs[levels[-1].pop()] = index
    return pairs


__all__ = ["MATH_FONT", "MAX_DEPTH", "latex_to_omml"]

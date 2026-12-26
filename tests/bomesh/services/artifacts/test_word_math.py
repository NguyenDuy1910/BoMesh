"""LaTeX → Office Math: the structure of typical formulas, and input that must not break an export."""

from __future__ import annotations

import time
from typing import Any

import pytest
from docx.oxml.ns import qn
from lxml import etree

from bomesh.services.artifacts.word.math import MAX_DEPTH, latex_to_omml

M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"


def tags(element: Any) -> list[str]:
    """The ``m:`` tags of the equation in document order, without the root."""
    return [node.tag.removeprefix(M) for node in element.iter() if node.tag.startswith(M)][1:]


def text(element: Any) -> str:
    return "".join(element.itertext())


def part(element: Any, path: str) -> str:
    """The text of the first ``path`` (``f/num``) under the equation."""
    found = element.find("/".join(qn(f"m:{step}") for step in path.split("/")))
    assert found is not None, path
    return text(found)


def value(element: Any, tag: str) -> str | None:
    node = next(element.iter(qn(f"m:{tag}")))
    return node.get(qn("m:val"))


def depth(element: Any) -> int:
    return max(len(list(node.iterancestors())) for node in element.iter())


def reparsed(element: Any) -> Any:
    """The equation serialized and read back: it is well-formed XML on its own."""
    return etree.fromstring(etree.tostring(element))


# -- Structure ----------------------------------------------------------------------------------


def test_the_root_is_an_office_math_equation() -> None:
    equation = latex_to_omml("x")

    assert equation.tag == qn("m:oMath")
    assert reparsed(equation).tag == qn("m:oMath")
    assert text(equation) == "x"


def test_the_quadratic_formula_is_a_fraction_holding_a_root() -> None:
    equation = latex_to_omml(r"x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}")

    assert part(equation, "f/den") == "2a"
    assert part(equation, "f/num/rad/e") == "b2−4ac"
    assert part(equation, "f/num/rad/e/sSup/sup") == "2"
    assert value(equation, "degHide") == "1"  # a square root shows no degree
    assert text(equation) == "x=−b±b2−4ac2a"


def test_subscripts_superscripts_and_both_at_once() -> None:
    water = latex_to_omml("H_2SO_4")
    both = latex_to_omml("x_1^2")
    grouped = latex_to_omml("{a+b}^{n+1}")

    assert tags(water).count("sSub") == 2 and part(water, "sSub/e") == "H" and part(water, "sSub/sub") == "2"
    assert (part(both, "sSubSup/e"), part(both, "sSubSup/sub"), part(both, "sSubSup/sup")) == ("x", "1", "2")
    assert part(grouped, "sSup/e") == "a+b" and part(grouped, "sSup/sup") == "n+1"


def test_a_script_binds_to_one_character_as_in_latex() -> None:
    equation = latex_to_omml("xy^23")

    assert part(equation, "sSup/e") == "y" and part(equation, "sSup/sup") == "2"
    assert text(equation) == "xy23"


def test_an_nth_root_keeps_its_degree() -> None:
    equation = latex_to_omml(r"\sqrt[3]{27}")

    assert part(equation, "rad/deg") == "3" and part(equation, "rad/e") == "27"
    assert "degHide" not in tags(equation)


def test_an_integral_takes_its_limits_and_what_follows_as_its_operand() -> None:
    equation = latex_to_omml(r"\int_0^1 x^2\,dx = \frac{1}{3}")

    assert value(equation, "chr") == "∫" and value(equation, "limLoc") == "subSup"
    assert (part(equation, "nary/sub"), part(equation, "nary/sup")) == ("0", "1")
    assert part(equation, "nary/e") == "x2\u2009dx"  # up to the relation, not beyond
    assert part(equation, "f/num") == "1"


def test_a_sum_sets_its_limits_under_and_over() -> None:
    equation = latex_to_omml(r"\sum_{i=1}^{n} i^2")

    assert value(equation, "chr") == "∑" and value(equation, "limLoc") == "undOvr"
    assert part(equation, "nary/sub") == "i=1" and part(equation, "nary/e") == "i2"


def test_an_integral_without_limits_hides_them() -> None:
    equation = latex_to_omml(r"\int f(x)\,dx")

    assert value(equation, "subHide") == "1" and value(equation, "supHide") == "1"


def test_a_limit_is_a_function_with_its_condition_underneath() -> None:
    equation = latex_to_omml(r"\lim_{x \to 0} \frac{\sin x}{x} = 1")

    assert part(equation, "func/fName/limLow/e") == "lim"
    assert part(equation, "func/fName/limLow/lim") == "x→0"
    assert part(equation, "func/e/f/num/func/fName") == "sin"
    assert part(equation, "func/e/f/num/func/e") == "x"


def test_functions_are_upright_and_take_powers_and_brackets() -> None:
    squared = latex_to_omml(r"\cos^2 x")
    bracketed = latex_to_omml(r"\tan(\alpha + \beta)")
    logarithm = latex_to_omml(r"\log_2 8")

    assert part(squared, "func/fName/sSup/e") == "cos" and part(squared, "func/e") == "x"
    assert value(squared, "sty") == "p"
    assert part(bracketed, "func/e/d/e") == "α+β"
    assert part(logarithm, "func/fName/sSub/sub") == "2" and part(logarithm, "func/e") == "8"


def test_greek_letters_operators_and_relations_are_characters() -> None:
    equation = latex_to_omml(
        r"\alpha \beta \Delta \times \cdot \div \pm \le \ge \neq \approx \to \rightarrow \Rightarrow "
        r"\infty \in \subset \cup \cap \forall \exists \partial \nabla 90\degree"
    )

    assert text(equation) == "αβΔ×⋅÷±≤≥≠≈→→⇒∞∈⊂∪∩∀∃∂∇90°"
    assert tags(equation) == ["r", "t"]  # one run: nothing but characters


def test_left_and_right_make_delimiters_that_grow() -> None:
    round_ = latex_to_omml(r"\left( \frac{a}{b} \right)^2")
    evaluated = latex_to_omml(r"\left. \frac{x^3}{3} \right|_0^1")
    braces = latex_to_omml(r"\left\{ x \mid x > 0 \right\}")

    assert value(round_, "begChr") == "(" and value(round_, "endChr") == ")"
    assert part(round_, "sSup/e/d/e/f/num") == "a"
    assert value(evaluated, "begChr") == "" and value(evaluated, "endChr") == "|"
    assert part(evaluated, "sSubSup/sub") == "0"
    assert value(braces, "begChr") == "{" and value(braces, "endChr") == "}"


def test_text_keeps_its_spaces_and_is_ordinary_text() -> None:
    equation = latex_to_omml(r"v = 5\,\text{m/s nếu } t > 0")
    run = next(run for run in equation.iter(qn("m:r")) if run.find(f"{qn('m:rPr')}/{qn('m:nor')}") is not None)

    assert text(run) == "m/s nếu "
    assert run.find(qn("m:t")).get(qn("xml:space")) == "preserve"


def test_mathrm_and_blackboard_letters() -> None:
    unit = latex_to_omml(r"\mathrm{kg}")
    reals = latex_to_omml(r"x \in \mathbb{R}")

    assert unit.find(f"{qn('m:r')}/{qn('m:rPr')}/{qn('m:nor')}") is not None and text(unit) == "kg"
    assert text(reals) == "x∈ℝ"


def test_accents_and_bars() -> None:
    vector = latex_to_omml(r"\vec{F} = m\vec{a}")
    bars = latex_to_omml(r"\overline{AB} + \bar{x} + \hat{y}")

    assert tags(vector).count("acc") == 2 and value(vector, "chr") == "\u20d7"
    assert part(vector, "acc/e") == "F"
    assert part(bars, "bar/e") == "AB" and value(bars, "pos") == "top"
    assert tags(bars).count("acc") == 2


def test_a_matrix_and_cases() -> None:
    matrix = latex_to_omml(r"\begin{pmatrix} a & b \\ c & d \end{pmatrix}")
    cases = latex_to_omml(r"f(x) = \begin{cases} x & x \ge 0 \\ -x & x < 0 \end{cases}")

    rows = list(matrix.iter(qn("m:mr")))
    assert [[text(cell) for cell in row] for row in rows] == [["a", "b"], ["c", "d"]]
    assert value(matrix, "begChr") == "(" and value(matrix, "count") == "2"
    assert value(cases, "begChr") == "{" and value(cases, "endChr") == ""
    assert value(cases, "mcJc") == "left"
    assert [text(cell) for cell in next(cases.iter(qn("m:mr")))] == ["x", "x≥0"]


def test_isotope_scripts_stand_before_their_letter() -> None:
    equation = latex_to_omml(r"{}^{14}_{6}C")

    assert (part(equation, "sPre/sup"), part(equation, "sPre/sub"), part(equation, "sPre/e")) == ("14", "6", "C")


def test_plain_operators_have_a_run_of_their_own() -> None:
    """LibreOffice sets ``+`` and ``=`` as operators only when a run holds nothing else."""
    equation = latex_to_omml("a+b=c")

    assert [text(run) for run in equation.iter(qn("m:r"))] == ["a", "+", "b", "=", "c"]


def test_every_run_names_the_math_face() -> None:
    equation = latex_to_omml(r"x = \frac{1}{2}")

    for run in equation.iter(qn("m:r")):
        fonts = run.find(f"{qn('w:rPr')}/{qn('w:rFonts')}")
        assert fonts is not None and fonts.get(qn("w:ascii")) == "Cambria Math"
        assert [child.tag for child in run][-1] == qn("m:t")  # properties first, the text last


# -- What it cannot convert stays readable ------------------------------------------------------


def test_an_unknown_command_prints_its_name_and_keeps_its_argument() -> None:
    equation = latex_to_omml(r"\foo{x} + \unknowncommand")

    assert text(equation) == "foox+unknowncommand"
    assert "\\" not in text(equation)


def test_an_unknown_environment_prints_its_name_and_its_cells() -> None:
    equation = latex_to_omml(r"\begin{tikzcd} A & B \end{tikzcd}")

    assert text(equation) == "tikzcdAB"


@pytest.mark.parametrize(
    ("latex", "shown"),
    [
        (r"\frac{a}{b", "ab"),  # the group never closes
        (r"\frac{a}", "a"),  # the denominator is missing
        (r"a}b}", "a}b}"),  # braces that close nothing
        (r"\sqrt[3{x}", "√3x"),  # the degree never closes
        (r"\left( x", "x"),
        (r"x \right)", "x)"),
        (r"\begin{cases} a & b", "ab"),
        (r"\end{cases}", "endcases"),
        ("x^", "x"),
        ("^2", "^2"),
        ("_", "_"),
        (r"\sin", "sin"),
        (r"\sum", "∑"),
        (r"\frac", "frac"),
        (r"\sqrt", "√"),
        (r"\vec", "vec"),
        (r"\text{open", "open"),
        ("\\", "\\"),
        ("a & b", "a&b"),
        (r"1 < 2 > 0 & \"'", "1<2>0&\"′"),
    ],
)
def test_broken_input_never_raises_and_never_loses_its_content(latex: str, shown: str) -> None:
    equation = latex_to_omml(latex)

    assert text(reparsed(equation)) == shown


def test_markup_in_a_formula_is_text_never_xml() -> None:
    hostile = r'</m:t></m:r></m:oMath><w:r><w:fldChar w:fldCharType="begin"/></w:r> \text{<w:instrText>DDE</w:instrText>}'

    equation = reparsed(latex_to_omml(hostile))

    assert {node.tag.split("}")[0] for node in equation.iter()} <= {M[:-1], "{http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    assert not list(equation.iter(qn("w:fldChar"))) and not list(equation.iter(qn("w:instrText")))
    assert "<w:instrText>DDE</w:instrText>" in text(equation)


def test_characters_xml_cannot_carry_are_left_out() -> None:
    equation = latex_to_omml("a\x00b\x0bc\ufffe")

    assert text(reparsed(equation)) == "abc"


@pytest.mark.parametrize(
    "unit",
    [
        "{", "}", "^", "_", "_{", "x^", "\\", "&", "$", "(", "\\frac", "\\frac{", "\\sqrt", "\\sqrt[",
        "\\sum", "\\int_", "\\sin(", "\\left(", "\\right)", "\\begin{pmatrix}", "\\begin{", "\\end{",
        "\\text{", "\\vec", "\\lim_", "\\not", "\\binom", "\\overset", "a\\\\", "\\mathrm{",
    ],
)  # fmt: skip
def test_five_thousand_hostile_characters_convert_quickly_and_stay_shallow(unit: str) -> None:
    latex = (unit * (5000 // len(unit) + 1))[:5000]
    started = time.perf_counter()

    equation = latex_to_omml(latex)

    assert time.perf_counter() - started < 2.0
    # libxml2 refuses documents nested deeper than 256 elements: the file must open again.
    assert depth(equation) < 200
    assert reparsed(equation).tag == qn("m:oMath")


def test_nesting_beyond_the_limit_continues_as_linear_text() -> None:
    levels = MAX_DEPTH + 20
    latex = "".join(rf"\frac{{{level}}}{{" for level in range(levels)) + "x" + "}" * levels

    equation = latex_to_omml(latex)

    assert 0 < tags(equation).count("f") <= MAX_DEPTH
    shown = text(equation)
    assert all(str(level) in shown for level in range(levels)) and "x" in shown
    assert "frac" in shown  # the levels past the limit read as their source, without backslashes
    assert "\\" not in shown


def test_reasonable_nesting_is_converted_in_full() -> None:
    equation = latex_to_omml(r"\sqrt{1 + \sqrt{2 + \sqrt{3 + \frac{1}{x^{2^{n}}}}}}")

    assert tags(equation).count("rad") == 3 and tags(equation).count("sSup") == 2
    assert "sqrt" not in text(equation)

"""Start a Work quiz from documents of the turn or from a topic (the chat route to CreateArtifact ``QUIZ``)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import get_args
from uuid import NAMESPACE_OID, uuid5

from bomesh.agent import QuizDifficulty, QuizRequest
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec
from bomesh.agent.tools.work_artifact import (
    call_request_id,
    document_problem,
    failure,
    named_documents,
    scans_problem,
    start_artifact,
    template_lines,
)

TOOL_NAME = "create_quiz"
#: Documents one quiz is written from: the full text of each shares one budget.
MAX_DOCUMENTS = 10
#: The most questions one quiz holds (the quiz generator's own limit).
MAX_QUESTIONS = 40
DIFFICULTIES: tuple[QuizDifficulty, ...] = get_args(QuizDifficulty)
#: Namespace of the per-call CreateArtifact ``requestId``.
_REQUEST_NAMESPACE = uuid5(NAMESPACE_OID, "bomesh.agent.tools.create_quiz")


class CreateQuiz(Tool):
    """Ask the artifact service for a QUIZ and return as soon as it is generating.

    The tool only validates what the model sent and names the documents (or the
    topic when there are none) and the template; the Work module, permissions,
    readable sources, the space, audit, the template's expansion, the writing
    and the independent check of every question belong to CreateArtifact, its
    port and the quiz generator. The ``requestId`` is derived from the turn and
    the call, so the same call can never create a second quiz; another turn (a
    retry of the message included) is another request.

    ``templates`` are the QUIZ templates' keys with a one-line summary each
    (``ListArtifactTemplates``), static per deployment.
    """

    def __init__(self, *, templates: Mapping[str, str]) -> None:
        self._templates = dict(templates)

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name=TOOL_NAME,
            description=(
                "Create a multiple-choice quiz the user takes in the app. Use it when the user "
                "asks to be quizzed or tested, to practise, or for quiz, exam or review questions "
                "— not for a quiz as a downloadable file. It is written from the full text of up "
                f"to {MAX_DOCUMENTS} documents of this conversation (attached, referenced, found "
                "by search or listed in a collection, indexed or not), or from a topic alone when the user names no document: the generator "
                "then searches the workspace library and grounds every question in a passage it "
                "finds, and fails when the library holds nothing about the topic. The quiz "
                "generator writes every question with the quiz-writing rules, checks them in code "
                "and solves each again by an independent check before the quiz is "
                "shown, so do not write or check questions yourself. It returns as soon as "
                "writing starts and the user sees a quiz card that opens the quiz; in a "
                "conversation scoped to one space the user belongs to, the quiz is made in that "
                "space. document_ids: resource ids of the documents, or an empty list for a quiz "
                "on a topic alone. title: a short name in the user's language. template: only the "
                "start the user's own words name (a mock exam, a quick check, going deeper); it "
                "sets the number of questions and the level, so never pick one for them: null "
                f"otherwise — {template_lines(self._templates)}. question_count: the number the user "
                f"names (1-{MAX_QUESTIONS}), else null (the template's number, else as many as "
                "the material supports). difficulty: easy, balanced or hard when the user says, "
                "else null (the template's level, else balanced). focus: the topic to "
                "concentrate on — required when document_ids is empty — or null."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "document_ids": {
                        "type": "array",
                        "items": {"type": "string", "minLength": 1},
                        "maxItems": MAX_DOCUMENTS,
                    },
                    "title": {"type": "string", "minLength": 1},
                    "template": {"type": ["string", "null"], "enum": [*self._templates, None]},
                    "question_count": {
                        "type": ["integer", "null"],
                        "minimum": 1,
                        "maximum": MAX_QUESTIONS,
                    },
                    "difficulty": {"type": ["string", "null"], "enum": [*DIFFICULTIES, None]},
                    "focus": {"type": ["string", "null"]},
                },
                "required": [
                    "document_ids",
                    "title",
                    "template",
                    "question_count",
                    "difficulty",
                    "focus",
                ],
                "additionalProperties": False,
            },
            activity_label="Create quiz",
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        creator = invocation.session.services.work_creator
        if creator is None:
            return failure("Quizzes cannot be created here.", "unavailable")
        arguments = invocation.payload.arguments
        documents = named_documents(invocation, arguments["document_ids"])
        title = " ".join(str(arguments["title"]).split())
        template = arguments.get("template")
        count = arguments["question_count"]
        difficulty = arguments.get("difficulty")
        focus = " ".join(str(arguments.get("focus") or "").split()) or None
        problem = (
            _sources_problem(invocation, documents, focus)
            or _settings_problem(title, count, difficulty)
            or self._template_problem(template)
        )
        if problem is not None:
            return failure(problem, "invalid_input")
        if scans := await scans_problem(invocation, documents):
            return failure(scans, "failed_precondition")
        template = self._asked_for(template, invocation.turn.user_turn.text)
        request = QuizRequest(
            request_id=call_request_id(_REQUEST_NAMESPACE, invocation),
            source_ids=documents,
            title=title,
            question_count=count,
            difficulty=difficulty,
            focus=focus,
            template=template,
        )
        artifact = await start_artifact(invocation, creator.create_quiz(request))
        if isinstance(artifact, ToolResult):
            return artifact
        sources = ", ".join(
            resource.name for document in documents if (resource := invocation.resource(document))
        )
        return ToolResult(
            content=(
                f"Started the quiz {artifact.title} ({_size(count, template)}, "
                f"{_level(difficulty, template)})."
                f"{f' Its documents: {sources}.' if sources else ''} It is being written now; the "
                "user already sees "
                "it as a quiz card in this chat and opens it from there when it is ready. Tell "
                "them so in a sentence or two, naming the documents when you chose them, without "
                "a link, and do not write the questions yourself."
            ),
            metadata={"outcome": "success", "result_count": 1},
        )

    def _asked_for(self, template: str | None, message: str) -> str | None:
        """``template`` when ``message`` holds one of its titles, as a start's tile writes it.

        A model given the list tends to pick a start nobody asked for ("quick", five easy
        questions, for a plain request); the quiz then has as many as its documents support.
        """
        if template is None:
            return None
        titles = self._templates[template].partition(" — ")[0].split(" / ")
        words = " ".join(message.split()).casefold()
        return template if any(title.casefold() in words for title in titles) else None

    def _template_problem(self, template: object) -> str | None:
        if template is None or template in self._templates:
            return None
        keys = ", ".join(self._templates) or "none"
        return f"template must be one of {keys}, or null."


def _sources_problem(
    invocation: ToolInvocation, documents: tuple[str, ...], focus: str | None
) -> str | None:
    """Why the quiz has nothing valid to be written from, or ``None``.

    A quiz needs documents of the turn or, with none, a topic: the generator
    has nothing else to search the library with.
    """

    if len(documents) > MAX_DOCUMENTS:
        return f"Give at most {MAX_DOCUMENTS} document ids."
    if not documents and focus is None:
        return "Give at least one document id or a focus (the topic)."
    return next(
        (problem for document in documents if (problem := document_problem(invocation, document))),
        None,
    )


def _settings_problem(title: str, count: object, difficulty: object) -> str | None:
    if not title:
        return "title must not be blank."
    if count is not None and (
        isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= MAX_QUESTIONS
    ):
        return f"question_count must be a whole number from 1 to {MAX_QUESTIONS}, or null."
    if difficulty is not None and difficulty not in DIFFICULTIES:
        return "difficulty must be easy, balanced or hard, or null."
    return None


def _size(count: int | None, template: str | None) -> str:
    if count is not None:
        return "1 question" if count == 1 else f"{count} questions"
    if template is not None:
        return f"the number of questions of the {template} template"
    return "as many questions as the material supports"


def _level(difficulty: str | None, template: str | None) -> str:
    if difficulty is not None:
        return difficulty
    return f"the level of the {template} template" if template is not None else "balanced"


__all__ = ["CreateQuiz", "TOOL_NAME"]

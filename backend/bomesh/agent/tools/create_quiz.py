"""Start a Work quiz from documents of the turn or from a topic (the chat route to CreateArtifact ``QUIZ``)."""

from __future__ import annotations

from typing import get_args
from uuid import NAMESPACE_OID, uuid5

from bomesh.agent import QuizDifficulty, QuizRequest
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec
from bomesh.agent.tools.work_artifact import (
    call_request_id,
    document_problem,
    failure,
    start_artifact,
)

TOOL_NAME = "create_quiz"
#: Documents one quiz is written from: the full text of each shares one budget.
MAX_DOCUMENTS = 5
#: The most questions one quiz holds (the quiz generator's own limit).
MAX_QUESTIONS = 40
DIFFICULTIES: tuple[QuizDifficulty, ...] = get_args(QuizDifficulty)
#: Namespace of the per-call CreateArtifact ``requestId``.
_REQUEST_NAMESPACE = uuid5(NAMESPACE_OID, "bomesh.agent.tools.create_quiz")


class CreateQuiz(Tool):
    """Ask the artifact service for a QUIZ and return as soon as it is generating.

    The tool only validates what the model sent and names the documents (or the
    topic when there are none); the Work module, permissions, readable sources,
    audit, the writing and the independent check of every question belong to
    CreateArtifact and the quiz generator. The ``requestId`` is derived from the
    turn and the call, so the same call can never create a second quiz; another
    turn (a retry of the message included) is another request.
    """

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name=TOOL_NAME,
            description=(
                "Create a multiple-choice quiz the user takes in the app. Use it when the user "
                "asks to be quizzed or tested, to practise, or for quiz, exam or review questions "
                "— not for a quiz as a downloadable file. It is written from the full text of up "
                f"to {MAX_DOCUMENTS} documents of this conversation (attached, referenced or found "
                "by search), or from a topic alone when the user names no document: the generator "
                "then searches the workspace library and marks what it writes from general "
                "knowledge. The quiz generator writes every question with the quiz-writing rules "
                "and every question is solved again by an independent check before the quiz is "
                "shown, so do not write or check questions yourself. It returns as soon as "
                "writing starts and the user sees a quiz card that opens the quiz. document_ids: "
                "resource ids of the documents, or an empty list for a quiz on a topic alone. "
                "title: a short name in the user's language. question_count: the number the user "
                f"names (1-{MAX_QUESTIONS}), else null (the generator then writes as many as the "
                "material supports). difficulty: easy, balanced or hard (balanced unless asked). "
                "focus: the topic to concentrate on — required when document_ids is empty — or "
                "null."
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
                    "question_count": {
                        "type": ["integer", "null"],
                        "minimum": 1,
                        "maximum": MAX_QUESTIONS,
                    },
                    "difficulty": {"type": "string", "enum": list(DIFFICULTIES)},
                    "focus": {"type": ["string", "null"]},
                },
                "required": ["document_ids", "title", "question_count", "difficulty", "focus"],
                "additionalProperties": False,
            },
            activity_label="Create quiz",
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        creator = invocation.session.services.work_creator
        if creator is None:
            return failure("Quizzes cannot be created here.", "unavailable")
        arguments = invocation.payload.arguments
        documents = tuple(dict.fromkeys(str(value) for value in arguments["document_ids"]))
        title = " ".join(str(arguments["title"]).split())
        count = arguments["question_count"]
        difficulty = arguments["difficulty"]
        focus = " ".join(str(arguments.get("focus") or "").split()) or None
        problem = (
            _sources_problem(invocation, documents, focus)
            or _settings_problem(title, count, difficulty)
        )
        if problem is not None:
            return failure(problem, "invalid_input")
        request = QuizRequest(
            request_id=call_request_id(_REQUEST_NAMESPACE, invocation),
            source_ids=documents,
            title=title,
            question_count=count,
            difficulty=difficulty,
            focus=focus,
        )
        artifact = await start_artifact(invocation, creator.create_quiz(request))
        if isinstance(artifact, ToolResult):
            return artifact
        return ToolResult(
            content=(
                f"Started the quiz {artifact.title} ({_size(count)}, {difficulty}). It is being "
                "written now; the user already sees it as a quiz card in this chat and opens it "
                "from there when it is ready. Tell them so in a sentence, without a link, and do "
                "not write the questions yourself."
            ),
            metadata={"outcome": "success", "result_count": 1},
        )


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
    if difficulty not in DIFFICULTIES:
        return "difficulty must be easy, balanced or hard."
    return None


def _size(count: int | None) -> str:
    if count is None:
        return "as many questions as the material supports"
    return "1 question" if count == 1 else f"{count} questions"


__all__ = ["CreateQuiz", "TOOL_NAME"]

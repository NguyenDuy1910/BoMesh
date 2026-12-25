"""Start a Work quiz from documents of the turn (the chat route to CreateArtifact ``QUIZ``)."""

from __future__ import annotations

from typing import get_args
from uuid import NAMESPACE_OID, UUID, uuid5

from bomesh.agent import QuizDifficulty, QuizRequest
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec, safe_tool_failure
from bomesh.errors import FailedPrecondition, InvalidArgument

TOOL_NAME = "create_quiz"
#: Documents one quiz is written from: the full text of each shares one budget.
MAX_DOCUMENTS = 5
#: The sizes the web's quiz setup offers.
QUESTION_COUNTS = (5, 10, 15)
DIFFICULTIES: tuple[QuizDifficulty, ...] = get_args(QuizDifficulty)
#: Namespace of the per-call CreateArtifact ``requestId``.
_REQUEST_NAMESPACE = uuid5(NAMESPACE_OID, "bomesh.agent.tools.create_quiz")


class CreateQuiz(Tool):
    """Ask the artifact service for a QUIZ and return as soon as it is generating.

    The tool only validates what the model sent and names the documents; the
    Work module, permissions, readable sources, audit and the writing itself
    belong to CreateArtifact and the quiz generator. The ``requestId`` is
    derived from the turn and the call, so the same call can never create a
    second quiz; another turn (a retry of the message included) is another
    request.
    """

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name=TOOL_NAME,
            description=(
                "Create a multiple-choice quiz the user takes in the app, written from the full "
                "text of 1-5 documents of this conversation (attached, referenced or found by "
                "search). Use it when the user asks to be quizzed or tested, to practise, or for "
                "quiz, exam or review questions on documents — not for a quiz as a downloadable "
                "file. The quiz generator writes every question from its source passage with the "
                "quiz-writing rules, so do not write questions yourself. It returns as soon as "
                "writing starts and the user sees a quiz card that opens the quiz. document_ids: "
                "resource ids of the documents. title: a short name in the user's language. "
                "question_count: 5, 10 or 15 when the user names a number, else null (the generator "
                "then writes as many as the documents support). difficulty: easy, balanced or "
                "hard (balanced unless asked). focus: the topic to concentrate on, or null."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "document_ids": {
                        "type": "array",
                        "items": {"type": "string", "minLength": 1},
                        "minItems": 1,
                        "maxItems": MAX_DOCUMENTS,
                    },
                    "title": {"type": "string", "minLength": 1},
                    "question_count": {"type": ["integer", "null"], "enum": [*QUESTION_COUNTS, None]},
                    "difficulty": {"type": "string", "enum": list(DIFFICULTIES)},
                    "focus": {"type": ["string", "null"]},
                },
                "required": ["document_ids", "title", "question_count", "difficulty", "focus"],
                "additionalProperties": False,
            },
            activity_label="Create quiz",
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        creator = invocation.session.services.quiz_creator
        if creator is None:
            return _failure("Quizzes cannot be created here.", "unavailable")
        arguments = invocation.payload.arguments
        documents = tuple(dict.fromkeys(str(value) for value in arguments["document_ids"]))
        problem = _document_problem(invocation, documents)
        if problem is not None:
            return _failure(problem, "invalid_input")
        title = " ".join(str(arguments["title"]).split())
        count = arguments["question_count"]
        difficulty = arguments["difficulty"]
        if not title:
            return _failure("title must not be blank.", "invalid_input")
        if count is not None and count not in QUESTION_COUNTS:
            return _failure("question_count must be 5, 10, 15 or null.", "invalid_input")
        if difficulty not in DIFFICULTIES:
            return _failure("difficulty must be easy, balanced or hard.", "invalid_input")
        focus = " ".join(str(arguments.get("focus") or "").split()) or None
        request = QuizRequest(
            request_id=uuid5(_REQUEST_NAMESPACE, f"{invocation.turn.id}:{invocation.call_id}"),
            source_ids=documents,
            title=title,
            question_count=count,
            difficulty=difficulty,
            focus=focus,
        )
        try:
            artifact = await creator.create_quiz(request)
        except InvalidArgument as exc:
            return _failure(exc.message, "invalid_input")
        except FailedPrecondition as exc:
            # MODULE_DISABLED, a workspace that is not usable: the model tells the user.
            return _failure(exc.message, "failed_precondition")
        except Exception as exc:
            failure = safe_tool_failure(exc)
            if failure is None:
                raise
            return failure
        await invocation.report_progress("artifact", {"artifact": artifact.reference()})
        return ToolResult(
            content=(
                f"Started the quiz {artifact.title} "
                f"({f'{count} questions' if count else 'as many questions as the documents support'}, "
                f"{difficulty}). It is being "
                "written now; the user already sees it as a quiz card in this chat and opens it "
                "from there when it is ready. Tell them so in a sentence, without a link, and do "
                "not write the questions yourself."
            ),
            metadata={"outcome": "success", "result_count": 1},
        )


def _document_problem(invocation: ToolInvocation, documents: tuple[str, ...]) -> str | None:
    """Why ``documents`` cannot be the quiz's sources, or ``None``.

    A source is a document of the step's resources (attached, referenced or
    found), the same snapshot the other resource tools resolve ids against;
    whether its owner can read it is the service's check.
    """

    if not 1 <= len(documents) <= MAX_DOCUMENTS:
        return f"Give 1 to {MAX_DOCUMENTS} document ids."
    for document in documents:
        resource = invocation.resource(document)
        if resource is None or resource.is_collection or not _is_uuid(document):
            return (
                f"{document} is not a document of this conversation. Use the resource id of an "
                "attached, referenced or found document."
            )
    return None


def _is_uuid(value: str) -> bool:
    try:
        UUID(value)
    except ValueError:
        return False
    return True


def _failure(message: str, outcome: str) -> ToolResult:
    return ToolResult(content="", error=message, metadata={"outcome": outcome, "result_count": 0})


__all__ = ["CreateQuiz", "TOOL_NAME"]

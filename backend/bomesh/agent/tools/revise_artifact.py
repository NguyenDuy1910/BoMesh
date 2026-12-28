"""Change a Work artifact of the conversation (the chat route to ReviseArtifact)."""

from __future__ import annotations

from uuid import NAMESPACE_OID, uuid5

from bomesh.agent import ReviseRequest
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec
from bomesh.agent.tools.work_artifact import call_request_id, failure, start_artifact

TOOL_NAME = "revise_artifact"
#: Characters of one change request: the request lines and the person's words.
MAX_INSTRUCTIONS = 4_000
#: Namespace of the per-call ReviseArtifact ``requestId``.
_REQUEST_NAMESPACE = uuid5(NAMESPACE_OID, "bomesh.agent.tools.revise_artifact")


class ReviseArtifact(Tool):
    """Ask the artifact service for a new revision of one Work artifact of the conversation.

    Generic over kinds: the instruction lines are the artifact service's (a
    quiz's ``Replace: N``, a report's ``Write:`` / ``Paragraph:`` and
    ``Action:``). The description names them, so any mode can change work; a
    mode's instructions say when. The
    service owns every rule (``artifacts.revise``, owner only, a GENERATING
    artifact is FAILED_PRECONDITION, idempotency, audit); the ``requestId`` is
    derived from the turn and the call, so the same call never starts a second
    revision.
    """

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name=TOOL_NAME,
            description=(
                "Change a Work artifact of this conversation (a quiz, a report or another draft "
                "listed among the conversation's artifacts): the assistant writes its next "
                "revision as the instructions say, and the user's card shows it. Read the "
                "artifact first (read_resource with its id). artifact_id: the id of a listed "
                "artifact. instructions: the request lines for the artifact's kind, then the "
                "user's own words about the change. A quiz reads plain instructions for the whole "
                "of it ('Difficulty: hard', 'add questions on DNS'), with a line `Questions: N` "
                "holding the new total when questions are added or removed, or `Replace: N` for "
                "question N alone; a report reads one of `Write: N`, `Write: empty`, or "
                "`Paragraph: N.B` with `Action: rewrite | shorten | expand | cite`. "
                "One change at a time: an artifact that is "
                "being written cannot be changed until it is ready. It returns as soon as the "
                "change starts; do not write the changed content yourself."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "artifact_id": {"type": "string", "minLength": 1},
                    "instructions": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": MAX_INSTRUCTIONS,
                    },
                },
                "required": ["artifact_id", "instructions"],
                "additionalProperties": False,
            },
            activity_label="Revise artifact",
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        creator = invocation.session.services.work_creator
        if creator is None:
            return failure("Work artifacts cannot be changed here.", "unavailable")
        arguments = invocation.payload.arguments
        artifact_id = str(arguments["artifact_id"]).strip()
        instructions = str(arguments["instructions"]).strip()
        if not instructions:
            return failure("instructions must not be blank.", "invalid_input")
        listed = {artifact.id for artifact in invocation.agent_context.artifacts}
        listed.update(artifact.id for artifact in creator.artifacts)
        if artifact_id not in listed:
            return failure(
                f"{artifact_id} is not a Work artifact of this conversation. Use the id of a "
                "listed artifact.",
                "invalid_input",
            )
        request = ReviseRequest(
            request_id=call_request_id(_REQUEST_NAMESPACE, invocation),
            artifact_id=artifact_id,
            instructions=instructions,
        )
        artifact = await start_artifact(invocation, creator.revise(request))
        if isinstance(artifact, ToolResult):
            return artifact
        return ToolResult(
            content=(
                f"Started changing {artifact.title}. Its card in this chat shows the new version "
                "when it is ready. Tell the user in one sentence what is being changed, without a "
                "link, and do not write the changed content yourself. When questions are added, "
                "do not promise the total: say it stays smaller when the documents hold no more "
                "facts to ask about."
            ),
            metadata={"outcome": "success", "result_count": 1},
        )


__all__ = ["ReviseArtifact", "TOOL_NAME"]

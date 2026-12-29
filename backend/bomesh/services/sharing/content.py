"""What a public or invited link shows of a conversation or an artifact.

A link is read outside the workspace, so it is not filtered for its reader but
for the workspace: a document may be shown through it (its name, and what was
written from it) only while it is in the sharer's own My files or every member
of the workspace can read it (:func:`shown_outside`). What rests on any other
document is withheld on every read, whatever the sharer can read themselves:

- an answer that cites or read such a document, whose question attached one, or
  that has no source of its own and follows a withheld answer (it is written
  from it);
- a quiz question whose source is one, or that names no source in a quiz made from one;
- any other artifact as a whole: its text is written from all sources together.

The content is what the link took (``resource_shares.message_ids`` or
``artifact_revision``). No resource name, document address or quote leaves.
"""

from __future__ import annotations

import asyncio
import re
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.engine import release_held_connection, transaction_scope
from bomesh.db.models import (
    Artifact,
    ArtifactSourceItem,
    Item,
    ItemRevision,
    Message,
    MessageItem,
)
from bomesh.errors import FailedPrecondition, InvalidArgument, NotFound, PermissionDenied
from bomesh.iam.authorizer import Authorizer, Principal
from bomesh.iam.visibility import READ, ItemVisibility
from bomesh.services.artifacts.artifact_store import current_revision, load_artifact
from bomesh.services.artifacts.quiz import QuizQuestion, read_quiz
from bomesh.services.artifacts.rendering import PDF, ExportSource, library_pictures, render
from bomesh.services.artifacts.support import ArtifactDeps
from bomesh.services.conversations.citations import message_citations
from bomesh.services.conversations.records import AnswerCitation
from bomesh.services.kernel.context import RequestContext
from bomesh.services.knowledge_items.item_store import (
    artifact_copy_id,
    personal_collection_id,
    visible_item_ids,
)

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime

#: The artifacts a link can show, by how: a quiz to take, any other text as pages.
LINK_KINDS = ("quiz", "draft", "study_guide")

_MARKER = re.compile(r"\[(\d+)\]")
#: A Markdown link or image: its label and its address.
_LINK = re.compile(r"!?\[((?:\\.|[^\\\]])*)\]\(\s*<?([^()\s<>]*)>?(?:\s+\"[^\"]*\")?\s*\)")
#: An address on the web that is not a page of a workspace.
_WEB = re.compile(r"(?:https?://|mailto:)(?![^/]+/(?:doc|work|chat|space)/[0-9A-Za-z-]{8,})", re.IGNORECASE)


#: The shared documents being printed now, by artifact and revision.
_printing: dict[tuple[UUID, int], asyncio.Task[bytes]] = {}


@dataclass(frozen=True, slots=True)
class LinkTarget:
    """What a link points at, and what it took of it."""

    workspace_id: UUID
    owner_id: UUID
    conversation_id: UUID | None = None
    message_ids: tuple[UUID, ...] = ()
    artifact_id: UUID | None = None
    artifact_revision: int | None = None


@dataclass(frozen=True, slots=True)
class SharedMessage:
    role: Literal["USER", "ASSISTANT"]
    available: bool
    text: str = ""
    #: The number of each ``[n]`` marker and its document's name.
    sources: tuple[tuple[int, str], ...] = ()
    files: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class SharedQuiz:
    questions: tuple[QuizQuestion, ...]
    withheld_count: int


@dataclass(frozen=True, slots=True)
class SharedContent:
    """Exactly one of ``messages``, ``quiz`` and ``document_available`` is set."""

    messages: tuple[SharedMessage, ...] | None = None
    quiz: SharedQuiz | None = None
    document_available: bool | None = None

    @property
    def shows_anything(self) -> bool:
        if self.messages is not None:
            return any(message.role == "ASSISTANT" and message.available for message in self.messages)
        if self.quiz is not None:
            return bool(self.quiz.questions)
        return bool(self.document_available)


class SharedContentService:
    """Takes what a link will show, and reads it for whoever opens the link."""

    def __init__(self, deps: ArtifactDeps) -> None:
        self._deps = deps

    @classmethod
    def from_runtime(cls, runtime: AppRuntime) -> SharedContentService:
        return cls(ArtifactDeps.from_runtime(runtime))

    async def take(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        *,
        conversation_id: UUID | None,
        artifact_id: UUID | None,
    ) -> LinkTarget:
        """The caller's live conversation or artifact as it is now: its answered turns, or
        its current revision. Refused when there is nothing to show, or nothing left to
        show outside the workspace."""
        async with transaction_scope(self._deps.sessions) as session:
            if conversation_id is not None:
                messages = await _answered_messages(session, conversation_id)
                target = LinkTarget(
                    workspace_id, ctx.user_id, conversation_id=conversation_id, message_ids=messages
                )
                empty = not messages
            else:
                assert artifact_id is not None
                current = await current_revision(session, artifact_id)
                target = LinkTarget(
                    workspace_id,
                    ctx.user_id,
                    artifact_id=artifact_id,
                    artifact_revision=current.revision_number if current is not None else None,
                )
                empty = current is None
        if empty:
            raise FailedPrecondition("There is nothing to share yet.", reason="NOTHING_TO_SHARE")
        if not (await self.read(ctx.authorizer, target)).shows_anything:
            raise FailedPrecondition(
                "Everything here is written from documents that may not leave the workspace.",
                reason="SOURCES_RESTRICTED",
            )
        return target

    async def read(self, authorizer: Authorizer, target: LinkTarget) -> SharedContent:
        """What the link shows now."""
        if target.conversation_id is not None:
            async with transaction_scope(self._deps.sessions) as session:
                return SharedContent(messages=await _messages(session, authorizer, target))
        _, artifact, _, text = await self._artifact(target)
        questions = read_quiz(text) if artifact.kind == "quiz" else None
        async with transaction_scope(self._deps.sessions) as session:
            if questions is None:
                shown = await _shown(session, authorizer, target, (artifact.item_id,))
                return SharedContent(document_available=artifact.item_id in shown)
            sources = [question.source.item for question in questions if question.source is not None]
            shown = await _shown(
                session, authorizer, target, (artifact.item_id, *(item for item in sources if item is not None))
            )
        # A question without a source is judged as the whole quiz is: it may rest on any of its documents.
        kept = tuple(
            q for q in questions if (artifact.item_id if q.source is None else q.source.item) in shown
        )
        return SharedContent(quiz=SharedQuiz(kept, withheld_count=len(questions) - len(kept)))

    async def pages(self, authorizer: Authorizer, target: LinkTarget) -> bytes:
        """The PDF of a shared document, as its owner exports it; a picture that may not
        leave the workspace is a box."""
        if target.artifact_id is None:
            raise InvalidArgument.for_field("token", "This link shows no document.")
        item, artifact, revision, text = await self._artifact(target)
        if artifact.kind == "quiz" and read_quiz(text) is not None:
            raise InvalidArgument.for_field("token", "This link shows a quiz, not a document.")
        async with transaction_scope(self._deps.sessions) as session:
            shown = await _shown(session, authorizer, target, (artifact.item_id,))
        if artifact.item_id not in shown:
            raise PermissionDenied(
                "The document is written from sources that may not leave the workspace.",
                reason="SOURCES_RESTRICTED",
            )
        # Everyone opening the same link at once waits for one conversion.
        key = (artifact.item_id, revision.revision_number)
        pages = _printing.get(key)
        if pages is None:
            pages = _printing[key] = asyncio.create_task(
                self._print(authorizer, target, item, artifact, revision, text)
            )
            pages.add_done_callback(lambda _: _printing.pop(key, None))
        await release_held_connection()
        return await asyncio.shield(pages)

    async def _print(
        self,
        authorizer: Authorizer,
        target: LinkTarget,
        item: Item,
        artifact: Artifact,
        revision: ItemRevision,
        text: str,
    ) -> bytes:
        owner = RequestContext(principal=Principal(target.owner_id), authorizer=authorizer)
        read_picture = library_pictures(self._deps.engine, owner.in_workspace(target.workspace_id))

        async def shown_picture(picture_id: UUID) -> bytes | None:
            async with transaction_scope(self._deps.sessions) as session:
                allowed = await _shown(session, authorizer, target, (picture_id,))
            return await read_picture(picture_id) if picture_id in allowed else None

        return await render(
            ExportSource(title=item.item_name, mime_type=revision.mime_type, kind=artifact.kind, text=text),
            PDF,
            converter=self._deps.runtime.gotenberg(),
            read_picture=shown_picture,
        )

    async def _artifact(self, target: LinkTarget) -> tuple[Item, Artifact, ItemRevision, str]:
        """The shared artifact, the revision the link shows and its text. A deleted newest
        edit leaves the revision before it, as on the artifact's own page."""
        assert target.artifact_id is not None and target.artifact_revision is not None
        async with transaction_scope(self._deps.sessions) as session:
            found = await load_artifact(session, target.workspace_id, target.artifact_id)
            revision = await session.scalar(
                select(ItemRevision)
                .where(
                    ItemRevision.item_id == target.artifact_id,
                    ItemRevision.revision_number <= target.artifact_revision,
                    ItemRevision.deleted_at.is_(None),
                )
                .order_by(ItemRevision.revision_number.desc())
                .limit(1)
            )
        if found is None or revision is None:
            raise NotFound("The share was not found.")
        item, artifact = found
        data = await self._deps.engine.read_revision(item, revision)
        return item, artifact, revision, data.decode("utf-8", errors="replace")


# -- Which documents may be shown -----------------------------------------------------------


async def shown_outside(
    session: AsyncSession,
    authorizer: Authorizer,
    workspace_id: UUID,
    owner_id: UUID,
    item_ids: Iterable[UUID],
) -> dict[UUID, str]:
    """The names of the given items a link of ``owner_id`` may show outside the workspace.

    A document qualifies while it is live and either in the owner's My files or in
    knowledge every member can read. An artifact of the owner, and its copy in My
    files, qualifies while every document it was made from does.
    """
    wanted = list(dict.fromkeys(item_ids))
    if not wanted:
        return {}
    made_from = await _made_from(session, workspace_id, owner_id, wanted)
    documents = {item for item in wanted if item not in made_from}
    documents.update(source for sources in made_from.values() for source in sources if source not in made_from)
    everyone = ItemVisibility(
        workspace_id, await authorizer.visitor_collections(workspace_id, READ), frozenset()
    )
    shown = set(await visible_item_ids(session, everyone, documents))
    own_root = personal_collection_id(workspace_id, owner_id)
    paths = await authorizer.ancestries(documents - shown)
    shown.update(item for item, path in paths.items() if any(node.item_id == own_root for node in path))

    def qualifies(item: UUID, above: frozenset[UUID] = frozenset()) -> bool:
        if item not in made_from:
            return item in shown
        return item not in above and all(qualifies(s, above | {item}) for s in made_from[item])

    names = await session.execute(
        select(Item.id, Item.item_name).where(
            Item.id.in_([item for item in wanted if qualifies(item)]),
            Item.tenant_id == workspace_id,
            Item.deleted_at.is_(None),
        )
    )
    return {item_id: name for item_id, name in names.tuples()}


async def _made_from(
    session: AsyncSession, workspace_id: UUID, owner_id: UUID, items: Sequence[UUID]
) -> dict[UUID, tuple[UUID, ...]]:
    """What each owner's artifact among ``items`` (and among its sources) was made from; a
    My-files copy is made from its artifact."""
    artifacts = set(
        await session.scalars(
            select(Item.id)
            .join(Artifact, Artifact.item_id == Item.id)
            .where(Item.tenant_id == workspace_id, Item.owner_user_id == owner_id)
        )
    )
    copies = {artifact_copy_id(workspace_id, artifact): artifact for artifact in artifacts}
    made_from: dict[UUID, tuple[UUID, ...]] = {}
    pending = set(items)
    while pending:
        made_from.update({item: (copies[item],) for item in pending if item in copies})
        reached = (pending | {copies[item] for item in pending if item in copies}) & artifacts
        reached -= made_from.keys()
        sources: dict[UUID, list[UUID]] = {artifact: [] for artifact in reached}
        if reached:
            rows = await session.execute(
                select(ArtifactSourceItem.artifact_item_id, ArtifactSourceItem.item_id).where(
                    ArtifactSourceItem.artifact_item_id.in_(reached)
                )
            )
            for artifact, source in rows.tuples():
                sources[artifact].append(source)
        made_from.update({artifact: tuple(found) for artifact, found in sources.items()})
        pending = {source for found in sources.values() for source in found} - made_from.keys()
    return made_from


async def _shown(
    session: AsyncSession, authorizer: Authorizer, target: LinkTarget, item_ids: Iterable[UUID]
) -> dict[UUID, str]:
    return await shown_outside(session, authorizer, target.workspace_id, target.owner_id, item_ids)


# -- Conversations --------------------------------------------------------------------------


async def _answered_messages(session: AsyncSession, conversation_id: UUID) -> tuple[UUID, ...]:
    """The active questions that were answered in full, each with its answer, oldest first."""
    rows = await session.execute(
        select(Message.id, Message.role, Message.generation_state, Message.content)
        .where(Message.conversation_id == conversation_id, Message.superseded_at.is_(None))
        .order_by(Message.sequence_number)
    )
    taken: list[UUID] = []
    question: UUID | None = None
    for message_id, role, state, content in rows.tuples():
        if role != "assistant":
            question = message_id
            continue
        if question is not None and state == "completed" and content.strip():
            taken += [question, message_id]
        question = None
    return tuple(taken)


async def _messages(
    session: AsyncSession, authorizer: Authorizer, target: LinkTarget
) -> tuple[SharedMessage, ...]:
    rows = list(
        await session.scalars(
            select(Message)
            .where(Message.id.in_(target.message_ids), Message.conversation_id == target.conversation_id)
            .order_by(Message.sequence_number)
        )
    )
    cited = await message_citations(session, (row.id for row in rows))
    linked = await session.execute(
        select(MessageItem.message_id, MessageItem.relation_type, MessageItem.item_id)
        .where(
            MessageItem.message_id.in_([row.id for row in rows]),
            MessageItem.relation_type.in_(("attachment", "read")),
            MessageItem.deleted_at.is_(None),
        )
        .order_by(MessageItem.position)
    )
    attached: dict[UUID, list[UUID]] = defaultdict(list)
    read: dict[UUID, list[UUID]] = defaultdict(list)
    for message_id, relation, item_id in linked.tuples():
        (attached if relation == "attachment" else read)[message_id].append(item_id)
    names = await _shown(
        session,
        authorizer,
        target,
        [
            *(citation.target.item_id for citations in cited.values() for citation in citations),
            *(item for items in (*attached.values(), *read.values()) for item in items),
        ],
    )
    messages: list[SharedMessage] = []
    asked_with: list[UUID] = []
    withheld_before = False
    for row in rows:
        if row.role != "assistant":
            asked_with = attached[row.id]
            files = tuple(names[item] for item in asked_with if item in names)
            messages.append(SharedMessage("USER", available=True, text=_outside(row.content), files=files))
            continue
        citations = cited.get(row.id, ())
        used = {*(citation.target.item_id for citation in citations), *read[row.id], *asked_with}
        available = used <= names.keys() if used else not withheld_before
        withheld_before = withheld_before or not available
        messages.append(
            SharedMessage(
                "ASSISTANT",
                available=True,
                text=_outside(row.content),
                sources=_sources(row.content, citations, names),
            )
            if available
            else SharedMessage("ASSISTANT", available=False)
        )
    return tuple(messages)


def _sources(
    content: str, citations: Sequence[AnswerCitation], names: dict[UUID, str]
) -> tuple[tuple[int, str], ...]:
    """The documents behind the answer's ``[n]`` markers, by number. An answer stored
    before markers were kept numbers its documents in citation order, as they appear."""
    numbered: dict[int, str] = {}
    for citation in citations:
        for offset in citation.markers:
            if marker := _MARKER.match(content, offset):
                numbered.setdefault(int(marker.group(1)), names[citation.target.item_id])
    if not numbered:
        documents = dict.fromkeys(citation.target.item_id for citation in citations)
        numbered = {number: names[item] for number, item in enumerate(documents, start=1)}
    return tuple(sorted(numbered.items()))


def _outside(markdown: str) -> str:
    """``markdown`` with every link that is not to the web printed as its label."""

    def shown(link: re.Match[str]) -> str:
        return link.group(0) if _WEB.match(link.group(2)) else link.group(1)

    return _LINK.sub(shown, markdown)


__all__ = [
    "LINK_KINDS",
    "LinkTarget",
    "SharedContent",
    "SharedContentService",
    "SharedMessage",
    "SharedQuiz",
    "shown_outside",
]

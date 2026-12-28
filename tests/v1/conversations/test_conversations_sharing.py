"""Links to a conversation: who opens one, what it shows, and what never leaves the workspace.

``member`` reads the restricted ``handbook``; it becomes knowledge every member
reads, whose documents a link may show, once ``WORKSPACE_MEMBERS`` is granted it.
"""

from __future__ import annotations

from typing import Any

import pytest

from conftest import Chat
from conversations_support import (
    answer,
    conversation_url,
    error_reason,
    item_name,
    script_model,
    search,
)
from harness import WORKSPACE_MEMBERS, ApiClient

pytestmark = pytest.mark.asyncio

READ = "/api/v1/shares:read"
RESOLVE = "/api/v1/shares:resolve"


async def _ask(chat: Chat, code: str, question: str, *turn: Any, **body: Any) -> None:
    script_model(chat.runtime, chat.fakes, *turn)
    response = await (await chat.api()).post(
        conversation_url(chat.workspace, code, ":converse"), json={"message": question, **body}
    )
    assert response.status_code == 200, response.text


async def _answered(chat: Chat) -> str:
    """A conversation whose answer cites ``chat.policy``."""
    await chat.index(chat.policy, "Parking is free on weekends.")
    code = (await chat.conversation(displayName="Parking"))["name"].rsplit("/", 1)[-1]
    await _ask(chat, code, "Is parking free?", search("parking"), answer("Free on weekends [[cite:ref_1]]."))
    return code


async def _share(chat: Chat, code: str, audience: str = "PUBLIC", **fields: Any) -> Any:
    return await (await chat.api()).post(
        f"/api/v1/workspaces/{chat.workspace.id}/shares",
        json={
            "kind": "SHARE",
            "target": f"workspaces/{chat.workspace.id}/conversations/{code}",
            "audience": audience,
            **fields,
        },
    )


async def _link(chat: Chat, code: str, audience: str = "PUBLIC", **fields: Any) -> dict[str, Any]:
    response = await _share(chat, code, audience, **fields)
    assert response.status_code == 200, response.text
    return response.json()


async def _open(api: ApiClient, share: dict[str, Any], method: str = READ) -> Any:
    return await api.post(method, json={"token": share["uri"].removeprefix("/s/")})


async def _turns(api: ApiClient, share: dict[str, Any]) -> list[tuple[str, str | None]]:
    """``(role, text)`` of what the link shows; the text of a withheld answer is ``None``."""
    response = await _open(api, share)
    assert response.status_code == 200, response.text
    return [
        (m["role"], None if m.get("available") is False else m["text"])
        for m in response.json()["conversation"]["messages"]
    ]


async def test_a_conversation_is_its_owners_even_when_a_link_exists(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    code = await _answered(chat)
    await _link(chat, code)
    colleague = await chat.api(await chat.world.add_member(chat.workspace))

    for path in ("", "/messages"):
        assert (await colleague.get(conversation_url(chat.workspace, code, path))).status_code == 403


async def test_a_public_link_shows_the_answer_to_anyone_and_names_nothing_inside(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    code = await _answered(chat)
    share = await _link(chat, code)

    response = await _open(chat.client, share)

    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    shown = response.json()
    assert shown["displayName"] == "Parking" and "own" not in shown
    assert shown["conversation"]["messages"] == [
        {"role": "USER", "text": "Is parking free?"},
        {
            "role": "ASSISTANT",
            "text": "Free on weekends [1].",
            "sources": [{"number": 1, "displayName": "Leave policy"}],
        },
    ]
    for inside in (chat.workspace.id, chat.policy.id, chat.handbook.id, code):
        assert str(inside) not in response.text
    resolved = (await _open(chat.client, share, RESOLVE)).json()
    assert resolved["canOpen"] is True and resolved["audience"] == "PUBLIC"
    assert "target" not in resolved and "workspaceDisplayName" not in resolved
    # Reading a link gives no way to the document it names.
    assert (await chat.client.get(f"/api/v1/{item_name(chat.policy)}")).status_code == 401


async def test_only_the_encrypted_address_opens_a_link(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    share = await _link(chat, await _answered(chat))
    share_id, token = share["name"].rsplit("/", 1)[-1], share["uri"].removeprefix("/s/")
    assert share_id not in token

    altered = token[:-4] + ("AAAA" if not token.endswith("AAAA") else "BBBB")
    for wrong in (share_id, altered, "nothing"):
        for method in (READ, RESOLVE):
            assert (await chat.client.post(method, json={"token": wrong})).status_code == 404

    listed = (await (await chat.api()).get(f"/api/v1/workspaces/{chat.workspace.id}/shares")).json()["shares"]
    assert [entry["uri"] for entry in listed] == [share["uri"]]


async def test_later_turns_stay_private_until_the_link_is_refreshed(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    code = await _answered(chat)
    share = await _link(chat, code)
    before = await _turns(chat.client, share)
    await _ask(chat, code, "My salary is 900, is that fair?", answer("It is."))

    assert await _turns(chat.client, share) == before

    owner = await chat.api()
    refreshed = await owner.post(f"/api/v1/{share['name']}:refresh")
    assert refreshed.status_code == 200, refreshed.text
    assert refreshed.json()["uri"] == share["uri"]
    assert await _turns(chat.client, share) == [
        *before,
        ("USER", "My salary is 900, is that fair?"),
        ("ASSISTANT", "It is."),
    ]


async def test_answers_from_restricted_documents_and_what_follows_them_are_withheld(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    code = (await chat.conversation())["name"].rsplit("/", 1)[-1]
    await _ask(chat, code, "Hello", answer("Hello to you."))
    await chat.index(chat.policy, "Parking is free on weekends.")
    await _ask(chat, code, "Is parking free?", search("parking"), answer("Free on weekends [[cite:ref_1]]."))
    # No source of its own: it is written from the answer before it.
    await _ask(chat, code, "Say it again", answer("On weekends it is free."))
    share = await _link(chat, code)
    assert None not in [text for _, text in await _turns(chat.client, share)]

    await chat.world.revoke(WORKSPACE_MEMBERS, on=chat.handbook)

    withheld = [
        ("USER", "Hello"),
        ("ASSISTANT", "Hello to you."),
        ("USER", "Is parking free?"),
        ("ASSISTANT", None),
        ("USER", "Say it again"),
        ("ASSISTANT", None),
    ]
    assert await _turns(chat.client, share) == withheld
    # Its owner, who still reads the document, sees what the others see.
    assert await _turns(await chat.api(), share) == withheld


async def test_a_question_asked_about_a_restricted_attachment_has_its_answer_withheld(chat: Chat) -> None:
    code = (await chat.conversation())["name"].rsplit("/", 1)[-1]
    await _ask(chat, code, "Hello", answer("Hello to you."))
    await _ask(chat, code, "Sum this up", answer("Leave is 12 days."), attachments=[item_name(chat.policy)])
    share = await _link(chat, code)

    response = await _open(chat.client, share)

    assert "12 days" not in response.text and "Leave policy" not in response.text


async def test_a_conversation_with_nothing_to_show_is_refused(chat: Chat) -> None:
    empty = (await chat.conversation())["name"].rsplit("/", 1)[-1]
    nothing = await _share(chat, empty)
    restricted = await _share(chat, await _answered(chat))

    assert (nothing.status_code, error_reason(nothing)) == (400, "NOTHING_TO_SHARE")
    assert (restricted.status_code, error_reason(restricted)) == (400, "SOURCES_RESTRICTED")


async def test_an_invited_link_opens_only_for_the_invited_email_member_or_not(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    guest, other = await chat.world.make_user(), await chat.world.add_member(chat.workspace)
    share = await _link(chat, await _answered(chat), "INVITED", invitedEmails=[f" {guest.email.upper()} "])
    assert share["invitedEmails"] == [guest.email.casefold()]

    signed_out = await _open(chat.client, share)
    assert signed_out.status_code == 401
    assert (await _open(chat.client, share, RESOLVE)).json() == {
        "canOpen": False, "canAccept": False, "reason": "SIGN_IN_REQUIRED",
    }
    refused = await _open(await chat.api(other), share)
    assert (refused.status_code, error_reason(refused)) == (403, "NOT_IN_AUDIENCE")
    resolved = (await _open(await chat.api(other), share, RESOLVE)).json()
    assert resolved["reason"] == "NOT_IN_AUDIENCE" and "targetDisplayName" not in resolved
    assert len(await _turns(await chat.api(guest), share)) == 2

    changed = await (await chat.api()).patch(
        f"/api/v1/{share['name']}",
        params={"updateMask": "audience,invitedEmails"},
        json={"kind": "SHARE", "target": share["target"], "audience": "PUBLIC"},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["uri"] == share["uri"] and "invitedEmails" not in changed.json()
    assert len(await _turns(chat.client, share)) == 2


async def test_only_the_owner_shares_and_changes_a_conversation_link(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    code = await _answered(chat)
    share = await _link(chat, code)
    admin = await chat.api(chat.admin)

    created = await admin.post(
        f"/api/v1/workspaces/{chat.workspace.id}/shares",
        json={"kind": "SHARE", "target": share["target"], "audience": "PUBLIC"},
    )
    refreshed = await admin.post(f"/api/v1/{share['name']}:refresh")
    # Whoever manages the workspace can still end a link.
    ended = await admin.delete(f"/api/v1/{share['name']}")

    assert (created.status_code, refreshed.status_code, ended.status_code) == (403, 403, 200)
    for audience in ("WORKSPACE", None):
        body = {"kind": "SHARE", "target": share["target"], "audience": audience}
        assumed = await (await chat.api()).post(f"/api/v1/workspaces/{chat.workspace.id}/shares", json=body)
        assert assumed.status_code == 400


async def test_a_link_ends_with_its_revocation_its_conversation_and_its_owners_membership(chat: Chat) -> None:
    await chat.world.grant(WORKSPACE_MEMBERS, "roles/collectionViewer", on=chat.handbook)
    code = await _answered(chat)
    share = await _link(chat, code)
    owner, url = await chat.api(), conversation_url(chat.workspace, code)

    await owner.delete(url)
    assert (await _open(chat.client, share)).status_code == 404
    await owner.post(conversation_url(chat.workspace, code, ":undelete"), json={})
    assert (await _open(chat.client, share)).status_code == 200

    second = await _link(chat, code)
    await owner.delete(f"/api/v1/{share['name']}")
    revoked = await _open(chat.client, share)
    assert (revoked.status_code, error_reason(revoked)) == (400, "REVOKED")

    removed = await (await chat.api(chat.admin)).delete(
        f"/api/v1/workspaces/{chat.workspace.id}/members/{chat.member.id}"
    )
    assert removed.status_code == 200, removed.text
    for method in (READ, RESOLVE):
        assert (await _open(chat.client, second, method)).status_code == 404

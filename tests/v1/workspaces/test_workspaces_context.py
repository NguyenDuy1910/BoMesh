"""GetWorkspaceContext and CountWorkspaceResources: one call answers what the separate reads answer."""

from __future__ import annotations

from typing import Any

import pytest

from bomesh.db.models import Tenant, User
from harness import ApiClient, World
from workspaces_support import set_visibility, ws_path

pytestmark = pytest.mark.asyncio

LISTS = {
    "ITEMS": "items",
    "CONTRIBUTIONS": "contributions",
    "REQUESTS": "requests",
    "SOURCES": "sources",
    "CONNECTIONS": "connections",
    "NOTIFICATIONS": "members/me/notifications",
}


async def _count(api: ApiClient, workspace: Tenant, *queries: tuple[str, str | None]) -> list[Any]:
    response = await api.post(
        f"{ws_path(workspace)}:countResources",
        json={
            "queries": [
                {"collection": collection} | ({"filter": text} if text else {})
                for collection, text in queries
            ]
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["counts"]


async def _total(api: ApiClient, workspace: Tenant, collection: str, text: str | None) -> int:
    response = await api.get(
        f"{ws_path(workspace)}/{LISTS[collection]}",
        params={"pageSize": 1} | ({"filter": text} if text else {}),
    )
    assert response.status_code == 200, response.text
    return response.json()["totalSize"]


@pytest.fixture
def api(client: ApiClient) -> ApiClient:
    """The unauthenticated client; ``as_`` signs a caller in."""
    return client


async def _library(world: World, workspace: Tenant, owner: User) -> tuple[Any, Any]:
    """A shared collection (two published, one draft) and a restricted one with a document."""
    shared = await world.make_collection(
        workspace,
        grants={owner: "roles/collectionOwner", "workspaceMembers": "roles/collectionViewer"},
    )
    for published in (True, True, False):
        await world.make_document(shared, published=published)
    restricted = await world.make_collection(workspace, grants={owner: "roles/collectionOwner"})
    await world.make_document(restricted)
    return shared, restricted


async def test_counts_equal_the_total_size_of_each_list(api: ApiClient, world: World) -> None:
    owner, colleague = await world.make_user(), await world.make_user()
    workspace = await world.make_workspace(owner)
    await world.add_member(workspace, colleague)
    shared, _ = await _library(world, workspace, owner)
    root = f"workspaces/{workspace.id}/items/{shared.id}"
    queries: list[tuple[str, str | None]] = [
        ("ITEMS", None),
        ("NOTIFICATIONS", "read = false"),
        ("ITEMS", "itemKind = DOCUMENT AND document.publicationState = PUBLISHED"),
        ("CONTRIBUTIONS", 'state = "IN_REVIEW"'),
        ("ITEMS", f'itemKind = DOCUMENT AND ancestors:"{root}"'),
        ("REQUESTS", 'state = "OPEN"'),
        ("ITEMS", "itemKind = DOCUMENT AND document.assessment.verdict = REVIEW"),
        ("ITEMS", 'displayName = "no such item"'),
    ]
    totals = {}
    for user in (owner, colleague):
        client = await api.as_(user)
        expected = [await _total(client, workspace, *query) for query in queries]
        assert [count["totalSize"] for count in await _count(client, workspace, *queries)] == expected
        totals[user.id] = expected
    # The restricted collection and the draft count for the owner only.
    assert totals[owner.id][2] == 3
    assert totals[colleague.id][2] == 2


async def test_a_refused_count_answers_its_error_and_the_others_still_count(
    api: ApiClient, world: World
) -> None:
    owner, member = await world.make_user(), await world.make_user()
    workspace = await world.make_workspace(owner)
    await world.add_member(workspace, member)
    _, restricted = await _library(world, workspace, owner)
    hidden = f"workspaces/{workspace.id}/items/{restricted.id}"
    counts = await _count(
        await api.as_(member),
        workspace,
        ("SOURCES", None),
        ("ITEMS", "itemKind = DOCUMENT"),
        ("ITEMS", f'ancestors:"{hidden}"'),
        ("ITEMS", "nonsense = 1"),
    )
    assert [count.get("error", {}).get("code") for count in counts] == [7, None, 7, 3]
    assert counts[1] == {"totalSize": 2}


async def test_counting_needs_membership_and_a_bounded_batch(api: ApiClient, world: World) -> None:
    owner, stranger = await world.make_user(), await world.make_user()
    workspace = await world.make_workspace(owner)
    url = f"{ws_path(workspace)}:countResources"
    query = {"queries": [{"collection": "ITEMS"}]}
    assert (await (await api.as_(stranger)).post(url, json=query)).status_code == 403
    assert (await api.post(url, json=query)).status_code == 401
    client = await api.as_(owner)
    for queries in ([], [{"collection": "ITEMS"}] * 101, [{"collection": "SPACES"}]):
        assert (await client.post(url, json={"queries": queries})).status_code == 400


async def test_a_platform_admin_without_a_membership_does_not_open_a_workspace(
    api: ApiClient, world: World
) -> None:
    workspace = await world.make_workspace(await world.make_user())
    admin = await world.platform_admin(await world.make_user())
    client = await api.as_(admin)
    assert (await client.get(ws_path(workspace))).status_code == 200  # its metadata
    assert (await client.get(f"{ws_path(workspace)}/context")).status_code in (403, 404)


async def test_context_is_what_the_separate_reads_answer(api: ApiClient, world: World) -> None:
    owner, member = await world.make_user(), await world.make_user()
    workspace = await world.make_workspace(owner)
    await world.add_member(workspace, member)
    for user in (owner, member):
        client = await api.as_(user)
        context = (await client.get(f"{ws_path(workspace)}/context")).json()
        assert context["name"] == f"workspaces/{workspace.id}/context"
        for part, path in (
            ("workspace", ""),
            ("member", "/members/me"),
            ("settings", "/settings"),
            ("assistant", "/assistant"),
        ):
            assert context[part] == (await client.get(ws_path(workspace) + path)).json(), part
        asked = ["items.list", "members.create", "workspaces.update", "sources.list"]
        held = await client.post(
            f"{ws_path(workspace)}:testIamPermissions", json={"permissions": asked}
        )
        assert [p for p in asked if p in context["permissions"]] == held.json()["permissions"]
        assert (context["hasSpaces"], context["hasRequests"]) == (False, False)


async def test_context_says_whether_spaces_and_requests_have_anything(
    api: ApiClient, world: World
) -> None:
    owner = await world.make_user()
    workspace = await world.make_workspace(owner)
    client = await api.as_(owner)
    space = await world.make_space(workspace, owner)

    async def offers() -> tuple[bool, bool]:
        context = (await client.get(f"{ws_path(workspace)}/context")).json()
        return context["hasSpaces"], context["hasRequests"]

    assert await offers() == (True, False)
    created = await client.post(
        f"{ws_path(workspace)}/spaces/{space.code}/requestTypes",
        json={"displayName": "Transcript"},
    )
    assert created.status_code == 200, created.text
    assert await offers() == (True, True)
    for module in ("requests", "spaces"):
        off = await client.patch(
            f"{ws_path(workspace)}/settings",
            params={"updateMask": f"modules.{module}"},
            json={"modules": {module: False}},
        )
        assert off.status_code == 200, off.text
        assert await offers() == (module == "requests", False)


async def test_a_visitor_reads_the_reduced_context_of_a_public_workspace_only(
    api: ApiClient, world: World, sessions
) -> None:
    owner = await world.make_user()
    private = await world.make_workspace(owner)
    assert (await api.get(f"{ws_path(private)}/context")).status_code == 401
    stranger = await api.as_(await world.make_user())
    assert (await stranger.get(f"{ws_path(private)}/context")).status_code == 403

    await set_visibility(sessions, private, "public")
    for client in (api, stranger):
        context = (await client.get(f"{ws_path(private)}/context")).json()
        assert "member" not in context
        for part, path in (("workspace", ""), ("settings", "/settings"), ("assistant", "/assistant")):
            assert context[part] == (await client.get(ws_path(private) + path)).json(), part
        role = (await client.get("/api/v1/roles/workspaceMember")).json()
        assert context["permissions"] == role["includedPermissions"]
        assert (context["hasSpaces"], context["hasRequests"]) == (False, False)

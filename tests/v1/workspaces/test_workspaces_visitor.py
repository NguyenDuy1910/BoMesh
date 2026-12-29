"""The visitor preview of a public workspace (``auth_contract.md`` "Visitor preview").

A visitor is a caller without a bearer token, or signed in without an ACTIVE
membership, of an ACTIVE PUBLIC workspace. It reads the public directory, the
workspace's identity, its reduced settings and assistant, the predefined roles,
the published taxonomy and the catalog the ``all_members`` grants reach in the
Browse scope; nothing else.
"""

from __future__ import annotations

from uuid import uuid4

import pytest
from sqlalchemy import update

from bomesh.db.models import Item, ItemIndexState, Tenant
from harness import ApiClient, World
from taxonomy_support import C, label, publish_scheme
from workspaces_support import set_status, set_visibility, ws_path

pytestmark = pytest.mark.asyncio

PUBLIC = {"filter": "visibility = PUBLIC"}
#: The Workspace fields a visitor reads.
IDENTITY = {"name", "uid", "displayName", "code", "visibility", "memberCount", "logoUri"}
#: Everything a visitor's item may carry (``ItemRecord.catalog``).
ITEM_FIELDS = {
    "name",
    "itemKind",
    "itemType",
    "displayName",
    "parentItem",
    "ancestors",
    "state",
    "createTime",
    "updateTime",
    "etag",
    "collection",
    "document",
}
DOCUMENT_FIELDS = {
    "mimeType",
    "concepts",
    "summary",
    "publicationState",
    "collectionKind",
    "indexingState",
    "cover",
}


async def _public(world: World, sessions, owner, **kwargs) -> Tenant:
    workspace = await world.make_workspace(owner, **kwargs)
    await set_visibility(sessions, workspace, "public")
    return workspace


async def _processed(sessions, *documents: Item) -> None:
    """Mark documents indexed (``indexingState`` SUCCEEDED or OUTDATED: the Browse scope)."""
    async with sessions.begin() as session:
        await session.execute(
            update(ItemIndexState)
            .where(ItemIndexState.item_id.in_([document.id for document in documents]))
            .values(index_status="ready", processed_version="v-test")
        )


def _names(response, key: str = "items") -> list[str]:
    assert response.status_code == 200, response.text
    return [entry["name"] for entry in response.json().get(key, [])]


def _item(workspace: Tenant, item: Item) -> str:
    return f"workspaces/{workspace.id}/items/{item.id}"


# -- Directory and workspace identity ----------------------------------------------


async def test_anonymous_directory_in_directory_order(
    client: ApiClient, world: World, sessions
) -> None:
    owner = await world.make_user()
    crowded = await _public(world, sessions, owner, name="Crowded")
    for _ in range(2):
        await world.add_member(crowded)
    alpha = await _public(world, sessions, owner, name="Alpha")
    beta = await _public(world, sessions, owner, name="Beta")
    zulu = await _public(world, sessions, owner, name="Zulu")
    await world.make_workspace(owner, name="Private")
    suspended = await _public(world, sessions, owner, name="Suspended")
    await set_status(sessions, suspended, "suspended")

    listed = await client.get("/api/v1/workspaces", params=PUBLIC)
    assert listed.status_code == 200, listed.text
    workspaces = listed.json()["workspaces"]
    # memberCount descending, then displayName.
    assert [w["uid"] for w in workspaces] == [
        str(crowded.id),
        str(alpha.id),
        str(beta.id),
        str(zulu.id),
    ]
    assert all(set(w) <= IDENTITY for w in workspaces)

    by_code = await client.get(
        "/api/v1/workspaces", params={"filter": f'visibility = PUBLIC AND code = "{beta.code}"'}
    )
    assert [w["uid"] for w in by_code.json()["workspaces"]] == [str(beta.id)]
    ordered = await client.get("/api/v1/workspaces", params={**PUBLIC, "orderBy": "displayName"})
    assert [w["displayName"] for w in ordered.json()["workspaces"]][0] == "Alpha"

    # Only the directory is served without a token.
    assert (await client.get("/api/v1/workspaces")).status_code == 401
    loose = {"filter": "NOT visibility = PRIVATE"}
    assert (await client.get("/api/v1/workspaces", params=loose)).status_code == 401

    # A member reads its own workspace whole within the directory.
    member_view = await (await client.as_(owner)).get("/api/v1/workspaces", params=PUBLIC)
    assert {w["uid"]: "state" in w for w in member_view.json()["workspaces"]}[str(crowded.id)]


async def test_get_workspace_as_visitor(client: ApiClient, world: World, sessions) -> None:
    owner = await world.make_user()
    public = await _public(world, sessions, owner)
    private = await world.make_workspace(owner)
    stranger = await client.as_(await world.make_user())

    anonymous = await client.get(ws_path(public))
    assert anonymous.status_code == 200, anonymous.text
    assert set(anonymous.json()) <= IDENTITY
    assert anonymous.json()["code"] == public.code
    signed_in = await stranger.get(ws_path(public))
    assert signed_in.status_code == 200
    assert set(signed_in.json()) <= IDENTITY
    assert "state" in (await (await client.as_(owner)).get(ws_path(public))).json()

    assert (await client.get(ws_path(private))).status_code == 401
    assert (await client.get(ws_path(uuid4()))).status_code == 401
    assert (await stranger.get(ws_path(private))).status_code == 403
    # Every other workspace read still needs membership.
    assert (await client.get(f"{ws_path(public)}/members")).status_code == 401
    assert (await stranger.get(f"{ws_path(public)}/members")).status_code == 403


async def test_settings_and_assistant_are_reduced(client: ApiClient, world: World, sessions) -> None:
    owner = await world.make_user()
    workspace = await _public(world, sessions, owner)
    owner_api = await client.as_(owner)
    saved = await owner_api.patch(
        f"{ws_path(workspace)}/assistant",
        params={"updateMask": "welcomeMessage,starterPrompts,instructions"},
        json={
            "welcomeMessage": "Xin chào",
            "instructions": "Secret instructions",
            "starterPrompts": [
                {"title": "Everyone", "prompt": "Ask anything"},
                {"title": "Admins", "prompt": "Admin only", "roles": ["roles/workspaceAdmin"]},
            ],
        },
    )
    assert saved.status_code == 200, saved.text

    settings = await client.get(f"{ws_path(workspace)}/settings")
    assert settings.status_code == 200, settings.text
    assert set(settings.json()) <= {"name", "modules", "branding"}
    assert "modules" in settings.json()

    assistant = await client.get(f"{ws_path(workspace)}/assistant")
    assert assistant.status_code == 200, assistant.text
    body = assistant.json()
    assert set(body) <= {"name", "welcomeMessage", "starterPrompts", "modes"}
    assert body["welcomeMessage"] == "Xin chào"
    assert [p["title"] for p in body["starterPrompts"]] == ["Everyone"]
    # The same modes as a member (what they start with too); only sending asks to sign in.
    full = (await owner_api.get(f"{ws_path(workspace)}/assistant")).json()
    assert [m["key"] for m in body["modes"]] == ["ask", "practice", "report"]
    assert body["modes"] == full["modes"]
    templates = await client.get(f"{ws_path(workspace)}/artifactTemplates")
    assert templates.status_code == 200, templates.text
    assert {t["kind"] for t in templates.json()["artifactTemplates"]} == {"DRAFT", "QUIZ"}
    started = await client.post(f"{ws_path(workspace)}/conversations", json={"mode": "practice"})
    assert started.status_code == 401

    assert full["instructions"] == "Secret instructions"
    assert len(full["starterPrompts"]) == 2

    private = await world.make_workspace(owner)
    assert (await client.get(f"{ws_path(private)}/settings")).status_code == 401
    assert (await client.get(f"{ws_path(private)}/assistant")).status_code == 401
    assert (await client.get(f"{ws_path(private)}/artifactTemplates")).status_code == 401


async def test_predefined_roles_and_permissions_need_no_token(client: ApiClient) -> None:
    role = await client.get("/api/v1/roles/workspaceMember")
    assert role.status_code == 200, role.text
    assert "items.list" in role.json()["includedPermissions"]
    assert (await client.get("/api/v1/roles")).status_code == 200
    assert (await client.get("/api/v1/permissions")).status_code == 200


# -- Items --------------------------------------------------------------------------


async def _catalog_world(world: World, sessions):
    owner = await world.make_user()
    workspace = await _public(world, sessions, owner)
    shelf = await world.make_collection(
        workspace, item_name="Shelf", grants={"workspaceMembers": "roles/collectionViewer"}
    )
    hidden = await world.make_collection(workspace, item_name="Admins only")
    shown = await world.make_document(shelf, item_name="Shown")
    unpublished = await world.make_document(shelf, item_name="Draft", published=False)
    pending = await world.make_document(shelf, item_name="Pending")
    secret = await world.make_document(hidden, item_name="Secret")
    personal = await world.make_collection(workspace, personal_for=owner)
    mine = await world.make_document(personal, item_name="Mine")
    await _processed(sessions, shown, unpublished, secret, mine)
    return owner, workspace, shelf, hidden, shown, secret


async def test_visitor_lists_and_searches_the_all_members_catalog(
    client: ApiClient, world: World, sessions
) -> None:
    owner, workspace, shelf, hidden, shown, secret = await _catalog_world(world, sessions)
    items = f"{ws_path(workspace)}/items"

    listed = await client.get(items, params={"view": "FULL", "showDeleted": "true", "showLocked": "true"})
    assert sorted(_names(listed)) == sorted([_item(workspace, shelf), _item(workspace, shown)])
    assert listed.json()["totalSize"] == 2
    document = next(e for e in listed.json()["items"] if e["name"] == _item(workspace, shown))
    assert [a["name"] for a in document["ancestors"]] == [_item(workspace, shelf)]
    # A token that does not resolve is refused, never read as a visitor.
    assert (await client.with_token("garbage").get(items)).status_code == 401
    for entry in listed.json()["items"]:
        assert set(entry) <= ITEM_FIELDS
        assert set(entry.get("document", {})) <= DOCUMENT_FIELDS
        assert set(entry.get("collection", {})) <= {"description", "childCount", "documentCount"}

    searched = await client.post(f"{items}:search", json={})
    assert searched.status_code == 200, searched.text
    results = searched.json().get("results", [])
    assert [r["item"]["name"] for r in results] == [_item(workspace, shown)]
    assert set(results[0]["item"]["document"]) <= DOCUMENT_FIELDS

    # A document address resolves through the name filter, only inside the catalog.
    by_name = await client.get(items, params={"filter": f'name = "{_item(workspace, shown)}"'})
    assert _names(by_name) == [_item(workspace, shown)]
    outside = await client.get(items, params={"filter": f'name = "{_item(workspace, secret)}"'})
    assert _names(outside) == []
    # Naming a collection outside the catalog is refused like an absent one.
    inside = await client.get(items, params={"filter": f'parentItem = "{_item(workspace, shelf)}"'})
    assert _names(inside) == [_item(workspace, shown)]
    refused = await client.get(items, params={"filter": f'parentItem = "{_item(workspace, hidden)}"'})
    assert refused.status_code == 401

    # Text search, related items, the item itself: membership only.
    assert (await client.post(f"{items}:search", json={"query": "shown"})).status_code == 401
    related = {"relatedItem": _item(workspace, shown)}
    assert (await client.post(f"{items}:search", json=related)).status_code == 401
    assert (await client.get(f"{items}/{shown.id}")).status_code == 401

    # A member sees more than the visitor (the owner reads every collection).
    member = await (await client.as_(owner)).get(items)
    assert _item(workspace, secret) in _names(member)


async def test_signed_in_non_member_is_a_visitor(client: ApiClient, world: World, sessions) -> None:
    owner, workspace, shelf, _, shown, _ = await _catalog_world(world, sessions)
    stranger = await world.make_user()
    api = await client.as_(stranger)
    items = f"{ws_path(workspace)}/items"

    assert sorted(_names(await api.get(items))) == sorted(
        [_item(workspace, shelf), _item(workspace, shown)]
    )
    assert (await api.post(f"{items}:search", json={"query": "shown"})).status_code == 403
    assert (await api.get(f"{items}/{shown.id}")).status_code == 403

    joined = await api.post(f"{ws_path(workspace)}:join", json={})
    assert joined.status_code == 200, joined.text
    member_view = (await api.get(items)).json()["items"]
    assert any("creator" in entry or "access" in entry for entry in member_view)
    assert (await api.get(f"{items}/{shown.id}")).status_code == 200


async def test_making_the_workspace_private_ends_the_preview(
    client: ApiClient, world: World, sessions
) -> None:
    _, workspace, _, _, _, _ = await _catalog_world(world, sessions)
    stranger = await client.as_(await world.make_user())
    items = f"{ws_path(workspace)}/items"
    assert (await client.get(items)).status_code == 200

    await set_visibility(sessions, workspace, "private")
    assert (await client.get(items)).status_code == 401
    assert (await client.post(f"{items}:search", json={})).status_code == 401
    assert (await client.get(ws_path(workspace))).status_code == 401
    assert (await stranger.get(items)).status_code == 403
    listed = await client.get("/api/v1/workspaces", params=PUBLIC)
    assert str(workspace.id) not in [w["uid"] for w in listed.json()["workspaces"]]

    await set_visibility(sessions, workspace, "public")
    await set_status(sessions, workspace, "suspended")
    assert (await client.get(items)).status_code == 401


# -- Taxonomy ----------------------------------------------------------------------


async def test_visitor_reads_the_published_taxonomy(
    client: ApiClient, world: World, sessions
) -> None:
    owner, workspace, _, _, shown, _ = await _catalog_world(world, sessions)
    scheme = await publish_scheme(
        sessions,
        workspace.id,
        owner.id,
        "topic",
        [C("law", "Luật", definition="Văn bản pháp luật."), C("tax", "Thuế", broader=("law",))],
        name="Chủ đề",
    )
    await label(sessions, shown.id, scheme, "tax")
    owner_api = await client.as_(owner)
    base = f"{ws_path(workspace)}/conceptSchemes"
    draft_scheme = await owner_api.post(
        base,
        params={"conceptSchemeId": "draft"},
        json={"displayName": "Draft", "purpose": "CLASSIFICATION"},
    )
    assert draft_scheme.status_code == 200, draft_scheme.text
    draft = await owner_api.post(
        f"{base}/topic/concepts",
        params={"conceptId": "unseen"},
        json={"prefLabels": [{"languageCode": "vi", "text": "Chưa công bố"}]},
    )
    assert draft.status_code == 200, draft.text

    schemes = await client.get(base)
    assert schemes.status_code == 200, schemes.text
    assert [s["name"] for s in schemes.json()["conceptSchemes"]] == [
        f"workspaces/{workspace.id}/conceptSchemes/topic"
    ]
    assert "llmPolicy" not in schemes.json()["conceptSchemes"][0]
    assert (await client.get(f"{base}/topic")).status_code == 200
    assert (await client.get(f"{base}/draft")).status_code == 404

    concepts = await client.get(f"{base}/topic/concepts")
    assert concepts.status_code == 200, concepts.text
    by_name = {c["name"].rsplit("/", 1)[1]: c for c in concepts.json()["concepts"]}
    assert set(by_name) == {"law", "tax"}
    assert by_name["law"]["documentCount"] == 1
    assert by_name["tax"]["broader"] == [f"{base.removeprefix('/api/v1/')}/topic/concepts/law"]
    assert "inReviewCount" not in by_name["tax"] and "etag" not in by_name["tax"]
    assert (await client.get(f"{base}/topic/concepts/tax")).status_code == 200
    assert (await client.get(f"{base}/topic/concepts/unseen")).status_code == 404
    # Groups, versions and the rest of the taxonomy stay member-only.
    assert (await client.get(f"{base}/topic/groups")).status_code == 401

    await set_visibility(sessions, workspace, "private")
    assert (await client.get(base)).status_code == 401

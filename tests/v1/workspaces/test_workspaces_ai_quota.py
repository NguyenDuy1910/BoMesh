"""AI quotas: counting, limits and their precedence, who sees what, and the platform summary."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import AiUsageDay, AuditLog, Tenant, User
from bomesh.errors import ResourceExhausted
from bomesh.services.ai_usage.ledger import AiUsageLedger
from bomesh.services.ai_usage.limits import QuotaMonth, ensure_ai_allowed
from bomesh.services.ai_usage.metering import AI_USAGE, UsageCount, UsageKey, ai_usage_scope, record_usage
from harness import ApiClient, Sessions, World

pytestmark = pytest.mark.asyncio


def _url(workspace: Tenant, suffix: str = "/aiQuota") -> str:
    return f"/api/v1/workspaces/{workspace.id}{suffix}"


def _use(workspace: Tenant | None, user: User | None, tokens: int, *, purpose: str = "chat",
         provider: str = "openai", model: str = "model-1", cost: float | None = None) -> None:
    """Count one response of ``tokens`` input tokens, as a model client does."""
    with ai_usage_scope(
        tenant_id=workspace.id if workspace else None,
        user_id=user.id if user else None,
        purpose=purpose,  # type: ignore[arg-type]
    ):
        record_usage(provider, {"input_tokens": tokens, "output_tokens": 0, "cost": cost}, model=model)


async def _rows(sessions: Sessions) -> list[AiUsageDay]:
    async with sessions() as session:
        return list(await session.scalars(select(AiUsageDay)))


async def _allowed(sessions: Sessions, workspace: Tenant, user: User) -> str:
    """``ok``, or the scope of the limit that stops ``user``."""
    async with transaction_scope(sessions) as session:
        try:
            await ensure_ai_allowed(session, workspace.id, user.id)
        except ResourceExhausted as error:
            assert error.reason == "AI_LIMIT_REACHED"
            assert error.metadata["resetTime"] == QuotaMonth.current().reset_time
            return error.metadata["limitScope"]
    return "ok"


# -- Counting -----------------------------------------------------------------------


async def test_concurrent_writers_add_to_one_counter(sessions: Sessions, world: World) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    today = QuotaMonth.current().first_day
    count = UsageCount(1, 10, 4, 5, Decimal("0.01"))
    keys = [
        UsageKey(today, workspace.id, admin.id, "openrouter", "m", "chat"),
        # NULLs are one key too: no person, no workspace.
        UsageKey(today, workspace.id, None, "openrouter", "m", "document_processing"),
        UsageKey(today, None, None, "openai", "m", "other"),
    ]

    from bomesh.services.ai_usage import ledger

    async def write(order: int) -> None:
        async with transaction_scope(sessions) as session:
            await ledger._write(session, {key: count for key in keys[order % 3 :] + keys[: order % 3]})

    await asyncio.gather(*(write(order) for order in range(12)))

    rows = await _rows(sessions)
    assert len(rows) == 3
    for row in rows:
        assert (row.request_count, row.input_tokens, row.cached_input_tokens, row.output_tokens) == (12, 120, 48, 60)
        assert row.cost_usd == Decimal("0.12")


async def test_a_failed_write_keeps_the_counts_and_the_next_one_writes_them(
    sessions: Sessions, world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    from bomesh.services.ai_usage import ledger

    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    writer = AiUsageLedger(sessions)
    write = ledger._write

    async def broken(*_: Any) -> None:
        raise ConnectionError("database is away")

    monkeypatch.setattr(ledger, "_write", broken)
    _use(workspace, admin, 10)
    await writer.flush()
    _use(workspace, admin, 5)
    assert await _rows(sessions) == []

    monkeypatch.setattr(ledger, "_write", write)
    await writer.flush()
    await writer.flush()
    [row] = await _rows(sessions)
    assert (row.request_count, row.input_tokens, row.cost_usd) == (2, 15, None)


async def test_a_counter_of_an_unknown_person_holds_back_no_other(sessions: Sessions, world: World) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    with ai_usage_scope(tenant_id=uuid4(), user_id=uuid4(), purpose="chat"):
        record_usage("openai", {"input_tokens": 3}, model="m")
    _use(workspace, admin, 10)

    await AiUsageLedger(sessions).flush()

    [row] = await _rows(sessions)
    assert (row.tenant_id, row.input_tokens) == (workspace.id, 10)
    assert not AI_USAGE.take()


async def test_the_running_writer_flushes_when_a_turn_ends(sessions: Sessions, world: World) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    running = asyncio.create_task(AiUsageLedger(sessions).run())
    try:
        await asyncio.sleep(0)
        _use(workspace, admin, 10)
        AI_USAGE.flush_soon()
        async with asyncio.timeout(3):
            while not await _rows(sessions):
                await asyncio.sleep(0.02)
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)


# -- Limits ---------------------------------------------------------------------------


async def test_limits_count_this_month_and_only_what_people_ask_for(
    sessions: Sessions, world: World
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    first = QuotaMonth.current().first_day
    async with sessions.begin() as session:
        row = await session.get(Tenant, workspace.id)
        assert row is not None
        row.member_monthly_ai_token_limit = 100
        for day, purpose, used in (
            (first - timedelta(days=1), "chat", 5_000),
            (first, "document_processing", 5_000),
            (first, "other", 5_000),
            (first, "search", 60),
        ):
            session.add(
                AiUsageDay(usage_date=day, tenant_id=workspace.id, user_id=admin.id, provider="openai",
                           model="m", purpose=purpose, input_tokens=used)
            )
    assert await _allowed(sessions, workspace, admin) == "ok"
    # What this process has not written yet counts as well.
    _use(workspace, admin, 40, purpose="quiz")
    assert await _allowed(sessions, workspace, admin) == "MEMBER"


async def test_a_members_own_limit_replaces_the_default_and_zero_stops_them(
    client: ApiClient, sessions: Sessions, world: World
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    member = await world.add_member(workspace)
    api = await client.as_(admin)
    own = _url(workspace, f"/members/{member.id}/aiQuota")
    _use(workspace, member, 100)

    async def patch(url: str, body: dict[str, Any], mask: str | None = None) -> dict[str, Any]:
        response = await api.patch(url, json=body, params={"updateMask": mask} if mask else {})
        assert response.status_code == 200, response.text
        return response.json()

    body = await patch(_url(workspace), {"memberMonthlyTokenLimit": "100"})
    assert (body["memberMonthlyTokenLimit"], body["limitedMemberCount"]) == ("100", 1)
    assert await _allowed(sessions, workspace, member) == "MEMBER"
    assert await _allowed(sessions, workspace, admin) == "ok"

    body = await patch(own, {"monthlyTokenLimit": "110"})
    assert (body["monthlyTokenLimit"], body["effectiveMonthlyTokenLimit"], body["usedTokenCount"]) == ("110", "110", "100")
    assert (body["state"], body["usedPercent"], body["limitScope"]) == ("NEAR_LIMIT", 90, "MEMBER")
    assert await _allowed(sessions, workspace, member) == "ok"

    body = await patch(own, {"monthlyTokenLimit": "0"})
    assert (body["state"], body["monthlyTokenLimit"]) == ("LIMIT_REACHED", "0")
    assert await _allowed(sessions, workspace, member) == "MEMBER"

    body = await patch(own, {}, "monthlyTokenLimit")
    assert "monthlyTokenLimit" not in body and body["effectiveMonthlyTokenLimit"] == "100"
    body = await patch(_url(workspace), {}, "memberMonthlyTokenLimit")
    assert "memberMonthlyTokenLimit" not in body
    assert await _allowed(sessions, workspace, member) == "ok"

    async with sessions() as session:
        events = list(
            await session.scalars(
                select(AuditLog).where(AuditLog.action.like("%AiQuota")).order_by(AuditLog.created_at)
            )
        )
    assert [event.action for event in events].count("UpdateMemberAiQuota") == 3
    assert events[0].details["after"] == {"monthly_limit": None, "member_monthly_limit": 100}
    assert events[1].details == {"before": None, "after": 110}
    assert events[1].target_name == f"workspaces/{workspace.id}/members/{member.id}/aiQuota"


async def test_the_workspace_limit_is_the_platforms_and_stops_everyone(
    client: ApiClient, sessions: Sessions, world: World
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    member = await world.add_member(workspace)
    platform = await client.as_(await world.platform_admin(await world.make_user()))
    as_admin = await client.as_(admin)
    _use(workspace, member, 100)

    refused = await as_admin.patch(_url(workspace), json={"monthlyTokenLimit": "50"})
    assert refused.status_code == 403
    both = await as_admin.patch(
        _url(workspace), json={"monthlyTokenLimit": "50", "memberMonthlyTokenLimit": "5"}
    )
    assert both.status_code == 403
    assert "memberMonthlyTokenLimit" not in (await as_admin.get(_url(workspace))).json()

    response = await platform.patch(_url(workspace), json={"monthlyTokenLimit": "100"})
    assert response.status_code == 200, response.text
    assert (response.json()["monthlyTokenLimit"], response.json()["state"]) == ("100", "LIMIT_REACHED")
    # The admin asked nothing, but the workspace is out.
    assert await _allowed(sessions, workspace, admin) == "WORKSPACE"
    assert await _allowed(sessions, workspace, member) == "WORKSPACE"


async def test_limits_are_validated_and_writes_are_for_admins(client: ApiClient, world: World) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    member = await world.add_member(workspace)
    as_admin, as_member = await client.as_(admin), await client.as_(member)
    own = _url(workspace, "/members/me/aiQuota")

    assert (await as_admin.patch(_url(workspace), json={"memberMonthlyTokenLimit": "-1"})).status_code == 400
    assert (await as_admin.patch(own, json={"monthlyTokenLimit": "-1"})).status_code == 400
    assert (await as_admin.patch(own, json={}, params={"updateMask": "state"})).status_code == 400
    for url in (own, _url(workspace)):
        assert (await as_member.patch(url, json={"monthlyTokenLimit": "9"})).status_code == 403
    missing = _url(workspace, f"/members/{uuid4()}/aiQuota")
    assert (await as_admin.patch(missing, json={"monthlyTokenLimit": "9"})).status_code == 404
    assert (await as_admin.get(missing)).status_code == 404


# -- Reads --------------------------------------------------------------------------------


async def test_a_member_reads_their_own_quota_without_the_workspaces_counts(
    client: ApiClient, sessions: Sessions, world: World
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    member = await world.add_member(workspace)
    other = await world.add_member(workspace)
    async with sessions.begin() as session:
        row = await session.get(Tenant, workspace.id)
        assert row is not None
        row.monthly_ai_token_limit = 1234
    _use(workspace, other, 1111)
    _use(workspace, member, 3, purpose="search")
    api = await client.as_(member)

    response = await api.get(_url(workspace, "/members/me/aiQuota"))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["name"] == f"workspaces/{workspace.id}/members/{member.id}/aiQuota"
    assert (body["usedTokenCount"], body["limitScope"], body["usedPercent"], body["state"]) == (
        "3", "WORKSPACE", 90, "NEAR_LIMIT"
    )
    assert body["lastUseTime"].endswith("T00:00:00Z")
    assert not {"monthlyTokenLimit", "effectiveMonthlyTokenLimit", "email"} & set(body)
    assert "1234" not in response.text and "1114" not in response.text
    for url in (_url(workspace), _url(workspace, f"/members/{other.id}/aiQuota"),
                _url(workspace, "/members:listAiQuotas"), "/api/v1/workspaces:summarizeAiUsage"):
        assert (await api.get(url)).status_code == 403, url
    outsider = await client.as_(await world.make_user())
    assert (await outsider.get(_url(workspace, "/members/me/aiQuota"))).status_code == 403


async def test_the_workspace_quota_splits_the_month(client: ApiClient, world: World) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    _use(workspace, admin, 10)
    _use(workspace, admin, 30, purpose="quiz", provider="openrouter", model="model-2", cost=0.5)
    _use(workspace, None, 500, purpose="document_processing", provider="openrouter", model="model-2", cost=0.25)

    body = (await (await client.as_(admin)).get(_url(workspace))).json()

    month = QuotaMonth.current()
    assert body["usedTokenCount"] == "40" and body["state"] == "OK"
    assert (body["startTime"], body["resetTime"]) == (f"{month.first_day}T00:00:00Z", month.reset_time)
    days = body["dailyUsages"]
    assert days[0]["date"] == str(month.first_day)
    assert [day["date"] for day in days] == sorted(day["date"] for day in days)
    # Only what counts; the day split in the order of the contract, unused purposes left out.
    assert days[-1]["usage"]["totalTokenCount"] == "40"
    assert [(p["purpose"], p["usage"]["inputTokenCount"]) for p in days[-1]["purposeUsages"]] == [
        ("CHAT", "10"), ("QUIZ", "30")
    ]
    for empty in days[:-1]:
        assert (empty["usage"]["totalTokenCount"], empty["purposeUsages"]) == ("0", [])
    assert [(p["purpose"], p["countsTowardLimit"]) for p in body["purposeUsages"]] == [
        ("DOCUMENT_PROCESSING", False), ("QUIZ", True), ("CHAT", True)
    ]
    first, second = body["modelUsages"]
    assert (first["aiProvider"], first["model"], first["usage"]["costUsd"]) == (
        "aiProviders/openrouter", "model-2", 0.75
    )
    assert second["aiProvider"] == "aiProviders/openai" and "costUsd" not in second["usage"]


async def test_members_are_listed_most_used_first_and_filtered(client: ApiClient, world: World) -> None:
    admin = await world.make_user("admin@example.com", display_name="Admin")
    workspace = await world.make_workspace(admin)
    ba = await world.add_member(workspace, await world.make_user("ba@example.com", display_name="Ba"))
    chi = await world.add_member(workspace, await world.make_user("chi@example.com", display_name="Chi"))
    gone = await world.add_member(workspace, await world.make_user(display_name="Gone"))
    await world.suspend_member(workspace, gone)
    _use(workspace, ba, 90)
    _use(workspace, chi, 200)
    _use(workspace, gone, 999)
    api = await client.as_(admin)
    await api.patch(_url(workspace), json={"memberMonthlyTokenLimit": "100"})
    url = _url(workspace, "/members:listAiQuotas")

    async def names(**params: Any) -> list[str]:
        response = await api.get(url, params=params)
        assert response.status_code == 200, response.text
        return [row["displayName"] for row in response.json()["memberAiQuotas"]]

    body = (await api.get(url)).json()
    assert body["totalSize"] == 3
    assert [(r["displayName"], r["usedTokenCount"], r["state"]) for r in body["memberAiQuotas"]] == [
        ("Chi", "200", "LIMIT_REACHED"), ("Ba", "90", "NEAR_LIMIT"), ("Admin", "0", "OK")
    ]
    assert body["memberAiQuotas"][0]["email"] == "chi@example.com"
    assert "lastUseTime" not in body["memberAiQuotas"][2]
    assert await names(filter='state = "LIMIT_REACHED"') == ["Chi"]
    assert await names(filter='displayName = "*a*"', orderBy="displayName") == ["Admin", "Ba"]
    assert (await names(orderBy="lastUseTime desc"))[-1] == "Admin"
    page = (await api.get(url, params={"pageSize": 2})).json()
    assert len(page["memberAiQuotas"]) == 2 and page["totalSize"] == 3
    rest = (await api.get(url, params={"pageSize": 2, "pageToken": page["nextPageToken"]})).json()
    assert [r["displayName"] for r in rest["memberAiQuotas"]] == ["Admin"]
    assert (await api.get(url, params={"orderBy": "email"})).status_code == 400


async def test_the_platform_reads_every_workspace(client: ApiClient, world: World) -> None:
    admin = await world.make_user()
    busy = await world.make_workspace(admin, name="Busy")
    quiet = await world.make_workspace(admin, name="Quiet")
    _use(busy, admin, 70)
    _use(busy, None, 1000, purpose="document_processing")
    _use(None, None, 5, purpose="other")
    platform = await client.as_(await world.platform_operator(await world.make_user()))

    response = await platform.get("/api/v1/workspaces:summarizeAiUsage")

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["total"]["totalTokenCount"], body["total"]["requestCount"]) == ("1075", "3")
    assert [
        (UUID(row["workspace"].removeprefix("workspaces/")), row["usedTokenCount"], row["usage"]["totalTokenCount"])
        for row in body["workspaceUsages"]
    ] == [(busy.id, "70", "1070"), (quiet.id, "0", "0")]
    assert [p["purpose"] for p in body["dailyUsages"][-1]["purposeUsages"]] == [
        "CHAT", "DOCUMENT_PROCESSING", "OTHER"
    ]
    assert body["dailyUsages"][-1]["usage"]["totalTokenCount"] == "1075"

"""AI use and limits of CreateArtifact and ReviseArtifact."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from artifacts_support import Scene, create, finished, reason, script
from bomesh.db.models import AiUsageDay, Artifact, Operation, TenantMembership
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.runtime import AppRuntime
from harness import Sessions
from native_responses import ScriptedResponsesTransport, completed, created, message

pytestmark = pytest.mark.asyncio

USAGE = {
    "input_tokens": 50,
    "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
    "output_tokens": 10,
    "output_tokens_details": {"reasoning_tokens": 0},
    "total_tokens": 60,
}


async def _limit(scene: Scene, sessions: Sessions, limit: int | None) -> None:
    async with sessions.begin() as session:
        row = await session.get(
            TenantMembership, {"user_id": scene.owner.id, "tenant_id": scene.workspace.id}
        )
        assert row is not None
        row.monthly_ai_token_limit = limit


async def test_a_generation_counts_as_a_report_of_its_owner(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    runtime._agent_transport = ScriptedResponsesTransport(  # type: ignore[assignment]
        [[*created(), *message(item_id="m", output_index=0, deltas=("# Memo",)), *completed(usage=USAGE)]]
    )
    operation = (
        await scene.as_owner.post(scene.url, json={"kind": "DRAFT", "generationInstructions": "Write."})
    ).json()
    assert "error" not in await finished(scene.as_owner, operation)
    await runtime.ai_usage_ledger().flush()

    async with sessions() as session:
        [row] = await session.scalars(select(AiUsageDay))
    assert (row.user_id, row.purpose, row.input_tokens, row.output_tokens) == (scene.owner.id, "report", 50, 10)


async def test_nothing_starts_at_the_limit_and_a_replay_still_answers(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    script(runtime, "# Memo")
    body = {"kind": "DRAFT", "generationInstructions": "Write."}
    request_id = {"requestId": str(uuid4())}
    started = (await scene.as_owner.post(scene.url, json=body, params=request_id)).json()
    artifact = (await finished(scene.as_owner, started))["response"]
    await _limit(scene, sessions, 0)

    async def counts() -> tuple[Any, Any]:
        async with sessions() as session:
            return (
                await session.scalar(select(func.count()).select_from(Artifact)),
                await session.scalar(select(func.count()).select_from(Operation)),
            )

    before = await counts()
    refused = await scene.as_owner.post(scene.url, json=body)
    revised = await scene.as_owner.post(f"/api/v1/{artifact['name']}:revise", json={"instructions": "Shorter."})

    assert (refused.status_code, reason(refused)) == (429, "AI_LIMIT_REACHED")
    assert (revised.status_code, reason(revised)) == (429, "AI_LIMIT_REACHED")
    assert await counts() == before
    replayed = await scene.as_owner.post(scene.url, json=body, params=request_id)
    assert replayed.status_code == 200 and replayed.json()["name"] == started["name"]
    assert (await scene.as_owner.get(f"/api/v1/{artifact['name']}")).json()["state"] == "ACTIVE"


async def test_the_operation_says_when_the_provider_refuses(scene: Scene, runtime: AppRuntime) -> None:
    class Refusing(ScriptedResponsesTransport):
        async def stream_response(self, **_: Any) -> Any:
            raise ProviderUnavailableError("openrouter", "quota", status_code=402)

    runtime._agent_transport = Refusing([])  # type: ignore[assignment]
    operation = (
        await scene.as_owner.post(scene.url, json={"kind": "DRAFT", "generationInstructions": "Write."})
    ).json()

    done = await finished(scene.as_owner, operation)

    assert done["error"]["code"] == 14
    assert done["error"]["details"][0]["reason"] == "AI_PROVIDER_LIMIT_REACHED"

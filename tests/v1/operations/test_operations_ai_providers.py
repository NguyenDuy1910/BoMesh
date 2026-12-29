"""ListAiProviders, GetAiProvider and RefreshAiProvider: platform only, numbers without keys."""

from __future__ import annotations

import httpx
import pytest

from bomesh.runtime import AppRuntime
from bomesh.services.ai_usage.providers import AiProviderReader, configured_providers
from config.env_config import AppConfig, ModelConfig
from harness import ApiClient, World

pytestmark = pytest.mark.asyncio


def _install(runtime: AppRuntime) -> None:
    config = AppConfig(
        model=ModelConfig(
            agent_provider="openrouter", openrouter_api_key="sk-or-secret", chat_model="vendor/chat"
        )
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/credits"):
            return httpx.Response(200, json={"data": {"total_credits": 45, "total_usage": 44.73}})
        return httpx.Response(
            200,
            json={
                "data": {
                    "label": "sk-or-v1-label",
                    "limit": 30,
                    "limit_remaining": 0,
                    "limit_reset": "monthly",
                    "usage_daily": 0.5,
                    "usage_weekly": 1,
                    "usage_monthly": 30.109,
                }
            },
        )

    runtime._ai_provider_reader = AiProviderReader(
        configured_providers(config), transport=httpx.MockTransport(handler)
    )


async def test_the_platform_reads_and_refreshes_providers(
    client: ApiClient, world: World, runtime: AppRuntime
) -> None:
    _install(runtime)
    api = await client.as_(await world.platform_operator(await world.make_user()))

    response = await api.get("/api/v1/aiProviders")

    assert response.status_code == 200, response.text
    assert "sk-or" not in response.text
    [provider] = response.json()["aiProviders"]
    assert provider["name"] == "aiProviders/openrouter"
    assert provider["displayName"] == "OpenRouter"
    assert provider["models"] == [{"purpose": "CHAT", "model": "vendor/chat", "setting": "OPENROUTER_MODEL"}]
    assert (provider["state"], provider["reportingState"]) == ("LIMIT_REACHED", "AVAILABLE")
    assert provider["spend"] == {"dayUsd": 0.5, "weekUsd": 1.0, "monthUsd": 30.109, "scope": "KEY"}
    assert (provider["limit"]["remainingUsd"], provider["limit"]["period"]) == (0.0, "MONTH")
    assert provider["limit"]["resetTime"].endswith("-01T00:00:00Z")
    assert provider["credit"] == {"purchasedUsd": 45.0, "remainingUsd": 0.27}
    assert (await api.get("/api/v1/aiProviders/openrouter")).json() == provider
    assert (await api.post("/api/v1/aiProviders/openrouter:refresh", json={})).json()["state"] == "LIMIT_REACHED"
    assert (await api.get("/api/v1/aiProviders/openai")).status_code == 404
    assert (await api.post("/api/v1/aiProviders/openai:refresh", json={})).status_code == 404
    assert (await api.get("/api/v1/aiProviders", params={"pageSize": -1})).status_code == 400


async def test_providers_are_platform_only(client: ApiClient, world: World, runtime: AppRuntime) -> None:
    _install(runtime)
    admin = await world.make_user()
    await world.make_workspace(admin)
    api = await client.as_(admin)

    for path in ("aiProviders", "aiProviders/openrouter", "aiProviders/nope"):
        assert (await api.get(f"/api/v1/{path}")).status_code == 403, path
    assert (await api.post("/api/v1/aiProviders/openrouter:refresh", json={})).status_code == 403
    assert (await client.get("/api/v1/aiProviders")).status_code == 401

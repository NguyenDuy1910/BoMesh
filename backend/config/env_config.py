"""Single source of truth for BoMesh process configuration.

Every environment variable the application depends on is read here, once, and
handed to the rest of the system as validated values. No module outside this
one should call ``os.getenv`` for application settings.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Literal, cast, get_args

from bomesh.agent.protocol import ReasoningEffort
from bomesh.db.engine import DEFAULT_MAX_OVERFLOW, DEFAULT_POOL_SIZE
from bomesh.provider_gate import EMBEDDING_GATE, MODEL_GATE, VISION_GATE
from bomesh.services import (
    DEFAULT_MAX_UPLOAD_BYTES,
    DEFAULT_PROCESSING_MAX_BYTES,
    DEFAULT_UPLOAD_URL_SECONDS,
)

OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1"
OPENCODE_DEFAULT_BASE_URL = "https://opencode.ai/inference/openai/v1"
#: Who serves a configured model: the agent's chat model and ``EMBEDDING_MODEL``.
ModelProvider = Literal["openai", "openrouter", "opencode"]
MODEL_PROVIDERS: tuple[ModelProvider, ...] = ("openai", "openrouter", "opencode")
LANGFUSE_DEFAULT_BASE_URL = "https://cloud.langfuse.com"
AWS_S3_PROVIDER = "aws_s3"
CLOUDFLARE_R2_PROVIDER = "cloudflare_r2"
RUSTFS_PROVIDER = "rustfs"
OBJECT_STORAGE_PROVIDERS = (AWS_S3_PROVIDER, CLOUDFLARE_R2_PROVIDER, RUSTFS_PROVIDER)


def text(name: str, default: str) -> str:
    """Read a required string, falling back to a non-blank default."""

    value = (os.getenv(name) or "").strip()
    return value or default


def optional_text(*names: str) -> str | None:
    """Read the first non-blank value across equivalent variable names."""

    for name in names:
        value = (os.getenv(name) or "").strip()
        if value:
            return value
    return None


def boolean(name: str, *, default: bool = False) -> bool:
    """Read one strict JSON boolean so misconfiguration fails loudly."""

    raw_value = os.getenv(name)
    if raw_value is None or not raw_value.strip():
        return default
    try:
        value = json.loads(raw_value)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"{name} must be a JSON boolean") from exc
    if not isinstance(value, bool):
        raise RuntimeError(f"{name} must be a JSON boolean")
    return value


def integer(*names: str, default: int) -> int:
    """Read the first defined integer across equivalent variable names."""

    for name in names:
        raw_value = os.getenv(name)
        if raw_value is None or not raw_value.strip():
            continue
        try:
            return int(raw_value.strip())
        except ValueError as exc:
            raise RuntimeError(f"{name} must be an integer") from exc
    return default


def _positive_integer(name: str, *, default: int) -> int:
    value = integer(name, default=default)
    if value <= 0:
        raise RuntimeError(f"{name} must be greater than zero")
    return value


def email_set(name: str) -> frozenset[str]:
    """Read a comma-separated, normalized email allowlist."""

    raw_value = os.getenv(name) or ""
    emails = frozenset(
        value.strip().casefold() for value in raw_value.split(",") if value.strip()
    )
    if any("@" not in value for value in emails):
        raise RuntimeError(f"{name} must contain comma-separated email addresses")
    return emails


def origin_list(name: str) -> tuple[str, ...]:
    """Read comma-separated web origins (``scheme://host[:port]``, no path)."""

    raw_values = (os.getenv(name) or "").split(",")
    origins = tuple(dict.fromkeys(v.strip().rstrip("/") for v in raw_values if v.strip()))
    for origin in origins:
        scheme, _, rest = origin.partition("://")
        if scheme not in ("http", "https") or not rest or "/" in rest:
            raise RuntimeError(
                f"{name} must contain comma-separated origins like https://app.example.com"
            )
    return origins


def number(name: str, *, default: float) -> float:
    """Read one floating point setting."""

    raw_value = os.getenv(name)
    if raw_value is None or not raw_value.strip():
        return default
    try:
        return float(raw_value.strip())
    except ValueError as exc:
        raise RuntimeError(f"{name} must be a number") from exc


# ---------------------------------------------------------------------------
# Configuration groups
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class ServerConfig:
    """Uvicorn bootstrap settings and the browser origins the API trusts."""

    host: str = "127.0.0.1"
    port: int = 8000
    log_level: str = "INFO"
    #: Web origins allowed by CORS and ``Timing-Allow-Origin``; empty = any origin
    #: (local development; identity is only ever the bearer token).
    web_origins: tuple[str, ...] = ()

    @classmethod
    def from_environment(cls) -> ServerConfig:
        return cls(
            host=text("BOMESH_HOST", "127.0.0.1"),
            port=integer("BOMESH_PORT", default=8000),
            log_level=text("BOMESH_LOG_LEVEL", "INFO").upper(),
            web_origins=origin_list("BOMESH_WEB_ORIGINS"),
        )


@dataclass(frozen=True, slots=True)
class DatabaseConfig:
    """The connection pool of this process's engine (``DATABASE_URL`` names the server).

    The API and the ingestion worker each own one pool of ``pool_size`` kept
    connections plus up to ``max_overflow`` more under load; together they must
    fit PostgreSQL's ``max_connections``. A request holds at most two pooled
    connections at once.
    """

    pool_size: int = DEFAULT_POOL_SIZE
    max_overflow: int = DEFAULT_MAX_OVERFLOW

    def __post_init__(self) -> None:
        if self.pool_size < 1 or self.max_overflow < 0:
            raise RuntimeError(
                "BOMESH_DB_POOL_SIZE must be at least one and BOMESH_DB_MAX_OVERFLOW not negative"
            )

    @classmethod
    def from_environment(cls) -> DatabaseConfig:
        return cls(
            pool_size=integer("BOMESH_DB_POOL_SIZE", default=DEFAULT_POOL_SIZE),
            max_overflow=integer("BOMESH_DB_MAX_OVERFLOW", default=DEFAULT_MAX_OVERFLOW),
        )


@dataclass(frozen=True, slots=True)
class IdentityConfig:
    """Trust settings for resolving the caller at the HTTP boundary."""

    jwt_secret: str | None = None
    jwt_issuer: str = "bomesh"
    jwt_audience: str = "bomesh-api"
    #: How long a sign-in lasts: a session has no refresh, and ends early when it is revoked.
    jwt_expires_in_seconds: int = 604_800
    google_client_id: str | None = None
    google_jwks_url: str = "https://www.googleapis.com/oauth2/v3/certs"
    platform_admin_emails: frozenset[str] = frozenset()

    @classmethod
    def from_environment(cls) -> IdentityConfig:
        return cls(
            jwt_secret=optional_text("BOMESH_AUTH_JWT_SECRET"),
            jwt_issuer=text("BOMESH_AUTH_JWT_ISSUER", "bomesh"),
            jwt_audience=text("BOMESH_AUTH_JWT_AUDIENCE", "bomesh-api"),
            jwt_expires_in_seconds=_positive_integer(
                "BOMESH_AUTH_JWT_EXPIRES_IN_SECONDS", default=604_800
            ),
            google_client_id=optional_text("BOMESH_GOOGLE_CLIENT_ID"),
            google_jwks_url=text(
                "BOMESH_GOOGLE_JWKS_URL",
                "https://www.googleapis.com/oauth2/v3/certs",
            ),
            platform_admin_emails=email_set("BOMESH_PLATFORM_ADMIN_EMAILS"),
        )


@dataclass(frozen=True, slots=True)
class ObjectStorageConfig:
    """Durable document storage settings for AWS S3, Cloudflare R2, or RustFS."""

    provider: str = AWS_S3_PROVIDER
    bucket: str | None = None
    region: str | None = None
    endpoint_url: str | None = None
    #: The storage host as browsers and devices reach it, used only for the
    #: signed URLs they receive. Defaults to ``endpoint_url``.
    public_endpoint_url: str | None = None
    addressing_style: str = "auto"
    account_id: str | None = None
    access_key_id: str | None = None
    secret_access_key: str | None = None
    timeout_seconds: float = 20.0
    max_pool_connections: int = 20

    def __post_init__(self) -> None:
        if self.provider not in OBJECT_STORAGE_PROVIDERS:
            raise RuntimeError(
                "BOMESH_OBJECT_STORAGE_PROVIDER must be one of: "
                + ", ".join(OBJECT_STORAGE_PROVIDERS)
            )

    @property
    def uses_cloudflare_r2(self) -> bool:
        return self.provider == CLOUDFLARE_R2_PROVIDER

    def require_bucket(self) -> str:
        """Fail with the provider's own message when storage is incomplete.

        Validation stays out of ``__post_init__`` so the process can start
        without object storage and only fail when a request needs it.
        """

        if self.uses_cloudflare_r2:
            configured = any(
                (
                    self.account_id,
                    self.endpoint_url,
                    self.access_key_id,
                    self.secret_access_key,
                )
            )
            if configured and not self.bucket:
                raise RuntimeError(
                    "BOMESH_R2_BUCKET is required when Cloudflare R2 is configured"
                )
            if not self.bucket:
                raise RuntimeError("BOMESH_OBJECT_STORAGE_BUCKET is required")
            if not (self.account_id or self.endpoint_url):
                raise RuntimeError(
                    "BOMESH_R2_ACCOUNT_ID or BOMESH_R2_ENDPOINT_URL is required"
                )
            if not (self.access_key_id and self.secret_access_key):
                raise RuntimeError(
                    "BOMESH_R2_ACCESS_KEY_ID and "
                    "BOMESH_R2_SECRET_ACCESS_KEY are required"
                )
            return self.bucket
        if self.provider == RUSTFS_PROVIDER:
            if not self.bucket:
                raise RuntimeError("BOMESH_OBJECT_STORAGE_BUCKET is required")
            if not self.endpoint_url:
                raise RuntimeError("BOMESH_S3_ENDPOINT_URL is required for RustFS")
            if not (self.access_key_id and self.secret_access_key):
                raise RuntimeError(
                    "RUSTFS_ACCESS_KEY and RUSTFS_SECRET_KEY are required for RustFS"
                )
            return self.bucket
        if self.endpoint_url and not self.bucket:
            raise RuntimeError(
                "BOMESH_S3_BUCKET is required when AWS S3 is configured"
            )
        if not self.bucket:
            raise RuntimeError("BOMESH_OBJECT_STORAGE_BUCKET is required")
        return self.bucket

    @classmethod
    def from_environment(cls) -> ObjectStorageConfig:
        provider = text(
            "BOMESH_OBJECT_STORAGE_PROVIDER", AWS_S3_PROVIDER
        ).lower()
        if provider == CLOUDFLARE_R2_PROVIDER:
            return cls(
                provider=provider,
                bucket=optional_text(
                    "BOMESH_R2_BUCKET", "BOMESH_OBJECT_STORAGE_BUCKET"
                ),
                account_id=optional_text("BOMESH_R2_ACCOUNT_ID"),
                endpoint_url=optional_text("BOMESH_R2_ENDPOINT_URL"),
                access_key_id=optional_text("BOMESH_R2_ACCESS_KEY_ID"),
                secret_access_key=optional_text("BOMESH_R2_SECRET_ACCESS_KEY"),
                timeout_seconds=number("BOMESH_R2_TIMEOUT_SECONDS", default=20.0),
                max_pool_connections=integer(
                    "BOMESH_R2_MAX_POOL_CONNECTIONS", default=20
                ),
            )
        rustfs = provider == RUSTFS_PROVIDER
        return cls(
            provider=provider,
            bucket=optional_text(
                "BOMESH_S3_BUCKET", "BOMESH_OBJECT_STORAGE_BUCKET"
            ),
            region=optional_text(
                "BOMESH_S3_REGION", "AWS_REGION", "AWS_DEFAULT_REGION"
            ),
            endpoint_url=optional_text(
                "BOMESH_S3_ENDPOINT_URL", "BOMESH_OBJECT_STORAGE_ENDPOINT"
            ),
            public_endpoint_url=optional_text("BOMESH_S3_PUBLIC_ENDPOINT_URL"),
            # RustFS has no virtual-host DNS; AWS S3 resolves the style itself.
            addressing_style=text(
                "BOMESH_S3_ADDRESSING_STYLE", "path" if rustfs else "auto"
            ),
            # The same pair the RustFS server reads, so the API and the
            # container cannot drift apart. AWS S3 keeps boto3's credential chain.
            access_key_id=optional_text("RUSTFS_ACCESS_KEY") if rustfs else None,
            secret_access_key=optional_text("RUSTFS_SECRET_KEY") if rustfs else None,
            timeout_seconds=number("BOMESH_S3_TIMEOUT_SECONDS", default=20.0),
            max_pool_connections=integer(
                "BOMESH_S3_MAX_POOL_CONNECTIONS", default=20
            ),
        )


@dataclass(frozen=True, slots=True)
class VectorIndexConfig:
    """Qdrant connection and embedding batch settings."""

    url: str | None = None
    api_key: str | None = None
    collection: str | None = None
    prefer_grpc: bool = False
    #: Upper bound per Qdrant call; sized for index writes, which both the
    #: API (direct uploads) and the worker (managed ingestion) perform.
    timeout_seconds: int = 60
    #: Distinct texts per embedding request (providers accept far more; 96
    #: keeps one request well under their per-request token limits).
    embedding_batch_size: int = 96

    @classmethod
    def from_environment(cls) -> VectorIndexConfig:
        return cls(
            url=optional_text("QDRANT_URL"),
            api_key=optional_text("QDRANT_API_KEY"),
            collection=optional_text("QDRANT_COLLECTION"),
            prefer_grpc=boolean("QDRANT_PREFER_GRPC"),
            embedding_batch_size=_positive_integer(
                "BOMESH_DOCUMENT_EMBEDDING_BATCH_SIZE", default=96
            ),
        )


@dataclass(frozen=True, slots=True)
class ModelConfig:
    """Model transport endpoints and the models used around retrieval."""

    openrouter_base_url: str = OPENROUTER_DEFAULT_BASE_URL
    openrouter_api_key: str | None = None
    openai_base_url: str = OPENAI_DEFAULT_BASE_URL
    openai_api_key: str | None = None
    #: Reads the organization's costs and spend limit (``AiProvider``); never calls a model.
    openai_admin_key: str | None = None
    opencode_base_url: str = OPENCODE_DEFAULT_BASE_URL
    opencode_api_key: str | None = None
    chat_model: str | None = None
    agent_provider: ModelProvider = "openai"
    #: The model identity in OpenRouter's ``vendor/model`` form; it is what
    #: index points and ``processing_version()`` record, whoever serves it.
    embedding_model: str | None = None
    #: Who serves ``embedding_model``; ``openai`` serves only ``openai/`` models.
    embedding_provider: ModelProvider = "openrouter"
    contextualization_enabled: bool = True
    contextualization_model: str | None = None
    #: ``reasoning.effort`` of contextualization and classification calls;
    #: ``None`` omits it. Default ``none``: their output budgets are small.
    contextualization_reasoning_effort: str | None = "none"
    reranker_model: str | None = None
    #: Vision model that transcribes scanned PDF pages; unset leaves them unread.
    docling_model: str | None = None
    #: Calls in flight per process (``bomesh.provider_gate``): chat model calls
    #: (classification, contextualization), vision calls (scanned pages,
    #: pictures) and ingestion embedding requests.
    model_concurrency: int = 16
    vision_concurrency: int = 4
    embedding_concurrency: int = 4

    @property
    def chat_model_setting(self) -> str:
        """The variable that names ``chat_model``."""

        return {"openrouter": "OPENROUTER_MODEL", "opencode": "OPENCODE_MODEL"}.get(
            self.agent_provider, "OPENAI_MODEL"
        )

    def gate_limits(self) -> dict[str, int]:
        """:func:`bomesh.provider_gate.configure_provider_gates` limits by gate name."""

        return {
            MODEL_GATE: self.model_concurrency,
            VISION_GATE: self.vision_concurrency,
            EMBEDDING_GATE: self.embedding_concurrency,
        }

    def __post_init__(self) -> None:
        if self.agent_provider not in MODEL_PROVIDERS:
            raise ValueError("agent provider must be one of: " + ", ".join(MODEL_PROVIDERS))
        if self.embedding_provider not in MODEL_PROVIDERS:
            raise ValueError(
                "embedding provider must be one of: " + ", ".join(MODEL_PROVIDERS)
            )
        if (
            self.embedding_provider == "openai"
            and self.embedding_model
            and self.embedding_model.rpartition("/")[0] not in {"", "openai"}
        ):
            raise ValueError(
                f"EMBEDDING_MODEL {self.embedding_model!r} is not an OpenAI model;"
                " BOMESH_EMBEDDING_PROVIDER=openai serves only openai/ models"
            )
        if min(self.model_concurrency, self.vision_concurrency, self.embedding_concurrency) < 1:
            raise ValueError("model, vision and embedding concurrency must be at least one")

    @classmethod
    def from_environment(cls) -> ModelConfig:
        configured_provider = optional_text("BOMESH_AGENT_MODEL_PROVIDER")
        openrouter_api_key = optional_text("OPENROUTER_API_KEY")
        openrouter_model = optional_text("OPENROUTER_MODEL")
        openai_model = optional_text("OPENAI_MODEL")
        # A fully configured OpenRouter agent is preferred automatically, while
        # an explicit provider setting stays an intentional deployment override.
        agent_provider = configured_provider or (
            "openrouter" if openrouter_api_key and openrouter_model else "openai"
        )
        if agent_provider not in MODEL_PROVIDERS:
            raise RuntimeError(
                "BOMESH_AGENT_MODEL_PROVIDER must be one of: " + ", ".join(MODEL_PROVIDERS)
            )
        chat_model = {
            "openai": openai_model,
            "openrouter": openrouter_model or openai_model,
            "opencode": optional_text("OPENCODE_MODEL"),
        }[agent_provider]
        return cls(
            openrouter_base_url=text(
                "OPEN_ROUTER_BASE_URL", OPENROUTER_DEFAULT_BASE_URL
            ),
            openrouter_api_key=openrouter_api_key,
            openai_base_url=text("OPENAI_BASE_URL", OPENAI_DEFAULT_BASE_URL),
            openai_api_key=optional_text("OPENAI_API_KEY"),
            openai_admin_key=optional_text("OPENAI_ADMIN_KEY"),
            opencode_base_url=text("OPENCODE_BASE_URL", OPENCODE_DEFAULT_BASE_URL),
            opencode_api_key=optional_text("OPENCODE_API_KEY"),
            chat_model=chat_model,
            agent_provider=cast(ModelProvider, agent_provider),
            embedding_model=optional_text("EMBEDDING_MODEL"),
            embedding_provider=_embedding_provider(),
            contextualization_enabled=boolean(
                "BOMESH_CONTEXTUALIZATION_ENABLED", default=True
            ),
            contextualization_model=optional_text("BOMESH_CONTEXTUALIZATION_MODEL"),
            contextualization_reasoning_effort=_reasoning_effort(
                "BOMESH_CONTEXTUALIZATION_REASONING_EFFORT"
            ),
            reranker_model=optional_text("BOMESH_RERANKER_MODEL"),
            docling_model=optional_text("BOMESH_DOCLING_MODEL"),
            model_concurrency=_positive_integer("BOMESH_MODEL_CONCURRENCY", default=16),
            vision_concurrency=_positive_integer("BOMESH_VISION_CONCURRENCY", default=4),
            embedding_concurrency=_positive_integer("BOMESH_EMBEDDING_CONCURRENCY", default=4),
        )


@dataclass(frozen=True, slots=True)
class RetrievalConfig:
    """Hybrid retrieval, reranking, and context budget limits."""

    hybrid_candidate_limit: int = 20
    final_top_k: int = 6
    #: The agent's knowledge_search result: matches first, then their context.
    context_characters: int = 16_000
    #: Neighbouring chunks each match brings on each side (same revision, same
    #: heading or sheet); 0 gives matches alone.
    context_chunks: int = 1
    #: Off by default: the fused RRF order is used. The LLM reranker stays an
    #: optional relevance gate with its own deadline inside the retriever.
    reranking_enabled: bool = False
    rerank_timeout_seconds: float = 8.0
    #: Bounded in-process LRU of query-time embeddings; 0 disables it.
    query_embedding_cache_size: int = 512
    #: One deadline for a text search's query embedding and vector query
    #: (SearchItems answers UNAVAILABLE past it; agent retrieval reports it).
    search_deadline_seconds: float = 8.0
    #: Deadline for the taxonomy ranking's PostgreSQL work (query plan, concept recall,
    #: signals); past it the search goes on with the plain fused order.
    ranking_deadline_seconds: float = 3.0

    def __post_init__(self) -> None:
        if (
            min(
                self.hybrid_candidate_limit,
                self.final_top_k,
                self.context_characters,
            )
            < 1
        ):
            raise ValueError("retrieval limits must be at least one")
        if self.rerank_timeout_seconds <= 0:
            raise ValueError("rerank timeout must be greater than zero")
        if self.query_embedding_cache_size < 0:
            raise ValueError("query embedding cache size must not be negative")
        if self.context_chunks < 0:
            raise ValueError("retrieval context chunks must not be negative")
        if self.search_deadline_seconds <= 0:
            raise ValueError("search deadline must be greater than zero")
        if self.ranking_deadline_seconds <= 0:
            raise ValueError("ranking deadline must be greater than zero")

    @classmethod
    def from_environment(cls) -> RetrievalConfig:
        return cls(
            hybrid_candidate_limit=integer(
                "BOMESH_RETRIEVAL_CANDIDATE_COUNT",
                "BOMESH_HYBRID_CANDIDATE_LIMIT",
                default=20,
            ),
            final_top_k=integer("BOMESH_FINAL_RETRIEVAL_TOP_K", default=6),
            context_characters=integer(
                "BOMESH_RETRIEVAL_CONTEXT_CHARACTERS", default=16_000
            ),
            context_chunks=integer("BOMESH_RETRIEVAL_CONTEXT_CHUNKS", default=1),
            reranking_enabled=boolean("BOMESH_RERANKING_ENABLED", default=False),
            rerank_timeout_seconds=number(
                "BOMESH_RERANK_TIMEOUT_SECONDS", default=8.0
            ),
            query_embedding_cache_size=integer(
                "BOMESH_QUERY_EMBEDDING_CACHE_SIZE", default=512
            ),
            search_deadline_seconds=number("BOMESH_SEARCH_DEADLINE_SECONDS", default=8.0),
            ranking_deadline_seconds=number("BOMESH_RANKING_DEADLINE_SECONDS", default=3.0),
        )


@dataclass(frozen=True, slots=True)
class AgentRuntimeConfig:
    """Turn, tool, and history budgets applied to one agent run.

    A turn can list a folder, read several files in full, search, and then
    start a quiz or answer, so the turn budget has to leave room for the whole
    sequence rather than only for retrieval.
    """

    max_model_turns: int = 12
    max_tool_rounds: int = 8
    max_tool_calls: int = 20
    max_history_messages: int = 24
    max_history_characters: int = 24_000
    tool_timeout_seconds: float = 30.0
    #: A document reads page by page; a page fits one tool result.
    max_resource_read_characters: int = 20_000
    #: Tool observations kept in one turn's model input before older ones are
    #: evicted; large enough that several searches stay visible and the
    #: request prefix stays append-only within a turn.
    max_tool_context_characters: int = 60_000
    #: One tool result in the model input; a longer one is cut (its full text
    #: spilled into the sandbox when one is bound).
    max_tool_result_characters: int = 24_000
    #: Budget of a turn with file work enabled (``TurnLimits``): steps, tool
    #: rounds, tool calls and wall-clock seconds before the turn wraps up.
    file_work_max_model_turns: int = 40
    file_work_max_tool_rounds: int = 36
    file_work_max_tool_calls: int = 60
    file_work_max_turn_seconds: float = 600.0
    #: Budget of the static skills index in the instructions (about 4 chars a token).
    skills_index_max_tokens: int = 1_200
    #: The web client's origin; ``~/sources.json`` links documents as ``{url}/doc/{id}``.
    web_base_url: str = "http://localhost:3000"
    #: ``reasoning.effort`` sent on every agent request; ``None`` omits it.
    reasoning_effort: ReasoningEffort | None = "none"

    def __post_init__(self) -> None:
        if (
            self.reasoning_effort is not None
            and self.reasoning_effort not in REASONING_EFFORTS
        ):
            raise ValueError(
                "reasoning effort must be one of " + ", ".join(REASONING_EFFORTS)
            )

    @classmethod
    def from_environment(cls) -> AgentRuntimeConfig:
        return cls(
            max_model_turns=integer("BOMESH_MAX_MODEL_TURNS", default=12),
            max_tool_rounds=integer("BOMESH_MAX_TOOL_ROUNDS", default=8),
            max_tool_calls=integer("BOMESH_MAX_TOOL_CALLS", default=20),
            max_history_messages=integer("BOMESH_MAX_HISTORY_MESSAGES", default=24),
            max_history_characters=integer(
                "BOMESH_MAX_HISTORY_CHARACTERS", default=24_000
            ),
            tool_timeout_seconds=number(
                "BOMESH_TOOL_TIMEOUT_SECONDS", default=30.0
            ),
            max_resource_read_characters=integer(
                "BOMESH_MAX_RESOURCE_READ_CHARACTERS", default=20_000
            ),
            max_tool_context_characters=integer(
                "BOMESH_AGENT_MAX_TOOL_CONTEXT_CHARACTERS", default=60_000
            ),
            max_tool_result_characters=integer(
                "BOMESH_AGENT_MAX_TOOL_RESULT_CHARACTERS", default=24_000
            ),
            file_work_max_model_turns=integer(
                "BOMESH_AGENT_FILE_WORK_MAX_MODEL_TURNS", default=40
            ),
            file_work_max_tool_rounds=integer(
                "BOMESH_AGENT_FILE_WORK_MAX_TOOL_ROUNDS", default=36
            ),
            file_work_max_tool_calls=integer(
                "BOMESH_AGENT_FILE_WORK_MAX_TOOL_CALLS", default=60
            ),
            file_work_max_turn_seconds=number(
                "BOMESH_AGENT_FILE_WORK_MAX_TURN_SECONDS", default=600.0
            ),
            skills_index_max_tokens=integer(
                "BOMESH_AGENT_SKILLS_INDEX_MAX_TOKENS", default=1_200
            ),
            web_base_url=text("BOMESH_WEB_BASE_URL", "http://localhost:3000").rstrip("/"),
            reasoning_effort=_reasoning_effort("BOMESH_AGENT_REASONING_EFFORT"),
        )


REASONING_EFFORTS: tuple[str, ...] = get_args(ReasoningEffort)


def _reasoning_effort(name: str) -> ReasoningEffort | None:
    """Unset means ``none`` (reasoning off); an explicit empty value omits it."""

    raw_value = os.getenv(name)
    if raw_value is None:
        return "none"
    value = raw_value.strip().lower()
    if not value:
        return None
    if value not in REASONING_EFFORTS:
        raise RuntimeError(
            f"{name} must be one of " + ", ".join(REASONING_EFFORTS)
        )
    return cast(ReasoningEffort, value)


def _embedding_provider() -> ModelProvider:
    """``BOMESH_EMBEDDING_PROVIDER``; unset keeps embeddings on OpenRouter."""

    value = (optional_text("BOMESH_EMBEDDING_PROVIDER") or "openrouter").lower()
    if value not in MODEL_PROVIDERS:
        raise RuntimeError(
            "BOMESH_EMBEDDING_PROVIDER must be one of: " + ", ".join(MODEL_PROVIDERS)
        )
    return cast(ModelProvider, value)



@dataclass(frozen=True, slots=True)
class ArtifactConfig:
    """Size and lifetime limits for conversation artifacts."""

    max_content_bytes: int = 2 * 1024 * 1024
    context_characters: int = 20_000
    result_characters: int = 8_000
    download_url_seconds: int = 300

    def __post_init__(self) -> None:
        if (
            min(
                self.max_content_bytes,
                self.context_characters,
                self.result_characters,
                self.download_url_seconds,
            )
            < 1
        ):
            raise RuntimeError("artifact limits must be positive")

    @classmethod
    def from_environment(cls) -> ArtifactConfig:
        return cls(
            max_content_bytes=integer(
                "BOMESH_ARTIFACT_MAX_CONTENT_BYTES", default=2 * 1024 * 1024
            ),
            context_characters=integer(
                "BOMESH_ARTIFACT_CONTEXT_CHARACTERS", default=20_000
            ),
            result_characters=integer(
                "BOMESH_ARTIFACT_RESULT_CHARACTERS", default=8_000
            ),
            download_url_seconds=integer(
                "BOMESH_ARTIFACT_DOWNLOAD_URL_SECONDS", default=300
            ),
        )


@dataclass(frozen=True, slots=True)
class SandboxConfig:
    """The BoMesh-owned Docker sandbox behind the agent's ``run_shell`` tool."""

    enabled: bool = True
    image: str = "bomesh-sandbox:latest"
    #: Pristine, never-claimed containers kept running so a first shell call
    #: does not wait for a container start.
    warm_pool_size: int = 2
    #: A conversation's container is removed after this long without use.
    idle_ttl_seconds: int = 1800
    memory: str = "1g"
    cpus: float = 1.0
    pids_limit: int = 256
    #: Default and upper bound for one command's wall-clock time (LibreOffice
    #: needs a while on a cold start).
    command_timeout_seconds: int = 120
    #: Budget for one ``run_shell`` observation (stdout and stderr of every
    #: command together); it stays below the agent's per-tool result cap. Cut
    #: output is kept in full in a spill file the result names.
    max_output_characters: int = 20_000
    #: Credentials for pulling ``image`` from a private registry (the registry
    #: is the image name's host); both or neither.
    registry_username: str | None = None
    registry_password: str | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        if not self.image.strip() or not self.memory.strip():
            raise RuntimeError("sandbox image and memory limit must not be blank")
        if self.warm_pool_size < 0:
            raise RuntimeError("sandbox warm pool size must not be negative")
        if self.idle_ttl_seconds < 60:
            raise RuntimeError("sandbox idle TTL must be at least 60 seconds")
        if self.cpus <= 0 or self.pids_limit < 16:
            raise RuntimeError("sandbox cpu and pids limits are invalid")
        if not 1 <= self.command_timeout_seconds <= 600:
            raise RuntimeError("sandbox command timeout must be 1-600 seconds")
        if self.max_output_characters < 1_000:
            raise RuntimeError("sandbox output budget must be at least 1000 characters")
        if (self.registry_username is None) != (self.registry_password is None):
            raise RuntimeError(
                "set both BOMESH_SANDBOX_REGISTRY_USERNAME and "
                "BOMESH_SANDBOX_REGISTRY_PASSWORD, or neither"
            )

    @classmethod
    def from_environment(cls) -> SandboxConfig:
        return cls(
            enabled=boolean("BOMESH_SANDBOX_ENABLED", default=True),
            image=text("BOMESH_SANDBOX_IMAGE", "bomesh-sandbox:latest"),
            warm_pool_size=integer("BOMESH_SANDBOX_WARM_POOL_SIZE", default=2),
            idle_ttl_seconds=integer("BOMESH_SANDBOX_IDLE_TTL_SECONDS", default=1800),
            memory=text("BOMESH_SANDBOX_MEMORY", "1g"),
            cpus=number("BOMESH_SANDBOX_CPUS", default=1.0),
            pids_limit=integer("BOMESH_SANDBOX_PIDS_LIMIT", default=256),
            command_timeout_seconds=integer(
                "BOMESH_SANDBOX_COMMAND_TIMEOUT_SECONDS", default=120
            ),
            max_output_characters=integer(
                "BOMESH_SANDBOX_MAX_OUTPUT_CHARACTERS", default=20_000
            ),
            registry_username=optional_text("BOMESH_SANDBOX_REGISTRY_USERNAME"),
            registry_password=optional_text("BOMESH_SANDBOX_REGISTRY_PASSWORD"),
        )


@dataclass(frozen=True, slots=True)
class UploadConfig:
    """Upload size limits and presigned URL lifetimes."""

    max_upload_bytes: int = DEFAULT_MAX_UPLOAD_BYTES
    processing_max_bytes: int = DEFAULT_PROCESSING_MAX_BYTES
    upload_url_seconds: int = DEFAULT_UPLOAD_URL_SECONDS
    citation_url_seconds: int = 300

    @classmethod
    def from_environment(cls) -> UploadConfig:
        return cls(
            max_upload_bytes=integer(
                "BOMESH_DOCUMENT_MAX_UPLOAD_BYTES",
                default=DEFAULT_MAX_UPLOAD_BYTES,
            ),
            processing_max_bytes=integer(
                "BOMESH_DOCUMENT_MAX_PROCESSING_BYTES",
                default=DEFAULT_PROCESSING_MAX_BYTES,
            ),
            upload_url_seconds=integer(
                "BOMESH_DOCUMENT_UPLOAD_URL_SECONDS",
                default=DEFAULT_UPLOAD_URL_SECONDS,
            ),
            citation_url_seconds=integer(
                "BOMESH_DOCUMENT_CITATION_URL_SECONDS", default=300
            ),
        )


@dataclass(frozen=True, slots=True)
class PreviewConfig:
    """The preview engine (``document_viewer.md``) and document covers."""

    url_seconds: int = 300
    #: Lifetime and signing window of ``document.cover.imageUri`` (stable within it).
    cover_url_seconds: int = 3600
    #: The Gotenberg service that converts office documents, HTML and e-mail to PDF.
    gotenberg_url: str = "http://127.0.0.1:3010"
    #: Gotenberg conversions one worker runs at once (inside its document slots).
    conversions: int = 2

    @classmethod
    def from_environment(cls) -> PreviewConfig:
        return cls(
            url_seconds=integer("BOMESH_PREVIEW_URL_SECONDS", default=300),
            cover_url_seconds=integer("BOMESH_PREVIEW_COVER_URL_SECONDS", default=3600),
            gotenberg_url=text("BOMESH_GOTENBERG_URL", "http://127.0.0.1:3010"),
            conversions=max(1, integer("BOMESH_PREVIEW_CONVERSIONS", default=2)),
        )


#: ``BOMESH_INGESTION_RUN_LANE``: which runs a worker claims (``document_contract.md``
#: "Bulk ingestion"). ``default`` every run except trigger ``bulk``; ``bulk`` only those.
RunLane = Literal["default", "bulk"]
RUN_LANES: tuple[str, ...] = get_args(RunLane)


def _run_lane(name: str) -> RunLane:
    value = (optional_text(name) or "default").lower()
    if value not in RUN_LANES:
        raise RuntimeError(f"{name} must be one of: " + ", ".join(RUN_LANES))
    return cast(RunLane, value)


@dataclass(frozen=True, slots=True)
class IngestionWorkerConfig:
    """The ingestion worker process (``python -m bomesh.services.ingestion.worker``).

    A worker executes at most ``max_concurrent_runs`` runs, ``max_concurrent_syncs``
    syncs and ``max_concurrent_documents`` Documents at once (previews have
    their own ``BOMESH_PREVIEW_CONVERSIONS``), looks for work every
    ``poll_seconds``, and on SIGTERM gives back what it runs within
    ``graceful_shutdown_seconds``. ``lock_database_url`` is the direct
    PostgreSQL connection that holds its advisory locks (it must bypass a
    transaction-pooling pgbouncer); ``None`` uses ``DATABASE_URL``.

    A Document must finish within ``document_timeout_seconds``, or
    ``large_document_timeout_seconds`` when its original is at least
    ``large_document_bytes`` (scanned PDFs read page by page by the vision
    model); time spent waiting for a parsing process does not count. Originals
    are parsed in ``parse_processes`` child processes (``0``: in a thread of
    the worker, unkillable), each retired after ``parse_tasks_per_process``
    files and stopped once its resident memory passes ``parse_memory_bytes``.

    ``run_lane`` picks the runs it claims: ``default`` every run except the
    bulk ingestion script's (trigger ``bulk``), ``bulk`` only those. Schedules,
    syncs, index upkeep and previews belong to ``default`` workers.
    """

    max_concurrent_runs: int = 2
    max_concurrent_syncs: int = 2
    #: The baseline (4 Documents) used 8% of a CPU and 1.34 GB: the work waits on
    #: the network, so documents in flight are the throughput lever; the
    #: provider gates (``bomesh.provider_gate``) bound the model calls.
    max_concurrent_documents: int = 8
    poll_seconds: float = 2.0
    graceful_shutdown_seconds: int = 30
    lock_database_url: str | None = None
    #: 6.5× the baseline's p95 parse (137 s), 1.6× its slowest (561 s).
    document_timeout_seconds: float = 900.0
    #: A 100 MB scanned PDF (≈ 400 pages at 12 s a page, 4 at once) fits.
    large_document_timeout_seconds: float = 3600.0
    large_document_bytes: int = 8 * 1024 * 1024
    parse_processes: int = 4
    parse_tasks_per_process: int = 25
    #: Counts the forkserver's shared imports (≈ 0.5 GB) too: about 1 GB of the
    #: child's own, ~3× the baseline's whole-worker peak per document (1.34 GB / 4).
    parse_memory_bytes: int = 3 * 512 * 1024 * 1024
    run_lane: RunLane = "default"

    def __post_init__(self) -> None:
        if (
            min(
                self.max_concurrent_runs,
                self.max_concurrent_syncs,
                self.max_concurrent_documents,
                self.parse_tasks_per_process,
                self.parse_memory_bytes,
                self.large_document_bytes,
            )
            < 1
            or self.parse_processes < 0
        ):
            raise RuntimeError("ingestion worker limits must be at least one")
        if (
            self.poll_seconds <= 0
            or self.graceful_shutdown_seconds < 0
            or min(self.document_timeout_seconds, self.large_document_timeout_seconds) <= 0
        ):
            raise RuntimeError("ingestion worker intervals must be positive")

    def document_timeout(self, size_bytes: int) -> float:
        """The processing deadline of a Document whose original has ``size_bytes``."""
        if size_bytes >= self.large_document_bytes:
            return max(self.document_timeout_seconds, self.large_document_timeout_seconds)
        return self.document_timeout_seconds

    @classmethod
    def from_environment(cls) -> IngestionWorkerConfig:
        defaults = cls()
        return cls(
            max_concurrent_runs=_positive_integer(
                "BOMESH_INGESTION_MAX_CONCURRENT_RUNS", default=defaults.max_concurrent_runs
            ),
            max_concurrent_syncs=_positive_integer(
                "BOMESH_INGESTION_MAX_CONCURRENT_SYNCS", default=defaults.max_concurrent_syncs
            ),
            max_concurrent_documents=_positive_integer(
                "BOMESH_INGESTION_MAX_CONCURRENT_DOCUMENTS",
                default=defaults.max_concurrent_documents,
            ),
            poll_seconds=number("BOMESH_INGESTION_POLL_SECONDS", default=defaults.poll_seconds),
            graceful_shutdown_seconds=integer(
                "BOMESH_INGESTION_GRACEFUL_SHUTDOWN_SECONDS",
                default=defaults.graceful_shutdown_seconds,
            ),
            lock_database_url=optional_text("BOMESH_INGESTION_LOCK_DATABASE_URL"),
            document_timeout_seconds=number(
                "BOMESH_INGESTION_DOCUMENT_TIMEOUT_SECONDS",
                default=defaults.document_timeout_seconds,
            ),
            large_document_timeout_seconds=number(
                "BOMESH_INGESTION_LARGE_DOCUMENT_TIMEOUT_SECONDS",
                default=defaults.large_document_timeout_seconds,
            ),
            large_document_bytes=_positive_integer(
                "BOMESH_INGESTION_LARGE_DOCUMENT_BYTES", default=defaults.large_document_bytes
            ),
            parse_processes=integer(
                "BOMESH_INGESTION_PARSE_PROCESSES", default=defaults.parse_processes
            ),
            parse_tasks_per_process=_positive_integer(
                "BOMESH_INGESTION_PARSE_TASKS_PER_PROCESS",
                default=defaults.parse_tasks_per_process,
            ),
            parse_memory_bytes=_positive_integer(
                "BOMESH_INGESTION_PARSE_MEMORY_BYTES", default=defaults.parse_memory_bytes
            ),
            run_lane=_run_lane("BOMESH_INGESTION_RUN_LANE"),
        )


@dataclass(frozen=True, slots=True)
class IngestionRunConfig:
    """How one Ingestion Run packs and spreads its Documents.

    A batch holds at most ``batch_max_items`` Documents and ``batch_max_bytes``
    of originals (a larger file is a batch of its own); at most
    ``parallelism`` batches of one run are processed at once.
    """

    batch_max_items: int = 8
    batch_max_bytes: int = 64 * 1024 * 1024
    parallelism: int = 4

    def __post_init__(self) -> None:
        if min(self.batch_max_items, self.batch_max_bytes, self.parallelism) < 1:
            raise RuntimeError("ingestion run batching limits must be greater than zero")

    @classmethod
    def from_environment(cls) -> IngestionRunConfig:
        return cls(
            batch_max_items=_positive_integer("BOMESH_INGESTION_BATCH_MAX_ITEMS", default=8),
            batch_max_bytes=_positive_integer(
                "BOMESH_INGESTION_BATCH_MAX_BYTES", default=64 * 1024 * 1024
            ),
            parallelism=_positive_integer("BOMESH_INGESTION_RUN_PARALLELISM", default=4),
        )


DEFAULT_ALLOWED_MIME_TYPES = (
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain",
    "text/markdown",
    "text/csv",
    "text/html",
    "application/zip",
)
DEFAULT_REJECTED_RETENTION_SECONDS = 30 * 24 * 3600


@dataclass(frozen=True, slots=True)
class IngestionPolicyConfig:
    """The deployment's initial ``ingestionPolicies/default``.

    The policy row is created from these values the first time it is read;
    after that the platform console (``UpdateIngestionPolicy``) owns it.
    """

    allowed_mime_types: tuple[str, ...] = DEFAULT_ALLOWED_MIME_TYPES
    max_file_size_bytes: int = DEFAULT_MAX_UPLOAD_BYTES
    ocr_scanned_pdfs: bool = True
    parse_spreadsheets: bool = True
    rejected_retention_seconds: int = DEFAULT_REJECTED_RETENTION_SECONDS

    @classmethod
    def from_environment(cls) -> IngestionPolicyConfig:
        mime_types = optional_text("BOMESH_INGESTION_POLICY_ALLOWED_MIME_TYPES")
        return cls(
            allowed_mime_types=(
                tuple(value.strip() for value in mime_types.split(",") if value.strip())
                if mime_types is not None
                else DEFAULT_ALLOWED_MIME_TYPES
            ),
            max_file_size_bytes=_positive_integer(
                "BOMESH_INGESTION_POLICY_MAX_FILE_SIZE_BYTES",
                default=integer(
                    "BOMESH_DOCUMENT_MAX_UPLOAD_BYTES", default=DEFAULT_MAX_UPLOAD_BYTES
                ),
            ),
            ocr_scanned_pdfs=boolean(
                "BOMESH_INGESTION_POLICY_OCR_SCANNED_PDFS", default=True
            ),
            parse_spreadsheets=boolean(
                "BOMESH_INGESTION_POLICY_PARSE_SPREADSHEETS", default=True
            ),
            rejected_retention_seconds=_positive_integer(
                "BOMESH_INGESTION_POLICY_REJECTED_RETENTION_SECONDS",
                default=DEFAULT_REJECTED_RETENTION_SECONDS,
            ),
        )


@dataclass(frozen=True, slots=True)
class OAuthClientConfig:
    """One provider's registered OAuth application."""

    client_id: str | None = None
    client_secret: str | None = None

    @property
    def configured(self) -> bool:
        return bool(self.client_id and self.client_secret)

    @classmethod
    def from_environment(cls, prefix: str) -> OAuthClientConfig:
        return cls(
            client_id=optional_text(f"{prefix}_CLIENT_ID"),
            client_secret=optional_text(f"{prefix}_CLIENT_SECRET"),
        )


@dataclass(frozen=True, slots=True)
class IntegrationOAuthConfig:
    """Shared settings every connector authorization flow runs on.

    One redirect URI serves every provider: which provider a callback belongs
    to is carried in the signed state, so a deployment registers a single URL
    per provider console instead of one per integration.
    """

    redirect_uri: str | None = None
    #: The exact web origin allowed to receive the completion message. The
    #: callback page posts to this and nothing else.
    client_origin: str | None = None
    state_secret: str | None = None
    timeout_seconds: float = 20.0
    google: OAuthClientConfig = field(default_factory=OAuthClientConfig)
    atlassian: OAuthClientConfig = field(default_factory=OAuthClientConfig)

    @property
    def configured(self) -> bool:
        return bool(self.redirect_uri and self.client_origin and self.state_secret)

    @classmethod
    def from_environment(cls) -> IntegrationOAuthConfig:
        return cls(
            redirect_uri=optional_text("BOMESH_INTEGRATION_OAUTH_REDIRECT_URI"),
            client_origin=optional_text("BOMESH_INTEGRATION_OAUTH_CLIENT_ORIGIN"),
            state_secret=optional_text("BOMESH_INTEGRATION_OAUTH_STATE_SECRET"),
            timeout_seconds=number(
                "BOMESH_INTEGRATION_OAUTH_TIMEOUT_SECONDS", default=20.0
            ),
            google=OAuthClientConfig.from_environment("BOMESH_GOOGLE_OAUTH"),
            atlassian=OAuthClientConfig.from_environment("BOMESH_ATLASSIAN_OAUTH"),
        )


@dataclass(frozen=True, slots=True)
class IntegrationConfig:
    """Secrets protecting stored connector credentials and authorizations."""

    credential_encryption_key: str | None = None
    oauth: IntegrationOAuthConfig = field(default_factory=IntegrationOAuthConfig)

    @classmethod
    def from_environment(cls) -> IntegrationConfig:
        return cls(
            credential_encryption_key=optional_text(
                "BOMESH_INTEGRATION_ENCRYPTION_KEY"
            ),
            oauth=IntegrationOAuthConfig.from_environment(),
        )


@dataclass(frozen=True, slots=True)
class ObservabilityConfig:
    """Langfuse tracing endpoints and credentials."""

    langfuse_base_url: str = LANGFUSE_DEFAULT_BASE_URL
    langfuse_public_key: str | None = None
    langfuse_secret_key: str | None = None

    @classmethod
    def from_environment(cls) -> ObservabilityConfig:
        return cls(
            langfuse_base_url=(
                optional_text("LANGFUSE_BASE_URL", "LANGFUSE_HOST")
                or LANGFUSE_DEFAULT_BASE_URL
            ),
            langfuse_public_key=optional_text("LANGFUSE_PUBLIC_KEY"),
            langfuse_secret_key=optional_text("LANGFUSE_SECRET_KEY"),
        )


# ---------------------------------------------------------------------------
# Aggregate
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class AppConfig:
    """Every setting the application reads, resolved at one boundary."""

    server: ServerConfig = field(default_factory=ServerConfig)
    database: DatabaseConfig = field(default_factory=DatabaseConfig)
    identity: IdentityConfig = field(default_factory=IdentityConfig)
    object_storage: ObjectStorageConfig = field(default_factory=ObjectStorageConfig)
    vector_index: VectorIndexConfig = field(default_factory=VectorIndexConfig)
    model: ModelConfig = field(default_factory=ModelConfig)
    retrieval: RetrievalConfig = field(default_factory=RetrievalConfig)
    agent: AgentRuntimeConfig = field(default_factory=AgentRuntimeConfig)
    artifact: ArtifactConfig = field(default_factory=ArtifactConfig)
    sandbox: SandboxConfig = field(default_factory=SandboxConfig)
    upload: UploadConfig = field(default_factory=UploadConfig)
    preview: PreviewConfig = field(default_factory=PreviewConfig)
    integration: IntegrationConfig = field(default_factory=IntegrationConfig)
    observability: ObservabilityConfig = field(default_factory=ObservabilityConfig)
    ingestion_worker: IngestionWorkerConfig = field(default_factory=IngestionWorkerConfig)
    ingestion_run: IngestionRunConfig = field(default_factory=IngestionRunConfig)
    ingestion_policy: IngestionPolicyConfig = field(default_factory=IngestionPolicyConfig)

    @classmethod
    def from_environment(cls) -> AppConfig:
        """Parse and validate the whole process environment in one pass."""

        return cls(
            server=ServerConfig.from_environment(),
            database=DatabaseConfig.from_environment(),
            identity=IdentityConfig.from_environment(),
            object_storage=ObjectStorageConfig.from_environment(),
            vector_index=VectorIndexConfig.from_environment(),
            model=ModelConfig.from_environment(),
            retrieval=RetrievalConfig.from_environment(),
            agent=AgentRuntimeConfig.from_environment(),
            artifact=ArtifactConfig.from_environment(),
            sandbox=SandboxConfig.from_environment(),
            upload=UploadConfig.from_environment(),
            preview=PreviewConfig.from_environment(),
            integration=IntegrationConfig.from_environment(),
            observability=ObservabilityConfig.from_environment(),
            ingestion_worker=IngestionWorkerConfig.from_environment(),
            ingestion_run=IngestionRunConfig.from_environment(),
            ingestion_policy=IngestionPolicyConfig.from_environment(),
        )


@lru_cache(maxsize=1)
def get_config() -> AppConfig:
    """Return the process configuration, parsed on first use."""

    return AppConfig.from_environment()


def reset_config() -> None:
    """Drop the cached configuration so a test can change the environment."""

    get_config.cache_clear()


__all__ = [
    "AWS_S3_PROVIDER",
    "CLOUDFLARE_R2_PROVIDER",
    "LANGFUSE_DEFAULT_BASE_URL",
    "MODEL_PROVIDERS",
    "OPENAI_DEFAULT_BASE_URL",
    "OPENCODE_DEFAULT_BASE_URL",
    "OPENROUTER_DEFAULT_BASE_URL",
    "AgentRuntimeConfig",
    "AppConfig",
    "ArtifactConfig",
    "DatabaseConfig",
    "IdentityConfig",
    "IngestionPolicyConfig",
    "IngestionRunConfig",
    "IngestionWorkerConfig",
    "IntegrationConfig",
    "IntegrationOAuthConfig",
    "ModelConfig",
    "OAuthClientConfig",
    "ObjectStorageConfig",
    "ObservabilityConfig",
    "PreviewConfig",
    "RetrievalConfig",
    "SandboxConfig",
    "ServerConfig",
    "UploadConfig",
    "VectorIndexConfig",
    "boolean",
    "email_set",
    "get_config",
    "integer",
    "number",
    "origin_list",
    "optional_text",
    "reset_config",
    "text",
]

"""Composition root: build long-lived collaborators from one configuration.

The HTTP layer never constructs infrastructure. It asks this runtime for a
service, and the runtime owns the lazily created, process-wide clients those
services share (object storage, vector index, model transports, the agent).
"""

from __future__ import annotations

from functools import partial
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.agent import Agent, SessionConfiguration, TurnLimits
from bomesh.agent.modes import BUILTIN_MODES_DIR, FilesystemModeSource, ModeRegistry
from bomesh.agent.skills import BUILTIN_SKILLS_DIR, FilesystemSkillSource, SkillRegistry
from bomesh.agent.tools import ToolRegistry
from bomesh.agent.tools.create_quiz import CreateQuiz
from bomesh.agent.tools.create_report import CreateReport
from bomesh.agent.tools.export_sandbox_file import ExportSandboxFile
from bomesh.agent.tools.find_resources import FindResources
from bomesh.agent.tools.inspect_resource import InspectResource
from bomesh.agent.tools.knowledge_search import KnowledgeSearch
from bomesh.agent.tools.materialize_sandbox_resource import MaterializeSandboxResource
from bomesh.agent.tools.read_resource import ReadResource
from bomesh.agent.tools.revise_artifact import ReviseArtifact
from bomesh.agent.tools.run_shell import RunShell
from bomesh.agent.transports.openai import OpenAITransport
from bomesh.agent.transports.opencode import OpenCodeTransport
from bomesh.agent.transports.openrouter import OpenRouterTransport
from bomesh.connector.file import FileProcessor
from bomesh.connector.processing import DoclingProcessor, VisionModel
from bomesh.db.engine import LazySessionFactory, SessionFactory
from bomesh.document_index import ItemIndex, SemanticContextualizer
from bomesh.health import HealthService, HealthSettings
from bomesh.iam.authorizer import Authorizer, WorkspaceAccess
from bomesh.integrations.atlassian import AtlassianConnectionProvider
from bomesh.integrations.google import GoogleConnectionProvider
from bomesh.integrations.oauth_state import OAuthStateCodec
from bomesh.integrations.registry import ConnectionProviderRegistry
from bomesh.knowledge import ItemKnowledgeRetriever, ItemReadAccess, SemanticReranker
from bomesh.observability import create_tracer
from bomesh.provider_gate import configure_provider_gates
from bomesh.services import current_processing_version
from bomesh.services.ai_usage.ledger import AiUsageLedger
from bomesh.services.ai_usage.providers import (
    AiProviderReader,
    configured_providers,
    model_uses,
)
from bomesh.services.agent_runtime.docker_sandbox import DockerSandbox
from bomesh.services.agent_runtime.item_resource_resolver import ItemResourceResolver
from bomesh.services.agent_runtime.sandbox_workspace import SandboxWorkspace
from bomesh.services.agent_runtime.work_creator import ArtifactWorkCreator
from bomesh.services.artifacts.artifacts import ArtifactResourceService
from bomesh.services.artifacts.artifact_store import ArtifactService
from bomesh.services.artifacts.report import layout_schema
from bomesh.services.artifacts.templates import ArtifactTemplate, TemplateKind, read_templates
from bomesh.services.conversations.chat import ChatService
from bomesh.services.conversations.turns import Turns
from bomesh.services.conversations.sandbox_session import SandboxSessionService
from bomesh.services.conversations.turn_store import ConversationService
from bomesh.services.identity.access_session import AccessSessionService
from bomesh.services.identity.auth import AuthenticationService
from bomesh.services.identity.google import GoogleIdentityVerifier
from bomesh.services.identity.jwt_tokens import JwtTokenService
from bomesh.services.ingestion.oauth_flow import IntegrationAuthorizationService
from bomesh.services.ingestion.run_engine import IngestionRunService
from bomesh.services.ingestion.source_sync import SourceSyncService
from bomesh.services.knowledge_items.archive_expansion import ArchiveExpansionService
from bomesh.services.knowledge_items.classification_answers import (
    StoredClassifications,
    StoredContexts,
)
from bomesh.services.knowledge_items.indexing import ItemIngestionService
from bomesh.services.knowledge_items.original_parser import OriginalParser
from bomesh.services.knowledge_items.parse_pool import ParsePool
from bomesh.services.knowledge_items.structure_store import StructureStore
from bomesh.services.previews.engine import PreviewEngine
from bomesh.services.previews.gotenberg import GotenbergClient
from bomesh.services.taxonomy.classification import Signals
from bomesh.services.taxonomy.retrieval import TaxonomySearchRanking
from bomesh.storage import S3DocumentStorage
from config import AppConfig, get_config

#: A transport serving the agent's chat model or ``EMBEDDING_MODEL``.
ModelTransport = OpenAITransport | OpenRouterTransport | OpenCodeTransport


class AppRuntime:
    """Own every shared client and hand out ready-to-use services."""

    def __init__(self, config: AppConfig | None = None) -> None:
        self._config = config or get_config()
        # Process-wide: every model call of ingestion waits for a slot of its gate.
        configure_provider_gates(self._config.model.gate_limits())
        self._session_factory: SessionFactory | None = None
        self._storage: Any | None = None
        self._index: ItemIndex | None = None
        self._gotenberg: GotenbergClient | None = None
        self._previews: PreviewEngine | None = None
        self._ingestion: ItemIngestionService | None = None
        self._conversations: ConversationService | None = None
        self._artifacts: ArtifactService | None = None
        #: The conversation turns running in this process.
        self._turns = Turns()
        self._agent: Agent | None = None
        self._skills: SkillRegistry | None = None
        self._modes: ModeRegistry | None = None
        self._templates: tuple[ArtifactTemplate, ...] | None = None
        self._original_parser: OriginalParser | None = None
        self._parse_pool: ParsePool | None = None
        self._structures: StructureStore | None = None
        self._sandbox_sessions: SandboxSessionService | None = None
        self._sandbox: DockerSandbox | None = None
        self._retriever: ItemKnowledgeRetriever | None = None
        self._model_transport: OpenRouterTransport | None = None
        self._agent_transport: ModelTransport | None = None
        self._contextualization_transport: OpenRouterTransport | None = None
        self._jwt_tokens: JwtTokenService | None = None
        self._google_identity: GoogleIdentityVerifier | None = None
        self._connection_providers: ConnectionProviderRegistry | None = None
        self._ai_usage_ledger: AiUsageLedger | None = None
        self._ai_provider_reader: AiProviderReader | None = None

    @property
    def config(self) -> AppConfig:
        return self._config

    # -- Services -----------------------------------------------------------

    def turns(self) -> Turns:
        return self._turns

    def chat_service(self) -> ChatService:
        return ChatService(
            self.sessions(),
            agent=self.agent(),
            conversations=self.conversation_service(),
            resource_resolver=lambda access: ItemResourceResolver(
                self.sessions(),
                access=access,
                structures=self.structure_store(),
                originals=self.original_parser(),
                max_read_characters=self._config.agent.max_resource_read_characters,
            ),
            sandbox_runtime=self._sandbox_workspace,
            work_creator=lambda ctx, workspace_id, conversation_id, conversation, space: ArtifactWorkCreator(
                ArtifactResourceService.from_runtime(self),
                ctx=ctx,
                workspace_id=workspace_id,
                conversation_id=conversation_id,
                conversation=conversation,
                space=space,
            ),
        )

    def ingestion_run_service(self) -> IngestionRunService:
        """Every processing trigger — manual, API, scheduled — creates a run here."""

        return IngestionRunService(
            self.sessions(),
            processing_signature=lambda: self.item_index().current_processing_signature(),
            run_config=self._config.ingestion_run,
        )

    def source_sync_service(self) -> SourceSyncService:
        return SourceSyncService(
            self.sessions(),
            index=self.item_index(),
            raw_storage=self.object_storage(),
            providers=self.connection_providers(),
            credential_encryption_key=self._config.integration.credential_encryption_key,
        )

    def archive_expansion_service(self) -> ArchiveExpansionService:
        return ArchiveExpansionService(self.sessions(), object_storage=self.object_storage())

    def integration_authorization_service(self) -> IntegrationAuthorizationService:
        oauth = self._config.integration.oauth
        return IntegrationAuthorizationService(
            state=OAuthStateCodec(oauth.state_secret),
            client_origin=oauth.client_origin,
        )

    def connection_providers(self) -> ConnectionProviderRegistry:
        """Register only the providers this deployment actually configured.

        An unconfigured provider is still registered: the catalogue has to be
        able to say a connector exists but cannot be connected here, which is a
        different answer from the connector not existing at all.
        """

        if self._connection_providers is None:
            oauth = self._config.integration.oauth
            self._connection_providers = ConnectionProviderRegistry(
                (
                    GoogleConnectionProvider(
                        client_id=oauth.google.client_id,
                        client_secret=oauth.google.client_secret,
                        redirect_uri=oauth.redirect_uri,
                        timeout_seconds=oauth.timeout_seconds,
                    ),
                    AtlassianConnectionProvider(
                        client_id=oauth.atlassian.client_id,
                        client_secret=oauth.atlassian.client_secret,
                        redirect_uri=oauth.redirect_uri,
                        timeout_seconds=oauth.timeout_seconds,
                    ),
                )
            )
        return self._connection_providers

    def health_service(self) -> HealthService:
        model = self._config.model
        index = self._config.vector_index
        observability = self._config.observability
        return HealthService(
            HealthSettings(
                qdrant_url=index.url,
                qdrant_api_key=index.api_key,
                qdrant_collection=index.collection,
                openai_base_url=model.openai_base_url,
                openai_api_key=model.openai_api_key,
                openrouter_base_url=model.openrouter_base_url,
                openrouter_api_key=model.openrouter_api_key,
                chat_model=model.chat_model,
                embedding_model=model.embedding_model,
                embedding_provider=model.embedding_provider,
                chat_provider=model.agent_provider,
                opencode_base_url=model.opencode_base_url,
                opencode_api_key=model.opencode_api_key,
                langfuse_base_url=observability.langfuse_base_url,
                langfuse_public_key=observability.langfuse_public_key,
                langfuse_secret_key=observability.langfuse_secret_key,
            ),
            providers=self.ai_provider_reader(),
            models=model_uses(self._config),
        )

    def ai_usage_ledger(self) -> AiUsageLedger:
        """The writer of what this process's model calls used (``ai_usage_days``)."""

        if self._ai_usage_ledger is None:
            self._ai_usage_ledger = AiUsageLedger(self.sessions())
        return self._ai_usage_ledger

    def ai_provider_reader(self) -> AiProviderReader:
        """Spend, limits and credit of the AI providers in use, from their own APIs."""

        if self._ai_provider_reader is None:
            self._ai_provider_reader = AiProviderReader(configured_providers(self._config))
        return self._ai_provider_reader

    def authentication_service(self, session: AsyncSession) -> AuthenticationService:
        """Sign-in credential verification inside the caller's transaction."""

        return AuthenticationService(
            session,
            platform_admin_emails=self._config.identity.platform_admin_emails,
        )

    def access_session_service(self, session: AsyncSession) -> AccessSessionService:
        """Issue, authenticate and end access sessions inside the caller's transaction."""

        return AccessSessionService(session, self.jwt_token_service())

    def authorizer_factory(self) -> Authorizer:
        """A fresh request-scoped :class:`Authorizer` (memoized for one request only)."""

        return Authorizer(self.sessions())

    def request_hash_secret(self) -> bytes:
        """The deployment key ``request_idempotency.request_hash`` is keyed with."""

        secret = self._config.identity.jwt_secret
        if not secret:
            raise RuntimeError("BOMESH_AUTH_JWT_SECRET is required")
        return secret.encode()

    # -- Shared collaborators ----------------------------------------------

    def sessions(self) -> SessionFactory:
        if self._session_factory is None:
            database = self._config.database
            self._session_factory = LazySessionFactory(
                pool_size=database.pool_size, max_overflow=database.max_overflow
            )
        return self._session_factory

    def jwt_token_service(self) -> JwtTokenService:
        if self._jwt_tokens is None:
            identity = self._config.identity
            self._jwt_tokens = JwtTokenService(
                secret=identity.jwt_secret,
                issuer=identity.jwt_issuer,
                audience=identity.jwt_audience,
                expires_in_seconds=identity.jwt_expires_in_seconds,
            )
        return self._jwt_tokens

    def google_identity_verifier(self) -> GoogleIdentityVerifier:
        if self._google_identity is None:
            identity = self._config.identity
            self._google_identity = GoogleIdentityVerifier(
                client_id=identity.google_client_id,
                jwks_url=identity.google_jwks_url,
            )
        return self._google_identity

    def conversation_service(self) -> ConversationService:
        if self._conversations is None:
            self._conversations = ConversationService(self.sessions())
        return self._conversations

    def artifact_service(self) -> ArtifactService:
        if self._artifacts is None:
            artifact = self._config.artifact
            # Storage is resolved lazily: the agent is composed
            # at startup, while object storage is only required by a request.
            self._artifacts = ArtifactService(
                self.sessions(),
                object_storage=self.object_storage,
                structures=self.structure_store,
                max_content_bytes=artifact.max_content_bytes,
                download_url_seconds=artifact.download_url_seconds,
            )
        return self._artifacts

    def sandbox_session_service(self) -> SandboxSessionService:
        if self._sandbox_sessions is None:
            self._sandbox_sessions = SandboxSessionService(self.sessions())
        return self._sandbox_sessions

    def object_storage(self) -> Any:
        if self._storage is None:
            self._storage = self._build_object_storage()
        return self._storage

    def item_index(self) -> ItemIndex:
        if self._index is None:
            index = self._config.vector_index
            contextualizer = None
            if self._config.model.contextualization_enabled:
                self._contextualization_transport = OpenRouterTransport(
                    api_key=self._config.model.openrouter_api_key,
                    base_url=self._config.model.openrouter_base_url,
                    model=self._config.model.contextualization_model,
                )
                contextualizer = SemanticContextualizer(
                    self._contextualization_transport,
                    model_name=self._config.model.contextualization_model,
                    reasoning_effort=self._config.model.contextualization_reasoning_effort,
                )
            self._index = ItemIndex(
                embedder=self._embedder(),
                collection_name=index.collection,
                url=index.url,
                api_key=index.api_key,
                prefer_grpc=index.prefer_grpc,
                timeout=index.timeout_seconds,
                embedding_batch_size=index.embedding_batch_size,
                semantic_contextualizer=contextualizer,
                candidate_limit=self._config.retrieval.hybrid_candidate_limit,
                query_embedding_cache_size=(
                    self._config.retrieval.query_embedding_cache_size
                ),
                search_deadline_seconds=self._config.retrieval.search_deadline_seconds,
            )
        return self._index

    def _embedder(self) -> ModelTransport:
        """The transport serving ``EMBEDDING_MODEL`` (``BOMESH_EMBEDDING_PROVIDER``)."""

        model = self._config.model
        if model.embedding_provider == "openai":
            return OpenAITransport(
                api_key=model.openai_api_key,
                base_url=model.openai_base_url,
                embedding_model=model.embedding_model,
            )
        if model.embedding_provider == "opencode":
            return OpenCodeTransport(
                api_key=model.opencode_api_key,
                base_url=model.opencode_base_url,
                embedding_model=model.embedding_model,
            )
        return OpenRouterTransport(
            api_key=model.openrouter_api_key,
            base_url=model.openrouter_base_url,
            embedding_model=model.embedding_model,
        )

    def processing_version(self) -> str:
        """The processing configuration a ready Document must match to be current."""

        return current_processing_version(self.item_index().current_processing_signature())

    def gotenberg(self) -> GotenbergClient:
        """The converter of office documents, HTML and e-mail to PDF (``BOMESH_GOTENBERG_URL``)."""
        if self._gotenberg is None:
            preview = self._config.preview
            self._gotenberg = GotenbergClient(
                preview.gotenberg_url, conversions=preview.conversions
            )
        return self._gotenberg

    def preview_engine(self) -> PreviewEngine:
        """Representations and covers of knowledge documents (``document_viewer.md``)."""
        if self._previews is None:
            self._previews = PreviewEngine(
                self.sessions(),
                self.object_storage(),
                self.gotenberg(),
                url_seconds=self._config.preview.url_seconds,
            )
        return self._previews

    def ingestion_service(self) -> ItemIngestionService:
        if self._ingestion is None:
            self._ingestion = ItemIngestionService(
                self.sessions(),
                index=self.item_index(),
                structures=self.structure_store(),
                pdfs=self.original_parser(),
                classifications=StoredClassifications(self.object_storage()),
                contexts=StoredContexts(self.object_storage()),
                signals=Signals(
                    sessions=self.sessions(),
                    index=self.item_index(),
                    storage=self.object_storage(),
                ),
            )
        return self._ingestion

    def vision_model(self) -> VisionModel | None:
        """The configured vision model (BOMESH_DOCLING_MODEL on the OpenRouter endpoint), if any.

        It transcribes scanned PDF pages, and the pictures of a run that reads
        images (``IngestionRun.readImages``).
        """

        model = self._config.model
        if not (model.docling_model and model.openrouter_api_key):
            return None
        return VisionModel(
            api_key=model.openrouter_api_key,
            base_url=model.openrouter_base_url,
            model=model.docling_model,
            concurrency=model.vision_concurrency,
        )

    def original_parser(self) -> OriginalParser:
        """Stored originals: parsed for the StructureStore, inlined as images for the agent.

        Parsing runs in killable child processes (``BOMESH_INGESTION_PARSE_PROCESSES``,
        started on first use) unless that is 0.
        """

        if self._original_parser is None:
            upload, worker = self._config.upload, self._config.ingestion_worker
            processor = FileProcessor(
                max_file_bytes=upload.processing_max_bytes,
                docling=DoclingProcessor(
                    max_file_bytes=upload.processing_max_bytes, vision=self.vision_model()
                ),
            )
            if worker.parse_processes > 0:
                self._parse_pool = ParsePool(
                    processor,
                    processes=worker.parse_processes,
                    tasks_per_process=worker.parse_tasks_per_process,
                    memory_bytes=worker.parse_memory_bytes,
                    initializer=partial(configure_provider_gates, self._config.model.gate_limits()),
                )
            self._original_parser = OriginalParser(
                object_storage=self.object_storage(),
                processor=processor,
                max_processing_bytes=upload.processing_max_bytes,
                pdfs=self.preview_engine(),
                pool=self._parse_pool,
            )
        return self._original_parser

    def structure_store(self) -> StructureStore:
        """Revisions' Structured Documents, used by ingestion, the content API and the agent."""

        if self._structures is None:
            vision = self.vision_model()
            self._structures = StructureStore(
                self.sessions(),
                object_storage=self.object_storage(),
                parser=self.original_parser(),
                vision_model=vision.model if vision is not None else None,
            )
        return self._structures

    def model_transport(self) -> OpenRouterTransport:
        """The transport the retrieval-side models (reranking) run on."""

        if self._model_transport is None:
            self._model_transport = OpenRouterTransport(
                api_key=self._config.model.openrouter_api_key,
                base_url=self._config.model.openrouter_base_url,
            )
        return self._model_transport

    def agent_transport(self) -> ModelTransport:
        """The transport the conversation agent runs on.

        The agent loop stays provider-neutral; shell work runs in BoMesh's own
        Docker sandbox through the ``run_shell`` function tool on any provider.
        """

        if self._agent_transport is None:
            model = self._config.model
            if model.agent_provider == "openrouter":
                self._agent_transport = OpenRouterTransport(
                    api_key=model.openrouter_api_key,
                    base_url=model.openrouter_base_url,
                    model=model.chat_model,
                    embedding_model=model.embedding_model,
                )
            elif model.agent_provider == "opencode":
                self._agent_transport = OpenCodeTransport(
                    api_key=model.opencode_api_key,
                    base_url=model.opencode_base_url,
                    model=model.chat_model,
                    embedding_model=model.embedding_model,
                )
            else:
                self._agent_transport = OpenAITransport(
                    api_key=model.openai_api_key,
                    base_url=model.openai_base_url,
                    model=model.chat_model,
                    embedding_model=model.embedding_model,
                )
        return self._agent_transport

    def knowledge_retriever(self) -> ItemKnowledgeRetriever:
        if self._retriever is None:
            retrieval = self._config.retrieval
            reranker = (
                SemanticReranker(
                    self.model_transport(),
                    model_name=self._config.model.reranker_model,
                )
                if retrieval.reranking_enabled
                else None
            )
            self._retriever = ItemKnowledgeRetriever(
                self.item_index(),
                access=ItemReadAccess(self.sessions()),
                reranker=reranker,
                ranking=TaxonomySearchRanking(self.sessions()),
                candidate_count=retrieval.hybrid_candidate_limit,
                reranking_enabled=retrieval.reranking_enabled,
                rerank_timeout_seconds=retrieval.rerank_timeout_seconds,
                ranking_timeout_seconds=retrieval.ranking_deadline_seconds,
            )
        return self._retriever

    def agent(self) -> Agent:
        if self._agent is None:
            retrieval = self._config.retrieval
            agent = self._config.agent
            tracer = create_tracer(
                self._config.observability.langfuse_public_key,
                self._config.observability.langfuse_secret_key,
            )
            registry = ToolRegistry()
            registry.register(
                KnowledgeSearch(
                    self.knowledge_retriever(),
                    result_limit=retrieval.final_top_k,
                    context_chunks=retrieval.context_chunks,
                    max_context_characters=retrieval.context_characters,
                    tracer=tracer,
                )
            )
            registry.register(FindResources(max_characters=agent.max_resource_read_characters))
            registry.register(InspectResource())
            registry.register(
                ReadResource(max_characters=agent.max_resource_read_characters)
            )
            # Offered per turn by the conversation's mode, only while the workspace's
            # Work module is on (ChatService).
            registry.register(CreateQuiz(templates=self._template_choices("QUIZ")))
            registry.register(
                CreateReport(templates=self._template_choices("DRAFT"), layout_schema=layout_schema())
            )
            registry.register(ReviseArtifact())
            configuration = SessionConfiguration(
                max_model_turns=agent.max_model_turns,
                max_tool_rounds=agent.max_tool_rounds,
                max_tool_calls=agent.max_tool_calls,
                file_work_limits=TurnLimits(
                    max_model_turns=agent.file_work_max_model_turns,
                    max_tool_rounds=agent.file_work_max_tool_rounds,
                    max_tool_calls=agent.file_work_max_tool_calls,
                    max_turn_seconds=agent.file_work_max_turn_seconds,
                ),
                max_history_messages=agent.max_history_messages,
                max_history_characters=agent.max_history_characters,
                max_tool_result_characters=agent.max_tool_result_characters,
                max_tool_context_characters=agent.max_tool_context_characters,
                skills_index_max_tokens=agent.skills_index_max_tokens,
                web_base_url=agent.web_base_url,
                reasoning_effort=agent.reasoning_effort,
                tool_timeout_seconds=agent.tool_timeout_seconds,
            )
            sandbox_tools = (
                RunShell(
                    max_timeout_seconds=self._config.sandbox.command_timeout_seconds,
                    max_result_characters=configuration.max_tool_result_characters,
                ),
                MaterializeSandboxResource(),
                ExportSandboxFile(),
            )
            if self._config.sandbox.enabled:
                # Offered per request only while the Docker sandbox is up.
                for tool in sandbox_tools:
                    registry.register(tool)
            # A mode naming a tool this runtime never has, or a missing skill, fails here.
            self.modes().validate(
                tools={
                    *(name for name, _ in registry.executors()),
                    *(tool.spec().name for tool in sandbox_tools),
                },
                skills={skill.name for skill in self.skills().skills()},
            )
            self._agent = Agent(
                model=self.agent_transport(),
                tools=registry,
                configuration=configuration,
                tracer=tracer,
                skills=self.skills(),
            )
        return self._agent

    def skills(self) -> SkillRegistry:
        """The skills offered to sandbox sessions: the built-in ones."""

        if self._skills is None:
            self._skills = SkillRegistry([FilesystemSkillSource(BUILTIN_SKILLS_DIR)])
        return self._skills

    def modes(self) -> ModeRegistry:
        """The assistant modes a conversation can have: the built-in ones."""

        if self._modes is None:
            self._modes = ModeRegistry([FilesystemModeSource(BUILTIN_MODES_DIR)])
        return self._modes

    def artifact_templates(self) -> tuple[ArtifactTemplate, ...]:
        """The report and quiz templates the skills ship, read once per process."""

        if self._templates is None:

            def skill_root(name: str) -> Path:
                skill = self.skills().get(name)
                if skill is None:
                    raise RuntimeError(f"the built-in {name} skill is missing")
                return skill.meta.root

            self._templates = read_templates(skill_root)
        return self._templates

    def _template_choices(self, kind: TemplateKind) -> dict[str, str]:
        """The templates of ``kind`` as an agent tool lists them: key → title and description."""

        return {
            template.key: (
                f"{' / '.join(dict.fromkeys(template.title.values()))} — "
                f"{template.description.get('en') or next(iter(template.description.values()))}"
            )
            for template in self.artifact_templates()
            if template.kind == kind
        }

    def sandbox(self) -> DockerSandbox:
        if self._sandbox is None:
            self._sandbox = DockerSandbox(
                self._config.sandbox, sessions=self.sandbox_session_service()
            )
        return self._sandbox

    async def start(self) -> None:
        """Start background resources that must be ready before the first request."""

        self.artifact_templates()
        await self.sandbox().start()

    def _sandbox_workspace(
        self, access: WorkspaceAccess, conversation_id: UUID
    ) -> SandboxWorkspace | None:
        """Build a request-scoped workspace only while the sandbox is available."""

        sandbox = self.sandbox()
        if not sandbox.available:
            return None
        return SandboxWorkspace(
            access=access,
            conversation_id=conversation_id,
            sandbox=sandbox,
            sessions=self.sandbox_session_service(),
            artifacts=self.artifact_service(),
            max_export_bytes=self._config.artifact.max_content_bytes,
            skills=self.skills().bundle,
        )

    async def aclose(self) -> None:
        """Release every client this runtime opened.

        Running conversation turns (their partial answers are stored) and artifact
        generations settle first, while storage and the index are still open.
        """

        await self._turns.aclose()
        if self._artifacts is not None:
            await self._artifacts.aclose()
        if self._sandbox is not None:
            await self._sandbox.aclose()
        if self._index is not None:
            await self._index.aclose()
        for transport in (
            self._contextualization_transport,
            self._model_transport,
            self._agent_transport,
        ):
            close = getattr(transport, "aclose", None)
            if close is not None:
                await close()
        if self._ai_provider_reader is not None:
            await self._ai_provider_reader.aclose()
        if self._parse_pool is not None:
            await self._parse_pool.aclose()
        # Every model call has ended: write what they used.
        await self.ai_usage_ledger().flush()
        if self._gotenberg is not None:
            await self._gotenberg.aclose()
        if self._storage is not None:
            await self._storage.aclose()

    # -- Internals ----------------------------------------------------------

    def _build_object_storage(self) -> Any:
        storage = self._config.object_storage
        bucket = storage.require_bucket()
        if storage.uses_cloudflare_r2:
            return S3DocumentStorage.for_cloudflare_r2(
                bucket=bucket,
                account_id=storage.account_id,
                endpoint_url=storage.endpoint_url,
                access_key_id=storage.access_key_id,
                secret_access_key=storage.secret_access_key,
                timeout_seconds=storage.timeout_seconds,
                max_pool_connections=storage.max_pool_connections,
            )
        return S3DocumentStorage(
            bucket=bucket,
            provider=storage.provider,
            region=storage.region,
            endpoint_url=storage.endpoint_url,
            public_endpoint_url=storage.public_endpoint_url,
            addressing_style=storage.addressing_style,
            access_key_id=storage.access_key_id,
            secret_access_key=storage.secret_access_key,
            timeout_seconds=storage.timeout_seconds,
            max_pool_connections=storage.max_pool_connections,
        )


__all__ = ["AppRuntime"]

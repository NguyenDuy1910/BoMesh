# BoMesh Architecture Overview

**Document type:** Technical architecture overview  
**Scope:** Current implemented repository architecture  
**Status:** Architecture baseline

> This document summarizes the system architecture. The detailed repository design contracts remain the authority for implementation changes.

## 1. Executive overview

BoMesh is a multi-workspace enterprise knowledge platform. It connects trusted business sources, stores original content, processes documents into a searchable representation, retrieves only evidence the caller may access, and produces grounded answers with citations.

The architecture follows five rules:

1. **Evidence before answers.** The model reasons over authorized evidence; it is not a source of truth.
2. **Authorization before exposure.** Workspace and resource permissions are applied before content reaches retrieval, reranking, or the agent.
3. **Clear data ownership.** PostgreSQL owns business state, object storage owns original bytes, and Qdrant owns a rebuildable search projection.
4. **Inventory is separate from processing.** Upload and source sync register pending Documents; only an explicit Ingestion Run parses and indexes them.
5. **Thin transport boundaries.** HTTP handlers (`api/v1` routers with `api/dto` models) validate and map requests; the services packages (one per domain in `bomesh/services`) own use cases, authorization, transactions, and infrastructure coordination.

## 2. Architecture drivers

| Driver | Architectural response |
| --- | --- |
| Enterprise isolation | Every business request is bound to an authenticated user and to the workspace named in its resource path (`workspaces/{workspace}/…`). |
| Permission-aware retrieval | Tenant and Collection filters are applied in vector search and checked again before evidence is exposed. |
| Grounded answers | Retrieved chunks preserve source lineage and become verifiable citation annotations. |
| Source independence | Provider-specific behavior remains behind connector adapters; knowledge and agent components consume canonical Documents and chunks. |
| Durable ingestion | An ingestion worker process executes bounded, retryable work with PostgreSQL as the queue and the product-visible run-state authority; a worker that dies is replaced without losing the run. |
| Recoverability | Original bytes are retained in object storage; search and preview projections can be rebuilt. |
| Provider neutrality | The agent uses OpenResponses above thin OpenAI/OpenRouter transport adapters. |
| Explicit lifecycle | Content availability, processing state, deletion, retry, and version drift are modeled separately. |

## 3. Repository technical profile

| Area | Primary technology | Role |
| --- | --- | --- |
| Backend | Python 3.12+, FastAPI, Pydantic | REST/SSE boundary, contracts, service composition |
| Persistence | PostgreSQL, SQLAlchemy async, asyncpg | Durable domain, authorization, lifecycle, audit and run state |
| Web client | Next.js 16, React 19, TypeScript | Browser product experience |
| Agent sandbox | Docker, BoMesh-owned image from `deployment/sandbox` | Conversation-scoped, network-less execution of the agent's file work |
| Object storage | S3-compatible storage: RustFS (local and single-server), AWS S3 or Cloudflare R2 | Original documents, artifacts and preview assets |
| Document processing | Docling, PDFium, optional configured vision model | Canonical conversion, structure, chunks and provenance |
| Search | Qdrant dense vectors and BM25 sparse vectors | Permission-filtered hybrid retrieval projection |
| Ingestion worker | Python asyncio process, PostgreSQL advisory locks | Ingestion runs, source syncs, schedules and index upkeep |
| AI integration | OpenAI/OpenRouter, OpenResponses | Agent sampling, embeddings and reranking |
| Observability | Health API, structured logs, optional Langfuse | Dependency status and model/agent tracing |

## 4. Logical architecture

```mermaid
flowchart LR
    C["Web client<br/>Next.js"] -->|"REST / SSE + Bearer JWT"| API["FastAPI API boundary"]
    API --> AUTH["Identity and authorization"]
    AUTH --> SVC["Services<br/>bomesh/services/&lt;domain&gt;"]

    SVC --> KN["Knowledge and retrieval"]
    SVC --> ING["Connector and ingestion"]
    SVC --> AG["Agent and tools"]
    SVC --> PRE["Preview and artifacts"]

    SVC --> PG[("PostgreSQL<br/>durable business state")]
    ING --> OBJ[("RustFS / S3 / R2<br/>original bytes")]
    PRE --> OBJ
    ING --> WRK["Ingestion worker<br/>PostgreSQL queue"]
    ING --> QD[("Qdrant<br/>derived search projection")]
    KN --> QD
    AG --> KN
    AG --> MODEL["Configured model providers"]
    ING --> SRC["Enterprise source APIs"]
```

### Layer responsibilities

| Layer | Responsibility |
| --- | --- |
| Client | Presentation, local interaction state, stream rendering and API invocation |
| API boundary (`api/v1` routers + `api/dto`) | Authentication hand-off, request validation, DTO mapping, stable errors and SSE transport |
| Services (`bomesh/services/<domain>`, one package per domain with its engine code) | Use cases, effective permission checks, transaction boundaries and cross-capability coordination |
| Domain capabilities | Identity/access, knowledge, connectors, ingestion, indexing, retrieval, agent, preview and artifacts |
| Infrastructure adapters | PostgreSQL, object storage, Qdrant, model providers and enterprise source APIs |

A composition root creates shared infrastructure clients from typed configuration and injects them into services. Business services do not create ad hoc clients or read environment variables throughout the domain.

## 5. Technical scope

### 5.1 Client and API scope

BoMesh exposes versioned product APIs under the /api/v1 base path (contract: `backend/docs_design/openapi.yaml`) and an unversioned /health endpoint. The Next.js web application in `apps/web` is the client. Grounded chat is streamed with Server-Sent Events using the OpenResponses event model.

The public contract uses resource-oriented (Google AIP) concepts such as Sessions, Workspaces, Items (collections are Items with `itemType: COLLECTION`), Conversations, Connections, Sources, Ingestion Runs, Users, Groups, and Roles. Internal identifiers for workflows, storage keys, vector points, and providers do not become public resource identities.

### 5.2 Identity and access scope

Authorization is separated into four concerns:

- **Authentication:** who the caller is, resolved from a durable access session and bearer token.
- **Workspace RBAC:** which capabilities the caller has inside the workspace named in the request path.
- **Resource ACL:** which Collections and Documents the caller may access through direct or inherited user/group grants.
- **Platform permission:** cross-workspace administration, separate from workspace data access.

There is no anonymous user or public-workspace access. Platform administration does not imply permission to read a workspace. Client navigation may hide unavailable functions, but only the server is an authorization authority.

### 5.3 Knowledge scope

The canonical knowledge model uses an internal Item identity for Collections and Documents:

- A **Collection** organizes knowledge and forms the primary ACL boundary.
- A **Document** owns metadata and points to an original object in storage.
- An **External Resource** maps provider identity and synchronization state to a canonical Document.
- A **Citation** maps a chunk back to its Document, page, section, span, and available geometry.

Content availability and search processing are independent:

| Dimension | States | Meaning |
| --- | --- | --- |
| Document content | pending_content, available, failed | Whether the original content is available |
| Processing | pending, processing, ready, failed, outdated, unsupported | Whether the current search projection is usable |

An available Document is not necessarily searchable. A pending or failed conversation attachment can still be read directly from its stored original when authorized.

### 5.4 Connector scope

Connector adapters isolate provider-specific discovery, hierarchy, versioning, credentials, checkpoints, and ACL normalization. Current managed knowledge sources are uploaded files, Confluence content, and Google Drive files. Future providers must produce the same canonical Document and chunk model rather than changing retrieval or agent behavior.

Connector credentials answer whether BoMesh can read a provider. Item permissions answer whether a person can retrieve the resulting evidence. These are intentionally different controls.

## 6. Data ownership and consistency

| System | Authoritative responsibility | Consistency model |
| --- | --- | --- |
| PostgreSQL | Identity, workspace, RBAC, Items, lifecycle, lineage, citations, conversations, ingestion history and audit | Transactional source of truth |
| Object storage | Original document bytes, artifact revisions and derived preview objects | Object identity stored in PostgreSQL; signed access generated at read time |
| Qdrant | Contextual chunks, dense vectors, BM25 fields and filter payloads | Derived, replaceable projection |
| Ingestion worker | Run, sync, schedule and index-upkeep execution | Owns a run while holding its PostgreSQL advisory lock; keeps no state outside PostgreSQL |
| Model providers | Sampling, embedding, vision and reranking execution | External computation; never an authorization or persistence authority |

Database work uses short unit-of-work transactions. Long-running parsing, object-storage operations, model calls, and indexing occur outside database transactions, with explicit state transitions before and after external work.

Deletion follows a tombstone model. Normal reads exclude deleted resources, while lineage and audit history remain available to the owning system. Deleting a Document also removes its derived index content and active citation projection.

## 7. Ingestion architecture

```mermaid
flowchart TD
    A["Upload or source sync"] --> B["Authorize and normalize metadata / source ACL"]
    B --> C[("Store original bytes")]
    B --> D[("Register or update Document<br/>processing = pending")]
    D --> E["Create explicit Ingestion Run"]
    E --> F[("Snapshot run and run items in PostgreSQL")]
    F --> G["Ingestion worker claims the run, plans bounded batches"]
    G --> H["Read stored original"]
    H --> I["Docling conversion<br/>structure · chunks · provenance"]
    I --> J["Contextualization and embeddings"]
    I --> K[("Citation geometry and preview metadata")]
    J --> L[("Deterministic Qdrant replacement")]
    L --> M[("Document ready + processed version")]
```

### Ingestion invariants

- Upload and sync only change the knowledge inventory; they never parse or index.
- Manual, API, retry, and scheduled processing converge on the same Ingestion Run service.
- One run contains many Documents and is executed by one worker at a time (its advisory lock); another worker recovers and resumes it if that worker dies.
- A run snapshots its initial Documents. New uploads wait for another run, except archive members expanded within the current run.
- Documents are processed in bounded batches with configured parallelism.
- A Document-level content failure is isolated; other Documents continue.
- Infrastructure failures are retryable without repeating already completed Documents.
- Reprocessing uses the same Document identity and replaces deterministic Qdrant points.
- The processing version records the parse profile (parser, chunker, preview representation), the embedding model and the index schema; a mismatch makes a ready Document outdated. The chat/contextualization model is not part of it: points and runs record it for traceability.

## 8. Retrieval and agent architecture

```mermaid
sequenceDiagram
    participant Client
    participant API as FastAPI / Chat Service
    participant Auth as Authorization
    participant Agent
    participant Search as Knowledge Search
    participant Qdrant
    participant Reranker
    participant Model

    Client->>API: Authenticated chat request
    API->>Auth: Resolve workspace and readable Collections
    Auth-->>API: Authorized retrieval scope
    API->>Agent: Start OpenResponses turn
    Agent->>Model: User context and available tools
    Model-->>Agent: knowledge_search call
    Agent->>Search: 1-3 focused queries + authorized scope
    Search->>Qdrant: Dense + BM25 prefetch with tenant / Collection filters
    Qdrant-->>Search: Fused candidates
    Search->>Auth: Defensive visibility check
    Search->>Reranker: Permitted candidates only
    Reranker-->>Search: Relevant evidence selection
    Search-->>Agent: Bounded evidence with source references
    Agent->>Model: Tool observations
    Model-->>Agent: Answer with citation markers
    Agent-->>API: Citation annotations + canonical stream events
    API-->>Client: Incremental SSE response
```

### Retrieval policy

A knowledge search accepts one to three normalized queries. Qdrant performs dense and BM25 retrieval with reciprocal-rank fusion. Tenant, Collection, tombstone, and schema filters are applied before candidates are returned. Visibility is checked again before ranking.

By default the top fused candidates become evidence directly. An optional reranker (`BOMESH_RERANKING_ENABLED`) acts as a relevance gate: a valid empty selection means no relevant evidence was found. If reranking fails or exceeds its own deadline, the system falls back to the fused retrieval order instead of exposing unauthorized or fabricated content.

### Agent policy

The agent is an intelligent model/tool loop, not a fixed RAG pipeline. After each model response it may answer or call a declared tool. Tool observations are appended to the next sampling request. Safety limits bound model turns, tool rounds, tool calls, history, execution time, and tool-output size without prescribing a rigid workflow.

Evidence uses stable internal source references. The model emits citation markers, and a backend citation projection converts known markers into document citation annotations. The renderer never invents a citation for an unknown marker.

## 9. API and contract architecture

The API follows a contract-first direction:

- Resource paths use plural nouns and stable domain identifiers.
- JSON uses **snake_case** and concrete request/response schemas.
- Caller identity, workspace, roles, and permissions never come from request bodies.
- Retry-sensitive writes use idempotency keys where required.
- Normal errors use a stable envelope with code, message, request ID, and details.
- Deletion is a public resource operation backed by internal tombstoning.
- OpenAPI documents bearer security and operation-level permission metadata.

The HTTP boundary maps internal storage states to public resource states. Infrastructure concepts such as advisory lock keys, storage keys, provider IDs, and Qdrant point IDs remain private.

## 10. Runtime and deployment topology

The local and deployable runtime consists of:

- FastAPI API process.
- Ingestion worker process (`python -m bomesh.services.ingestion.worker`), its own container scaled independently.
- PostgreSQL database.
- Qdrant vector/search service.
- S3-compatible object storage; RustFS is used locally and on a single server.
- Gotenberg, which converts office and web documents to PDF for previews.
- External model providers and enterprise connector APIs.
- Docker sandbox containers for the agent's file work, one per conversation.
- Next.js web application.

Local development may supervise the API and worker together for convenience. Production keeps them independently deployable. No public API contract depends on the local supervision model.

Configuration is parsed at the composition boundary and injected as typed settings. Model names and credentials are environment-controlled. Provider failures do not trigger an implicit model substitution.

## 11. Reliability and observability

| Concern | Mechanism |
| --- | --- |
| Database atomicity | One transaction scope per bounded database operation |
| Concurrent processing | Per-Document advisory locking and run-level selection serialization |
| Run recovery | Session-level advisory lock per run: a dead worker's lock is freed, the next worker fails its interrupted tasks as `interrupted` and resumes the rest; a graceful shutdown requeues them |
| Retry safety | Deterministic identities, each queued Document planned into one batch, and completed-item skipping |
| Search recovery | Qdrant projection can be rebuilt from stored originals through new runs |
| Data safety | Originals remain authoritative; preview/index failures do not mutate them |
| Dependency health | The health endpoint reports required services without exposing secrets |
| Agent tracing | Optional Langfuse integration with deployment-controlled retention/access |
| Client streaming | Monotonic OpenResponses event sequencing over SSE |

## 12. Important boundaries and trade-offs

### Intentional boundaries

- Knowledge inventory and ingestion execution are separate capabilities.
- Connector implementation does not leak into retrieval or agent contracts.
- Qdrant filtering reduces exposure before ranking; PostgreSQL authorization remains the policy authority.
- The ingestion worker executes durably but does not own business state; PostgreSQL does.
- Provider-specific model behavior is limited to transport or capability adapters.
- UI permissions improve usability but never replace API enforcement.

### Current technical limits

- Managed knowledge sources are uploaded files, Confluence, and Google Drive.
- Images are conversation attachments, not indexed knowledge Documents.
- Preview generation is derived and bounded; original content remains the fallback authority.
- The platform is in active development, so contracts may evolve while tenant isolation, authorization, lineage, and citation invariants must remain stable.

## 13. Key architectural concepts

| Concept | Meaning in BoMesh |
| --- | --- |
| Workspace / tenant | Organizational isolation and authorization boundary |
| Collection | Knowledge container and primary resource ACL boundary |
| Document | Canonical knowledge resource backed by stored original content |
| Projection | Rebuildable derived data, such as a Qdrant index or preview |
| Evidence | Authorized source content prepared for model reasoning |
| Citation | Verifiable mapping from an answer to a Document passage |
| Contextual chunk | Original chunk text plus structural or semantic retrieval context |
| Hybrid retrieval | Dense vector and BM25 retrieval combined through fusion and reranking |
| Ingestion Run | Explicit processing unit over a snapshot of Documents |
| Tombstone | Lifecycle deletion that preserves identity, lineage, and audit history |
| Composition root | Central assembly of typed configuration, infrastructure clients, and services |

## 14. Design authority

This overview is intentionally concise. The implementation source of truth remains the repository's detailed design set:

- API and OpenAPI contract.
- Authentication and session contract.
- Database architecture and canonical DBML.
- Document/content lifecycle contract.
- Conversation, retrieval, agent, and citation flow.
- Connector, indexing, ingestion worker, deployment, and operations architecture.

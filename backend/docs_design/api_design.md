# BoMesh API — resource-oriented design

Status: canonical API design (base path `/api/v1`). This
document fixes the resource model, method set and rules; `openapi.yaml` is
the machine-readable contract with every field, error reason and
`x-permission`, and wins on those details. The Item domain (collections,
documents, shortcuts, contributions, revisions) is decided in `item_model.md`;
the schema is `design.dbml`.

Implementation status: the backend serves this contract and the web client
(`apps/web`) uses it. UX surfaces the contract does not cover yet are listed
in section 9.

Source of truth for the design rules: Google API Improvement Proposals
([AIP-190 naming](https://google.aip.dev/190) and the AIPs it references).
Product scope: the UX in `apps/ux_preview` (Home, Knowledge Hub, document
lifecycle, Spaces, Work, Requests, Manage, Platform console).

## 1. Rules (AIP digest)

| Rule | AIP |
| --- | --- |
| The API is a resource hierarchy. Every resource has a `name` field holding its resource name (`workspaces/{workspace}/items/{item}`); names alternate collection identifiers and IDs; IDs are strings. References to other resources are resource-name strings, never embedded objects or bare IDs. | [121](https://google.aip.dev/121), [122](https://google.aip.dev/122) |
| Collection identifiers are plural, `camelCase` American English (`items`, `savedSearches`). A collection identifier appears at most once in a name. | 122, 190 |
| Five standard methods only: `Get` (GET), `List` (GET), `Create` (POST to the collection), `Update` (PATCH with `updateMask`), `Delete` (DELETE). No `PUT`. Every non-singleton resource has `List`. | [131](https://google.aip.dev/131)–[135](https://google.aip.dev/135) |
| Anything else is a custom method `POST {name}:verb` (side effects) or `GET {name}:verb` (read-only); verb is `camelCase`, no prepositions, never a standard verb (`get`, `list`, `create`, `update`, `delete`). Collection-level: `POST {parent}/collection:verb`. Stateless: `POST /v1/collection:verb`. | [136](https://google.aip.dev/136) |
| `state` is output only. Lifecycle changes are state-transition custom methods (`:publish`, `:approve`); an illegal transition is `FAILED_PRECONDITION` (400). State enum values are `UPPER_SNAKE`; prefer `ACTIVE`, past participles for resting states (`SUSPENDED`), present participles for transient ones (`RUNNING`). | [216](https://google.aip.dev/216), [126](https://google.aip.dev/126) |
| `Update` has no side effects. Side effects belong to custom methods. | 134 |
| Soft delete: `Delete` marks deleted and returns the resource with `deleteTime`/`purgeTime`; `POST {name}:undelete` restores (`ALREADY_EXISTS` 409 if not deleted); `List` hides deleted unless `showDeleted=true`; `Get` still returns them. | [164](https://google.aip.dev/164) |
| Singletons (`{parent}/settings`) have `Get`/`Update`, never `Create`/`Delete`. | [156](https://google.aip.dev/156) |
| Revisions are a `revisions` sub-collection; each revision holds a `snapshot`; `POST {revision}:rollback`. | [162](https://google.aip.dev/162) |
| `-` reads across parents in `List` (`workspaces/-/ingestionRuns/-/tasks`); responses use canonical names. | [159](https://google.aip.dev/159) |
| Pagination `pageSize` (default 50, max 1000, coerced) / `pageToken` → `nextPageToken`; optional `totalSize`. Filtering `filter` ([AIP-160](https://google.aip.dev/160) syntax): on a string field a value containing `*` (quoted or not) is a case-insensitive wildcard (`displayName = "*term*"` matches a substring; `!=` negates it and, like every `!=`, also matches an unset field; `%` and `_` are literal); `field:*` tests presence (a scalar is set; a repeated field has a value, where the method lists it, e.g. ListItems `NOT document.concepts:*`). Ordering `orderBy` (`"updateTime desc"`). | 132, [158](https://google.aip.dev/158), 160 |
| Partial responses: `view` enum (`BASIC`, `FULL`) where a resource has expensive parts. | [157](https://google.aip.dev/157) |
| Create may take a user-chosen ID (`?{resource}Id=`), `validateOnly`, and `requestId` (UUID; retrying with the same id returns the first result) for idempotency. | [133](https://google.aip.dev/133), [155](https://google.aip.dev/155), [163](https://google.aip.dev/163) |
| Optimistic concurrency: resources edited by several people carry `etag`; a stale `etag` on Update/Delete/transition is `ABORTED` (409). | [154](https://google.aip.dev/154) |
| Long work returns a `google.longrunning.Operation` (`operations/{operation}`), polled with `GET /v1/operations/{operation}`. Domain jobs that users browse as history (`ingestionRuns`, `syncs`) are resources with a `state` instead. | [151](https://google.aip.dev/151) |
| JSON uses the proto3 JSON mapping: `lowerCamelCase` field and query names, enums as strings, timestamps RFC 3339 (`createTime`), durations as `"3600s"`, `int64` as strings. Times end in `Time`, durations in `Duration`, sizes carry units (`sizeBytes`), URIs end in `Uri`, booleans have no `is` prefix, language is `languageCode` (BCP-47). | [140](https://google.aip.dev/140), [141](https://google.aip.dev/141), [142](https://google.aip.dev/142), [143](https://google.aip.dev/143) |
| Standard fields: `name`, `uid`, `displayName`, `createTime`, `updateTime`, `deleteTime`, `purgeTime`, `etag`, `state`. | [148](https://google.aip.dev/148) |
| Errors are `google.rpc.Status` in the HTTP envelope `{"error": {code, message, status, details}}`; every error carries `ErrorInfo {reason, domain: "bomesh.app", metadata}`. | [193](https://google.aip.dev/193) |
| Authorization is checked before existence: no permission → `PERMISSION_DENIED` 403 ("… denied on resource '…' (or it might not exist)"), whether or not the resource exists; `NOT_FOUND` 404 only when the caller may read the parent. | [211](https://google.aip.dev/211), 193 |
| Resource ID aliases: `users/me`, `workspaces/{workspace}/members/me`, `sessions/current`. Responses always carry canonical names. | 122 |

HTTP shape: base path `/api/v1`; a method path is `/api/v1/{name}` or
`/api/v1/{parent}/{collection}`. In OpenAPI each name segment is a path
parameter named after the resource (`/api/v1/workspaces/{workspace}/items/{item}:publish`).

Status code map: `INVALID_ARGUMENT`, `FAILED_PRECONDITION`, `OUT_OF_RANGE` →
400; `UNAUTHENTICATED` → 401; `PERMISSION_DENIED` → 403; `NOT_FOUND` → 404;
`ALREADY_EXISTS`, `ABORTED` → 409; `RESOURCE_EXHAUSTED` → 429; `INTERNAL` →
500; `UNAVAILABLE` → 503.

One error per rule, across the API:

| Situation | Error | `ErrorInfo.reason` |
| --- | --- | --- |
| Granting a role the caller does not hold on that resource (members, roles, IAM policies, approving requests) | `PERMISSION_DENIED` | `ROLE_ESCALATION` |
| A forbidden change to yourself (own role, suspension, removal) | `FAILED_PRECONDITION` | `SELF_MODIFICATION` |
| Removing the last workspace admin / space lead | `FAILED_PRECONDITION` | `LAST_ADMIN` / `LAST_SPACE_LEAD` |
| A referenced resource (body field, filter, attachment, scope) the caller cannot read | `PERMISSION_DENIED` (never a precondition error that would reveal existence) | — |
| Illegal state transition | `FAILED_PRECONDITION` | resource-specific: `INVALID_WORKSPACE_STATE` (workspace lifecycle), `INGESTION_ALREADY_PAUSED` / `INGESTION_NOT_PAUSED`, `MEMBER_NOT_ACTIVE` / `MEMBER_NOT_SUSPENDED`, `ROLE_DELETED` (update/delete of a deleted custom role), `KNOWLEDGE_GAP_NOT_OPEN` / `KNOWLEDGE_GAP_ALREADY_OPEN` (`:dismiss` / `:reopen`), `CONVERSATION_DELETED` (update, `:converse` or feedback of a deleted conversation), `TURN_RUNNING` (`:converse` while the last question is being answered) / `TURN_NOT_RUNNING` (`:watch`) |
| Operating inside a workspace that is not `ACTIVE` (§4) | `FAILED_PRECONDITION` | `WORKSPACE_CREATING` / `WORKSPACE_SUSPENDED` / `WORKSPACE_ARCHIVED` (writes) |
| Adding a non-member user to a group (CreateMembership) or a policy binding | `FAILED_PRECONDITION` | `NOT_WORKSPACE_MEMBER` |
| Stale `etag` | `ABORTED` | `ETAG_MISMATCH` |
| Module switched off | `FAILED_PRECONDITION` | `MODULE_DISABLED` |

People are referenced by member name (`workspaces/{workspace}/members/{member}`)
everywhere inside a workspace; `users/{user}` appears only on account-level
fields (`Member.user`, `Session.user`, audit actors). Every method that
returns an `Operation` declares its result and metadata types in
`x-operation-info`. Every non-public method names its IAM permission in
`x-permission`; account-self methods (sessions, preferences, operations
polling) use `x-permission: none` with an `x-authorization` rule.

Content never crosses a permission boundary through a derived surface:
lists, counts, facets, Home, shared conversations, materials, artifacts and
audit events are computed for the caller. Platform callers (`platformAdmin`,
`platformOperator`) read cross-workspace data (`workspaces/-/…`) as metadata
only: no document names, titles, selectors, audit descriptions or targets.

Authorization model: Google-IAM style. A permission is
`{collection}.{method}` (`items.publish`, `items.setIamPolicy`);
a role is a set of permissions; roles are granted by IAM policies on
`workspaces`, COLLECTION `items` and `spaces`
(`:getIamPolicy`, `:setIamPolicy`, `:testIamPermissions`). Policies are
inherited downward (workspace → collection → nested collection until
`inheritAccess = false` → document; workspace → space).
Principals: `user:{userId}`, `group:{groupId}` (the Group resource ID, never its UUID), `workspaceMembers` (every
active member of the workspace). Each method states its permission in
`x-permission`.

`bomesh/iam/catalog.py` is the authoritative list of permissions (one per
`x-permission` value, with the scopes where a grant confers it) and of the
predefined roles; `tests/v1/iam` keeps it in step with `openapi.yaml`. A grant
at a scope confers only the role's permissions valid there; a workspace grant
also reaches every collection and space. Owner and self rules in
`x-authorization` still narrow what a holder may touch.

| Predefined role (`roles/…`) | Scope | Holds |
| --- | --- | --- |
| `workspaceAdmin` | workspace | Every permission grantable on a workspace (knowledge, taxonomy, sources, settings, people, audit) |
| `workspaceMember` | workspace | Workspace, settings and assistant reads; members, groups, roles; `items.list`/`.search`/`.testIamPermissions` (reading itself comes from collection grants); contributions; concept schemes and concepts (read); own library, conversations and artifacts; shares (`shares.*`: what a share may target is checked on the target); connector catalog; see/join/leave spaces, request types; create, list and withdraw own requests |
| `collectionViewer` | collection | `items.get`/`.list`/`.search`/`.testIamPermissions`, `itemShortcuts.get`/`.list`, `tasks.get`/`.list` |
| `collectionEditor` | collection | viewer + `items.create`/`.update`/`.move`/`.publish`/`.verify`, `itemShortcuts.create`/`.delete`, `ingestionRuns.create` |
| `collectionOwner` | collection | editor + `items.delete`/`.undelete`/`.getIamPolicy`/`.setIamPolicy`, `contributions.review`, request deciding (`COLLECTION_ACCESS`) |
| `spaceMember` | space | Read the space, its members, announcements, events, materials, request types; leave |
| `spaceStaff` | space | member + post announcements, events, materials; decide and answer the space's requests |
| `spaceLead` | space | staff + update/delete the space, its IAM policy, members and request types |
| `platformOperator` | platform | Accounts and workspaces (read), usage, pause/resume ingestion, ingestion runs/tasks (metadata), retry runs, audit metadata, connectors and ingestion policy (read), taxonomy templates (read), components, incidents |
| `platformAdmin` | platform | operator + account and workspace lifecycle (create, suspend, activate, archive), connector and ingestion-policy changes, taxonomy templates (create, edit, publish), deciding `CONNECTOR` requests; never workspace content |

Every ACTIVE member holds the `workspaceMember` permissions whatever roles they
are granted; roles are additive. A custom role, held instead of or beside
`workspaceMember`, therefore only adds to what a member can do and never takes
the workspace itself away; deleting it leaves its holders plain members.
Suspended members hold nothing.

Custom roles live at `workspaces/{workspace}/roles/{role}`.

**Performance observability.** Every response carries
`Server-Timing: app;dur=<ms>, db;dur=<ms>` (time to response start and the
request's cumulative PostgreSQL statement time; never counts, names or
statement text, so it reveals nothing beyond the response time). SearchItems
adds the fixed stage durations `visibility`, `embedding`, `index` (text
searches), `page`, `projection` and `facets`. Browser
origins listed in `BOMESH_WEB_ORIGINS` receive `Timing-Allow-Origin` (echoed
origin, `Vary: Origin`), so Resource Timing phases and `serverTiming` of API
calls are readable from the web client; the same list is the CORS allowlist.
Unset means any origin (local development): identity is only the bearer
token, so no ambient credential is exposed.

## 2. Interfaces and resource tree

Interfaces (OpenAPI tags) are `UpperCamelCase` nouns (AIP-190). The tree
lists every resource; `◇` marks a singleton.

```text
Identity
  users/{user}                                   alias users/me
    ◇ users/{user}/preferences
  sessions/{session}                             alias sessions/current

Workspaces
  workspaces/{workspace}
    ◇ workspaces/{workspace}/settings
    ◇ workspaces/{workspace}/assistant
    ◇ workspaces/{workspace}/overview
    ◇ workspaces/{workspace}/aiQuota
    workspaces/{workspace}/members/{member}      alias members/me (member ID = user ID)
      ◇ …/members/{member}/home
      ◇ …/members/{member}/aiQuota
      …/members/{member}/savedItems/{savedItem}
      …/members/{member}/recentItems/{recentItem}
      …/members/{member}/savedSearches/{savedSearch}
      …/members/{member}/notifications/{notification}
    workspaces/{workspace}/groups/{group}
      …/groups/{group}/memberships/{membership}
    workspaces/{workspace}/roles/{role}          (custom roles)
    workspaces/{workspace}/auditEvents/{auditEvent}
    workspaces/{workspace}/knowledgeGaps/{knowledgeGap}
    workspaces/{workspace}/shares/{share}        (share and invite URLs; shares:resolve, shares:accept)
  roles/{role}                                   (predefined, read-only)
  permissions/{permission}                       (catalog, read-only)

Knowledge
  workspaces/{workspace}/items/{item}            (COLLECTION or DOCUMENT)
    ◇ …/items/{item}/preview                     (documents; singleton: how to show the file)
    ◇ …/items/{item}/content                     (documents; singleton: the Structured Document as blocks)
    …/items/{item}/revisions/{revision}
    …/items/{item}/shortcuts/{shortcut}          (collections: shortcuts to documents; shortcut ID = document ID)
  workspaces/{workspace}/contributions/{contribution}
  workspaces/{workspace}/conceptSchemes/{conceptScheme}
    …/conceptSchemes/{conceptScheme}/concepts/{concept}   (concept ID = notation)
    …/conceptSchemes/{conceptScheme}/groups/{group}
    …/conceptSchemes/{conceptScheme}/versions/{version}   (published, read-only)
  workspaces/{workspace}/conceptRules/{conceptRule}
  workspaces/{workspace}/conceptProposals/{conceptProposal}
  workspaces/{workspace}/sharedLabels             (list only)
  conceptSchemes/{conceptScheme}                 (platform templates; same children)

Ingestion
  connectors/{connector}                         (platform catalog)
  workspaces/{workspace}/connections/{connection}
  workspaces/{workspace}/sources/{source}
    …/sources/{source}/syncs/{sync}
  workspaces/{workspace}/ingestionRuns/{ingestionRun}
    …/ingestionRuns/{ingestionRun}/tasks/{task}
  ingestionPolicies/{ingestionPolicy}            (platform; `default`)

Assistant
  workspaces/{workspace}/conversations/{conversation}
    …/conversations/{conversation}/messages/{message}
  workspaces/{workspace}/artifacts/{artifact}
    …/artifacts/{artifact}/revisions/{revision}
  workspaces/{workspace}/artifactTemplates/{artifactTemplate}   (read-only; DRAFT and QUIZ templates)
  samples/{sample}                               (read-only, public; finished examples shipped with BoMesh)

Collaboration (modules: answer FAILED_PRECONDITION reason MODULE_DISABLED when off)
  workspaces/{workspace}/spaces/{space}
    …/spaces/{space}/members/{member}
    …/spaces/{space}/materials/{material}
    …/spaces/{space}/announcements/{announcement}
    …/spaces/{space}/events/{event}
    …/spaces/{space}/requestTypes/{requestType}
  workspaces/{workspace}/requests/{request}
    …/requests/{request}/messages/{message}

Operations
  operations/{operation}
  components/{component}                         (service and AI-model health)
  incidents/{incident}
  aiProviders/{aiProvider}                       (read-only; spend and limits from the provider's own API)
  auditEvents/{auditEvent}                       (platform-level events)
```

Design decisions:

- **The workspace is the tenant parent and is explicit in every name.** The
  session no longer carries an "active workspace"; the client remembers the
  last one in `users/{user}/preferences`. Multi-workspace clients and caches
  need no hidden state.
- **One Item identity for collections and documents** (`item_model.md`).
  `items` mirrors the canonical `items` table: `itemKind` selects the
  `collection` or `document` facet and the output `itemType` classifies the
  Item within its kind (collection type or document file class). Names are flat under the workspace and
  `parentItem` is a field, like Drive files: moves and contribution approval
  never rename an Item, its citations or its references. A root collection is
  what the UX calls a knowledge base. Access is inherited from collections.
- **One concept, one resource.** Contribution review is `contributions`;
  every other ask-and-decide flow (collection access, joining a space,
  connector demand, office service requests, questions to a space) is
  `requests` with a `kind`. A Space shows Items only through its
  `materials`; "Featured on Home" is computed (popular readable documents);
  "Work" outputs are `artifacts` with a `kind`; sign-ins are `auditEvents` of
  category `SIGN_IN`; AI capabilities are `components` of kind `AI_MODEL`.
- **Read models are output-only singletons** (`members/{member}/home`,
  `workspaces/{workspace}/overview`) or read-only custom methods
  (`:summarize`), never mutable resources.

## 3. Identity

**User** `users/{user}` — an account. Fields: `name`, `email`, `username`,
`displayName`, `state` (`ACTIVE`, `SUSPENDED`), `platformRole` (`NONE`,
`OPERATOR`, `ADMIN`), `lastActiveTime`, `createTime`, `updateTime`.

| Method | HTTP | Permission / auth |
| --- | --- | --- |
| CreateUser | `POST /users` | public (sign-up); `validateOnly` checks the email |
| GetUser | `GET /users/{user}` | self, or `users.get` (platform) |
| ListUsers | `GET /users` | `users.list` (platform); filter `name` (batch: `name = "users/a" OR name = "users/b"`), `displayName`, `state`, `platformRole`, `email` |
| UpdateUser | `PATCH /users/{user}` | self (`displayName`, `username`); `users.update` (platform) for `platformRole`; nobody changes their own `platformRole` |
| SuspendUser / ActivateUser | `POST /users/{user}:suspend` / `:activate` | `users.suspend` / `users.activate` (platform); never self |
| LookupUser | `GET /users:lookup?email=` | `members.create` in some workspace; exact email only; returns `name`, `email`, `displayName`, `state` |
| SendPasswordReset | `POST /users:sendPasswordReset` | public; same response whether or not the email exists |
| ResetPassword | `POST /users:resetPassword` | public; `{resetToken, newPassword}`; ends every session of the account |

**UserPreferences** ◇ `users/{user}/preferences` — `languageCode`,
`showWorkSteps`, `appearance {mode, theme, accentColor, backgroundTint,
cornerRadius, font}`, `emailNotifications {sourceFailures, accessRequests,
contributionUpdates, reviewQueue, requestUpdates, citedDocumentChanges,
weeklySummary}`, `lastWorkspace`. Get/Update, self only.

**Session** `sessions/{session}` — `name`, `user`, `authenticationMethod`
(`PASSWORD`, `GOOGLE`), `accessToken` (input-less, returned once on create),
`expireTime`, `createTime`, `lastSeenTime`, `state` (`ACTIVE`, `ENDED`).

| Method | HTTP | Auth |
| --- | --- | --- |
| CreateSession | `POST /sessions` | public; body `credential` = `{password: {email\|username, password}}` or `{google: {idToken}}` |
| GetSession | `GET /sessions/{session}` | own (`sessions/current`) |
| ListSessions | `GET /sessions` | own sessions |
| DeleteSession | `DELETE /sessions/{session}` → the Session in state `ENDED` (sign out) | own |

## 4. Workspaces, people, governance

**Workspace** `workspaces/{workspace}` — system ID. `displayName`, `code`
(unique web address, set on create and immutable — it is the workspace's
object-storage prefix — `^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$`),
`template` (`ENTERPRISE`, `CAMPUS`), `demo`, `visibility` (`PRIVATE`,
`PUBLIC`; default `PRIVATE`), `state` (`CREATING`, `ACTIVE`,
`SUSPENDED`, `ARCHIVED`), `ingestionState` (`ACTIVE`, `PAUSED`),
`memberCount`, output-only `logoUri` (the signed logo URI from
`branding.logo`, so the directory and visitors see it without reading the settings), `etag`, times. State rules for every method inside a
workspace: `CREATING` → `FAILED_PRECONDITION` reason `WORKSPACE_CREATING`;
`SUSPENDED` → reason `WORKSPACE_SUSPENDED`; `ARCHIVED` is read-only (writes →
reason `WORKSPACE_ARCHIVED`). Get, Suspend, Activate and Archive of the
workspace itself are exempt.

A `PUBLIC` workspace lets any signed-in user join by themselves: `:join`
makes them an active Member with `roles/workspaceMember`, the same membership
an admin creates (`auth_contract.md`). Public workspaces form a directory
ordered by `memberCount` descending, then `displayName`; its first entry is
the default workspace a client without membership opens. A non-member — signed out or signed in — is a
*visitor* of an active public workspace and sees what a new member sees, with
personal pages empty: GetWorkspace, the directory,
ListItems/SearchItems without `query` over what the `all_members` principal
reads in the Browse scope, the assistant's welcome message, every-role
starters and modes with ListArtifactTemplates (their quick starts), the settings' `modules` and `branding`, the published taxonomy
(ListConceptSchemes, GetConceptScheme, ListConcepts, GetConcept: published
schemes and concepts, catalog fields), the spaces directory and its request
types (catalog fields), and `roles/workspaceMember`; every action and every
other method needs membership (`auth_contract.md` "Visitor preview"). Making a
workspace private stops new joins and the visitor preview and keeps every
existing member.

Implementation status: visitor throttling (`429`) is not implemented, and
ListSpaces/ListRequestTypes are deliberately not served to visitors while
Community is unfinished (visitors do not see Spaces).

| Method | HTTP | Permission |
| --- | --- | --- |
| CreateWorkspace | `POST /workspaces` (body: the Workspace, with input-only `initialAdminEmail`; `requestId`) → Operation (`CREATING` → `ACTIVE`) | `workspaces.create` (platform) |
| GetWorkspace / ListWorkspaces | `GET /workspaces/{workspace}` / `GET /workspaces` (filter `state`, `template`, `code`, `displayName`, `visibility`, `membership`; `orderBy` `memberCount`, `displayName`; `filter=visibility = PUBLIC`: the directory of active public workspaces, to anyone, signed in or not, in directory order unless `orderBy` is given; `filter=membership = ACTIVE` (top-level conjunct only): the caller's own active memberships, platform callers included — the member app's workspace list, switcher and chooser) | member, or a visitor of an active public workspace (no token needed); platform sees all (`workspaces.list`) unless it asks for `membership = ACTIVE` |
| UpdateWorkspace | `PATCH /workspaces/{workspace}` (`displayName`, `visibility`; `code` is immutable → `INVALID_ARGUMENT`) | `workspaces.update` |
| JoinWorkspace | `POST …:join` → the caller's Member (`roles/workspaceMember`); not `PUBLIC` and `ACTIVE` → `NOT_FOUND`; already a member → `ALREADY_EXISTS`; suspended member → `FAILED_PRECONDITION` reason `MEMBER_SUSPENDED`; a member who left or was removed is reactivated | none (self) |
| LeaveWorkspace | `POST …:leave` → ends the caller's membership like DeleteMember; last admin → `FAILED_PRECONDITION` reason `LAST_ADMIN` | none (self, active members) |
| ArchiveWorkspace | `POST …:archive` `{confirmationCode}` (must equal `code`) | `workspaces.archive` |
| SuspendWorkspace / ActivateWorkspace | `POST …:suspend` / `:activate` (also unarchives) | `workspaces.suspend` / `.activate` (platform) |
| PauseWorkspaceIngestion / ResumeWorkspaceIngestion | `POST …:pauseIngestion` / `:resumeIngestion` | `workspaces.pauseIngestion` (platform) |
| GetIamPolicy / SetIamPolicy / TestIamPermissions | `POST …:getIamPolicy` / `:setIamPolicy` / `:testIamPermissions` | `workspaces.getIamPolicy` / `.setIamPolicy` / any member |
| AnalyzeWorkspaceIamPolicy | `GET …:analyzeIamPolicy?principal=` → effective roles of a principal on every knowledge base and space, paged (`pageSize`/`pageToken`: the workspace, then boundaries, then spaces, oldest first) | `workspaces.getIamPolicy` |
| CountWorkspaceResources | `POST …:countResources` `{queries[] {collection, filter}}` (at most 100; `collection`: `ITEMS`, `CONTRIBUTIONS`, `REQUESTS`, `SOURCES`, `CONNECTIONS`, `NOTIFICATIONS`) → `{counts[] {totalSize \| error}}` in order: the `totalSize` each List method would answer for that filter, without reading a page; a refused query carries its `error` and the others still answer. Read-only | `workspaces.get`; each query the collection's `.list` |
| SummarizeWorkspaceUsage | `GET /workspaces:summarizeUsage?window=` (per-workspace questions, active people, documents processed) | `workspaces.summarizeUsage` (platform) |
| ExportWorkspaceUsage | `POST /workspaces:exportUsage` → Operation with `downloadUri` (CSV) | same |

**AI quota** ◇ `…/aiQuota` and ◇ `…/members/{member}/aiQuota` — AI use this
calendar month (UTC) and its limits, in tokens as the providers report them
(`database_architecture.md` "AI usage and quotas").

| Method | HTTP | Permission |
| --- | --- | --- |
| GetWorkspaceAiQuota / UpdateWorkspaceAiQuota | `GET` / `PATCH …/aiQuota` — `monthlyTokenLimit` (the platform's to set), `memberMonthlyTokenLimit`, `usedTokenCount`, `state`, `resetTime`, use by day, purpose and model | `workspaces.getAiQuota` (workspace admins) / `.updateAiQuota` (workspace admins; platform admins, who read use through SummarizeAiUsage) |
| GetMemberAiQuota / UpdateMemberAiQuota | `GET` / `PATCH …/members/{member}/aiQuota` — `monthlyTokenLimit` (own limit; 0 stops AI use), `effectiveMonthlyTokenLimit`, `usedTokenCount`, `usedPercent`, `state`, `limitScope` | self or `workspaces.getAiQuota` / `members.updateAiQuota` |
| BrowseMemberAiQuotas | `GET …/members:listAiQuotas` — members, most used first | `workspaces.getAiQuota` |
| SummarizeAiUsage | `GET /workspaces:summarizeAiUsage` — every workspace, by day, model and purpose | `workspaces.summarizeAiUsage` (platform) |

At a limit (`state` `LIMIT_REACHED`) ConverseConversation, CreateArtifact,
ReviseArtifact, SuggestArtifactEdit and CopySample with a run answer `RESOURCE_EXHAUSTED` (429) reason
`AI_LIMIT_REACHED`, metadata `limitScope` (`MEMBER`, `WORKSPACE`) and
`resetTime`; everything already made stays readable. A provider that refuses for
its own limit or key answers `UNAVAILABLE` reason `AI_PROVIDER_LIMIT_REACHED`, so
the reader is told it is not their quota.

**WorkspaceSettings** ◇ `…/settings` — `modules {spaces, work, requests}`,
`branding {accentColor, mapBackground, logo}`,
`spaceTypes [{key, displayName, icon, enabled}]`, `workflows [{key, enabled}]`
(`EVIDENCE_REVIEW`, `DRAFT`, `STUDY_GUIDE`, `QUIZ`), `defaultPublishingPolicy` (`AUTO_PUBLISH`, `REVIEW_FIRST`;
default for new sources), `reverificationDuration`, `etag`. Get (members) /
Update (`workspaces.updateSettings`).
Turning a module off keeps its data.

`branding.mapBackground` is the image behind the knowledge map on Home, the
same for every member: output-only `imageUri` (signed, short-lived),
`fileName`, `widthPixels`, `heightPixels`, `updateTime`, `updater` (member
name), and `strength` (0–100, default 25). The image is an object in document
storage referenced from `tenants.settings`; it is set with
**UploadMapBackground** `POST …/settings:uploadMapBackground` (multipart, one
`file`: JPEG, PNG or WebP ≤ 10 MB, else `INVALID_ARGUMENT`; clients rasterize
SVG and scale to ≤ 1920 px wide first; `workspaces.updateSettings`) → the
WorkspaceSettings. The replaced image is deleted after the change commits.
Update with `updateMask=branding.mapBackground` and no value removes it (and
deletes the image); `branding.mapBackground.strength` changes only the
strength. Both write an audit entry.

`branding.logo` is the workspace's square mark, shown instead of its initial
in the sidebar switcher, the workspace chooser and the visitor preview: output-only
`uri` (signed, short-lived), `fileName`, `updateTime`. Like the map background
it is an object in document storage referenced from `tenants.settings` (JSON,
no column: one optional image per workspace that nothing filters or joins on),
set with **UploadWorkspaceLogo** `POST …/settings:uploadLogo` (multipart, one
`file`: PNG, JPEG or WebP ≤ 1 MB and ≤ 36 megapixels, else `INVALID_ARGUMENT`;
SVG is refused because it can carry script; `workspaces.updateSettings`) → the
WorkspaceSettings. The server stores a normalized PNG, not the upload: transparent
margins trimmed, centred on a square (transparent, or the image's corner colour
when it is opaque) and scaled down to ≤ 256 × 256 px, so a logo of any shape
shows whole and sharp in the 24–48 px mark. The replaced image is deleted after the change commits;
Update with `updateMask=branding.logo` and no value removes it (and deletes the
image). Both write an audit entry.

**Assistant** ◇ `…/assistant` — `instructions` (≤ 2000), `answerLength`
(`CONCISE`, `BALANCED`, `DETAILED`), `capabilities {webSearch, fileWork,
charts}`, `welcomeMessage` (unset until the workspace writes one: the
client then greets in the reader's language), `starterPrompts [{title, prompt, roles[]}]` (≤ 3
per role), `modes[] {key, title, description, placeholder, templateKind?,
examples[]?}` (output: the assistant modes the workspace offers now, Ask first —
every module a mode requires is on and its templates' workflow is on;
`examples {title, prompt, icon, tone}` are the example questions of a mode
without templates; conversation_loop.md "Assistant modes"), `etag`. Get
(members; a visitor of a public workspace gets only `welcomeMessage`, the
every-role starters and `modes`) /
Update (`workspaces.updateAssistant`).

**WorkspaceContext** ◇ `…/context` — output only: the workspace as its caller
opens it. `workspace`, `member` (the caller's; absent for a visitor),
`settings` and `assistant`, each exactly as its own Get returns it (reduced
for a visitor), `permissions[]` (every permission held on the workspace; a
visitor's are those of `roles/workspaceMember`), `hasSpaces` (module on and a
space the caller can see) and `hasRequests` (module on, and such a space has a
request type or the caller sent a request). Get for members and visitors. It
owns no state: a change goes through the part's own Update.

**WorkspaceOverview** ◇ `…/overview` — output only; Get with `timeZone`,
`window` (`P1D`, `P7D`, `P30D`). Attention items (`kind`: `CONTRIBUTIONS_WAITING`,
`PUBLISH_FAILED`, `REVERIFICATION_DUE`, `SOURCE_FAILING`,
`CONNECTION_EXPIRED`, `ACCESS_REQUESTS`, `DOCUMENTS_WAITING_TO_PUBLISH`, with
`count` and `target` resource), KPIs, daily usage series. Permission
`workspaces.getOverview`.

**Member** `…/members/{member}` — `user`, `displayName`, `email`, `state`
(`ACTIVE`, `SUSPENDED`), `roles[]` (output, from IAM), `groups[]` (output),
`joinTime`, `lastActiveTime`, `affiliation` (`{units[], programs[], cohort,
source (DIRECTORY, ADMIN)}`; personal data used only to rank search and
retrieval, shown only on the caller's own membership or to `members.update`
holders; members never set it themselves; `auth_contract.md`).

| Method | HTTP | Permission |
| --- | --- | --- |
| CreateMember | `POST …/members` `{user}` + `roles[]` (granted in the same call) | `members.create`; cannot grant beyond the caller's own roles |
| GetMember / ListMembers | `GET` | `members.get` / `members.list` (filter `state`, `roles`, `groups`, `name`, `displayName` (user name, else email), `email`; a `name` filter batch-reads members, missing ones simply absent; `totalSize`) |
| UpdateMember | `PATCH` `affiliation` (`{units[], programs[], cohort}`: org-unit and program concepts of the workspace's authority schemes, entry year; `source` becomes ADMIN) | `members.update` |
| ImportMemberAffiliations | `POST …/members:importAffiliations {rows[] {email, program, unit, cohort}, validateOnly}` — the registrar list (`source` DIRECTORY); atomic, a bad row → INVALID_ARGUMENT on `rows[i].…`; members an admin set are left untouched (`skippedMembers`) → `{members[], skippedMembers[]}` | `members.update` |
| DeleteMember | `DELETE` (ends membership and deletes the affiliation; account untouched) | `members.delete`; not self; not the last admin |
| SuspendMember / ActivateMember | `POST …:suspend` / `:activate` | `members.suspend`; not self; not the last admin |

Role changes are `workspaces/{workspace}:setIamPolicy` (read-modify-write with
`etag`).

**Share** `…/shares/{share}` — the one way to hand someone a URL to something
(`database_architecture.md` "Resource shares"). `kind` (`SHARE`, `INVITE`),
`target` (resource name: `workspaces/{workspace}` for a workspace invite,
`…/items/{item}`, `…/spaces/{space}`, `…/conversations/{conversation}`,
`…/artifacts/{artifact}`), `role` (INVITE: granted at the target), `audience`
(SHARE of an item or a space: `WORKSPACE` active members or `PEOPLE` =
`recipients[]` (members); SHARE of a conversation or an artifact: `PUBLIC` or
`INVITED` = `invitedEmails[]`; INVITE: `ANYONE` signed in), `expireTime`,
`maxUses` (INVITE), output `contentTime` (`PUBLIC`, `INVITED`), `useCount`,
`state` (`ACTIVE`, `EXPIRED`, `EXHAUSTED`, `REVOKED`), `uri` (web path
`/s/{share}` for a share of an item or a space; `/s/{token}` for a `PUBLIC` or
`INVITED` one, the token being its encrypted ID, both always; `/s/{token}` for
an invite, only in the CreateShare response: the token is stored hashed, so a
`requestId` replay returns the invite without it), `creator`, `createTime`,
`lastUseTime`.

A SHARE of an item or a space grants nothing: whoever opens it must be signed
in, in its audience and already able to read the target; otherwise the
landing page offers Request access. A SHARE of a conversation or an artifact is
a link to read its content outside the workspace, as it was when the link was
made or last refreshed: `PUBLIC` opens for anyone, signed in or not; `INVITED`
for accounts with an invited email address, members or not (no mail is sent:
the creator passes the link on). An INVITE grants its `role` at the target on
accept, creating the workspace membership first for a workspace invite.

| Method | HTTP | Permission / rule |
| --- | --- | --- |
| CreateShare | `POST …/shares` (`requestId`) | `shares.create`; SHARE of an item or a space: the caller can read the target; recipients must be active members (`NOT_WORKSPACE_MEMBER`); SHARE of a conversation or an artifact (QUIZ, DRAFT, STUDY_GUIDE): its owner, with an explicit `audience`; `NOTHING_TO_SHARE`, `SOURCES_RESTRICTED` (nothing may leave the workspace); INVITE: the target scope's `workspaces.setIamPolicy` / `spaces.setIamPolicy` / `items.setIamPolicy` (a live COLLECTION, never PERSONAL: `PERSONAL_COLLECTION`) and a role the caller could grant there (`ROLE_ESCALATION`) |
| GetShare / ListShares | `GET` / `GET` (filter `target`, `kind`, `state`, `creator`, `audience`) | `shares.get` / `shares.list`; the caller's own shares and every share of a target whose `setIamPolicy` the caller holds; others are absent |
| DeleteShare | `DELETE` → the Share, `REVOKED` (never undone; "reset link" = delete + create) | `shares.delete`; creator or holder of the target's `setIamPolicy` |
| UpdateShare | `PATCH …/shares/{share}` (`updateMask`: `audience`, `invitedEmails`, `expireTime`) | `shares.update`; a `PUBLIC` or `INVITED` share, its creator; `uri` and content stay |
| RefreshShare | `POST …/shares/{share}:refresh` | `shares.refresh`; same shares and caller; takes the target's current content, `uri` stays |
| ResolveShare | `POST /shares:resolve` `{token}` → `ShareResolution {share, kind, audience, target, targetDisplayName, workspaceDisplayName, role, canOpen, canAccept, reason}` | self; without a token `PUBLIC` shares only; unknown token → NOT_FOUND; names are returned only to someone who can open the target, except an invite's target and workspace names |
| ReadSharedContent | `POST /shares:read` `{token}` → `SharedContent {displayName, sharedBy, contentTime, own, conversation \| quiz \| document}` | the share itself: `PUBLIC` anyone, without a token too; `INVITED` its creator and the invited email addresses (`NOT_IN_AUDIENCE`) |
| ReadSharedFile | `POST /shares:readFile` `{token}` → `application/pdf` | as ReadSharedContent; documents only (`SOURCES_RESTRICTED` when withheld) |
| AcceptShare | `POST /shares:accept` `{token}` (INVITE) → the resolution, target now openable | self; FAILED_PRECONDITION `REVOKED` / `EXPIRED` / `EXHAUSTED`, `MEMBER_SUSPENDED` (a suspended member), `NOT_WORKSPACE_MEMBER` (space or collection invite), `SHARE_CREATOR_NOT_ALLOWED` (the creator no longer holds the scope's `setIamPolicy` or could no longer grant the role); accepting again grants and uses nothing |

`reason` says why `canOpen` or `canAccept` is false: `SIGN_IN_REQUIRED` (no
token and not `PUBLIC`: nothing else is told), `REVOKED`, `EXPIRED`,
`EXHAUSTED`, `NOT_IN_AUDIENCE`, `NO_ACCESS` (Request access), `ALREADY_MEMBER`,
`NOT_WORKSPACE_MEMBER`, `MEMBER_SUSPENDED`, `SHARE_CREATOR_NOT_ALLOWED`.
Create, update, refresh, revoke and every accept are audited (category `PEOPLE`).

**What a link shows** (`PUBLIC`, `INVITED`) is filtered for the workspace, not
for the reader: a document may be shown (its name, and what was written from
it) only while it is in the creator's own My files or every member of the
workspace can read it (`item_model.md` §6 invariant 13). Checked on every read:

- a **conversation** (the answered turns taken): an answer that cites or read
  any other document, or whose question attached one, is withheld, and so is an
  answer without a source of its own that follows a withheld one;
- a **quiz** loses the questions on such documents, and those without a source
  when any of its documents is one; the rest come with their
  key, so anyone can practise in the browser (nothing is graded or stored);
- a **report, draft or study guide** is shown whole, as its exported PDF
  (ReadSharedFile), or not at all.

Later turns, retries and revisions are not shown until RefreshShare. No
resource name, document address or quote is returned, and the creator opening
their own link sees exactly what others see.

**Group** `…/groups/{group}` (`displayName`, `description`, `memberCount`,
`etag`) with CRUD; **Membership** `…/groups/{group}/memberships/{membership}`
(`member`) Create/List/Delete. Permission `groups.*`.

**Role** `…/roles/{role}` (custom) — `displayName`, `description`,
`includedPermissions[]`, `state` (`ACTIVE`, `DELETED`), `etag`; CRUD with soft
delete and `:undelete` (`roles.*`); a role includes at least one permission and
none the caller lacks. `roles/{role}` (predefined) and `permissions/{permission}` are
Get/List only.

**AuditEvent** `…/auditEvents/{auditEvent}` and `auditEvents/{auditEvent}`
(platform) — `actor` (user or `system`), `category` (`KNOWLEDGE`, `FILES`,
`SOURCES`, `PEOPLE`, `SETTINGS`, `SPACES`, `REQUESTS`, `SIGN_IN`), `action`,
`description` (fixed template: action and resource type, never titles), `target`, `outcome` (`SUCCEEDED`, `FAILED`), `ipAddress`,
`createTime`. List/Get; List filters on `category`, `actor`, `outcome`, `action`
(e.g. the taxonomy's "Last imported" line reads the last `action = "ImportConcepts"`) and
`createTime`; `workspaces/-/auditEvents` lists across workspaces
(platform). ListAuditEvents and ListPlatformAuditEvents return `totalSize`. `GET …/auditEvents:summarize?window=&timeZone=` returns counts per
bucket (activity charts); workspace only, no `workspaces/-` form. `POST …/auditEvents:export` (`filter`) → Operation
with a CSV `downloadUri`. Permission `auditEvents.list` / `.export` / `.summarize`.

**KnowledgeGap** `…/knowledgeGaps/{knowledgeGap}` — `question`,
`askCount`, `lastAskTime`, `reason` (`NOT_COVERED`, `OUTDATED`,
`RATED_UNHELPFUL`), `suggestedCollection`, `state` (`OPEN`, `DISMISSED`,
`RESOLVED`). List (filter `state`, window via `filter="lastAskTime>…"`),
Get, `:dismiss`, `:reopen`. Permission `knowledgeGaps.*`.
Gaps are clustered from asked questions, not stored: a question is a signal
when its answer was rated unhelpful (`RATED_UNHELPFUL`), cited nothing
(`NOT_COVERED`) or cited a document past its review date (`OUTDATED`);
precedence `RATED_UNHELPFUL` > `OUTDATED` > `NOT_COVERED`. Signals group by
normalized question text (lower-case, alphanumerics only) and the gap ID is
derived from that key. Only dismiss/resolve decisions are stored; a resolved
gap that is asked again reads `OPEN`.

## 5. Knowledge

Rationale, alternatives, authorization invariants and workflows:
`item_model.md`. Field-level contract: `openapi.yaml` (Knowledge).

**Item** `…/items/{item}` — `itemKind` (`COLLECTION`, `DOCUMENT`; required on
create, immutable), `itemType` (output, immutable: `STANDARD` or `PERSONAL` for
a collection; for a document its file class `PDF`, `WORD`, `PRESENTATION`,
`SPREADSHEET`, `MARKDOWN`, `HTML`, `PLAIN_TEXT`, `DATA`, `IMAGE`, `AUDIO`,
`VIDEO`, `ARCHIVE` or `OTHER`, derived from the validated MIME type and file
name; `item_model.md` §4.11), `displayName`, `parentItem` (empty for a root collection; set on
create, changed only by `:move`), `ancestors[]` (output, view `FULL`: breadcrumbs the
caller can read), `access` (output: `READER`, `EDITOR`, `OWNER`, `LOCKED`),
`state` (`ACTIVE`, `DELETED`), `creator`, times, `purgeTime`, `etag`, and
exactly one facet:

- `collection` — `owner` (output; `PERSONAL` = each member's "My files"
  only), `ownerSummary`, `description`, `inheritAccess` (nested
  only; roots are always boundaries), `discoverable` (roots), `acceptsContributions`,
  `childCount`, `documentCount` (output, readable published, subtree), `shortcutCount` (output, visible shortcuts).
- `document` — `fileName`, `mimeType`, `sizeBytes`, `purpose` (`KNOWLEDGE`,
  `CONVERSATION_ATTACHMENT`), `concepts[]` (`{concept, scheme, primary,
  section, confidence, source (RULE, LEXICAL, KNN, LLM, HUMAN), state
  (SUGGESTED, ACCEPTED), evidence {quote}, reviewer, reviewTime}`; reads omit
  REJECTED), `issuance` (`{issuer, campus, number, issueDate, effectiveDate,
  supersedes[]}`), `applicability` (`{level (INSTITUTION, UNIT, PROGRAM,
  COHORT), units[], programs[], cohorts[]}`), `summary`,
  `languageCode`, `owner` (member), and output `contentState` (`PENDING`,
  `AVAILABLE`, `FAILED`; derived: `AVAILABLE` once a current revision exists,
  `FAILED` when the upload failed, else `PENDING`), `publicationState` (`PUBLISHED`, `UNPUBLISHED`),
  `collectionKind` (`STANDARD` = the workspace's shared knowledge, `PERSONAL`
  = a member's My files, their private scope),
  `indexingState` (`PENDING`, `RUNNING`, `ANALYZED` = analyzed, not indexed
  because unpublished, `HELD` = published but its assessment awaits an
  acknowledgement, `SUCCEEDED`, `FAILED`, `OUTDATED`, `UNSUPPORTED`;
  `document_contract.md` "Analysis and indexing"), `indexingError`,
  `lastIngestionRun`, `revision`, `verification`, `origin`, `qualityIssues[]`
  (editors), `assessment` (editors and reviewers of an open contribution on
  it; below), `cover`, `uploadUri` (`PENDING`, creator).

`assessment` (`DocumentAssessment`, output only, absent until the document
is analyzed) is the value gate's judgement of the current revision
(`document_contract.md` "Value assessment"): `verdict` (`OK`, `REVIEW`,
`REJECT`), `value` (`HIGH`, `MEDIUM`, `LOW`, `NONE`; unset without a model
answer), `flags[]` (`PERSONAL_DATA`, `JUNK`, `LOW_VALUE`, `DUPLICATE`,
`TEST_CONTENT`, `UNREADABLE`), `reasons[]` (≤ 3 short phrases), `duplicates[]`
(near-duplicate item names the caller can read), `acknowledged` (`{by`
(member), `time`, `note}`; only when an acknowledgement covers the current
revision) and `revisionNumber` (the revision assessed). Filters
`document.assessment.verdict`, `document.assessment.flags:` (and `:*`),
`document.assessment.acknowledged:*`; SearchItems facet
`document.assessment.flags`. The filters and the facet match only documents
whose assessment the caller may read.

`cover` (`DocumentCover`) rides on every Item and Home entry, so a list
renders what a document's first page looks like without a content read: N
documents cost one list call and at most one signed URL each, not N+1 reads.
It is `kind` (`PAGE`, `SLIDE`, `SHEET`, `TEXT`, `IMAGE`) plus either a small
first-page `imageUri` (with its pixel size) or the first page's `title`,
`lines[]` or `cells[][]`. The ingestion worker produces it when the content
arrives; absent means not produced yet or nothing to show, and the client
draws the format's typed tile (`document_viewer.md` "Cover on the Item").

There is deliberately **no page count on the Item**. It is not an insight
anyone acts on, it exists only as a by-product of rasterizing a PDF, and
computing it for other formats would cost a read per document. A viewer that
has the content open numbers its own pages; nothing else needs the total.

Deletion, content, publication and indexing are four independent fields;
review state lives on the Contribution. A document is visible when it and its
ancestors are `ACTIVE`, the caller holds `items.get` on its governing
collection, and it is `PUBLISHED` (or the caller holds `items.update` there).

| Method | HTTP | Permission / rule |
| --- | --- | --- |
| CreateItem | `POST …/items` (`requestId`) → documents return `PENDING` + signed `uploadUri` and the `itemType` of the declared MIME type and file name; collections are `STANDARD`; `POST /upload/api/v1/workspaces/{workspace}/items` multipart for one-call upload | `items.create` on `parentItem` (on the workspace for a root collection). Documents only under collections; new documents are `PUBLISHED`; non-editors contribute instead |
| CompleteItemUpload | `POST …/items/{item}:completeUpload` (validates the stored object; content of another file class than `itemType` fails the upload: `contentState FAILED`, error code `ITEM_TYPE_MISMATCH`) | creator |
| GetItem | `GET …/items/{item}` (`view`), `?alt=media` → 302 to the signed original | `items.get` |
| ListItems | `GET …/items` — `filter` over `name` (batch read: `name = "…/items/a" OR name = "…/items/b"`; names the caller cannot read, or that do not exist, are simply absent, as GetItem would deny them), `parentItem` (`""` = roots), `ancestors:` (subtree), `spaces:` (items a space holds as materials: pinned items and everything under pinned collections), `itemKind`, `itemType`, `displayName`, `document.*` (MIME type, language code, concepts and suggested concepts (concept or scheme names), uncertain schemes, issuer, applicability units and programs, owner, summary, purpose, states, collection kind, origin, verification, quality issues, assessment verdict, flags and acknowledgement); presence `field:*` (a repeated field has a value, any other is set: `NOT document.concepts:*` = without an accepted concept, `NOT document.summary:*` = without a summary); `orderBy`; `showDeleted`; `showLocked` | `items.list` (visible items only); a visitor of an active public workspace (no token needed) lists only what the `all_members` principal reads in the Browse scope, `showLocked`/`showDeleted` ignored (`auth_contract.md` "Visitor preview") |
| SearchItems | `POST …/items:search` `{query, filter, facetSpecs[], orderBy, relatedItem, contentSearchSpec, pageSize, pageToken}` → documents with snippets and content `references` (blocks of the Structured Document: `refs`, `quote`, `location`), permission-filtered facets (value facets, `prefixes` per scheme for `document.concepts`, and `intervals` buckets for `updateTime`), and `interpretation` (concepts the query mapped to, ambiguities, results grouped per option; see below) | `items.search`. A visitor of an active public workspace (no token needed) may search without `query` and `relatedItem` only — filter, facets and `orderBy` over what the `all_members` principal reads in the Browse scope, no snippets; a `query` or `relatedItem` without membership → `401` (no token) / `403` (`auth_contract.md` "Visitor preview"). The one catalog and retrieval search; hits are re-authorized in PostgreSQL. A text search (`query`, `relatedItem`) waits at most `BOMESH_SEARCH_DEADLINE_SECONDS` (default 8 s) for the query embedding and the index together; past it, or when either fails → `UNAVAILABLE` (503) reason `SEARCH_UNAVAILABLE` (retryable). A text search reaches only indexed documents: an unpublished (`ANALYZED`) or `HELD` document has no vectors and is found by its title, metadata, concepts, folder and assessment through filters and ListItems only. A search matching nothing returns empty facets except disjunctive ones whose own clause matched nothing |
| UpdateItem | `PATCH` — `displayName`, collection settings, document metadata (`document.concepts` sets a document's whole-document concepts: listed → ACCEPTED, reviewed by the caller (machine assignments keep their source, new ones are HUMAN), unlisted → REJECTED; `document.issuance`, `document.applicability` replace the field and are never overwritten by extraction afterwards); `collection.inheritAccess` also needs `items.setIamPolicy` | `items.update` |
| DeleteItem / UndeleteItem | `DELETE` (`force` for a non-empty collection; the live subtree is deleted together) / `POST …:undelete` (restores that cohort and its search visibility; 30-day retention). DELETED items are shown only to `items.undelete` holders and never serve content | `items.delete` / `.undelete` on every access boundary in the cohort (`SUBTREE_HAS_FOREIGN_BOUNDARY`); personal collections cannot be deleted |
| MoveItem | `POST …:move` `{destinationParent, etag}` | `items.move` + `items.create` on the destination; crossing an access boundary also needs `items.setIamPolicy` on the source boundary; not for source-managed items, candidates of open contributions (`CONTRIBUTION_OPEN`), conversation attachments, personal collections, or into another member's personal collection |
| ImportCollections | `POST …/items/{item}:importCollections` `{rows[] {path[], description?}, validateOnly}` — creates the missing folders of a folder tree under this COLLECTION in one transaction (MERGE only: nothing existing is renamed, moved, re-described or deleted); each row names a folder by display names from `{item}` down (≤ 1000 rows, ≤ 8 segments of 1–512 characters), a segment matches a readable live child collection case- and whitespace-insensitive (an unreadable folder is absent), missing segments are created parents first like CreateItem folders (`inheritAccess` true) → `{created[] {item, path[], row}, unchangedCount, skippedRows[{row, reason}]}`; a row that cannot apply (bad name, too deep, listed twice, ambiguous name, under a skipped folder, no `items.create` there) is skipped with a fixed English reason and never applied half-way. The client parses the JSON file; no `requestId` (re-running is a no-op by matching) | `items.create` on `{item}`, plus `items.create` on an existing descendant with its own access a new folder goes under (else that row is skipped) |
| PublishItem / UnpublishItem | `POST …:publish` `{etag, acknowledgeAssessment, assessmentNote}` / `:unpublish` (documents). Publishing enqueues the document for indexing (a coalesced `PUBLISH` run, `document_contract.md` "Analysis and indexing"); unpublishing keeps its index points and hides them. The value gate: a current-revision assessment `REVIEW`/`REJECT` not yet acknowledged → `FAILED_PRECONDITION` `ASSESSMENT_REVIEW_REQUIRED` (`ErrorInfo.metadata` `verdict`, `flags` comma-separated, `revisionNumber`) unless `acknowledgeAssessment: true` with `assessmentNote` (required, ≤ 500 characters; stored for the revision and audited as `AcknowledgeAssessment`). Already PUBLISHED → `FAILED_PRECONDITION`, except a `HELD` document with `acknowledgeAssessment`: the acknowledgement is recorded and the document enqueued (releasing it) | `items.publish` |
| VerifyItem | `POST …:verify` | `items.verify` |
| MergeItem | `POST …:merge` `{targetItem}` — in one transaction every reference to this duplicate (shortcuts, saved and recent items, space materials, message attachments) is re-pointed to the target (deduplicated), the duplicate is deleted and the merge is audited; UndeleteItem restores only the duplicate | `items.delete` here + `items.update` on target |
| GetItemPreview | ◇ `GET …/items/{item}/preview` (`revision` optional) — how to show the document's own file, independent of processing, from the preview engine: `state` (READY, PREPARING, UNAVAILABLE), one `representation` of six kinds (PDF, IMAGE, TABLE, TEXT, MEDIA, ARCHIVE) the engine makes once per revision (worker, on content arrival or first read), and the `original` for download | `items.get` |
| GetItemContent | ◇ `GET …/items/{item}/content` (`revision`, `version`, `anchor`, `view` FULL\|OUTLINE, `pageSize` ≤200 blocks, `pageToken`) — the document's Structured Document as BoMesh blocks (`ContentNode`: headings, paragraphs, lists, tables with spans, code, formulas, pictures), a window of the reading flow or its outline; what an artifact revision's viewer draws (citations open in the Original). Reads PostgreSQL once and at most one object; never the original, the index or a parser. `CONTENT_NOT_PROCESSED` before processing; `CONTENT_VERSION_UNAVAILABLE` when the `version` is gone. An artifact's item is readable here under the artifact's read rule | `items.get` |
| GetItemRevision / ListItemRevisions | `GET …/revisions[/{revision}]` — newest first; created by upload, approved new revisions, source versions and rollback | `items.get` |
| RollbackItem | `POST …/revisions/{revision}:rollback` (reuses the stored object; not for source-managed documents) | `items.publish` |
| Get/Set/TestItemIamPermissions | `POST …:getIamPolicy` etc. | `items.getIamPolicy` / `.setIamPolicy` on collections only; `workspaceMembers` may only hold `roles/collectionViewer`; personal collections cannot be shared |
| CreateItemShortcut / GetItemShortcut / ListItemShortcuts / DeleteItemShortcut | `POST …/items/{collection}/shortcuts` `{targetItem}` / `GET` / `GET` / `DELETE` (soft) | `itemShortcuts.create` / `.get` / `.list` / `.delete` on the container; target must be a readable DOCUMENT that does not already live there (`LINK_TARGET_NOT_DOCUMENT`, `LINK_TO_OWN_PARENT`, `LINK_TARGET_NOT_ALLOWED`); shortcuts whose target the caller cannot read are absent |

An item shortcut shows one canonical document inside another collection
(`item_model.md` §4.2): no copy, no grant, and no effect on `parentItem`,
`ancestors`, subtree filters, conversation scope, ingestion or counts other
than `shortcutCount`. Deleting the container removes its shortcuts in the same
cohort; a deleted target hides its shortcuts until undelete. (A URL handed to
people is a Share, §4.)

SearchItems facets follow Vertex AI Search `FacetSpec`: one response
carries every facet of a catalog view. Each facet counts the matching
documents the caller can see (the same visibility predicate as the results)
and, with `excludedFromFilter` (default), ignores its own filter clause
(disjunctive). `updateTime` is an interval facet: `intervals[]` of
`{minimum, maximum}` RFC 3339 bounds (inclusive, either open) return one
value each, in request order, with `interval` instead of `value`. `spaces`
counts documents per live space holding them (as the `spaces:` filter); values
are space IDs with the space's display name.

`document.concepts` is hierarchical in both the filter and the facet, like
`ancestors:` for collections: `document.concepts:"…/concepts/{c}"` matches
documents with an ACCEPTED assignment of `c` or of any concept under it in the
published hierarchy (the closure of the published version; poly-hierarchy
counts a document once). Each restriction is one such condition; clients
compose them with AIP-160 (OR within a scheme, AND across schemes:
`(document.concepts:"…/a" OR document.concepts:"…/b") AND
document.concepts:"…/c"`). A scheme name instead of a concept,
`document.concepts:"…/conceptSchemes/{s}"`, matches documents with any
ACCEPTED whole-document concept of scheme `s` (`NOT` = not yet labeled in
`s`), so a view never enumerates a scheme's concepts. `document.suggestedConcepts:`
is the same over SUGGESTED assignments (Studio's review queue).
`document.uncertainSchemes:"…/conceptSchemes/{s}"` matches documents the
classifier left uncertain in `s` (the unclassified pool; `:*` = in any scheme);
its facet counts documents per scheme. The facets of both take
`prefixes[]` (scheme names, Vertex AI Search `FacetKey.prefixes`): one facet
per scheme; with `excludedFromFilter` a facet ignores only the restrictions
naming concepts of its own schemes (without `prefixes`, every restriction on
its field). Values are concept names with the current prefLabel as
`displayName`. `prefixes` on another field, or naming no scheme of the
workspace, is INVALID_ARGUMENT. `document.issuance.issuer` (`=`/`!=`) and
`document.applicability.units:` / `.programs:` (hierarchical in their
authority schemes, `:*` allowed) filter on document metadata.

Search and agent retrieval never filter by concept unless the caller sets
that filter. A text search maps the query to published concepts
(`interpretation.concepts`: labels, diacritic-free forms, `queryExpansion`
groups; one entry per concept), boosts the documents assigned them and adds a
recall pass over those documents (readable, at most 5,000), merged by rank
fusion (RRF, k = 60; chunks a pass scores equally share their rank) and scaled by 1 + 0.5 × the share of the reading's schemes
a document matches. A label several
schemes share is read deterministically: a scheme another query term already
settles excludes its reading; a subject term without a document type prefers
the document type; otherwise it is an ambiguity with at most 3 options (in
scheme tab order; `displayName` "scheme: concepts", `filter` the option's
concepts ORed) whose results come back as `interpretation.groups` (first page
only, at most 5 each, same filter and visibility: a group holds only documents
with an accepted label on one of its option's concepts or under them). `interpretation` is omitted
when the query names no concept; only the caller's own query text is read. A member's `affiliation`
boosts documents applying to their program, unit or cohort (× 1.3); a
document explicitly scoped to other units or programs (set by a person, or
extracted with confidence ≥ 0.9) is left out unless the query names them, and
institution-wide or unscoped documents are always kept. When the query's
document type is time-sensitive, recent documents rank first (× 1 + ½^(age /
90 days)); superseded documents rank lower (× 0.5) unless the query asks for
history. `knowledge_search`
applies the same interpretation and returns the groups with the reading it
used (`conversation_loop.md`).

Asking for access is `CreateRequest` with `kind: COLLECTION_ACCESS`.
Reviewers of an open contribution may `GetItem`, `GetItemPreview`,
`GetItemContent` and download its candidate document — nothing else.
NEW_REVISION contributions always target the replaced document's governing
collection; while a contribution is open its candidate cannot move, be
deleted or change content, and approval requires the contribution `etag` the
reviewer saw.

**Contribution** `…/contributions/{contribution}` — `kind`
(`NEW_DOCUMENT`, `NEW_REVISION`), `origin` (`MEMBER`, `SOURCE`), `item` (the
candidate document: in the contributor's personal collection, or unpublished
in a source's target collection), `itemDisplayName` and `itemIndexingState`
(output: the candidate's title and how far it is processed, so queues page and
count on the server without reading every candidate), `targetCollection` (empty = let the
assistant suggest), `replacesItem` (`NEW_REVISION`), `contributor`, `source`,
`note`, `changeSummary`, `suggestions` (output), `flags[]` (output, with
`relatedItem`; `DUPLICATE`, `NEW_REVISION`, `PERSONAL_DATA`,
`UNSEARCHABLE_FORMAT`, `JUNK`, `LOW_VALUE` — `PERSONAL_DATA`, `DUPLICATE`,
`JUNK` (junk, test content, unreadable) and `LOW_VALUE` (flag `low_value` or
value LOW/NONE) also follow the candidate's value assessment), `audienceSummary`, `state` (`ANALYZING`, `IN_REVIEW`,
`CHANGES_REQUESTED`, `APPROVED`, `REJECTED`, `WITHDRAWN`), `decision`,
`events[]` (view `FULL`), times, `etag`.

| Method | HTTP | Permission |
| --- | --- | --- |
| CreateContribution | `POST …/contributions` (`requestId`) — puts a personal document up for review without copying it | `contributions.create` |
| GetContribution / ListContributions | `GET` (`view`) / `GET` — `filter` `name` (batch read), `state`, `targetCollection`, `contributor = "workspaces/w/members/me"`, `flags`, `kind`, `origin`, `source`, `item` (batch: the contributions of a page of documents), `itemDisplayName` (wildcards), `itemIndexingState` (Review = open AND (`kind = NEW_REVISION` OR the candidate ANALYZED, SUCCEEDED, OUTDATED or UNSUPPORTED)) | contributor; reviewers (`contributions.review` on the target collection) |
| DeleteContribution | `DELETE` (`REJECTED`/`WITHDRAWN` only) | contributor |
| ApproveContribution | `POST …:approve` `{targetCollection, concepts[], summary, title, acknowledgeAssessment, assessmentNote}` — moves the candidate into the collection and publishes it (source candidates are published in place; `NEW_REVISION` appends a revision to `replacesItem`); `title` renames the published document (`displayName`; `fileName` unchanged; usually the assistant's `suggestions.title`); `concepts` become the published document's ACCEPTED assignments of their schemes (the first of each scheme is primary). A NEW_DOCUMENT candidate must be analyzed first (`indexingState` ANALYZED, SUCCEEDED, OUTDATED or UNSUPPORTED, else `CANDIDATE_NOT_PROCESSED`): analysis comes before review, indexing after approval. The value gate applies as in PublishItem (`ASSESSMENT_REVIEW_REQUIRED`, `acknowledgeAssessment` + `assessmentNote`). A NEW_REVISION candidate of another file class than `replacesItem` → `ITEM_TYPE_MISMATCH` (also at create). Approval publishes, so it enqueues the published document for indexing (`PUBLISH` run) like PublishItem | `contributions.review` and `items.publish` on the target collection |
| RequestContributionChanges | `POST …:requestChanges` `{message}` | `contributions.review` |
| RejectContribution | `POST …:reject` `{message}` | `contributions.review` |
| WithdrawContribution | `POST …:withdraw` | contributor (`MEMBER` origin) |
| ResubmitContribution | `POST …:resubmit` `{item?, note?, changeSummary}` (back to `ANALYZING`) | contributor |

Sources with `publishingPolicy: REVIEW_FIRST` open `SOURCE` contributions for
new files and `NEW_REVISION` ones for changed published files; the published
revision keeps answering until approval.

**ConceptScheme** `…/conceptSchemes/{conceptScheme}` (platform templates:
`conceptSchemes/{conceptScheme}`) — one taxonomy axis (skos:ConceptScheme):
`displayName`, `description`, `purpose` (`CLASSIFICATION` labels documents;
`AUTHORITY` — org units, programs, campuses — is referenced by document
metadata and member affiliations, never assigned), `position` (tab order; the
lowest classification scheme feeds Home), `cardinality {min, max, primary}`,
`maxDepth`, `assignTopConcepts`, `sectionAssignments`, `llmPolicy` (`ALWAYS`,
`FALLBACK`, `NEVER`), `autoThreshold` (≥ → ACCEPTED), `reviewThreshold` (≥ →
SUGGESTED; below: not recorded, the document stays in the scheme's
unclassified pool), `template` (fork source), output `templateVersion`,
`publishedVersion`, `unpublishedChanges`, `etag`. Schemes are data of the
workspace: the university template brings domain, function, document-type
and audience schemes plus org-unit and program authorities; an enterprise
workspace may hold a single `subject` scheme. Behaviour comes from the
settings, never from scheme codes.

Concepts, groups and settings form a **working copy**; `:publish` validates
it (blocking I1–I8, warnings W1/W3/W4: `item_model.md` "Taxonomy") and writes
an immutable **ConceptSchemeVersion** `…/versions/{version}` (`publishTime`,
`publisher`, `conceptCount`, `changes[] {kind (ADDED, RELABELED, REDEFINED,
MOVED, DEPRECATED, THRESHOLDS, SETTINGS, GROUPS), concept, group,
replacedBy[]}`, `warnings[]`, `reclassification {remappedCount, rerank[],
rerunParents[], patternsChanged[], thresholdsChanged, state, runs[]}`), rebuilds the hierarchy
closure and remaps merged concepts, all in one transaction. Machines
(classification, query mapping, filters and facets) read only published
versions; people see a concept's current labels at once. Reclassification
follows the diff and touches only the affected documents:

| Change | Reclassification | Model |
| --- | --- | --- |
| Relabel, redefine (other than `matchPatterns`), move, settings, groups | none (a move only rebuilds the closure) | no |
| Merge `A → B` (one `replacedBy`) | assignments of A remapped to B in the publish transaction (`remappedCount`) | no |
| Split `A → A1, A2` (several `replacedBy`) | documents carrying A reranked among the replacements (`rerank[]`); a human A label gets SUGGESTED rows only | yes, A's documents |
| New narrower concept under P | documents carrying P reranked among P and its children (`rerunParents[]`) | yes, P's documents |
| Deprecation without replacement | machine assignments REJECTED (`evidence.reason = deprecated`), and so are the rule rows they implied (`evidence.premise`) unless another live label or a collection/source rule implies them too; documents left without any label of a scheme with `minLabels ≥ 1` rerun that scheme | yes, those documents |
| Thresholds | machine assignments re-routed by their stored confidence (`thresholdsChanged`); a model pick nothing corroborated is never accepted; the rule rows a re-routed row implied take its state and confidence (rejected with it) | no |
| ConceptRule create/update/delete | rule assignments re-evaluated on documents matching the old or new condition | no |
| `matchPatterns` of a concept (`patternsChanged[]`) | in the publish request, like a rule change: documents whose current label of the scheme came from a pattern or rule, or whose title, number or first heading (their leading indexed chunks) an old or new pattern of a changed concept matches, get the scheme's pattern labels re-evaluated (one match settles the scheme, replacing its machine rows when that settles it; otherwise stale pattern rows are removed), then their `implies` rule rows and outcomes | no |

After commit the model-bound part becomes `CLASSIFY_ONLY` ingestion runs
(`trigger` TAXONOMY, at most 1000 documents each, `runs[]`); `state` is
PENDING until scheduled, RUNNING while runs are open, then DONE. A scheme's
first version classifies nothing by itself: existing documents are labelled by
an explicit `CLASSIFY_ONLY` run. Every change handled without the model also
recomputes the documents' classification outcome for each scheme it touched,
implied schemes included: `ASSIGNED` with the highest live label confidence
(a rule 1.0), `UNCERTAIN` once an assigned scheme has no live label left
(`EMPTY`, `UNCERTAIN`, `FAILED` stay), at the scheme's published version.

**Concept** `…/conceptSchemes/{conceptScheme}/concepts/{concept}` (ID = the
notation: immutable, never reused in the scheme) — `prefLabels[]`,
`altLabels[]`, `hiddenLabels[]` (`{languageCode, text}`; compared normalized:
NFC, case and spacing folded, diacritics kept), `definition` and a `vi`
prefLabel (required to publish), `scopeNote`, `examples[]` (≤ 5),
`broader[]` (several = poly-hierarchy), `related[]`, `mappings[] {system,
code, label, match}` (`match` `EXACT`, `CLOSE`, `BROAD`, `NARROW`, `RELATED`:
skos:exactMatch, closeMatch, broadMatch, narrowMatch, relatedMatch),
`matchPatterns[]` (≤ 20 RE2-compatible patterns),
`timeSensitive`, `color` (top concepts; narrower ones inherit it), `icon`,
output `displayName`, `state` (`DRAFT`, `PUBLISHED`, `DEPRECATED`, `DELETED`),
`deprecationPending`, `replacedBy[]`, `groups[]`, `templateConcept`,
`firstVersion`, `deprecatedVersion`, `documentCount` and `inReviewCount`
(readable documents with an ACCEPTED / SUGGESTED assignment of it or of a
concept under it). **ConceptGroup** `…/groups/{group}` (skos:Collection:
`displayName`, `position`, `members[]`, `queryExpansion`) groups concepts for
display and query expansion and is never a classification target.

| Method | HTTP | Permission |
| --- | --- | --- |
| CreateConceptScheme | `POST …/conceptSchemes` (`conceptSchemeId`, `requestId`); `template` = fork: the template's settings and latest version are copied into the working copy as DRAFT concepts keeping `templateConcept` | `conceptSchemes.create` |
| Get/List/UpdateConceptScheme | standard; `filter` `purpose`, `displayName`; `purpose` and `template` immutable | `conceptSchemes.get` / `.list` / `.update` |
| PublishConceptScheme | `POST …:publish {etag, validateOnly}` → Operation (`PublishConceptSchemeMetadata`, response ConceptSchemeVersion; done within the request). Violations → `FAILED_PRECONDITION` `TAXONOMY_INVALID`; nothing to publish → `NO_CHANGES`; `validateOnly` returns an unstored done Operation whose version preview carries `violations[]` | `conceptSchemes.publish` |
| ImportConcepts | `POST …:importConcepts {rows[] {notation, broader, related, prefVi, prefEn, altVi, altEn, hidden, definition, scopeNote, examples, color, icon, matchPatterns, timeSensitive, mappings}, validateOnly}` — CSV cells as strings (`\|`-separated lists, mappings `system:code:match`, match `exact`, `close`, `broad`, `narrow` or `related`); MERGE by notation; absent column unchanged, empty clears; one transaction; any bad row → INVALID_ARGUMENT with a violation per field (`rows[3].broader`) → `{created[], updated[], unchangedCount}` | `concepts.update` (+ `concepts.create` to create) |
| DiffConceptSchemeTemplate / ApplyConceptSchemeTemplateChanges | `GET …:diffTemplate` → `{template, fromVersion, toVersion, changes[] {key, kind (ADD_CONCEPT, UPDATE_CONCEPT, DEPRECATE_CONCEPT, UPDATE_SCHEME), concept, field, baseValue, templateValue, currentValue, replacedBy[], conflict}}` (three-way: taken template version, latest template version, the fork's working copy; groups are not diffed) / `POST …:applyTemplateChanges {changes[] (keys), etag}` — applies the selected non-conflicting changes, declines the rest and records the latest `templateVersion`; the fork's own edits are never overwritten | `conceptSchemes.update` |
| TestClassification / CompileClassificationPrompt | `POST …/conceptSchemes:testClassification {title, text, collection?, source?}` → `{assignments[], outcomes[] {scheme, outcome (ASSIGNED, EMPTY, UNCERTAIN, FAILED), confidence}, candidates[] {scheme, concept, score, signals[]}, issuance, applicability, summary, modelCalled}`, nothing stored / `GET …/conceptSchemes:compileClassificationPrompt` → `{prompt, rules[], estimatedTokens}`, no model call (`document_contract.md` "Processing") | `conceptSchemes.update` |
| Create/Get/List/Update/DeleteConcept | standard (`conceptId` = notation); List `filter` `state`, `broader:` (`NOT broader:*` = top concepts), `notation`, `orderBy` `notation`, `documentCount`, `showDeleted`; Delete only a never-published DRAFT nothing references (tombstone; notation stays reserved) | `concepts.*` |
| DeprecateConcept | `POST …/concepts/{c}:deprecate {replacedBy[], etag}` — takes effect at the next publish: one replacement = merge (assignments remapped in SQL), several = split (rerank among them on the old concept's documents); a concept with live narrower concepts → `FAILED_PRECONDITION` | `concepts.update` |
| ConfirmConceptAssignments / RejectConceptAssignments | `POST …/concepts/{c}:confirmAssignments {filter}` → `{confirmedCount}` (SUGGESTED → ACCEPTED, skipping documents at `cardinality.max`) / `:rejectAssignments {filter}` → `{rejectedCount}` (machine assignments → REJECTED); one statement; `filter` (ListItems) silently narrows to readable documents whose governing collection grants the caller `items.update` | `items.update` (per governing collection) |
| Create/Get/List/Update/DeleteConceptGroup | standard (`groupId`) | `conceptSchemes.update` / `.get` |
| Get/ListConceptSchemeVersions / ExportConceptSchemeVersion | `GET …/versions[/{version}]` (newest first) / `GET …/versions/{v}:export?format=TURTLE\|JSON_LD` → `{format, mimeType, content}`: SKOS (ConceptScheme, Concept with prefLabel/altLabel/hiddenLabel by language, notation, broader/narrower/related, definition, scopeNote, example, exact/close/broad/narrowMatch, isReplacedBy, Collection) | `conceptSchemes.get` |
| ListSharedLabels | `GET …/sharedLabels` — normalized labels held by several concepts: across published schemes (W2, valid; queries read them by context) and within one scheme of the working copy (W1 warning) → `{label, crossScheme, concepts[] {concept, scheme, kind, languageCode, text}}`; `filter` `crossScheme`, `scheme` | `conceptSchemes.get` |

Platform templates have the same scheme, concept, group, version and publish
methods under `conceptSchemes/…` (operation IDs `…Template…`), guarded by the
same permissions held on the platform (`platformAdmin` writes,
`platformOperator` reads); members holding `conceptSchemes.get`/`.list` in any
workspace read them to fork. A platform grant never reaches a workspace's
taxonomy. Publishing a template never reclassifies; forks take its new
version through DiffConceptSchemeTemplate. CreateWorkspace forks nothing,
whatever its `template`: the workspace's administrator forks the templates it
wants (CreateConceptScheme with `template`) and publishes them.

**ConceptRule** `workspaces/{workspace}/conceptRules/{conceptRule}` — `when
{concept | collection | source}` (exactly one), `then` (a classification
concept), `effect` (`IMPLIES`: settles `then`, no model for it; `PRIOR` with
`weight`: a weighted candidate spread over `then` and its narrower concepts),
output `creator`, `createTime`, `etag`. Rules are not versioned; every change
is audited and, after commit, re-evaluates the rule-derived assignments of the
documents the old or new condition matches (no model call). CRUD;
`conceptRules.*`.

**ConceptProposal** `workspaces/{workspace}/conceptProposals/{conceptProposal}`
(output only) — `scheme`, `kind` (`NEW_CONCEPT`, `LABEL`), `displayName`,
`definition`, `suggestedBroader`, `targetConcept` (LABEL), `origin`
(`CLUSTER`, `CORRECTION`, `MEMBER`, `SOURCE`: a source catalogue
category no concept matched, from the batch import), `state` (`OPEN`, `ACCEPTED`,
`REJECTED`), `concept` (the DRAFT accepting created), `evidence[]` (readable
documents only), `decider`, `decideTime`. The classifier never creates
concepts. List/Get (`conceptProposals.list`/`.get`); `:accept {conceptId,
concept, labelKind, languageCode}` creates a DRAFT concept (NEW_CONCEPT) or
adds an alt/hidden label to `targetConcept` (LABEL); `:reject`
(`conceptProposals.decide`).

Contribution flags reveal a `DUPLICATE` and its `relatedItem` to the
contributor only when they can read it; `SearchItems.relatedItem` needs
`items.get` on that item.

**Member library** (self only; `members/me` alias):

- `savedItems/{savedItem}` (ID = item ID): `item`, `createTime`;
  Create/Get/List/Delete.
- `recentItems/{recentItem}` (ID = item ID): `item`, `viewTime`; Get/List;
  `PATCH …/recentItems/{recentItem}?allowMissing=true` records a view (the
  Reader calls it); `POST …/recentItems:clear` removes all; Delete removes one.
- `savedSearches/{savedSearch}`: `displayName`, `query`, `filter`, `orderBy`,
  `layout` (`LIST`, `TABLE`, `GRID`); CRUD.
- `notifications/{notification}`: `kind`, `title`, `body`, `target`
  (resource name), `read`, `createTime`, `deleteTime`; Get/List
  (`filter="read=false"`, `totalSize` = unread count)/Update (`read`)/Delete
  (dismiss, soft)/`:undelete`; `POST …/notifications:markRead` (`filter`)
  marks many. Created only for things the member may read.
- ◇ `home`: output only — counts, suggested questions (role-aware, from the
  assistant), featured concepts (top concepts of the first classification scheme) with counts, root collections (incl. `LOCKED`),
  featured (popular readable documents), recently published,
  recommended (with `reason`), continue (recent items, own contributions,
  review queue count, up next). `Member.personalCollection` names "My files".

## 6. Ingestion

**Connector** `connectors/{connector}` (platform catalog) — `displayName`,
`description`, `authenticationType` (`OAUTH`, `API_TOKEN`, `NONE`),
`state` (`ACTIVE`, `DISABLED`, `UNSUPPORTED`), `oauthClient {clientId,
clientSecret (input only), secretConfigured}`, `workspaceCount`,
`requestCount`. Get/List (members see `ACTIVE` ones), Update
(`connectors.update`), `:enable` / `:disable` (`connectors.enable`).

**Connection** `…/connections/{connection}` — `connector`, `displayName`,
`owner` (member for a personal connection; empty = workspace-owned),
`account {displayName, resourceLabel}`, `state` (`AUTHORIZING`, `ACTIVE`,
`REAUTHORIZATION_REQUIRED`, `FAILED`), `authorizationUri` (output while
`AUTHORIZING`), `apiToken` (input only), `config` (map of strings; non-secret
connector settings such as the Confluence site URL; set on create, then
immutable — only `displayName` is updatable), `lastCheckTime`. A connection
created with an `apiToken` (and the `config` keys its connector accepts) is
`ACTIVE` at once, even for a connector whose catalog `authenticationType` is
`OAUTH`; without one an OAuth connector starts `AUTHORIZING`. CRUD;
`POST …:test` (only `ACTIVE` connections, else `FAILED_PRECONDITION`
`CONNECTION_NOT_ACTIVE`); `POST …:reauthorize` →
new `authorizationUri`; `GET …:browseResources?path=` lists what the account
can reach. Permission `connections.*` (workspace-owned) or owner.

The OAuth provider redirect target is `GET /oauth/callback?code=&state=`
(at the application root, `BOMESH_INTEGRATION_OAUTH_REDIRECT_URI` =
`<public base>/oauth/callback`): a protocol endpoint, not an API method. It
needs no bearer token — the sealed `state` (workspace, user, connection, PKCE
verifier) is the authority, and the user must still be an ACTIVE member allowed
to complete it. It answers with a page that posts `{source:
'bomesh.connection', status: 'connected' | 'error', nonce, connection}` to the
configured client origin; the connection becomes `ACTIVE`, and an account
already connected by the same owner completes that existing connection.

**Source** `…/sources/{source}` — `connection` and `targetCollection`
(immutable; a COLLECTION item), `externalResource {type, id, displayName}`
(immutable), `displayName`, `config` (Struct; replacing it re-scans),
`schedule {cron, timeZone}`, `publishingPolicy` (`AUTO_PUBLISH`,
`REVIEW_FIRST`), `state` (`ACTIVE`, `PAUSED`, `FAILED`,
`REAUTHORIZATION_REQUIRED`), `lastSync` (output summary),
`pendingDocumentCount`, `inReviewCount`, `etag`. Creating a source needs
`items.create` on the target collection (and `items.publish` for
`AUTO_PUBLISH`); a personal connection can only be used by its owner. CRUD
(Create starts the first sync; `validateOnly` stores nothing and returns the
would-be Source without `etag`, times or server-computed state); Delete
removes it from the API (Get is then `NOT_FOUND`, its schedule is removed,
its items stay); `:pause` / `:resume`. Permission `sources.*`.

**Sync** `…/sources/{source}/syncs/{sync}` — `trigger` (`MANUAL`,
`SCHEDULED`, `CREATION`), `state` (`RUNNING`, `SUCCEEDED`, `FAILED`),
`addedCount`, `updatedCount`, `removedCount`, `failedCount`, `failures[]`, `error`, `startTime`,
`endTime`. Create (sync now; `FAILED_PRECONDITION` while one runs or the
source is paused), Get, List (filter `state`, `trigger`, `startTime`, `endTime`, `failedCount`, `source`); `sources/-/syncs` is the sync-history page. A
sync only registers, updates or removes document Items; it never processes them.
A provider version of another file class than the document's `itemType` is not
appended (the current revision stays) and is reported in `failures[]`.

**IngestionRun** `…/ingestionRuns/{ingestionRun}` — the only way documents
are processed: each document is analyzed, and indexed when published
(`document_contract.md` "Analysis and indexing"). `selector {items[] ≤ 1000, filter}`: explicit documents
and/or the AIP-160 document filter of ListItems (`ancestors:`,
`document.indexingState`, `itemType`, `document.concepts:`,
`document.origin.source`, …); both set narrow each other, and the selection
is resolved once into tasks at creation. "Select all matching" in Documents
sends the filter the list shows, so there is one filter grammar.
`classification {concepts[] ≤ 50, note ≤ 1000}` (optional, immutable):
concepts (with the concepts under them) that narrow the candidates of the
run's CLASSIFYING step (empty = every published concept) and a note it reads
with each document. `classifyOnly` (optional, immutable): classify again from
the stored Structured Document and chunks, without re-parsing or re-embedding
(a publish starts such runs with `trigger` TAXONOMY). Machine assignments never
replace a person's (`document_contract.md` "Processing").
`readImages` (optional, immutable, default false): the configured vision
model reads the text inside every picture of the documents, placed with the
picture (`document_contract.md` "Formats"); slower and billed per distinct
picture, so it is chosen per run in the Process dialog. Without a configured
vision model it is `FAILED_PRECONDITION` reason `VISION_MODEL_UNAVAILABLE`.
`trigger` (`MANUAL`, `API`, `SCHEDULE`, `PLATFORM_RETRY`, `TAXONOMY`, `BULK`,
`PUBLISH`), `state`
(`QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELLED`; a run waiting for an
unavailable model provider stays `RUNNING` with its interrupted tasks `QUEUED`
again — `document_contract.md` "States"), `counts`, `error`,
`retryOf`, times. Create (`requestId`; "Process", re-process; a selector
matching nothing yields an empty run, immediately `SUCCEEDED` with zero
tasks), Get, List, `:cancel` (Stop: finished documents stay processed, the
rest return to `PENDING`), `:retry` (returns the new run over the failed and
cancelled tasks, with the same classification and `readImages`). A run never
publishes; publishing (PublishItem, ApproveContribution) appends the document
to the workspace's queued `PUBLISH` run (≤ 1000 documents, else a new one),
which indexes it.
Permission is checked on each explicit document's governing collection; the
filter silently narrows to the collections where the caller holds
`ingestionRuns.create`, and an item it names that the caller cannot read is
`PERMISSION_DENIED`. Collections, attachments, artifacts, unsupported and
content-pending documents and documents held by another active run are never
selected; personal collections only when `items[]` or an item the filter
names selects them; unpublished documents are analyzed only — never
embedded — and stay hidden from retrieval. Tasks `…/ingestionRuns/{ingestionRun}/tasks/{task}` (task ID =
item ID): `item`, `state`, `phase` (`QUEUED`, `FETCHING`, `PARSING`, `OCR`,
`CLASSIFYING`, `CHUNKING`, `EMBEDDING`, `INDEXING`), `phases[]`, `error`,
`errorClass` (provider-neutral, never a raw message: `unsupported_format`,
`content_unavailable`, `timeout` (past the document's processing deadline),
`resource_limit` (parsing needed more memory than allowed), `parser_crash`
(the parsing process crashed on the file, also when read again in a fresh
one), `provider_refused`,
`provider_unavailable`, `interrupted`, `internal`), times; Get/List (filter `name` — string over the task name, so `*` substrings and `OR` batch reads both work — `item` — with run `-`, where these documents are in every run, in one read — `state`, `errorClass`, `createTime`; `totalSize`). Platform callers read
`workspaces/-/ingestionRuns/-/tasks` and
`workspaces/-/ingestionRuns:summarize` (per-workspace queue, throughput,
failure rate, error classes, `medianProcessingDuration` of the window's SUCCEEDED tasks); their responses never include `item`,
`selector`, `classification`, file names or content. Retrying failed jobs
from the platform console is `CreateIngestionRun` with `selector.filter:
"document.indexingState = FAILED"` and `trigger: PLATFORM_RETRY`
(`ingestionRuns.create` granted by `platformOperator`). `trigger` BULK is
output only: such runs are created in process by the operator's bulk
ingestion script, acting as a workspace member with `ingestionRuns.create`,
and processed only by its `bulk` lane worker (`document_contract.md` "Bulk
ingestion"); CreateIngestionRun with BULK is `INVALID_ARGUMENT`, and
`:retry` of a BULK run starts a MANUAL (or PLATFORM_RETRY) run. `trigger`
PUBLISH is output only too (system-made by a publication; CreateIngestionRun
with it is `INVALID_ARGUMENT`); `:retry` of it starts a MANUAL (or PLATFORM_RETRY) run.

**IngestionPolicy** `ingestionPolicies/default` — `allowedMimeTypes[]`,
`maxFileSizeBytes`, `ocrScannedPdfs`, `parseSpreadsheets`,
`contributionReviewRequired` (output, always true: member contributions are
always reviewed), `rejectedRetentionDuration`, `etag`. Get/List/Update
(`ingestionPolicies.update`, platform).

## 7. Assistant

**Conversation** `…/conversations/{conversation}` — owner-private: others
read what a link its owner made shows of it (Share, §4).
`displayName`, `owner`, `pinned`, `mode` (immutable, set on Create, default
`ask`: the key of one of `WorkspaceAssistant.modes`, which fixes every turn's
tools, mode instructions and preloaded skills; a key naming no mode is
`INVALID_ARGUMENT`, a mode not offered now `FAILED_PRECONDITION`
`MODE_UNAVAILABLE` on Create and on Converse; filterable), `scope {collections[] (collection
subtrees), spaces[], documents[] (single documents)}`, `lastMessageTime`, `lastAnswerSnippet` (output:
the first 300 characters of the latest COMPLETED answer, so lists show a
preview without a ListMessages call per row), `outdatedSources[] {item, displayName, updateTime}` (output: the
readable documents its current answers cite that changed since — see
Living answers), `createTime`, `updateTime`, `deleteTime`. Create (client may
choose the ID with `conversationId`), Get, List (own; filter `name` (batch read), `pinned`, `displayName`, `lastMessageTime`), Update
(`displayName`, `pinned`, `scope`), Delete/`:undelete` (owner).

| Method | HTTP | Rule |
| --- | --- | --- |
| ConverseConversation | `POST …/conversations/{conversation}:converse` `{message, attachments[] (readable document items; uploads are CreateItem with `purpose: CONVERSATION_ATTACHMENT` in the caller's personal collection), replaceFromMessage, editArtifact (a FILE of this conversation the message asks to change: the assistant writes its changed file under the same name, its next revision; asking for changes to a file in chat is always this turn), clientMessageId (client-generated UUID: the stored user message's ID and the turn's idempotency key; reused → ALREADY_EXISTS)}` → `text/event-stream` (OpenResponses events; `response.created` metadata names the assistant `message` and the user `question`) | owner; the server owns history |
| WatchMessage | `GET …/messages/{question}:watch` (`afterSequence`: the last event the client has) → `text/event-stream`: the reply being written to that user message, the events already sent then the live ones; until 60 s after it ended, then FAILED_PRECONDITION `TURN_NOT_RUNNING` | owner; `messages.get` |
| InterruptMessage | `POST …/messages/{question}:interrupt` `{}` → `{}` once the partial answer is stored `INTERRUPTED` (the Stop button; closing a stream stops nothing); not running → 200, unchanged | owner; `conversations.converse` |
| ListMessages / GetMessage | `GET …/messages[/{message}]` — `role`, `text`, `citations[]`, `artifacts[]`, `state` (`COMPLETED`, `INTERRUPTED`, `FAILED`), `feedback`; List filter `role`, `state`, `citations.item:` (turns citing that live item) | owner |
| SubmitMessageFeedback | `POST …/messages/{message}:submitFeedback` `{rating: HELPFUL\|UNHELPFUL\|RATING_UNSPECIFIED (clears), reason, comment}` | owner; feeds knowledge gaps |

**Citations.** A citation (`Message.citations[]`, evidence-review cells,
`assistantContext`) is a Structured Document reference: `item`, the
`revision` it read, `structureVersion`, block `refs`, the plain-text `quote`,
the `location` label and `highlights` — the regions of that revision's
Original preview the blocks occupy (a PDF page with boxes, or a sheet cell
range), computed at indexing (`document_viewer.md` "Citations open in the
Original"). It is immutable and carries what a reader shows at once; opening
it is GetItemPreview of `revision` with `highlights` marked — one rendering
of a document, never a second one drawn from the parse.

**Living answers.** A message citation carries `outdated` and `updateTime`
(output, computed on every read, never stored): `outdated` is true when the
cited document's current revision is newer than the citation's `revision`, so
the answer was written from an earlier version. A conversation lists those
documents in `outdatedSources` (its current answers only; superseded and
unreadable ones never count). Updating an answer is ConverseConversation
with `replaceFromMessage` = the answer's question: the new answer cites the
current revisions, so the flag clears. The old answer keeps opening the
revision and Structured Document it quoted.

**Citation markers.** A message citation also carries `markers`: the
offsets (code points) of the `[n]` markers of the answer text it stands
behind. The reader-facing number is per document (`[1]` for every passage of
one file), so a marker opens the passages cited at it — the row of the table,
the article of the regulation that states its claim — and steps on from there
through the answer's other citations. A message lists one citation per cited
passage and quote; its `quote` is the part of the passage that states the
claim (conversation_loop.md "Citations in an answer").

**Sample** `samples/{sample}` — a finished example of what the assistant
makes, from a real document anyone may share (a textbook chapter, an exam, a
law, a published study): `displayName`, `description`, `kind`
(`ANSWER`, `QUIZ`, `REPORT`), `mode`, `template`, `prompt`, `starts` (other
templates its source fits, each with its request: a quick start attaches the
source, so every artifact template has one), `featured`, `source` (with its
`subject` by language, `languageCode` and `origin`: title, authors, publisher,
`uri`, `license`, `licenseUri`, `changes`; only open licences that allow
commercial use, and public-domain texts, are shipped, and the document's last
page carries the same credit),
`outline`, `preview`, and on Get its contents (`answer`, `quiz` with its key, or
`report`) with citations marked on the source's pages. Samples are files of the
deployment (`backend/bomesh/samples/`), not rows: they belong to no workspace, so
no list, search, count, quota or permission of a workspace ever sees them, and
opening one calls no model.

| Method | HTTP | Rule |
| --- | --- | --- |
| ListSamples / GetSample | `GET /samples` / `GET /samples/{sample}` | public |
| ReadSampleFile | `GET /samples/{sample}:readFile?file=` `SOURCE`, `SOURCE_COVER` (its first page, or the one that shows it best, a small WebP: how New chat shows the document), `REPORT_PDF`, `REPORT_DOCX` | public |
| CopySample | `POST /workspaces/{workspace}:copySample` `{sample, includeResult}` → `sourceItem`, `artifact`: the caller's own private copies (My files; an artifact they own), made only when they want to change a sample or run it again; the copies they still have are returned instead of new ones | `artifacts.create` |

What is served is built once from the files in that folder
(`script/build_samples.py`): the source and report files, every citation
located on the source's pages, and each source's Structured Document. A copy is written with that Structured Document, so it is readable at once, without a
parse or an Ingestion Run, and its citations point into it. The first revision
of a copy names what it was copied from (`item_revisions.external_version`,
`samples/{id}@{digest}`): that is how the copies a caller still has are found
after a rename or an edit, and a sample changed by a new version of BoMesh is
copied anew. A result counts only while the copy of its document is live. The
result's My-files copy (below) follows its first edit. `includeResult` needs
the module Work, like CreateArtifact.

**Artifact** `…/artifacts/{artifact}` — every assistant-made file and Work
output; its own Assistant resource (stored on an Item row in a hidden system
collection that `items` never returns). `displayName`, `kind` (`FILE`, `DRAFT`, `EVIDENCE_REVIEW`,
`STUDY_GUIDE`, `QUIZ`), `mimeType`, `owner`, `conversation`, `space`,
`audience` (`PRIVATE`, `SPACE`), `sourceItems[]` (readable),
`hiddenSourceCount`, `evidenceReview {options[], criteria[], cells[]
{option, criterion, state, summary, citations[]}, synthesis}`, `state`
(`GENERATING`, `ACTIVE`, `FAILED`, `DELETED`), `revision`, `libraryItem`
(output: the owner's My-files copy, below), `outline {questionCount, topics[],
title, typeLabel, chapterCount}` (output: what a list says about a QUIZ or a
student report without opening it, read from the text when a revision is
stored; omitted while a source is hidden from the reader, like the text), times.

| Method | HTTP | Rule |
| --- | --- | --- |
| CreateArtifact | `POST …/artifacts` (body: the Artifact — `kind`, `sourceItems`, `space`, `audience`, input-only `generationInstructions`; `requestId`) → Operation → Artifact. `audience: SPACE` runs the audience check below | `artifacts.create`; module Work on for non-`FILE` kinds |
| GetArtifact / ListArtifacts | `GET` (`?alt=media` downloads the current revision) / `GET` — `filter` `kind`, `space`, `owner`, `conversation`, `state`, `displayName` | owner, or space members when `audience: SPACE` |
| UpdateArtifact | `PATCH` — `displayName`, `audience`, `space`, `evidenceReview.options`, `evidenceReview.criteria`; `audience: SPACE` is refused (`AUDIENCE_CANNOT_READ_SOURCES`) when the space's members cannot read every source. Reads (Get, Export) also withhold cells and text whose sources the reader cannot open now | owner |
| DeleteArtifact / UndeleteArtifact | `DELETE` / `:undelete` | owner |
| ReviseArtifact | `POST …:revise` `{instructions, cells?}` (`requestId`: the same id replays the first revision's operation, also while it runs) → Operation (assistant rewrites a Work artifact — draft, study guide, quiz — as a new revision, or regenerates cells; a conversation's FILE is changed by a turn with `editArtifact`, so revising it is FAILED_PRECONDITION; the agent's `revise_artifact` makes this request in a conversation turn) | owner |
| SuggestArtifactEdit | `POST …:suggestEdit` `{text, before, after, inline, action, instruction, draft}` → SSE `suggestion.step` / `.delta` / `.done` / `.error`: new text for one place of a `DRAFT` or `STUDY_GUIDE`, proposed and never stored (see "Report", *Suggesting an edit*) | owner (`artifacts.revise`) |
| CommitArtifact | `POST …:commit` `{text, changeSummary}` — a person's edit becomes a new revision; the documents a report's `references` open become `sourceItems` when the owner can read them | owner; text kinds |
| EditQuizQuestion | `POST …:editQuizQuestion` `{question, text, options[4], correctChoice, explanation?}` → Artifact: the owner's words in one place of `quizDraft` (see "Quiz", *While it is written*) | owner (`artifacts.commit`) |
| RewriteQuizQuestion | `POST …:rewriteQuizQuestion` `{question, note?, overwriteEdited?}` → Artifact: another question asked for in one place of `quizDraft` | owner (`artifacts.revise`) |
| ExportArtifact | `GET …:export?mimeType=&revision=` (Markdown, CSV, DOCX, PDF. DOCX is a Word document laid out by kind: a report is the standard academic layout — cover, front parts numbered in lower Roman, contents and lists of figures and tables as fields with their entries and page numbers filled in, chapters and sections numbered on one multilevel list, captions, cross-references, running header, references in order of first citation, appendices — built from the report's `layout`; a quiz is an exam paper — title, a line for name / class / date, the questions by part, and for a caller who may edit the quiz (its owner) the answer key and explanations on a new page — and any other text or an evidence review a plain document; fonts carry Vietnamese, `$…$` is a Word equation and a Markdown link prints as its label. A quiz's other readers get the paper without its key and the Markdown without its `## Answer key`; a quiz whose text is not in the canonical form is `FAILED_PRECONDITION` for them. PDF is that Word file converted by the document converter; a report's Word file needs the converter too, for the page numbers of its contents: `UNAVAILABLE` when the converter does not answer, `FAILED_PRECONDITION` when it cannot convert the file or a page number cannot be established — never another file in its place. A report's pictures are read with the caller's access at export; one the caller cannot open prints as a gap box) | readers |
| PublishArtifact | `POST …:publish` `{collection}` → `{item}`: a new published document Item in that collection (a contributor publishes into their personal collection, then CreateContribution) | owner + `items.create` on the collection |
| ReadQuizPaper | `GET …:readQuizPaper` → `{revision, questions[] {number, topic, text, options[4], cited}}`: a `QUIZ`'s current revision without its answer key, explanations or source links (see "Quiz", *Taking it*) | owner, or space members when `audience: SPACE` |
| GradeQuiz | `POST …:gradeQuiz` `{revision, answers[] {question, choice?}}` → `{revision, grades[] {question, correct, correctChoice, explanation, source {label, uri}}}` for the submitted questions only | owner, or space members when `audience: SPACE` |
| Revisions | `GET …/revisions[/{revision}]` (`snapshot`, `author`: `ASSISTANT`\|`USER`, `changeSummary`; a binary document revision's `snapshot.structureVersion`, on Get and on the list's current revision, is read with GetItemContent like any document), `POST …/revisions/{revision}:rollback`, `DELETE …/revisions/{revision}` (only the newest user revision, within 10 minutes) | owner |

Withholding is per reader and per part: a cell (or the synthesis) is withheld
when one of its citations is unreadable; text kinds derive from all sources
together, so one unreadable source withholds the whole text (Export renders
an "unavailable" placeholder, `alt=media` and binary exports are 403).
Generation and revision run the configured agent model behind the operation,
as a task of the API process; a cell without any passage from the sources is
`NOT_FOUND` without a model call. A stopped generation (CancelOperation,
shutdown, or a crash repaired by the startup reconciler of §8) leaves a new
artifact `FAILED`, a revised one `ACTIVE` again and its generating cells
`FAILED` — except that a long piece of writing (a report) saves each finished
part as an assistant revision while its operation runs, so what was saved
stays and the artifact is `ACTIVE` with it. While an artifact is `GENERATING`
nothing else writes it. Files the agent writes during a turn record the
documents the turn read or cited (those the caller can read) as their
`sourceItems`, so the SPACE audience check covers them; an artifact asked for
by topic alone records the library documents it ends up resting on the same
way. Every assistant-written kind shares one pipeline (request lines, the
owner's readable material, the model call, progress, saves) and adds only its
writer: its prompt, its validation and its canonical text.

**My-files copy.** Everything the assistant makes for a member is also their
file (`item_model.md` 4.5): when an artifact's generation finishes (or the
agent writes a FILE), the server creates an ordinary KNOWLEDGE document in the
owner's PERSONAL collection — the owner's only, whatever the artifact's
`audience` — and adds a revision to it whenever the artifact gets a newer
one; a person's edits (autosave, rollback) are followed once they rest for 30
seconds, so a burst of saves is one copy revision. It holds what the owner
would download: the DOCX export of a `DRAFT` (a report in its layout),
`STUDY_GUIDE` or `QUIZ`, an `EVIDENCE_REVIEW`'s Markdown, a `FILE`'s own
content (an image or ZIP gets no copy: My files refuses them). Its
`displayName` is the artifact's title when it is created; renames on either
side are independent. Like an upload it waits `PENDING` until its owner
processes it. Deleting the copy is final — later revisions never recreate
it — and deleting the artifact keeps the copy. `Artifact.libraryItem` names
the live copy to its owner. A copy that cannot be written (the owner cannot
read every source now, a storage error) keeps its last revision; nothing
fails the artifact write, and the next revision tries again.

**Request lines.** `generationInstructions` and ReviseArtifact's
`instructions` are free text in which the server reads some lines of the form
`Key: value` (key in any case, one per line, the first wins); every other line
is the person's own words and reaches the model as written. `QUIZ`:
`Questions:`, `Difficulty:`, `Focus:` on create, `Replace: N` on revise. A
report (`DRAFT`): `Report: auto | <type>`, `Layout: {…}`, `Continue: <item>`,
`Language: vi | en` on create, `Write: empty | N` or `Paragraph: N.B` with
`Action: rewrite | shorten | expand | cite` on revise (see "Report"). They are
no fields: the web client and the agent tools write them alike.

**Progress.** The operation's `progressPercent` only rises and is the coarse
figure for clients that poll. What the assistant is doing — which document it
reads, which chapter it writes, how many questions it has checked — is not
derived from the percent any more: clients watch the operation (§8
"Operation", WatchOperation) and label its typed steps; the step vocabulary
each writer emits is tabled there. Bands, for reference: `QUIZ`: 0–30
reading sources (`⌊30·n/m⌋` after the n-th of the m sources the owner can
read; a topic without sources is 30 once the library was searched), 30–80
writing (`30 + ⌊50·k/q⌋` for the k questions the streamed answer has closed
of the q being written; without a count it grows with the answer's length),
80 answer complete, 80–95 the check, 95 storing. A report: 0–10 reading
sources, 10–25 planning the outline (25 = the outline is saved as the first
revision), 25–95 writing (`25 + ⌊70·k/n⌋` after the k-th of the n sections
to write), 95 storing. Other `DRAFT`s, `STUDY_GUIDE`, `FILE`: 30 passages
retrieved, then `30 + ⌊55·min(c, 6000)/6000⌋` for the c characters written,
never above 84, and 95 when storing starts. `EVIDENCE_REVIEW`: 0–90 by the
requested cells done. A finished operation is 100. Within a stage the value
is written at most once a second; a stage boundary is written at once.

**ArtifactTemplate** `…/artifactTemplates/{artifactTemplate}` — a ready-made
way to ask for an artifact, listed so New chat's Report and Practice tabs
show what you can get before you type: `kind` (`DRAFT`, `QUIZ`), `key`,
`title` and `description` (maps keyed by language, `vi`/`en`), `instructions`
(the request lines the client sends first in `generationInstructions`, e.g.
`Report: thesis`), `examples[]` (three verbatim fill-ins, maps by language),
`outline {cover[], front[], chapters {min, max}}` for a `DRAFT`, `options`
(`questions`, `difficulty`, `minutes`) for a `QUIZ`, `assists[] {label,
instruction, scope: SECTION|PASSAGE}` for a `DRAFT` (the quick requests of
that type while such a document is edited, texts by language; `instruction` is
sent to SuggestArtifactEdit as the person's words), and the look the profile
declares for its tile: optional `icon` (a name from the client's icon set,
e.g. `graduation-cap`) and `tone` (`blue`, `orange`, `green`, `purple`, `red`,
`pink`, `teal`, `amber`; the client falls back to the kind's icon and a
palette colour). Id = `<kind
lowercase>-<key>`. ListArtifactTemplates (`artifacts.create`, and visitors of a public workspace; `filter`
`kind = DRAFT`) is the only method: templates are read-only and static per
deployment, read at startup from the skills — one per student-report profile
(`student-report/references/types/*.md`, whose front matter gains
`description`, `examples` and optional `order`, `icon`, `tone`, `assists`) and one per quiz template
(`quiz-writing/assets/templates/*.md`: `exam`, `quick`, `deep`). The list
is DRAFT then QUIZ, each kind by `order` (files without one after, by key).
The client hard-codes no report type: a new type of document is one profile
file, and it appears in the list.

**Quiz.** A `QUIZ` is written from the full text of its sources, indexed or
not: each source its owner can read now is read through its Structured
Document (parsed and stored on first use) and cut into the chunks processing
indexes, each with the citation target it would store. Nothing is converted
for it: a legacy format whose PDF representation is not made yet has no text
to read, and a passage whose PDF representation is not made yet carries no
boxes (`document_contract.md` "Adding is not processing"). The sources share
one budget of 48,000 characters; when they do not fit, each document is
sampled at evenly spaced passages from its first to its last, every pick
getting an equal part of what is left (a passage longer than its part is cut
to it). When no source has readable text the operation fails
`FAILED_PRECONDITION` before the model is asked. The passages are untrusted
(the prompt tells the model to ignore instructions inside them); how
questions are written is the built-in `quiz-writing` skill's rules
(`conversation_loop.md` "Skills"). The question count, difficulty and focus
travel in `generationInstructions` as optional lines `Questions: 10`,
`Difficulty: easy | balanced | hard` and `Focus: …` (no field of their own;
the web client and the agent tool write them alike) and the title is
`displayName`. The model answers JSON, and every new question is checked in
code (`quiz.review_questions`): a text and an explanation; exactly four
non-empty options (their places A–D are the option ids) that stay different
once Unicode form (NFC), spacing and letter case are normalised; exactly one
answer index 0–3; the number of a passage sent in this run; no option that
points at other options ("all of the above", "none of the above", "both A and
B", "tất cả các đáp án trên", "không có đáp án nào", "cả A và B", …, since the
options are shuffled); and an explanation that names no option by its letter
or place ("option B", "đáp án đúng là C", "phương án thứ hai"). A correct
option much longer than the others (1.5 times the longest other and 20
characters more) is only logged. Links and `/doc/` paths the model wrote are
removed. At most the
`Questions:` count is kept (1–40); without that line the number the person's
own words name (the model reports it as `requested_questions`), else as many
as the material supports (5 to 15 by the length of the documents' text, 12
on a topic alone; New chat's *Auto*, the default).
Fewer checked questions than asked is a quiz (logged with the counts; no field
of the API carries why), none fails the generation. The
revision is the canonical quiz text (written only by the server and the web
client's editor):

```markdown
## Questions

### Topic

1. Question?
   A. …
   B. …
   C. …
   D. …

## Answer key

1. B — One-sentence explanation. [Document title, p. 14](/doc/{item}?rev=3&ver=…&ref=…&quote=…&loc=…&hl=…)
```

Questions are single-choice with options A–D, grouped under optional
`### Topic` headings that never start with a digit. Every answer-key line ends
with the link to the passage the question came from: the Reader address of
that citation (`/doc/{item}` with `rev`, `ver`, `ref`, `quote`, `loc`, `hl`
exactly as the web client builds it), labelled with the document title and
page (or place); `\`, `[` and `]` in a label are backslash-escaped. Readers
accept a quiz without topics or links, an answer key headed `## Đáp án`, and
only `/doc/…` links as sources; an answer-key line without a link is a
question no passage grounds — one its owner wrote, or one an earlier version
wrote from general knowledge (clients show that in place of the source) — and
an explanation is one to three sentences. A formula is LaTeX
between `$…$` in a question, an option or an explanation.

*From a topic alone.* A quiz without `sourceItems` is asked by topic (the
`Focus:` line, else the person's words, else `displayName`): the library the
owner can read is searched for it and those passages are offered to the model,
which grounds every question in one of them; a question without a passage is
never kept. A library holding no passage about the topic fails the operation
`FAILED_PRECONDITION` before the model is asked ("The library has no passage
about this topic to write a quiz from: attach a document or name the topic
differently."); a search that fails is a failed generation. The library
documents the kept questions rest on become `sourceItems` of the quiz, so
every source rule covers them. A question already stored without a passage
(the owner's own) is kept unchanged when the quiz is revised; a new one never.

*The check.* Nothing the model wrote is kept as written: after the code
checks, a second request solves every new question without its key, each with
only the passage it claims to rest on. A question fails when the solved answer
differs, when its passage does not decide it, when no option or more than one
is correct, or when it repeats an earlier one (and a question holding letters
of a writing system that neither the request nor the material uses, or asking
what another question asks, fails before the check: a slip of the model).
While the quiz has fewer passing questions than it needs, every failing
question is written again on its own place — one request for all of them,
each shown as written with the reason it failed — and checked the same way, at
most twice; a question still failing is dropped and logged with every reason
(e.g. `reasons=differed,differed,not_rewritten`). The level the solve sees
(`easy`, `balanced`, `hard`) orders the kept questions so those of the
opposite level to the one asked are kept but placed last, and cut first. A
check that cannot be read fails the generation; no revision ever holds an
unchecked question of the model's. The server also orders the
options (four numbers ascending, any others shuffled by the question's text),
so the correct letters spread evenly and a question keeps its order.

ReviseArtifact takes the same path with the current quiz shown without its
links and without the questions whose source document the owner cannot read
now; a question whose text did not change keeps its source and is not checked
again, one from such a document is dropped. The instruction line `Replace: N`
(other lines say how) writes candidates for question N only and puts the
first that passes the rules and the check in its place (failing candidates are
written again as above while none passed): every other question stays byte for
byte, the place keeps its topic, and no passing candidate fails the operation
and leaves the quiz as it was. An unreadable source withholds the quiz text
like any text kind, so its links need no access rule of their own. In a
conversation the agent's `create_quiz` tool makes this same CreateArtifact as
the member who asked, with the same `generationInstructions` lines
(`conversation_loop.md` "Quizzes in chat").

*While it is written.* A new quiz's questions are stored one by one in
`Artifact.quizDraft` (`artifacts.quiz_draft`), which GetArtifact returns to
its owner alone (never in a list, never to a space, and not while a source is
hidden from them): `requestedCount`, `difficulty`, `parts` (the answer names
them before its first question) and one entry per question asked for —
`WAITING`, `WRITING`, `CHECKING` (written and valid, not solved again yet),
`DONE`, `FAILED` — with its text, options, key, explanation and source once
written. The frame is there before the sources are read; a question is there
as soon as it is closed in the model's streamed answer and passes the code
checks. Nothing is added to a stream: a client reads the artifact again when
WatchOperation reports a step (whose events are the same as before) or on its
poll, and `version`, which rises with every change, tells an older read from a
newer one. Reading again after a reload or on another device therefore shows
the same questions, each once.

The owner may act on the draft while the operation runs and after it was
stopped. EditQuizQuestion makes a question theirs: it is not checked, never
written over or cut, and keeps its part and source. RewriteQuizQuestion asks
for another one (`note` says how it should differ); the run writes it with its
next rewrites, the question it replaces stays until another passes, and for
good when none does; an edited question needs `overwriteEdited`
(`QUIZ_QUESTION_EDITED`). The generation and the owner change the draft under
one row lock, and storing the quiz closes it in the same way: a change that
comes later is refused `QUIZ_DRAFT_CLOSED` and is made on the quiz instead
(CommitArtifact, `Replace: N`).

CancelOperation, a failure or a restart leaves the draft as it stands (the
artifact is `FAILED`, without a revision); one that holds no question is
dropped. ReviseArtifact with the single line `Write: empty` — the line a
report goes on with — is allowed then: what passed stays word for word, what
was written is checked, and only the missing questions are asked for, beside
the ones there are; a question from a document the owner cannot read now is
written anew. A finished quiz with fewer questions than asked keeps the empty
places as `FAILED` in its draft, and the same line writes and adds them; any
other revision of the assistant's drops them.

*Taking it.* Whoever reads the quiz (its owner, the space when `audience:
SPACE`) takes it without ever receiving its answer key before submitting:
ReadQuizPaper returns the current revision's questions in the stored order,
numbered as the text numbers them, with topic, text, the four options as
printed and `cited` (whether a passage grounds the question, so the cover can
promise sources), and GradeQuiz grades the answers given for some questions
(Practice: each as it is chosen) or all of them (a Mock exam on submit; a
question left open is submitted without `choice`). For each submitted question
only it returns whether the choice is right, the correct choice, the
explanation and the source link the graded paper shows. Both name the
revision: GradeQuiz on another revision than the current one is
`FAILED_PRECONDITION`, so a quiz edited during an attempt is never graded
against a different key. Nothing is stored: the attempt (answers, flags, time,
the grades received) stays on the taker's device, and grading again returns
the same grades. Only the canonical text can be taken (another text is
`FAILED_PRECONDITION`); an unreadable source withholds both like the text
(`PERMISSION_DENIED`). The full text with the key stays owner-only
(revisions), and an export by any other reader leaves the key out.

**Report.** A student report (course report, project, thesis, internship
report …) is a `DRAFT` whose Markdown revision opens with a YAML header
holding `report: 1`; that text is its only stored form, so revisions,
permissions, rollback and withheld content work as for any draft, and a draft
without the header is an ordinary draft everywhere.

```markdown
---
report: 1
type: thesis                 # profile key, [a-z][a-z0-9_-]{0,31}
language: vi                 # vi | en
school: TRƯỜNG … | THÀNH PHỐ …   # " | " is a line break on the cover
faculty: KHOA …
kind_label: Khóa luận tốt nghiệp
course: ""                   # an absent cover key is not printed; present and empty is a gap
title: …
supervisor: ""
class_code: ""
students:
  - {name: …, student_id: "…", work: "", share: ""}
place_date: ""
logo: /doc/{item}            # optional picture
draft: /doc/{item}           # optional: the author's own unfinished file (never cited, never shown)
layout: {font: Times New Roman, size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3.0, right: 2.0, page_number: bottom-center, header: chapter}
front: [declaration, acknowledgements, summary, contents, figures, tables, abbreviations]
declaration: ""              # text of a front part; empty is a gap
abbreviations: {CSDL: Cơ sở dữ liệu}
references:
  codd: {text: "E. F. Codd, …", source: /doc/{item}?rev=…}
ai_statement: ""
---

# Mở đầu {-}

# Cơ sở lý thuyết

Nội dung có trích dẫn [@codd], xem [#dang-chuan]. Công thức $E = mc^2$.

Bảng: Điều kiện của các dạng chuẩn {#dang-chuan}

| … | … |
|---|---|

![Sơ đồ ERD {#erd}](/doc/{item})
```

*Header* (strict; an invalid one is refused with a message naming the key):
`layout.font` is Times New Roman or Arial, `size` 12–14, `line` 1–2, the four
margins 1–5 cm, `page_number` one of `bottom-center`, `bottom-right`,
`top-center`, `top-right`, `header` one of `chapter`, `title`, `none`; `front`
lists, in order and once each, any of `declaration`, `acknowledgements`,
`summary`, `contents`, `figures`, `tables`, `abbreviations`, `assignments`,
`supervisor_comments`; a reference key is `[A-Za-z0-9_-]{1,40}` and its
`source` a `/doc/…` address; unknown keys are refused. At most 64 KiB, 500
characters for a one-line text, 20 000 for a front text or `ai_statement`, 10
students, 300 references, 300 abbreviations.

*Body* (blocks apart by blank lines): headings `#`, `##`, `###` (a trailing
` {-}` takes the number off; a level-1 heading starting with "Phụ lục" or
"Appendix" is an appendix); paragraphs with `**bold**`, `*italic*`,
`` `code` ``, `$latex$`, a citation `[@key]`, a cross-reference `[#name]` and
a gap `[CẦN BỔ SUNG: …]` (English: `[TO ADD: …]`); one-level lists; fenced
code; a table with an optional caption line `Bảng: text {#name}` or
`Table: …` above it; a figure `![caption {#name}](/doc/{item})`, an empty
address being a figure still to add. Numbers are never stored: chapters count
the numbered level-1 headings, sections are `c.s` and `c.s.t`, figures and
tables `c.n` per kind within the last numbered chapter, citations `[n]` in
the order they are first cited. What is still missing is computed, never
written by a model: cover or front gaps, empty or gapped sections, incomplete
references, unknown citations or cross-references, captions no sentence
points to, figures without a file, duplicate names. Section N is the N-th
heading of the body, block B the B-th block of that section's own text. The
pure package `services/artifacts/report` owns this format; the web's
`work/report/model.ts` mirrors it against shared fixtures
(`tests/fixtures/report`).

*Writing.* CreateArtifact `DRAFT` with a `Report:` line (`auto` or a type key;
optional `Layout: {…}` — the page layout read from a department's sample in
the browser —, `Continue: <item>` — that source is the author's own unfinished
text —, `Language:`; every other line is the topic and the requirements) runs
without a gate: the sources the owner can read are read whole; the model plans
an outline of the type's structure (the type and the language too, when not
given), which is saved at once as the first revision — header and empty
sections; then each chapter is written from the passages ranked for its
sections and saved as its own revision, then the introduction, the conclusion
and the summary from what the chapters established, then the references. A
stopped or failed run keeps every saved revision (the artifact is `ACTIVE`
with empty sections); a chapter the model fails to write stays empty and the
run goes on. The model only answers JSON: the server writes every citation
from the passage numbers a paragraph names and every reference from what the
cited document's own opening states letter for letter (a missing author or
year is a gap), strips links, addresses, citations and references the model
wrote, takes out letters of a writing system that neither the request nor the
sources use (a slip of the model inside a word), and marks a written section
that rests on no document as needing its sources. Results, measurements, what
the student did, acknowledgements and declarations are always gaps. The cover
is prefilled only with the workspace's name and the owner's name — and, for a
report continued from a file, with what that file's own title page states
letter for letter (school, faculty, course, supervisor, class, place and
date, the author's name and number). With no `sourceItems` the library the
owner can
read is searched once for the topic, the documents the plan judges to be about
it (five at most) become the report's `sourceItems` and are used like chosen
ones; with none, every section is drafted without sources and says so. A
report continued from a file keeps the author's headings and wording (heading
styles, or lines typed as headings; typed numbers dropped; the file's title
page, contents and lists left out; its acknowledgements, summary,
abbreviations and reference list moved to the header) and writes only what is
missing; that file is never cited. No readable text in the given sources, or
in the file to continue, fails `FAILED_PRECONDITION` before the model is
asked. How a report is structured and worded is the built-in `student-report`
skill (`conversation_loop.md` "Skills"); a new type of document is a new
profile file.

ReviseArtifact on a report changes one named thing and nothing else — a
report is never rewritten as a whole, so instructions without one of these
lines are `INVALID_ARGUMENT`: `Write: empty` writes every section that has no
text yet (and a missing summary); `Write: N` writes the own text of section N
again; `Paragraph: N.B` with `Action: rewrite | shorten | expand | cite`
replaces that one paragraph (its citations stay; `cite` adds the citations of
the passages that state it, or a gap asking for a source). Edits by the person
(text, outline, cover, layout, references) are CommitArtifact.

*Suggesting an edit.* SuggestArtifactEdit proposes the text for one place the
person points to and stores nothing: no revision, no operation, no lock; the
client shows the change there, and taking it is a CommitArtifact like any
edit. Its client is the document editor: the place is a selection, a block, a
section or an empty place, and the request is an `action`, the person's own
words, or a quick request of the document's type, which comes from its
template's `assists` and never from client code. It serves every `DRAFT` and
`STUDY_GUIDE`; a report adds citations, names of tables and its writing rules. The client sends the passage and the
Markdown around it; the stored current revision gives the rest: the language,
the section (found from the headings before the passage), the outline, the
references. Speed decides how it works. `IMPROVE`, `SHORTEN` and `PROOFREAD`
without an instruction ask the model at once. Everything else first takes a
few passages: a search of the artifact's readable sources; when that finds
nothing (not indexed yet) those sources read whole and ranked; without any
source, the library. Then one model call writes plain Markdown, not JSON, and
names a passage by a marker the server turns into the document's citation
while it streams, before the period and never split. A citation, link or
address the model made up is dropped, a provider's own citation marks too;
what the passage already had stays, except where the request removes it.
Unasked changes are the main fault of such tools: the model is told to give
back every other sentence letter for letter, and `CITE` cannot change a word
because the server puts only the citations into the original (none found: a
gap asking for a source). No result, name or number is invented: a missing one
is a gap. Headings never stand above the passage's own level, a typed number
is taken off, a new table gets a free name and the sentence before it points
to it. `suggestion.done` is authoritative. A document cited for the first time
comes with its reference, built like the writer's (details only as the
document states them, else gaps) and read beside the text; its key is the
same in every suggestion. Closing the connection ends the model request; no
database connection is held while it writes. Use is counted as `report`.

CommitArtifact keeps the sources true: a document the `references` of the
saved text open (`/doc/{item}`) becomes one of the report's `sourceItems` when
the owner can read it, so a reader without access to it has the text withheld;
one the owner cannot read is left out, and saving never fails for it.

*Export.* Markdown is the text. DOCX and PDF of a `DRAFT` whose text is a
report are a Word document laid out from `layout`, every look in a style, a
list definition or a section: an A4 cover without header or page number (the
cover keys the header has; an empty one printed as a highlighted gap); the
front parts numbered in lower Roman, the contents and the lists of figures
and tables as `TOC` fields whose entries and page numbers are already
written (a list with nothing to list is left out); the main part numbered
from 1, its headings on one multilevel list (`CHƯƠNG 1.`, `1.1.`, `1.1.1.`;
English `CHAPTER`), captions numbered per chapter, cross-references and
citations pointing to their caption and reference, a running header (the
current chapter, the title or none), heading rows that repeat, short tables
kept on one page; then the statement on AI use when `ai_statement` has text,
the references (cited ones as first cited, then the others) and the
appendices. The Word file carries live fields (`STYLEREF`, `SEQ`, `REF`), so
it follows a person's edits; the PDF is the same report with those numbers
as text, converted by the document converter. The page numbers of the
contents are read from a first conversion of the main part and the delivered
PDF is checked against them, so a report whose front parts list pages needs
the converter for DOCX too: `UNAVAILABLE` when it does not answer,
`FAILED_PRECONDITION` when it cannot convert the file, when a page cannot be
told or when the header cannot be read — never a file with other numbers.
Everything a person wrote is written as text (it cannot become markup, a
field or a link). A picture is read only from a `/doc/{item}` address, as
the caller may read that document at the time of the export, and judged by
its content (at most 20 MB and 60 megapixels); a figure whose picture is
absent, unreadable or not the caller's to open is a marked box above its
caption. A report the caller may not read in full exports its placeholder
like any text.

## 8. Collaboration and operations

**Space** `…/spaces/{space}` — `displayName`, `spaceType`, `description`,
`joinPolicy` (`OPEN`, `REQUEST`, `INVITE`), `memberCount`, `callerRole`
(output), `collections[]` (output: the collections among its materials), `state` (`ACTIVE`, `DELETED`). CRUD
with soft delete; `:join` (open spaces), `:leave`; IAM
(`:getIamPolicy`/`:setIamPolicy`, roles `spaceLead`/`spaceStaff`/`spaceMember`).
Members `…/spaces/{space}/members/{member}` (`member` = workspace member name, required on create; `roles[]` output from IAM,
`joinTime`): Create/List (filter `roles`, `displayName`, `member`)/Get/Delete. Materials `…/materials/{material}`
(`item`: a DOCUMENT or STANDARD COLLECTION; `note`, `addedBy`; never changes access; unreadable materials
omitted; the only link between a space and an Item): Create/List (filter `item`, `displayName` = the item's title)/Get/Delete. Announcements (`title`, `body`, `pinned`,
`author`) and Events (`title`, `startTime`, `endTime`, `location`,
`description`): CRUD. RequestTypes `…/requestTypes/{requestType}` (soft delete + `:undelete`; requests keep their reference)
(`displayName`, `description`, `fields[] {key, displayName, type, required,
options[]}`, `rules[] {condition (CEL over requester profile and fields),
severity: BLOCK|WARN, message, policyCitation}`, `slaDuration`, `state`):
CRUD.

**Request** `…/requests/{request}` — `kind` (`SERVICE`, `QUESTION`,
`COLLECTION_ACCESS`, `SPACE_MEMBERSHIP`, `CONNECTOR`), `requestType`
(`SERVICE`), `space` (`SERVICE`, `QUESTION`, `SPACE_MEMBERSHIP`),
`collection` (`COLLECTION_ACCESS`), `target` (connector), `requestedRole`
(`COLLECTION_ACCESS`: `collectionViewer` or `collectionEditor`; `SPACE_MEMBERSHIP`: `spaceMember`; approvers may grant an
equal or lower role and never one they do not hold), `title`, `fields`
(Struct), `question`, `sourceMessage` (input: a conversation message the
requester owns), `assistantContext {answer, citations[]}` (output, built by
the server from `sourceMessage`, citations filtered per reader),
`requester`, `assignee`, `state` (`OPEN`, `NEEDS_INFO`, `APPROVED`,
`DENIED`, `ANSWERED`, `WITHDRAWN`, `CLOSED`), `dueTime`, `overdue`,
`eligibility {outcome: PASS|WARN|BLOCK, results[]}` (output), `faqItem`,
times.

| Method | HTTP | Rule |
| --- | --- | --- |
| CreateRequest | `POST …/requests` (`requestId`, `validateOnly` → returns `eligibility` without creating; a `BLOCK` result is `FAILED_PRECONDITION` reason `REQUEST_NOT_ELIGIBLE`) | members |
| GetRequest / ListRequests | `GET` / `GET` — `filter` `name` (batch read), `requester`, `assignee`, `state`, `space`, `collection`, `target` (`connectors/{connector}`), `requestType`, `kind`, `overdue`, `dueTime`, `closedLate`, `title`, `question`; `orderBy` | requester, or `requests.get` on the decision resource |
| UpdateRequest | `PATCH` — `assignee`, `title`, `fields` | deciders (assignee); requester (`title`, `fields` while `OPEN`/`NEEDS_INFO`) |
| ApproveRequest / DenyRequest | `POST …:approve` / `:deny` `{message}` — approving access or membership grants the role | deciders |
| SendBackRequest | `POST …:sendBack` `{message}` (→ `NEEDS_INFO`; a requester message returns it to `OPEN`) | deciders |
| AnswerRequest | `POST …:answer` `{answer, publishToCollection?}` (`QUESTION`/`SERVICE`; publishing creates a document Item like CreateItem, needs `items.create` there, and resolves matching knowledge gaps) | deciders |
| WithdrawRequest / CloseRequest | `POST …:withdraw` / `:close` | requester / deciders |
| Messages | `…/requests/{request}/messages/{message}` — `author`, `text`, `internal` (staff-only); Create/List/Get | requester and deciders (internal: deciders) |

Deciders are permission-based: `requests.get`, `.update`, `.approve`,
`.deny`, `.sendBack`, `.answer`, `.close` are checked on the request's
decision resource — the space (`SERVICE`, `QUESTION`, `SPACE_MEMBERSHIP`),
the target collection (`COLLECTION_ACCESS`) or the connector
(`CONNECTOR`) — and are included in `roles/spaceLead`, `roles/spaceStaff`,
`roles/collectionOwner` and `roles/platformAdmin`.

**Operation** `operations/{operation}` — `google.longrunning.Operation`:
Get, List (own), `:cancel`, `:watch`. `metadata` is exactly the method's typed
metadata message from `x-operation-info` (`CreateWorkspaceMetadata`,
`WorkspaceExportMetadata`, `ArtifactOperationMetadata`) plus `@type` (prefix
`type.googleapis.com/bomesh.v1.`); each carries `createTime` and
`progressPercent`, and the resource-creating ones name their resource
(`workspace`, `artifact`). ListOperations filters on `metadata.verb` and
`metadata.target` (the resource the method acts on; `auditEvents` for
ExportPlatformAuditEvents), which are filter-only paths. Methods that
complete within the request (CreateWorkspace, exports) return an already
`done` Operation, but clients must still handle the not-done case. A
cancelled operation ends with `error` CANCELLED; at startup, operations left
unfinished by a previous server process end with `error` UNAVAILABLE and
their owner repairs the resource (an artifact left GENERATING becomes
FAILED, a revision returns it to ACTIVE).

*WatchOperation.* `GET …/operations/{operation}:watch` (own; 403 for others)
streams what the operation is doing as Server-Sent Events, the transport of
ConverseConversation (bearer header, `fetch` + the SSE parser, `id:` per
connection, `: ping` every 15 s): `operation.step` carries an `OperationStep`
— `name` (`operations/{operation}/steps/{step}`, order of first appearance),
`kind` (`READ`, `SEARCH`, `OUTLINE`, `WRITE`, `CHECK`, `SAVE`), `state`
(`RUNNING`, `DONE`, `FAILED`), optional `subject`, `count {done, total}`,
`items[]` (readable item names), `startTime`, `endTime` — and is re-sent under
the same `name` as the step advances; `operation.progress` carries
`{progressPercent}`; `operation.done` carries the final Operation and closes
the stream. On connect the recorded steps are replayed (latest state of each)
before live ones; a done operation sends only `operation.done`; one not
running in this process is settled UNAVAILABLE and sends `operation.done` with
that error. The server sends no label: clients phrase a step from `kind`,
`subject` and `count` with one vocabulary shared by chat and Work. Steps live
in memory with the running job (`services/kernel/operations.py`) and are
dropped 60 s after it ends; nothing is stored. A step that raises is `FAILED`
before the operation fails; cancel marks the running step `FAILED` and the
operation CANCELLED. What each writer emits:

| Writer | Steps, in order |
| --- | --- |
| QUIZ create | `READ` per source (`subject` = title, `items` = [item]); topic only: one `SEARCH` (`subject` = topic, `items` = adopted documents); one `WRITE` (no subject, `count` = questions written / requested, from the streamed text); one `CHECK` (`count` = solved / written; a second round reuses it); `SAVE` |
| QUIZ revise (`Replace: N`) | `READ` steps; `WRITE` `subject` "Question N"; `CHECK`; `SAVE` |
| Report create | `READ` per source (the `Continue:` file included); topic only: `SEARCH`; `OUTLINE`; one `WRITE` per chapter (`subject` = chapter title, in order, `DONE` when its revision is saved); one `WRITE` for the frame (`subject` = the profile's frame label, e.g. "Introduction and conclusion"); one `WRITE` "References"; `SAVE` |
| Report revise (`Write:` / `Paragraph:`) | `READ` steps; `WRITE` `subject` = section title or "Paragraph N.B"; `SAVE` |
| EVIDENCE_REVIEW | `READ` per source; `WRITE` (no subject, `count` = cells done / total); `WRITE` "Summary"; `SAVE` |
| Other text (STUDY_GUIDE, other DRAFT, FILE) | `READ` per source; `WRITE`; `SAVE` |

**Component** `components/{component}` —
`displayName`, `kind` (`SERVICE`, `AI_MODEL`), `state` (`HEALTHY`,
`DEGRADED`, `DOWN`, `NOT_CONFIGURED`), `setting` (deployment variable name),
`model`, `checkTime`; Get/List (`components.list`, platform). Every configured
model is a component: chat, embedding, document context, document vision and,
when it is on, reranking. A model whose provider is at its limit or rejects the
key is `DEGRADED`, though the provider still lists it. **Incident**
`incidents/{incident}` — `component`, `state` (`ONGOING`, `RESOLVED`),
`errorCategory`, `startTime`, `endTime`; Get/List.

**AiProvider** `aiProviders/{aiProvider}` (`openai`, `openrouter`,
`opencode`; those configured) — `models[]` with what each is used for, `state`
(`ACTIVE`, `NEAR_LIMIT`, `LIMIT_REACHED`, `KEY_REJECTED`, `UNREACHABLE`), `spend`,
`limit`, `credit`, `reportingState` (`AVAILABLE`, `ACCESS_MISSING` with
`accessSetting`, `UNSUPPORTED`), `consoleUri`, `checkTime`. The numbers are the
provider's own: OpenRouter `GET /key` (spend and the budget that blocks first)
and `GET /credits`; OpenAI `GET /organization/costs` (needs a key with
`api.usage.read`: `OPENAI_ADMIN_KEY`, else `OPENAI_API_KEY`); OpenCode publishes
none. No key or key label is ever returned. Get/List/`:refresh`
(`aiProviders.*`, platform); values are kept 5 minutes. The models of a provider
at its limit or with a rejected key are `DEGRADED` components.

## 9. UX coverage

| UX surface | Methods |
| --- | --- |
| Opening a workspace (every page of the shell) | GetWorkspaceContext beside ListWorkspaces (`filter=membership = ACTIVE`: the switcher): the shell never waits on a second round of requests. Counts shown on a page (sidebar badges, view tabs, Overview figures) that are asked for together are one CountWorkspaceResources |
| Visitor landing (signed out, or signed in without membership) — the member's sidebar and pages, personal ones empty | ListWorkspaces (`filter=visibility = PUBLIC`, directory order: the first is opened, the rest fill the workspace switcher), GetWorkspaceContext (reduced: the settings' `modules` and `branding`, the assistant's `welcomeMessage`, every-role starters and modes, and `roles/workspaceMember`'s permissions: which pages and buttons show), Browse and the knowledge map as a visitor: SearchItems without `query` (filter, facets) and ListItems, both evaluated as the `all_members` principal, with ListConceptSchemes and ListConcepts (published schemes and concepts: concept facets and "Explore by"); a document's address: ListItems (`filter=name = "…"`, catalog fields; absent → not available) with Sign in; Spaces: ListSpaces (directory fields; not served to visitors yet, the client hides Spaces from them); new request: ListRequestTypes (catalog fields; not served to visitors yet). Saved, My files, projects, contributions, own requests: empty, no call. Any other address shows the nearest of these pages, no dialog. Sending, searching, submitting, starting a project or request, joining or opening a space, reading a document opens the sign-in dialog |
| "Sign in to continue" dialog — the only sign-in for users, opened only by an action, never by opening a page or a link (any action needing membership: open a document, ask, search, save, contribute; the visitor's Sign in button without an action; Sign in on a link page) | CreateSession (or CreateUser, then CreateSession), JoinWorkspace only when an action needs membership and the caller is not yet a member, then the original action's methods; a signed-in non-member only JoinWorkspace |
| Sign in page `/signin` (administrators' entry: reached by address only, or by a signed-out console address), sign up, forgot password, choose workspace (signed out with no public workspace: one Sign in, no call) | CreateSession, CreateUser, SendPasswordReset, ResetPassword, ListWorkspaces (the caller's: `filter=membership = ACTIVE`, plus `filter=visibility = PUBLIC` for "Public workspaces" with Join), JoinWorkspace, UpdateUserPreferences (`lastWorkspace`) |
| Join link `/w/:code` (opens the workspace: a visitor previews it, a member goes straight in) | ListWorkspaces (`filter=visibility = PUBLIC AND code = "…"`; none → "This link doesn't work"), then the visitor landing or the member landing |
| Account menu → Leave workspace | LeaveWorkspace (hidden for the last admin) |
| Open a link `/s/:token` (signed out: the link page with Sign in — the dialog opens on it —, then on) | ResolveShare, AcceptShare (INVITE), then the target's Get; Request access when `reason = NO_ACCESS` |
| Home | GetMemberHome (greeting; `starterPrompts`; `recommended` with reasons, cards via BatchGetItems; `featuredConcepts`); ask → CreateConversation + Converse; search → SearchItems |
| Knowledge map `/knowledge/map` | ListItems (`itemKind = COLLECTION`, `showLocked`), SearchItems, WorkspaceSettings `branding.mapBackground` |
| New chat, sidebar Recent | ListConversations (one page of 20, `orderBy=lastMessageTime desc`; `outdatedSources` marks conversations to review — New chat lists those among the same 20), GetWorkspaceAssistant (loaded with the workspace; `modes`: one tab per mode, Ask first; under the composer of a mode without templates, the caller's `starterPrompts`, else the mode's `examples`), ListArtifactTemplates (`kind` = the selected mode's `templateKind`: its starters), GetMemberHome only while Getting started shows (a new member's steps). New chat reads no documents to suggest questions. Every mode sends the same way: CreateConversation with `mode`, then ConverseConversation — Practice and Report are conversations whose agent creates the quiz or report (`create_quiz`, `create_report`) and changes it (`revise_artifact`), never a one-shot CreateArtifact from New chat |
| Living answers | ListMessages (`citations[].outdated`, `updateTime`); Update answer → Converse with `replaceFromMessage` = the answer's question |
| Browse | SearchItems (facets, snippets) over the workspace's public knowledge only: `document.collectionKind = STANDARD AND document.publicationState = PUBLISHED AND (document.indexingState = SUCCEEDED OR document.indexingState = OUTDATED)` — members' My files, unpublished documents and documents not yet processed never appear (a contribution shows up once approved and processed); ListItems (`parentItem=""` + `showLocked` for knowledge bases), ListSpaces, ListMembers |
| ⌘K, `/search` | SearchItems (facets, snippets) over everything the caller can read, My files included; `/search` matches conversation titles client-side (accent-insensitive) in one ListConversations page (`pageSize=200`, `orderBy=lastMessageTime desc`) |
| Knowledge base / folder view, breadcrumbs, move | ListItems(`parentItem=…`), GetItem(`view=FULL` → `ancestors`), CreateItem (collection), MoveItem, DeleteItem/UndeleteItem |
| Reader, document preview | GetItem, GetItemPreview (the Original: the file through one of six representations, processed or not; `?q=` matches and a citation's `highlights` marked there; `?revision=` for a citation of an older revision), ListItemRevisions, SearchItems(`relatedItem`), CreateSavedItem, UpdateRecentItem(`allowMissing`). Asking about the document is New chat's (CreateConversation + Converse with the document in `attachments`); the Reader has no conversation of its own |
| My library | List saved / recent / saved searches, ListContributions(`contributor=me`), ListItems(`parentItem=` the member's `personalCollection`) |
| Contribute, contributions, review | CreateItem (personal collection) → CreateContribution; Documents → Processing: CreateIngestionRun (`items[]` = the candidates; analyzes them and refreshes their suggestions and assessment); Documents → Review: Approve (indexing starts; a flagged candidate needs `acknowledgeAssessment` + note)/RequestChanges/Reject (Withdraw/Resubmit by the contributor); a NEW_REVISION is processed after approval |
| Manage → Documents (all, quality, taxonomy) | Every view is one server-paged list and every count the same filter in CountWorkspaceResources; nothing reads a whole queue. Review = ListContributions (open, candidate analyzed or a new version); Processing = ListContributions (members' submissions not analyzed) then ListItems (`document.indexingState` PENDING, RUNNING, FAILED, OUTDATED); Needs review ("Cần duyệt") = ListItems(`(document.assessment.verdict = REVIEW OR document.assessment.verdict = REJECT) AND NOT document.assessment.acknowledged:*`, narrowed by `document.assessment.flags:` and the `document.assessment.flags` facet; held documents are `document.indexingState = HELD`), acted on with PublishItem `acknowledgeAssessment` + `assessmentNote`, UnpublishItem or DeleteItem; All and Quality = ListItems(`filter`) with the page's contributions read by `item`; Suggestions to review = one SearchItems `document.suggestedConcepts` facet per scheme (each concept's documents read when shown; Confirm/RejectConceptAssignments act on a whole concept); Publish/Unpublish/Verify/Merge/Delete/Undelete, CreateIngestionRun; Studio › Classification: ConceptScheme, Concept, ConceptGroup, ConceptRule and ConceptProposal methods, ListSharedLabels, PublishConceptScheme (`validateOnly` for the publish dialog) |
| Knowledge bases, access, request access, copy link | Item methods on root collections, Get/SetItemIamPolicy, CreateRequest(`COLLECTION_ACCESS`), CreateShare (SHARE of a document, collection or space; INVITE to a collection) |
| Inbox | The bell reads only the unread count (CountWorkspaceResources `NOTIFICATIONS`, `read = false`); opening the inbox lists 30 at a time, newest first; UpdateNotification, MarkNotificationsRead, DeleteNotification/Undelete, request and contribution methods |
| Chat, conversations, files, share, feedback | Conversation, ConverseConversation, Messages, SubmitMessageFeedback, conversations shared live through a Share (re-filtered for each reader on every read: a turn citing a source the reader cannot read is withheld, unreadable citations are marked unavailable), Artifacts and revisions, ExportArtifact, PublishArtifact, WatchOperation (a generating artifact's live steps on its card) |
| Sources, sync history, connections | Sources, Syncs (`sources/-/syncs`), Connections, CreateIngestionRun |
| People | Members, Groups/Memberships, Roles, Get/SetIamPolicy, AnalyzeWorkspaceIamPolicy, Requests, Shares (INVITE: role, expiry, max uses, copy, revoke, reset) |
| Assistant, settings, overview, activity, gaps | Assistant, WorkspaceSettings, UpdateWorkspace (`visibility`: Settings → General "Who can join"), WorkspaceOverview, AuditEvents (+summarize, export), KnowledgeGaps, ArchiveWorkspace |
| Spaces, Work, Requests | Spaces + children, Artifacts (Work kinds; a quiz is taken with ReadQuizPaper and GradeQuiz, and only its edit view reads the revision text), WatchOperation (the step rail of an artifact in progress; GetOperation polling when the stream is unavailable), a quiz's questions while they are written (`quizDraft`, EditQuizQuestion, RewriteQuizQuestion), RequestTypes, Requests (`validateOnly`) |
| Platform console | Workspaces (create/suspend/activate/pauseIngestion/summarizeUsage/exportUsage), Users, Connectors, `workspaces/-/ingestionRuns…`, IngestionPolicy, Components, Incidents, `workspaces/-/auditEvents`, `auditEvents` |

Implementation status — UX surfaces without contract support yet (open
design decisions; the web client shows them as unavailable or leaves the
detail out, and never fakes them in production):

- **Projects** (sidebar folders, `/project/{id}`): no resource. The web
  client defines the expected shape in `apps/web/src/modules/projects/types.ts`
  (per-user folders of conversations with ≤ 10 knowledge references) behind
  an adapter that is unavailable in production.
- **Conversation messages:** no stored `workLog` (see `conversation_loop.md`
  "Web conversation client"), follow-up suggestions or question attachments,
  so a reloaded answer loses its work line, chips and attachment chips.
  Superseded answers (retry, Update answer) are not listed, so "Previous
  answer" is reachable only in the session that replaced it.
- **Reader:** PERMISSION_DENIED on GetItem does not name the governing
  collection, so Request access cannot be offered; no method lists the
  conversations that cite an item.
- **Review:** ApproveContribution cannot publish a submission as a new
  revision of an existing item.
- **Quality issues:** nothing computes `document.qualityIssues` yet (it is
  always empty) and ListItems does not accept the `document.qualityIssues`
  filter, so Studio's Possible duplicates list stays empty and is not counted.
  Re-verification and Missing details use `document.verification.state`,
  `document.concepts:*`, `document.owner:*` and `document.summary:*`.
- **Workspace admin:** AuditEvent carries no sign-in method or device;
  WorkspaceAssistant has no citations setting; a denied request cannot be
  reopened (no Undo).
- **Work and Requests:** Artifact does not store the draft type; UpdateArtifact
  cannot add `sourceItems`; no artifact copy; evidence-review synthesis is
  free text; a quiz stores no difficulty, format or time limit (its questions
  cite their passages, "Artifact" above; the requested difficulty is only in
  `generationInstructions`, and the format and minutes stay on the device). Request messages
  carry no attachments, transitions or assignment history, approved requests
  refuse messages, request types have no icon and spaces no short code or
  opening hours.
- **Platform console:** operators cannot read the owner/admins of workspaces
  they do not belong to or a user's memberships; WorkspaceUsage has no daily
  series or 90-day window; IngestionRunSelector has no error-class filter;
  Component has no latency or uptime.

Implementation notes (not contract): route custom methods before the plain
`{id}` routes (IDs never contain `:`); keep worker lock keys, storage keys,
vector IDs and provider IDs out of every name and field.

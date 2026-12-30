# Authentication and Identity Contract

Status: target contract (`/api/v1`, OpenAPI tag Identity) used by the web
client. Method catalogue: `api_design.md` §3; schemas:
`openapi.yaml`.

Implementation status: sign-in throttling (`429`) is not implemented, and no
mail transport is configured, so password-reset emails are not sent. Of the
visitor preview (below), visitor throttling (`429`) is not implemented, and
ListSpaces and ListRequestTypes are deliberately not served to visitors yet
(Community is unfinished; visitors do not see Spaces): they answer visitors as
any non-member (`401` without a token, `403` with one).

## Multi-tenant access

Every request that reads or changes a workspace's data or acts in it is made
by an authenticated User who is an ACTIVE Member
(`workspaces/{workspace}/members/{member}`) whose IAM bindings grant the
needed permission. The only exception is the visitor preview of a public
workspace (below), which reads a catalog and nothing else; there is no
anonymous or guest session. Platform roles (`platformRole` `OPERATOR`,
`ADMIN`) are a separate scope and never grant workspace data access by
themselves.

A workspace is `PRIVATE` (members are added or invited by admins) or `PUBLIC`.
Public workspaces form a directory (`ListWorkspaces`
`filter=visibility = PUBLIC`) ordered by `memberCount` descending, then
`displayName`; its first entry is the default workspace a client without
membership opens. Any signed-in User may join a public workspace (`:join`),
which makes them an ACTIVE Member holding `roles/workspaceMember`, exactly as
if an admin had added them. Any Member may `:leave`, except the last workspace
admin.

### Visitor preview

A caller who is not an ACTIVE Member of an ACTIVE `PUBLIC` workspace — no
bearer token, or a signed-in User without membership there — is a *visitor*
of it. A visitor may call only:

- ListWorkspaces with `filter=visibility = PUBLIC` (optionally `AND code =
  "…"`) and GetWorkspace of that workspace (identity fields only: `name`,
  `uid`, `displayName`, `code`, `logoUri`, `visibility`, `memberCount`);
- ListItems and SearchItems **without `query`** (filter, facets, `orderBy`),
  evaluated with only the workspace's `all_members` grants (collection
  "general access", `item_model.md` §6) and limited to the Browse scope:
  `STANDARD` collections and their `PUBLISHED`, processed (indexed) documents.
  Items carry their catalog fields only (`displayName`, type, collection,
  `document.summary`, accepted concepts, times, the cover thumbnail); no
  snippets, content `references`, `showLocked`, `showDeleted` or
  `relatedItem`; facets on people, review data and spaces (`document.owner`,
  `document.suggestedConcepts`, `document.uncertainSchemes`,
  `document.assessment.flags`, `spaces`) count nothing; a filter may name
  (`parentItem`, `ancestors`) only items of that catalog, and `name = "…"`
  finds a document only inside it;
- GetWorkspaceAssistant, reduced to `welcomeMessage`, the every-role starter
  prompts and `modes` (so New chat greets the visitor with the member's tabs
  and example questions; sending a question needs membership);
- ListArtifactTemplates: the quick starts of those modes (static per
  deployment, no workspace data; generating needs membership);
- GetWorkspaceSettings, reduced to `modules` and `branding` (which pages
  exist, accent and map background);
- GetWorkspaceContext: the workspace, settings and assistant in those reduced
  forms and the permissions of `roles/workspaceMember`, without `member`;
- ListSpaces, the directory a member without any space role sees, with
  directory fields only (`displayName`, `spaceType`, `description`,
  `joinPolicy`, `memberCount`), and ListRequestTypes of those spaces
  (`displayName`, `description`, `slaDuration`; never `fields` or `rules`);
- ListConceptSchemes, GetConceptScheme, ListConcepts and GetConcept: the
  published schemes and their PUBLISHED concepts (no drafts), catalog fields
  only (`name`, `displayName`, labels, `definition`, `broader`, `related`,
  groups, `color`, `icon`, order, and `documentCount` over the visitor's
  catalog), so Browse and the map show concept facets and "Explore by";
- GetPredefinedRole, ListPredefinedRoles and the permission catalog
  (`roles/workspaceMember`: the client shows a visitor the pages and buttons
  a new member gets; a static catalog, no workspace data).

So a visitor sees the member's navigation and every page a new member sees —
personal pages (saved, My files, projects, contributions, own requests,
conversations) simply empty, with no call — and every action on them (submit
a document, start a project, make a request, join or open a space, ask,
search) asks to sign in. Everything else — content, preview, download, text
search (a `query` costs a model call and returns content snippets), space
contents, conversations, library, people, writes — needs membership: without
a token it answers `401 UNAUTHENTICATED`, with a token and no membership `403`
as before. A visitor never causes a model call and holds no grant beyond
`all_members`, so it sees exactly what any account would see right after
`:join`. Visitor calls are throttled per client address (`429`); they are not
audited per user. Making a workspace `PRIVATE` ends its visitor preview at the
next request.

Sessions carry no workspace. The workspace is explicit in every resource name
(`workspaces/{workspace}/...`), and membership plus permission are checked on
every request against that name. A request for a workspace where the caller is
not an active member is denied (`403`; `401` without a token), outside the
visitor preview above; there is no fallback workspace.

## Identity and session separation

- **User** `users/{user}`: the account (`email`, `username`, `displayName`,
  `state` `ACTIVE`/`SUSPENDED`, `platformRole`). `users/me` names the caller.
- **auth_identities**: credentials bound to a User, keyed by
  (`issuer`, `subject`): the local password identity and one row per external
  provider (Google today). An identity is never addressed by email alone.
- **Session** `sessions/{session}`: one sign-in (`user`,
  `authenticationMethod` `PASSWORD`/`GOOGLE`, `expireTime`, `lastSeenTime`,
  `state` `ACTIVE`/`ENDED`). `sessions/current` names the session of the
  presented token.

Sign-in mechanisms all create a Session; mechanism names never become URL
namespaces.

| Method | Auth | Purpose |
| --- | --- | --- |
| CreateUser | public | Sign up; `validateOnly` checks email/username only |
| CreateSession | public | Sign in with a typed credential |
| GetSession / ListSessions | own | Read current or own sessions |
| DeleteSession | own | Sign out (`sessions/current`) or end another own session |
| GetUser / UpdateUser | self or platform | Read/update `users/me` (`displayName`, `username`) |
| GetUserPreferences / UpdateUserPreferences | self | `users/me/preferences`, including `lastWorkspace` |
| SendPasswordReset | public | Email a reset link |
| ResetPassword | public | Consume `resetToken`, set `newPassword` |

Platform account administration (ListUsers, SuspendUser, ActivateUser,
LookupUser) is listed in `api_design.md` §3.

## Sign-up

CreateUser takes `email`, `password` and optional `username`, `displayName`.
The server assigns the ID and returns the User in `ACTIVE`; it does not sign
the caller in, the client follows with CreateSession. Email or username in use
returns `409 ALREADY_EXISTS` (`EMAIL_ALREADY_USED` / `USERNAME_ALREADY_USED`);
invalid input `400 INVALID_ARGUMENT`; throttling `429` (target; not implemented yet).
An email an account is created with must be a deliverable address in form: a
dotted domain, no empty or doubled dots, no special-use name (`.local`, `.test`,
`.invalid`, `localhost`…). Whether the mailbox exists is not checked: a
mistyped but real domain (`gamil.com`) is accepted. Lookups by email
(sign-in, LookupUser, SendPasswordReset) only normalize; an address that is no
account is simply not found.

## Joining through an invite

An account belongs to no workspace until a membership is created for it:
CreateMember by an administrator, or an accepted INVITE share
(`api_design.md` §4 "Share"). The invite URL `/s/{token}` is opened by the web
client; signed out, the link page shows only **Sign in** (nothing about the
target, and no dialog by itself); the visitor signs in or signs up in the
"Sign in to continue" dialog that button opens (never by being sent to the
Sign in page) and stays at the same URL, which calls ResolveShare and,
on the visitor's confirmation, AcceptShare. Accepting a workspace invite
creates the membership (with the member's PERSONAL collection) and grants the
invite's role; the client then enters that workspace. The token is a bearer
secret for joining only: it never authenticates a request, is not a session,
and works only for a signed-in account. Space and collection invites require
an existing active membership.

## Session creation

CreateSession accepts only `credential`, a closed union:

```json
{ "credential": { "password": { "email": "user@example.com", "password": "..." } } }
```

```json
{ "credential": { "password": { "username": "analyst", "password": "..." } } }
```

```json
{ "credential": { "google": { "idToken": "provider-issued-token" } } }
```

Exactly one of `email`/`username` is required for password sign-in. No
arbitrary credential map is accepted. Further OIDC/SSO providers add a typed
`credential` variant and a server-side provider strategy that resolves an
`auth_identities` row by issuer and subject; they never add a provider route.
Google tokens are verified against the configured audience; clients never
embed a provider secret.

The response is the Session with `accessToken`, returned only in this
response and never readable again (GetSession/ListSessions omit it). Wrong
credentials return `401 UNAUTHENTICATED` reason `INVALID_CREDENTIALS`, the same
whether or not the account exists; a suspended account returns
`400 FAILED_PRECONDITION` reason `USER_SUSPENDED`; throttling `429` (target;
not implemented yet). Public
methods ignore any bearer token; there is no session-upgrade path.

## Token handling, expiry and revocation

- The bearer token resolves to an ACTIVE, unexpired Session of an ACTIVE User;
  anything else is `401 UNAUTHENTICATED`. Identity is never taken from caller
  input (no user, workspace, role or permission headers or body fields).
- Sessions expire at `expireTime`, `BOMESH_AUTH_JWT_EXPIRES_IN_SECONDS` after
  sign-in (default 7 days), used or not. There is no refresh method; an expired
  session requires a new CreateSession. Every request checks the session row, so
  the ways to end one below take effect at the next request, whatever its lifetime.
- DeleteSession ends the session (`ACTIVE` → `ENDED`) and revokes its token. It
  returns the ended Session; sessions end softly and stay readable. Ending an
  already ENDED session is `400 FAILED_PRECONDITION`; another user's session is
  `403`.
- SuspendUser and ResetPassword end every session of the account.
- Removing or suspending a Member does not end sessions; the next request for
  that workspace fails the per-request membership check.

## Password reset

SendPasswordReset always returns Empty whether or not the email belongs to an
account (no enumeration). ResetPassword consumes a single-use, expiring
`resetToken`; an invalid, used or expired token returns
`400 FAILED_PRECONDITION` reason `RESET_TOKEN_INVALID`; weak passwords
`400 INVALID_ARGUMENT`. Both are to be throttled (`429`, not implemented yet).

## Workspace selection

After sign-in the client calls ListWorkspaces with `filter=membership = ACTIVE`
(the workspaces the caller is a member of; a platform admin's role lists every
workspace without it, none of which is theirs). It opens `lastWorkspace` from GetUserPreferences when still listed;
otherwise one membership enters directly and several show a chooser. Choosing
a workspace is a client navigation plus UpdateUserPreferences
(`lastWorkspace`); it issues no new token. UpdateUserPreferences rejects a
`lastWorkspace` the caller does not belong to with `400 INVALID_ARGUMENT`.
GetMember on `workspaces/{workspace}/members/me` and
TestWorkspaceIamPermissions give the caller's membership and permissions for
navigation.

## Member affiliation (personal data)

`Member.affiliation {units[], programs[], cohort, source}` records which org
units (`org-unit` concepts), study programs (`program` concepts) and entry
year a member belongs to. It is personal data:

- **Sources.** `DIRECTORY`: ImportMemberAffiliations
  (`workspaces/{workspace}/members:importAffiliations`) loads the registrar's
  list (email, program or unit as notation, concept name or exact mapping
  code such as the MOET program code, cohort), atomically. `ADMIN`:
  UpdateMember with `updateMask=affiliation`. A directory import never
  overwrites an admin edit (the member is returned in `skippedMembers`).
  Members never declare their own affiliation; no other method writes it.
- **Who reads it.** The member on their own membership (`members/me` or their
  ID) and holders of `members.update` (workspace admins). Everyone else gets
  Members without the field, in GetMember, ListMembers and every other Member
  response. Writing it needs `members.update`, also for one's own membership.
- **Use.** Only search ranking and applicability exclusion
  (`conversation_loop.md` "Knowledge retrieval"; `api_design.md` SearchItems interpretation); it is never shown to other members.
- **Lifetime.** Ending the membership (DeleteMember, LeaveWorkspace) deletes
  it; a re-admitted member starts without one.

## Error rules

- Global OpenAPI security is bearer; CreateUser, CreateSession,
  SendPasswordReset and ResetPassword declare `security: []`. ResolveShare,
  ReadSharedContent and ReadSharedFile take a token or none: a `PUBLIC` link
  opens without an account, an `INVITED` one for the account whose email address
  was invited (`api_design.md` §4 "Share"). Password accounts do not prove their
  email address, so an invited link relies on both the address and the secret URL.
- Errors use the shared error envelope (canonical code plus `reason`);
  stable reasons: `INVALID_CREDENTIALS`, `USER_SUSPENDED`,
  `EMAIL_ALREADY_USED`, `USERNAME_ALREADY_USED`, `RESET_TOKEN_INVALID`.

## Client session boundary

Clients send only `Authorization: Bearer ...`; development identity headers
and compiled-in user/workspace identifiers are not supported.

A `401` for the current token ends the authenticated session on the client; a
late response for a replaced token cannot invalidate a newer session. Switching
workspace discards open resource routes and workspace-scoped caches; pending
work for the previous workspace keeps addressing that workspace by name and is
authorized on its own. Conversation and other local caches are separated by
account and workspace. An unauthenticated client never creates a session
automatically, and opening an address or a link never asks anyone to sign in:
opened without an address it shows the default public workspace (first in the
directory) as a visitor, or, when there is none, a page whose one action is
**Sign in** (the dialog below; no API call). A signed-in User without any
membership also lands on that default public workspace. A visitor who opens
an address outside the visitor preview sees the nearest page the preview
covers, without a dialog; a document's address shows that document's catalog
fields (ListItems `filter=name = "…"`, visitor rules above; absent → not
available) with **Sign in**.

Users sign in in place, through one "Sign in to continue" dialog (Google,
password, Forgot password, Create account), never by being sent to a page, and
only when they act. An action that needs membership (opening a document,
sending a question, searching, saving, contributing) opens it with that
action; a signed-in non-member gets "Join {workspace} to continue". On success
the client calls `:join` when the caller is not yet a member and resumes that
action at the same address, with no workspace chooser or welcome step in
between. The visitor's own **Sign in** button opens the same dialog without
an action: it never joins; a member of the previewed workspace stays there,
anyone else goes to their last workspace (or to the address they had opened
outside the preview), or keeps previewing without one. Sign-up and password
reset return to the address they started from and reopen the dialog with its
pending action.

The Sign in page (`/signin`) is the administrators' entry. It is reached only
by its address and by a signed-out visit to a Platform console address
(`/p/…`); forgot password and sign-up started from it return to it. Users have
no sign-in page: no user flow links or redirects to
it. It accepts any account, since the role is unknown before sign-in, never
joins anything, and lands on the account's last workspace (the chooser when
there are several and none is remembered). Sign-out calls DeleteSession, clears local credentials even
when the server is unreachable (an offline failure is reported, not shown as
confirmed revocation) and ends on the default landing above.

The web client treats the end of the current session — `expireTime` passing
(a timer on the device clock, with `expireTime - createTime` counted from
sign-in so clock skew cannot end a fresh session) or a `401` for the current
token — as **expired**, not signed out. The session record is kept and marked
expired (other tabs follow through storage events); the open page and its
client state and caches stay; no further request is sent with or without the
dead token (the API boundary answers it locally with `401 UNAUTHENTICATED`,
which is never retried) except the public identity methods. A blocking
"Your session expired" dialog offers the regular password/Google sign-in in
place: a new session for the same user resumes the page at the same address
and refetches its data; a session for a different user drops all cached data
and reloads Home. Its only other way out is Sign out. A page opened with an
already expired session shows the same dialog over that page.
Sign-out keeps clearing the session in every tab. Renewal without
re-authentication is not supported: there is no refresh method.

The web client initializes the page-global Google Identity client once and
uses Google's rendered popup button without the optional FedCM button flow.
Native client IDs, authorized web origins, callback schemes and the backend
audience must match the deployed application.

Navigation (web sidebar, Platform console) is
presentation over the caller's permissions from TestWorkspaceIamPermissions
and `platformRole`, never an authorization layer; every request is still
authorized by the API. Addresses the caller may not open render a no-access
page.

## Seeded workspaces and accounts

`backend/script/seed.py` (`make seed`, also run by `make reset-all` and
`make db-reset`) is an idempotent seeding utility, not an API. Every account's
password is `19102003` (`--password` overrides). It seeds two CAMPUS workspaces:

| Code | Workspace | Seeded structure |
| --- | --- | --- |
| `hcmute` | *Trường Đại học Công nghệ Kỹ thuật TP. Hồ Chí Minh* | shared root collection *Kho tài liệu chung* (`workspaceMembers` → `collectionViewer`, accepts contributions) with the faculty/office folders of `seed_fixtures/hcmute/collections.json`; restricted root *Kho bài giảng nội bộ* (no `workspaceMembers` grant, discoverable); space *Khoa Công nghệ Thông tin* (`khoa-cntt`); the forked university templates plus the `domain` scheme and the `org-unit`, `program` and `course` authorities of `seed_fixtures/hcmute/` (rebuilt from the library's curriculum catalogue by `script.ingestion_prod utex taxonomy --apply`) with its `rules.csv` |
| `ftu-hcmc` | *Phân hiệu Trường Đại học Ngoại thương tại TP. Hồ Chí Minh* | the forked university templates only: collections and its own schemes come with its ingestion |

A workspace's display name is the organization's official name; its code is
the short web address. Apart from the platform owner, every seeded account is a
**system account** named after its purpose, never after a person: the username
is `platform.{role}` or `{workspaceCode}.{role}` (unique across the platform),
the email `{username}@bomesh.internal` (a reserved domain that never receives
mail), the display name `{organization} · {role}`. Accounts sign in with their
username or email.

| Username | Purpose | Grants |
| --- | --- | --- |
| `nguyendqduy` | Nguyễn Đình Quốc Duy, platform owner (`nguyendqduy@gmail.com`), the one real account | `platformAdmin` + `workspaceAdmin` in both workspaces |
| `platform.admin` | Platform administration | `platformAdmin`, no membership |
| `platform.operator` | Platform operations | `platformOperator`, no membership |
| `platform.noaccess` | Negative case | active account, no membership, no role |
| `hcmute.admin` | HCM-UTE system administration | `workspaceAdmin` |
| `hcmute.curator` | HCM-UTE knowledge administration; creates its seeded resources | `workspaceAdmin` |
| `hcmute.member` | Plain member; a student: affiliation program Công nghệ thông tin (`p-7480201`), cohort 2022 | `workspaceMember` |
| `hcmute.collection-owner` | Collection role | `workspaceMember` + `collectionOwner` on *Kho bài giảng nội bộ* |
| `hcmute.collection-editor` | Collection role | `workspaceMember` + `collectionEditor` on *Kho bài giảng nội bộ* |
| `hcmute.collection-viewer` | Collection role | `workspaceMember` + `collectionViewer` on *Kho bài giảng nội bộ* |
| `hcmute.space-lead` | Space role | `workspaceMember` + `spaceLead` on `khoa-cntt` |
| `hcmute.space-staff` | Space role | `workspaceMember` + `spaceStaff` on `khoa-cntt` |
| `hcmute.space-member` | Space role | `workspaceMember` + `spaceMember` on `khoa-cntt` |
| `hcmute.suspended` | Negative case | `workspaceMember`, account `SUSPENDED` |
| `ftu-hcmc.admin` | FTU HCMC system administration | `workspaceAdmin` |
| `ftu-hcmc.curator` | FTU HCMC knowledge administration | `workspaceAdmin` |
| `ftu-hcmc.member` | Plain member | `workspaceMember` |
| `ftu-hcmc.suspended` | Negative case | `workspaceMember`, account `SUSPENDED` |

The seed writes identities, memberships (each with its PERSONAL collection),
the shared resources and the role bindings in one transaction, then works
through the public API: as the platform administrator it creates and publishes
the platform templates of `seed_fixtures/templates/vn-university` (function,
document-type and audience schemes with their groups, ImportConcepts MERGE);
as each workspace's curator it forks those templates (a re-run takes the
templates' non-conflicting changes, DiffConceptSchemeTemplate), creates the
workspace's own schemes, publishes every scheme, turns the template's and the
workspace's `rules.csv` files into ConceptRules, imports the seeded students'
affiliations (ImportMemberAffiliations, `source` DIRECTORY) and the folders
(ImportCollections). Workspaces created through the API fork nothing: their
administrators fork the templates they want. Every run restores the matrix:
names and passwords are reset, imports create only what is missing, and each
account's direct bindings on the workspace, the restricted collection and the
space become exactly the listed roles. Workspace and account IDs are
generated, not fixed. Real people join through sign-up, invitations or SSO.


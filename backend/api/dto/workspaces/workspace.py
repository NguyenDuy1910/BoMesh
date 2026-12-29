"""Workspace, WorkspaceSettings, WorkspaceAssistant, WorkspaceOverview and usage messages."""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any, Literal

from pydantic import Field
from sqlalchemy import func, literal

from api.aip import filtering
from api.aip.fieldmask import MutableFields
from api.aip.filtering import FilterSchema
from api.aip.messages import Int64, ProtoMessage, Timestamp
from api.aip.ordering import OrderSchema
from api.dto.operations import register_response_message
from bomesh.db.models import Tenant
from bomesh.db.models.workspaces import TENANT_STATUSES, TENANT_TEMPLATES, TENANT_VISIBILITIES
from bomesh.errors import InvalidArgument
from bomesh.services.workspaces.records import (
    AssistantSettings,
    SpaceType,
    StarterPrompt,
    Workflow,
    WorkspaceOverview,
    WorkspaceRecord,
    WorkspaceSettings,
    WorkspaceUsage,
    member_name,
)
from bomesh.services.workspaces.support import member_count_of

UsageWindow = Literal["P1D", "P7D", "P30D"]

# -- Workspace ------------------------------------------------------------------


class WorkspaceMessage(ProtoMessage):
    name: str | None = None
    uid: str | None = None
    display_name: str | None = None
    code: str | None = None
    template: Literal["ENTERPRISE", "CAMPUS"] | None = None
    demo: bool | None = None
    visibility: Literal["PRIVATE", "PUBLIC"] | None = None
    state: Literal["CREATING", "ACTIVE", "SUSPENDED", "ARCHIVED"] | None = None
    ingestion_state: Literal["ACTIVE", "PAUSED"] | None = None
    member_count: int | None = None
    logo_uri: str | None = Field(default=None, json_schema_extra={"readOnly": True})
    etag: str | None = None
    create_time: Timestamp | None = None
    update_time: Timestamp | None = None
    initial_admin_email: str | None = Field(default=None, json_schema_extra={"writeOnly": True})


class ListWorkspacesResponse(ProtoMessage):
    workspaces: list[WorkspaceMessage]
    next_page_token: str | None = None


class ArchiveWorkspaceRequest(ProtoMessage):
    confirmation_code: str
    etag: str | None = None


class WorkspaceStateRequest(ProtoMessage):
    """Body of ``:suspend``, ``:activate``, ``:pauseIngestion`` and ``:resumeIngestion``."""

    etag: str | None = None


class JoinWorkspaceRequest(ProtoMessage):
    pass


class LeaveWorkspaceRequest(ProtoMessage):
    pass


def workspace_message(record: WorkspaceRecord) -> WorkspaceMessage:
    """The Workspace; a visitor's read (``record.visitor``) carries the identity fields only."""
    workspace = record.workspace
    identity: dict[str, Any] = {
        "name": record.name,
        "uid": str(workspace.id),
        "display_name": workspace.tenant_name,
        "code": workspace.code,
        "visibility": workspace.visibility.upper(),
        "member_count": record.member_count,
        "logo_uri": record.logo_uri,
    }
    if record.visitor:
        return WorkspaceMessage(**identity)
    return WorkspaceMessage(
        **identity,
        template=workspace.template.upper(),  # type: ignore[arg-type]
        demo=workspace.demo,
        state=workspace.status.upper(),  # type: ignore[arg-type]
        ingestion_state="PAUSED" if record.ingestion_paused else "ACTIVE",
        etag=record.etag,
        create_time=workspace.created_at,
        update_time=workspace.updated_at,
    )


register_response_message("Workspace", workspace_message)

#: ``code`` is set on create and immutable: it scopes the workspace's object keys.
WORKSPACE_FIELDS = MutableFields(("displayName", "visibility"))


def workspace_changes(changes: Mapping[str, Any]) -> dict[str, Any]:
    """Masked message values → the plain values ``WorkspaceService.update`` takes."""
    return {
        path: value.lower() if path == "visibility" and value is not None else value
        for path, value in changes.items()
    }


WORKSPACE_FILTERS = FilterSchema(
    {
        "state": filtering.enum(
            func.upper(Tenant.status), (status.upper() for status in TENANT_STATUSES)
        ),
        "template": filtering.enum(
            func.upper(Tenant.template), (template.upper() for template in TENANT_TEMPLATES)
        ),
        "code": filtering.string(Tenant.code),
        "displayName": filtering.string(Tenant.tenant_name),
        "visibility": filtering.enum(
            func.upper(Tenant.visibility),
            (visibility.upper() for visibility in TENANT_VISIBILITIES),
        ),
        # The caller's own membership: not a column. It always holds in SQL; ``lists_memberships``
        # reads it from the filter and ``WorkspaceService.list`` scopes the rows to it.
        "membership": filtering.enum(literal("ACTIVE"), ("ACTIVE",)),
    }
)


def lists_public(filter: str | None) -> bool:
    """Whether ``filter`` has a top-level conjunct ``visibility = PUBLIC``: the public
    directory, which anyone may read, signed in or not (``WorkspaceService.list``)."""
    return _top_level(filtering.parse(filter), "visibility", "PUBLIC")


def lists_memberships(filter: str | None) -> bool:
    """Whether ``filter`` asks for the caller's own workspaces: ``membership = ACTIVE``,
    a top-level conjunct (the only place it may appear), for platform callers too."""
    node = filtering.parse(filter)
    conjuncts = node.operands if isinstance(node, filtering.And) else (node,)
    own = [c for c in conjuncts if _top_level(c, "membership", "ACTIVE")]
    if any(_mentions(c, "membership") for c in conjuncts if c not in own):
        raise InvalidArgument.for_field(
            "filter", "membership may only be required with a top-level `membership = ACTIVE`."
        )
    return bool(own)


def _top_level(node: filtering.Node | None, field: str, value: str) -> bool:
    if isinstance(node, filtering.And):
        return any(_top_level(operand, field, value) for operand in node.operands)
    return (
        isinstance(node, filtering.Restriction)
        and node.field == field
        and node.operator is filtering.Operator.EQ
        and node.value.text == value
    )


def _mentions(node: filtering.Node | None, field: str) -> bool:
    if isinstance(node, filtering.And | filtering.Or):
        return any(_mentions(operand, field) for operand in node.operands)
    if isinstance(node, filtering.Not):
        return _mentions(node.operand, field)
    return isinstance(node, filtering.Restriction) and node.field == field


WORKSPACE_ORDER = OrderSchema(
    {
        "displayName": Tenant.tenant_name,
        "code": Tenant.code,
        "createTime": Tenant.created_at,
        "memberCount": member_count_of(Tenant.id),
    },
    tie_breaker=[Tenant.id],
    default="displayName",
)
#: The public directory's order when the request names none (``auth_contract.md``).
DIRECTORY_ORDER = "memberCount desc, displayName"

# -- Settings -------------------------------------------------------------------


class ModulesMessage(ProtoMessage):
    spaces: bool | None = None
    work: bool | None = None
    requests: bool | None = None


class MapBackgroundMessage(ProtoMessage):
    image_uri: str | None = Field(default=None, json_schema_extra={"readOnly": True})
    file_name: str | None = Field(default=None, json_schema_extra={"readOnly": True})
    width_pixels: int | None = Field(default=None, json_schema_extra={"readOnly": True})
    height_pixels: int | None = Field(default=None, json_schema_extra={"readOnly": True})
    strength: int | None = Field(default=None, ge=0, le=100)
    update_time: Timestamp | None = Field(default=None, json_schema_extra={"readOnly": True})
    updater: str | None = Field(default=None, json_schema_extra={"readOnly": True})


class WorkspaceLogoMessage(ProtoMessage):
    uri: str | None = Field(default=None, json_schema_extra={"readOnly": True})
    file_name: str | None = Field(default=None, json_schema_extra={"readOnly": True})
    update_time: Timestamp | None = Field(default=None, json_schema_extra={"readOnly": True})


class BrandingMessage(ProtoMessage):
    accent_color: Literal["INDIGO", "TEAL", "OCEAN", "PLUM", "GRAPHITE"] | None = None
    map_background: MapBackgroundMessage | None = None
    logo: WorkspaceLogoMessage | None = None


class SpaceTypeMessage(ProtoMessage):
    key: str = ""
    display_name: str = ""
    icon: str | None = None
    enabled: bool = True


class WorkflowMessage(ProtoMessage):
    key: Literal["EVIDENCE_REVIEW", "DRAFT", "STUDY_GUIDE", "QUIZ"]
    enabled: bool = True


class WorkspaceSettingsMessage(ProtoMessage):
    name: str | None = None
    modules: ModulesMessage | None = None
    branding: BrandingMessage | None = None
    space_types: list[SpaceTypeMessage] | None = None
    workflows: list[WorkflowMessage] | None = None
    default_publishing_policy: Literal["AUTO_PUBLISH", "REVIEW_FIRST"] | None = None
    reverification_duration: str | None = Field(default=None, pattern=r"^[0-9]+(\.[0-9]+)?s$")
    etag: str | None = None


SETTINGS_FIELDS = MutableFields(
    (
        "modules.spaces",
        "modules.work",
        "modules.requests",
        "branding.accentColor",
        "branding.mapBackground",
        "branding.mapBackground.strength",
        "branding.logo",
        "spaceTypes",
        "workflows",
        "defaultPublishingPolicy",
        "reverificationDuration",
    )
)


def settings_changes(changes: Mapping[str, Any]) -> dict[str, Any]:
    """Masked message values → the plain values ``SettingsService.update_settings`` takes."""
    result: dict[str, Any] = {}
    for path, value in changes.items():
        match path:
            case "branding.accentColor" | "defaultPublishingPolicy":
                result[path] = value.lower() if value is not None else None
            case "branding.mapBackground" | "branding.logo":
                # Only "no value" means something here (remove); a value's strength
                # arrives as its own path, output-only fields are ignored.
                if value is None:
                    result[path] = None
            case "spaceTypes":
                result[path] = (
                    None
                    if value is None
                    else [SpaceType(v.key, v.display_name, v.icon, v.enabled) for v in value]
                )
            case "workflows":
                result[path] = (
                    None if value is None else [Workflow(v.key.lower(), v.enabled) for v in value]
                )
            case "reverificationDuration":
                result[path] = None if value is None else _seconds(value)
            case _:
                result[path] = value
    return result


def settings_message(settings: WorkspaceSettings) -> WorkspaceSettingsMessage:
    branding = BrandingMessage(
        accent_color=settings.accent_color.upper() if settings.accent_color else None,  # type: ignore[arg-type]
        map_background=_map_background_message(settings),
        logo=(
            WorkspaceLogoMessage(
                uri=settings.logo.uri,
                file_name=settings.logo.file_name,
                update_time=settings.logo.updated_at,
            )
            if settings.logo
            else None
        ),
    )
    if settings.visitor:
        return WorkspaceSettingsMessage(
            name=settings.name, modules=ModulesMessage(**settings.modules), branding=branding
        )
    return WorkspaceSettingsMessage(
        name=settings.name,
        modules=ModulesMessage(**settings.modules),
        branding=branding,
        space_types=[
            SpaceTypeMessage(
                key=entry.key, display_name=entry.display_name, icon=entry.icon, enabled=entry.enabled
            )
            for entry in settings.space_types
        ],
        workflows=[
            WorkflowMessage(key=entry.key.upper(), enabled=entry.enabled)  # type: ignore[arg-type]
            for entry in settings.workflows
        ],
        default_publishing_policy=settings.default_publishing_policy.upper(),  # type: ignore[arg-type]
        reverification_duration=(
            f"{settings.reverification_seconds}s"
            if settings.reverification_seconds is not None
            else None
        ),
        etag=settings.etag,
    )


def _map_background_message(settings: WorkspaceSettings) -> MapBackgroundMessage | None:
    background = settings.map_background
    if background is None:
        return None
    return MapBackgroundMessage(
        image_uri=background.image_uri,
        file_name=background.file_name,
        width_pixels=background.width,
        height_pixels=background.height,
        strength=background.strength,
        update_time=background.updated_at,
        updater=(
            member_name(settings.workspace_id, background.updated_by)
            if background.updated_by and not settings.visitor
            else None
        ),
    )


def _seconds(duration: str) -> int:
    seconds = math.ceil(float(duration.removesuffix("s")))
    if seconds <= 0:
        raise InvalidArgument.for_field(
            "reverificationDuration", "reverificationDuration must be positive."
        )
    return seconds


# -- Assistant ------------------------------------------------------------------


class CapabilitiesMessage(ProtoMessage):
    web_search: bool | None = None
    file_work: bool | None = None
    charts: bool | None = None


class StarterPromptMessage(ProtoMessage):
    title: str = ""
    prompt: str = ""
    roles: list[str] = Field(default_factory=list)


class ModeExampleMessage(ProtoMessage):
    title: str
    prompt: str
    icon: str | None = None
    tone: str | None = None


class AssistantModeMessage(ProtoMessage):
    """An entry of ``WorkspaceAssistant.modes`` (output only)."""

    key: str
    title: str
    description: str
    placeholder: str
    template_kind: Literal["DRAFT", "QUIZ"] | None = None
    examples: list[ModeExampleMessage] | None = None


class WorkspaceAssistantMessage(ProtoMessage):
    name: str | None = None
    instructions: str | None = None
    answer_length: Literal["CONCISE", "BALANCED", "DETAILED"] | None = None
    capabilities: CapabilitiesMessage | None = None
    welcome_message: str | None = None
    starter_prompts: list[StarterPromptMessage] | None = None
    modes: list[AssistantModeMessage] | None = None
    etag: str | None = None


ASSISTANT_FIELDS = MutableFields(
    (
        "instructions",
        "answerLength",
        "capabilities.webSearch",
        "capabilities.fileWork",
        "capabilities.charts",
        "welcomeMessage",
        "starterPrompts",
    )
)


def assistant_changes(changes: Mapping[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for path, value in changes.items():
        if path == "answerLength":
            result[path] = value.lower() if value is not None else None
        elif path == "starterPrompts":
            result[path] = [
                StarterPrompt(prompt.title, prompt.prompt, tuple(prompt.roles))
                for prompt in value or ()
            ]
        else:
            result[path] = value
    return result


def assistant_message(assistant: AssistantSettings) -> WorkspaceAssistantMessage:
    starters = [
        StarterPromptMessage(title=p.title, prompt=p.prompt, roles=list(p.roles))
        for p in assistant.starter_prompts
    ]
    modes = [
        AssistantModeMessage(
            key=mode.name,
            title=mode.title,
            description=mode.description,
            placeholder=mode.placeholder,
            template_kind=mode.templates,
            examples=[
                ModeExampleMessage(title=e.title, prompt=e.prompt, icon=e.icon, tone=e.tone)
                for e in mode.examples
            ]
            or None,
        )
        for mode in assistant.modes
    ]
    if assistant.visitor:
        return WorkspaceAssistantMessage(
            name=assistant.name,
            welcome_message=assistant.welcome_message or None,
            starter_prompts=starters,
            modes=modes,
        )
    return WorkspaceAssistantMessage(
        name=assistant.name,
        instructions=assistant.instructions,
        answer_length=assistant.answer_length.upper(),  # type: ignore[arg-type]
        capabilities=CapabilitiesMessage(
            web_search=assistant.web_search,
            file_work=assistant.file_work,
            charts=assistant.charts,
        ),
        welcome_message=assistant.welcome_message or None,
        starter_prompts=starters,
        modes=modes,
        etag=assistant.etag,
    )


# -- Overview and usage ---------------------------------------------------------


class AttentionItemMessage(ProtoMessage):
    kind: str
    item_count: int
    target: str


class KpiMessage(ProtoMessage):
    key: str
    value: float
    previous_value: float | None = None


class DailyUsageMessage(ProtoMessage):
    date: str
    question_count: Int64
    active_member_count: Int64


class WorkspaceOverviewMessage(ProtoMessage):
    name: str
    window: str
    time_zone: str
    attention_items: list[AttentionItemMessage]
    kpis: list[KpiMessage]
    daily_usage: list[DailyUsageMessage]


def overview_message(overview: WorkspaceOverview) -> WorkspaceOverviewMessage:
    return WorkspaceOverviewMessage(
        name=overview.name,
        window=overview.window,
        time_zone=overview.time_zone,
        attention_items=[
            AttentionItemMessage(kind=item.kind, item_count=item.count, target=item.target)
            for item in overview.attention_items
        ],
        kpis=[
            KpiMessage(key=kpi.key, value=kpi.value, previous_value=kpi.previous_value)
            for kpi in overview.kpis
        ],
        daily_usage=[
            DailyUsageMessage(
                date=day.date,
                question_count=day.question_count,
                active_member_count=day.active_member_count,
            )
            for day in overview.daily_usage
        ],
    )


class WorkspaceUsageMessage(ProtoMessage):
    workspace: str
    question_count: Int64
    active_member_count: Int64
    processed_document_count: Int64


class SummarizeWorkspaceUsageResponse(ProtoMessage):
    window: str
    workspace_usages: list[WorkspaceUsageMessage]


class ExportWorkspaceUsageRequest(ProtoMessage):
    window: UsageWindow | None = None


def usage_message(usage: WorkspaceUsage) -> WorkspaceUsageMessage:
    return WorkspaceUsageMessage(
        workspace=usage.workspace,
        question_count=usage.question_count,
        active_member_count=usage.active_member_count,
        processed_document_count=usage.processed_document_count,
    )

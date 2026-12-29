
import {
  BuildingIcon,
  FlaskIcon,
  GraduationIcon,
  type IconComponent,
  LayersIcon,
  RouteIcon,
  SpacesIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { spacesText } from "@/i18n/messages/spaces";
import type { Schema } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";

/**
 * Space types (preview `SPACE_TYPES` in core/workspace.js). The workspace decides
 * which keys exist (`WorkspaceSettings.spaceTypes`); this registry gives each known
 * key its wording, icon, roles and join rule. Unknown keys join like a team and offer every space role.
 */

export type Space = Schema<"Space">;
export type SpaceRole = "roles/spaceLead" | "roles/spaceStaff" | "roles/spaceMember";
export type JoinPolicy = NonNullable<Space["joinPolicy"]>;

export const LEAD: SpaceRole = "roles/spaceLead";
export const STAFF: SpaceRole = "roles/spaceStaff";
export const MEMBER: SpaceRole = "roles/spaceMember";
export const SPACE_ROLES: readonly SpaceRole[] = [LEAD, STAFF, MEMBER];

export interface SpaceTypeDef {
  key: string;
  label: string;
  plural: string;
  icon: IconComponent;
  desc: string;
  /** Role labels, most senior first (preview `roles`); the last one is the default for new people. */
  roles: readonly (readonly [SpaceRole, string])[];
  /** How outsiders get in: `enrolled` (outside BoMesh), `request` (ask the staff), `open` (visit and send requests). */
  join: "enrolled" | "request" | "open";
  /** Default joinPolicy for a new space of this type (preview `DEFAULT_VIS`). */
  defaultPolicy: JoinPolicy;
}

type RoleWord = "lead" | "staff" | "member";
const ROLE_WORD: Readonly<Record<SpaceRole, RoleWord>> = { [LEAD]: "lead", [STAFF]: "staff", [MEMBER]: "member" };
type KnownType = "course" | "research" | "office" | "team" | "project";

/** Known types: icon, roles (most senior first) and join rule; their wording is in the catalog (`spacesText.types`). */
const REGISTRY: Readonly<Record<KnownType, Pick<SpaceTypeDef, "icon" | "join" | "defaultPolicy"> & { roles: readonly SpaceRole[] }>> = {
  course: { icon: GraduationIcon, roles: [LEAD, STAFF, MEMBER], join: "enrolled", defaultPolicy: "INVITE" },
  research: { icon: FlaskIcon, roles: [LEAD, STAFF, MEMBER], join: "request", defaultPolicy: "REQUEST" },
  office: { icon: BuildingIcon, roles: [LEAD, STAFF], join: "open", defaultPolicy: "OPEN" },
  team: { icon: UsersIcon, roles: [LEAD, MEMBER], join: "request", defaultPolicy: "REQUEST" },
  project: { icon: RouteIcon, roles: [LEAD, MEMBER], join: "request", defaultPolicy: "INVITE" },
};
const isKnown = (key: string | undefined | null): key is KnownType => Boolean(key && Object.hasOwn(REGISTRY, key));

/** Lucide names an admin may store in `spaceTypes[].icon`. */
const ICONS: Readonly<Record<string, IconComponent>> = {
  users: UsersIcon,
  route: RouteIcon,
  building: BuildingIcon,
  "building-2": BuildingIcon,
  graduation: GraduationIcon,
  "graduation-cap": GraduationIcon,
  flask: FlaskIcon,
  "flask-conical": FlaskIcon,
  layers: LayersIcon,
};

type Settings = Schema<"WorkspaceSettings"> | null | undefined;

/** The type of a space (or key), merged with the workspace's own label and icon; wording in the active language. */
export function spaceType(key: string | undefined | null, settings?: Settings): SpaceTypeDef {
  const t = textOf(spacesText).types;
  const configured = settings?.spaceTypes?.find((x) => x.key === key);
  const known = isKnown(key);
  const base = REGISTRY[known ? key : "team"];
  const copy = t[known ? key : "team"];
  const label = configured?.displayName?.trim() || (known ? copy.label : key ? key[0].toUpperCase() + key.slice(1) : t.fallback.label);
  const roleNames: Readonly<Partial<Record<RoleWord, string>>> = copy.roles;
  return {
    ...base,
    key: key ?? "",
    label,
    plural: known ? copy.plural : label,
    icon: (configured?.icon && ICONS[configured.icon]) || (known ? base.icon : SpacesIcon),
    desc: known ? copy.desc : t.fallback.desc,
    // The API's three roles all exist on an untyped space, so none of its members shows a role the picker can't set.
    roles: (known ? base.roles : SPACE_ROLES).map((r) => [r, (known ? roleNames[ROLE_WORD[r]] : undefined) ?? t.roles[ROLE_WORD[r]]] as const),
  };
}

/** A type or role name inside a sentence ("{0} is now {1}"), lowercased for mid-sentence use. */
export const inSentence = (name: string) => name.toLowerCase();

/** Names joined into one phrase ("courses, offices and teams"). */
export function nameList(names: readonly string[], word: "and" | "or"): string {
  const parts = names.map(inSentence);
  const joiner = textOf(spacesText).list[word];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")}${joiner}${parts[parts.length - 1]}` : (parts[0] ?? "");
}

/** Space types the workspace offers, in settings order (preview `spaceTypeIds()`). */
export function spaceTypesOf(settings: Settings): SpaceTypeDef[] {
  return (settings?.spaceTypes ?? []).filter((t) => t.key && t.enabled !== false).map((t) => spaceType(t.key, settings));
}

export function roleLabel(type: SpaceTypeDef, role: string | undefined | null): string {
  if (!role) return "";
  const fallback = role in ROLE_WORD ? textOf(spacesText).types.roles[ROLE_WORD[role as SpaceRole]] : undefined;
  return type.roles.find((r) => r[0] === role)?.[1] ?? fallback ?? role.replace(/^roles\//, "");
}

/** The space's role of a member (most senior of `roles[]`). */
export function topRole(roles: readonly string[] | undefined): SpaceRole | null {
  return SPACE_ROLES.find((r) => roles?.includes(r)) ?? null;
}

/** Roles that run a space: answer questions, publish work, handle requests. */
export const isStaffRole = (role: string | undefined | null) => role === LEAD || role === STAFF;

/** Default role for people added or approved (preview `defaultRole`: the type's last role). */
export const defaultRole = (type: SpaceTypeDef): SpaceRole => type.roles[type.roles.length - 1][0];

/** How someone outside the space gets in (preview `joinMode`). */
export function joinMode(space: Space, type: SpaceTypeDef): "open" | "enrolled" | "request" {
  if (space.joinPolicy === "OPEN" || type.join === "open") return "open";
  return type.join === "enrolled" ? "enrolled" : "request";
}

/** Preview visibility options, mapped onto `joinPolicy`. */
export type Visibility = "open" | "discoverable" | "members" | "private";
export const POLICY_OF: Readonly<Record<Exclude<Visibility, "private">, JoinPolicy>> = { open: "OPEN", discoverable: "REQUEST", members: "INVITE" };
export function visibilityOf(policy: JoinPolicy | undefined): Visibility {
  return policy === "OPEN" ? "open" : policy === "REQUEST" ? "discoverable" : "members";
}

export const MAX_NAME = 60;

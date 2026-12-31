/**
 * Pure People & access logic (no React, no fetch): workspace roles and how a
 * member's single "role" maps onto IAM bindings, self / last-admin guards,
 * the plain-language permissions a role can add, and the
 * Add people email parsing. Covered by `tests/people-model.test.mts`.
 */

import { peopleText, type PeopleText } from "@/i18n/messages/people";
import { textOf } from "@/lib/i18n";

export const ADMIN_ROLE = "roles/workspaceAdmin";
export const MEMBER_ROLE = "roles/workspaceMember";
/** Built-in workspace roles, in display order (preview "Workspace admin", "Member"). */
export const BUILT_IN_ROLES = [ADMIN_ROLE, MEMBER_ROLE] as const;

export interface PolicyBinding {
  role: string;
  members: string[];
}
export interface PolicyLike {
  version?: number;
  bindings?: PolicyBinding[];
  etag?: string;
}

export interface RoleLike {
  name?: string;
  displayName: string;
  description?: string;
  includedPermissions: string[];
  etag?: string;
}

/** A role a member can hold in this workspace (built-in or custom). */
export interface WorkspaceRole {
  /** `roles/workspaceAdmin` or `workspaces/{w}/roles/{role}`. */
  name: string;
  label: string;
  description: string;
  builtIn: boolean;
  permissions: string[];
  etag?: string;
}

export const isBuiltIn = (role: string) => (BUILT_IN_ROLES as readonly string[]).includes(role);

/** Built-ins first (admin, member), then custom roles by name. Other predefined roles (collection, space, platform) are not workspace roles. */
export function workspaceRoles(predefined: readonly RoleLike[], custom: readonly RoleLike[]): WorkspaceRole[] {
  // Product-language label and description (preview `D.roles`): the catalog's are developer English and don't translate.
  const t = textOf(peopleText).builtIn;
  const builtIn = BUILT_IN_ROLES.map((name): WorkspaceRole => {
    const role = predefined.find((r) => r.name === name);
    const { label, description } = name === ADMIN_ROLE ? t.admin : t.member;
    return { name, label, description, builtIn: true, permissions: role?.includedPermissions ?? [] };
  });
  const customRoles = custom
    .filter((r): r is RoleLike & { name: string } => Boolean(r.name))
    .map((r): WorkspaceRole => ({ name: r.name, label: r.displayName, description: r.description ?? "", builtIn: false, permissions: r.includedPermissions, etag: r.etag }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...builtIn, ...customRoles];
}

export const userPrincipal = (userId: string) => `user:${userId}`;

/** Workspace roles bound directly to the user in the workspace policy. */
export function directRoles(policy: PolicyLike | undefined, userId: string, roleNames: ReadonlySet<string>): string[] {
  const principal = userPrincipal(userId);
  return (policy?.bindings ?? []).filter((b) => roleNames.has(b.role) && b.members.includes(principal)).map((b) => b.role);
}

/** The one role the UI shows for a member: admin wins, then a custom role, else Member. */
export function primaryRole(held: readonly string[]): string {
  if (held.includes(ADMIN_ROLE)) return ADMIN_ROLE;
  return held.find((r) => !isBuiltIn(r)) ?? MEMBER_ROLE;
}

/** People per workspace role (the role the UI shows), counted over the users bound directly in `policy`. */
export function roleCounts(policy: PolicyLike | undefined, roleNames: ReadonlySet<string>): Map<string, number> {
  const held = new Map<string, string[]>();
  for (const b of policy?.bindings ?? []) {
    if (!roleNames.has(b.role)) continue;
    for (const m of b.members) if (m.startsWith("user:")) held.set(m, [...(held.get(m) ?? []), b.role]);
  }
  const counts = new Map<string, number>();
  for (const roles of held.values()) {
    const role = primaryRole(roles);
    counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  return counts;
}

/** An AIP-160 string literal. */
export const literal = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** A ListMembers search: name or email contains `q` (case-insensitive); '' without a query. */
export function memberSearch(q: string): string {
  const t = q.trim();
  return t ? `(displayName = ${literal(`*${t}*`)} OR email = ${literal(`*${t}*`)})` : "";
}

/** ListMembers filter of the members table and pickers: search, role held, state, in or not in a group. */
export function memberFilter({ q = "", role, state, group, notGroup }: { q?: string; role?: string; state?: string; group?: string; notGroup?: string }): string {
  return [
    memberSearch(q),
    role && `roles:${literal(role)}`,
    state && `state = ${literal(state)}`,
    group && `groups:${literal(group)}`,
    notGroup && `NOT groups:${literal(notGroup)}`,
  ]
    .filter(Boolean)
    .join(" AND ");
}

/**
 * The policy after giving each user exactly one workspace role: the user leaves every
 * other workspace-role binding (built-in or custom) and joins the target one. Bindings of
 * other roles and principals are untouched; empty bindings are dropped.
 */
export function withRoles(policy: PolicyLike, changes: ReadonlyMap<string, string>, roleNames: ReadonlySet<string>): Required<Pick<PolicyLike, "bindings">> & PolicyLike {
  const principals = new Map([...changes].map(([user, role]) => [userPrincipal(user), role]));
  const bindings = (policy.bindings ?? []).map((b) =>
    roleNames.has(b.role) ? { role: b.role, members: b.members.filter((m) => !principals.has(m) || principals.get(m) === b.role) } : { ...b, members: [...b.members] },
  );
  for (const [principal, role] of principals) {
    let binding = bindings.find((b) => b.role === role);
    if (!binding) {
      binding = { role, members: [] };
      bindings.push(binding);
    }
    if (!binding.members.includes(principal)) binding.members.push(principal);
  }
  return { ...policy, bindings: bindings.filter((b) => b.members.length > 0) };
}

/* ── Guards ── */

export interface GuardMember {
  user: string;
  state?: string;
  role: string;
}

/** Active members holding the admin role. */
export const activeAdmins = (members: readonly GuardMember[]) => members.filter((m) => m.role === ADMIN_ROLE && m.state !== "SUSPENDED");

export function isLastAdmin(member: GuardMember, members: readonly GuardMember[]): boolean {
  return member.role === ADMIN_ROLE && member.state !== "SUSPENDED" && activeAdmins(members).length <= 1;
}

/** Why this member's role can't change ('' when it can). */
export function roleGuard(member: GuardMember, members: readonly GuardMember[], self: string): string {
  const t = textOf(peopleText).guard;
  if (member.user === self) return t.ownRole;
  if (isLastAdmin(member, members)) return t.lastAdminRole;
  return "";
}

/** Why this member can't be suspended or removed ('' when they can). */
export function accountGuard(member: GuardMember, members: readonly GuardMember[], self: string, verb: "suspend" | "remove"): string {
  const t = textOf(peopleText).guard;
  if (member.user === self) return verb === "suspend" ? t.suspendSelf : t.removeSelf;
  if (isLastAdmin(member, members)) return verb === "suspend" ? t.suspendLastAdmin : t.removeLastAdmin;
  return "";
}

/** Whether moving `changing` users to `role` would leave no active admin. */
export function leavesNoAdmin(changing: readonly GuardMember[], role: string, members: readonly GuardMember[]): boolean {
  if (role === ADMIN_ROLE) return false;
  const users = new Set(changing.map((m) => m.user));
  return changing.some((m) => m.role === ADMIN_ROLE) && !activeAdmins(members).some((a) => !users.has(a.user));
}

/* ── Plain-language permissions ── */

/** A heading or permission title picked from the People catalog at render. */
export type PeopleMsg = (t: PeopleText) => string;

/** One thing a role can add, in product language. */
export interface RolePermission {
  id: string;
  title: PeopleMsg;
  /** Catalog permission IDs it grants together. */
  permissions: readonly string[];
}
export interface PermissionGroup {
  /** Stable key (icon, React key); `title` is the heading. */
  group: string;
  title: PeopleMsg;
  items: readonly RolePermission[];
}

const crud = (resource: string, verbs: readonly string[]) => verbs.map((v) => `${resource}.${v}`);

/**
 * What a custom role can add (preview `D.permCatalog`), mapped onto the API's permission catalog. Every active member
 * already holds the Member role's permissions (api_design.md §1), so none of those is listed. Codes stay internal.
 */
export const PERMISSION_GROUPS: readonly PermissionGroup[] = [
  {
    group: "Knowledge",
    title: (t) => t.permissions.groups.knowledge,
    items: [
      {
        id: "knowledge",
        title: (t) => t.permissions.items.knowledge,
        permissions: [
          ...crud("items", ["create", "update", "move", "publish", "verify", "delete", "undelete", "get", "getIamPolicy", "setIamPolicy"]),
          ...crud("itemShortcuts", ["create", "delete", "get", "list"]),
          "contributions.review",
          ...crud("conceptProposals", ["get", "list", "decide"]),
          ...crud("knowledgeGaps", ["dismiss", "reopen"]),
        ],
      },
      {
        id: "sources",
        title: (t) => t.permissions.items.sources,
        permissions: [
          ...crud("sources", ["create", "update", "delete", "pause", "resume", "get", "list"]),
          ...crud("connections", ["create", "update", "delete", "get", "test", "reauthorize", "browseResources"]),
          ...crud("syncs", ["create", "get", "list"]),
          ...crud("ingestionRuns", ["create", "get", "list", "summarize", "cancel"]),
          ...crud("tasks", ["get", "list"]),
        ],
      },
      {
        id: "spaces",
        title: (t) => t.permissions.items.spaces,
        permissions: [
          ...crud("spaces", ["create", "update", "delete", "undelete", "getIamPolicy", "setIamPolicy"]),
          ...crud("spaceMembers", ["create", "delete", "get", "list"]),
          ...crud("materials", ["create", "delete", "get", "list"]),
          ...crud("announcements", ["create", "delete", "get", "list", "update"]),
          ...crud("events", ["create", "delete", "get", "list", "update"]),
          ...crud("requestTypes", ["create", "update", "delete", "undelete"]),
          "requests.answer",
        ],
      },
    ],
  },
  {
    group: "People",
    title: (t) => t.permissions.groups.people,
    items: [
      {
        id: "people",
        title: (t) => t.permissions.items.people,
        permissions: [
          ...crud("members", ["create", "delete", "suspend", "activate"]),
          ...crud("workspaces", ["getIamPolicy", "setIamPolicy", "analyzeIamPolicy"]),
          ...crud("groups", ["create", "update", "delete"]),
          ...crud("memberships", ["create", "delete", "get", "list"]),
        ],
      },
      { id: "roles", title: (t) => t.permissions.items.roles, permissions: crud("roles", ["create", "update", "delete", "undelete"]) },
      {
        id: "access",
        title: (t) => t.permissions.items.access,
        permissions: [...crud("requests", ["get", "approve", "deny", "sendBack", "update", "close"]), ...crud("requestMessages", ["create", "get", "list"])],
      },
    ],
  },
  {
    group: "Workspace",
    title: (t) => t.permissions.groups.workspace,
    items: [
      { id: "overview", title: (t) => t.permissions.items.overview, permissions: ["workspaces.getOverview", "knowledgeGaps.list", "knowledgeGaps.get"] },
      { id: "activity", title: (t) => t.permissions.items.activity, permissions: crud("auditEvents", ["list", "get", "export", "summarize"]) },
      {
        id: "settings",
        title: (t) => t.permissions.items.settings,
        permissions: [
          ...crud("workspaces", ["update", "updateSettings", "updateAssistant"]),
          // Workspace admins keep the classification schemes (preview `canManageTaxonomy`).
          ...crud("conceptSchemes", ["create", "update", "publish"]),
          ...crud("concepts", ["create", "update", "delete"]),
          ...crud("conceptRules", ["create", "update", "delete", "get", "list"]),
        ],
      },
    ],
  },
];

export const ROLE_PERMISSIONS: readonly RolePermission[] = PERMISSION_GROUPS.flatMap((g) => g.items);

/** How much of a permission a role holds: "some" is a role made outside this form (or before two permissions were joined). */
export function holding(item: RolePermission, held: ReadonlySet<string>): "all" | "some" | "none" {
  const n = item.permissions.filter((p) => held.has(p)).length;
  return n === item.permissions.length ? "all" : n ? "some" : "none";
}

/** Whether a role with these permissions adds nothing to a member (the API refuses such a role). */
export const addsNothing = (perms: readonly string[]) => {
  const held = new Set(perms);
  return ROLE_PERMISSIONS.every((item) => holding(item, held) === "none");
};

/** `held` with the item given in full, or taken away in full; every other permission stays. Sorted. */
export function withPermission(held: readonly string[], item: RolePermission, on: boolean): string[] {
  const rest = held.filter((p) => !item.permissions.includes(p));
  return (on ? [...rest, ...item.permissions] : rest).sort();
}

/* ── Add people ── */

export const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Emails typed or pasted, separated by commas, semicolons or whitespace; lower-cased, de-duplicated. */
export function splitEmails(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

/** "an.nguyen@x.com" → "An Nguyen" (avatar initials before the account is known). */
export function nameFromEmail(email: string): string {
  return (
    email
      .split("@")[0]
      .split(/[._-]+/)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(" ") || email
  );
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : textOf(peopleText).and({ first: names.slice(0, -1).join(", "), last: names[names.length - 1] });
}

/** Group name validation (create and rename). */
export function groupNameError(name: string, others: readonly string[]): string {
  const t = textOf(peopleText).nameError;
  const n = name.trim();
  if (!n) return t.groupEmpty;
  if (others.some((o) => o.toLowerCase() === n.toLowerCase())) return t.groupTaken;
  return "";
}

/** Role name validation (create and edit details). */
export function roleNameError(name: string, others: readonly string[]): string {
  const t = textOf(peopleText).nameError;
  const n = name.trim();
  if (!n) return t.roleEmpty;
  if (others.some((o) => o.toLowerCase() === n.toLowerCase())) return t.roleTaken;
  return "";
}

/**
 * Collection role words, one map product-wide (preview `KB_ROLES`): Viewer · Editor · Owner. Each word is read in the
 * active language when it is looked up.
 */
export const ACCESS_LABEL: Readonly<Record<string, string>> = {
  get "roles/collectionOwner"() {
    return textOf(peopleText).access.owner;
  },
  get "roles/collectionEditor"() {
    return textOf(peopleText).access.editor;
  },
  get "roles/collectionViewer"() {
    return textOf(peopleText).access.viewer;
  },
};

/** A collection role's word; Viewer for a role without one. */
export const accessLabel = (role: string | undefined): string => ACCESS_LABEL[role ?? ""] ?? textOf(peopleText).access.viewer;

/** List tools (search, filters, bulk) appear from 7 rows, or while a filter is set (preview core `needsTools`). */
export const needsTools = (rows: number, filtered: boolean) => rows >= 7 || filtered;

/** Roles `principal` holds in `policy` (a collection's own grants). */
export const rolesOf = (policy: PolicyLike, principal: string): string[] => (policy.bindings ?? []).filter((b) => b.members.includes(principal)).map((b) => b.role);

/** `policy` with `principal` added to each of `roles` (Undo of a group delete restores its collection grants). */
export function withGrants(policy: PolicyLike, principal: string, roles: readonly string[]): PolicyLike {
  const bindings = (policy.bindings ?? []).map((b) => (roles.includes(b.role) && !b.members.includes(principal) ? { ...b, members: [...b.members, principal] } : b));
  for (const role of roles) if (!bindings.some((b) => b.role === role)) bindings.push({ role, members: [principal] });
  return { ...policy, bindings };
}
/** Most capable collection role among `roles`, or null. */
export function topCollectionRole(roles: readonly string[] | undefined): string | null {
  return ["roles/collectionOwner", "roles/collectionEditor", "roles/collectionViewer"].find((r) => roles?.includes(r)) ?? null;
}

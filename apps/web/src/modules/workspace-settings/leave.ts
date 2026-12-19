/** Leaving a workspace: read by the account menu on every route, so it imports nothing (no settings catalog). */

/**
 * Can the caller leave this workspace by themselves? Any member, except the last active workspace admin.
 * `activeAdmins` is the number of active workspace admins, read only for an admin (`undefined` while unknown).
 * Null means unknown: the account menu hides Leave until it knows.
 */
export function canLeaveWorkspace(roles: readonly string[] | undefined, activeAdmins: number | undefined): boolean | null {
  if (!roles) return null;
  if (!roles.includes("roles/workspaceAdmin")) return true;
  return activeAdmins === undefined ? null : activeAdmins > 1;
}

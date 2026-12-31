import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { ADMIN_ROLE, MEMBER_ROLE, ROLE_PERMISSIONS, accountGuard, directRoles, holding, leavesNoAdmin, primaryRole, roleGuard, splitEmails, withPermission, withRoles, workspaceRoles } = await import("../src/modules/people/model.ts");

const CUSTOM = "workspaces/w/roles/auditor";
const ROLE_NAMES = new Set([ADMIN_ROLE, MEMBER_ROLE, CUSTOM]);

test("withRoles moves a user to exactly one workspace role and keeps everything else", () => {
  const policy = {
    etag: "e1",
    bindings: [
      { role: ADMIN_ROLE, members: ["user:a", "user:b"] },
      { role: MEMBER_ROLE, members: ["user:c"] },
      { role: "roles/collectionViewer", members: ["user:b", "group:g1"] },
    ],
  };
  const next = withRoles(policy, new Map([["b", CUSTOM], ["c", ADMIN_ROLE]]), ROLE_NAMES);
  assert.equal(next.etag, "e1");
  assert.deepEqual(next.bindings, [
    { role: ADMIN_ROLE, members: ["user:a", "user:c"] },
    { role: "roles/collectionViewer", members: ["user:b", "group:g1"] },
    { role: CUSTOM, members: ["user:b"] },
  ]);
  assert.deepEqual(policy.bindings[0].members, ["user:a", "user:b"], "input is not mutated");
});

test("primaryRole and directRoles read one role per member", () => {
  const policy = { bindings: [{ role: MEMBER_ROLE, members: ["user:x"] }, { role: CUSTOM, members: ["user:x"] }] };
  assert.deepEqual(directRoles(policy, "x", ROLE_NAMES), [MEMBER_ROLE, CUSTOM]);
  assert.equal(primaryRole([MEMBER_ROLE, CUSTOM]), CUSTOM);
  assert.equal(primaryRole([CUSTOM, ADMIN_ROLE]), ADMIN_ROLE);
  assert.equal(primaryRole([]), MEMBER_ROLE);
});

test("self and last-admin guards", () => {
  const people = [
    { user: "users/me", role: ADMIN_ROLE, state: "ACTIVE" },
    { user: "users/other", role: ADMIN_ROLE, state: "SUSPENDED" },
    { user: "users/m", role: MEMBER_ROLE, state: "ACTIVE" },
  ];
  assert.equal(roleGuard(people[0], people, "users/me"), "Bạn không thể đổi vai trò của chính mình");
  assert.equal(roleGuard(people[0], people, "users/m"), "Quản trị viên không gian làm việc cuối cùng phải giữ vai trò này");
  assert.equal(roleGuard(people[2], people, "users/me"), "");
  assert.equal(accountGuard(people[0], people, "users/m", "remove"), "Bạn không thể gỡ quản trị viên không gian làm việc cuối cùng");
  assert.equal(accountGuard(people[2], people, "users/m", "suspend"), "Bạn không thể tạm ngưng chính mình");
  assert.equal(leavesNoAdmin([people[0]], MEMBER_ROLE, people), true);
  assert.equal(leavesNoAdmin([people[0]], ADMIN_ROLE, people), false);
});

test("a permission is given and taken away whole, and other permissions stay", () => {
  const activity = ROLE_PERMISSIONS.find((i) => i.id === "activity")!;
  assert.equal(holding(activity, new Set(["items.list"])), "none");
  assert.equal(holding(activity, new Set(["auditEvents.list"])), "some");
  const on = withPermission(["auditEvents.list", "items.list"], activity, true);
  assert.equal(holding(activity, new Set(on)), "all");
  assert.equal(on.filter((p) => p === "auditEvents.list").length, 1);
  assert.deepEqual(withPermission(on, activity, false), ["items.list"]);
});

test("no permission belongs to two role permissions, so taking one away never weakens another", () => {
  const all = ROLE_PERMISSIONS.flatMap((i) => i.permissions);
  assert.equal(new Set(all).size, all.length);
});

test("workspaceRoles lists built-ins first, then custom roles by name", () => {
  const roles = workspaceRoles(
    [
      { name: "roles/collectionViewer", displayName: "Collection Viewer", includedPermissions: [] },
      { name: MEMBER_ROLE, displayName: "Workspace Member", includedPermissions: ["items.list"] },
      { name: ADMIN_ROLE, displayName: "Workspace Admin", includedPermissions: [] },
    ],
    [
      { name: "workspaces/w/roles/z", displayName: "Zeta", includedPermissions: [] },
      { name: "workspaces/w/roles/a", displayName: "Alpha", includedPermissions: [] },
    ],
  );
  assert.deepEqual(
    roles.map((r) => [r.label, r.builtIn]),
    [["Quản trị viên", true], ["Thành viên", true], ["Alpha", false], ["Zeta", false]],
  );
});

test("emails split on commas, semicolons and spaces", () => {
  assert.deepEqual(splitEmails(" A@x.com, b@x.com;a@x.com\nc@x.com "), ["a@x.com", "b@x.com", "c@x.com"]);
});

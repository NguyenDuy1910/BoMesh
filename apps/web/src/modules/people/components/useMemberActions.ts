"use client";

import { useWorkspace } from "@/lib/workspace";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { confirm, toast } from "@/components/ui";
import { peopleText } from "@/i18n/messages/people";

import { activateMember, addToGroup, createMember, deleteMember, suspendMember } from "../api";
import { accountGuard, leavesNoAdmin, roleGuard } from "../model";
import { applyRoles, usePeopleClient, type Directory, type Person } from "../queries";

const fail = (error: unknown) => toast(errorMessage(error), { tone: "danger" });

/** Membership actions shared by the Members table, bulk bar and member drawer (preview setRole/suspend/reactivate/remove). */
export function useMemberActions(dir: Directory | undefined) {
  const { refresh, ws } = usePeopleClient();
  const { workspace } = useWorkspace();
  const t = useMessages(peopleText);
  const roleNames = new Set(dir?.roles.map((r) => r.name) ?? []);

  /** Change role for one or more members; guarded (self, last admin) and undoable. */
  async function setRole(all: readonly Person[], role: string, after?: () => void) {
    if (!dir) return;
    const target = dir.roleByName.get(role);
    if (!target) return;
    const blocked = all.filter((p) => roleGuard(p, dir.admins, dir.self) && p.role !== role);
    const changing = all.filter((p) => !roleGuard(p, dir.admins, dir.self) && p.role !== role);
    if (leavesNoAdmin(changing, role, dir.admins)) {
      toast(t.memberActions.keepAdmin, { tone: "danger" });
      return;
    }
    after?.();
    if (!changing.length) {
      if (blocked.length) toast(blocked.some((p) => p.user === dir.self) ? t.guard.ownRole : t.guard.lastAdminRole, { tone: "danger" });
      return;
    }
    const prev = new Map(changing.map((p) => [p.user, p.role]));
    try {
      await applyRoles(ws, new Map(changing.map((p) => [p.user, role])), roleNames);
    } catch (error) {
      fail(error);
      refresh();
      return;
    }
    refresh();
    const msg =
      changing.length > 1
        ? t.memberActions.roleChangedMany({ count: changing.length, role: target.label, skipped: blocked.length })
        : t.memberActions.roleChangedOne({ name: changing[0].displayName, role: target.label, skipped: blocked.length });
    toast(msg, {
      undo: () => {
        void applyRoles(ws, prev, roleNames)
          .then(() => toast(t.memberActions.roleUndone, { tone: "accent" }))
          .catch(fail)
          .finally(refresh);
      },
    });
  }

  /** Suspend one or more members (preview `suspend`): applies at once with Undo; you and the last admin are skipped. */
  async function suspend(people: readonly Person[], after?: () => void) {
    if (!dir) return;
    const all = people.filter((p) => p.state !== "SUSPENDED");
    const ms = all.filter((p) => !accountGuard(p, dir.admins, dir.self, "suspend"));
    if (!ms.length) {
      toast(all.length ? accountGuard(all[0], dir.admins, dir.self, "suspend") : t.memberActions.allSuspended, { tone: "danger" });
      return;
    }
    const one = ms.length === 1;
    const skipped = all.length - ms.length;
    try {
      await Promise.all(ms.map((p) => suspendMember(ws, p.name)));
    } catch (error) {
      fail(error);
      refresh();
      return;
    }
    after?.();
    refresh();
    toast(one ? t.memberActions.suspendedOne({ name: ms[0].displayName, skipped }) : t.memberActions.suspendedMany({ count: ms.length, skipped }), {
      undo: () => void Promise.all(ms.map((p) => activateMember(ws, p.name))).catch(fail).finally(refresh),
    });
  }

  async function reactivate(person: Person) {
    try {
      await activateMember(ws, person.name);
    } catch (error) {
      fail(error);
      return;
    }
    refresh();
    toast(t.memberActions.reactivated({ name: person.displayName }), {
      undo: () => void suspendMember(ws, person.name).catch(fail).finally(refresh),
    });
  }

  /** Remove from the workspace; Undo adds the account back with its role and groups. */
  async function remove(person: Person, after?: () => void) {
    if (!dir || accountGuard(person, dir.admins, dir.self, "remove")) return;
    const ok = await confirm({
      title: t.memberActions.removeTitle({ name: person.displayName }),
      description: t.memberActions.removeDescription({ workspace: workspace.displayName }),
      confirmLabel: t.memberActions.remove,
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteMember(ws, person.name);
    } catch (error) {
      fail(error);
      return;
    }
    after?.();
    refresh();
    toast(t.memberActions.removed({ name: person.displayName }), {
      undo: () =>
        void createMember(ws, person.user, [person.role])
          .then((m) => Promise.all(person.groups.map((g) => addToGroup(ws, g, m.name ?? person.name))))
          .catch(fail)
          .finally(refresh),
    });
  }

  return { setRole, suspend, reactivate, remove };
}

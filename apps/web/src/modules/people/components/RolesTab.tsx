"use client";

import { Button, Checkbox } from "@heroui/react";
import clsx from "clsx";
import { Fragment, useRef, useState } from "react";

import { EmptyState, Gate, ItemIcon, LinkButton, List, ListItem, SkeletonRows, Tick, UserAvatar, toast } from "@/components/ui";
import { ArrowRightIcon, BookIcon, BuildingIcon, type IconComponent, PencilIcon, ShieldIcon, TrashIcon, UsersIcon } from "@/components/ui/icons";
import { peopleText } from "@/i18n/messages/people";
import { errorMessage, resourceId } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { CATEGORY_TONES, categoryTone, type CategoryTone } from "@/lib/tones";
import { useWorkspace } from "@/lib/workspace";

import { deleteRole, undeleteRole, updateRole } from "../api";
import { PERMISSION_GROUPS, addsNothing, holding, memberFilter, withPermission, type RolePermission, type WorkspaceRole } from "../model";
import { useMemberPages, useOwnPermissions, usePeopleClient, type Directory } from "../queries";
import { Dialog } from "./Dialog";
import { MoreMenu } from "./MoreMenu";
import { RoleForm } from "./RoleForm";
import { RoleSelect } from "./RoleSelect";

type DirQuery = { data?: Directory; isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };

const fail = (error: unknown) => toast(errorMessage(error), { tone: "danger" });

/** Permission group marks (preview `PERM_GROUP_MARK`). */
const GROUP_MARKS: Readonly<Record<string, readonly [IconComponent, CategoryTone]>> = {
  Knowledge: [BookIcon, "teal"],
  People: [UsersIcon, "violet"],
  Workspace: [BuildingIcon, "blue"],
};

function PermissionGroupMark({ group }: { group: string }) {
  const [icon, tone] = GROUP_MARKS[group] ?? [ShieldIcon, categoryTone(group)];
  return <ItemIcon icon={icon} tone={tone} size="sm" />;
}

/**
 * Ticks saved as they are made. Each role shows its ticks at once while they are sent one after another, the latest
 * whole; a refused one puts the role back as the server has it.
 */
function useRoleTicks() {
  const { ws, refresh } = usePeopleClient();
  const t = useMessages(peopleText);
  const [ticked, setTicked] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const sending = useRef(new Map<string, { perms: string[]; etag?: string }>());

  const send = async (role: WorkspaceRole, entry: { perms: string[]; etag?: string }) => {
    try {
      let sent: string[];
      do {
        do {
          sent = entry.perms;
          entry.etag = (await updateRole(ws, role.name, { includedPermissions: sent }, entry.etag)).etag;
        } while (sent !== entry.perms);
        await refresh();
      } while (sent !== entry.perms);
      toast(t.roleForm.saved({ name: role.label }));
    } catch (error) {
      fail(error);
      await refresh();
    } finally {
      sending.current.delete(role.name);
      setTicked((now) => new Map([...now].filter(([name]) => name !== role.name)));
    }
  };

  const tick = (role: WorkspaceRole, item: RolePermission, on: boolean) => {
    const entry = sending.current.get(role.name);
    const perms = withPermission(entry?.perms ?? role.permissions, item, on);
    if (addsNothing(perms)) return void toast(t.roles.lastPermission, { tone: "warning" });
    setTicked((now) => new Map(now).set(role.name, perms));
    if (entry) {
      entry.perms = perms;
      return;
    }
    const first = { perms, etag: role.etag };
    sending.current.set(role.name, first);
    void send(role, first);
  };

  return { ticked, tick };
}

/**
 * Roles (preview `rolesTab`): what each role adds, compared at a glance — permissions down the side, one column per role
 * (built-in first). What every member can do anyway is one line above the table. A custom role's cells are checkboxes, saved
 * as they are ticked (ticking back undoes it), and its column has the ⋯ menu: Rename and Delete. Built-in roles are read only. Phones show one role's column at a time, picked above the table.
 * Create role lives in the page header (`creating`).
 */
export function RolesTab({
  query,
  selected,
  onShowMembers,
  creating,
  onCreatingChange,
}: {
  query: DirQuery;
  /** `?role=` value (bare role ID): the role to show first on phones. */
  selected: string | null;
  onShowMembers: (role: string, fromBlocked?: boolean) => void;
  creating: boolean;
  onCreatingChange: (open: boolean) => void;
}) {
  const t = useMessages(peopleText);
  const { can } = useWorkspace();
  const { ws, refresh } = usePeopleClient();
  const own = useOwnPermissions();
  const { ticked, tick } = useRoleTicks();
  const manage = can("roles.create");
  const [focus, setFocus] = useState<string | null>(null);
  const [editing, setEditing] = useState<WorkspaceRole | null>(null);
  const [blocked, setBlocked] = useState<WorkspaceRole | null>(null);

  // No one holds it (else it's blocked), so deleting is reversible: at once, with Undo.
  const remove = async (role: WorkspaceRole, people: number) => {
    if (people) return setBlocked(role);
    try {
      await deleteRole(ws, role.name);
    } catch (error) {
      return fail(error);
    }
    void refresh();
    toast(t.roles.deleted({ name: role.label }), { undo: () => void undeleteRole(ws, role.name).catch(fail).finally(() => void refresh()) });
  };

  return (
    <Gate query={query} skeleton={<SkeletonRows rows={5} />} isEmpty={(d) => !d.roles.length} empty={<EmptyState icon={ShieldIcon} boxed title={t.roles.emptyTitle} description={t.roles.emptyDescription} />}>
      {(dir) => {
        const roles = dir.roles;
        const shown = roles.find((r) => r.name === focus) ?? roles.find((r) => resourceId(r.name) === selected) ?? roles[0];
        const heldBy = new Map(roles.map((r) => [r.name, new Set(ticked.get(r.name) ?? r.permissions)]));
        const editable = (role: WorkspaceRole) => manage && !role.builtIn;
        const cell = (role: WorkspaceRole, item: RolePermission) => {
          const state = holding(item, heldBy.get(role.name)!);
          if (editable(role)) {
            const mine = item.permissions.every((p) => own.data?.has(p));
            return (
              <Checkbox
                aria-label={t.roles.tickLabel({ permission: item.title(t), role: role.label })}
                isSelected={state === "all"}
                isIndeterminate={state === "some"}
                // What the caller doesn't hold can be taken away, never added (ROLE_ESCALATION).
                isDisabled={state === "none" && !mine}
                onChange={() => tick(role, item, state !== "all" && mine)}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                </Checkbox.Content>
              </Checkbox>
            );
          }
          return state === "some" ? <span className="t-xs muted">{t.roles.partly}</span> : <Tick on={state === "all"} />;
        };

        return (
          <>
            <p className="t-sm muted mb-16">{t.roles.everyMember} {roles.some(editable) ? t.roles.tickHint : t.roles.addHint}</p>
            <div className="ppl-mx-pick">
              <RoleSelect value={shown.name} roles={roles} onChange={setFocus} ariaLabel={t.roles.pickLabel} fullWidth />
            </div>
            <div className="ppl-mx table-root table-root--primary">
              <div className="table__scroll-container">
                <table className="table__content" aria-label={t.roles.tableLabel}>
                  <thead className="table__header">
                    <tr>
                      <th scope="col" className="table__column ppl-mx__perm">
                        <span className="sr-only">{t.roles.permissions}</span>
                      </th>
                      {roles.map((r, i) => {
                        const people = dir.roleCounts.get(r.name) ?? 0;
                        return (
                          <th key={r.name} scope="col" className={clsx("table__column ppl-mx__role", r === shown && "is-focus")}>
                            <div className="ppl-mx__head">
                              {editable(r) ? (
                                <span className="ppl-mx__more">
                                  <MoreMenu
                                    label={t.roles.actions({ name: r.label })}
                                    actions={[
                                      { id: "rename", label: t.roleForm.renameTitle, icon: PencilIcon, onAction: () => setEditing(r) },
                                      { id: "delete", label: t.roles.delete, icon: TrashIcon, danger: true, sep: true, onAction: () => void remove(r, people) },
                                    ]}
                                  />
                                </span>
                              ) : null}
                              <ItemIcon icon={ShieldIcon} tone={CATEGORY_TONES[i % CATEGORY_TONES.length]} size="sm" />
                              <span className="ppl-mx__name truncate" translate={r.builtIn ? undefined : "no"}>
                                {r.label}
                              </span>
                              <div className="ppl-mx__count">{people ? <LinkButton onPress={() => onShowMembers(r.name)}>{plural(people, "person")}</LinkButton> : plural(0, "person")}</div>
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="table__body">
                    {PERMISSION_GROUPS.map((g) => (
                      <Fragment key={g.group}>
                        <tr className="ppl-mx__group">
                          <th scope="rowgroup" colSpan={roles.length + 1}>
                            <span className="ppl-mx__band">
                              <PermissionGroupMark group={g.group} />
                              <span className="ppl-mx__gname">{g.title(t)}</span>
                            </span>
                          </th>
                        </tr>
                        {g.items.map((item) => (
                          <tr key={item.id} className="table__row ppl-mx__row">
                            <th scope="row" className="table__cell ppl-mx__perm">
                              {item.title(t)}
                            </th>
                            {roles.map((r) => (
                              <td key={r.name} className={clsx("table__cell ppl-mx__cell", editable(r) && "ppl-mx__cell--edit", r === shown && "is-focus")}>
                                {cell(r, item)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {creating || editing ? (
              <RoleForm
                key={editing?.name ?? "new"}
                role={editing}
                dir={dir}
                onClose={() => {
                  setEditing(null);
                  onCreatingChange(false);
                }}
                onSaved={setFocus}
              />
            ) : null}
            <BlockedDialog role={blocked} dir={dir} onClose={() => setBlocked(null)} onShowMembers={(name) => onShowMembers(name, true)} />
          </>
        );
      }}
    </Gate>
  );
}

/** A role still in use can't be deleted (preview `M['ppl-role-blocked']`): who holds it, and Show members. */
function BlockedDialog({ role, dir, onClose, onShowMembers }: { role: WorkspaceRole | null; dir: Directory; onClose: () => void; onShowMembers: (role: string) => void }) {
  const t = useMessages(peopleText);
  const count = role ? (dir.roleCounts.get(role.name) ?? 0) : 0;
  const shown = useMemberPages(dir, memberFilter({ role: role?.name }), { pageSize: 3, enabled: Boolean(role) }).rows ?? [];
  return (
    <Dialog
      isOpen={Boolean(role)}
      onClose={onClose}
      icon={ShieldIcon}
      tone="warning"
      title={t.roles.blockedTitle({ name: role?.label ?? "" })}
      description={t.roles.blockedDescription}
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t.common.cancel}
          </Button>
          <Button
            variant="primary"
            onPress={() => {
              onClose();
              if (role) onShowMembers(role.name);
            }}
          >
            {t.roles.showMembers}
            <ArrowRightIcon className="i" aria-hidden />
          </Button>
        </>
      }
    >
      <div>
        <div className="t-sm muted mb-8">{t.roles.holders(count)}</div>
        <List className="ppl-blocked">
          {shown.map((p) => (
            <ListItem key={p.id} lead={<UserAvatar name={p.displayName} size="sm" />} title={p.displayName} contentTitle description={<span translate="no">{p.email}</span>} />
          ))}
        </List>
        {count > shown.length ? <p className="t-sm muted mt-8">{t.roles.andMore(count - shown.length)}</p> : null}
      </div>
    </Dialog>
  );
}

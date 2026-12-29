"use client";

import { useState } from "react";

import { EmptyState, IconButton, ItemIcon, List, ListItem, Pager, SearchInput, UserAvatar, confirm, toast } from "@/components/ui";
import { PencilIcon, PlusIcon, TrashIcon, UsersIcon, XIcon } from "@/components/ui/icons";
import { peopleText } from "@/i18n/messages/people";
import { errorMessage, resourceId } from "@/lib/api/client";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { addToGroup, createGroup, deleteGroup, getItemPolicy, listAllMembers, removeFromGroup, setItemPolicy, type Group } from "../api";
import { literal, memberFilter, rolesOf, withGrants } from "../model";
import { useMemberPages, usePeopleClient, type Directory, type Person } from "../queries";
import { ALL_MEMBERS_VIA, KnowledgeAccessList, useKnowledgeAccess } from "./KnowledgeAccess";
import { MoreMenu } from "./MoreMenu";
import { DrawerSection, SideDrawer } from "./SideDrawer";

const fail = (error: unknown) => toast(errorMessage(error), { tone: "danger" });
const PAGE = 20;
/** Undo of a group delete puts back at most this many memberships (read just before the delete). */
const UNDO_MEMBERS = 2000;

/**
 * Group drawer (preview `DR['ppl-group']`): members first (add by search, remove; instant with Undo), then the
 * collections shared with it; ⋯ Edit details · Delete group (confirm, then Undo).
 */
export function GroupDrawer({ dir, groupName, onClose, onEdit }: { dir: Directory | undefined; groupName: string | null; onClose: () => void; onEdit: (group: Group) => void }) {
  const { can } = useWorkspace();
  const manage = can("groups.create");
  const t = useMessages(peopleText);
  const group = groupName ? dir?.groupByName.get(groupName) : undefined;
  return (
    <SideDrawer
      isOpen={Boolean(groupName)}
      onClose={onClose}
      title={group ? group.displayName : t.groupDrawer.deletedTitle}
      contentTitle={Boolean(group)}
      description={group?.description ? <span translate="no">{group.description}</span> : undefined}
      lead={group ? <ItemIcon icon={UsersIcon} tone="accent" /> : undefined}
      headActions={group && manage ? <GroupMenu group={group} onEdit={onEdit} onDeleted={onClose} /> : null}
    >
      {group && dir ? <GroupBody group={group} dir={dir} manage={manage} /> : dir ? <EmptyState icon={UsersIcon} compact title={t.groupDrawer.gone} /> : null}
    </SideDrawer>
  );
}

function GroupMenu({ group, onEdit, onDeleted }: { group: Group; onEdit: (group: Group) => void; onDeleted: () => void }) {
  const { ws, refresh } = usePeopleClient();
  const t = useMessages(peopleText);
  const name = group.name ?? "";
  const access = useKnowledgeAccess({ groups: [name], groupLabel: () => group.displayName });

  async function remove() {
    const count = group.memberCount ?? 0;
    const shared = (access.data ?? []).filter((a) => a.via !== ALL_MEMBERS_VIA);
    const ok = await confirm({
      title: t.groupDrawer.deleteTitle({ name: group.displayName }),
      description: [
        count ? t.groupDrawer.membersKeep : t.groupDrawer.nobody,
        shared.length === 1 ? t.groupDrawer.oneStopsSharing : shared.length ? t.groupDrawer.manyStopSharing(shared.length) : "",
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: t.groupDrawer.delete,
      tone: "danger",
    });
    if (!ok) return;
    const id = resourceId(name);
    const principal = `group:${id}`;
    try {
      // What Undo puts back: the group under its old ID, its members, and its grants on collections.
      const members = count ? await listAllMembers(ws, `groups:${literal(name)}`, UNDO_MEMBERS) : [];
      const grants = await Promise.all(
        shared.map(async (a) => {
          const item = `workspaces/${ws}/items/${a.id}`;
          return { item, roles: rolesOf(await getItemPolicy(ws, item), principal) };
        }),
      );
      await deleteGroup(ws, name);
      onDeleted();
      void refresh();
      toast(t.groupDrawer.deleted({ name: group.displayName }), {
        undo: () =>
          void (async () => {
            await createGroup(ws, { displayName: group.displayName, description: group.description ?? "" }, id);
            await Promise.all(members.map((m) => addToGroup(ws, name, m.name ?? "")));
            for (const { item, roles } of grants) {
              if (roles.length) await setItemPolicy(ws, item, withGrants(await getItemPolicy(ws, item), principal, roles));
            }
          })()
            .catch(fail)
            .finally(() => void refresh()),
      });
    } catch (error) {
      fail(error);
    }
  }

  return (
    <MoreMenu
      actions={[
        { id: "edit", label: t.groupDrawer.editDetails, icon: PencilIcon, onAction: () => onEdit(group) },
        { id: "delete", label: t.groupDrawer.delete, icon: TrashIcon, danger: true, sep: true, onAction: () => void remove() },
      ]}
    />
  );
}

function GroupBody({ group, dir, manage }: { group: Group; dir: Directory; manage: boolean }) {
  const { ws, refresh } = usePeopleClient();
  const m = useMessages();
  const t = useMessages(peopleText);
  const [q, setQ] = useState("");
  const name = group.name ?? "";
  const membersPage = useMemberPages(dir, memberFilter({ group: name }), { pageSize: PAGE });
  const members = membersPage.rows ?? [];
  const access = useKnowledgeAccess({ groups: [name], groupLabel: () => group.displayName });
  const shared = { ...access, data: access.data?.filter((a) => a.via !== ALL_MEMBERS_VIA) };
  const needle = useDebounced(q.trim(), SEARCH_PAUSE_MS);
  const found = useMemberPages(dir, memberFilter({ q: needle, notGroup: name }), { pageSize: 6, enabled: Boolean(needle) });
  const candidates = needle ? (found.rows ?? []) : [];

  async function add(person: Person) {
    setQ("");
    try {
      await addToGroup(ws, name, person.name);
    } catch (error) {
      fail(error);
      return;
    }
    void refresh();
    toast(t.memberDrawer.addedTo({ name: person.displayName, group: group.displayName }), {
      undo: () => void removeFromGroup(ws, name, person.name).catch(fail).finally(() => void refresh()),
    });
  }

  async function drop(person: Person) {
    try {
      await removeFromGroup(ws, name, person.name);
    } catch (error) {
      fail(error);
      return;
    }
    void refresh();
    toast(t.memberDrawer.removedFrom({ name: person.displayName, group: group.displayName }), {
      undo: () => void addToGroup(ws, name, person.name).catch(fail).finally(() => void refresh()),
    });
  }

  return (
    <>
      <DrawerSection title={t.groupDrawer.membersTitle(group.memberCount ?? members.length)}>
        {manage ? (
          <>
            <SearchInput value={q} onChange={setQ} placeholder={t.groupDrawer.addPlaceholder} label={t.groupDrawer.addLabel} fullWidth className="ppl-full" />
            {q.trim() ? (
              <div className="mt-8">
                {candidates.length ? (
                  <List>
                    {candidates.map((p) => (
                      <ListItem
                        key={p.id}
                        className="ppl-cand"
                        lead={<UserAvatar name={p.displayName} size="sm" />}
                        title={p.displayName}
                        contentTitle
                        description={<span translate="no">{p.email}</span>}
                        onPress={() => void add(p)}
                        actions={
                          <span className="ppl-cand__add">
                            <PlusIcon className="i i-sm" aria-hidden />
                            {t.groupDrawer.add}
                          </span>
                        }
                      />
                    ))}
                  </List>
                ) : found.isPending ? null : (
                  <p className="t-sm muted">{t.groupDrawer.noOneElse({ q })}</p>
                )}
              </div>
            ) : null}
          </>
        ) : null}
        <div className="mt-12">
          {members.length ? (
            <List>
              {members.map((p) => (
                <ListItem
                  key={p.id}
                  lead={<UserAvatar name={p.displayName} size="sm" />}
                  title={p.displayName}
                  contentTitle
                  description={dir.roleByName.get(p.role)?.label}
                  actions={
                    manage ? (
                      <span className="reveal-on-hover">
                        <IconButton icon={XIcon} tip={t.groupDrawer.removeFromGroup({ name: p.displayName })} size="sm" onPress={() => void drop(p)} />
                      </span>
                    ) : null
                  }
                />
              ))}
            </List>
          ) : q.trim() ? null : (
            <p className="t-sm muted">{manage ? t.groupDrawer.emptyManage : t.groupDrawer.empty}</p>
          )}
          {membersPage.page > 1 || membersPage.hasNext ? (
            <Pager page={membersPage.page} pageSize={PAGE} total={group.memberCount} pageCount={members.length} hasNext={membersPage.hasNext} onPageChange={membersPage.setPage} />
          ) : null}
        </div>
      </DrawerSection>
      <DrawerSection title={m.nav.collections}>
        <KnowledgeAccessList access={shared} linkTab="access" showVia={false} empty={t.groupDrawer.notShared} />
      </DrawerSection>
    </>
  );
}

"use client";

import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Callout, Disclosure, EmptyState, KeyValue, List, ListItem, StatusChip, UserAvatar, toast } from "@/components/ui";
import { LogInIcon, PauseIcon, PlayIcon, TrashIcon } from "@/components/ui/icons";
import { peopleText } from "@/i18n/messages/people";
import { errorMessage, resourceId } from "@/lib/api/client";
import { fmtDate, rel, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { SpaceMark, roleLabel, spaceType, useSpaces } from "@/modules/spaces";

import { addToGroup, lastSignIn, removeFromGroup } from "../api";
import { ADMIN_ROLE, accessLabel, accountGuard, roleGuard } from "../model";
import { peopleKeys, usePeopleClient, useAnalysis, usePerson, type Directory, type Person } from "../queries";
import { GroupChecks } from "./GroupChecks";
import { ALL_MEMBERS_VIA, BaseDot, DIRECT_VIA, useKnowledgeAccess, viaText } from "./KnowledgeAccess";
import { MoreMenu, type MenuAction } from "./MoreMenu";
import { RoleSelect } from "./RoleSelect";
import { DrawerSection, SideDrawer } from "./SideDrawer";
import { useMemberActions } from "./useMemberActions";

const KB_PREVIEW = 5;
const fail = (error: unknown) => toast(errorMessage(error), { tone: "danger" });

/**
 * Member drawer (preview `DR['ppl-member']`): role, groups, effective knowledge access, spaces and sign-in details.
 * Every change applies at once with Undo (no draft); ⋯ Suspend · Remove from workspace.
 */
export function MemberDrawer({ dir, memberId, onClose }: { dir: Directory | undefined; memberId: string | null; onClose: () => void }) {
  const { can } = useWorkspace();
  const actions = useMemberActions(dir);
  const { person, gone } = usePerson(dir, memberId);
  const t = useMessages(peopleText);

  const menu: MenuAction[] = [];
  if (person && dir && can("members.delete")) {
    if (person.state !== "SUSPENDED" && !accountGuard(person, dir.admins, dir.self, "suspend")) {
      menu.push({ id: "suspend", label: t.memberDrawer.suspend, icon: PauseIcon, onAction: () => void actions.suspend([person]) });
    }
    if (!accountGuard(person, dir.admins, dir.self, "remove")) {
      menu.push({ id: "remove", label: t.memberDrawer.removeFromWorkspace, icon: TrashIcon, danger: true, sep: menu.length > 0, onAction: () => void actions.remove(person, onClose) });
    }
  }
  const lastActive = person?.member.lastActiveTime;

  return (
    <SideDrawer
      isOpen={Boolean(memberId)}
      onClose={onClose}
      title={
        person ? (
          <span className="row gap-8">
            <span className="truncate" translate="no">
              {person.displayName}
            </span>
            {person.user === dir?.self ? <StatusChip label={t.common.you} dot={false} size="sm" /> : null}
          </span>
        ) : gone ? (
          t.memberDrawer.removedTitle
        ) : (
          "…"
        )
      }
      description={
        person ? (
          <>
            <span translate="no">{person.email}</span>
            {lastActive ? (
              <>
                {" · "}
                <span>{t.memberDrawer.lastActive({ when: relInline(lastActive) })}</span>
              </>
            ) : null}
          </>
        ) : undefined
      }
      lead={person ? <UserAvatar name={person.displayName} size="lg" /> : undefined}
      headActions={menu.length ? <MoreMenu actions={menu} /> : null}
    >
      {person && dir ? (
        <MemberBody key={person.id} person={person} dir={dir} onReactivate={() => void actions.reactivate(person)} onRole={(role) => void actions.setRole([person], role)} />
      ) : dir && gone ? (
        <EmptyState compact title={t.memberDrawer.noLongerMember} />
      ) : null}
    </SideDrawer>
  );
}

function MemberBody({ person, dir, onReactivate, onRole }: { person: Person; dir: Directory; onReactivate: () => void; onRole: (role: string) => void }) {
  const { id: ws, can, hasModule, settings } = useWorkspace();
  const { refresh } = usePeopleClient();
  const m = useMessages();
  const t = useMessages(peopleText);
  const [allKb, setAllKb] = useState(false);
  const role = dir.roleByName.get(person.role) ?? dir.roles[0];
  const rWhy = roleGuard(person, dir.admins, dir.self);
  const manage = can("members.create");
  const access = useKnowledgeAccess({ user: person.user, groups: person.groups, currentGroups: person.groups, groupLabel: (g) => dir.groupByName.get(g)?.displayName ?? "" });
  const analysis = useAnalysis(`user:${resourceId(person.user)}`, { enabled: hasModule("spaces") });
  const spaces = useSpaces();
  const signIn = useQuery({ queryKey: peopleKeys.lastSignIn(ws, person.user), queryFn: () => lastSignIn(ws, person.user), enabled: can("auditEvents.list") });
  const spaceRows = (analysis.data?.results ?? []).flatMap((r) => {
    const space = r.resource?.includes("/spaces/") ? spaces.data?.find((s) => s.name === r.resource) : undefined;
    const key = ["roles/spaceLead", "roles/spaceStaff", "roles/spaceMember"].find((x) => r.roles?.includes(x));
    return space && key ? [{ space, type: spaceType(space.spaceType, settings), key }] : [];
  });

  // Add to or take out of a group: applies at once with Undo.
  async function toggleGroup(next: string[]) {
    const added = next.find((g) => !person.groups.includes(g));
    const group = added ?? person.groups.find((g) => !next.includes(g));
    if (!group) return;
    const label = dir.groupByName.get(group)?.displayName ?? t.memberDrawer.groupFallback;
    try {
      await (added ? addToGroup(ws, group, person.name) : removeFromGroup(ws, group, person.name));
    } catch (error) {
      fail(error);
      return;
    }
    void refresh();
    toast(added ? t.memberDrawer.addedTo({ name: person.displayName, group: label }) : t.memberDrawer.removedFrom({ name: person.displayName, group: label }), {
      undo: () =>
        void (added ? removeFromGroup(ws, group, person.name) : addToGroup(ws, group, person.name)).catch(fail).finally(() => void refresh()),
    });
  }

  const grants = access.data?.filter((a) => a.via !== ALL_MEMBERS_VIA) ?? [];
  const everyone = access.data?.filter((a) => a.via === ALL_MEMBERS_VIA).length ?? 0;
  const plus = everyone ? (
    <p className={grants.length ? "t-sm muted mt-8" : "t-sm muted"}>
      {grants.length ? t.memberDrawer.plusEveryone(everyone) : t.memberDrawer.onlyEveryone(everyone)}
    </p>
  ) : null;
  let knowledge;
  if (person.role === ADMIN_ROLE) knowledge = <p className="t-sm muted">{t.memberDrawer.adminOpensAll}</p>;
  else if (access.isPending) knowledge = <p className="t-sm muted">…</p>;
  else if (access.isError) knowledge = <p className="t-sm muted">{t.common.knowledgeAccessFailed}</p>;
  else if (grants.length) {
    knowledge = (
      <>
        <List>
          {(allKb ? grants : grants.slice(0, KB_PREVIEW)).map((a) => (
            <ListItem
              key={a.id}
              lead={<BaseDot id={a.id} />}
              title={a.name}
              contentTitle
              description={<span translate={a.via === DIRECT_VIA ? undefined : "no"}>{viaText(a.via, t)}</span>}
              meta={accessLabel(a.role)}
              href={`/studio/collections/${a.id}?tab=access`}
            />
          ))}
        </List>
        {grants.length > KB_PREVIEW ? (
          <div className="mt-8">
            <button type="button" className="link-button" onClick={() => setAllKb((v) => !v)}>
              {allKb ? t.memberDrawer.showLess : t.memberDrawer.showAll(grants.length)}
            </button>
          </div>
        ) : null}
        {plus}
      </>
    );
  } else knowledge = plus ?? <p className="t-sm muted">{t.memberDrawer.noneShared({ name: person.displayName })}</p>;

  return (
    <>
      {person.state === "SUSPENDED" ? (
        <div className="mb-16">
          <Callout
            tone="danger"
            title={t.memberDrawer.suspendedTitle}
            description={t.memberDrawer.suspendedDescription({ name: person.displayName })}
            actions={
              can("members.delete") ? (
                <Button variant="secondary" size="sm" onPress={onReactivate}>
                  <PlayIcon className="i" aria-hidden />
                  {t.memberDrawer.reactivate}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : null}
      <DrawerSection title={t.memberDrawer.role}>
        <RoleSelect ariaLabel={t.memberDrawer.role} value={person.role} roles={dir.roles} isDisabled={Boolean(rWhy) || !manage} onChange={onRole} description={rWhy || role?.description} fullWidth />
      </DrawerSection>
      <DrawerSection title={t.memberDrawer.groups}>
        {dir.groups.length ? <GroupChecks groups={dir.groups} value={person.groups} onChange={(next) => void toggleGroup(next)} isDisabled={!manage} /> : <p className="t-sm muted">{t.memberDrawer.noGroups}</p>}
      </DrawerSection>
      <DrawerSection title={t.memberDrawer.knowledgeAccess}>{knowledge}</DrawerSection>
      {hasModule("spaces") && spaceRows.length ? (
        <DrawerSection title={m.nav.spaces}>
          <List>
            {spaceRows.map(({ space, type, key }) => (
              <ListItem
                key={space.name}
                lead={<SpaceMark space={space} size={28} />}
                title={space.displayName}
                contentTitle
                description={type.label}
                meta={roleLabel(type, key)}
                href={`/space/${resourceId(space.name)}`}
              />
            ))}
          </List>
        </DrawerSection>
      ) : null}
      <section className="drawer__section">
        <Disclosure icon={LogInIcon} title={t.memberDrawer.signInDetails} summary={t.memberDrawer.joined({ date: fmtDate(person.member.joinTime) })}>
          <KeyValue
            pairs={[
              [
                t.memberDrawer.lastSignIn,
                !can("auditEvents.list")
                  ? "—"
                  : signIn.data
                    ? [rel(signIn.data.createTime), signIn.data.ipAddress].filter(Boolean).join(" · ")
                    : signIn.isPending
                      ? "…"
                      : t.memberDrawer.noSignIns,
              ],
            ]}
          />
        </Disclosure>
      </section>
    </>
  );
}

"use client";

import { Button } from "@heroui/react";

import { AdminHeader } from "@/components/admin";
import {
  ClearFilters,
  confirm,
  DataTable,
  EmptyState,
  FilterButton,
  Gate,
  KeyValue,
  List,
  ListItem,
  NoMatches,
  Page,
  Pager,
  SearchInput,
  SkeletonRows,
  StatusChip,
  SwitchRow,
  toast,
  UserAvatar,
  WorkspaceMark,
} from "@/components/ui";
import { BuildingIcon, ChevronRightIcon, PauseIcon, PlayIcon, ShieldIcon, UserIcon, UsersIcon } from "@/components/ui/icons";
import { platformText } from "@/i18n/messages/platform";
import { errorMessage } from "@/lib/api/client";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { fmtNum, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useSession } from "@/lib/session";

import { activateUser, suspendUser, updatePlatformRole, userFilter, type User } from "../api";
import { lastSegment, PLATFORM_ROLES, userName, type PlatformRole } from "../model";
import { pk, useInvalidatePlatform, useIsPlatformAdmin, usePlatformUser, useReadableMemberships, useUserPages } from "../queries";
import { MoreMenu, PlatformDrawer, useUrlState, workspaceUrl } from "./shared";

/** Search and filters appear once the list is long enough to need them (preview `TOOLS_MIN`). */
const TOOLS_MIN = 7;
const PAGE = 50;

function RoleChip({ role }: { role: User["platformRole"] }) {
  const t = useMessages(platformText);
  if (role === "ADMIN") return <StatusChip label={t.roles.ADMIN} tone="accent" icon={ShieldIcon} size="sm" />;
  if (role === "OPERATOR") return <StatusChip label={t.roles.OPERATOR} tone="default" icon={ShieldIcon} size="sm" />;
  return null;
}

/**
 * Role and suspension changes (never on your own account). Granting platform admin is high-risk and asks once;
 * everything else is reversible and applies at once with Undo (preview `toggleAdmin` / `suspendUser`).
 */
function useUserActions() {
  const t = useMessages(platformText).users;
  const invalidate = useInvalidatePlatform();

  const run = async (work: () => Promise<User>, message: string, undo: (updated: User) => Promise<User>) => {
    try {
      const updated = await work();
      await invalidate(pk.users);
      toast(message, {
        undo: () =>
          void undo(updated)
            .then(() => invalidate(pk.users))
            .catch((error: unknown) => toast(errorMessage(error), { tone: "danger" })),
      });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  const setRole = async (u: User, role: PlatformRole) => {
    const name = userName(u);
    const before = u.platformRole ?? "NONE";
    if (role === before) return;
    if (role === "ADMIN") {
      const ok = await confirm({
        title: t.makeAdminTitle(name),
        description: t.makeAdminDescription,
        confirmLabel: t.makeAdminConfirm,
        tone: "accent",
      });
      if (!ok) return;
    }
    const message =
      role === "ADMIN"
        ? t.nowAdmin(name)
        : role === "OPERATOR"
          ? before === "ADMIN"
            ? t.noLongerAdmin(name)
            : t.nowOperator(name)
          : before === "ADMIN"
            ? t.noLongerAdmin(name)
            : t.noLongerOperator(name);
    await run(() => updatePlatformRole(u, role), message, (updated) => updatePlatformRole(updated, before));
  };

  const toggleSuspend = (u: User) => {
    const name = userName(u);
    const on = u.state !== "SUSPENDED";
    return run(
      () => (on ? suspendUser(u) : activateUser(u)),
      on ? t.suspended(name) : t.reactivated(name),
      (updated) => (on ? activateUser(updated) : suspendUser(updated)),
    );
  };

  return { setRole, toggleSuspend };
}

/** Preview `DR['pf-user']`: status, last active, workspaces, platform role; suspend in ⋯, reactivate in the footer. */
function UserDrawer({ userId, onClose }: { userId: string | null; onClose: () => void }) {
  const t = useMessages(platformText);
  const session = useSession();
  const isAdmin = useIsPlatformAdmin();
  const actions = useUserActions();
  const user = usePlatformUser(userId);
  const memberships = useReadableMemberships(userId);
  if (!userId) return <PlatformDrawer isOpen={false} onClose={onClose} title="">{null}</PlatformDrawer>;
  const u = user.data;
  if (!u) {
    return (
      <PlatformDrawer isOpen onClose={onClose} title={user.isPending ? t.users.loading : t.users.notFound}>
        {user.isPending ? <SkeletonRows rows={3} /> : <EmptyState icon={UserIcon} title={t.users.gone} compact />}
      </PlatformDrawer>
    );
  }
  const self = u.name === session?.user.name;
  const name = userName(u);
  const role = u.platformRole ?? "NONE";
  const suspended = u.state === "SUSPENDED";
  const mships = memberships.data?.rows;
  const manage = isAdmin && !self;
  return (
    <PlatformDrawer
      isOpen
      onClose={onClose}
      lead={<UserAvatar name={name} size="lg" />}
      title={self ? t.users.you(name) : name}
      description={u.email}
      headActions={
        manage && !suspended ? <MoreMenu items={[{ id: "suspend", label: t.users.suspend, icon: PauseIcon, danger: true, onAction: () => void actions.toggleSuspend(u) }]} /> : null
      }
      footer={
        manage && suspended ? (
          <Button variant="primary" onPress={() => void actions.toggleSuspend(u)}>
            <PlayIcon className="i" aria-hidden />
            {t.users.reactivate}
          </Button>
        ) : null
      }
    >
      <div className="drawer__section">
        <KeyValue
          pairs={[
            [t.shared.status, <StatusChip key="s" kind="member" value={suspended ? "suspended" : "active"} />],
            [t.users.lastActive, u.lastActiveTime ? rel(u.lastActiveTime) : t.users.never],
            !isAdmin && role !== "NONE" && [t.users.platformRole, <RoleChip key="r" role={role} />],
          ]}
        />
      </div>
      <div className="drawer__section">
        <div className="pf-sec-head">
          <h3 className="drawer__section-title">{t.shared.workspaces}</h3>
          <span className="t-xs muted num">{mships ? fmtNum(mships.length) : ""}</span>
        </div>
        {memberships.isPending ? (
          <SkeletonRows rows={2} />
        ) : memberships.isError ? (
          <p className="t-sm muted">{t.users.workspacesFailed}</p>
        ) : mships?.length ? (
          <List>
            {mships.map(({ workspace: w, roles, suspended: off }) => (
              <ListItem
                key={w.name}
                lead={<WorkspaceMark name={w.displayName ?? ""} logo={w.logoUri} size={28} />}
                title={<span translate="no">{w.displayName}</span>}
                label={w.displayName}
                description={<span className="mono">{workspaceUrl(w)}</span>}
                meta={off ? t.users.membershipSuspended : roles.includes("roles/workspaceAdmin") ? t.users.membershipAdmin : t.users.membershipMember}
                actions={<ChevronRightIcon className="i i-sm muted" aria-hidden />}
                href={`/p/workspaces?open=${lastSegment(w.name)}`}
              />
            ))}
          </List>
        ) : memberships.data?.hidden ? (
          <p className="t-sm muted">{t.users.notInYours}</p>
        ) : (
          <EmptyState icon={BuildingIcon} title={t.users.noWorkspacesTitle} description={t.users.noWorkspacesDescription} compact boxed />
        )}
        {memberships.data?.hidden ? <p className="t-xs muted mt-8">{t.users.hiddenNote}</p> : null}
      </div>
      {isAdmin ? (
        <div className="drawer__section">
          <SwitchRow
            title={t.roles.ADMIN}
            description={self ? t.users.ownRole : t.users.adminDescription}
            isSelected={role === "ADMIN"}
            isDisabled={self}
            onChange={(on) => void actions.setRole(u, on ? "ADMIN" : "NONE")}
          />
          <SwitchRow
            title={t.roles.OPERATOR}
            description={role === "ADMIN" ? t.users.includedInAdmin : t.users.operatorDescription}
            isSelected={role !== "NONE"}
            isDisabled={self || role === "ADMIN"}
            onChange={(on) => void actions.setRole(u, on ? "OPERATOR" : "NONE")}
          />
        </div>
      ) : null}
    </PlatformDrawer>
  );
}

/** Preview `P.pUsers`: every account on the deployment; status and platform role sit next to the name. */
export function UsersPage() {
  const m = useMessages();
  const t = useMessages(platformText);
  const url = useUrlState();
  const session = useSession();
  const q = url.get("q");
  const role = url.get("role");
  const status = url.get("status");
  const filtered = Boolean(q || role || status);
  const search = useDebounced(q, SEARCH_PAUSE_MS);
  const users = useUserPages(userFilter({ search, platformRole: role, state: status }), PAGE);

  return (
    <Page width="admin">
      <AdminHeader title={m.nav.users} />
      <Gate
        query={users}
        skeleton={<SkeletonRows rows={8} />}
        isEmpty={(data) => !filtered && !data.users?.length}
        empty={<EmptyState icon={UsersIcon} title={t.users.emptyTitle} description={t.users.emptyDescription} boxed />}
      >
        {(data) => {
          const rows = data.users ?? [];
          return (
            <>
              {(users.total ?? 0) >= TOOLS_MIN || users.hasNext || filtered ? (
                <div className="toolbar">
                  <SearchInput value={q} onChange={(v) => url.set({ q: v })} placeholder={t.users.search} />
                  <FilterButton
                    label={t.users.platformRole}
                    value={role}
                    onChange={(v) => url.set({ role: v })}
                    options={PLATFORM_ROLES.map((r) => ({ value: r, label: t.roles[r] }))}
                  />
                  <FilterButton
                    label={t.shared.status}
                    value={status}
                    onChange={(v) => url.set({ status: v })}
                    options={[
                      { value: "ACTIVE", label: t.users.statusActive },
                      { value: "SUSPENDED", label: t.users.statusSuspended },
                    ]}
                  />
                  <ClearFilters isActive={Boolean(role || status)} onClear={() => url.set({ role: null, status: null })} />
                </div>
              ) : null}
              {rows.length ? (
                <DataTable
                  label={t.users.tableLabel}
                  rows={rows}
                  getRowId={(u) => lastSegment(u.name)}
                  onRowAction={(u) => url.set({ open: lastSegment(u.name) })}
                  columns={[
                    {
                      id: "name",
                      header: t.users.person,
                      primary: true,
                      sortValue: (u) => userName(u).toLowerCase(),
                      cell: (u) => (
                        <div className="row gap-12">
                          <UserAvatar name={userName(u)} />
                          <div className="stack">
                            <span className="cell-title row gap-8 wrap">
                              <span className="truncate">
                                {userName(u)}
                                {u.name === session?.user.name ? <span className="muted t-sm"> {t.users.youTag}</span> : null}
                              </span>
                              {u.state === "SUSPENDED" ? <StatusChip kind="member" value="suspended" size="sm" /> : null}
                              <RoleChip role={u.platformRole} />
                            </span>
                            <span className="cell-sub truncate">{u.email}</span>
                          </div>
                        </div>
                      ),
                    },
                    {
                      id: "last",
                      header: t.users.lastActive,
                      className: "hide-md",
                      hideOnMobile: true,
                      sortValue: (u) => Date.parse(u.lastActiveTime ?? "") || 0,
                      cell: (u) => <span className="muted">{u.lastActiveTime ? rel(u.lastActiveTime) : t.users.never}</span>,
                    },
                  ]}
                  footer={<Pager page={users.page} pageSize={PAGE} total={users.total} pageCount={rows.length} hasNext={users.hasNext} onPageChange={users.setPage} />}
                />
              ) : (
                <NoMatches what={t.users.noMatches} onClear={() => url.set({ q: null, role: null, status: null })} />
              )}
            </>
          );
        }}
      </Gate>
      <UserDrawer userId={url.get("open") || null} onClose={() => url.set({ open: null })} />
    </Page>
  );
}

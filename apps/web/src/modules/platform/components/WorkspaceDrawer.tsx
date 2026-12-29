"use client";

import { Button } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { useShellWorkspaces } from "@/components/shell/WorkspaceMenu";
import { Callout, EmptyState, KeyValue, List, ListItem, SkeletonRows, StatusChip, toast, UserAvatar, WorkspaceMark } from "@/components/ui";
import { ArchiveIcon, ArrowRightIcon, BuildingIcon, CopyIcon, GraduationIcon, PauseIcon, PlayIcon, UndoIcon } from "@/components/ui/icons";
import { platformText } from "@/i18n/messages/platform";
import { errorMessage, resourceId } from "@/lib/api/client";
import { fmtDate, fmtNum, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { rememberWorkspace } from "@/lib/workspace";
import { markWorkspaceOpened } from "@/modules/auth/api";

import { activateWorkspace, archiveWorkspace, listWorkspaceAdmins, suspendWorkspace, type Workspace } from "../api";
import { lastSegment, workspaceStatus } from "../model";
import { pk, useInvalidatePlatform, useIsPlatformAdmin, usePlatformWorkspaces, useUsage } from "../queries";
import { copyText, MoreMenu, PlatformDrawer, workspaceUrl } from "./shared";

/** Template chip (preview `tplChip`). */
export function TemplateChip({ workspace }: { workspace: Workspace }) {
  const t = useMessages(platformText);
  const template = t.templates[workspace.template ?? "ENTERPRISE"];
  return <StatusChip label={template.label} icon={workspace.template === "CAMPUS" ? GraduationIcon : BuildingIcon} tooltip={template.description} size="sm" />;
}

/** Workspace status chip: preview `status('ws', …)` plus "Archived". */
export function WorkspaceStatusChip({ workspace }: { workspace: Workspace }) {
  const t = useMessages(platformText);
  const status = workspaceStatus(workspace.state);
  if (status === "archived") return <StatusChip label={t.workspaceStatus.archived} tone="default" />;
  return <StatusChip kind="ws" value={status} />;
}

/**
 * Open, copy the address of, suspend, reactivate or restore a workspace (preview `openWs` / `suspendWs` /
 * `restoreWs`). Suspending deletes nothing and restoring is reversible: both apply at once with Undo.
 */
export function useWorkspaceActions() {
  const t = useMessages(platformText).workspaceDrawer;
  const router = useRouter();
  const client = useQueryClient();
  const invalidate = useInvalidatePlatform();
  const { workspaces: mine } = useShellWorkspaces(true);

  const isMember = (w: Workspace) => mine.some((m) => m.name === w.name);

  const open = (w: Workspace) => {
    const name = w.displayName ?? "";
    if (!isMember(w)) {
      toast(t.notMember(name), { tone: "accent" });
      return;
    }
    const id = lastSegment(w.name);
    markWorkspaceOpened(id);
    void rememberWorkspace(id).then(() => {
      client.clear();
      router.push("/overview");
      toast(t.switched(name), { tone: "accent" });
    });
  };

  const copyUrl = (w: Workspace) => void copyText(`${window.location.protocol}//${workspaceUrl(w)}`, t.urlCopied);

  // The shell's own workspace list follows too (switcher, and "Open workspace" needs it for membership).
  const refresh = () => invalidate(pk.workspaces, ["shell", "my-workspaces"]);

  const run = async (work: () => Promise<Workspace>, message?: string, undo?: (updated: Workspace) => Promise<unknown>) => {
    try {
      const updated = await work();
      await refresh();
      if (message) {
        toast(message, undo ? { undo: () => void undo(updated).then(refresh).catch((error: unknown) => toast(errorMessage(error), { tone: "danger" })) } : {});
      }
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  /** Suspend an active workspace or reactivate a suspended one. */
  const toggleSuspend = (w: Workspace) => {
    const on = w.state !== "SUSPENDED";
    const name = w.displayName ?? "";
    return run(
      () => (on ? suspendWorkspace(w) : activateWorkspace(w)),
      on ? t.suspended(name) : t.reactivated(name),
      (updated) => (on ? activateWorkspace(updated) : suspendWorkspace(updated)),
    );
  };

  /** Restore an archived workspace (`:activate` also unarchives); Undo archives it again. */
  const restore = (w: Workspace) => run(() => activateWorkspace(w), t.restored(w.displayName ?? ""), (updated) => archiveWorkspace(updated));

  return { open, copyUrl, toggleSuspend, restore, isMember };
}

/** Preview `DR['pf-ws']`: status, questions, admins; one way forward per status in the footer; rare actions in ⋯. */
export function WorkspaceDrawer({ workspaceId, onClose }: { workspaceId: string | null; onClose: () => void }) {
  const t = useMessages(platformText);
  const workspaces = usePlatformWorkspaces();
  const isAdmin = useIsPlatformAdmin();
  const actions = useWorkspaceActions();
  const w = workspaceId ? workspaces.data?.find((x) => lastSegment(x.name) === workspaceId) : undefined;
  const week = useUsage("P7D");
  const month = useUsage("P30D");
  const admins = useQuery({
    queryKey: ["platform", "workspace-admins", workspaceId],
    queryFn: () => listWorkspaceAdmins(workspaceId ?? ""),
    enabled: Boolean(w),
    staleTime: 60_000,
  });

  if (!workspaceId) return <PlatformDrawer isOpen={false} onClose={onClose} title="">{null}</PlatformDrawer>;

  if (!w) {
    return (
      <PlatformDrawer isOpen onClose={onClose} title={workspaces.isPending ? t.workspaceDrawer.loading : t.workspaceDrawer.notFound}>
        {workspaces.isPending ? <SkeletonRows rows={4} /> : <EmptyState icon={BuildingIcon} title={t.workspaceDrawer.gone} compact />}
      </PlatformDrawer>
    );
  }

  const status = workspaceStatus(w.state);
  const off = status === "suspended" || status === "archived";
  const questions = (rows: typeof month.data) => Number(rows?.find((u) => u.workspace === w.name)?.questionCount ?? 0);

  // One way forward per status: restore an archived one, reactivate a suspended one, otherwise open it (members only).
  const footer =
    status === "archived" && isAdmin ? (
      <Button variant="primary" onPress={() => void actions.restore(w)}>
        <UndoIcon className="i" aria-hidden />
        {t.workspaceDrawer.restore}
      </Button>
    ) : status === "suspended" && isAdmin ? (
      <Button variant="primary" onPress={() => void actions.toggleSuspend(w)}>
        <PlayIcon className="i" aria-hidden />
        {t.workspaceDrawer.reactivate}
      </Button>
    ) : !off && actions.isMember(w) ? (
      <Button variant="primary" onPress={() => actions.open(w)}>
        {t.workspaceDrawer.open}
        <ArrowRightIcon className="i" aria-hidden />
      </Button>
    ) : null;

  return (
    <PlatformDrawer
      isOpen
      onClose={onClose}
      lead={<WorkspaceMark name={w.displayName ?? ""} logo={w.logoUri} size={40} />}
      title={<span translate="no">{w.displayName}</span>}
      description={<span className="mono">{workspaceUrl(w)}</span>}
      headActions={
        <MoreMenu
          items={[
            { id: "copy", label: t.workspaceDrawer.copyUrl, icon: CopyIcon, onAction: () => actions.copyUrl(w) },
            ...(isAdmin && w.state === "ACTIVE"
              ? [{ id: "suspend", label: t.workspaceDrawer.suspend, icon: PauseIcon, danger: true, separator: true, onAction: () => void actions.toggleSuspend(w) }]
              : []),
          ]}
        />
      }
      footer={footer}
    >
      {status === "archived" ? (
        <div className="drawer__section">
          <Callout tone="default" icon={ArchiveIcon} title={t.workspaceStatus.archived} description={t.workspaceDrawer.archivedNote(relInline(w.updateTime))} />
        </div>
      ) : null}
      <div className="drawer__section">
        <KeyValue
          pairs={[
            [t.shared.status, <WorkspaceStatusChip key="s" workspace={w} />],
            [t.shared.template, <TemplateChip key="t" workspace={w} />],
            [t.workspaceDrawer.created, fmtDate(w.createTime)],
            [t.shared.members, <span key="m" className="num">{fmtNum(w.memberCount ?? 0)}</span>],
          ]}
        />
      </div>
      <div className="drawer__section">
        <div className="pf-sec-head">
          <h3 className="drawer__section-title">{t.workspaceDrawer.questions30}</h3>
          <span className="t-xs muted num">{month.data ? fmtNum(questions(month.data)) : ""}</span>
        </div>
        <p className="t-sm muted">
          {off
            ? status === "archived"
              ? t.workspaceDrawer.noQuestionsArchived
              : t.workspaceDrawer.noQuestionsSuspended
            : week.data
              ? t.workspaceDrawer.lastWeek(questions(week.data))
              : "—"}
        </p>
      </div>
      <div className="drawer__section">
        <h3 className="drawer__section-title">{t.workspaceDrawer.admins}</h3>
        {admins.isPending ? (
          <SkeletonRows rows={2} />
        ) : admins.data === null ? (
          <p className="t-sm muted">{t.workspaceDrawer.adminsHidden}</p>
        ) : admins.isError ? (
          <p className="t-sm muted">{t.workspaceDrawer.adminsFailed}</p>
        ) : admins.data?.length ? (
          <List>
            {admins.data.map((a) => (
              <ListItem
                key={a.name}
                lead={<UserAvatar name={a.displayName ?? a.email ?? ""} size="sm" />}
                title={a.displayName ?? a.email ?? resourceId(a.user)}
                description={a.email}
              />
            ))}
          </List>
        ) : (
          <p className="t-sm muted">{t.workspaceDrawer.noAdmins}</p>
        )}
      </div>
    </PlatformDrawer>
  );
}

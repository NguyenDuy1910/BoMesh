"use client";

import { Dropdown, Header, Label, Separator } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { SubmenuPopover } from "@/components/ui/SubmenuPopover";
import { confirm } from "@/components/ui/Confirm";
import {
  ChevronsIcon,
  CommandIcon,
  FileTextIcon,
  HelpIcon,
  LogoutIcon,
  MoonIcon,
  RouteIcon,
  SettingsIcon,
  SunIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import { toast } from "@/components/ui/Toast";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { shellText } from "@/i18n/messages/shell";
import { api, ApiError, call, errorMessage, resourceId } from "@/lib/api/client";
import { textOf, useMessages } from "@/lib/i18n";
import { LANDING_PATH, type ShellMode } from "@/lib/navigation";
import { useSession } from "@/lib/session";
import { MODE_LABEL, themeLabel } from "@/lib/theme";
import { leaveWorkspace, useOptionalWorkspace, type WorkspaceContextValue } from "@/lib/workspace";
import { signOut, useRoleDisplayName } from "@/modules/auth/api";
import { setSamplesHidden } from "@/modules/samples/state";
import { canLeaveWorkspace } from "@/modules/workspace-settings/leave";

import { LanguageSubmenu } from "./LanguagePicker";
import { openAppearance, openPreferences, openShortcuts, startTour } from "./overlays";
import { useAppearance } from "./useAppearance";

/** The signed-in person's role line: workspace role, or platform role in the console; a visitor has none (their email). */
export function useRoleLine(mode: ShellMode): string {
  const session = useSession();
  const ctx = useOptionalWorkspace();
  const role = useRoleDisplayName(ctx?.id, ctx?.member?.roles);
  const t = useMessages(shellText);
  if (mode === "platform" || !ctx) return session?.user.platformRole === "ADMIN" ? t.account.platformAdmin : t.account.platformOperator;
  return ctx.visitor ? (session?.user.email ?? "") : role;
}

/**
 * Can the caller leave the active workspace (preview `canLeave`)? Any member, except the last active workspace admin. Only an
 * admin needs more: a two-row page of the active admins tells whether another one exists. Null while unknown.
 */
function useCanLeave(ctx: WorkspaceContextValue | null): boolean | null {
  const roles = ctx?.member?.roles;
  const admin = Boolean(roles?.includes("roles/workspaceAdmin"));
  const admins = useQuery({
    queryKey: [ctx?.id, "members", "active-admins"],
    enabled: Boolean(ctx) && admin,
    staleTime: 60_000,
    queryFn: () =>
      call(
        api.GET("/api/v1/workspaces/{workspace}/members", {
          params: { path: { workspace: ctx!.id }, query: { filter: 'state = ACTIVE AND roles:"roles/workspaceAdmin"', pageSize: 2 } },
        }),
      ),
  });
  return canLeaveWorkspace(roles, admins.data ? (admins.data.members ?? []).length : undefined);
}

/** Leaving can take away private materials shared with you here, so it asks once; then the next workspace you're in opens. */
function useLeave(ctx: WorkspaceContextValue | null) {
  const router = useRouter();
  const queryClient = useQueryClient();
  return async () => {
    if (!ctx) return;
    const t = textOf(shellText).account.leave;
    const name = ctx.workspace.displayName;
    const ok = await confirm({
      title: t.title({ name }),
      tone: "danger",
      confirmLabel: t.confirm,
      description: (
        <>
          <span>{t.loseAccess}</span> <span>{ctx.workspace.visibility === "PUBLIC" ? t.rejoinPublic : t.rejoinPrivate}</span>
        </>
      ),
    });
    if (!ok) return;
    try {
      await leaveWorkspace(ctx.id);
    } catch (error) {
      const lastAdmin = error instanceof ApiError && error.reason === "LAST_ADMIN";
      toast(lastAdmin ? t.lastAdmin : errorMessage(error), { tone: "danger" });
      return;
    }
    const next = ctx.workspaces.find((w) => w.name !== ctx.name && w.state !== "ARCHIVED");
    if (next) ctx.switchTo(resourceId(next.name));
    else {
      // In no workspace now: where BoMesh opens (the first public workspace, as a visitor).
      queryClient.clear();
      router.replace(LANDING_PATH);
    }
    toast(t.left({ name }), { tone: "accent" });
  };
}

/** Sidebar footer: account and preferences (preview `MENUS.me`). */
export function AccountMenu({ mode }: { mode: ShellMode }) {
  const router = useRouter();
  const session = useSession();
  const appearance = useAppearance();
  const t = useMessages(shellText);
  const role = useRoleLine(mode);
  const name = session?.user.displayName || session?.user.email || "";
  const platform = mode === "platform";
  const ctx = useOptionalWorkspace();
  // A visitor isn't a member: nothing to leave. Asked once someone reaches for the menu, not on every page.
  const [asked, setAsked] = useState(false);
  const leaveable = useCanLeave(!asked || platform || ctx?.visitor ? null : ctx);
  const leave = useLeave(ctx);

  // Back to where BoMesh opens, signed out (never the Sign in page).
  const onSignOut = () => {
    void signOut().then(() => {
      router.replace("/");
      toast(textOf().auth.signedOut, { tone: "accent" });
    });
  };

  /* Help brings the samples back where they were hidden, and opens all of them. */
  const seeSamples = () => {
    setSamplesHidden(false);
    router.push("/samples");
  };

  const coarse = typeof window !== "undefined" && window.matchMedia("(hover: none), (pointer: coarse)").matches;
  const help = [!coarse && "shortcuts", !platform && "tour"].filter(Boolean);
  const ModeIcon = appearance.dark ? MoonIcon : SunIcon;

  // Who you are (opens Preferences), Appearance and Language with their current value, Help, Sign out — Sign out is
  // always visible.
  // Mode and theme live in the Appearance drawer; the console in the workspace switcher.
  return (
    <Dropdown onOpenChange={() => setAsked(true)}>
      <Dropdown.Trigger className="user-button" aria-label={t.account.trigger} onHoverStart={() => setAsked(true)}>
        <UserAvatar name={name} />
        <span className="grow stack user-button__text">
          <span className="user-button__name truncate" translate="no" title={name}>
            {name}
          </span>
          <span className="user-button__meta truncate" title={role}>
            {role}
          </span>
        </span>
        <ChevronsIcon className="i i-sm" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="top start" offset={4}>
        <Dropdown.Menu aria-label={t.account.menu}>
          <Dropdown.Section>
            <Dropdown.Item id="me" textValue={name} onAction={() => openPreferences()}>
              <UserAvatar name={name} size="lg" />
              <span className="stack grow" style={{ minWidth: 0 }}>
                <span className="medium truncate" translate="no">
                  {name}
                </span>
                <span className="t-xs muted truncate" translate="no">
                  {session?.user.email}
                </span>
              </span>
              <SettingsIcon className="i menu-item__trail" aria-hidden />
            </Dropdown.Item>
          </Dropdown.Section>
          <Separator />
          <Dropdown.Section>
            <Dropdown.Item id="appearance" textValue={t.appearance} onAction={openAppearance}>
              <ModeIcon className="i" aria-hidden />
              <Label className="grow">{t.appearance}</Label>
              <span className="menu-item__meta">
                {MODE_LABEL[appearance.mode]} · {themeLabel(appearance.look)}
              </span>
            </Dropdown.Item>
            <LanguageSubmenu />
            {help.length ? (
              <Dropdown.SubmenuTrigger>
                <Dropdown.Item id="help" textValue={t.account.help}>
                  <HelpIcon className="i" aria-hidden />
                  <Label className="grow">{t.account.help}</Label>
                  <Dropdown.SubmenuIndicator />
                </Dropdown.Item>
                <SubmenuPopover>
                  <Dropdown.Menu aria-label={t.account.help}>
                    <Dropdown.Section>
                      <Header>{t.account.help}</Header>
                      {!coarse ? (
                        <Dropdown.Item id="shortcuts" textValue={t.account.shortcuts} onAction={openShortcuts}>
                          <CommandIcon className="i" aria-hidden />
                          <Label>{t.account.shortcuts}</Label>
                        </Dropdown.Item>
                      ) : null}
                      {!platform ? (
                        <Dropdown.Item id="samples" textValue={t.account.samples} onAction={seeSamples}>
                          <FileTextIcon className="i" aria-hidden />
                          <Label>{t.account.samples}</Label>
                        </Dropdown.Item>
                      ) : null}
                      {!platform ? (
                        <Dropdown.Item id="tour" textValue={t.account.tour} onAction={startTour}>
                          <RouteIcon className="i" aria-hidden />
                          <Label>{t.account.tour}</Label>
                        </Dropdown.Item>
                      ) : null}
                    </Dropdown.Section>
                  </Dropdown.Menu>
                </SubmenuPopover>
              </Dropdown.SubmenuTrigger>
            ) : null}
          </Dropdown.Section>
          <Separator />
          <Dropdown.Section>
            {!platform && ctx && leaveable ? (
              <Dropdown.Item id="leave" textValue={t.account.leaveItem({ name: ctx.workspace.displayName })} onAction={() => void leave()}>
                <XCircleIcon className="i" aria-hidden />
                <Label>{t.account.leaveItem({ name: ctx.workspace.displayName })}</Label>
              </Dropdown.Item>
            ) : null}
            <Dropdown.Item id="signout" textValue={t.signOut} onAction={onSignOut}>
              <LogoutIcon className="i" aria-hidden />
              <Label>{t.signOut}</Label>
            </Dropdown.Item>
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

"use client";

import { Dropdown, Header, Label, Separator } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { ArrowLeftIcon, ChevronsIcon, GridIcon, LayersIcon } from "@/components/ui/icons";
import { toast } from "@/components/ui/Toast";
import { WorkspaceMark } from "@/components/ui/WorkspaceMark";
import { shellText } from "@/i18n/messages/shell";
import { resourceId, type Schema } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { LANDING_PATH, PLATFORM_CONSOLE, type ShellMode } from "@/lib/navigation";
import { isPlatformOperator, useSession } from "@/lib/session";
import { listMyWorkspaces, rememberedWorkspace, rememberWorkspace, useOptionalWorkspace } from "@/lib/workspace";
import { markWorkspaceOpened } from "@/modules/auth/api";

export interface ShellWorkspaces {
  workspaces: Schema<"Workspace">[];
  /** The workspace this device last opened (the console's "Back to …"). */
  current: Schema<"Workspace"> | null;
}

/** Workspaces and the remembered one, for the platform console (which has no active workspace context). */
export function useShellWorkspaces(enabled: boolean): ShellWorkspaces {
  const session = useSession();
  const { data } = useQuery({
    queryKey: ["shell", "my-workspaces", session?.user.name],
    queryFn: listMyWorkspaces,
    enabled: enabled && Boolean(session),
    staleTime: 5 * 60_000,
  });
  const workspaces = data ?? [];
  const remembered = data ? rememberedWorkspace() : null;
  return { workspaces, current: workspaces.find((w) => resourceId(w.name) === remembered) ?? workspaces[0] ?? null };
}

/**
 * Sidebar header: workspace switcher (preview `MENUS.ws`). A visitor also sees the public workspaces they aren't in, in
 * directory order; choosing one previews it (nothing is joined until they act).
 */
export function WorkspaceMenu({ mode }: { mode: ShellMode }) {
  const router = useRouter();
  const m = useMessages();
  const t = useMessages(shellText).workspaceMenu;
  const queryClient = useQueryClient();
  const session = useSession();
  const ctx = useOptionalWorkspace();
  const platform = mode === "platform";
  const fallback = useShellWorkspaces(!ctx);
  const workspaces = ctx?.workspaces ?? fallback.workspaces;
  const publicOnes = !platform && ctx?.visitor ? ctx.publicWorkspaces : [];
  const activeId = ctx?.id ?? null;
  const operator = isPlatformOperator(session);

  const switchTo = (workspace: Schema<"Workspace">) => {
    const id = resourceId(workspace.name);
    if (!id || (!platform && id === activeId)) return;
    if (workspaces.some((w) => w.name === workspace.name)) markWorkspaceOpened(id);
    if (ctx) ctx.switchTo(id);
    else
      void rememberWorkspace(id).then(() => {
        queryClient.clear();
        router.push(LANDING_PATH);
      });
    if (id !== activeId) toast(t.switched({ name: workspace.displayName }), { tone: "accent" });
  };
  const row = (w: Schema<"Workspace">) => (
    <Dropdown.Item key={w.name} id={resourceId(w.name)} textValue={w.displayName} onAction={() => switchTo(w)}>
      <WorkspaceMark name={w.displayName} logo={w.logoUri} size={22} />
      <Label className="grow clamp-2" translate="no">
        {w.displayName}
      </Label>
      <Dropdown.ItemIndicator />
    </Dropdown.Item>
  );
  const selected = !platform && activeId ? [activeId] : [];
  const name = platform ? m.nav.platformConsole : (ctx?.workspace.displayName ?? "");
  const ident = (
    <>
      {platform ? (
        <span className="ws-mark ws-mark--console" aria-hidden>
          <LayersIcon className="i i-sm" />
        </span>
      ) : (
        <WorkspaceMark name={name} logo={ctx?.workspace.logoUri} size={24} />
      )}
      {/* The name alone, two lines before it ellipsizes: a "Workspace" caption under it only repeated the nav group below. */}
      <span className="grow ws-switch__text">
        <span className="ws-switch__name clamp-2" translate={platform ? undefined : "no"} title={name}>
          {name}
        </span>
      </span>
    </>
  );
  // One workspace and no console: a static identity row, not a switcher with a one-item menu.
  if (!platform && !operator && workspaces.length + publicOnes.length <= 1) return <div className="ws-switch ws-switch--static">{ident}</div>;

  return (
    <Dropdown>
      <Dropdown.Trigger className="ws-switch" aria-label={t.trigger({ name })}>
        {ident}
        <ChevronsIcon className="i i-sm" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom start" offset={4}>
        <Dropdown.Menu aria-label={m.nav.workspaces}>
          {workspaces.length ? (
            <Dropdown.Section selectionMode="single" selectedKeys={selected}>
              <Header>{m.nav.workspaces}</Header>
              {workspaces.map(row)}
            </Dropdown.Section>
          ) : null}
          {publicOnes.length ? (
            <Dropdown.Section selectionMode="single" selectedKeys={selected}>
              <Header>{t.publicWorkspaces}</Header>
              {publicOnes.map(row)}
            </Dropdown.Section>
          ) : null}
          {/* Signed out, the switcher only lists what can be previewed. */}
          {session ? <Separator /> : null}
          {session ? (
            <Dropdown.Section>
              {operator ? (
                platform ? (
                  <Dropdown.Item id="back" textValue={t.back} onAction={() => router.push(LANDING_PATH)}>
                    <ArrowLeftIcon className="i" aria-hidden />
                    <Label>{t.back}</Label>
                  </Dropdown.Item>
                ) : (
                  <Dropdown.Item id="platform" textValue={PLATFORM_CONSOLE.label(m)} onAction={() => router.push(PLATFORM_CONSOLE.href)}>
                    <LayersIcon className="i" aria-hidden />
                    <Label>{PLATFORM_CONSOLE.label(m)}</Label>
                  </Dropdown.Item>
                )
              ) : null}
              <Dropdown.Item id="all" textValue={t.all} onAction={() => router.push("/workspaces")}>
                <GridIcon className="i" aria-hidden />
                <Label>{t.all}</Label>
              </Dropdown.Item>
            </Dropdown.Section>
          ) : null}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

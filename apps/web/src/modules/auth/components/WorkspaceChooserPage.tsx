"use client";

import { Button, Chip, SearchField } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building, ChevronRight, Layers, LogOut, RefreshCw } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { SessionExpiredDialog } from "@/components/shell/SessionExpiredDialog";
import { welcomesOnArrival } from "@/components/shell/tour";
import { EmptyState, ErrorState, List, ListItem, NoMatches, SkeletonRows, StatusChip, toast, WorkspaceMark } from "@/components/ui";
import { authPagesText } from "@/i18n/messages/auth-pages";
import { api, call, errorMessage, resourceId, type Schema } from "@/lib/api/client";
import { plural, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { LANDING_PATH } from "@/lib/navigation";
import { isPlatformOperator, useSession, useSessionExpired } from "@/lib/session";
import { joinWorkspace, listMyWorkspaces, listPublicWorkspaces, workspaceQueryKey } from "@/lib/workspace";
import { customRoleName, openWorkspace, roleLabel, signOut, workspacesOpened } from "@/modules/auth/api";
import { AuthLayout, AuthMark } from "@/modules/auth/components/AuthLayout";
import { SignInGateHost, useOpenSignIn } from "@/modules/auth/gate";

/** Search appears once the list is long enough to need it (preview `TOOLS_MIN`). */
const TOOLS_MIN = 7;

interface Choice {
  id: string;
  workspace: Schema<"Workspace">;
  roles: string[] | undefined;
  /** A custom role's name; built-in roles are named when shown (`roleLabel`). */
  customRole: string | null;
  opened: number;
}

async function loadChoices(): Promise<Choice[]> {
  const workspaces = await listMyWorkspaces();
  const opened = workspacesOpened();
  const choices = await Promise.all(
    workspaces.map(async (workspace) => {
      const id = resourceId(workspace.name) ?? "";
      const member = await call(
        api.GET("/api/v1/workspaces/{workspace}/members/{member}", { params: { path: { workspace: id, member: "me" } } }),
      ).catch(() => null);
      return { id, workspace, roles: member?.roles, customRole: await customRoleName(id, member?.roles), opened: opened[id] ?? 0 };
    }),
  );
  return choices.sort((a, b) => b.opened - a.opened || a.workspace.displayName.localeCompare(b.workspace.displayName));
}

/**
 * `/workspaces` (preview `P.workspaces`): choose a workspace, join a public one, or — signed out with nothing public to
 * preview — *Welcome to BoMesh*, whose one action is Sign in (the plain dialog). Signed out with a public workspace,
 * BoMesh opens there instead.
 */
export function WorkspaceChooserPage() {
  return (
    <>
      <Chooser />
      <SignInGateHost />
    </>
  );
}

function Welcome() {
  const m = useMessages();
  const openSignIn = useOpenSignIn();
  return (
    <AuthLayout innerClassName="au-narrow">
      <AuthMark icon={Layers} />
      <h1 className="t-title au-title">{m.auth.welcome.title}</h1>
      <p className="muted au-sub">{m.auth.welcome.description}</p>
      <div className="sh-actions">
        <Button variant="primary" size="lg" fullWidth onPress={openSignIn}>
          {m.auth.signIn}
        </Button>
      </div>
    </AuthLayout>
  );
}

function Chooser() {
  const router = useRouter();
  const m = useMessages();
  const t = useMessages(authPagesText);
  const next = useSearchParams().get("next");
  const session = useSession();
  const expired = useSessionExpired();
  const [hydrated, setHydrated] = useState(false);
  const [q, setQ] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // useSession is null during server render: decide after mount.
  useEffect(() => setHydrated(true), []);

  const query = useQuery({
    queryKey: ["my-workspaces", session?.user.name],
    queryFn: loadChoices,
    enabled: !!session && !expired,
  });
  const publicQuery = useQuery({
    queryKey: ["public-workspaces", session?.user.name ?? null],
    queryFn: () => listPublicWorkspaces(),
    enabled: hydrated && !expired,
  });
  // Signed out with something public to preview: BoMesh opens there instead.
  const previewable = hydrated && !session && Boolean(publicQuery.data?.length);
  useEffect(() => {
    if (previewable) router.replace(LANDING_PATH);
  }, [previewable, router]);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const all = (query.data ?? []).map((c) => ({ ...c, role: c.customRole ?? roleLabel(c.roles) }));
    if (!term) return all;
    return all.filter((c) =>
      [c.workspace.displayName, c.workspace.code, c.role, c.workspace.template ? t.chooser.template[c.workspace.template] : ""]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  }, [query.data, q, t]);

  if (!hydrated) return null;
  if (!session) return publicQuery.isPending || previewable ? null : <Welcome />;
  // Expired: nothing on this page can load until the person signs in again (or signs out) in place.
  if (expired)
    return (
      <AuthLayout innerClassName="au-ws">
        <SkeletonRows rows={3} />
        <SessionExpiredDialog session={session} />
      </AuthLayout>
    );

  const all = query.data ?? [];
  const fresh = query.isSuccess && all.length === 0;
  // Public workspaces the account isn't in yet (preview `publicWorkspacesToJoin`).
  const mine = new Set(all.map((c) => c.id));
  const toJoin = query.isSuccess ? (publicQuery.data ?? []).filter((w) => !mine.has(resourceId(w.name))) : [];

  async function open(id: string) {
    if (opening) return;
    setOpening(id);
    router.replace(await openWorkspace(id, next));
  }

  /** Join a public workspace as a member and go straight in (preview `au-ws-join`). */
  async function join(workspace: Schema<"Workspace">) {
    const id = resourceId(workspace.name);
    if (joining || opening) return;
    setJoining(id);
    try {
      await joinWorkspace(id);
    } catch (error) {
      setJoining(null);
      toast(errorMessage(error), { tone: "danger" });
      return;
    }
    queryClient.removeQueries({ queryKey: workspaceQueryKey });
    const path = await openWorkspace(id, next);
    router.replace(path);
    // A new member landing on Knowledge gets its welcome card, which confirms the join in place of the toast.
    if (!welcomesOnArrival(id, path)) toast(m.auth.gate.joined({ workspace: workspace.displayName }));
  }

  async function checkAgain() {
    const result = await query.refetch();
    const found = result.data ?? [];
    if (found.length) toast(t.chooser.added({ workspace: found[0].workspace.displayName }), { tone: "success" });
    else toast(t.chooser.notYet, { tone: "accent" });
  }

  // Back to where BoMesh opens, signed out.
  async function leave() {
    await signOut();
    router.replace("/");
    toast(m.auth.signedOut, { tone: "accent" });
  }

  // The template only helps tell workspaces apart when they differ.
  const mixed = new Set(all.map((c) => c.workspace.template ?? "ENTERPRISE")).size > 1;

  /** Public workspaces the account isn't in. With no workspace yet, joining is what the page is for: the group leads the
   *  page as "Join a workspace" (preview `publicGroup`). */
  const publicGroup = toJoin.length ? (
    <div className={fresh ? "au-group au-group--lead" : "au-group"}>
      <div className="t-label au-group__label">{fresh ? t.chooser.joinTitle : t.chooser.publicTitle}</div>
      <List>
        {toJoin.map((w) => (
          <ListItem
            key={w.name}
            lead={<WorkspaceMark name={w.displayName} logo={w.logoUri} size={36} />}
            title={w.displayName}
            contentTitle
            description={plural(w.memberCount ?? 0, "member")}
            actions={
              <Button variant="secondary" size="sm" isPending={joining === resourceId(w.name)} isDisabled={Boolean(joining)} onPress={() => void join(w)}>
                {t.chooser.join}
              </Button>
            }
          />
        ))}
      </List>
      <p className="t-xs muted au-group__note">{t.chooser.publicNote}</p>
    </div>
  ) : null;

  let body: React.ReactNode;
  // A new account's page depends on both lists: wait for the public one before choosing between Join and the empty state.
  if (query.isPending || (fresh && publicQuery.isPending)) body = <SkeletonRows rows={3} />;
  else if (query.isError) body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  else if (fresh && publicGroup) {
    // Joining leads; waiting for an admin is a quiet line under it (preview `noWorkspace`).
    body = (
      <>
        {publicGroup}
        <div className="au-wait">
          <span>{t.chooser.waiting}</span>
          <Button variant="ghost" size="sm" isPending={query.isFetching} onPress={() => void checkAgain()}>
            <RefreshCw className="i" aria-hidden />
            {t.chooser.checkAgain}
          </Button>
        </div>
      </>
    );
  } else if (fresh) {
    body = (
      <EmptyState
        icon={Building}
        title={t.chooser.emptyTitle}
        description={t.chooser.emptyDescription}
        actions={
          <Button variant="primary" isPending={query.isFetching} onPress={() => void checkAgain()}>
            <RefreshCw className="i" aria-hidden />
            {t.chooser.checkAgain}
          </Button>
        }
        boxed
      />
    );
  } else {
    body = (
      <>
        {all.length >= TOOLS_MIN || q ? (
          <div className="mb-12">
            <SearchField value={q} onChange={setQ} aria-label={t.chooser.search} fullWidth>
              <SearchField.Group>
                <SearchField.SearchIcon />
                <SearchField.Input placeholder={t.chooser.search} />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
          </div>
        ) : null}
        {rows.length ? (
          <List>
            {rows.map((c) =>
              c.workspace.state === "ARCHIVED" ? (
                <ListItem
                  key={c.id}
                  className="au-ws-off"
                  lead={<WorkspaceMark name={c.workspace.displayName} logo={c.workspace.logoUri} size={36} />}
                  title={c.workspace.displayName}
                  contentTitle
                  titleExtra={<StatusChip label={t.chooser.archived} tone="default" size="sm" />}
                  description={t.chooser.archivedNote}
                />
              ) : (
                <ListItem
                  key={c.id}
                  lead={<WorkspaceMark name={c.workspace.displayName} logo={c.workspace.logoUri} size={36} />}
                  title={c.workspace.displayName}
                  contentTitle
                  titleExtra={mixed && c.workspace.template ? <Chip size="sm">{t.chooser.template[c.workspace.template]}</Chip> : undefined}
                  description={`${c.role} · ${plural(c.workspace.memberCount ?? 0, "member")}`}
                  meta={c.opened ? t.chooser.lastOpened({ when: relInline(c.opened) }) : undefined}
                  actions={<ChevronRight className="i au-chev" aria-hidden />}
                  onPress={() => void open(c.id)}
                />
              ),
            )}
          </List>
        ) : (
          <NoMatches what={t.chooser.noMatch} onClear={() => setQ("")} />
        )}
      </>
    );
  }

  return (
    <AuthLayout innerClassName="au-ws">
      <h1 className="t-title au-title">{fresh ? m.auth.welcome.title : m.nav.chooseWorkspace}</h1>
      <div className="au-sub au-who">
        <p className="au-who__text">
          <span className="t-xs muted">{t.signedInAs}</span>
          <span className="medium au-who__email" translate="no">
            {session.user.email}
          </span>
        </p>
        <Button variant="tertiary" size="sm" onPress={() => void leave()}>
          <LogOut className="i" aria-hidden />
          {t.chooser.signOut}
        </Button>
      </div>
      {body}
      {isPlatformOperator(session) ? (
        <div className="au-group">
          <div className="t-label au-group__label">{t.chooser.administration}</div>
          <List>
            <ListItem
              lead={
                <span className="ws-mark au-console-mark" style={{ width: 36, height: 36 }}>
                  <Layers className="i i-sm" aria-hidden />
                </span>
              }
              title={m.nav.platformConsole}
              description={t.chooser.consoleDescription}
              actions={<ChevronRight className="i au-chev" aria-hidden />}
              href="/p/workspaces"
            />
          </List>
        </div>
      ) : null}
      {fresh ? null : publicGroup}
    </AuthLayout>
  );
}

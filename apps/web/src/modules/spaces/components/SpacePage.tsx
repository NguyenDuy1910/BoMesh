"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Button, buttonVariants } from "@heroui/react";
import NextLink from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { EmptyState, ErrorState, IconButton, Page, PageHeader, SectionTabs, SkeletonRows, UserAvatar, toast, type SectionTab } from "@/components/ui";
import { AskIcon, ClockIcon, LinkIcon, LockIcon, PlusIcon, SettingsIcon, SpacesIcon, UsersIcon } from "@/components/ui/icons";
import { spacesText } from "@/i18n/messages/spaces";
import { ApiError, errorMessage, resourceId } from "@/lib/api/client";
import { plural, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { AskSpaceDialog } from "@/modules/requests";
import { useCopyShareLink } from "@/modules/shares/queries";

import { decideRequest, type Announcement } from "../api";
import {
  invalidateSpaces,
  useMyJoinRequests,
  useRequestTypes,
  useSpace,
  useSpaceBases,
  useSpaceHasMaterials,
  useSpaceMemberPages,
  useSpacePermissions,
  useSpaceQueueWaiting,
  type UpNextItem,
} from "../queries";
import { isStaffRole, joinMode, spaceType } from "../types";
import type { SpaceView } from "./context";
import { JoinSpaceDialog } from "./JoinSpaceDialog";
import { MaterialsTab } from "./MaterialsTab";
import { OverviewTab } from "./OverviewTab";
import { PeopleTab } from "./PeopleTab";
import { AnnouncementDialog, EventDialog } from "./PostDialogs";
import { useSpaceModes } from "./spaceModes";
import { QueueTab } from "./QueueTab";
import { SettingsTab } from "./SettingsTab";
import { SpaceMark } from "./SpaceMark";
import { WorkTab } from "./WorkTab";

type BaseView = Omit<SpaceView, "newInHeader">;
type Dialog = { kind: "announcement"; announcement?: Announcement } | { kind: "event"; item?: UpNextItem } | { kind: "ask" } | null;

/** `/space/[id]` (preview `P.space`). */
export function SpacePage({ spaceId }: { spaceId: string }) {
  const { settings } = useWorkspace();
  const query = useSpace(spaceId);
  const space = query.data;
  const perms = useSpacePermissions(spaceId, !!space && space.state !== "DELETED");

  if (query.isError && !space) {
    const gone = query.error instanceof ApiError && (query.error.isNotFound || query.error.status === 403);
    return gone ? (
      <Unavailable />
    ) : (
      <Page>
        <ErrorState error={query.error} onRetry={query.refetch} />
      </Page>
    );
  }
  if (!space || perms.isPending)
    return (
      <Page width="wide">
        <SkeletonRows rows={6} />
      </Page>
    );
  if (space.state === "DELETED") return <Unavailable />;

  const type = spaceType(space.spaceType, settings);
  const role = space.callerRole || null;
  const manage = perms.can("spaces.update");
  const view: BaseView = {
    space,
    sid: resourceId(space.name),
    type,
    role,
    staff: isStaffRole(role),
    manage,
    visitor: !role && !manage,
    can: perms.can,
  };
  if (view.visitor && joinMode(space, type) !== "open") return <LockedPage view={view} />;
  return <SpaceBody base={view} />;
}

function Unavailable() {
  const msg = useMessages();
  const t = useMessages(spacesText);
  return (
    <Page>
      <PageChrome crumbs={[{ label: msg.nav.spaces, href: "/spaces" }, { label: t.spacePage.unavailable }]} />
      <EmptyState
        icon={SpacesIcon}
        boxed
        title={t.spacePage.unavailableTitle}
        description={t.spacePage.unavailableDesc}
        actions={
          <NextLink href="/spaces" className={buttonVariants({ variant: "primary" })}>
            {t.common.browseSpaces}
          </NextLink>
        }
      />
    </Page>
  );
}

/** Header people line (preview `peopleLine`): first faces and the member count; links to People for members. */
function PeopleLine({ view, link }: { view: BaseView; link: boolean }) {
  // The header's faces: the first four members; the count is the space's total.
  const members = useSpaceMemberPages(view.sid, { pageSize: 4, enabled: link });
  const faces = (
    <>
      {link && members.data?.members?.length ? (
        <span className="avatar-group">
          {members.data.members.map((m) => (
            <UserAvatar key={m.name} name={m.displayName ?? ""} size="sm" />
          ))}
        </span>
      ) : null}
      {plural(members.total ?? view.space.memberCount ?? 0, "member")}
    </>
  );
  return link ? (
    <NextLink className="sp-head__people" href={`/space/${view.sid}?tab=people`}>
      {faces}
    </NextLink>
  ) : (
    <span className="sp-head__people">{faces}</span>
  );
}

/** Hero meta (preview `sp-head__meta` + `peopleLine`). */
function HeadMeta({ view, link }: { view: BaseView; link: boolean }) {
  return (
    <>
      {/* An untyped space's generic "Space" label would only repeat the breadcrumb. */}
      {view.space.spaceType ? <span className="sp-head__meta">{view.type.label}</span> : null}
      <PeopleLine view={view} link={link} />
    </>
  );
}

/** Outsiders of a non-open space (preview `lockedPage`): enrolled-only courses, a pending request, or Request to join. */
function LockedPage({ view }: { view: BaseView }) {
  const msg = useMessages();
  const t = useMessages(spacesText);
  const spacesCrumb = { label: msg.nav.spaces, href: "/spaces" };
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const mine = useMyJoinRequests();
  const [joining, setJoining] = useState(false);
  const pending = mine.data?.get(view.sid);
  const { space, type } = view;

  async function withdraw() {
    if (!pending?.name) return;
    try {
      await decideRequest(pending.name, "withdraw");
      void invalidateSpaces(qc, ws);
      toast(t.spacePage.withdrawn);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  }

  let body: ReactNode;
  if (joinMode(space, type) === "enrolled")
    body = (
      <EmptyState
        icon={type.icon}
        boxed
        title={t.spacePage.notEnrolledTitle}
        description={t.spacePage.notEnrolledDesc}
        actions={
          <NextLink href="/spaces" className={buttonVariants({ variant: "tertiary" })}>
            {t.common.browseSpaces}
          </NextLink>
        }
      />
    );
  else if (mine.isPending) body = <SkeletonRows rows={3} />;
  else if (pending)
    body = (
      <EmptyState
        icon={ClockIcon}
        boxed
        title={t.spacePage.pendingTitle}
        description={t.spacePage.pendingDesc({ when: relInline(pending.createTime) })}
        actions={
          <Button variant="tertiary" onPress={() => void withdraw()}>
            {t.spacePage.withdraw}
          </Button>
        }
      />
    );
  else
    body = (
      <EmptyState
        icon={LockIcon}
        boxed
        title={t.spacePage.joinTitle}
        description={space.description ? <span translate="no">{space.description}</span> : type.desc}
        actions={
          <Button variant="primary" onPress={() => setJoining(true)}>
            {t.common.requestToJoin}
          </Button>
        }
      />
    );

  return (
    <Page>
      <PageHeader
        title={space.displayName}
        heading={<span translate="no">{space.displayName}</span>}
        lead={<SpaceMark space={space} size={48} />}
        meta={<HeadMeta view={view} link={false} />}
        crumbs={[spacesCrumb, { label: space.displayName }]}
      />
      {body}
      <JoinSpaceDialog space={joining ? space : null} onClose={() => setJoining(false)} />
    </Page>
  );
}

/** Settings is a rare admin task: its own page behind the header gear, not a tab (preview `query.tab === 'settings'`). */
function SettingsPage({ view }: { view: SpaceView }) {
  const msg = useMessages();
  const t = useMessages(spacesText);
  const spacesCrumb = { label: msg.nav.spaces, href: "/spaces" };
  return (
    <Page>
      {/* Preview: the space itself heads its settings (mark and name), "Space settings" underneath. */}
      <PageHeader
        title={view.space.displayName}
        lead={<SpaceMark space={view.space} size={40} />}
        meta={<span className="sp-head__meta">{t.common.spaceSettings}</span>}
        crumbs={[spacesCrumb, { label: view.space.displayName, href: `/space/${view.sid}` }, { label: msg.nav.settings }]}
      />
      <SettingsTab view={view} />
    </Page>
  );
}

function SpaceBody({ base }: { base: BaseView }) {
  const msg = useMessages();
  const t = useMessages(spacesText);
  const spacesCrumb = { label: msg.nav.spaces, href: "/spaces" };
  const { id: ws, hasModule } = useWorkspace();
  const copyShareLink = useCopyShareLink();
  const router = useRouter();
  const params = useSearchParams();
  const { space, sid, type, role, staff, manage, visitor, can } = base;
  const [dialog, setDialog] = useState<Dialog>(null);
  const bases = useSpaceBases(space);
  const hasMaterials = useSpaceHasMaterials(sid, can("materials.list"));
  const catalog = useRequestTypes(sid);
  const queueOn = staff && hasModule("requests");
  const queue = useSpaceQueueWaiting(sid, queueOn);

  const catalogCount = catalog.data?.length ?? 0;
  const queueLabel = catalogCount ? msg.nav.requests : t.spacePage.queueQuestions;
  const waiting = queue.data ?? 0;
  const readable = (bases.data ?? []).filter((b) => b.access !== "LOCKED");
  /* The space's job in its header: the mode that makes quizzes in it ("Quiz for students" for its staff). */
  const job = useSpaceModes(space).find((m) => m.kind === "QUIZ");
  /** Offices whose staff work a request queue: the queue is their space's main view (preview `isDesk`). */
  const desk = staff && type.key === "office" && catalogCount > 0;
  const newInHeader = staff && !desk && !!job;
  const view: SpaceView = { ...base, newInHeader };

  if (params.get("tab") === "settings" && manage) return <SettingsPage view={view} />;

  // Preview `tabsFor`: desks open on their queue; visitors see Overview and Materials only.
  const tabs: SectionTab[] = [];
  const queueTab = () => tabs.push({ id: "queue", label: queueLabel, count: waiting || null, alert: waiting > 0 });
  if (desk) queueTab();
  tabs.push({ id: "overview", label: msg.nav.overview });
  if (readable.length || manage || hasMaterials.data) tabs.push({ id: "materials", label: t.common.materials });
  if (!visitor) {
    if (hasModule("work")) tabs.push({ id: "work", label: msg.nav.work });
    if (queueOn && !desk) queueTab();
    tabs.push({ id: "people", label: msg.nav.members });
  }
  const tab = tabs.some((x) => x.id === params.get("tab")) ? params.get("tab")! : tabs[0].id;

  const ask = (variant: "primary" | "tertiary") => (
    <NextLink href={`/chat?space=${sid}`} className={buttonVariants({ variant })}>
      <AskIcon aria-hidden />
      {t.spacePage.askAi}
    </NextLink>
  );
  const gear = manage ? <IconButton icon={SettingsIcon} tip={t.common.spaceSettings} onPress={() => router.push(`/space/${sid}?tab=settings`)} /> : null;
  // Copy link (a share of the space, `/s/{share}`): a quiet icon for everyone who can open the space.
  const copy = <IconButton icon={LinkIcon} tip={t.spacePage.copyLink} onPress={() => void copyShareLink(`workspaces/${ws}/spaces/${sid}`)} />;

  let actions: ReactNode;
  if (visitor)
    actions = (
      <>
        {copy}
        {ask("tertiary")}
        {catalogCount ? (
          <NextLink href={`/requests/new?space=${sid}`} className={buttonVariants({ variant: "primary" })}>
            <PlusIcon aria-hidden />
            {t.spacePage.newRequest}
          </NextLink>
        ) : null}
      </>
    );
  else if (staff || (manage && !role))
    actions = (
      <>
        {copy}
        {ask("tertiary")}
        {newInHeader && job ? (
          <NextLink href={job.href([])} className={buttonVariants({ variant: "primary" })}>
            <job.icon aria-hidden />
            {job.label}
          </NextLink>
        ) : null}
        {gear}
      </>
    );
  else {
    const team = type.key === "course" ? t.spacePage.askTeachingTeam : type.key === "office" ? t.spacePage.askOffice : t.spacePage.askTeam;
    actions = (
      <>
        {copy}
        {hasModule("requests") ? (
          <Button variant="tertiary" onPress={() => setDialog({ kind: "ask" })}>
            <UsersIcon aria-hidden />
            {team}
          </Button>
        ) : null}
        {ask("primary")}
        {gear}
      </>
    );
  }

  let body: ReactNode;
  if (tab === "materials") body = <MaterialsTab view={view} />;
  else if (tab === "work") body = <WorkTab view={view} />;
  else if (tab === "queue") body = <QueueTab view={view} />;
  else if (tab === "people") body = <PeopleTab view={view} />;
  else
    body = (
      <OverviewTab
        view={view}
        actions={{
          postAnnouncement: (announcement) => setDialog({ kind: "announcement", announcement }),
          editEvent: (item) => setDialog({ kind: "event", item }),
        }}
      />
    );

  return (
    <Page width="wide">
      <PageHeader
        title={space.displayName}
        heading={<span translate="no">{space.displayName}</span>}
        lead={<SpaceMark space={space} size={48} />}
        meta={<HeadMeta view={view} link={!visitor} />}
        actions={actions}
        crumbs={[spacesCrumb, { label: space.displayName }]}
      >
        <SectionTabs items={tabs} active={tab} base={`/space/${sid}`} />
      </PageHeader>
      {body}
      {dialog?.kind === "announcement" ? <AnnouncementDialog space={space} announcement={dialog.announcement} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "event" ? <EventDialog space={space} event={dialog.item?.event} onClose={() => setDialog(null)} /> : null}
      <AskSpaceDialog space={space} isOpen={dialog?.kind === "ask"} onClose={() => setDialog(null)} />
    </Page>
  );
}

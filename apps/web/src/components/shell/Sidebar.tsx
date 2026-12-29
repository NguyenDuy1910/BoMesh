"use client";

import { Avatar, Dropdown, Header, Label, Separator } from "@heroui/react";
import clsx from "clsx";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useState, type FocusEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";

import { IconButton } from "@/components/ui/IconButton";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  PanelLeftIcon,
  PinIcon,
  RefreshIcon,
  SearchIcon,
  UserIcon,
  XIcon,
} from "@/components/ui/icons";
import { Kbd } from "@/components/ui/Kbd";
import type { Messages } from "@/i18n/messages";
import { shellText } from "@/i18n/messages/shell";
import { resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import {
  activitySections,
  indexingSections,
  isNavItemActive,
  librarySections,
  isComingSoon,
  LANDING_PATH,
  manageNav,
  memberNav,
  PLATFORM_NAV,
  peopleSections,
  sectionOf,
  sectionPath,
  settingsSections,
  studioAddress,
  studioLanding,
  yourWorkNav,
  type NavItem,
  type NavSections,
  type RouteInfo,
  type Section,
  type ShellMode,
} from "@/lib/navigation";
import { isPlatformOperator, useSession } from "@/lib/session";
import { useOptionalWorkspace, useWorkspace } from "@/lib/workspace";
import { useOpenSignIn } from "@/modules/auth/gate";
import { openNewChat } from "@/modules/chat/newChat";
import { useStreamingConversation } from "@/modules/chat/runtime";
import {
  ConversationMenu,
  conversationTitle,
  projectsAvailable,
  RECENT_CONVERSATIONS,
  usePinnedConversations,
  useRecentConversations,
  type Conversation,
} from "@/modules/projects";

import { AccountMenu } from "./AccountMenu";
import { useNavBadges, useStudioSections, type Count } from "./badges";
import { openCommandPalette } from "./overlays";
import { useShellWorkspaces, WorkspaceMenu } from "./WorkspaceMenu";

/** A section as a sub-row: where it goes, whether it's the current page, its count. */
interface SubRow extends Section {
  current: boolean;
  count?: Count;
}

/** Collapsible groups (Your work, Manage, Recent) remember their state on this device; open until someone collapses them. */
const GROUPS_KEY = "bomesh.navGroups";

function useNavGroups(): [Record<string, boolean>, (key: string) => void] {
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      setGroups(JSON.parse(window.localStorage.getItem(GROUPS_KEY) ?? "{}") as Record<string, boolean>);
    } catch {
      setGroups({});
    }
  }, []);
  const toggle = useCallback((key: string) => {
    setGroups((g) => {
      const next = { ...g, [key]: g[key] === false };
      window.localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return [groups, toggle];
}

function Badge({ count }: { count?: Count }) {
  const m = useMessages();
  if (!count?.n) return null;
  return (
    <span className={`badge badge--${count.tone}`} aria-label={m.nav.sidebar.needAttention({ count: count.n })}>
      {count.n > 99 ? "99+" : count.n}
    </span>
  );
}

interface NavRowProps {
  item: NavItem;
  active: boolean;
  rail: boolean;
  count?: Count;
  /** The area's sections (shown only when there are at least two). */
  subs: SubRow[];
}

/**
 * Rows whose page Next prefetches while the sidebar is on screen: the main journeys (Knowledge, the landing, and New chat).
 * Every other row, sub-row and Recent conversation loads on click, so rendering the sidebar doesn't fetch a dozen pages
 * nobody opens.
 */
const PREFETCHED: Readonly<Record<string, true>> = { knowledge: true, chat: true };

/**
 * One sidebar row (preview `navItem`). While you're in its area and the sidebar is expanded, its sections show as
 * sub-rows that carry the counts; on a sub-row the parent stays marked as the area (`is-ancestor`). In the rail a row
 * with sections opens them as a menu to its right (the row's own page first, when it has one).
 */
function NavRow({ item, active, rail, count, subs }: NavRowProps) {
  const router = useRouter();
  const m = useMessages();
  const t = useMessages(shellText);
  const Icon = item.icon;
  const label = item.label(m);
  const kids = subs.length > 1 ? subs : [];
  if (rail && kids.length) {
    const inKid = kids.some((k) => k.current);
    const items = [...(item.home ? [{ id: "home", label: item.home, href: item.href, current: active && !inKid, count: undefined, gap: false }] : []), ...kids];
    return (
      <Dropdown>
        <Dropdown.Trigger className="nav-item" id={`nav-${item.id}`} aria-current={active ? "page" : undefined} data-tip={label} aria-label={label}>
          <Icon className="i" filled={active} aria-hidden />
          <span className="nav-item__label">{label}</span>
          <Badge count={count} />
        </Dropdown.Trigger>
        <Dropdown.Popover placement="right top" offset={8}>
          <Dropdown.Menu aria-label={label} onAction={(key) => router.push(items.find((k) => k.id === key)?.href ?? item.href)}>
            <Dropdown.Section selectionMode="single" selectedKeys={items.filter((k) => k.current).map((k) => k.id)}>
              <Header>{label}</Header>
              {items.map((k) => (
                <Fragment key={k.id}>
                  <Dropdown.Item id={k.id} textValue={k.label(m)}>
                    <Label className="grow">{k.label(m)}</Label>
                    {k.count?.n ? <span className="menu-item__meta">{k.count.n}</span> : null}
                    <Dropdown.ItemIndicator />
                  </Dropdown.Item>
                  {/* The row's own page (Knowledge → Browse) is set apart from its sections, as in the preview. */}
                  {k.id === "home" ? <Separator /> : null}
                </Fragment>
              ))}
            </Dropdown.Section>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    );
  }
  const shown = active && !rail ? kids : [];
  const inKid = shown.some((k) => k.current);
  const soon = isComingSoon(item);
  return (
    <>
      <Link
        className={clsx("nav-item", inKid && "is-ancestor", soon && "nav-item--soon")}
        id={`nav-${item.id}`}
        href={item.href}
        prefetch={PREFETCHED[item.id] ? undefined : false}
        aria-current={active && !inKid ? "page" : undefined}
        // New chat always opens its default mode (preview: `/chat` is the default), also when it is the page on screen.
        onClick={item.id === "chat" ? openNewChat : undefined}
        data-tip={rail ? (soon ? t.comingSoonTip({ label }) : label) : undefined}
      >
        <Icon className="i" filled={active && !inKid} aria-hidden />
        <span className="nav-item__label">{label}</span>
        {soon ? <span className="nav-item__soon">{t.comingSoon}</span> : null}
        {shown.length ? null : <Badge count={count} />}
      </Link>
      {shown.length ? (
        <div className="nav-sub" role="group" aria-label={label}>
          {shown.map((k) => (
            <Link
              key={k.id}
              className={clsx("nav-item nav-item--sub", k.gap && "nav-item--gap")}
              id={`nav-${item.id}-${k.id}`}
              href={k.href}
              prefetch={false}
              aria-current={k.current ? "page" : undefined}
            >
              <span className="nav-item__label">{k.label(m)}</span>
              <Badge count={k.count} />
            </Link>
          ))}
        </div>
      ) : null}
    </>
  );
}

interface NavGroupProps {
  /** Collapsible when set (and the sidebar is expanded). */
  groupKey?: string;
  label: string;
  items: NavItem[];
  route: RouteInfo;
  rail: boolean;
  counts: (item: NavItem) => Count | undefined;
  subs: (item: NavItem) => SubRow[];
  groups?: Record<string, boolean>;
  onToggle?: (key: string) => void;
}

/**
 * A labelled group of rows (preview `navGroup`). With a key it collapses: it stays open while you're on one of its pages,
 * and collapsed it shows a dot when something inside needs attention (red when something is broken). In the rail every
 * group is open and the label becomes a hairline.
 */
function NavGroup({ groupKey, label, items, route, rail, counts, subs, groups = {}, onToggle }: NavGroupProps) {
  const m = useMessages();
  if (!items.length) return null;
  const rows = items.map((item) => (
    <NavRow key={item.id} item={item} active={isNavItemActive(item, route)} rail={rail} count={counts(item)} subs={subs(item)} />
  ));
  if (!groupKey || rail)
    return (
      <div className="sidebar__group" role="group" aria-label={label}>
        <div className="sidebar__group-label" aria-hidden>
          {label}
        </div>
        {rows}
      </div>
    );
  const here = items.some((item) => isNavItemActive(item, route));
  const open = here || groups[groupKey] !== false;
  const need = items.map(counts).filter((c): c is Count => Boolean(c?.n));
  const danger = need.some((c) => c.tone === "danger");
  return (
    <div className="sidebar__group" role="group" aria-label={label}>
      <button
        type="button"
        className="sidebar__group-label sidebar__group-toggle"
        aria-expanded={open}
        aria-disabled={here || undefined}
        onClick={() => !here && onToggle?.(groupKey)}
      >
        <span className="sidebar__group-text">{label}</span>
        {!open && need.length ? (
          <span
            className={`badge-dot badge-dot--${danger ? "danger" : "accent"}`}
            role="img"
            aria-label={danger ? m.nav.sidebar.needsFixing : m.nav.sidebar.needsYou}
          />
        ) : null}
        {here ? null : <ChevronDownIcon className="i i-xs sidebar__group-chev" aria-hidden />}
      </button>
      {open ? rows : null}
    </div>
  );
}

/** Marks the current sub-row of a section list for the address (`?tab=` on the section's page). */
function markSections(sections: readonly Section[], pathname: string, tab: string | null, fallback?: string, extra?: string): SubRow[] {
  const here = sections.length && pathname === sectionPath(sections[0]) ? sectionOf(sections, tab, fallback) : (extra ?? "");
  return sections.map((s) => ({ ...s, current: s.id === here }));
}

/** "{document} changed" when an answer of the conversation relies on a document that changed since (preview `sidebarRows`). */
function changedLine(conversation: Conversation, m: Messages): string {
  const changed = conversation.outdatedSources ?? [];
  if (changed.length > 1) return m.nav.sidebar.sourcesChanged({ count: changed.length });
  if (!changed.length) return "";
  const name = changed[0].displayName;
  return name ? m.nav.sidebar.sourceChanged({ name }) : m.nav.sidebar.someSourceChanged;
}

/**
 * One Recent row (preview `recentRow`): the title (it fades out at the row's end), one trailing mark — answering (a pulsing
 * dot) else ⟳ when a source changed (its tooltip says which) — and the pin of a pinned one; ⋯ replaces the marks on hover.
 */
function RecentRow({ conversation, current, answering }: { conversation: Conversation; current: boolean; answering: boolean }) {
  const m = useMessages();
  const why = changedLine(conversation, m);
  const mark = answering ? (
    <span className="conv-nav__live" role="img" aria-label={m.nav.sidebar.answering} />
  ) : why ? (
    <span className="conv-nav__stale" role="img" data-tip={why} aria-label={why}>
      <RefreshIcon className="i i-xs" aria-hidden />
    </span>
  ) : null;
  const pin = conversation.pinned ? (
    <span className="conv-nav__pin" role="img" aria-label={m.nav.sidebar.pinned}>
      <PinIcon className="i i-xs" aria-hidden />
    </span>
  ) : null;
  return (
    <div className={clsx("conv-nav", current && "is-current")}>
      <Link className="nav-item conv-nav__link" href={`/chat/${resourceId(conversation.name ?? "")}`} prefetch={false} aria-current={current ? "page" : undefined}>
        <span className="nav-item__label" translate="no">
          {conversationTitle(conversation)}
        </span>
        {mark || pin ? (
          <span className="conv-nav__marks">
            {mark}
            {pin}
          </span>
        ) : null}
      </Link>
      <span className="conv-nav__more">
        <ConversationMenu conversation={conversation} />
      </span>
    </div>
  );
}

/**
 * Recent (preview `recentGroup`, `sidebarRows`): your conversations as the sidebar's last group — pinned ones first, then the
 * most recently active, newest first: 20, and Show more adds 20 at a time. The open one is the current row. Collapsible like
 * Your work; not in the icon rail.
 */
function RecentGroup({ groups, onToggle }: { groups: Record<string, boolean>; onToggle: (key: string) => void }) {
  const pathname = usePathname();
  const m = useMessages();
  const [count, setCount] = useState(RECENT_CONVERSATIONS);
  const pinned = usePinnedConversations().data?.conversations ?? [];
  const recent = useRecentConversations(count);
  const answering = useStreamingConversation();
  const rows = [...pinned, ...(recent.data?.conversations ?? [])];
  if (!rows.length) return null;
  const open = groups.recent !== false;
  const openId = pathname.startsWith("/chat/") ? pathname.slice("/chat/".length) : null;
  return (
    <div className="sidebar__group sidebar__group--recent" role="group" aria-label={m.nav.group.recent}>
      <button type="button" className="sidebar__group-label sidebar__group-toggle" aria-expanded={open} onClick={() => onToggle("recent")}>
        <span className="sidebar__group-text">{m.nav.group.recent}</span>
        <ChevronDownIcon className="i i-xs sidebar__group-chev" aria-hidden />
      </button>
      {open ? (
        <>
          {rows.map((c) => {
            const id = resourceId(c.name ?? "");
            return <RecentRow key={c.name} conversation={c} current={id === openId} answering={id === answering} />;
          })}
          {recent.data?.more ? (
            <button type="button" className="nav-item conv-nav-more" disabled={recent.isPlaceholderData} onClick={() => setCount((n) => n + RECENT_CONVERSATIONS)}>
              {m.nav.sidebar.showMore}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * A visitor's navigation (preview `sidebar()` for a visitor): the groups a new member gets — Knowledge (Saved · My files),
 * New chat, Work, Requests, Projects, Spaces — without Manage, Recent, counts or any query of their own.
 */
function VisitorNav({ route, rail }: { route: RouteInfo; rail: boolean }) {
  const access = useWorkspace();
  const m = useMessages();
  const pathname = usePathname();
  const tab = useSearchParams().get("tab");
  const [groups, toggle] = useNavGroups();
  const subs = (item: NavItem): SubRow[] => (item.sections === "library" ? markSections(librarySections, pathname, tab, "saved") : []);
  const none = () => undefined;
  return (
    <>
      <NavGroup label={m.nav.group.workspace} items={memberNav(access)} route={route} rail={rail} counts={none} subs={subs} />
      <NavGroup
        groupKey="work"
        label={m.nav.group.yourWork}
        items={yourWorkNav(access, projectsAvailable)}
        route={route}
        rail={rail}
        counts={none}
        subs={subs}
        groups={groups}
        onToggle={toggle}
      />
    </>
  );
}

/** A signed-out visitor's footer (preview `sidebar()`): a Sign in row shaped like the account button; the plain dialog. */
function SignInRow({ rail }: { rail: boolean }) {
  const m = useMessages();
  const openSignIn = useOpenSignIn();
  return (
    <button
      type="button"
      className="user-button sidebar__signin"
      aria-label={m.nav.sidebar.signIn}
      data-tip={rail ? m.nav.sidebar.signIn : undefined}
      onClick={openSignIn}
    >
      <Avatar variant="soft" className="user-avatar sidebar__signin-mark" aria-hidden>
        <Avatar.Fallback>
          <UserIcon className="i i-sm" />
        </Avatar.Fallback>
      </Avatar>
      <span className="grow stack user-button__text">
        <span className="user-button__name truncate">{m.nav.sidebar.signIn}</span>
        <span className="user-button__meta truncate">{m.nav.sidebar.signInHint}</span>
      </span>
      <ArrowRightIcon className="i i-sm sidebar__signin-go" aria-hidden />
    </button>
  );
}

function WorkspaceNav({ route, rail }: { route: RouteInfo; rail: boolean }) {
  return useWorkspace().visitor ? <VisitorNav route={route} rail={rail} /> : <MemberNav route={route} rail={rail} />;
}

function MemberNav({ route, rail }: { route: RouteInfo; rail: boolean }) {
  const access = useWorkspace();
  const m = useMessages();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab");
  const badges = useNavBadges();
  const studio = useStudioSections();
  const [groups, toggle] = useNavGroups();
  const library = librarySections.filter((s) => s.id !== "files" || Boolean(access.member?.personalCollection));
  const counts = (item: NavItem) => (item.badge ? badges.rows[item.badge] : undefined);

  const subs = (item: NavItem): SubRow[] => {
    const kind: NavSections | undefined = item.sections;
    if (kind === "library") return markSections(library, pathname, tab, "saved");
    if (kind === "studio") {
      const s = badges.sections.studio;
      const landing = studioLanding(studio, { documents: s.documents?.n, sources: s.sources?.n });
      const t = pathname === "/studio" ? (studioAddress(Object.fromEntries(params))?.tab ?? tab) : tab;
      const collection = pathname.startsWith("/studio/collections/") ? "collections" : undefined;
      return markSections(studio, pathname, t, landing, collection).map((r) => ({ ...r, count: s[r.id] }));
    }
    if (kind === "people") return markSections(peopleSections, pathname, tab).map((r) => ({ ...r, count: badges.sections.people[r.id] }));
    if (kind === "activity") return markSections(activitySections, pathname, tab);
    if (kind === "settings") return markSections(settingsSections, pathname, tab);
    return [];
  };

  return (
    <>
      <NavGroup label={m.nav.group.workspace} items={memberNav(access)} route={route} rail={rail} counts={counts} subs={subs} />
      <NavGroup
        groupKey="work"
        label={m.nav.group.yourWork}
        items={yourWorkNav(access, projectsAvailable)}
        route={route}
        rail={rail}
        counts={counts}
        subs={subs}
        groups={groups}
        onToggle={toggle}
      />
      <NavGroup
        groupKey="manage"
        label={m.nav.group.manage}
        items={manageNav(access, studio.length > 0)}
        route={route}
        rail={rail}
        counts={counts}
        subs={subs}
        groups={groups}
        onToggle={toggle}
      />
      {rail ? null : <RecentGroup groups={groups} onToggle={toggle} />}
    </>
  );
}

/* The platform counts and the data layer behind them load only for an operator in the console. */
const PlatformBadges = lazy(() => import("./PlatformBadges").then((m) => ({ default: m.PlatformBadges })));

/** Platform counts; only operators may read platform data. The same rows without counts until their code arrives. */
function OperatorPlatformNav({ route, rail }: { route: RouteInfo; rail: boolean }) {
  return (
    <Suspense fallback={<PlatformNav route={route} rail={rail} />}>
      <PlatformBadges>{(badges) => <PlatformNav route={route} rail={rail} badges={badges} />}</PlatformBadges>
    </Suspense>
  );
}

interface PlatformBadges {
  indexing?: number;
  health?: number;
  failedJobs?: number;
  workspaces?: number;
}

function PlatformNav({ route, rail, badges = {} }: { route: RouteInfo; rail: boolean; badges?: PlatformBadges }) {
  const { current } = useShellWorkspaces(true);
  const m = useMessages();
  const pathname = usePathname();
  const tab = useSearchParams().get("tab");
  const danger = (n?: number): Count | undefined => (n ? { n, tone: "danger" } : undefined);
  const counts = (item: NavItem): Count | undefined =>
    item.badge === "indexing"
      ? danger(badges.indexing)
      : item.badge === "health"
        ? danger(badges.health)
        : item.badge === "platformWorkspaces" && badges.workspaces
          ? { n: badges.workspaces, tone: "accent" }
          : undefined;
  const subs = (item: NavItem): SubRow[] =>
    item.sections === "indexing"
      ? markSections(indexingSections, pathname, tab).map((r) => ({
          ...r,
          count: r.id === "workspaces" ? danger(badges.indexing) : r.id === "jobs" ? danger(badges.failedJobs) : undefined,
        }))
      : [];
  const back: NavItem | null = current
    ? { id: "back", label: (mm) => mm.nav.backTo({ name: current.displayName }), icon: ArrowLeftIcon, href: LANDING_PATH }
    : null;
  return (
    <>
      <NavGroup label={m.nav.group.console} items={[...PLATFORM_NAV]} route={route} rail={rail} counts={counts} subs={subs} />
      {back ? <NavGroup label={m.nav.group.workspace} items={[back]} route={route} rail={rail} counts={() => undefined} subs={() => []} /> : null}
    </>
  );
}

/**
 * The sidebar's tooltips (preview `data-tip`): one floating label beside the hovered or focused element — the rail's rows
 * and controls, and Recent's ⟳ marks.
 */
function useSidebarTip(rail: boolean) {
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const show = (e: MouseEvent | FocusEvent) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-tip]");
    if (!el) return setTip(null);
    const r = el.getBoundingClientRect();
    setTip({ label: el.dataset.tip ?? "", top: r.top + r.height / 2, left: r.right + 8 });
  };
  const hide = () => setTip(null);
  useEffect(() => setTip(null), [rail]);
  const node =
    tip && typeof document !== "undefined"
      ? createPortal(
          <div className="rail-tip" role="presentation" style={{ top: tip.top, left: tip.left }}>
            {tip.label}
          </div>,
          document.body,
        )
      : null;
  return { node, handlers: { onMouseOver: show, onFocus: show, onMouseLeave: hide, onBlur: hide } };
}

export interface SidebarProps {
  mode: ShellMode;
  route: RouteInfo;
  /** Desktop, collapsed to the 56 px icon rail. */
  rail: boolean;
  /** Below 1024 px: the sidebar is off-canvas. */
  narrow: boolean;
  /** Off-canvas and closed: out of the tab order and the accessibility tree. */
  hidden: boolean;
  onToggle: () => void;
}

/**
 * Permission-aware sidebar (preview `sidebar()`): one shell for every persona and workspace template. Memoized: the
 * shell re-renders for its own state (overlays, the off-canvas sheet), which the sidebar's props rarely follow.
 */
export const Sidebar = memo(function Sidebar({ mode, route, rail, narrow, hidden, onToggle }: SidebarProps) {
  const session = useSession();
  const operator = isPlatformOperator(session);
  const visitor = useOptionalWorkspace()?.visitor ?? false;
  const tip = useSidebarTip(rail);
  const m = useMessages();
  const toggleLabel = narrow ? m.nav.sidebar.close : rail ? m.nav.sidebar.expand : m.nav.sidebar.collapse;
  return (
    <aside className={clsx("sidebar", rail && "is-rail")} id="sidebar" aria-label={m.nav.sidebar.label} inert={hidden} {...tip.handlers}>
      <div className="sidebar__header">
        <WorkspaceMenu mode={mode} />
        <span className="sidebar__toggle" data-tip={rail ? toggleLabel : undefined}>
          <IconButton
            icon={narrow ? XIcon : PanelLeftIcon}
            tip={toggleLabel}
            showTip={!rail}
            size="sm"
            onPress={onToggle}
            className="sidebar__toggle-button"
            id="sidebar-toggle"
            ariaExpanded={!rail}
            ariaControls="sidebar"
            ariaKeyShortcuts={narrow ? undefined : "Meta+Backslash Control+Backslash"}
          />
        </span>
      </div>
      <div className="sidebar__search">
        <button
          type="button"
          className="side-search"
          id="side-search"
          aria-label={m.nav.sidebar.searchLabel}
          aria-keyshortcuts="Meta+K"
          data-tour="search"
          data-tip={rail ? m.nav.sidebar.searchTip : undefined}
          onClick={() => openCommandPalette()}
        >
          <SearchIcon className="i" aria-hidden />
          <span className="side-search__label">{m.nav.sidebar.search}</span>
          <Kbd>⌘K</Kbd>
        </button>
      </div>
      <nav className="sidebar__content" aria-label={m.nav.sidebar.pages}>
        {mode === "workspace" ? (
          <WorkspaceNav route={route} rail={rail} />
        ) : operator ? (
          <OperatorPlatformNav route={route} rail={rail} />
        ) : (
          <PlatformNav route={route} rail={rail} />
        )}
      </nav>
      <div className="sidebar__footer">
        {mode === "workspace" && visitor && !session ? <SignInRow rail={rail} /> : <AccountMenu mode={mode} />}
      </div>
      {tip.node}
    </aside>
  );
});

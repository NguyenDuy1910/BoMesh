"use client";

import { Autocomplete, Button, Header, Input, Kbd, ListBox, Modal, TextField, type Key } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import {
  AskIcon,
  BookIcon,
  BuildingIcon,
  GlobeIcon,
  type IconComponent,
  InboxIcon,
  ListIcon,
  LockIcon,
  MessageIcon,
  MoonIcon,
  PaletteIcon,
  PlugIcon,
  SearchIcon,
  SunIcon,
  UploadIcon,
  UserIcon,
  UserPlusIcon,
  WorkIcon,
} from "@/components/ui/icons";
import { LANG_NAMES, LANGS, type Messages } from "@/i18n/messages";
import { shellText } from "@/i18n/messages/shell";
import { api, call, resourceId, type Schema } from "@/lib/api/client";
import { useDebounced } from "@/lib/debounce";
import { plural, rel } from "@/lib/format";
import { activeLang, setLanguage, useMessages } from "@/lib/i18n";
import {
  activitySections,
  isComingSoon,
  librarySections,
  manageNav,
  memberNav,
  peopleSections,
  PLATFORM_CONSOLE,
  PLATFORM_NAV,
  settingsSections,
  yourWorkNav,
  type NavItem,
  type Section,
  type ShellMode,
} from "@/lib/navigation";
import { isPlatformOperator, useSession } from "@/lib/session";
import { getAppearance, resolvedMode, setMode, themeLabel } from "@/lib/theme";
import { useOptionalWorkspace, type WorkspaceContextValue } from "@/lib/workspace";
import { roleLabel } from "@/modules/auth/api";
import { useRequireMember } from "@/modules/auth/gate";
import { openContribute } from "@/modules/knowledge/components/contribute-store";
import { catalogHref } from "@/modules/knowledge/model";
import { openInbox } from "@/modules/inbox";
import { projectsAvailable } from "@/modules/projects/adapter";
import { useUnreadNotificationCount } from "@/modules/inbox/queries";
import { spaceType } from "@/modules/spaces";
import { spacesListQuery } from "@/modules/spaces/queries";

import { useStudioSections } from "./badges";
import { startNewChat } from "./newChat";
import { closeOverlay, openAppearance, useShellOverlays } from "./overlays";

interface PaletteItem {
  id: string;
  label: string;
  icon: IconComponent;
  meta?: string;
  /** The label is workspace content (titles, names): never translated. */
  content?: boolean;
  run: () => void;
}
interface PaletteGroup {
  group: string;
  items: PaletteItem[];
}

const STALE = 60_000;

/** AIP-160 case-insensitive substring match. */
const contains = (field: string, q: string) => `${field} = ${JSON.stringify(`*${q}*`)}`;

/** Workspace data the palette searches; loaded while it is open. Each group reads one small page. */
function useWorkspaceSources(ws: WorkspaceContextValue, enabled: boolean, q: string) {
  const path = { workspace: ws.id };
  const conversations = useQuery({
    queryKey: [ws.id, "conversations", "palette", q],
    enabled,
    staleTime: STALE,
    queryFn: () =>
      call(
        api.GET("/api/v1/workspaces/{workspace}/conversations", {
          params: { path, query: q ? { pageSize: 4, orderBy: "lastMessageTime desc", filter: contains("displayName", q) } : { pageSize: 3, orderBy: "lastMessageTime desc" } },
        }),
      ),
  });
  const bases = useQuery({
    queryKey: [ws.id, "items", "roots", "palette", q],
    enabled: enabled && Boolean(q),
    staleTime: STALE,
    queryFn: () =>
      call(
        api.GET("/api/v1/workspaces/{workspace}/items", {
          params: { path, query: { pageSize: 4, filter: `parentItem = "" AND itemKind = COLLECTION AND ${contains("displayName", q)}`, orderBy: "displayName", showLocked: true } },
        }),
      ),
  });
  const spaces = useQuery({
    ...spacesListQuery(ws.id),
    select: (list) => list.filter((s) => s.state !== "DELETED"),
    enabled: enabled && ws.hasModule("spaces"),
  });
  const people = useQuery({
    queryKey: [ws.id, "members", "palette", q],
    enabled: enabled && Boolean(q) && ws.can("members.create"),
    staleTime: STALE,
    queryFn: () =>
      call(
        api.GET("/api/v1/workspaces/{workspace}/members", {
          params: { path, query: { pageSize: 4, filter: `${contains("displayName", q)} OR ${contains("email", q)}`, orderBy: "displayName" } },
        }),
      ),
  });
  const work = useQuery({
    queryKey: [ws.id, "artifacts", "palette", q],
    enabled: enabled && Boolean(q) && ws.hasModule("work"),
    staleTime: STALE,
    queryFn: () =>
      call(api.GET("/api/v1/workspaces/{workspace}/artifacts", { params: { path, query: { pageSize: 4, filter: contains("displayName", q), orderBy: "updateTime desc" } } })),
  });
  const documents = useQuery({
    queryKey: [ws.id, "items:search", "palette", q],
    enabled: enabled && Boolean(q),
    staleTime: STALE,
    queryFn: () => call(api.POST("/api/v1/workspaces/{workspace}/items:search", { params: { path }, body: { query: q, pageSize: 5 } })),
  });
  return {
    conversations: conversations.data?.conversations ?? [],
    bases: q ? (bases.data?.items ?? []) : [],
    spaces: spaces.data ?? [],
    people: people.data?.members ?? [],
    work: work.data?.artifacts ?? [],
    documents: (documents.data?.results ?? []).map((r) => r.item).filter((i): i is Schema<"Item"> => Boolean(i)),
  };
}

function usePlatformSources(enabled: boolean, q: string) {
  const workspaces = useQuery({
    queryKey: ["platform", "workspaces", "palette", q],
    enabled,
    staleTime: STALE,
    queryFn: () => call(api.GET("/api/v1/workspaces", { params: { query: { pageSize: 6, orderBy: "displayName", filter: q ? contains("displayName", q) : undefined } } })),
  });
  const users = useQuery({
    queryKey: ["platform", "users", "palette", q],
    enabled: enabled && Boolean(q),
    staleTime: STALE,
    queryFn: () => call(api.GET("/api/v1/users", { params: { query: { pageSize: 5, filter: `${contains("displayName", q)} OR ${contains("email", q)}`, orderBy: "displayName" } } })),
  });
  return { workspaces: workspaces.data?.workspaces ?? [], users: users.data?.users ?? [] };
}

// i18n-exempt: the comment quotes the row in both languages.
/** The other language, named in itself ("Chuyển sang English" / "Switch to Tiếng Việt"): with two, one row switches. */
const languageActions = (msg: Messages): PaletteItem[] =>
  LANGS.filter((lang) => lang !== activeLang()).map((lang) => ({
    id: `lang:${lang}`,
    label: msg.language.switchTo({ name: LANG_NAMES[lang] }),
    icon: GlobeIcon,
    run: () => setLanguage(lang),
  }));

const toItems = (prefix: string, items: NavItem[], go: (href: string) => void, msg: Messages): PaletteItem[] =>
  items.map((n) => ({ id: `${prefix}:${n.id}`, label: n.label(msg), icon: n.icon, run: () => go(n.href) }));

/** Does typed text read like a question? Then Ask AI ranks first; otherwise Search documents does (preview `isQuestion`). */
const QUESTION_RE =
  // i18n-exempt: question words of both languages, matched against what the person types.
  /^(how|what|when|where|why|who|whom|whose|which|can|could|would|do|does|did|is|are|was|were|should|tell me|explain|summari[sz]e|compare|show me|help me|làm sao|làm thế nào|tại sao|vì sao|khi nào|bao giờ|ở đâu|ai|cái gì|thế nào|như thế nào|có nên|giải thích|tóm tắt|so sánh)(\s|$)/i;
function isQuestion(q: string): boolean {
  const s = q.trim();
  // i18n-exempt: Vietnamese question endings, matched against what the person types.
  return Boolean(s) && (/[?？]$/.test(s) || QUESTION_RE.test(s) || /\s(không|chưa|gì|nào|sao)$/i.test(s));
}

/** Case- and accent-insensitive text for matching (preview `fold`). */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // i18n-exempt: diacritic folding for matching.
    .replace(/đ/g, "d")
    // i18n-exempt: diacritic folding for matching.
    .replace(/Đ/g, "D")
    .toLowerCase();

interface PageRow {
  id: string;
  label: string;
  icon: IconComponent;
  meta?: string;
  run: () => void;
}

/**
 * The workspace palette (preview `paletteResults`). Empty: Go to (Inbox first, then the sidebar's pages in its order),
 * recent conversations and the first actions. Typing: a best match (an exact page or action), then Search documents and
 * Ask AI (Ask first when the text reads like a question), the matching documents, conversations,
 * collections, spaces, work and people, the remaining pages (an area's sections too, named with their parent) and actions.
 */
function useWorkspaceGroups(ws: WorkspaceContextValue, q: string, enabled: boolean): PaletteGroup[] {
  const router = useRouter();
  const session = useSession();
  const msg = useMessages();
  const t = useMessages(shellText);
  const debounced = useDebounced(q.trim(), 200);
  const src = useWorkspaceSources(ws, enabled, debounced);
  const studio = useStudioSections();
  const unread = useUnreadNotificationCount().data ?? 0;
  const query = q.trim();

  return useMemo(() => {
    const fq = fold(query);
    const m = (s: string | undefined) => !query || fold(s ?? "").includes(fq);
    const mt = (x: PaletteItem) => m(x.label);
    /** Word-start match on the label ("inb" → Inbox, "dar" → Switch to dark mode). */
    const strong = (x: PaletteItem) => Boolean(query) && ` ${fold(x.label)}`.includes(` ${fq}`);
    const go = (href: string) => router.push(href);
    const out: PaletteGroup[] = [];
    const add = (group: string, items: PaletteItem[]) => items.length && out.push({ group, items });
    const enc = encodeURIComponent(query);

    const library = librarySections.filter((x) => x.id !== "files" || Boolean(ws.member?.personalCollection));
    const sectionsOf = (n: NavItem): Section[] =>
      n.sections === "library"
        ? library
        : n.sections === "studio"
          ? studio
          : n.sections === "people"
            ? [...peopleSections]
            : n.sections === "activity"
              ? [...activitySections]
              : n.sections === "settings"
                ? [...settingsSections]
                : [];
    // New chat is its page row (with the shortcut, starting a fresh chat), not a second action row.
    const withKids = (n: NavItem): PageRow[] => [
      n.id === "chat"
        ? { id: `page:${n.id}`, label: n.label(msg), icon: n.icon, meta: "⌘⇧O", run: () => startNewChat(go) }
        : { id: `page:${n.id}`, label: n.label(msg), icon: n.icon, meta: isComingSoon(n) ? t.comingSoon : undefined, run: () => go(n.href) },
      ...(query
        ? sectionsOf(n).map((k) => ({ id: `page:${n.id}:${k.id}`, label: k.label(msg), icon: n.icon, meta: n.label(msg), run: () => go(k.href) }))
        : []),
    ];
    const pages: PageRow[] = [
      { id: "page:inbox", label: msg.nav.inbox, icon: InboxIcon, meta: unread ? msg.nav.unread({ count: unread }) : undefined, run: openInbox },
      ...[...memberNav(ws), ...yourWorkNav(ws, projectsAvailable), ...manageNav(ws, studio.length > 0)].flatMap(withKids),
      ...(isPlatformOperator(session)
        ? [{ id: "page:platform", label: PLATFORM_CONSOLE.label(msg), icon: PLATFORM_CONSOLE.icon, run: () => go(PLATFORM_CONSOLE.href) }]
        : []),
    ];
    const goTo = pages
      .filter(mt)
      .sort((x, y) => Number(strong(y)) - Number(strong(x)))
      .slice(0, query ? 6 : 4);

    const dark = resolvedMode() === "dark";
    const actions = (
      [
        ws.can("contributions.create") && { id: "contribute", label: t.palette.contribute, icon: UploadIcon, run: () => openContribute() },
        ws.can("items.create") && { id: "kb-create", label: t.palette.newCollection, icon: BookIcon, run: () => go("/studio?tab=collections&new=1") },
        ws.can("sources.create") && { id: "src-add", label: t.palette.addSource, icon: PlugIcon, run: () => go("/studio?tab=sources&connect=1") },
        ws.can("members.create") && { id: "member-add", label: t.palette.addPeople, icon: UserPlusIcon, run: () => go("/people?tab=members&add=1") },
        { id: "mode", label: dark ? t.palette.lightMode : t.palette.darkMode, icon: dark ? SunIcon : MoonIcon, run: () => setMode(dark ? "light" : "dark") },
        { id: "appearance", label: t.appearance, icon: PaletteIcon, meta: themeLabel(getAppearance().look), run: openAppearance },
        ...languageActions(msg),
      ] as (PaletteItem | false)[]
    ).filter((a): a is PaletteItem => Boolean(a) && mt(a as PaletteItem));

    const conversations = src.conversations.map((c) => ({
      id: `conv:${c.name}`,
      label: c.displayName || msg.nav.newChat,
      icon: MessageIcon,
      meta: c.lastMessageTime ? rel(c.lastMessageTime) : undefined,
      content: Boolean(c.displayName),
      run: () => go(`/chat/${resourceId(c.name)}`),
    }));

    if (!query) {
      add(t.palette.group.goTo, goTo);
      add(t.palette.group.recentConversations, conversations.slice(0, 3));
      add(t.palette.group.actions, actions.slice(0, 4));
      return out;
    }

    const question = isQuestion(query);
    const hits = question ? [] : [...goTo, ...actions].filter(strong).slice(0, 3);
    add(t.palette.group.bestMatch, hits);
    const search: PaletteItem = { id: "search-docs", label: t.palette.searchDocuments({ query }), icon: SearchIcon, meta: msg.nav.documents, run: () => go(catalogHref({ q: query })) };
    const ask: PaletteItem = { id: "ask", label: t.palette.askAi({ query }), icon: AskIcon, meta: t.palette.withSources, run: () => go(`/chat?q=${enc}`) };
    add(t.palette.group.searchOrAsk, question ? [ask, search] : [search, ask]);
    add(
      msg.nav.documents,
      src.documents.slice(0, 5).map((d) => ({
        id: `doc:${d.name}`,
        label: d.displayName ?? "",
        icon: BookIcon,
        meta: d.ancestors?.[0]?.displayName,
        content: true,
        run: () => go(`/doc/${resourceId(d.name)}?q=${enc}`),
      })),
    );
    add(t.palette.group.conversations, conversations.filter((c) => c.content && m(c.label)).slice(0, 4));
    // A collection opens its documents in Knowledge (your own: My files); a locked one asks for access there.
    add(
      msg.nav.collections,
      src.bases
        .filter((k) => m(k.displayName))
        .slice(0, 4)
        .map((k) => {
          const personal = k.itemType === "PERSONAL";
          const locked = k.access === "LOCKED";
          return {
            id: `kb:${k.name}`,
            label: personal ? msg.nav.myFiles : (k.displayName ?? ""),
            icon: personal ? UserIcon : locked ? LockIcon : BookIcon,
            meta: locked ? t.palette.requestAccess : plural(k.collection?.documentCount ?? 0, "document"),
            content: !personal,
            run: () => go(personal ? "/knowledge/library?tab=files" : catalogHref({ filters: { kb: [resourceId(k.name)] } })),
          };
        }),
    );
    if (ws.hasModule("spaces"))
      add(
        msg.nav.spaces,
        src.spaces
          .filter((x) => m(x.displayName))
          .slice(0, 5)
          .map((x) => {
            const type = spaceType(x.spaceType, ws.settings);
            return { id: `space:${x.name}`, label: x.displayName, icon: type.icon, meta: type.label, content: true, run: () => go(`/space/${resourceId(x.name)}`) };
          }),
      );
    if (ws.hasModule("work"))
      add(
        msg.nav.work,
        src.work
          .filter((w) => m(w.displayName))
          .slice(0, 4)
          .map((w) => ({ id: `work:${w.name}`, label: w.displayName ?? "", icon: WorkIcon, content: true, run: () => go(`/work/${resourceId(w.name)}`) })),
      );
    if (ws.can("members.create"))
      add(
        msg.nav.members,
        src.people
          .filter((p) => m(p.displayName) || m(p.email))
          .slice(0, 4)
          .map((p) => ({
            id: `member:${p.name}`,
            label: p.displayName || p.email || "",
            icon: UserIcon,
            meta: roleLabel(p.roles),
            content: true,
            run: () => go(`/people?tab=members&member=${resourceId(p.name)}`),
          })),
      );
    add(t.palette.group.goTo, goTo.filter((x) => !hits.includes(x)));
    add(t.palette.group.actions, actions.filter((x) => !hits.includes(x)));
    add(t.palette.group.more, [{ id: "search", label: t.palette.allResults({ query }), icon: ListIcon, run: () => go(`/search?q=${enc}`) }]);
    return out;
  }, [query, src, ws, session, router, msg, t, studio, unread]);
}

/**
 * A visitor's palette (preview `paletteResults` for a visitor): the sidebar's pages and the first actions, nothing of their
 * own and no results; typed words offer Search documents and Ask AI, which ask them to sign in first (`useRequireMember`).
 */
function useVisitorGroups(ws: WorkspaceContextValue, q: string): PaletteGroup[] {
  const router = useRouter();
  const msg = useMessages();
  const t = useMessages(shellText);
  const requireMember = useRequireMember();
  const query = q.trim();

  return useMemo(() => {
    const fq = fold(query);
    const mt = (x: PaletteItem) => !query || fold(x.label).includes(fq);
    const strong = (x: PaletteItem) => Boolean(query) && ` ${fold(x.label)}`.includes(` ${fq}`);
    const go = (href: string) => router.push(href);
    const out: PaletteGroup[] = [];
    const add = (group: string, items: PaletteItem[]) => items.length && out.push({ group, items });
    const withKids = (n: NavItem): PageRow[] => [
      n.id === "chat"
        ? { id: `page:${n.id}`, label: n.label(msg), icon: n.icon, meta: "⌘⇧O", run: () => startNewChat(go) }
        : { id: `page:${n.id}`, label: n.label(msg), icon: n.icon, meta: isComingSoon(n) ? t.comingSoon : undefined, run: () => go(n.href) },
      ...(query && n.sections === "library"
        ? librarySections.map((k) => ({ id: `page:${n.id}:${k.id}`, label: k.label(msg), icon: n.icon, meta: n.label(msg), run: () => go(k.href) }))
        : []),
    ];
    const goTo = [...memberNav(ws), ...yourWorkNav(ws, projectsAvailable)]
      .flatMap(withKids)
      .filter(mt)
      .sort((x, y) => Number(strong(y)) - Number(strong(x)))
      .slice(0, query ? 6 : 4);
    const dark = resolvedMode() === "dark";
    const actions = (
      [
        ws.can("contributions.create") && { id: "contribute", label: t.palette.contribute, icon: UploadIcon, run: () => requireMember("contribute", () => openContribute()) },
        { id: "mode", label: dark ? t.palette.lightMode : t.palette.darkMode, icon: dark ? SunIcon : MoonIcon, run: () => setMode(dark ? "light" : "dark") },
        { id: "appearance", label: t.appearance, icon: PaletteIcon, meta: themeLabel(getAppearance().look), run: openAppearance },
        ...languageActions(msg),
      ] as (PaletteItem | false)[]
    ).filter((a): a is PaletteItem => Boolean(a) && mt(a as PaletteItem));

    if (!query) {
      add(t.palette.group.goTo, goTo);
      add(t.palette.group.actions, actions);
      return out;
    }
    const question = isQuestion(query);
    const hits = question ? [] : [...goTo, ...actions].filter(strong).slice(0, 3);
    add(t.palette.group.bestMatch, hits);
    const search: PaletteItem = {
      id: "search-docs",
      label: t.palette.searchDocuments({ query }),
      icon: SearchIcon,
      meta: msg.nav.documents,
      run: () => requireMember("search", () => go(catalogHref({ q: query }))),
    };
    const ask: PaletteItem = {
      id: "ask",
      label: t.palette.askAi({ query }),
      icon: AskIcon,
      meta: t.palette.withSources,
      run: () => requireMember("ask", () => go(`/chat?q=${encodeURIComponent(query)}`)),
    };
    add(t.palette.group.searchOrAsk, question ? [ask, search] : [search, ask]);
    add(t.palette.group.goTo, goTo.filter((x) => !hits.includes(x)));
    add(t.palette.group.actions, actions.filter((x) => !hits.includes(x)));
    return out;
  }, [query, ws, router, msg, t, requireMember]);
}

function usePlatformGroups(q: string, enabled: boolean): PaletteGroup[] {
  const router = useRouter();
  const msg = useMessages();
  const t = useMessages(shellText);
  const query = q.trim();
  const src = usePlatformSources(enabled, useDebounced(query, 200));
  return useMemo(() => {
    const lower = query.toLowerCase();
    const m = (s: string | undefined) => !lower || (s ?? "").toLowerCase().includes(lower);
    const go = (href: string) => router.push(href);
    const out: PaletteGroup[] = [];
    const add = (group: string, items: PaletteItem[]) => items.length && out.push({ group, items });
    add(
      msg.nav.workspaces,
      src.workspaces
        .filter((w) => m(w.displayName))
        .slice(0, 6)
        .map((w) => ({
          id: `pws:${w.name}`,
          label: w.displayName,
          icon: BuildingIcon,
          meta: plural(w.memberCount ?? 0, "member"),
          content: true,
          run: () => go(`/p/workspaces?open=${resourceId(w.name)}`),
        })),
    );
    if (query)
      add(
        msg.nav.users,
        src.users
          .filter((u) => m(u.displayName) || m(u.email))
          .slice(0, 5)
          .map((u) => ({
            id: `pu:${u.name}`,
            label: u.displayName || u.email,
            icon: UserIcon,
            meta: u.email,
            content: true,
            run: () => go(`/p/users?open=${resourceId(u.name)}`),
          })),
      );
    add(t.palette.group.goTo, toItems("p", [...PLATFORM_NAV], go, msg).filter((x) => m(x.label)));
    return out;
  }, [query, src, router, msg, t]);
}

/** Open state and query of the palette; the query resets to the requested one each time it opens. */
function usePaletteQuery(): { isOpen: boolean; q: string; setQ: (q: string) => void } {
  const overlays = useShellOverlays();
  const isOpen = overlays.open === "palette";
  const [q, setQ] = useState("");
  useEffect(() => {
    if (isOpen) setQ(overlays.query);
  }, [isOpen, overlays.query]);
  return { isOpen, q, setQ };
}

function PaletteDialog({ isOpen, q, setQ, groups, placeholder }: { isOpen: boolean; q: string; setQ: (q: string) => void; groups: PaletteGroup[]; placeholder: string }) {
  const t = useMessages(shellText);
  const m = useMessages();
  const byId = useMemo(() => new Map(groups.flatMap((g) => g.items).map((it) => [it.id, it])), [groups]);
  const input = useRef<HTMLInputElement>(null);
  // Touch devices and phones get a full-screen palette with a Cancel button and no keyboard hints.
  const touch = typeof window !== "undefined" && (window.matchMedia("(hover: none), (pointer: coarse)").matches || document.body.clientWidth < 680);
  const run = (key: Key) => {
    const item = byId.get(String(key));
    closeOverlay();
    item?.run();
  };
  // A result is always highlighted (the one ↵ opens), as in the preview: the filter highlights the first match while typing;
  // with no query, move the virtual focus onto the first row the way ↓ would.
  const empty = !q;
  useEffect(() => {
    if (!isOpen || !empty) return;
    const t = window.setTimeout(() => input.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })), 30);
    return () => window.clearTimeout(t);
  }, [isOpen, empty]);
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(o) => !o && closeOverlay()}>
      <Modal.Container placement="top" className="palette-container">
        <Modal.Dialog className={touch ? "palette palette--touch" : "palette"} aria-label={m.nav.search}>
          <Autocomplete.Filter inputValue={q} onInputChange={setQ}>
            <TextField aria-label={m.nav.search} className="palette__input" autoFocus>
              <SearchIcon className="i i-lg" aria-hidden />
              <Input ref={input} placeholder={placeholder} autoComplete="off" />
              {touch ? (
                <Button size="sm" variant="ghost" onPress={closeOverlay}>
                  {t.palette.cancel}
                </Button>
              ) : (
                <Kbd>
                  <Kbd.Content>Esc</Kbd.Content>
                </Kbd>
              )}
            </TextField>
            <ListBox
              aria-label={t.palette.results}
              className="palette__list"
              onAction={run}
              renderEmptyState={() => <EmptyState icon={SearchIcon} title={t.palette.noResults} description={t.palette.tryAnother} compact />}
            >
              {groups.map((g) => (
                <ListBox.Section key={g.group}>
                  <Header className="palette__group">{g.group}</Header>
                  {g.items.map((it) => {
                    const Icon = it.icon;
                    return (
                      <ListBox.Item key={it.id} id={it.id} textValue={it.label} className="palette__item">
                        <Icon className="i" aria-hidden />
                        <span className="grow truncate" translate={it.content ? "no" : undefined}>
                          {it.label}
                        </span>
                        {it.meta && <span className="palette__item-meta truncate">{it.meta}</span>}
                        <Kbd className="palette__enter" aria-hidden>
                          <Kbd.Content>↵</Kbd.Content>
                        </Kbd>
                      </ListBox.Item>
                    );
                  })}
                </ListBox.Section>
              ))}
            </ListBox>
          </Autocomplete.Filter>
          <div className="palette__foot">
            <span>
              <Kbd>
                <Kbd.Content>↑</Kbd.Content>
              </Kbd>{" "}
              <Kbd>
                <Kbd.Content>↓</Kbd.Content>
              </Kbd>{" "}
              {t.palette.toMove}
            </span>
            <span>
              <Kbd>
                <Kbd.Content>↵</Kbd.Content>
              </Kbd>{" "}
              {t.palette.toOpen}
            </span>
            <span>
              <Kbd>
                <Kbd.Content>Esc</Kbd.Content>
              </Kbd>{" "}
              {t.palette.toClose}
            </span>
          </div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

function WorkspacePalette({ ws }: { ws: WorkspaceContextValue }) {
  const t = useMessages(shellText);
  const { isOpen, q, setQ } = usePaletteQuery();
  const groups = useWorkspaceGroups(ws, q, isOpen);
  return <PaletteDialog isOpen={isOpen} q={q} setQ={setQ} groups={groups} placeholder={t.palette.placeholder} />;
}

function VisitorPalette({ ws }: { ws: WorkspaceContextValue }) {
  const t = useMessages(shellText);
  const { isOpen, q, setQ } = usePaletteQuery();
  const groups = useVisitorGroups(ws, q);
  return <PaletteDialog isOpen={isOpen} q={q} setQ={setQ} groups={groups} placeholder={t.palette.placeholder} />;
}

function PlatformPalette() {
  const t = useMessages(shellText);
  const { isOpen, q, setQ } = usePaletteQuery();
  const operator = isPlatformOperator(useSession());
  const groups = usePlatformGroups(q, isOpen && operator);
  return <PaletteDialog isOpen={isOpen} q={q} setQ={setQ} groups={groups} placeholder={t.palette.platformPlaceholder} />;
}

/** ⌘K: one search for everything the caller may open (preview `paletteResults`). */
export function CommandPalette({ mode }: { mode: Exclude<ShellMode, "auth"> }) {
  const ws = useOptionalWorkspace();
  if (mode !== "workspace" || !ws) return <PlatformPalette />;
  return ws.visitor ? <VisitorPalette ws={ws} /> : <WorkspacePalette ws={ws} />;
}

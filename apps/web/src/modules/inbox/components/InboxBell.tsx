"use client";

import { Button, Tooltip } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";

import { openPreferences } from "@/components/shell/overlays";
import { EmptyState, IconButton, ItemIcon, LinkButton, List, ListItem, SkeletonRows, toast } from "@/components/ui";
import { BellIcon, CheckCheckIcon, CheckCircleIcon, SettingsIcon, XIcon } from "@/components/ui/icons";
import { inboxText } from "@/i18n/messages/inbox";
import { errorMessage } from "@/lib/api/client";
import { fmtDateTime, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import type { Notification } from "../api";
import { needsYou, textIn, viewOf, type InboxView, type Subjects } from "../model";
import { useInboxMutations, useNotificationList, useNotificationSubjects, useUnreadNotificationCount } from "../queries";
import { closeInbox, toggleInbox, useInboxOpen } from "../store";

/** Below this app width the popover is a bottom sheet (layout.css phone breakpoint). */
const SHEET = 680;
const WIDTH = 400;

/**
 * The top row's Inbox (preview `PO.inbox` on `#topbar-inbox`): a bell with the unread count that opens the
 * notifications in a popover (a bottom sheet on phones), so reading them never leaves the page you're on.
 * Needs you (longest waiting first), then Updates (newest first); Mark all read and Notification settings in its footer.
 */
export function InboxBell() {
  const t = useMessages(inboxText);
  const open = useInboxOpen();
  const unread = useUnreadNotificationCount().data ?? 0;
  const bell = useRef<HTMLButtonElement>(null);
  const label = unread ? t.unread({ n: unread }) : t.title;
  return (
    <>
      <Tooltip>
        <Button
          ref={bell}
          isIconOnly
          size="sm"
          variant="ghost"
          className="button--muted topbar-bell"
          id="topbar-inbox"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-tour="inbox"
          onPress={toggleInbox}
        >
          <BellIcon className="i" aria-hidden />
          {unread ? (
            <span className="topbar-bell__badge" aria-hidden>
              {unread > 9 ? "9+" : unread}
            </span>
          ) : null}
        </Button>
        <Tooltip.Content>{t.title}</Tooltip.Content>
      </Tooltip>
      {open ? <InboxPopover anchor={bell} /> : null}
    </>
  );
}

function InboxPopover({ anchor }: { anchor: RefObject<HTMLButtonElement | null> }) {
  const t = useMessages(inboxText);
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ sheet: boolean; style: CSSProperties }>({ sheet: false, style: { visibility: "hidden" } });

  const close = useCallback(
    (refocus: boolean) => {
      closeInbox();
      if (refocus) anchor.current?.focus();
    },
    [anchor],
  );

  // Anchored under the bell, right-aligned to it; a bottom sheet on phones.
  useLayoutEffect(() => {
    const position = () => {
      const width = document.body.clientWidth;
      const r = anchor.current?.getBoundingClientRect();
      if (width < SHEET || !r) return setPlace({ sheet: true, style: {} });
      const w = Math.min(WIDTH, width - 16);
      setPlace({ sheet: false, style: { top: r.bottom + 6, left: Math.max(8, Math.min(r.right - w, width - w - 8)), width: w } });
    };
    position();
    // After the bell's press settles (React Aria keeps focus on a pressed button), so focus lands in the panel.
    const raf = requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));
    window.addEventListener("resize", position);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", position);
    };
  }, [anchor]);

  // Escape returns to the bell; a click outside closes (the bell itself toggles).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      close(true);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      if ((t as Element).closest?.("[data-toast-region], .toast-region")) return;
      close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [anchor, close]);

  return createPortal(
    <>
      {place.sheet ? <div className="shell-popover-backdrop" aria-hidden onClick={() => close(true)} /> : null}
      <div
        ref={panel}
        id="popover"
        className={place.sheet ? "shell-popover shell-popover--sheet" : "shell-popover"}
        style={place.style}
        role="dialog"
        aria-label={t.title}
        tabIndex={-1}
      >
        <InboxPanel sheet={place.sheet} onClose={close} />
      </div>
    </>,
    document.body,
  );
}

/** On phones (`sheet`) the panel drops its × and ends the footer with Done (preview `popoverHtml()` on a phone). */
function InboxPanel({ sheet, onClose }: { sheet: boolean; onClose: (refocus: boolean) => void }) {
  const t = useMessages(inboxText);
  const { can, hasModule, member } = useWorkspace();
  const query = useNotificationList();
  const all = query.notifications ?? [];
  const loaded = useNotificationSubjects(all);
  const admin = can("workspaces.getOverview");
  const subjects: Subjects = { ...loaded, me: member?.name ?? "", admin };
  const m = useInboxMutations();
  const unread = useUnreadNotificationCount().data ?? 0;

  const rows = all.map((n) => ({ n, view: viewOf(n, subjects) }));
  const needs = rows.filter((r) => needsYou(r.view)).reverse();
  const updates = rows.filter((r) => !needsYou(r.view));

  const markAll = () =>
    m.markAllRead.mutate(undefined, {
      onSuccess: () => toast(t.markedAll),
      onError: (e) => toast(errorMessage(e), { tone: "danger" }),
    });

  const topics = [hasModule("spaces") && t.topic.spaces, hasModule("requests") && t.topic.requests, admin ? t.topic.admin : t.topic.shared].filter(
    (w): w is string => Boolean(w),
  );
  const caughtUp = t.caughtUp({ topics });
  const list = (items: typeof rows) => (
    <List plain className="inbox-list">
      {items.map(({ n, view }) => (
        <InboxRow key={n.name} notification={n} view={view} onClose={onClose} />
      ))}
    </List>
  );

  return (
    <>
      <div className="popover__header">
        <h2 className="popover__title">{t.title}</h2>
        {sheet ? null : <IconButton icon={XIcon} tip={t.close} size="sm" onPress={() => onClose(true)} />}
      </div>
      <div className="popover__body">
        <div className="inbox-pop">
          {query.isPending ? (
            <SkeletonRows rows={3} />
          ) : query.isError ? (
            <EmptyState compact tone="danger" title={t.loadFailed} description={errorMessage(query.error)} actions={<Button size="sm" onPress={() => void query.refetch()}>{t.retry}</Button>} />
          ) : !all.length ? (
            <EmptyState compact icon={CheckCircleIcon} tone="success" title={t.caughtUpTitle} description={caughtUp} />
          ) : !needs.length ? (
            list(updates)
          ) : (
            <>
              <section className="inbox-pop__group" aria-label={t.needsYou}>
                <h3 className="inbox-pop__label">{t.needsYou}</h3>
                {list(needs)}
              </section>
              {updates.length ? (
                <section className="inbox-pop__group" aria-label={t.updates}>
                  <h3 className="inbox-pop__label">{t.updates}</h3>
                  {list(updates)}
                </section>
              ) : null}
            </>
          )}
          {query.hasNextPage ? <MoreRows onMore={query.fetchNextPage} loading={query.isFetchingNextPage} /> : null}
        </div>
      </div>
      <div className="popover__footer">
        <span className="grow">
          <LinkButton
            icon={SettingsIcon}
            onPress={() => {
              onClose(false);
              openPreferences("notifications");
            }}
          >
            {t.settings}
          </LinkButton>
        </span>
        {unread ? (
          <Button size="sm" variant="ghost" onPress={markAll} isPending={m.markAllRead.isPending}>
            <CheckCheckIcon className="i" aria-hidden />
            {t.markAll}
          </Button>
        ) : null}
        {sheet ? (
          <Button variant="primary" className="popover__done" onPress={() => onClose(true)}>
            {t.done}
          </Button>
        ) : null}
      </div>
    </>
  );
}

function InboxRow({ notification: n, view, onClose }: { notification: Notification; view: InboxView; onClose: (refocus: boolean) => void }) {
  const t = useMessages(inboxText);
  const router = useRouter();
  const m = useInboxMutations();
  const read = () => {
    if (!n.read) m.markRead.mutate(n);
  };
  const open = (href = view.href) => {
    read();
    if (!href) return;
    onClose(false);
    router.push(href);
  };
  // mutateAsync: the row unmounts once dismissed, which would drop per-call mutate callbacks. Undo restores silently.
  const dismiss = () =>
    m.dismiss.mutateAsync(n).then(
      () => toast(t.dismissed, { undo: () => void m.restore.mutateAsync(n).catch((e: unknown) => toast(errorMessage(e), { tone: "danger" })) }),
      (e: unknown) => toast(errorMessage(e), { tone: "danger" }),
    );
  const decide = (approve: boolean) => {
    if (view.action.kind !== "decide") return;
    read();
    m.decide.mutate(
      { request: view.action.request, approve },
      {
        onSuccess: () => toast(approve ? t.approved : t.declined, { tone: approve ? "success" : "accent" }),
        onError: (e) => toast(errorMessage(e), { tone: "danger" }),
      },
    );
  };

  const a = view.action;
  const pending = m.decide.isPending;
  // Only in-place decisions get buttons (Approve/Decline, Reconnect), under the text so the title keeps the width.
  const inline =
    a.kind === "decide" ? (
      <span className="inbox-decide">
        <Button size="sm" variant="secondary" onPress={() => decide(true)} isDisabled={pending}>
          {t.approve}
        </Button>
        <Button size="sm" variant="ghost" onPress={() => decide(false)} isDisabled={pending}>
          {t.decline}
        </Button>
      </span>
    ) : a.kind === "reconnect" ? (
      <span className="inbox-decide">
        <Button size="sm" variant="secondary" onPress={() => open(a.href)}>
          {t.reconnect}
        </Button>
      </span>
    ) : null;

  return (
    <ListItem
      className="inbox-item item--lines-2"
      lead={<ItemIcon icon={view.icon} tone={view.tone || undefined} size="sm" />}
      title={textIn(n.title)}
      label={textIn(n.title)}
      unread={!n.read}
      onPress={() => open()}
      description={
        <>
          {n.body ? (
            <span className="truncate inbox-line" translate="no">
              {textIn(n.body)}
            </span>
          ) : null}
          <span className="inbox-time" title={fmtDateTime(n.createTime)}>
            {rel(n.createTime)}
          </span>
          {inline}
        </>
      }
      actions={
        <span className="reveal-on-hover">
          <IconButton icon={XIcon} tip={t.dismiss} size="sm" onPress={dismiss} />
        </span>
      }
    />
  );
}

/** Older notifications load when the end of the list scrolls into view (a page at a time). */
function MoreRows({ onMore, loading }: { onMore: () => unknown; loading: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el || loading) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && onMore(), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, [onMore, loading]);
  return <div ref={end}>{loading ? <SkeletonRows rows={2} /> : null}</div>;
}

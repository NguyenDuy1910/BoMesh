"use client";

import { Button, Drawer, Dropdown, Label, Separator } from "@heroui/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { toast, WorkspaceMark } from "@/components/ui";
import { type IconComponent, LayersIcon, MoreIcon } from "@/components/ui/icons";
import { platformText } from "@/i18n/messages/platform";
import type { Schema } from "@/lib/api/client";
import { textOf, useMessages } from "@/lib/i18n";

/** Query-string state of a console page (`useUrlState`). */
export interface UrlState {
  get: (key: string) => string;
  /** Merges a patch into the query string; empty values remove their key. */
  set: (patch: Record<string, string | null | undefined>) => void;
}

/**
 * Filters, sections and open drawers live in the query string (`?q=&status=&open=`), like the preview's
 * hash routes. `set` merges a patch (empty values are removed) and applies it at once: the pending
 * query is kept locally until the router catches up, so typing into a search field never drops keys.
 */
export function useUrlState(): UrlState {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = params.toString();
  const [pending, setPending] = useState<string | null>(null);
  const latest = useRef(current);
  useEffect(() => {
    // Navigation from elsewhere (links, back/forward) wins only when no local write is in flight.
    if (pending === null || pending === current) {
      latest.current = current;
      setPending(null);
    }
  }, [current, pending]);
  const effective = new URLSearchParams(pending ?? current);
  const get = (key: string) => effective.get(key) ?? "";
  const set = (patch: Record<string, string | null | undefined>) => {
    const next = new URLSearchParams(latest.current);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    latest.current = query;
    setPending(query);
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return { get, set };
}

/** Workspace web address as shown in the console (preview `wsUrl`). */
export function workspaceUrl(w: Pick<Schema<"Workspace">, "code">): string {
  const host = typeof window === "undefined" ? "bomesh.app" : window.location.host;
  return `${host}/${w.code ?? ""}`;
}

/** Preview `wsCell`: mark + name, or the platform marker when the row belongs to no workspace. */
export function WsCell({ workspace, size = 20, platform }: { workspace?: Schema<"Workspace"> | null; size?: number; platform?: string }) {
  const t = useMessages(platformText);
  if (!workspace) {
    return (
      <span className="row gap-8">
        <span className="pf-plat">
          <LayersIcon className="i i-xs" aria-hidden />
        </span>
        <span className="muted">{platform ?? t.shared.platform}</span>
      </span>
    );
  }
  return (
    <span className="row gap-8 pix-min">
      <WorkspaceMark name={workspace.displayName ?? ""} logo={workspace.logoUri} size={size} />
      <span className="truncate" translate="no">
        {workspace.displayName}
      </span>
    </span>
  );
}

export interface PlatformDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  lead?: ReactNode;
  description?: ReactNode;
  /** Rare actions beside the close button (preview `headActions`, usually a `<MoreMenu/>`). */
  headActions?: ReactNode;
  footerStart?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

/** Right-side drawer with the preview's anatomy: lead mark, title, description, body sections, split footer. */
export function PlatformDrawer({ isOpen, onClose, title, lead, description, headActions, footerStart, footer, children }: PlatformDrawerProps) {
  const t = useMessages(platformText);
  return (
    <Drawer.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content placement="right">
        <Drawer.Dialog>
          <Drawer.CloseTrigger aria-label={t.shared.close} />
          <Drawer.Header>
            <div className="row gap-12 pf-drawer__head">
              {lead}
              <div className="grow">
                <Drawer.Heading>{title}</Drawer.Heading>
                {description ? <p className="drawer__description">{description}</p> : null}
              </div>
              {headActions ? <div className="pf-drawer__actions row gap-4 none">{headActions}</div> : null}
            </div>
          </Drawer.Header>
          <Drawer.Body>{children}</Drawer.Body>
          {footer || footerStart ? (
            <Drawer.Footer>
              {footerStart ? <div className="drawer__footer-start row gap-8">{footerStart}</div> : null}
              {footer}
            </Drawer.Footer>
          ) : null}
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}

export interface MoreMenuItem {
  id: string;
  label: string;
  icon?: IconComponent;
  danger?: boolean;
  isDisabled?: boolean;
  /** Draw a separator above this entry. */
  separator?: boolean;
  onAction: () => void;
}

/** Preview `iconBtn('more', 'More actions', { menu })`: a ⋯ button with a short menu of rare actions. */
export function MoreMenu({ items, label }: { items: readonly MoreMenuItem[]; label?: string }) {
  const t = useMessages(platformText);
  if (!items.length) return null;
  const name = label ?? t.shared.moreActions;
  return (
    <Dropdown>
      <Button isIconOnly size="sm" variant="ghost" aria-label={name} className="button--muted">
        <MoreIcon className="i" aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={name} onAction={(key) => items.find((i) => i.id === key)?.onAction()} disabledKeys={items.filter((i) => i.isDisabled).map((i) => i.id)}>
          {items.flatMap((item) => [
            ...(item.separator ? [<Separator key={`sep-${item.id}`} />] : []),
            <Dropdown.Item key={item.id} id={item.id} textValue={item.label} variant={item.danger ? "danger" : undefined}>
              {item.icon ? <item.icon className="i" aria-hidden /> : null}
              <Label>{item.label}</Label>
            </Dropdown.Item>,
          ])}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Copies text and confirms with a toast (preview `copyText`). */
export async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch {
    toast(textOf(platformText).shared.copyFailed, { tone: "danger" });
  }
}

/** Saves text as a file the browser downloads (client-side CSV of what the page shows). */
export function saveFile(filename: string, content: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob(["\ufeff", content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Opens a signed download URI (server exports). */
export function openDownload(uri: string) {
  const a = document.createElement("a");
  a.href = uri;
  a.rel = "noopener";
  a.click();
}

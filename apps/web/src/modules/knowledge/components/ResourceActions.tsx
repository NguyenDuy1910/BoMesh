"use client";

import { Button, Dropdown, Header, Label, Separator, Tooltip } from "@heroui/react";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import {
  ArchiveIcon,
  AskIcon,
  BookmarkIcon,
  DownloadIcon,
  FolderIcon,
  type IconComponent,
  LibraryIcon,
  Link2Icon,
  LinkIcon,
  MoreIcon,
  PencilIcon,
  SettingsIcon,
  ShieldCheckIcon,
  UploadIcon,
} from "@/components/ui/icons";
import { SubmenuPopover } from "@/components/ui/SubmenuPopover";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useRequireMember } from "@/modules/auth/gate";

import type { Resource } from "../model";
import { useDocumentOperations } from "../operations";
import { useItemPermissions, useSavedItems } from "../queries";
import { askHref } from "../reader/links";
import { openContribute } from "./contribute-store";
import { openEditDetails, openLinkToSpaces, openMoveItems } from "./dialogs";

/* ═══════════════ Save toggle ═══════════════ */

export interface SaveButtonProps {
  resource: Resource;
  size?: "sm" | "md";
  /** Labelled button ("Save" / "Saved") instead of the icon-only bookmark. */
  label?: boolean;
  /** The icon button's accessible name, when it says more than its tooltip (the card's "Save document"). */
  name?: string;
  className?: string;
}

/**
 * Bookmark toggle (preview `X.res.saveBtn`, the card's `cardSave`): toast with Undo, `aria-pressed`. Your own files
 * already live in My files, so they have none (saving would only make a second copy) — unless one is saved already
 * (saved before it moved, or from another client): then it stays so Saved can drop it. A visitor signs in first, then
 * it is saved.
 */
export function SaveButton({ resource, size = "sm", label = false, name, className }: SaveButtonProps) {
  const t = useMessages(knowledgeText).actions;
  const saved = useSavedItems();
  const ops = useDocumentOperations();
  const requireMember = useRequireMember();
  const on = saved.isSaved(resource.id);
  if (resource.isPersonal && !on) return null;
  const icon = <BookmarkIcon aria-hidden filled={on} />;
  const press = () => requireMember("save", () => void ops.setSaved(resource, !on));
  if (label) {
    return (
      <Button size={size} variant="secondary" aria-pressed={on} className={clsx("res-save", on && "is-on", className)} onPress={press}>
        {icon}
        {on ? t.saved : t.save}
      </Button>
    );
  }
  return (
    <Tooltip>
      <Button
        isIconOnly
        size={size}
        variant="ghost"
        aria-label={name ?? (on ? t.unsave : t.save)}
        aria-pressed={on}
        className={clsx("res-save", !on && "button--muted", on && "is-on", className)}
        onPress={press}
      >
        {icon}
      </Button>
      <Tooltip.Content>{on ? t.unsave : t.save}</Tooltip.Content>
    </Tooltip>
  );
}

/* ═══════════════ ⋯ menu ═══════════════ */

/** One action in a resource menu. */
export interface MenuEntry {
  id: string;
  label: string;
  icon: IconComponent;
  danger?: boolean;
  run: () => void;
}

/** A menu holds at most this many actions (preview `MENU_MAX`); past it, Manage folds into one "Manage…" entry. */
const MENU_MAX = 8;

export interface ResourceMenuProps {
  resource: Resource;
  size?: "sm" | "md";
  /**
   * The surface the menu sits on, so it leaves out what that surface already shows: `reader` (the Reader
   * header has Save and Ask), `peek` (the quick preview has Ask). Open is never in the menu: the row or
   * card itself opens the document.
   */
  context?: "reader" | "peek";
  /** Surface-specific reading entries, appended to the reading group (e.g. the Reader's panels). */
  extra?: readonly MenuEntry[];
}

const entryItem = (e: MenuEntry): ReactNode => (
  <Dropdown.Item key={e.id} id={e.id} textValue={e.label} variant={e.danger ? "danger" : undefined} onAction={e.run}>
    <e.icon className="i" aria-hidden />
    <Label>{e.label}</Label>
  </Dropdown.Item>
);

/**
 * A resource's ⋯ (preview `MENUS['res-more']`): reading (Ask, Copy link, Download), then Manage for editors,
 * Archive last — at most 8 entries; when Manage would push it past 8 it becomes one "Manage…" entry with its own
 * menu. Item permissions load when the menu first opens. A visitor has none.
 */
export function ResourceMenu({ resource: r, size = "sm", context, extra = [] }: ResourceMenuProps) {
  const router = useRouter();
  const { actions: t, common } = useMessages(knowledgeText);
  const { can, hasModule, memberId, member, visitor } = useWorkspace();
  const [opened, setOpened] = useState(false);
  const perms = useItemPermissions(r.name, { enabled: opened && r.editable });
  const ops = useDocumentOperations();
  if (visitor) return null;

  const published = r.item.document?.publicationState !== "UNPUBLISHED";
  const mine = (!!member && r.item.creator === member.name) || (!!memberId && !!r.item.creator?.endsWith(`/members/${memberId}`));
  const edit = perms.can("items.update");
  const askShown = context === "reader" || context === "peek";

  const reading = [
    !askShown && r.readable && { id: "ask", label: common.askAboutDocument, icon: AskIcon, run: () => router.push(askHref(r.id)) },
    { id: "link", label: t.copyLink, icon: LinkIcon, run: () => void ops.copyLink(r) },
    { id: "download", label: common.download, icon: DownloadIcon, run: () => void ops.download(r) },
    ...extra,
  ].filter(Boolean) as MenuEntry[];
  const manage = [
    edit && { id: "edit", label: t.editDetails, icon: PencilIcon, run: () => openEditDetails(r.name) },
    edit && hasModule("spaces") && { id: "spaces", label: t.linkToSpaces, icon: Link2Icon, run: () => openLinkToSpaces(r.name) },
    edit && !r.isPersonal && perms.can("items.verify") && {
      id: "verify",
      label: r.trust.state === "verified" ? t.renewVerification : t.markVerified,
      icon: ShieldCheckIcon,
      run: () => void ops.verify(r),
    },
    // A new file only for uploads: synced documents are updated at their source.
    can("contributions.create") && !r.isPersonal && (edit || mine) && r.source.isUpload && published && {
      id: "version",
      label: t.newVersion,
      icon: UploadIcon,
      run: () => openContribute({ item: r.name }),
    },
    !r.isPersonal && r.source.isUpload && perms.can("items.move") && { id: "move", label: t.move, icon: FolderIcon, run: () => openMoveItems([r.name], r.item.parentItem) },
    can("contributions.review") && !r.isPersonal && perms.can("contributions.review") && {
      id: "studio",
      label: t.openInStudio,
      icon: LibraryIcon,
      run: () => router.push(`/studio?${new URLSearchParams({ tab: "documents", q: r.title })}`),
    },
  ].filter(Boolean) as MenuEntry[];
  const archive: MenuEntry | null = perms.can("items.delete") ? { id: "archive", label: t.archive, icon: ArchiveIcon, danger: true, run: () => void ops.archive(r) } : null;
  const fold = reading.length + manage.length + (archive ? 1 : 0) > MENU_MAX;

  const manageSection = manage.length ? (
    <Dropdown.Section key="manage">
      <Header>{t.manage}</Header>
      {manage.map(entryItem)}
    </Dropdown.Section>
  ) : null;
  const archiveSection = archive ? <Dropdown.Section key="archive">{entryItem(archive)}</Dropdown.Section> : null;

  return (
    <Dropdown onOpenChange={(open) => open && setOpened(true)}>
      <Button isIconOnly size={size} variant="ghost" aria-label={t.more} className="button--muted">
        <MoreIcon aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.actionsFor({ title: r.title })}>
          <Dropdown.Section key="reading">{reading.map(entryItem)}</Dropdown.Section>
          {fold ? (
            <>
              <Separator />
              <Dropdown.SubmenuTrigger>
                <Dropdown.Item id="manage" textValue={t.manageMore}>
                  <SettingsIcon className="i" aria-hidden />
                  <Label className="grow">{t.manageMore}</Label>
                </Dropdown.Item>
                <SubmenuPopover>
                  <Dropdown.Menu aria-label={t.manage}>
                    {manageSection}
                    {manage.length && archive ? <Separator /> : null}
                    {archiveSection}
                  </Dropdown.Menu>
                </SubmenuPopover>
              </Dropdown.SubmenuTrigger>
            </>
          ) : (
            <>
              {manageSection}
              {archive ? <Separator /> : null}
              {archiveSection}
            </>
          )}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/* ═══════════════ Save + ⋯ ═══════════════ */

export interface ResourceActionsProps extends ResourceMenuProps {
  /** Labelled Save button (Reader header). */
  saveLabel?: boolean;
}

/** Save toggle + ⋯ menu, the trailing actions of rows and cards. */
export function ResourceActions({ resource, size = "sm", saveLabel, ...menu }: ResourceActionsProps) {
  return (
    <>
      <SaveButton resource={resource} size={size} label={saveLabel} />
      <ResourceMenu resource={resource} size={size} {...menu} />
    </>
  );
}

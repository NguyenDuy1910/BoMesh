"use client";

import { Dropdown, Label, Separator } from "@heroui/react";
import type { Key } from "react";

import { SubmenuPopover } from "@/components/ui/SubmenuPopover";
import { IconButton } from "@/components/ui/IconButton";
import { FolderIcon, FolderPlusIcon, MoreIcon, PencilIcon, PinIcon, PinOffIcon, TrashIcon, XIcon } from "@/components/ui/icons";
import { projectsText } from "@/i18n/messages/projects";
import { resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { useProjectActions } from "../actions";
import { projectsAvailable } from "../adapter";
import { conversationTitle, type Conversation } from "../conversations";
import { useConversationModel } from "../queries";
import { openProjectDialog } from "../store";

const MOVE_TARGETS = 8;

export interface ConversationMenuProps {
  conversation: Conversation;
  /** Trigger size (default `sm`). */
  size?: "sm" | "md";
  /** Extra trigger class. */
  className?: string;
}

/**
 * The one conversation ⋯ menu (preview `conversations.js` `menu()`), wherever a conversation shows: Pin/Unpin, Rename,
 * Move to project › (a submenu: other projects, New project…, Remove from project; only with projects), Delete
 * conversation (at once, with Undo).
 */
export function ConversationMenu({ conversation, size = "sm", className }: ConversationMenuProps) {
  const t = useMessages(projectsText);
  const title = conversationTitle(conversation);
  return (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.common.options({ name: title })} size={size} showTip={false} className={className} />
      <Dropdown.Popover placement="bottom end">
        <ConversationMenuItems conversation={conversation} title={title} />
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Mounted only while the menu is open, so long lists don't each join conversations with projects. */
function ConversationMenuItems({ conversation, title }: { conversation: Conversation; title: string }) {
  const t = useMessages(projectsText);
  const { hasModule } = useWorkspace();
  // Without projects there is nothing to join, so the menu never loads every conversation.
  const model = useConversationModel(projectsAvailable);
  const actions = useProjectActions();
  const current = model.projectOf.get(conversation.name ?? "") ?? null;
  const others = projectsAvailable ? model.projects.filter((p) => p.project.id !== current?.id).slice(0, MOVE_TARGETS) : [];
  // One level up from an open conversation: its project, its space, else New chat.
  const space = hasModule("spaces") ? conversation.scope?.spaces?.[0] : undefined;
  const parent = current ? `/project/${current.id}` : space ? `/space/${resourceId(space)}` : "/chat";
  const move = current ? t.menu.moveToOther : t.menu.moveTo;

  const onAction = (key: Key) => {
    const id = String(key);
    if (id === "pin") void actions.setPinned(conversation, !conversation.pinned);
    else if (id === "rename") openProjectDialog({ kind: "rename-conversation", conversation });
    else if (id === "delete") void actions.removeConversation(conversation, parent);
    else if (id === "new-project") openProjectDialog({ kind: "new-project", conversation });
    else if (id === "unfile") void actions.moveConversation(conversation, null, current);
    else if (id.startsWith("move:")) {
      const target = model.projects.find((p) => p.project.id === id.slice(5))?.project;
      if (target) void actions.moveConversation(conversation, target, current);
    }
  };

  return (
    <Dropdown.Menu aria-label={t.common.options({ name: title })} onAction={onAction}>
      <Dropdown.Section>
        <Dropdown.Item id="pin" textValue={conversation.pinned ? t.menu.unpin : t.menu.pin}>
          {conversation.pinned ? <PinOffIcon className="i" aria-hidden /> : <PinIcon className="i" aria-hidden />}
          <Label>{conversation.pinned ? t.menu.unpin : t.menu.pin}</Label>
        </Dropdown.Item>
        <Dropdown.Item id="rename" textValue={t.common.rename}>
          <PencilIcon className="i" aria-hidden />
          <Label>{t.common.rename}</Label>
        </Dropdown.Item>
        {projectsAvailable ? (
          <Dropdown.SubmenuTrigger>
            <Dropdown.Item id="move" textValue={move}>
              <FolderIcon className="i" aria-hidden />
              <Label className="grow">{move}</Label>
              <Dropdown.SubmenuIndicator />
            </Dropdown.Item>
            <SubmenuPopover>
              <Dropdown.Menu aria-label={move} onAction={onAction}>
                {others.map(({ project }) => (
                  <Dropdown.Item key={project.id} id={`move:${project.id}`} textValue={project.displayName}>
                    <FolderIcon className="i" aria-hidden />
                    <Label className="truncate" translate="no">
                      {project.displayName}
                    </Label>
                  </Dropdown.Item>
                ))}
                <Dropdown.Item id="new-project" textValue={t.menu.newProject}>
                  <FolderPlusIcon className="i" aria-hidden />
                  <Label>{t.menu.newProject}</Label>
                </Dropdown.Item>
                {current ? (
                  <Dropdown.Item id="unfile" textValue={t.menu.removeFromProject}>
                    <XIcon className="i" aria-hidden />
                    <Label>{t.menu.removeFromProject}</Label>
                  </Dropdown.Item>
                ) : null}
              </Dropdown.Menu>
            </SubmenuPopover>
          </Dropdown.SubmenuTrigger>
        ) : null}
      </Dropdown.Section>
      <Separator />
      <Dropdown.Section>
        <Dropdown.Item id="delete" textValue={t.menu.deleteConversation} variant="danger">
          <TrashIcon className="i" aria-hidden />
          <Label>{t.menu.deleteConversation}</Label>
        </Dropdown.Item>
      </Dropdown.Section>
    </Dropdown.Menu>
  );
}

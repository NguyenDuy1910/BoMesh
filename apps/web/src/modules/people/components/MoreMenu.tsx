"use client";

import { Dropdown, Label, Separator } from "@heroui/react";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { Fragment } from "react";

import { IconButton } from "@/components/ui";
import { peopleText } from "@/i18n/messages/people";
import { useMessages } from "@/lib/i18n";

export interface MenuAction {
  id: string;
  label: string;
  icon?: LucideIcon;
  danger?: boolean;
  /** Draws a separator above this entry (preview `{ sep: true }`). */
  sep?: boolean;
  onAction: () => void;
}

/** ⋯ menu (preview `iconBtn('more', …, { menu })`): the rarer actions of a row, drawer or card. */
export function MoreMenu({ actions, label: given, size = "sm" }: { actions: readonly MenuAction[]; label?: string; size?: "sm" | "md" }) {
  const t = useMessages(peopleText);
  const label = given ?? t.common.moreActions;
  if (!actions.length) return null;
  return (
    <Dropdown>
      <IconButton icon={MoreHorizontal} tip={label} size={size} showTip={false} />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={label} onAction={(key) => actions.find((a) => a.id === key)?.onAction()}>
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Fragment key={action.id}>
                {action.sep ? <Separator /> : null}
                <Dropdown.Item id={action.id} textValue={action.label} variant={action.danger ? "danger" : "default"}>
                  {Icon ? <Icon className="i" aria-hidden /> : null}
                  <Label>{action.label}</Label>
                </Dropdown.Item>
              </Fragment>
            );
          })}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

"use client";

import { Button, Dropdown, Header, Label, Separator } from "@heroui/react";

import { PlugIcon, PlusIcon } from "@/components/ui/icons";
import { ingestionText } from "@/i18n/messages/ingestion";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { accountLabel, appName } from "../model";
import { openWizard } from "../overlays";
import { useConnections } from "../queries";
import { IngestionDialogs } from "./IngestionDialogs";

export interface AddSourceButtonProps {
  /** Collection item name to preselect as the destination. */
  collection?: string;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
}

/**
 * "Add source", the one way to add a source anywhere (preview `X.src.addBtn` + `MENUS['src-add']`).
 * A source is one folder or space synced into one collection, read with an account, so once accounts are
 * connected it is a menu: Use a connected account (each opens the wizard at Content with that account and
 * the collection preselected) · Connect another account…. With none connected it opens the wizard at the app.
 */
export function AddSourceButton({ collection, variant = "primary", size }: AddSourceButtonProps) {
  const { can } = useWorkspace();
  const t = useMessages(ingestionText);
  const connections = useConnections();
  if (!can("sources.create")) return null;
  const reusable = (connections.data ?? []).filter((c) => c.state === "ACTIVE");

  if (!reusable.length)
    return (
      <>
        <Button variant={variant} size={size} onPress={() => openWizard({ collection })}>
          <PlusIcon className="i" aria-hidden />
          {t.common.addSource}
        </Button>
        <IngestionDialogs />
      </>
    );

  return (
    <>
      <Dropdown>
        <Button variant={variant} size={size}>
          <PlusIcon className="i" aria-hidden />
          {t.common.addSource}
        </Button>
        <Dropdown.Popover placement="bottom end">
          <Dropdown.Menu
            aria-label={t.common.addSource}
            onAction={(key) => {
              const id = String(key);
              if (id === "__connect") return openWizard({ collection });
              const connection = reusable.find((c) => c.name === id);
              if (connection) openWizard({ collection, connector: connection.connector, connection: connection.name });
            }}
          >
            <Dropdown.Section>
              <Header>{t.addSource.useConnected}</Header>
              {reusable.map((c) => (
                <Dropdown.Item key={c.name} id={c.name ?? ""} textValue={accountLabel(c)}>
                  <Label className="grow truncate" translate="no">
                    {accountLabel(c)}
                  </Label>
                  <span className="menu-item__meta">{appName(c.connector)}</span>
                </Dropdown.Item>
              ))}
            </Dropdown.Section>
            <Separator />
            <Dropdown.Section>
              <Dropdown.Item id="__connect" textValue={t.addSource.connectAnother}>
                <PlugIcon className="i" aria-hidden />
                <Label>{t.addSource.connectAnother}</Label>
              </Dropdown.Item>
            </Dropdown.Section>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
      <IngestionDialogs />
    </>
  );
}

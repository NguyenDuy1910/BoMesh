"use client";

import { Button, Kbd, Modal } from "@heroui/react";

import { shellText } from "@/i18n/messages/shell";
import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

import { closeOverlay, useShellOverlays } from "./overlays";

type ShortcutAction = Exclude<keyof (typeof shellText)["vi"]["shortcuts"], "title">;

const SHORTCUTS: [ShortcutAction, string[]][] = [
  ["searchOrAsk", ["⌘", "K"]],
  ["newChat", ["⌘", "⇧", "O"]],
  ["toggleSidebar", ["⌘", "\\"]],
  ["send", ["↵"]],
  ["newLine", ["⇧", "↵"]],
  ["close", ["Esc"]],
];

/** Keyboard shortcuts (preview `M.shortcuts`). */
export function ShortcutsDialog() {
  const { open } = useShellOverlays();
  const t = useMessages(shellText).shortcuts;
  const ui = useMessages(uiText);
  return (
    <Modal.Backdrop isOpen={open === "shortcuts"} onOpenChange={(o) => !o && closeOverlay()}>
      <Modal.Container size="sm">
        <Modal.Dialog>
          <Modal.CloseTrigger aria-label={ui.close} />
          <Modal.Header>
            <Modal.Heading>{t.title}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <dl className="kv" style={{ gridTemplateColumns: "1fr auto", gap: "12px 16px" }}>
              {SHORTCUTS.map(([action, keys]) => (
                <div key={action} style={{ display: "contents" }}>
                  <dt className="fg">{t[action]}</dt>
                  <dd className="row gap-4">
                    {keys.map((k) => (
                      <Kbd key={k}>
                        <Kbd.Content>{k}</Kbd.Content>
                      </Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="primary">
              {ui.done}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

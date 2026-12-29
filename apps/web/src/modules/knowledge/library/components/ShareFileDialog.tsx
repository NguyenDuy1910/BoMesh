"use client";

import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { SendIcon } from "@/components/ui/icons";
import { toast } from "@/components/ui/Toast";
import { libraryText } from "@/i18n/messages/library";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { createContribution, withdrawContribution } from "../../api";
import { KnowledgeModal } from "../../components/KnowledgeModal";
import type { Resource } from "../../model";
import { invalidateKnowledge } from "../../queries";

/** Contribute a file from My files: the same document goes to review, no copy (preview `M['ctb-share']`). */
export function ShareFileDialog({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const { id: ws } = useWorkspace();
  const t = useMessages(libraryText).share;
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    try {
      const c = await createContribution(ws, { kind: "NEW_DOCUMENT", item: resource.name });
      onClose();
      toast(t.sent, {
        undo: () =>
          void withdrawContribution(ws, c.name ?? "", c.etag)
            .catch((e: unknown) => toast(errorMessage(e), { tone: "danger" }))
            .finally(() => invalidateKnowledge(qc, ws)),
      });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
      invalidateKnowledge(qc, ws);
    }
  }

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      size="sm"
      guard={busy}
      title={t.title}
      description={t.description}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.cancel}
          </Button>
          <Button variant="primary" onPress={() => void send()} isPending={busy}>
            <SendIcon className="i" aria-hidden />
            {t.send}
          </Button>
        </>
      }
    >
      <div className="ctb-current">
        <FileIcon type={resource.ext} mime={resource.mime} />
        <div className="grow medium truncate" translate="no">
          {resource.title}
        </div>
      </div>
    </KnowledgeModal>
  );
}

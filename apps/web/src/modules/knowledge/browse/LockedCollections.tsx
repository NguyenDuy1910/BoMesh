"use client";

import { Button } from "@heroui/react";
import { useState } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { ArrowRightIcon, LockIcon } from "@/components/ui/icons";
import { List, ListItem } from "@/components/ui/List";
import { browseText } from "@/i18n/messages/browse";
import { relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { Item } from "../api";
import { BaseMark } from "../bases/components/BaseMark";
import { ownersLabel } from "../bases/components/parts";
import { RequestAccessCta } from "../bases/components/RequestAccessDialog";
import { useMyAccessRequest } from "../bases/queries";
import { KnowledgeModal } from "../components/KnowledgeModal";

/** Browse filtered to a collection the caller can't read (preview `X.kbLocked`): who owns it and how to ask. */
export function LockedCollection({ base }: { base: Item }) {
  const t = useMessages(browseText).locked;
  const mine = useMyAccessRequest(base.name);
  const owners = ownersLabel(base);
  return (
    <EmptyState
      icon={LockIcon}
      boxed
      compact
      title={mine.data ? t.requestSent : t.notShared({ name: base.displayName ?? "" })}
      description={mine.data ? t.requested({ when: relInline(mine.data.createTime) }) : owners ? t.askAccessOwners({ owners }) : t.askAccess}
      actions={<RequestAccessCta base={base} variant="primary" size="md" />}
    />
  );
}

/** One quiet way in to the collections people can see but not open (preview `lockedNote` + `M['kb-locked']`). */
export function LockedNote({ bases }: { bases: readonly Item[] }) {
  const t = useMessages(browseText);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="cat-locked" onClick={() => setOpen(true)}>
        <LockIcon className="i i-sm" aria-hidden />
        <span>{t.locked.note}</span>
        <ArrowRightIcon className="i i-sm" aria-hidden />
      </button>
      <KnowledgeModal
        isOpen={open}
        onClose={() => setOpen(false)}
        size="md"
        title={t.locked.title}
        icon={LockIcon}
        description={t.locked.description}
        footer={
          <Button variant="ghost" onPress={() => setOpen(false)}>
            {t.close}
          </Button>
        }
      >
        <List>
          {bases.map((b) => (
            <ListItem
              key={b.name}
              lead={<BaseMark base={b} size={32} locked />}
              title={b.displayName ?? ""}
              contentTitle
              description={b.collection?.description ? <span translate="no">{b.collection.description}</span> : ownersLabel(b) || undefined}
              actions={<RequestAccessCta base={b} />}
            />
          ))}
        </List>
      </KnowledgeModal>
    </>
  );
}

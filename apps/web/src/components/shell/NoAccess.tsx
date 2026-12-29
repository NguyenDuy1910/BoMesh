"use client";

import { buttonVariants } from "@heroui/react";
import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { LockIcon } from "@/components/ui/icons";
import { Page } from "@/components/ui/Page";
import { shellText } from "@/i18n/messages/shell";
import { useMessages } from "@/lib/i18n";
import { BROWSE_PATH } from "@/lib/navigation";

/** A screen the caller may not open (preview `noAccessPage`, also used for the platform console). Renders no data. */
export function NoAccess() {
  const m = useMessages();
  const t = useMessages(shellText);
  return (
    <Page>
      <EmptyState
        icon={LockIcon}
        title={t.noAccess.title}
        description={t.noAccess.description}
        actions={
          <>
            <Link href={BROWSE_PATH} className={buttonVariants({ variant: "primary" })}>
              {t.browseKnowledge}
            </Link>
            <Link href="/chat" className={buttonVariants({ variant: "tertiary" })}>
              {m.nav.newChat}
            </Link>
          </>
        }
      />
    </Page>
  );
}

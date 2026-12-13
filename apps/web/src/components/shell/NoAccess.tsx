"use client";

import { buttonVariants } from "@heroui/react";
import { Lock } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { Page } from "@/components/ui/Page";
import { shellText } from "@/i18n/messages/shell";
import { useMessages } from "@/lib/i18n";
import { LANDING_PATH } from "@/lib/navigation";

/** A screen the caller may not open (preview `noAccessPage`, also used for the platform console). Renders no data. */
export function NoAccess() {
  const m = useMessages();
  const t = useMessages(shellText);
  return (
    <Page>
      <EmptyState
        icon={Lock}
        title={t.noAccess.title}
        description={t.noAccess.description}
        actions={
          <>
            <Link href={LANDING_PATH} className={buttonVariants({ variant: "primary" })}>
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

"use client";

import { buttonVariants } from "@heroui/react";
import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { SearchIcon } from "@/components/ui/icons";
import { Page } from "@/components/ui/Page";
import { shellText } from "@/i18n/messages/shell";
import { useMessages } from "@/lib/i18n";
import { BROWSE_PATH } from "@/lib/navigation";

/** An address that doesn't exist (preview `P.notFound`). */
export function NotFoundState() {
  const t = useMessages(shellText);
  return (
    <Page>
      <EmptyState
        icon={SearchIcon}
        title={t.notFound.title}
        description={t.notFound.description}
        actions={
          <Link href={BROWSE_PATH} className={buttonVariants({ variant: "primary" })}>
            {t.browseKnowledge}
          </Link>
        }
      />
    </Page>
  );
}

"use client";

import { buttonVariants } from "@heroui/react";
import { Search } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { Page } from "@/components/ui/Page";
import { shellText } from "@/i18n/messages/shell";
import { useMessages } from "@/lib/i18n";
import { LANDING_PATH } from "@/lib/navigation";

/** An address that doesn't exist (preview `P.notFound`). */
export function NotFoundState() {
  const t = useMessages(shellText);
  return (
    <Page>
      <EmptyState
        icon={Search}
        title={t.notFound.title}
        description={t.notFound.description}
        actions={
          <Link href={LANDING_PATH} className={buttonVariants({ variant: "primary" })}>
            {t.browseKnowledge}
          </Link>
        }
      />
    </Page>
  );
}

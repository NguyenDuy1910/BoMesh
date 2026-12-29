"use client";

import { buttonVariants } from "@heroui/react";
import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { ClockIcon, LayersIcon } from "@/components/ui/icons";
import { Page } from "@/components/ui/Page";
import { shellText } from "@/i18n/messages/shell";
import { useMessages } from "@/lib/i18n";
import { BROWSE_PATH } from "@/lib/navigation";
import { useWorkspace, type WorkspaceModule } from "@/lib/workspace";

/** A route whose module this workspace hasn't turned on (preview `moduleOffPage`). */
export function ModuleOff({ module }: { module: WorkspaceModule }) {
  const { workspace, can } = useWorkspace();
  const admin = can("workspaces.updateSettings");
  const m = useMessages();
  const t = useMessages(shellText);
  return (
    <Page>
      <EmptyState
        icon={LayersIcon}
        title={t.moduleOff.title({ name: m.nav[module], workspace: workspace.displayName })}
        description={t.moduleOff.description({ what: t.modules[module], admin })}
        actions={
          <>
            {admin && (
              <Link href="/settings?tab=setup" className={buttonVariants({ variant: "primary" })}>
                {t.moduleOff.openSetup}
              </Link>
            )}
            <Link href={BROWSE_PATH} className={buttonVariants({ variant: "tertiary" })}>
              {t.browseKnowledge}
            </Link>
          </>
        }
      />
    </Page>
  );
}

/** A module held back for a later phase (`lib/modules` LATER_PHASE_MODULES; preview `comingSoonPage`): what it will do. */
export function ComingSoon({ module }: { module: WorkspaceModule }) {
  const m = useMessages();
  const t = useMessages(shellText);
  return (
    <Page>
      <EmptyState
        icon={ClockIcon}
        title={t.comingSoonPage.title({ name: m.nav[module] })}
        description={t.comingSoonPage.description({ what: t.modules[module] })}
        actions={
          <Link href={BROWSE_PATH} className={buttonVariants({ variant: "primary" })}>
            {t.browseKnowledge}
          </Link>
        }
      />
    </Page>
  );
}

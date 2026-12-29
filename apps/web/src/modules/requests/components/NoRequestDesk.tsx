"use client";

import { EmptyState } from "@/components/ui";
import { ClipboardIcon } from "@/components/ui/icons";
import { requestsText } from "@/i18n/messages/requests";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { ButtonLink } from "./parts";

/** No office or team takes requests here: what the page is for, and where to go meanwhile — whoever can set it up, to the
 *  communities; everyone else, to asking. */
export function NoRequestDesk() {
  const t = useMessages(requestsText).create;
  const { can, hasModule } = useWorkspace();
  const setUp = can("workspaces.updateSettings") && hasModule("spaces");
  return (
    <EmptyState
      icon={ClipboardIcon}
      boxed
      title={t.emptyTitle}
      description={setUp ? t.emptyAdminDesc : t.emptyDesc}
      actions={
        <ButtonLink href={setUp ? "/spaces" : "/chat"} variant="primary">
          {setUp ? t.openSpaces : t.newChat}
        </ButtonLink>
      }
    />
  );
}

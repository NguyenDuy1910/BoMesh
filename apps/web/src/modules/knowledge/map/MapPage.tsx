"use client";

import { buttonVariants } from "@heroui/react";
import NextLink from "next/link";
import { useCallback, useState } from "react";

import { IconButton, Page, PageHeader, WorkspaceMark } from "@/components/ui";
import { ImageIcon, PencilIcon } from "@/components/ui/icons";
import { mapText } from "@/i18n/messages/map";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { studioHref } from "@/modules/curation";

import { KnowledgeAtlas, type AtlasStats } from "./KnowledgeAtlas";
import { MapBackgroundDialog } from "./MapBackground";

/**
 * /knowledge/map — Knowledge › Map (preview `features/atlas.js` `P.atlas`, docs/KNOWLEDGE_MAP.md): the workspace's mark and
 * how much the map holds, then one canvas with every document the caller can read, drawn by a lens: a classification scheme's
 * concepts, or the collections and folders the organisation keeps them in. Opened from Browse's header.
 */
export function MapPage() {
  const msg = useMessages();
  const t = useMessages(mapText).page;
  const ws = useWorkspace();
  const [stats, setStats] = useState<AtlasStats | null>(null);
  const onStats = useCallback((s: AtlasStats) => setStats(s), []);
  const [bgOpen, setBgOpen] = useState(false);
  return (
    <Page width="canvas" className="atlas-page">
      <PageHeader
        title={msg.nav.knowledgeMap}
        heading={msg.nav.knowledgeMap}
        lead={<WorkspaceMark name={ws.workspace.displayName ?? ""} logo={ws.workspace.logoUri} size={40} />}
        meta={stats?.documents ? t.readable(stats.documents) : null}
        actions={
          <>
            {ws.can("workspaces.updateSettings") ? <IconButton icon={ImageIcon} tip={t.background} size="sm" onPress={() => setBgOpen(true)} /> : null}
            {ws.can("items.create") ? (
              <NextLink href={studioHref("collections")} className={buttonVariants({ variant: "tertiary", size: "sm" })}>
                <PencilIcon className="i" aria-hidden />
                {t.editStructure}
              </NextLink>
            ) : null}
          </>
        }
      />
      <KnowledgeAtlas onStats={onStats} />
      <MapBackgroundDialog isOpen={bgOpen} onClose={() => setBgOpen(false)} />
    </Page>
  );
}

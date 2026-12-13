"use client";

import { buttonVariants } from "@heroui/react";
import { ImageIcon, Pencil } from "lucide-react";
import NextLink from "next/link";
import { Fragment, useCallback, useState } from "react";

import { IconButton, Page, PageHeader, WorkspaceMark } from "@/components/ui";
import { mapText } from "@/i18n/messages/map";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { studioHref } from "@/modules/curation";

import { ResDot } from "../components/ResourceRow";
import { KnowledgeAtlas, type AtlasStats } from "./KnowledgeAtlas";
import { MapBackgroundDialog } from "./MapBackground";
import { useFreshCount } from "./queries";

/**
 * /knowledge/map — Knowledge › Map (preview `features/atlas.js` `P.atlas`, docs/KNOWLEDGE_MAP.md): the workspace's mark and
 * what the map holds, then one canvas with every document the caller can read, drawn by a lens: a classification scheme's
 * concepts, or the collections and folders the organisation keeps them in. Opened from Browse's header.
 */
export function MapPage() {
  const msg = useMessages();
  const t = useMessages(mapText).page;
  const ws = useWorkspace();
  const [stats, setStats] = useState<AtlasStats | null>(null);
  const onStats = useCallback((s: AtlasStats) => setStats(s), []);
  const [bgOpen, setBgOpen] = useState(false);
  const fresh = useFreshCount({ enabled: !!stats?.documents });
  const meta = stats?.documents
    ? [
        t.readable(stats.documents),
        ...(stats.kind === "concepts"
          ? [plural(stats.tops, "top concept"), ...(stats.unclassified ? [t.notClassified(stats.unclassified)] : [])]
          : [plural(stats.collections, "collection"), plural(stats.levels, "level")]),
        ...(fresh ? [t.updatedRecently(fresh)] : []),
      ]
    : [];
  return (
    <Page width="canvas" className="atlas-page">
      <PageHeader
        title={msg.nav.knowledgeMap}
        heading={msg.nav.knowledgeMap}
        lead={<WorkspaceMark name={ws.workspace.displayName ?? ""} logo={ws.workspace.logoUri} size={40} />}
        meta={meta.map((m, i) => (
          <Fragment key={m}>
            {i ? <ResDot /> : null}
            <span>{m}</span>
          </Fragment>
        ))}
        actions={
          <>
            {ws.can("workspaces.updateSettings") ? <IconButton icon={ImageIcon} tip={t.background} size="sm" onPress={() => setBgOpen(true)} /> : null}
            {ws.can("items.create") ? (
              <NextLink href={studioHref("collections")} className={buttonVariants({ variant: "tertiary", size: "sm" })}>
                <Pencil className="i" aria-hidden />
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

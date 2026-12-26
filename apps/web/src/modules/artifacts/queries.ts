"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { artifactsText } from "@/i18n/messages/artifacts";
import { resourceId } from "@/lib/api/client";
import { textOf, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { listRootCollections, testItemPermissions, type Item } from "@/modules/knowledge/api";

import { getArtifact, getRevision, listArtifactTemplates, listRevisions, type ArtifactTemplate, type ArtifactTemplateKind } from "./api";
import { versionsOf } from "./model";

export const artifactKeys = {
  all: (ws: string) => [ws, "artifacts"] as const,
  one: (ws: string, artifact: string) => [ws, "artifacts", resourceId(artifact)] as const,
  revisions: (ws: string, artifact: string) => [ws, "artifacts", resourceId(artifact), "revisions"] as const,
  revision: (ws: string, artifact: string, n: number) => [ws, "artifacts", resourceId(artifact), "revisions", n] as const,
  publishTargets: (ws: string) => [ws, "artifacts", "publish-targets"] as const,
  templates: (ws: string) => [ws, "artifacts", "templates"] as const,
};

/** Refresh an artifact and its versions after a change. */
export function invalidateArtifact(qc: QueryClient, ws: string, artifact: string) {
  return qc.invalidateQueries({ queryKey: artifactKeys.one(ws, artifact) });
}

/** The artifact; polled while the assistant is writing it (GENERATING). */
export function useArtifact(artifact: string | null | undefined) {
  const { id } = useWorkspace();
  const key = resourceId(artifact);
  return useQuery({
    queryKey: artifactKeys.one(id, key),
    queryFn: () => getArtifact(id, key),
    enabled: !!key,
    refetchInterval: (query) => (query.state.data?.state === "GENERATING" ? 2000 : false),
  });
}

/** The ready-made templates (ArtifactTemplate) as one query: `useArtifactTemplates` reads it; ChatHome fetches it once for `template=`. */
export const templatesQuery = (workspace: string) => ({ queryKey: artifactKeys.templates(workspace), queryFn: () => listArtifactTemplates(workspace), staleTime: Infinity, retry: false }) as const;

/**
 * The templates, one kind or all, in the server's order. Static per deployment: read once for both tabs and the Work
 * page and kept; a failed read is not retried (the tabs work without them, on Auto).
 */
export function useArtifactTemplates(workspace: string, kind?: ArtifactTemplateKind) {
  return useQuery({
    ...templatesQuery(workspace),
    enabled: !!workspace,
    select: (all: ArtifactTemplate[]) => (kind ? all.filter((t) => t.kind === kind) : all),
  });
}

/** The newest versions (one page), oldest first. Re-read whenever the artifact's current revision moves. */
export function useVersions(artifact: string | null | undefined, current: string | undefined) {
  const { id } = useWorkspace();
  const key = resourceId(artifact);
  const query = useQuery({
    queryKey: [...artifactKeys.revisions(id, key), current ?? ""],
    queryFn: () => listRevisions(id, key),
    enabled: !!key,
  });
  const t = useMessages(artifactsText);
  const versions = useMemo(() => versionsOf(query.data ?? [], t), [query.data, t]);
  return { ...query, versions };
}

/**
 * One version with its Structured Document (`structureVersion`). The list
 * carries one only for the current version, so binary documents read other
 * versions here.
 */
export function useRevisionStructure(artifact: string, n: number, { enabled = true }: { enabled?: boolean } = {}) {
  const { id } = useWorkspace();
  return useQuery({
    queryKey: artifactKeys.revision(id, artifact, n),
    queryFn: () => getRevision(id, artifact, n),
    enabled: enabled && n > 0,
    staleTime: 5 * 60_000,
  });
}

export interface PublishTarget {
  item: Item;
  personal: boolean;
}

/** Collections the caller may add documents to (`items.create`), plus "My files". */
export function usePublishTargets({ enabled = true }: { enabled?: boolean } = {}) {
  const { id, member } = useWorkspace();
  return useQuery({
    queryKey: artifactKeys.publishTargets(id),
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<PublishTarget[]> => {
      // The caller's own "My files" only (other people's, which an admin may write to, aren't read nor offered).
      const roots = (await listRootCollections(id, { personalCollection: member?.personalCollection })).filter((base) => base.access !== "LOCKED" && base.state !== "DELETED");
      const allowed = await Promise.all(
        roots.map(async (base) => (await testItemPermissions(id, resourceId(base.name), ["items.create"]).catch((): string[] => [])).includes("items.create")),
      );
      const targets = roots.filter((_, i) => allowed[i]).map((item) => ({ item, personal: item.itemType === "PERSONAL" }));
      const personal = member?.personalCollection;
      if (personal && !targets.some((t) => t.item.name === personal)) {
        targets.push({ item: { name: personal, displayName: textOf().nav.myFiles, itemKind: "COLLECTION", itemType: "PERSONAL", collection: {} }, personal: true });
      }
      return targets.sort((a, b) => Number(a.personal) - Number(b.personal));
    },
  });
}

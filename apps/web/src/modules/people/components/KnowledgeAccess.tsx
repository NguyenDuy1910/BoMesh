"use client";

import { useQueries } from "@tanstack/react-query";

import { List, ListItem, SkeletonRows } from "@/components/ui";
import { peopleText, type PeopleText } from "@/i18n/messages/people";
import { resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useKnowledgeBases } from "@/modules/knowledge/queries";
import { baseColor } from "@/modules/knowledge/bases/model";

import { analyzePolicy, type IamAnalysis } from "../api";
import { accessLabel, topCollectionRole } from "../model";
import { peopleKeys } from "../queries";

/** `via` of a collection every member can open (general access All members): the principal, not display text. */
export const ALL_MEMBERS_VIA = "workspaceMembers";
/** `via` of a collection shared with the principal itself. */
export const DIRECT_VIA = "direct";

/** How access comes, as the interface says it: All members, Shared directly, or the group names. */
export const viaText = (via: string, t: PeopleText) => (via === ALL_MEMBERS_VIA ? t.access.allMembers : via === DIRECT_VIA ? t.access.direct : via);

export interface BaseAccess {
  /** Bare item ID of the collection. */
  id: string;
  name: string;
  /** How access comes: `DIRECT_VIA`, group names or `ALL_MEMBERS_VIA`. */
  via: string;
  role: string;
}

const collectionRoles = (analysis: IamAnalysis | undefined) =>
  new Map((analysis?.results ?? []).filter((r) => r.resource?.includes("/items/")).map((r) => [resourceId(r.resource), topCollectionRole(r.roles)]));

/**
 * Collections a principal can open and why (preview `kbAccess`), from AnalyzeWorkspaceIamPolicy:
 * `everyone` (workspaceMembers) and each group explain shared access; the rest of the user's
 * effective roles count as shared directly. `groups` is the (draft) group list to show.
 */
export function useKnowledgeAccess({ user, groups, currentGroups, groupLabel }: { user?: string; groups: readonly string[]; currentGroups?: readonly string[]; groupLabel: (group: string) => string }) {
  const { id } = useWorkspace();
  const bases = useKnowledgeBases();
  const groupSet = [...new Set([...groups, ...(currentGroups ?? [])])];
  const principals = [...(user ? [`user:${resourceId(user)}`] : []), "workspaceMembers", ...groupSet.map((g) => `group:${resourceId(g)}`)];
  const results = useQueries({
    queries: principals.map((principal) => ({ queryKey: peopleKeys.analysis(id, principal), queryFn: () => analyzePolicy(id, principal), staleTime: 30_000 })),
  });
  const pending = bases.isPending || results.some((r) => r.isPending);
  const failed = bases.isError || results.some((r) => r.isError);
  let data: BaseAccess[] | undefined;
  if (!pending && !failed) {
    const byPrincipal = new Map(principals.map((p, i) => [p, collectionRoles(results[i].data)]));
    const everyone = byPrincipal.get("workspaceMembers")!;
    const direct = user ? byPrincipal.get(`user:${resourceId(user)}`)! : new Map<string, string | null>();
    const explained = new Set<string>();
    for (const [base, role] of everyone) if (role) explained.add(base);
    for (const g of currentGroups ?? []) for (const [base, role] of byPrincipal.get(`group:${resourceId(g)}`) ?? []) if (role) explained.add(base);
    data = (bases.data ?? [])
      .filter((b) => b.itemType !== "PERSONAL")
      .map((b): BaseAccess | null => {
        const baseId = resourceId(b.name);
        const own = direct.get(baseId);
        if (own && !explained.has(baseId)) return { id: baseId, name: b.displayName ?? "", via: DIRECT_VIA, role: own };
        const viaGroups = groups.filter((g) => byPrincipal.get(`group:${resourceId(g)}`)?.get(baseId));
        if (viaGroups.length) return { id: baseId, name: b.displayName ?? "", via: viaGroups.map(groupLabel).join(", "), role: byPrincipal.get(`group:${resourceId(viaGroups[0])}`)!.get(baseId)! };
        const all = everyone.get(baseId);
        if (all) return { id: baseId, name: b.displayName ?? "", via: ALL_MEMBERS_VIA, role: all };
        return null;
      })
      .filter((x): x is BaseAccess => x !== null);
  }
  return { data, isPending: pending, isError: failed };
}

/** Coloured dot leading a collection row (preview `kbDot`); `id` is the collection's item ID. */
export function BaseDot({ id }: { id: string }) {
  return <span className="ppl-dot" style={{ background: baseColor(id) }} aria-hidden />;
}

/** `showVia` explains where access comes from (member drawer); a group's own list omits it. */
export function KnowledgeAccessList({ access, empty, linkTab, showVia = true }: { access: { data?: BaseAccess[]; isPending: boolean; isError: boolean }; empty: string; linkTab?: string; showVia?: boolean }) {
  const t = useMessages(peopleText);
  if (access.isPending) return <SkeletonRows rows={2} />;
  if (access.isError || !access.data) return <p className="t-sm muted">{t.common.knowledgeAccessFailed}</p>;
  if (!access.data.length) return <p className="t-sm muted">{empty}</p>;
  return (
    <List>
      {access.data.map((a) => (
        <ListItem
          key={a.id}
          lead={<BaseDot id={a.id} />}
          title={a.name}
          contentTitle
          description={showVia ? <span translate={a.via === DIRECT_VIA || a.via === ALL_MEMBERS_VIA ? undefined : "no"}>{viaText(a.via, t)}</span> : undefined}
          meta={accessLabel(a.role)}
          href={`/studio/collections/${a.id}${linkTab ? `?tab=${linkTab}` : ""}`}
        />
      ))}
    </List>
  );
}

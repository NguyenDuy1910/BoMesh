"use client";

import { useQuery } from "@tanstack/react-query";
import NextLink from "next/link";

import { BuildingIcon, type IconComponent, LockIcon, UserIcon } from "@/components/ui/icons";
import { KeyValue } from "@/components/ui/KeyValue";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { api, call, resourceId } from "@/lib/api/client";
import { fmtDate } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { accessFolder, type FolderIndex, type Item } from "../bases/model";
import { catalogHref, languageName, type Resource } from "../model";
import { useItem, useItemSpaces, useKnowledgeModel, useMember } from "../queries";
import { DocumentFacts, schemeRows } from "./ConceptsByScheme";
import { useSourceApp, SourceIcon } from "./SourceIcon";
import { TrustChip, useTrust } from "./TrustChip";

/**
 * Who can read the documents of a collection (preview `X.whoCanSee`): from its IAM policy when the caller
 * may read it (owners), else a plain "People with access to …". `personal` = the caller's My files.
 */
export function useWhoCanSeeCollection(collection: { id: string; displayName?: string; personal?: boolean } | null | undefined): { icon: IconComponent; label: string } {
  const { id, workspace } = useWorkspace();
  const t = useMessages(knowledgeText).who;
  const baseId = collection && !collection.personal ? collection.id : "";
  const base = useItem(baseId || null);
  const canRead = base.data?.access === "OWNER";
  const policy = useQuery({
    queryKey: [id, "items", "policy", baseId],
    queryFn: () => call(api.POST("/api/v1/workspaces/{workspace}/items/{item}:getIamPolicy", { params: { path: { workspace: id, item: baseId } }, body: {} })),
    enabled: canRead && !!baseId,
    retry: false,
    staleTime: 60_000,
  });
  if (collection?.personal) return { icon: UserIcon, label: t.onlyYou };
  if (policy.data?.bindings?.some((b) => b.members.includes("workspaceMembers"))) return { icon: BuildingIcon, label: t.allMembers({ workspace: workspace.displayName }) };
  if (policy.data) return { icon: LockIcon, label: t.onlyWithAccess };
  const name = collection?.displayName || base.data?.displayName;
  return { icon: LockIcon, label: name ? t.withAccessTo({ name }) : t.withAccess };
}

/** Who reads what's in a collection or one of its folders (preview `whoCanSee(kb, folder)`): the nearest folder with its own access decides, else the collection. */
export function useWhoCanSeeAt(collection: Item | undefined, index: FolderIndex | undefined, folder: string | null | undefined): { icon: IconComponent; label: string } {
  const t = useMessages(knowledgeText).who;
  const base = useWhoCanSeeCollection(collection ? { id: resourceId(collection.name), displayName: collection.displayName } : null);
  const own = index && folder ? accessFolder(index, folder) : null;
  return own ? { icon: LockIcon, label: t.onlyAdded({ folder: own.displayName ?? "" }) } : base;
}

/** Who can read a document: the audience of its collection. */
export function useWhoCanSee(resource: Resource): { icon: IconComponent; label: string } {
  return useWhoCanSeeCollection(resource.base ? { id: resource.base.id, displayName: resource.base.displayName, personal: resource.isPersonal } : null);
}

export interface ResourceDetailsProps {
  resource: Resource;
}

/** Metadata list (preview `X.res.details`): what it is and what it's filed under (one row per classification scheme), where it
 *  lives and came from, who owns it, who can see it; then its Document facts when it is an issued document. */
export function ResourceDetails({ resource: r }: ResourceDetailsProps) {
  const { hasModule } = useWorkspace();
  const { taxonomy } = useKnowledgeModel();
  const owner = useMember(r.owner);
  const trust = useTrust(r);
  const m = useMessages();
  const verification = m.state.verification;
  const t = useMessages(knowledgeText);
  const who = useWhoCanSee(r);
  const source = useSourceApp(r.source.isUpload ? undefined : r.source.key);
  const creator = useMember(r.source.isUpload ? r.item.creator : null);
  const base = useItem(r.isPersonal ? null : r.base?.id);
  // Managers go to the collection's page in Knowledge Studio; readers browse what it holds.
  const manages = base.data?.access === "OWNER" || base.data?.access === "EDITOR";
  const collectionHref = r.isPersonal ? "/knowledge/library?tab=files" : manages ? `/studio/collections/${r.base?.id}` : catalogHref({ filters: { kb: [r.base?.id ?? ""] } });
  const spaces = useItemSpaces(r.name, { enabled: hasModule("spaces") });
  const linked = (spaces.data ?? []).filter((s) => s.material);
  const TypeIcon = r.typeMeta.icon;
  const WhoIcon = who.icon;
  const version = /\/revisions\/(\d+)$/.exec(r.item.document?.revision ?? "")?.[1] ?? "1";
  const sourcePath = r.source.isUpload
    ? creator.data?.displayName != null ? t.details.uploadedBy({ name: creator.data.displayName }) : t.details.uploadedByMember
    : r.source.path || source.name;

  return (
    <>
      <KeyValue
        pairs={[
        [
          t.details.type,
          <span key="t" className="row gap-6">
            <TypeIcon className="i i-sm muted" aria-hidden />
            {r.typeMeta.label}
          </span>,
        ],
        ...schemeRows(taxonomy, r.assignments),
        hasModule("spaces") && [
          t.details.spaces,
          linked.length ? (
            <span>
              {linked.map((s, i) => (
                <span key={s.space.name}>
                  {i ? ", " : null}
                  <NextLink className="link" href={`/space/${resourceId(s.space.name)}`}>
                    {s.space.displayName}
                  </NextLink>
                </span>
              ))}
            </span>
          ) : (
            <span className="muted">{t.details.notLinked}</span>
          ),
        ],
        [t.common.owner, owner.data?.displayName ?? (r.owner ? "—" : t.common.noOwner)],
        [
          t.common.collection,
          r.base ? (
            <NextLink className="link" href={collectionHref} translate={r.base.personal ? undefined : "no"}>
              {r.isPersonal ? m.nav.myFiles : r.base.displayName || t.common.collection}
            </NextLink>
          ) : (
            "—"
          ),
        ],
        [
          t.details.source,
          <span key="s" className="stack gap-2">
            <span className="row gap-6">
              <SourceIcon source={r.source.isUpload ? undefined : r.source.key} />
              {source.name}
            </span>
            <span className="t-xs muted res-path">{sourcePath}</span>
          </span>,
        ],
        [
          t.details.verification,
          <span key="tr" className="stack gap-2">
            {trust.state === "personal" ? verification.personal.label : <TrustChip resource={r} />}
            <span className="t-xs muted">{trust.note || verification[trust.state].desc}</span>
          </span>,
        ],
        [t.details.version, `v${version} · ${fmtDate(r.updated)}`],
        [t.common.language, languageName(r.language)],
        [
          t.details.whoCanSee,
          <span key="w" className="row-start gap-6">
            <WhoIcon className="i i-sm muted mt-4" aria-hidden />
            {who.label}
          </span>,
        ],
        ]}
      />
      <DocumentFacts item={r.item} />
    </>
  );
}

"use client";

import { AdminHeader } from "@/components/admin";
import { Button, Card } from "@heroui/react";
import NextLink from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { ClearFilters } from "@/components/ui/ClearFilters";
import { EmptyState } from "@/components/ui/EmptyState";
import { FilterButton } from "@/components/ui/FilterButton";
import { Gate } from "@/components/ui/Gate";
import { BookIcon, FilesIcon, PlusIcon, UserPlusIcon } from "@/components/ui/icons";
import { NoMatches } from "@/components/ui/NoMatches";
import { PageHeader } from "@/components/ui/PageHeader";
import { PreviewChip } from "@/components/ui/PreviewChip";
import { SearchInput } from "@/components/ui/SearchInput";
import { SkeletonCards } from "@/components/ui/SkeletonCards";
import { StatusChip } from "@/components/ui/StatusChip";
import { Tip } from "@/components/ui/Tip";
import { collectionsText } from "@/i18n/messages/collections";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { updatedLabel } from "../../components/ResourceRow";
import { SortMenu } from "../../library/components/parts";
import { fold } from "../../model";
import { accessInfo, collectionHref, generalAccessOf, type AccessKey, type Item, type Policy } from "../model";
import { useBasePolicies, useFolderCount, useManagedCollections, usePendingRequestCounts } from "../queries";
import { BaseMark } from "./BaseMark";
import { CreateCollectionDialog } from "./CreateCollectionDialog";
import { AccessChip } from "./parts";

type SortKey = keyof (typeof collectionsText)["vi"]["list"]["sorts"];

function sortCollections(rows: Item[], by: SortKey) {
  const cmp: Record<SortKey, (a: Item, b: Item) => number> = {
    updated: (a, b) => (b.updateTime ?? "").localeCompare(a.updateTime ?? ""),
    name: (a, b) => (a.displayName ?? "").localeCompare(b.displayName ?? ""),
    docs: (a, b) => (b.collection?.documentCount ?? 0) - (a.collection?.documentCount ?? 0),
  };
  return [...rows].sort(cmp[by]);
}

/**
 * Knowledge Studio → Collections (preview `X.kb.tab`): the governed homes the caller owns or edits. No intro
 * paragraph; search, access filter and sort only once there are enough collections to need them.
 * `?new=1` / `?create=1` opens New collection; `?access=workspace|restricted|private` starts with that access filter.
 */
export function CollectionsSection() {
  const { can, workspace } = useWorkspace();
  const m = useMessages();
  const t = useMessages(collectionsText).list;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const collections = useManagedCollections();
  const policies = useBasePolicies(collections.data ?? []);
  // Owners decide their collections' requests here unless they manage People (then they decide them there).
  const decidesHere = !can("members.create");
  const pending = usePendingRequestCounts(decidesHere ? (collections.data ?? []) : []);
  const [q, setQ] = useState("");
  const [access, setAccess] = useState(() => {
    const asked = search.get("access") ?? "";
    return (["workspace", "restricted", "private"] as const).some((k) => k === asked) ? asked : "";
  });
  const [sort, setSort] = useState<SortKey>("updated");
  const [creating, setCreating] = useState(false);
  const canCreate = can("items.create");

  const asked = search.get("new") === "1" || search.get("create") === "1";
  useEffect(() => {
    if (!asked) return;
    if (canCreate) setCreating(true);
    const next = new URLSearchParams(search.toString());
    next.delete("new");
    next.delete("create");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [asked, canCreate, search, pathname, router]);

  const all = collections.data ?? [];
  const rows = useMemo(() => {
    const words = fold(q.trim()).split(/\s+/).filter(Boolean);
    const filtered = all.filter((b) => {
      const text = fold(`${b.displayName ?? ""} ${b.collection?.description ?? ""}`);
      if (!words.every((w) => text.includes(w))) return false;
      return !access || generalAccessOf(b, policies.get(b.name ?? "")) === access;
    });
    return sortCollections(filtered, sort);
  }, [all, policies, q, access, sort]);

  const create = canCreate ? (
    <Button variant="primary" onPress={() => setCreating(true)}>
      <PlusIcon className="i" aria-hidden />
      {t.create}
    </Button>
  ) : null;

  const empty = (
    <EmptyState
      icon={BookIcon}
      boxed
      title={t.emptyTitle}
      description={t.emptyDescription}
      actions={
        canCreate ? (
          <Button variant="primary" onPress={() => setCreating(true)}>
            <PlusIcon className="i" aria-hidden />
            {t.create}
          </Button>
        ) : null
      }
    />
  );

  const tools = all.length >= 7 || !!(q || access);
  const accessOptions = (["workspace", "restricted", "private"] as const).map((value) => ({ value, label: accessInfo(value, workspace).label }));

  return (
    <>
      <AdminHeader title={m.nav.collections} chips={workspace.demo ? <PreviewChip label={t.sampleData} tooltip={t.sampleDataTip} /> : null} actions={create} />
      <Gate query={collections} skeleton={<SkeletonCards cards={6} columns="cols-3" />} isEmpty={(data) => !data.length} empty={empty}>
        {tools ? (
          <div className="toolbar">
            <SearchInput value={q} onChange={setQ} placeholder={t.search} label={t.search} />
            <FilterButton label={t.access} options={accessOptions} value={access} onChange={setAccess} />
            <ClearFilters isActive={!!access} onClear={() => setAccess("")} />
            <div className="toolbar__end">
              <SortMenu value={sort} options={t.sorts} onChange={setSort} />
            </div>
          </div>
        ) : null}
        {rows.length ? (
          <div className="grid cols-3">
            {rows.map((b) => (
              <CollectionCard key={b.name} collection={b} policy={policies.get(b.name ?? "")} requests={decidesHere ? (pending.get(b.name ?? "") ?? 0) : 0} />
            ))}
          </div>
        ) : (
          <NoMatches
            what={t.noMatches}
            onClear={() => {
              setQ("");
              setAccess("");
            }}
          />
        )}
      </Gate>
      <CreateCollectionDialog isOpen={creating} onClose={() => setCreating(false)} />
    </>
  );
}

/** Preview `kbCard(kb)`: what a collection holds and, for owners who decide there, the access requests waiting on them. */
function CollectionCard({ collection, policy, requests }: { collection: Item; policy?: Policy; requests: number }) {
  const access: AccessKey | null = generalAccessOf(collection, policy);
  const linked = collection.collection?.shortcutCount ?? 0;
  const folders = useFolderCount(collection.name);
  const t = useMessages(collectionsText).list;
  return (
    <Card<"a"> className="card--action kb-card" render={(props) => <NextLink {...props} href={collectionHref(collection.name)} />}>
      <div className="kb-card__top">
        <BaseMark base={collection} size={36} />
        <span className="kb-card__chips">
          <AccessChip access={access} />
        </span>
      </div>
      <div className="stack gap-2">
        <div className="kb-card__name truncate" translate="no" title={collection.displayName}>
          {collection.displayName}
        </div>
        {collection.collection?.description ? (
          <div className="kb-card__desc truncate" translate="no" title={collection.collection.description}>
            {collection.collection.description}
          </div>
        ) : (
          <div className="kb-card__desc">{t.noDescription}</div>
        )}
      </div>
      <div className="kb-card__foot">
        <span className="row gap-4">
          <FilesIcon className="i i-sm" aria-hidden />
          {plural(collection.collection?.documentCount ?? 0, "document")}
          {folders ? <span className="muted">{` · ${plural(folders, "folder")}`}</span> : null}
          {linked ? (
            <Tip content={t.linkedTip}>
              <span className="muted">{` · ${t.linked(linked)}`}</span>
            </Tip>
          ) : null}
        </span>
        {requests ? (
          <StatusChip label={plural(requests, "access request")} tone="warning" icon={UserPlusIcon} size="sm" />
        ) : (
          <span className="truncate">{updatedLabel(collection.updateTime)}</span>
        )}
      </div>
    </Card>
  );
}

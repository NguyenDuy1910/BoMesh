"use client";

import { Button } from "@heroui/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { AdminHeader } from "@/components/admin";
import { EmptyState, ErrorState, SectionTabs, SkeletonRows } from "@/components/ui";
import { ArrowLeftIcon, LayersIcon, LockIcon } from "@/components/ui/icons";
import { taxonomyText } from "@/i18n/messages/taxonomy";
import { useMessages } from "@/lib/i18n";
import { useTaxonomy } from "@/modules/knowledge/queries";
import { classSchemes, isClassification, resourceKey, schemeByName, schemeLabel } from "@/modules/knowledge/taxonomy";

import { taxonomyHref } from "../model";
import { useClassificationSuggestions } from "../queries";
import { DemoChip } from "./parts";
import { Conflicts } from "./taxonomy/Conflicts";
import { useTaxonomyAccess } from "./taxonomy/parts";
import { SchemeView } from "./taxonomy/SchemeView";
import { Suggestions } from "./taxonomy/Suggestions";

/**
 * Knowledge Studio → Classification (`/studio?tab=taxonomy`, preview `features/masterdata.js`): the workspace's concept
 * schemes (`KNOWLEDGE_STUDIO.md` "Classification"). One tab per classification scheme (`?view=` = its ID; `?node=` = a concept) and
 * Suggestions — the only tab with a count. Authority lists (org units, programs) are no tabs: they open from a scheme's ⋯ →
 * Reference lists, with a way back. `?conflicts=1` shows a scheme's duplicate labels. People without edit rights see
 * every view read-only; Suggestions' decisions need `conceptProposals.decide`.
 */
export function TaxonomySection() {
  const m = useMessages();
  const tx = useMessages(taxonomyText);
  const access = useTaxonomyAccess();
  const taxonomy = useTaxonomy("all");
  const t = taxonomy.data;
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const suggestions = useClassificationSuggestions();
  const schemes = classSchemes(t);
  const raw = params.get("view") ?? "";
  const picked = raw === "suggestions" ? undefined : schemeByName(t, raw);
  const view = raw === "suggestions" ? "suggestions" : picked ? resourceKey(picked.name) : resourceKey(schemes[0]?.name) || "suggestions";
  const scheme = view === "suggestions" ? undefined : (picked ?? schemes[0]);
  const node = params.get("node") ?? "";

  const select = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("tab", "taxonomy");
    next.set("view", view);
    next.delete("conflicts");
    if (id) next.set("node", id);
    else next.delete("node");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const tabs =
    schemes.length && (!scheme || isClassification(scheme)) ? (
      <SectionTabs
        items={[
          ...schemes.map((s) => ({ id: resourceKey(s.name), label: schemeLabel(s), href: taxonomyHref(resourceKey(s.name)) })),
          { id: "suggestions", label: m.studio.taxonomyViews.suggestions, href: taxonomyHref("suggestions"), count: suggestions.count || null },
        ]}
        active={view}
        label={tx.section.tabs}
      />
    ) : null;
  const header = (
    <AdminHeader title={m.nav.taxonomy} chips={<DemoChip />}>
      {tabs}
    </AdminHeader>
  );

  if (!access.scheme && !access.decide && !access.update) {
    return (
      <>
        {header}
        <EmptyState icon={LockIcon} title={tx.section.adminsOnly} boxed />
      </>
    );
  }
  if (taxonomy.isPending) {
    return (
      <>
        {header}
        <SkeletonRows rows={6} />
      </>
    );
  }
  if (taxonomy.isError) {
    return (
      <>
        {header}
        <ErrorState title={tx.section.loadFailed} error={taxonomy.error} onRetry={() => void taxonomy.refetch()} />
      </>
    );
  }
  if (!schemes.length) {
    return (
      <>
        {header}
        <EmptyState icon={LayersIcon} title={tx.section.noSchemes} description={tx.section.noSchemesDesc} boxed />
      </>
    );
  }

  if (!scheme) {
    return (
      <>
        {header}
        {suggestions.data ? (
          <Suggestions taxonomy={t} access={access} data={suggestions.data} />
        ) : suggestions.isError ? (
          <ErrorState title={tx.section.suggestionsFailed} error={suggestions.error} onRetry={suggestions.refetch} />
        ) : (
          <SkeletonRows rows={6} />
        )}
      </>
    );
  }

  const body =
    params.get("conflicts") && isClassification(scheme) ? (
      <Conflicts taxonomy={t} scheme={scheme} access={access} />
    ) : (
      <SchemeView key={scheme.name} taxonomy={t} scheme={scheme} access={access} node={node} onSelect={select} />
    );
  return (
    <>
      {header}
      {isClassification(scheme) ? null : (
        <div className="tx-ref">
          <Button variant="ghost" size="sm" onPress={() => router.push(taxonomyHref())}>
            <ArrowLeftIcon className="i" aria-hidden />
            {m.nav.backTo({ name: m.nav.taxonomy })}
          </Button>
        </div>
      )}
      {body}
    </>
  );
}

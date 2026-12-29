"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { useStudioAccess } from "@/components/shell/badges";
import { NoAccess } from "@/components/shell/NoAccess";
import { AdminHeader } from "@/components/admin";
import { Page, SkeletonRows } from "@/components/ui";
import { useMessages } from "@/lib/i18n";
import { studioAddress, studioLanding, studioSections } from "@/lib/navigation";
import { useSourcesNeedAttention } from "@/modules/ingestion";

import { decisionCount } from "../model";
import { useDocCounts } from "../queries";
import { AckHost } from "./Assessment";

/** What the page shows while it decides where to land, and while a section's code arrives. */
function SectionPending() {
  const m = useMessages();
  return (
    <>
      <AdminHeader title={m.nav.studio} />
      <SkeletonRows rows={6} />
    </>
  );
}

/* One chunk per section: the page shows one at a time, so opening Studio loads that one, not all four. */
const SECTIONS = {
  documents: () => import("./DocumentsSection").then((mod) => mod.DocumentsSection),
  collections: () => import("@/modules/knowledge/bases/components/CollectionsSection").then((mod) => mod.CollectionsSection),
  taxonomy: () => import("./TaxonomySection").then((mod) => mod.TaxonomySection),
  sources: () => import("@/modules/ingestion/components/SourcesSection").then((mod) => mod.SourcesSection),
};
const DocumentsSection = dynamic(() => SECTIONS.documents(), { ssr: false, loading: SectionPending });
const CollectionsSection = dynamic(() => SECTIONS.collections(), { ssr: false, loading: SectionPending });
const TaxonomySection = dynamic(() => SECTIONS.taxonomy(), { ssr: false, loading: SectionPending });
const SourcesSection = dynamic(() => SECTIONS.sources(), { ssr: false, loading: SectionPending });
/** How long after the page is up the sections not shown are fetched. */
const WARM_AFTER_MS = 1500;

/**
 * Knowledge Studio (`/studio`, preview `P.studio`): the one place knowledge is run, in four sections — Documents ·
 * Collections · Classification · Sources. They are sidebar sub-rows (no tab bar); `?tab=` picks one and each section draws its
 * own header (title = section name and its one action). Without a `?tab=` the page opens on what needs the caller:
 * Documents when decisions wait, else Sources when something is broken, else the first section they may use. Old
 * addresses (`studioAddress`) are replaced with the current one.
 */
export function StudioPage() {
  const access = useStudioAccess();
  const sections = studioSections(access);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const counts = useDocCounts();
  const broken = useSourcesNeedAttention();

  const legacy = studioAddress(Object.fromEntries(params));
  const next = legacy ? new URLSearchParams(legacy).toString() : "";
  useEffect(() => {
    if (next) router.replace(`${pathname}?${next}`, { scroll: false });
  }, [next, pathname, router]);

  // The other sections' code follows a moment after the page is up, so switching sections stays instant.
  const usable = sections.map((s) => s.id).join(" ");
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const id of usable.split(" ")) void SECTIONS[id as keyof typeof SECTIONS]?.();
    }, WARM_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [usable]);

  const raw = params.get("tab") ?? "";
  const explicit = sections.some((s) => s.id === raw);
  const has = (id: string) => sections.some((s) => s.id === id);
  const landingPending = access.pending || (has("documents") && counts.isPending);
  const tab = explicit ? raw : studioLanding(sections, { documents: counts.data ? decisionCount(counts.data) : 0, sources: broken ? 1 : 0 });

  // Still pending: the same page frame (width, header) as the loaded page, so the top row never moves when it lands.
  if (!sections.length)
    return access.pending ? (
      <Page width="admin" className="page--studio cur">
        <SectionPending />
      </Page>
    ) : (
      <NoAccess />
    );

  return (
    <Page width="admin" className="page--studio cur">
      {next || (!explicit && landingPending) ? (
        <SectionPending />
      ) : tab === "documents" ? (
        <DocumentsSection />
      ) : tab === "collections" ? (
        <CollectionsSection />
      ) : tab === "taxonomy" ? (
        <TaxonomySection />
      ) : (
        <SourcesSection />
      )}
      <AckHost />
    </Page>
  );
}

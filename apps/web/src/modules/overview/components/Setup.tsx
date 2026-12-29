"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { ListIcon, TagIcon } from "@/components/ui/icons";
import { overviewText } from "@/i18n/messages/overview";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { LinkButton } from "@/modules/curation/components/parts";
import { taxonomyHref } from "@/modules/curation/model";
import { AddSourceButton } from "@/modules/ingestion";
import { useTaxonomy } from "@/modules/knowledge/queries";
import { classSchemes, conceptsOf, resourceKey, schemeOfConcept } from "@/modules/knowledge/taxonomy";

import type { WorkspaceOverview } from "../api";
import { useSources } from "../queries";
import type { Attn } from "./Attention";

export interface SetupStep {
  id: "collections" | "taxonomy" | "sources" | "sync";
  done: boolean;
  title: string;
  desc: string;
  cta: ReactNode;
  /** Where the step is done, for its Needs attention row. */
  href: string;
  /** The Needs attention row while this step is next, when what's actually missing is narrower than the step. */
  next?: Omit<Attn, "id" | "tone">;
}

/**
 * The first-time order (preview `setupSteps()` in curation.js): one step per Studio setup section, then the first sync.
 * `steps` is undefined until every input has loaded, or when the caller isn't a workspace admin.
 */
export function useSetupSteps(overview: WorkspaceOverview | undefined): SetupStep[] | undefined {
  const { can } = useWorkspace();
  const t = useMessages(overviewText).setup;
  const admin = can("workspaces.updateSettings") && can("conceptSchemes.update") && can("sources.create");
  const sources = useSources();
  const taxonomy = useTaxonomy("classification");
  if (!admin || !overview || !sources.data || taxonomy.isPending) return undefined;
  const collections = (overview.kpis?.find((k) => k.key === "rootCollections")?.value ?? 0) > 0;
  const schemes = classSchemes(taxonomy.data);
  // Concepts of the classification schemes with no definition yet: the assistant classifies by what a concept means.
  const bare = schemes.flatMap((s) => conceptsOf(taxonomy.data, s.name ?? "")).filter((c) => !c.definition?.trim());
  const classified = schemes.length > 0 && schemes.every((s) => Boolean(s.publishedVersion)) && !bare.length;
  const synced = sources.data.some((s) => Boolean(s.lastSync?.endTime) || s.lastSync?.state === "SUCCEEDED");
  const firstBare = bare[0]?.name ?? "";
  return [
    {
      id: "collections",
      href: "/studio?tab=collections&new=1",
      done: collections,
      title: t.collections.title,
      desc: t.collections.desc,
      cta: (
        <LinkButton href="/studio?tab=collections&new=1" variant="secondary">
          {t.collections.cta}
        </LinkButton>
      ),
    },
    {
      id: "taxonomy",
      href: taxonomyHref(),
      done: classified,
      title: t.taxonomy.title,
      desc: t.taxonomy.desc,
      cta: (
        <LinkButton href={taxonomyHref()} variant="secondary">
          {t.taxonomy.cta}
        </LinkButton>
      ),
      // Named by what's actually missing (preview `X.setupNext`): concepts without a definition can't be told apart.
      next: bare.length
        ? {
            icon: TagIcon,
            title: t.taxonomy.bare(bare.length),
            desc: t.taxonomy.bareDesc,
            href: taxonomyHref(resourceKey(schemeOfConcept(firstBare)), { node: resourceKey(firstBare) }),
          }
        : undefined,
    },
    {
      id: "sources",
      href: "/studio?tab=sources",
      done: sources.data.length > 0,
      title: t.sources.title,
      desc: t.sources.desc,
      cta: <AddSourceButton variant="secondary" size="sm" />,
    },
    {
      id: "sync",
      href: "/studio?tab=sources",
      done: synced,
      title: t.sync.title,
      desc: t.sync.desc,
      cta: (
        <LinkButton href="/studio?tab=sources" variant="secondary">
          {t.sync.cta}
        </LinkButton>
      ),
    },
  ];
}

/** Nothing set up yet: the full checklist is the page (preview `X.setupGuide`). */
export const isFreshWorkspace = (steps: SetupStep[] | undefined) => Boolean(steps && steps.every((s) => !s.done));

/** The next unfinished step as one Needs attention row once anything is done (preview `X.setupNext`). */
export function setupNext(steps: SetupStep[] | undefined): Attn | null {
  if (!steps) return null;
  const left = steps.filter((s) => !s.done);
  if (!left.length || left.length === steps.length) return null;
  const s = left[0];
  return { id: "setup", tone: "accent", icon: ListIcon, title: s.title, desc: s.desc, href: s.href, ...s.next };
}

/** The setup checklist (preview `X.setupGuide`): numbered steps, the next one carries its action. */
export function SetupGuide({ steps }: { steps: SetupStep[] }) {
  const t = useMessages(overviewText).setup;
  const next = steps.find((s) => !s.done);
  return (
    <section className="setup card" aria-label={t.heading}>
      <div className="setup__head">
        <h2 className="setup__heading grow">{t.heading}</h2>
      </div>
      <ol className="setup__steps">
        {steps.map((s, i) => (
          <li key={s.id} className={clsx("setup__step", s === next && "is-next")}>
            <span className="setup__num" aria-hidden>
              {i + 1}
            </span>
            <div className="grow">
              <div className="setup__title">{s.title}</div>
              <p className="setup__desc">{s.desc}</p>
            </div>
            {s === next ? s.cta : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

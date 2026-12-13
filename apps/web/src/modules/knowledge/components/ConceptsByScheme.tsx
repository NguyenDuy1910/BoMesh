"use client";

import NextLink from "next/link";
import type { ReactNode } from "react";

import { KeyValue, type KeyValuePair } from "@/components/ui/KeyValue";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { resourceId } from "@/lib/api/client";
import { fmtDate } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";

import type { DocumentConcept, Item } from "../api";
import { conceptHref } from "../model";
import { useItemsByName, useKnowledgeModel, useTaxonomy } from "../queries";
import { applicabilityText, assignmentsByScheme, conceptLabel, schemeLabel, schemeOfConcept, type Taxonomy } from "../taxonomy";
import { ConceptTag } from "./ConceptTag";

export interface SchemeRowsOptions {
  /** Plain tags, and schemes with nothing to show left out (unless the classifier left them unclassified). */
  compact?: boolean;
  /** Scheme names the classifier left unclassified: “Not classified” instead of “—”. */
  uncertain?: readonly string[];
  /** Shown beside an empty scheme's marker (e.g. Add for editors). */
  add?: ReactNode;
}

/**
 * One row per classification scheme, in tab order (preview `X.res.schemeRows`): [scheme name, its concepts]. Accepted ones
 * link to Browse; the classifier's suggestions are marked “Awaiting review”; an empty scheme says “—” (“Not classified” when the
 * classifier left it in its pool). `compact` leaves out schemes with nothing to show and draws plain tags.
 */
export function schemeRows(taxonomy: Taxonomy, assignments: readonly DocumentConcept[] | undefined, { compact = false, uncertain = [], add }: SchemeRowsOptions = {}): KeyValuePair[] {
  return assignmentsByScheme(taxonomy, assignments).flatMap(({ scheme, items }): KeyValuePair[] => {
    const label = (
      <span translate="no" key="l">
        {schemeLabel(scheme)}
      </span>
    );
    if (items.length)
      return [
        [
          label,
          <span key="v" className="res-concepts">
            {items.map((a) => {
              const suggested = a.state === "SUGGESTED";
              return <ConceptTag key={a.concept} taxonomy={taxonomy} concept={a.concept!} href={compact || suggested ? undefined : conceptHref(taxonomy, a.concept!)} suggested={suggested} />;
            })}
          </span>,
        ],
      ];
    const unsure = uncertain.includes(scheme.name ?? "");
    if (compact && !unsure) return [];
    return [
      [
        label,
        <span key="v" className="row gap-8">
          <span className="muted">{unsure ? textOf(knowledgeText).concepts.notClassified : "—"}</span>
          {add}
        </span>,
      ],
    ];
  });
}

/** A document's concepts grouped by classification scheme (Studio's document drawer, review); nothing when there is nothing to show. */
export function ConceptsByScheme({ assignments, ...options }: { assignments: readonly DocumentConcept[] | undefined } & SchemeRowsOptions) {
  const taxonomy = useTaxonomy("classification").data;
  const rows = schemeRows(taxonomy, assignments, options);
  return rows.length ? <KeyValue pairs={rows} /> : null;
}

/** A form date (`YYYY-MM-DD`) as the local day. */
const localDay = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : s;
};

/**
 * Document facts (preview `X.res.issuance`): an issued document's number, issue and effective dates, issuing unit,
 * who it applies to and what it replaces. Empty rows are left out; nothing when there are none. Replaced documents the
 * viewer can't open aren't named. The issuer and applicability are authority concepts: it reads only their schemes.
 */
export function DocumentFacts({ item }: { item: Item }) {
  const { toResource } = useKnowledgeModel();
  const t = useMessages(knowledgeText).facts;
  const iss = item.document?.issuance;
  const app = item.document?.applicability;
  const authority = [iss?.issuer, ...(app?.units ?? []), ...(app?.programs ?? [])].map((n) => (n ? schemeOfConcept(n) : undefined));
  const taxonomy = useTaxonomy({ schemes: authority }).data;
  const replaced = useItemsByName(iss?.supersedes ?? [], { view: "BASIC", enabled: !!iss?.supersedes?.length });
  const who = applicabilityText(taxonomy, app);
  const sups = (iss?.supersedes ?? []).flatMap((n) => {
    const doc = replaced.items.get(n);
    return doc && doc.state !== "DELETED" ? [doc] : [];
  });
  const rows: (KeyValuePair | false | undefined)[] = [
    iss?.number ? [t.number, <span key="n" translate="no">{iss.number}</span>] : false,
    iss?.issueDate ? [t.issued, fmtDate(localDay(iss.issueDate))] : false,
    iss?.effectiveDate ? [t.effective, fmtDate(localDay(iss.effectiveDate))] : false,
    iss?.issuer && taxonomy.byName.has(iss.issuer) ? [t.issuer, <span key="i" translate="no">{conceptLabel(taxonomy, iss.issuer)}</span>] : false,
    who ? [t.appliesTo, app?.level === "INSTITUTION" ? who : <span key="w" translate="no">{who}</span>] : false,
    sups.length > 0 && [
      t.supersedes,
      <span key="s" className="stack gap-2">
        {sups.map((d) => (
          <NextLink key={d.name} className="link" href={`/doc/${resourceId(d.name)}`} translate="no">
            {toResource(d).title}
          </NextLink>
        ))}
      </span>,
    ],
  ];
  if (!rows.some(Boolean)) return null;
  return (
    <section className="res-facts" aria-label={t.title}>
      <h4 className="res-facts__title">{t.title}</h4>
      <KeyValue pairs={rows} />
    </section>
  );
}

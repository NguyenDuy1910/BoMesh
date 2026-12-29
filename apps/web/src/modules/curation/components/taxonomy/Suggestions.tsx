"use client";

import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { EmptyState, ErrorState, FileIcon, IconButton, ItemIcon, Section, Segmented, SkeletonRows } from "@/components/ui";
import {
  ArrowRightIcon,
  BotIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  EyeOffIcon,
  LayersIcon,
  LibraryIcon,
  LightbulbIcon,
  PencilIcon,
  PlusIcon,
  UserIcon,
  XIcon,
} from "@/components/ui/icons";
import { taxonomyText } from "@/i18n/messages/taxonomy";
import { resourceId } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { listItems, type Item } from "@/modules/knowledge/api";
import { ConceptTag } from "@/modules/knowledge/components/ConceptTag";
import { useItemsByName, useKnowledgeModel } from "@/modules/knowledge/queries";
import {
  assignableConcepts,
  classSchemes,
  conceptLabel,
  conceptPathText,
  conceptState,
  resourceKey,
  schemeByName,
  schemeLabel,
  schemeOfConcept,
  type Taxonomy,
} from "@/modules/knowledge/taxonomy";

import { holdDecision, useHeldDecisions } from "../../decisions";
import { aipString, suggestedFilter } from "../../docFilter";
import { newNotation, schemeNotations, type SuggestedGroup } from "../../governance";
import { taxonomyHref } from "../../model";
import { curationKeys, suggestedKey, useCounts, useInvalidateCuration, useInvalidateTaxonomy, type ClassificationSuggestions } from "../../queries";
import { acceptProposal, confirmAssignments, rejectAssignments, rejectProposal, type ConceptProposal } from "../../taxonomyApi";
import { PlainSelect } from "../parts";
import { ActionsMenu, useApplyConcept } from "../shared";
import { ConceptDraftDialog } from "./ConceptDialogs";
import { DOT, Sample, type TaxonomyAccess } from "./parts";

/** Documents a card lists when opened (preview: the pool shows 20, then “+n more”). */
const OPEN_PAGE = 20;

const ORIGIN_ICON = {
  CLUSTER: LayersIcon,
  CORRECTION: PencilIcon,
  MEMBER: UserIcon,
  SOURCE: LibraryIcon,
} as const;

/** A held per-document decision on a card's concept. */
const docKey = (item: string, concept: string) => `${item}#${concept}`;

/**
 * Classification › Suggestions (preview `suggestionsView`), filtered by scheme: (1) labels awaiting review — the classifier's
 * suggestions grouped by concept (Accept all, View: accept or reject one by one, Reject all) and each scheme's Not
 * classified pool (file a document under a concept); (2) new concept proposals (accepting adds a draft to the tree); (3)
 * labels learned from reviewers' edits. Every decision has Undo; people who can't decide see it read-only.
 */
export function Suggestions({ taxonomy: t, access, data }: { taxonomy: Taxonomy; access: TaxonomyAccess; data: ClassificationSuggestions }) {
  const m = useMessages();
  const tx = useMessages(taxonomyText);
  const [scheme, setScheme] = useState("");
  const [done, setDone] = useState<Record<string, string>>({});
  const schemes = classSchemes(t);
  const sid = scheme && schemeByName(t, scheme) ? (schemeByName(t, scheme)?.name ?? "") : "";
  const all = !sid;
  const groups = data.groups.filter((g) => all || g.scheme === sid);
  const pools = data.pools.filter((p) => all || p.scheme.name === sid);
  const props = data.proposals.filter((p) => all || p.scheme === sid);
  const concepts = props.filter((p) => p.kind === "NEW_CONCEPT");
  const labels = props.filter((p) => p.kind === "LABEL" && t.byName.has(p.targetConcept ?? ""));
  const drafts = Object.entries(done).filter(([, c]) => conceptState(t.byName.get(c)) === "DRAFT" && (all || schemeOfConcept(c) === sid));
  const note = (s: string | undefined) =>
    all ? (
      <span className="muted" translate="no">
        {schemeLabel(schemeByName(t, s))}
      </span>
    ) : null;

  return (
    <div className="tx-sug">
      {schemes.length > 1 ? (
        <div className="tx-sug__filter">
          <Segmented
            label={m.studio.taxonomyViews.label}
            value={scheme}
            onChange={setScheme}
            options={[{ value: "", label: m.common.all }, ...schemes.map((s) => ({ value: resourceKey(s.name), label: schemeLabel(s) }))]}
          />
        </div>
      ) : null}
      <Section title={tx.suggestions.awaiting} description={tx.suggestions.awaitingDesc}>
        {groups.length || pools.length ? (
          <ul className="tx-cards">
            {groups.map((g) => (
              <GroupCard key={g.concept} taxonomy={t} group={g} scope={data.scope} access={access} note={note(g.scheme)} />
            ))}
            {pools.map((p) => (
              <PoolCard key={p.scheme.name} taxonomy={t} scheme={p.scheme.name ?? ""} filter={p.filter} n={p.n} access={access} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={CheckCircleIcon} tone="success" title={tx.suggestions.awaitingNone} description={tx.suggestions.awaitingNoneDesc} compact />
        )}
      </Section>
      <Section title={tx.suggestions.proposals} description={tx.suggestions.proposalsDesc}>
        {concepts.length || drafts.length ? (
          <ul className="tx-cards">
            {drafts.map(([p, c]) => (
              <li key={p} className="tx-card tx-card--done">
                <div className="tx-card__head">
                  <CheckCircleIcon className="i i-sm tx-card__ok" aria-hidden />
                  <div className="tx-card__main">
                    <div className="tx-card__title">
                      <span className="medium" translate="no">
                        {conceptLabel(t, c)}
                      </span>
                      <span>{tx.suggestions.nowDraft}</span>
                      {note(schemeOfConcept(c))}
                    </div>
                  </div>
                  <div className="tx-card__acts">
                    <OpenDraft concept={c} />
                  </div>
                </div>
              </li>
            ))}
            {concepts.map((p) => (
              <ProposalCard key={p.name} taxonomy={t} proposal={p} access={access} note={note(p.scheme)} onAccepted={(c) => setDone((d) => ({ ...d, [p.name ?? ""]: c }))} />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={LightbulbIcon}
            title={tx.suggestions.proposalsNone}
            description={tx.suggestions.proposalsNoneDesc}
            compact
          />
        )}
      </Section>
      <Section title={tx.suggestions.learned} description={tx.suggestions.learnedDesc}>
        {labels.length ? (
          <ul className="tx-cards">
            {labels.map((p) => (
              <LabelCard key={p.name} taxonomy={t} proposal={p} access={access} note={note(p.scheme)} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={BotIcon} title={tx.suggestions.learnedNone} description={tx.suggestions.learnedNoneDesc} compact />
        )}
      </Section>
    </div>
  );
}

function OpenDraft({ concept }: { concept: string }) {
  const tx = useMessages(taxonomyText);
  const router = useRouter();
  return (
    <Button variant="ghost" size="sm" onPress={() => router.push(taxonomyHref(resourceKey(schemeOfConcept(concept)), { node: resourceKey(concept) }))}>
      {tx.suggestions.openDraft}
      <ArrowRightIcon className="i" aria-hidden />
    </Button>
  );
}

function Decides() {
  const tx = useMessages(taxonomyText);
  return <span className="t-xs muted">{tx.suggestions.adminDecides}</span>;
}

/** A card's documents: a sample of three, or a page when opened. */
function useCardDocs(filter: string, open: boolean) {
  const { id: ws } = useWorkspace();
  return useQuery({
    queryKey: [...curationKeys.suggested(ws), "docs", filter, open],
    queryFn: () => listItems(ws, { filter, orderBy: "updateTime desc", pageSize: open ? OPEN_PAGE : 3, view: "FULL" }),
    enabled: !!filter,
    staleTime: 60_000,
  });
}

function DocLink({ item }: { item: Item }) {
  return (
    <>
      <FileIcon name={item.document?.fileName ?? item.displayName} mime={item.document?.mimeType} size="sm" />
      <NextLink className="link truncate" href={`/doc/${resourceId(item.name)}`} translate="no" title={item.displayName}>
        {item.displayName || item.document?.fileName}
      </NextLink>
    </>
  );
}

/* ── (1) Labels awaiting review: one card per concept ── */

function GroupCard({ taxonomy: t, group: g, scope, access, note }: { taxonomy: Taxonomy; group: SuggestedGroup; scope: readonly string[]; access: TaxonomyAccess; note: ReactNode }) {
  const tx = useMessages(taxonomyText);
  const invalidate = useInvalidateCuration();
  const held = useHeldDecisions();
  const [open, setOpen] = useState(false);
  const filter = suggestedFilter(scope, g.concept, g.except);
  // Narrower concepts with their own card leave this one: its exact size is a count of its own filter.
  const exact = useCounts([g.except.length ? { of: "items", filter } : null], { enabled: g.except.length > 0 }).data[0];
  const n = g.except.length ? (exact ?? g.n) : g.n;
  const docs = useCardDocs(filter, open);
  const items = (docs.data?.items ?? []).filter((it) => !held.has(docKey(it.name ?? "", g.concept)));
  const c = t.byName.get(g.concept);
  const parent = c?.broader?.find((b) => t.byName.has(b));
  const label = conceptLabel(t, g.concept);
  const decide = (accept: boolean, item?: Item) => {
    const scopeFilter = item ? `${filter} AND name = ${aipString(item.name ?? "")}` : filter;
    const count = item ? 1 : n;
    const what = item ? `“${item.displayName}”` : plural(count, "document");
    holdDecision({
      names: [item ? docKey(item.name ?? "", g.concept) : suggestedKey(g.concept)],
      message: accept ? tx.suggestions.accepted({ label, what }) : tx.suggestions.rejected({ label, what }),
      undoneMessage: tx.suggestions.backInAwaiting({ label }),
      send: (init) => (accept ? confirmAssignments(g.concept, scopeFilter, init) : rejectAssignments(g.concept, scopeFilter, init)).then(() => undefined),
      onSent: invalidate,
      onFailed: invalidate,
    });
  };
  const confidence = (it: Item) => it.document?.concepts?.find((a) => a.concept === g.concept && a.state === "SUGGESTED")?.confidence;
  return (
    <li className="tx-card">
      <div className="tx-card__head">
        <div className="tx-card__main">
          <div className="tx-card__title">
            <ConceptTag taxonomy={t} concept={g.concept} href={taxonomyHref(resourceKey(g.scheme), { node: resourceKey(g.concept) })} />
            {parent ? (
              <span className="muted truncate" translate="no">
                {conceptPathText(t, parent)}
              </span>
            ) : null}
            {note}
          </div>
          <div className="tx-card__meta">
            <span>{plural(n, "document")}</span>
            {docs.data?.items?.length ? (
              <>
                {DOT}
                <Sample titles={docs.data.items.map((it) => it.displayName ?? "")} n={n} />
              </>
            ) : null}
          </div>
        </div>
        <div className="tx-card__acts">
          {access.decide ? (
            <Button variant="secondary" size="sm" onPress={() => decide(true)}>
              <CheckIcon className="i" aria-hidden />
              {tx.suggestions.acceptAll}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onPress={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? tx.suggestions.hide : tx.suggestions.view}
            {open ? <ChevronUpIcon className="i" aria-hidden /> : <ChevronDownIcon className="i" aria-hidden />}
          </Button>
        </div>
      </div>
      {open ? (
        docs.isError ? (
          <ErrorState title={tx.suggestions.docsFailed} error={docs.error} onRetry={() => void docs.refetch()} boxed={false} compact />
        ) : !docs.data ? (
          <SkeletonRows rows={3} />
        ) : (
          <>
            <ul className="tx-sug-docs">
              {items.map((it) => {
                const conf = confidence(it);
                return (
                  <li key={it.name} className="tx-sug-doc">
                    <DocLink item={it} />
                    {conf != null ? (
                      <span className="tx-sug-doc__conf" title={tx.suggestions.confidence}>
                        {`${Math.round(conf * 100)}%`}
                      </span>
                    ) : null}
                    {access.decide ? (
                      <span className="tx-sug-doc__ops">
                        <IconButton icon={CheckIcon} tip={tx.common.accept} size="sm" onPress={() => decide(true, it)} />
                        <IconButton icon={XIcon} tip={tx.common.reject} size="sm" onPress={() => decide(false, it)} />
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {n > OPEN_PAGE ? <p className="tx-sug__more muted">{tx.common.more(String(n - OPEN_PAGE))}</p> : null}
            {access.decide ? (
              <div className="tx-sug__more">
                <Button variant="ghost" size="sm" onPress={() => decide(false)}>
                  {tx.suggestions.rejectAll}
                </Button>
              </div>
            ) : null}
          </>
        )
      ) : null}
    </li>
  );
}

/** Not classified: what a scheme couldn't file with confidence. Filing one is a person's choice (and a correction). */
function PoolCard({ taxonomy: t, scheme, filter, n, access }: { taxonomy: Taxonomy; scheme: string; filter: string; n: number; access: TaxonomyAccess }) {
  const tx = useMessages(taxonomyText);
  const { toResource } = useKnowledgeModel();
  const apply = useApplyConcept();
  const docs = useCardDocs(filter, true);
  const options = assignableConcepts(t, scheme).map((c) => [c.name ?? "", conceptPathText(t, c.name ?? "")] as const);
  const items = docs.data?.items ?? [];
  return (
    <li className="tx-card tx-card--pool">
      <div className="tx-card__head">
        <div className="tx-card__main">
          <div className="tx-card__title">
            <span className="medium">{tx.common.notClassified}</span>
            <span className="muted" translate="no">
              {schemeLabel(schemeByName(t, scheme))}
            </span>
          </div>
          <div className="tx-card__meta">
            <span>{plural(n, "document")}</span>
            {access.decide ? null : (
              <>
                {DOT}
                <Decides />
              </>
            )}
          </div>
        </div>
      </div>
      {docs.isError ? (
        <ErrorState title={tx.suggestions.docsFailed} error={docs.error} onRetry={() => void docs.refetch()} boxed={false} compact />
      ) : !docs.data ? (
        <SkeletonRows rows={3} />
      ) : (
        <ul className="tx-sug-docs">
          {items.map((it) => (
            <li key={it.name} className="tx-sug-doc">
              <DocLink item={it} />
              {access.decide ? (
                <span className="tx-sug-doc__ops">
                  <PlainSelect
                    label={tx.suggestions.fileUnder({ name: it.displayName ?? "" })}
                    placeholder={tx.suggestions.fileUnderPlaceholder}
                    value=""
                    options={options}
                    onChange={(c) => c && void apply([toResource(it)], c)}
                  />
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {n > OPEN_PAGE ? <p className="tx-sug__more muted">{tx.common.more(String(n - OPEN_PAGE))}</p> : null}
    </li>
  );
}

/* ── (2) New concept proposals ── */

function Evidence({ names, n }: { names: readonly string[]; n: number }) {
  const { items } = useItemsByName(names.slice(0, 3), { view: "BASIC" });
  const titles = [...items.values()].map((it) => it.displayName ?? "");
  return titles.length ? (
    <>
      {DOT}
      <Sample titles={titles} n={n} />
    </>
  ) : null;
}

function ProposalCard({ taxonomy: t, proposal: p, access, note, onAccepted }: { taxonomy: Taxonomy; proposal: ConceptProposal; access: TaxonomyAccess; note: ReactNode; onAccepted: (concept: string) => void }) {
  const tx = useMessages(taxonomyText);
  const refresh = useInvalidateTaxonomy();
  const [accepting, setAccepting] = useState(false);
  const kind = p.origin ?? "MEMBER";
  const origin = tx.suggestions.origin[kind];
  const Icon = ORIGIN_ICON[kind];
  const n = p.evidence?.length ?? 0;
  const scheme = schemeByName(t, p.scheme);
  const broader = p.suggestedBroader && t.byName.has(p.suggestedBroader) ? p.suggestedBroader : "";
  const name = p.displayName ?? "";
  const reject = () =>
    holdDecision({
      names: [p.name ?? ""],
      message: tx.suggestions.proposalRejected({ name }),
      undoneMessage: tx.suggestions.backInProposals({ name }),
      send: (init) => rejectProposal(p.name ?? "", init).then(() => undefined),
      onSent: refresh,
      onFailed: refresh,
    });
  const accept = async (draft: { name: string; broader: string; definition: string }) => {
    if (!scheme?.name) return false;
    holdDecision({
      names: [p.name ?? ""],
      message: tx.suggestions.addedAsDraft({ name: draft.name, scheme: schemeLabel(scheme) }),
      undoneMessage: tx.suggestions.backInProposals({ name }),
      send: (init) =>
        acceptProposal(
          p.name ?? "",
          {
            conceptId: newNotation(draft.name, schemeNotations(t, scheme.name ?? "")),
            concept: { prefLabels: [{ languageCode: "vi", text: draft.name }], broader: draft.broader ? [draft.broader] : [], ...(draft.definition ? { definition: draft.definition } : {}) },
          },
          init,
        ).then((r) => {
          if (r.concept) onAccepted(r.concept);
        }),
      onSent: refresh,
      onFailed: refresh,
    });
    return true;
  };
  return (
    <li className="tx-card">
      <div className="tx-card__head">
        <ItemIcon icon={Icon} tone="accent" size="sm" />
        <div className="tx-card__main">
          <div className="tx-card__title">
            <span className="medium" translate="no">
              {name}
            </span>
            {broader ? (
              <>
                <span className="muted">{tx.suggestions.under}</span>{" "}
                <span className="muted" translate="no">
                  {conceptPathText(t, broader)}
                </span>
              </>
            ) : null}
            {note}
          </div>
          {p.definition ? (
            <p className="tx-card__text" translate="no">
              {p.definition}
            </p>
          ) : null}
          <div className="tx-card__meta">
            <span>{origin}</span>
            {n ? (
              <>
                {DOT}
                <span>{plural(n, "document")}</span>
              </>
            ) : null}
            <Evidence names={p.evidence ?? []} n={n} />
          </div>
        </div>
        <div className="tx-card__acts">
          {access.decide && access.create ? (
            <>
              <Button variant="secondary" size="sm" onPress={() => setAccepting(true)}>
                <CheckIcon className="i" aria-hidden />
                {tx.common.accept}
              </Button>
              <Button variant="ghost" size="sm" onPress={reject}>
                {tx.common.reject}
              </Button>
            </>
          ) : (
            <Decides />
          )}
        </div>
      </div>
      {accepting && scheme ? (
        <ConceptDraftDialog
          taxonomy={t}
          scheme={scheme}
          initial={{ name, broader, definition: p.definition ?? "" }}
          title={tx.suggestions.acceptTitle}
          description={tx.suggestions.acceptDesc({ scheme: schemeLabel(scheme) })}
          submitLabel={tx.suggestions.addDraft}
          icon={PlusIcon}
          onSubmit={accept}
          onClose={() => setAccepting(false)}
        />
      ) : null}
    </li>
  );
}

/* ── (3) Learned from edits: labels reviewers' corrections share ── */

function LabelCard({ taxonomy: t, proposal: p, access, note }: { taxonomy: Taxonomy; proposal: ConceptProposal; access: TaxonomyAccess; note: ReactNode }) {
  const tx = useMessages(taxonomyText);
  const refresh = useInvalidateTaxonomy();
  const text = p.displayName ?? "";
  const target = conceptLabel(t, p.targetConcept);
  const n = p.evidence?.length ?? 0;
  const decide = (accept: boolean, labelKind: "ALT" | "HIDDEN" = "ALT") =>
    holdDecision({
      names: [p.name ?? ""],
      message: accept ? tx.suggestions.labelAdded({ text, name: target }) : tx.suggestions.dismissed({ text }),
      undoneMessage: tx.suggestions.backInLearned({ text }),
      send: (init) => (accept ? acceptProposal(p.name ?? "", { labelKind, languageCode: "vi" }, init) : rejectProposal(p.name ?? "", init)).then(() => undefined),
      onSent: refresh,
      onFailed: refresh,
    });
  return (
    <li className="tx-card">
      <div className="tx-card__head">
        <ItemIcon icon={BotIcon} tone="accent" size="sm" />
        <div className="tx-card__main">
          <div className="tx-card__title">
            <span>{tx.suggestions.addLabel({ text, name: target })}</span>
            {note}
          </div>
          <div className="tx-card__meta">
            <span>{tx.suggestions.sharedBy(n)}</span>
            <Evidence names={p.evidence ?? []} n={n} />
          </div>
        </div>
        <div className="tx-card__acts">
          {access.decide && access.update ? (
            <>
              <Button variant="secondary" size="sm" onPress={() => decide(true)}>
                <PlusIcon className="i" aria-hidden />
                {tx.common.accept}
              </Button>
              <Button variant="ghost" size="sm" onPress={() => decide(false)}>
                {tx.suggestions.dismiss}
              </Button>
              <ActionsMenu label={tx.suggestions.moreActions} actions={[{ id: "hidden", label: tx.suggestions.addHidden, icon: EyeOffIcon, onAction: () => decide(true, "HIDDEN") }]} />
            </>
          ) : (
            <Decides />
          )}
        </div>
      </div>
    </li>
  );
}

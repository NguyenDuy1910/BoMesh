"use client";

import { Button, FieldError, Spinner, TextArea, TextField } from "@heroui/react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { EmptyState, FileIcon, IconButton, LinkButton as TextLink } from "@/components/ui";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  CopyIcon,
  ExternalIcon,
  EyeIcon,
  FileBlankIcon,
  GlobeIcon,
  HistoryIcon,
  type IconComponent,
  PencilIcon,
  ShieldIcon,
} from "@/components/ui/icons";
import { toast } from "@/components/ui/Toast";
import { curationCoreText } from "@/i18n/messages/curation-core";
import { reviewText } from "@/i18n/messages/review";
import { errorMessage, resourceId } from "@/lib/api/client";
import { plural, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { downloadItem } from "@/modules/knowledge/api";
import { ConceptPicker } from "@/modules/knowledge/components/ConceptPicker";
import { LifecycleChip } from "@/modules/knowledge/components/LifecycleChip";
import { conceptIcon } from "@/modules/knowledge/conceptIcon";
import { useItem } from "@/modules/knowledge/queries";
import { DocumentSurface } from "@/modules/knowledge/reader/components/DocumentSurface";
import { classSchemes, conceptLabel, docAssignments, schemeByName, schemeIconName, schemeLabel, schemeOfConcept, type Taxonomy } from "@/modules/knowledge/taxonomy";

import { cleanName, lastEvent, taxonomyHref, versionOf, type Flag } from "../../model";
import { noteLines, type NoteLink } from "../../noteLinks";
import { useCollectionAudience } from "../../queries";
import { AssessmentBody } from "../Assessment";
import { FieldTag, PlainSelect, SourceName } from "../parts";
import type { Draft, SubView } from "./types";

/**
 * The document itself, in its own pane (preview `docPane`): every page at reading size, scrolling on its own, so the
 * reviewer skims the whole file here; Open full preview adds zoom, find and the side panel.
 */
export function DocPane({ view: v }: { view: SubView }) {
  const { id: ws } = useWorkspace();
  const t = useMessages(reviewText).inspector;
  const item = v.sub.item;
  const [counted, setCounted] = useState<{ item: string; pages: number }>();
  const pages = counted && counted.item === item?.name ? counted.pages : 0;
  return (
    <section className="cur-pane" aria-label={t.preview}>
      <header className="cur-pane__bar">
        <FileIcon name={v.fileName} mime={v.mime} size="sm" />
        <span className="cur-pane__title truncate" title={v.title} translate="no">
          {v.title}
        </span>
        {item ? (
          <>
            {pages ? <span className="cur-pane__meta num">{plural(pages, "page")}</span> : null}
            <TextLink href={`/doc/${resourceId(item.name)}`} icon={ExternalIcon}>
              {t.openFullPreview}
            </TextLink>
          </>
        ) : null}
      </header>
      <div className="cur-pane__scroll" tabIndex={0}>
        {item ? (
          <DocumentSurface
            key={item.name}
            document={{ id: resourceId(item.name), cover: item.document?.cover }}
            variant="pane"
            onPages={(n) => setCounted({ item: item.name ?? "", pages: n })}
            onDownload={() =>
              void downloadItem(ws, item.name ?? "", item.document?.fileName || item.displayName || "document").catch((e: unknown) => toast(errorMessage(e), { tone: "danger" }))
            }
          />
        ) : (
          <EmptyState icon={FileBlankIcon} compact title={t.noPreview} />
        )}
      </div>
    </section>
  );
}

export interface InspectorProps {
  view: SubView;
  pos: number;
  total: number;
  /** Queue rows are selected: the floating bulk bar replaces the decision footer. */
  selecting: boolean;
  draft: Draft | null;
  setDraft: (patch: Partial<Draft>) => void;
  taxonomy: Taxonomy;
  bases: readonly { name: string; displayName: string }[];
  baseNames: ReadonlyMap<string, string>;
  memberNames: ReadonlyMap<string, string>;
  /** Classification › Suggestions is open to the caller (where corrections become label proposals). */
  canManageTaxonomy: boolean;
  onStep: (dir: 1 | -1) => void;
  onBack: () => void;
  onApprove: () => void;
  onChanges: () => void;
  onDecline: () => void;
  onCompare: (related: string) => void;
}

/**
 * The workbench's right side (preview `detailPanel`): who sent it and when · J/K; their note and what the assistant
 * found; the form; and the decision footer pinned at its bottom. The document pane names the document; the inspector
 * names it only when there is no pane (narrow screens).
 */
export function Inspector(p: InspectorProps) {
  const { view: v } = p;
  const t = useMessages(reviewText).inspector;
  const c = v.sub.contribution;
  const last = lastEvent(c);
  const item = v.sub.item;
  const router = useRouter();
  return (
    <aside className="cur-detail cur-insp" id="cur-detail" aria-label={v.title}>
      <header className="cur-detail__head">
        <IconButton icon={ArrowLeftIcon} tip={t.backToQueue} onPress={p.onBack} className="cur-back" />
        <div className="grow">
          <h2 className="cur-detail__title cur-detail__title--doc" translate="no">
            {v.title}
          </h2>
          {/* Who on the first line, when on the second: no separator dangling where a narrow inspector wraps. */}
          <div className="cur-detail__meta cur-detail__meta--stack">
            <span className="truncate">
              {v.via ? t.syncedFrom : t.from} <span className="medium">{v.via ? <SourceName source={c.source} /> : v.contributor}</span>
            </span>
            <span>{v.resubmitted ? t.resubmitted(relInline(last.at)) : t.submitted(relInline(last.at))}</span>
            {v.analyzing ? <LifecycleChip lifecycle="analyzing" size="sm" /> : null}
          </div>
        </div>
        {item?.name ? <IconButton icon={EyeIcon} tip={t.openFullPreview} size="sm" className="cur-peek" onPress={() => router.push(`/doc/${resourceId(item.name)}`)} /> : null}
        <div className="cur-detail__nav">
          <span className="t-xs muted num">{`${p.pos + 1}/${p.total}`}</span>
          <IconButton icon={ChevronUpIcon} tip={t.previous} size="sm" onPress={() => p.onStep(-1)} isDisabled={p.pos <= 0} />
          <IconButton icon={ChevronDownIcon} tip={t.next} size="sm" onPress={() => p.onStep(1)} isDisabled={p.pos >= p.total - 1} />
        </div>
      </header>
      <div className="cur-insp__body">
        <Context view={v} memberNames={p.memberNames} onCompare={p.onCompare} />
        {/* The value assessment only when there's something to say: flagged, or acknowledged already (preview `detailPanel`). */}
        {item?.document?.assessment?.verdict && item.document.assessment.verdict !== "OK" ? (
          <section className="cur-insp__sec" aria-labelledby="cur-assess-h">
            <h3 className="cur-insp__h" id="cur-assess-h">
              {t.valueAssessment}
            </h3>
            <AssessmentBody assessment={item.document.assessment} compact />
          </section>
        ) : null}
        <Classification {...p} />
      </div>
      {p.selecting ? null : <DecisionBar {...p} />}
    </aside>
  );
}

/* ── The contributor's note and what the assistant found ── */

function Context({ view: v, memberNames, onCompare }: { view: SubView; memberNames: ReadonlyMap<string, string>; onCompare: (related: string) => void }) {
  const t = useMessages(reviewText).inspector;
  const c = v.sub.contribution;
  const last = lastEvent(c);
  const note = last.kind === "RESUBMITTED" && last.message ? last.message : c.note;
  const asked = [...(c.events ?? [])].reverse().find((e) => e.kind === "CHANGES_REQUESTED");
  // Personal data is the value assessment's once the candidate is analyzed (its section says it, with the reasons).
  const flags = v.flags.filter((f, i, all) => all.findIndex((x) => x.type === f.type) === i && !(f.type === "personal" && v.sub.item?.document?.assessment));
  if (!note && !(last.kind === "RESUBMITTED" && asked) && !flags.length) return null;
  return (
    <section className="cur-insp__sec">
      {note ? (
        // The contributor's words, as a quiet quote under who sent it (the caption is for screen readers).
        <figure className="cur-note">
          <figcaption className="sr-only">{t.noteCaption}</figcaption>
          <blockquote translate="no">
            <NoteBody note={note} />
          </blockquote>
        </figure>
      ) : null}
      {last.kind === "RESUBMITTED" && asked ? (
        <div className="cur-asked">
          <PencilIcon className="i i-xs" aria-hidden />
          <span>
            {fill(t.resubmittedAfter(memberNames.get(asked.actor ?? "") || t.aReviewer), <span translate="no">{asked.message}</span>)}
          </span>
        </div>
      ) : null}
      {flags.length ? (
        <ul className="cur-risks" aria-label={t.found}>
          {flags.map((f) => (
            <RiskRow key={f.type} flag={f} onCompare={onCompare} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** A link as a chip: globe, host, the page's file name; opens in a new tab, the whole address on hover. */
function LinkChip({ link }: { link: NoteLink }) {
  return (
    <a className="cur-link" href={link.href} target="_blank" rel="noopener noreferrer" title={link.full} translate="no">
      <GlobeIcon className="i i-xs" aria-hidden />
      <span className="cur-link__host">{link.host}</span>
      {link.tail ? <span className="cur-link__tail">{link.tail}</span> : null}
      <ExternalIcon className="i i-xs" aria-hidden />
    </a>
  );
}

/** The note line by line: "Label: URL" alone (an import's source line) is a labelled source; other addresses become chips. */
function NoteBody({ note }: { note: string }) {
  return noteLines(note).map((line, i) =>
    "label" in line ? (
      <div key={i} className="cur-note__src">
        <span className="cur-note__label">{line.label}</span>
        <LinkChip link={line.link} />
      </div>
    ) : (
      <p key={i}>{line.segments.map((s, j) => ("link" in s ? <LinkChip key={j} link={s.link} /> : s.text))}</p>
    ),
  );
}

/** A catalog sentence with an element where it says `{name}`. */
function fill(text: string, node: ReactNode): ReactNode {
  const [before, after = ""] = text.split("{name}");
  return (
    <>
      {before}
      {node}
      {after}
    </>
  );
}

function Risk({ tone, icon: Icon, title, text, action }: { tone: string; icon: IconComponent; title: ReactNode; text?: ReactNode; action?: ReactNode }) {
  return (
    <li className={`cur-risk cur-risk--${tone}`}>
      <Icon className="i i-sm" aria-hidden />
      <div className="cur-risk__body">
        <div className="cur-risk__title">{title}</div>
        {text ? <div className="cur-risk__text">{text}</div> : null}
      </div>
      {action}
    </li>
  );
}

/** Risks as compact rows inside the inspector: icon, what was found, its one action — never full-width alert cards. */
function RiskRow({ flag, onCompare }: { flag: Flag; onCompare: (related: string) => void }) {
  const t = useMessages(reviewText).inspector;
  const flagText = useMessages(curationCoreText).flags;
  const related = useItem(flag.type === "duplicate" || flag.type === "version" ? flag.related : null);
  const o = related.data;
  if (flag.type === "duplicate") {
    if (!flag.related || related.isError) return <Risk tone="warning" icon={CopyIcon} title={flagText.duplicate} text={t.duplicateHidden} />;
    return (
      <Risk
        tone="warning"
        icon={CopyIcon}
        title={flagText.duplicate}
        text={fill(t.looksLike, <span translate="no">{o?.displayName ?? "…"}</span>)}
        action={<TextLink onPress={() => onCompare(flag.related!)}>{t.compare}</TextLink>}
      />
    );
  }
  if (flag.type === "version") {
    if (!flag.related || !o) return null;
    const ver = versionOf(o.document?.revision);
    return (
      <Risk
        tone="accent"
        icon={HistoryIcon}
        title={fill(ver ? t.replacesVersion(ver) : t.replaces, <span translate="no">{o.displayName}</span>)}
        text={t.stillPublished}
        action={<TextLink href={`/doc/${resourceId(flag.related)}`}>{t.openCurrent}</TextLink>}
      />
    );
  }
  if (flag.type === "personal") return <Risk tone="danger" icon={ShieldIcon} title={t.personalTitle} text={t.personalText} />;
  return <Risk tone="default" icon={FileBlankIcon} title={flagText.format} text={t.formatText} />;
}

/* ── The form ── */

/** One field pattern for the whole form (preview `field`): a label row (the label, its one status tag), the control,
 *  then helper or error lines. */
function Field({ label, tag, children, help }: { label: string; tag?: ReactNode; children: ReactNode; help?: ReactNode }) {
  return (
    <div className="cur-field">
      <div className="cur-field__head">
        <span className="cur-field__label">{label}</span>
        {tag}
      </div>
      {children}
      {help}
    </div>
  );
}

/** Document name → Collection (who will see it) → Classification → Summary, under one quiet line saying the assistant
 *  filled them in (preview `suggestionsCard`). */
function Classification(p: InspectorProps) {
  const { view: v, draft, setDraft } = p;
  const text = useMessages(reviewText);
  const say = text.inspector;
  const c = v.sub.contribution;
  const s = c.suggestions ?? {};
  const version = c.kind === "NEW_REVISION";
  const audience = useCollectionAudience(draft?.kb || v.base);
  const processed = !version && v.sub.item?.document?.indexingState === "SUCCEEDED";
  const section = (body: ReactNode) => (
    <section className="cur-insp__sec cur-sugs" aria-label={say.classification}>
      {processed && draft ? (
        <p className="cur-insp__sub">
          <BotIcon className="i i-xs" aria-hidden />
          <span>{say.prefilled}</span>
        </p>
      ) : null}
      {body}
    </section>
  );
  if (!draft) {
    return section(
      <div className="cur-analyzing">
        <Spinner size="sm" />
        <span>{say.analyzing}</span>
      </div>,
    );
  }

  // Name: the clean title processing wrote for a messy file name. A new version keeps the published document's name.
  const sugTitle = s.title ?? "";
  const draftTitle = cleanName(draft.title);
  const titleTag = sugTitle ? <FieldTag edited={draftTitle !== sugTitle} suggested /> : <FieldTag edited={draftTitle !== v.displayName} />;
  const titleHelp =
    draftTitle && sugTitle && sugTitle !== v.displayName ? (
      <div className="cur-field__help cur-orig">
        <span className="cur-orig__label">{say.originalName}</span>
        <span className="cur-orig__name truncate" translate="no" title={v.displayName}>
          {v.displayName}
        </span>
        {draftTitle !== v.displayName ? (
          <TextLink size="sm" onPress={() => setDraft({ title: v.displayName })}>
            {say.useOriginalName}
          </TextLink>
        ) : null}
      </div>
    ) : null;

  // Collection: where it lives decides who can see it — the helper says who, or that one is needed to publish.
  const aiBase = !c.targetCollection && !!s.collection;
  // The submission's own target (often a folder, named by its path) stays a choice after picking another collection.
  const baseOpts = p.bases.map((b) => [b.name, b.displayName] as const);
  for (const k of [v.base, draft.kb]) if (k && !baseOpts.some(([n]) => n === k)) baseOpts.push([k, p.baseNames.get(k) || text.common.collection]);
  const byContributor = <span className="cur-tag cur-tag--plain">{say.byContributor}</span>;
  const kbTag = version ? null : aiBase ? (
    <FieldTag value={s.collectionConfidence} edited={draft.kb !== s.collection} suggested />
  ) : draft.kb !== (c.targetCollection ?? "") ? (
    <FieldTag edited />
  ) : c.targetCollection ? (
    byContributor
  ) : null;
  const kbHelp =
    !version && !draft.kb ? (
      <div className="cur-field__help cur-field__help--warning">
        <AlertCircleIcon className="i i-xs" aria-hidden />
        <span>{say.chooseToPublish}</span>
      </div>
    ) : audience ? (
      <div className="cur-field__help">
        <audience.icon className="i i-xs" aria-hidden />
        <span>{version ? say.audienceSameSees(audience.label) : say.audienceSees(audience.label)}</span>
      </div>
    ) : null;

  // Classification: one row per classification scheme, in tab order — the assistant's concepts as removable chips
  // (suggested ones marked In review), each with its confidence and evidence. Reviewers add any published concept of the
  // scheme; a scheme that takes at most n concepts drops its oldest to make room.
  const t = p.taxonomy;
  const byName = new Map(docAssignments(t, v.sub.item?.document?.concepts).map((a) => [a.concept ?? "", a]));
  const changed = draft.concepts.length !== draft.classified.length || draft.concepts.some((x) => !draft.classified.includes(x));
  const schemes = classSchemes(t);
  const setScheme = (scheme: string, next: string[]) => {
    const max = schemeByName(t, scheme)?.cardinality?.max;
    const kept = max && next.length > max ? next.slice(next.length - max) : next;
    setDraft({ concepts: [...draft.concepts.filter((x) => schemeOfConcept(x) !== scheme), ...kept] });
  };
  // A changed classification is learned from (a correction; repeated ones become label proposals a workspace admin
  // decides in Classification › Suggestions). Unchanged, what's awaiting review is published as it is.
  const decideIn = p.canManageTaxonomy ? (
    <>
      {" "}
      <NextLink className="link" href={taxonomyHref("suggestions")}>
        {say.decideInSuggestions}
      </NextLink>
    </>
  ) : null;
  const waiting = !changed && draft.classified.some((x) => byName.get(x)?.state === "SUGGESTED");
  const classNote =
    changed || waiting ? (
      <p className="cur-concept-note">
        {changed ? <BotIcon className="i i-xs" aria-hidden /> : <ClockIcon className="i i-xs" aria-hidden />}
        <span>
          <span>{changed ? say.changedNote : say.waitingNote}</span>
          {decideIn}
        </span>
      </p>
    ) : null;
  const classTag = changed ? <FieldTag edited /> : <FieldTag suggested={draft.classified.length > 0} />;

  const summaryEdited = draft.summary.trim() !== (s.summary ?? "").trim() && !!(s.summary || draft.summary.trim());

  return section(
    <div className="cur-form">
      {version ? null : (
        <Field label={say.documentName} tag={titleTag} help={titleHelp}>
          <TextField value={draft.title} onChange={(title) => setDraft({ title })} maxLength={512} aria-label={say.documentName} isInvalid={!draftTitle}>
            {/* The whole name stays readable: one line growing to three; Enter never adds a line break. */}
            <TextArea rows={1} className="cur-name" translate="no" onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
            <FieldError>{say.enterName}</FieldError>
          </TextField>
        </Field>
      )}
      <Field label={text.common.collection} tag={kbTag} help={kbHelp}>
        {version ? (
          <div className="cur-fixed">
            <span className="truncate" translate="no">
              {p.baseNames.get(draft.kb) || v.baseName}
            </span>
          </div>
        ) : (
          <PlainSelect label={text.common.collection} value={draft.kb} options={baseOpts} placeholder={say.chooseCollection} onChange={(kb) => setDraft({ kb })} />
        )}
      </Field>
      <Field label={say.classification} tag={classTag} help={classNote}>
        <div className="cur-schemes" role="group" aria-label={say.classification}>
          {schemes.length ? (
            schemes.map((scheme) => {
              const name = scheme.name ?? "";
              const ids = draft.concepts.filter((x) => schemeOfConcept(x) === name);
              const SchemeIcon = conceptIcon(schemeIconName(name));
              const why = ids.flatMap((id) => {
                const a = byName.get(id);
                return a ? [a] : [];
              });
              return (
                <div key={name} className="cur-scheme">
                  <div className="cur-scheme__head">
                    <SchemeIcon className="i i-xs" aria-hidden />
                    <span className="cur-scheme__name" translate="no">
                      {schemeLabel(scheme)}
                    </span>
                  </div>
                  <ConceptPicker
                    value={ids}
                    onChange={(next) => setScheme(name, next)}
                    taxonomy={t}
                    scheme={name}
                    label={schemeLabel(scheme)}
                    suggested={ids.filter((id) => byName.get(id)?.state === "SUGGESTED")}
                  />
                  {why.length ? (
                    <ul className="cur-why" aria-label={say.whyConcepts}>
                      {why.map((a) => (
                        <li key={a.concept}>
                          <span className="medium" translate="no">
                            {conceptLabel(t, a.concept)}
                          </span>
                          {a.confidence != null && a.source !== "HUMAN" ? <span className="muted num">{` · ${Math.round(a.confidence * 100)}%`}</span> : null}
                          {a.evidence?.quote ? (
                            <>
                              <span className="muted" aria-hidden>
                                {" — "}
                              </span>
                              <span className="muted" translate="no">{`“${a.evidence.quote}”`}</span>
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })
          ) : (
            <span className="t-sm muted">{say.noConcepts}</span>
          )}
        </div>
      </Field>
      <Field label={say.summary} tag={<FieldTag value={s.summary ? s.summaryConfidence : null} suggested={!!s.summary} edited={summaryEdited} />}>
        <TextField value={draft.summary} onChange={(summary) => setDraft({ summary })} maxLength={280} aria-label={say.summary}>
          <TextArea rows={Math.min(8, Math.max(3, Math.ceil(draft.summary.length / 48)))} className="cur-summary" />
        </TextField>
      </Field>
    </div>,
  );
}

/* ── Decision footer ── */

/** Preview `decisionBar`: Approve & publish across the full width, then Request changes and Decline side by side. What
 *  keeps approving unavailable shows in the form (the name's error, the collection's helper). Approving publishes only:
 *  processing came before review. */
function DecisionBar({ view: v, draft, onApprove, onChanges, onDecline }: InspectorProps) {
  const t = useMessages(reviewText).inspector;
  const version = v.sub.contribution.kind === "NEW_REVISION";
  return (
    <footer className="cur-decide cur-decide--stack" role="group" aria-label={t.decision}>
      <Button variant="primary" fullWidth onPress={onApprove} isDisabled={!draft || (!version && (!draft.kb || !cleanName(draft.title)))} isPending={!draft}>
        {draft ? <CheckIcon className="i" aria-hidden /> : null}
        {draft ? t.approve : t.processing}
      </Button>
      <div className="cur-decide__alt">
        <Button variant="outline" onPress={onChanges}>
          {t.requestChanges}
        </Button>
        <Button variant="outline" className="cur-decide__decline" onPress={onDecline}>
          {t.decline}
        </Button>
      </div>
    </footer>
  );
}

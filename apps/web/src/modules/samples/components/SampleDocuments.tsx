"use client";

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useId, type ReactNode } from "react";

import { ErrorState, IconButton, LinkButton } from "@/components/ui";
import { CheckIcon, ChevronLeftIcon } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { useAppear } from "@/lib/appear";
import { useLang, useMessages } from "@/lib/i18n";

import { sampleCoverUrl, sampleHref, sampleId, type Sample } from "../api";
import { useSamples } from "../queries";

interface PanelProps {
  title: ReactNode;
  /** Before the title. */
  lead?: ReactNode;
  /** The finished sample of the attached document, and how it is called. */
  finished?: { sample: Sample; label: string };
  id?: string;
  className?: string;
  children: ReactNode;
}

/** A heading with the finished sample at its end, over even columns of documents (preview `.cx-docs`). */
function Panel({ title, lead, finished, id, className, children }: PanelProps) {
  const heading = useId();
  return (
    <section className={clsx("smp-docs", className)} id={id} aria-labelledby={heading}>
      <div className="smp-docs__head">
        {lead}
        <h2 className="smp-docs__title" id={heading}>
          {title}
        </h2>
        {finished ? (
          <NextLink className="link-button" href={sampleHref(finished.sample)} prefetch={false}>
            {finished.label}
          </NextLink>
        ) : null}
      </div>
      <div className="smp-docs__grid">{children}</div>
    </section>
  );
}

interface CardProps {
  sample: Sample;
  title?: string;
  name?: string;
  meta?: string;
  isAttached: boolean;
  onPress: () => void;
}

/** A real document: its page, what it is for and its name; the attached one ringed and checked (preview `docCard`). */
function DocumentCard({ sample, title, name, meta, isAttached, onPress }: CardProps) {
  return (
    <button type="button" className="smp-docs__item" aria-pressed={isAttached} onClick={onPress}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small file of the API, already sized */}
      <img className="smp-docs__page" src={sampleCoverUrl(sampleId(sample))} alt="" loading="lazy" decoding="async" draggable={false} />
      <span className="smp-docs__text">
        <span className="smp-docs__subject" translate="no">
          {title}
        </span>
        <span className="smp-docs__name" translate="no">
          {name}
        </span>
        {meta ? <span className="smp-docs__meta num">{meta}</span> : null}
      </span>
      {isAttached ? (
        <span className="smp-docs__check" aria-hidden>
          <CheckIcon className="i i-xs" />
        </span>
      ) : null}
    </button>
  );
}

interface DocumentsProps {
  /** What the documents are for: the template's title. */
  title: string;
  samples: readonly Sample[];
  /** The ID of the sample whose document is attached. */
  value: string;
  onChange: (sample: Sample) => void;
  onBack: () => void;
}

/**
 * The real documents a quick start can begin from, in the quick starts' place (preview `startedFrom`): another takes the
 * attached one's place at one press. Above them the way back and the finished result made from the attached document.
 */
export function SampleDocuments({ title, samples, value, onChange, onBack }: DocumentsProps) {
  const t = useMessages(samplesText);
  const lang = useLang();
  const attached = samples.find((s) => sampleId(s) === value);
  return (
    <Panel
      title={<span translate="no">{title}</span>}
      lead={<IconButton icon={ChevronLeftIcon} tip={t.documents.back} size="sm" onPress={onBack} />}
      finished={attached && { sample: attached, label: t.documents.finished }}
    >
      {samples.map((s) => (
        <DocumentCard
          key={s.name}
          sample={s}
          title={s.source?.subject?.[lang] || s.source?.subject?.en}
          name={s.source?.displayName}
          meta={`PDF · ${t.page.pages(s.source?.pageCount ?? 0)}`}
          isAttached={s === attached}
          onPress={() => onChange(s)}
        />
      ))}
    </Panel>
  );
}

const PLACEHOLDERS = 6;

interface QuestionsProps {
  /** The ID of the sample whose document is attached. */
  value?: string;
  onAsk: (sample: Sample) => void;
}

/**
 * Questions on real documents, each a finished sample (preview `questions`): what Ask offers while the person has nothing of
 * their own. A press attaches the document with the question. The product tour's "Try a sample" points at it.
 */
export function SampleQuestions({ value, onAsk }: QuestionsProps) {
  const t = useMessages(samplesText);
  const samples = useSamples();
  const appear = useAppear(samples.isPending);
  if (samples.isError) return <ErrorState error={samples.error} onRetry={() => samples.refetch()} compact />;
  const list = (samples.data ?? []).filter((s) => s.kind === "ANSWER");
  if (!samples.isPending && !list.length) return null;
  const attached = list.find((s) => sampleId(s) === value);
  return (
    <Panel title={t.questions.title} id="home-samples" className={appear} finished={attached && { sample: attached, label: t.questions.finished }}>
      {samples.isPending
        ? Array.from({ length: PLACEHOLDERS }, (_, i) => <Skeleton key={i} className="smp-docs__item" />)
        : list.map((s) => <DocumentCard key={s.name} sample={s} title={s.displayName} name={s.source?.displayName} isAttached={s === attached} onPress={() => onAsk(s)} />)}
    </Panel>
  );
}

/** Every sample, one quiet line at the end of New chat. */
export function SamplesEntry() {
  const t = useMessages(samplesText);
  return (
    <p className="smp-entry">
      <LinkButton href="/samples" size="sm">
        {t.see}
      </LinkButton>
    </p>
  );
}

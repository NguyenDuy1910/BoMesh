"use client";

import { ErrorState, IconButton, LinkButton } from "@/components/ui";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { useAppear } from "@/lib/appear";
import { useLang, useMessages } from "@/lib/i18n";
import { StartLines } from "@/modules/chat/components/StartLines";

import { sampleHref, sampleId, type Sample } from "../api";
import { useSamples } from "../queries";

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
 * The real documents a quick start can begin from, by subject, in the quick starts' place (preview `startedFrom`): another
 * takes the attached one's place at one press. Above them the way back and the finished result made from the attached one.
 */
export function SampleDocuments({ title, samples, value, onChange, onBack }: DocumentsProps) {
  const t = useMessages(samplesText).documents;
  const lang = useLang();
  const attached = samples.find((s) => sampleId(s) === value);
  return (
    <StartLines
      isShort
      title={title}
      lead={<IconButton icon={ChevronLeftIcon} tip={t.back} size="sm" onPress={onBack} />}
      link={attached && { href: sampleHref(attached), label: t.finished }}
      value={value}
      lines={samples.map((s) => ({ id: sampleId(s), text: s.source?.subject?.[lang] || s.source?.subject?.en || s.source?.displayName || "", onPress: () => onChange(s) }))}
    />
  );
}

/** A few, each showing another thing the assistant does; the rest are in `/samples`. */
const SHOWN = 4;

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
  const t = useMessages(samplesText).questions;
  const samples = useSamples();
  const appear = useAppear(samples.isPending);
  if (samples.isError) return <ErrorState error={samples.error} onRetry={() => samples.refetch()} compact />;
  const list = (samples.data ?? []).filter((s) => s.kind === "ANSWER").slice(0, SHOWN);
  if (!samples.isPending && !list.length) return null;
  const attached = list.find((s) => sampleId(s) === value);
  return (
    <StartLines
      id="home-samples"
      className={appear}
      title={t.title}
      link={attached && { href: sampleHref(attached), label: t.finished }}
      value={value ?? null}
      pending={samples.isPending ? SHOWN : undefined}
      lines={list.map((s) => ({ id: sampleId(s), text: s.displayName ?? "", note: s.source?.displayName, onPress: () => onAsk(s) }))}
    />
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

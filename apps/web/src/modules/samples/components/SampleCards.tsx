"use client";

import { Chip } from "@heroui/react";
import Link from "next/link";

import { samplesText } from "@/i18n/messages/samples";
import { useMessages } from "@/lib/i18n";

import { sampleHref, type Sample } from "../api";
import { placeInSource, quizSetup } from "../model";

/** The quiet mark every sample wears. */
export function SampleTag() {
  return (
    <Chip size="sm" variant="soft">
      {useMessages(samplesText).tag}
    </Chip>
  );
}

function CardHead({ sample }: { sample: Sample }) {
  const t = useMessages(samplesText);
  return (
    <div className="smp-card__head">
      <span>{t.kinds[sample.kind ?? "ANSWER"]}</span>
      <SampleTag />
    </div>
  );
}

function OpenLink({ sample, label }: { sample: Sample; label: string }) {
  const t = useMessages(samplesText).card;
  return (
    <Link className="smp-open" href={sampleHref(sample)} prefetch={false} aria-label={t.named({ action: label, title: sample.displayName ?? "" })}>
      {label}
    </Link>
  );
}

/** A sample as a card: what kind of result it is, a piece of the result itself, and the way in (the whole card opens it). */
export function SampleCard({ sample: s }: { sample: Sample }) {
  const t = useMessages(samplesText).card;
  if (s.kind === "REPORT")
    return (
      <article className="smp-card">
        <CardHead sample={s} />
        <div className="smp-report">
          {/* The report's first page, small: its title and the chapters named in it. */}
          <span className="smp-sheet" aria-hidden translate="no">
            <b>{s.displayName}</b>
            {s.preview?.text?.split("\n").map((line, i) => <span key={i}>{line}</span>)}
          </span>
          <div className="smp-report__body">
            <h3 className="smp-card__title" translate="no">
              {s.displayName}
            </h3>
            <p className="smp-card__text smp-card__text--muted" translate="no">
              {s.description}
            </p>
            <div className="smp-card__foot">
              <span>{t.formats}</span>
              <OpenLink sample={s} label={t.open} />
            </div>
          </div>
        </div>
      </article>
    );
  const quiz = s.kind === "QUIZ";
  return (
    <article className="smp-card">
      <CardHead sample={s} />
      <h3 className="smp-card__title" translate="no">
        {quiz ? s.displayName : s.preview?.prompt || s.displayName}
      </h3>
      {quiz ? (
        <p className="smp-card__text smp-card__text--muted">{quizSetup(s)}</p>
      ) : (
        <p className="smp-card__text" translate="no">
          {s.preview?.text}
        </p>
      )}
      <div className="smp-card__foot">
        <span translate="no">{[s.source?.displayName, quiz ? "" : placeInSource(s.preview?.location)].filter(Boolean).join(", ")}</span>
        <OpenLink sample={s} label={quiz ? t.take : t.open} />
      </div>
    </article>
  );
}

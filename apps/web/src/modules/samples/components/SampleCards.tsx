"use client";

import { Chip, Skeleton } from "@heroui/react";
import clsx from "clsx";
import { Check, X } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState } from "react";

import { samplesText } from "@/i18n/messages/samples";
import { announce } from "@/lib/announce";
import { useMessages } from "@/lib/i18n";
import { MathText } from "@/modules/work/components/MathText";
import { QUIZ_KEYS } from "@/modules/work/quiz";

import { sampleHref, sampleId, type Sample } from "../api";
import { placeInSource, quizSetup } from "../model";
import { firstAnswer, setFirstAnswer } from "../state";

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

/** A sample as a card: what kind of result it is, a piece of the result itself, and the way in (the whole card opens it).
 *  `plain`: the page around it already says that it is a sample, and of which kind. */
export function SampleCard({ sample: s, plain }: { sample: Sample; plain?: boolean }) {
  const t = useMessages(samplesText).card;
  if (s.kind === "REPORT")
    return (
      <article className="smp-card">
        {plain ? null : <CardHead sample={s} />}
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
      {plain ? null : <CardHead sample={s} />}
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

/**
 * A sample quiz's first question, answered right on its card (preview `tryCard`): one press shows right or wrong, why, and
 * where the document says so; the whole quiz then goes on from there. Nothing is sent anywhere.
 */
export function TryQuizCard({ sample: s }: { sample: Sample }) {
  const t = useMessages(samplesText).card;
  const id = useId();
  const more = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(() => firstAnswer(sampleId(s)));
  const q = s.preview?.question;
  const right = q?.correctOption ?? -1;
  if (!q?.options || !(right in q.options)) return <SampleCard sample={s} />;
  const done = picked !== undefined;
  const pick = (choice: number) => {
    if (done) return;
    setFirstAnswer(sampleId(s), choice);
    setPicked(choice);
    announce(choice === right ? t.right : t.wrong({ letter: QUIZ_KEYS[right]! }));
    // The options are spent: the next press is the whole quiz.
    requestAnimationFrame(() => more.current?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true }));
  };
  return (
    <article className="smp-card smp-card--try">
      <CardHead sample={s} />
      <h3 className="smp-card__title" id={id} translate="no">
        <MathText text={q.question ?? ""} />
      </h3>
      <div className="smp-opts" role="group" aria-labelledby={id}>
        {q.options.map((option, i) => {
          const state = !done ? undefined : i === right ? "is-right" : i === picked ? "is-wrong" : undefined;
          return (
            <button key={i} type="button" className={clsx("smp-opt", state)} aria-disabled={done || undefined} onClick={() => pick(i)}>
              <span className="smp-opt__key" aria-hidden>
                {state === "is-right" ? <Check className="i i-sm" /> : state === "is-wrong" ? <X className="i i-sm" /> : QUIZ_KEYS[i]}
              </span>
              <span className="smp-opt__text" translate="no">
                <MathText text={option} />
              </span>
            </button>
          );
        })}
      </div>
      {done ? (
        <div className={clsx("smp-why", picked === right && "is-right")}>
          <p className="smp-why__title">{picked === right ? t.right : t.wrong({ letter: QUIZ_KEYS[right]! })}</p>
          <p translate="no">
            <MathText text={q.explanation ?? ""} />
          </p>
          <p className="smp-why__at" translate="no">
            {q.citation?.location}
          </p>
        </div>
      ) : null}
      <div className="smp-card__foot" ref={more}>
        <span>
          {t.firstOf({ total: s.outline?.questionCount ?? 1 })} <span translate="no">{s.source?.displayName}</span>
        </span>
        <OpenLink sample={s} label={t.takeAll} />
      </div>
    </article>
  );
}

/** Cards of the samples' size while they are read. */
export function SampleSkeletons({ count, first }: { count: number; first?: boolean }) {
  return Array.from({ length: count }, (_, i) => <Skeleton key={i} className={clsx("smp-card smp-skel", first && !i && "smp-card--try")} />);
}

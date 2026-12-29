"use client";

import { Button, buttonVariants } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useState, type ReactNode } from "react";

import { ErrorState, LinkButton, toast } from "@/components/ui";
import { samplesText } from "@/i18n/messages/samples";
import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";

import { sampleHref, sampleId, type Sample } from "../api";
import { featuredTrio, otherSamples, quizSetup } from "../model";
import { useSamples } from "../queries";
import { lastTried, setSamplesHidden, useSampleState, type TriedSample } from "../state";
import { useSampleActions } from "../useSampleActions";
import { SampleCard, SampleSkeletons, TryQuizCard } from "./SampleCards";

/** The way back to the samples: a quiet line at the end of New chat. */
export function SamplesEntry({ onPress }: { onPress?: () => void }) {
  const t = useMessages(samplesText).home;
  return (
    <p className="smp-entry">
      <LinkButton href={onPress ? undefined : "/samples"} onPress={onPress} size="sm">
        {t.see}
      </LinkButton>
    </p>
  );
}

/** A titled row of samples; the product tour's "Try a sample" points at it (`#home-samples`). */
function Block({ title, actions, className, grid, busy, children }: { title: string; actions?: ReactNode; className?: string; grid?: string; busy?: boolean; children: ReactNode }) {
  return (
    <section className={clsx("smp-home", className)} id="home-samples" aria-labelledby="home-samples-h" aria-busy={busy || undefined}>
      <div className="smp-home__head">
        <h2 className="smp-home__title" id="home-samples-h">
          {title}
        </h2>
        {actions ? <div className="smp-home__acts">{actions}</div> : null}
      </div>
      <div className={clsx("smp-grid", grid)}>{children}</div>
    </section>
  );
}

/**
 * What New chat shows under its composer while a person has nothing of their own here (preview `X.samples.home`): three real
 * results from a document written for them — a question to answer on the spot, an answer with its source, a report — or, in
 * another mode, that mode's samples; once they have tried one, the same thing from their own file first. Which of the two is
 * decided when New chat opens, so a card never moves under the reader. Hidden, one quiet line brings them back.
 */
export function HomeSamples({ mode }: { mode: string | null }) {
  const t = useMessages(samplesText).home;
  const samples = useSamples();
  const state = useSampleState();
  const { withMyFile } = useSampleActions();
  const [opened] = useState(state);
  const appear = useAppear(samples.isPending);

  if (state.hidden) return <SamplesEntry onPress={() => setSamplesHidden(false)} />;
  if (samples.isError) return <ErrorState error={samples.error} onRetry={() => samples.refetch()} compact />;
  const list = samples.data ?? [];
  const hide = (
    <Button
      size="sm"
      variant="ghost"
      className="button--muted"
      onPress={() => {
        setSamplesHidden(true);
        toast(t.hidden, { undo: () => setSamplesHidden(false) });
      }}
    >
      {t.hide}
    </Button>
  );
  const actions = (
    <>
      <Button size="sm" variant="ghost" onPress={() => withMyFile()}>
        {t.myFile}
      </Button>
      {hide}
    </>
  );
  if (samples.isPending)
    return (
      <Block title={t.title} actions={actions} grid={mode ? "smp-grid--even" : undefined} busy>
        <SampleSkeletons count={mode ? 2 : 3} first={!mode} />
      </Block>
    );
  if (mode) {
    const own = list.filter((s) => s.mode === mode).slice(0, 4);
    return own.length ? (
      <Block title={t.title} actions={actions} className={appear} grid={own.length === 3 ? "smp-grid--three" : "smp-grid--even"}>
        {own.map((s) => (
          <SampleCard key={s.name} sample={s} />
        ))}
      </Block>
    ) : null;
  }
  const last = lastTried(opened, list.map(sampleId));
  const tried = last && list.find((s) => sampleId(s) === last.id);
  if (tried)
    return (
      <>
        <NextCard sample={tried} tried={last} className={appear} onChoose={() => withMyFile(tried)} />
        <Block title={t.others} actions={hide} className={appear} grid="smp-grid--even">
          {otherSamples(list, tried, 2).map((s) => (
            <SampleCard key={s.name} sample={s} />
          ))}
        </Block>
      </>
    );
  const trio = featuredTrio(list);
  return trio.length ? (
    <Block title={t.title} actions={actions} className={appear}>
      {trio.map((s) => (s.kind === "QUIZ" ? <TryQuizCard key={s.name} sample={s} /> : <SampleCard key={s.name} sample={s} />))}
    </Block>
  ) : null;
}

/** Only samples tried so far: the same thing from their own file, with the sample's settings (preview `nextCard`). */
function NextCard({ sample: s, tried, className, onChoose }: { sample: Sample; tried: TriedSample; className?: string; onChoose: () => void }) {
  const t = useMessages(samplesText).home;
  const text = s.kind === "QUIZ" ? t.quiz : s.kind === "REPORT" ? t.report : t.answer;
  const desc =
    s.kind === "QUIZ"
      ? `${tried.total ? t.quiz.scored({ right: tried.right ?? 0, total: tried.total }) : t.quiz.seen} ${t.quiz.keeps({ setup: quizSetup(s) })}`
      : s.kind === "REPORT"
        ? t.report.desc
        : t.answer.desc;
  return (
    <section className={clsx("smp-next", className)} aria-labelledby="home-next-h">
      <div className="smp-next__text">
        <h2 className="smp-next__title" id="home-next-h">
          {text.title}
        </h2>
        <p className="smp-next__desc">{desc}</p>
      </div>
      <div className="smp-next__acts">
        <NextLink href={sampleHref(s)} className={buttonVariants({ variant: "tertiary" })}>
          {text.again}
        </NextLink>
        <Button variant="primary" onPress={onChoose}>
          {t.choose}
        </Button>
      </div>
    </section>
  );
}

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

import { samplesText } from "@/i18n/messages/samples";
import { useMessages } from "@/lib/i18n";
import { toneClass } from "@/modules/templates";
import { MathText } from "@/modules/work/components/MathText";
import { QUIZ_KEYS } from "@/modules/work/quiz";

import { sampleHref, type Sample } from "../api";
import { placeInSource, quizSetup, sampleTone } from "../model";

const OPTIONS_SHOWN = 2;

/**
 * A sample as a picture (`/samples`; preview `tile`): the result itself, cropped, on the colour of its kind, then its name and
 * one line of facts. The whole tile opens it.
 */
export function SampleTile({ sample: s }: { sample: Sample }) {
  const t = useMessages(samplesText).card;
  const facts =
    s.kind === "QUIZ" ? quizSetup(s) : s.kind === "REPORT" ? t.report({ pages: s.outline?.pageCount ?? 0 }) : [s.source?.displayName, placeInSource(s.preview?.location)].filter(Boolean).join(", ");
  return (
    <article className={clsx("smp-tile", toneClass(sampleTone(s)))}>
      <div className="smp-cover" aria-hidden translate="no">
        {s.kind === "QUIZ" ? <QuizScene sample={s} /> : s.kind === "REPORT" ? <ReportScene sample={s} /> : <AnswerScene sample={s} />}
      </div>
      <div className="smp-tile__body">
        <h3 className="smp-tile__title" translate="no">
          <Link href={sampleHref(s)} prefetch={false}>
            {s.kind === "ANSWER" ? s.preview?.prompt || s.displayName : s.displayName}
          </Link>
        </h3>
        <p className="smp-tile__facts">{facts}</p>
      </div>
    </article>
  );
}

/** Its first question, one step per question, the clock of a timed one. */
function QuizScene({ sample: s }: { sample: Sample }) {
  const q = s.preview?.question;
  const minutes = s.outline?.timeLimitMinutes;
  return (
    <div className="smp-slip smp-slip--quiz">
      <div className="smp-slip__top">
        <span className="smp-slip__steps">
          {Array.from({ length: s.outline?.questionCount ?? 0 }, (_, i) => (
            <i key={i} />
          ))}
        </span>
        {minutes ? <span className="smp-slip__time">{minutes}:00</span> : null}
      </div>
      <p className="smp-slip__q">
        <MathText text={q?.question ?? ""} />
      </p>
      {q?.options?.slice(0, OPTIONS_SHOWN).map((option, i) => (
        <div key={i} className="smp-slip__opt">
          <b>{QUIZ_KEYS[i]}</b>
          <span>
            <MathText text={option} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** The answer over the page it comes from, the passage marked. */
function AnswerScene({ sample: s }: { sample: Sample }) {
  return (
    <>
      <div className="smp-leaf smp-leaf--source">
        {s.preview?.location?.split(" · ")[0]}
        <Lines widths={[100, 100, 100, 100, 100, 100, 100, 100]} cited={[2, 3, 4]} />
      </div>
      <div className="smp-slip smp-slip--answer">
        <p>{s.preview?.text}</p>
      </div>
    </>
  );
}

/** Its cover between its chapters and a page of its body. */
function ReportScene({ sample: s }: { sample: Sample }) {
  return (
    <div className="smp-pages">
      <div className="smp-leaf">
        {s.preview?.text?.split("\n").map((chapter, i) => (
          <span key={i} className="smp-leaf__line">
            <b>{i + 1}</b>
            <span>{chapter}</span>
          </span>
        ))}
        <Lines widths={[92, 100, 78]} />
      </div>
      <div className="smp-leaf smp-leaf--cover">
        <Lines widths={[54]} />
        <b>{s.displayName}</b>
        <Lines widths={[40, 48]} />
      </div>
      <div className="smp-leaf">
        <Lines widths={[60, 100, 94]} />
        <div className="smp-leaf__table">
          {Array.from({ length: 12 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
        <Lines widths={[100, 82]} />
      </div>
    </div>
  );
}

/** Lines of text too small to read, by their width in percent. */
function Lines({ widths, cited = [] }: { widths: readonly number[]; cited?: readonly number[] }): ReactNode {
  return widths.map((w, i) => <i key={i} className={cited.includes(i) ? "is-cited" : undefined} style={{ width: `${w}%` }} />);
}

/** Tiles of the same size while the samples are read. */
export function SampleTileSkeletons({ count }: { count: number }) {
  return Array.from({ length: count }, (_, i) => (
    <div key={i} className="smp-tile">
      <Skeleton className="smp-tile__skel" />
      <Skeleton />
    </div>
  ));
}

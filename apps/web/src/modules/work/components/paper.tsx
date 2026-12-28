"use client";

import { ArrowUpRight, CircleCheck, CircleX, Globe, Quote } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";

import { workText } from "@/i18n/messages/work";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { openCitation } from "@/modules/knowledge/content/open";
import { referenceOfReaderHref } from "@/modules/knowledge/reader/links";

import type { PaperQuestion, QuizPart, QuizSource } from "../quiz";

/** The last five minutes: the countdown stays in view and is announced once. */
export const LAST_MS = 5 * 60_000;

/** Back to the top of the work page, then (on the next frame) focus the first match of `focus`. */
export function scrollToTop({ focus }: { focus?: string } = {}) {
  document.getElementById("work-scroll")?.scrollTo({ top: 0 });
  if (focus) requestAnimationFrame(() => document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }));
}

/**
 * To a question of the paper, its answer focused (the answer sheet, the submit list). From inside an overlay pass its
 * selector as `after`: the move waits until the overlay is gone, so returning focus to its trigger doesn't undo it.
 */
export function goToQuestion(id: string, after?: string) {
  const go = () => {
    const li = document.getElementById(`pq-${id}`);
    const scroller = document.getElementById("work-scroll");
    if (!li || !scroller) return;
    // Scroll the work page's own scroller only: scrollIntoView would also move the clipped shell around it, pushing
    // the sticky answer sheet (and its countdown) out of view.
    const margin = parseFloat(getComputedStyle(li).scrollMarginTop) || 0;
    const top = li.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - margin;
    scroller.scrollTo({ top, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    (li.querySelector<HTMLElement>("input:checked") ?? li.querySelector<HTMLElement>("input, summary"))?.focus({ preventScroll: true });
  };
  if (!after) return go();
  const wait = () => (document.querySelector(after) ? requestAnimationFrame(wait) : requestAnimationFrame(go));
  requestAnimationFrame(wait);
}

const STEP: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * Keys on one question (paper or answer sheet row): A–D choose anywhere in it, Enter chooses the focused option. In
 * Practice a choice is final, so arrows only move between options; a Mock exam keeps the radios' own arrows.
 */
export function choiceKeys(e: KeyboardEvent<HTMLElement>, practice: boolean) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement;
  const radios = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  const k = e.key.length === 1 ? "abcd".indexOf(e.key.toLowerCase()) : -1;
  if (k >= 0 && radios[k]) {
    e.preventDefault();
    radios[k].focus();
    if (!radios[k].checked) radios[k].click();
    return;
  }
  if (!(target instanceof HTMLInputElement) || target.type !== "radio") return;
  if (e.key === "Enter") {
    e.preventDefault();
    if (!target.checked) target.click();
    return;
  }
  const d = STEP[e.key];
  if (!d || !practice) return;
  e.preventDefault();
  const i = radios.indexOf(target);
  radios[(i + d + radios.length) % radios.length]?.focus();
}

/** A part of the paper with its number among the paper's parts. */
export interface NumberedPart extends QuizPart<PaperQuestion> {
  n: number;
}

/** The paper's parts: a heading per topic ("Part 2 · Sorting"), then its questions, each rendered by `render`. */
export function PaperParts({ parts, render }: { parts: readonly NumberedPart[]; render: (q: PaperQuestion) => ReactNode }) {
  const t = useMessages(workText).quiz;
  return parts.map((p) => (
    <section key={p.n} className="paper__part" aria-labelledby={p.topic ? `pp-${p.n}` : undefined}>
      {p.topic ? (
        <h3 className="paper__part-title" id={`pp-${p.n}`}>
          <span className="paper__part-n">{t.part(p.n)}</span>
          <span className="paper__part-name" translate="no">
            {p.topic}
          </span>
        </h3>
      ) : null}
      <ol className="paper__qs">{p.questions.map(render)}</ol>
    </section>
  ));
}

/** Right or wrong on an option, as an icon and words (never colour alone). */
export function OptionMark({ right, picked }: { right: boolean; picked: boolean }) {
  const t = useMessages(workText).quiz;
  return (
    <span className="quiz-opt__mark" translate="yes">
      {right ? <CircleCheck className="i i-sm" aria-hidden /> : <CircleX className="i i-sm" aria-hidden />}
      <span>{right ? (picked ? t.yourAnswerRight : t.rightAnswer) : t.yourAnswer}</span>
    </span>
  );
}

/** A question's source: opens the cited passage in the document preview, highlighted (nothing when the link names none). */
export function SourceButton({ source }: { source?: QuizSource }) {
  const t = useMessages(workText).quiz;
  const { id: ws } = useWorkspace();
  const reference = source ? referenceOfReaderHref(source.href, `workspaces/${ws}`) : null;
  if (!source || !reference) return null;
  return (
    <button type="button" className="work-source" aria-label={t.openSource(source.label)} onClick={() => openCitation(reference)}>
      <Quote className="i i-sm" aria-hidden />
      <span className="work-source__name" translate="no">
        {source.label}
      </span>
      <ArrowUpRight className="i i-sm work-source__go" aria-hidden />
    </button>
  );
}

/**
 * Where a question comes from, where its source goes: the cited passage, or — for a question written without a
 * document (its answer-key line ends with no link) — the tag saying it is general knowledge.
 */
export function QuestionSource({ source }: { source?: QuizSource }) {
  const t = useMessages(workText).quiz;
  if (source) return <SourceButton source={source} />;
  return (
    <span className="quiz-general" title={t.generalKnowledgeTip} translate="yes">
      <Globe className="i i-sm" aria-hidden />
      <span>{t.generalKnowledge}</span>
    </span>
  );
}

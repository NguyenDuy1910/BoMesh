"use client";

import clsx from "clsx";
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { ArrowUpRightIcon, CheckIcon, FlagIcon, GlobeIcon, QuoteIcon, XIcon } from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { openCitation } from "@/modules/knowledge/content/open";
import { referenceOfReaderHref } from "@/modules/knowledge/reader/links";

import { QUIZ_KEYS, type PaperQuestion, type QuizPart, type QuizSource } from "../quiz";

/** The last five minutes: the countdown stays in view and is announced once. */
export const LAST_MS = 5 * 60_000;

/** Back to the top of the work page, then (on the next frame) focus the first match of `focus`. */
export function scrollToTop({ focus }: { focus?: string } = {}) {
  document.getElementById("work-scroll")?.scrollTo({ top: 0 });
  if (focus) requestAnimationFrame(() => document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }));
}

/** The page's own scroller around `el`: scrolled itself, never with scrollIntoView, which would also move the clipped
 *  shell around it and push the sticky question list out of view. */
export function scrollTo(el: HTMLElement, onlyIfAbove = false) {
  let scroller = el.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  if (!scroller) return;
  const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (parseFloat(getComputedStyle(el).scrollMarginTop) || 0);
  if (onlyIfAbove && offset >= 0) return;
  scroller.scrollTo({ top: scroller.scrollTop + offset, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/** Runs `go` on the next frame, or once the overlay `after` (a selector) is gone, so returning focus to its trigger
 *  doesn't undo it. */
function whenGone(go: () => void, after?: string) {
  const wait = () => (after && document.querySelector(after) ? requestAnimationFrame(wait) : requestAnimationFrame(go));
  requestAnimationFrame(wait);
}

/** To a question of the graded paper: opened, its row focused. */
export function goToQuestion(id: string) {
  const li = document.getElementById(`pq-${id}`);
  if (!li) return;
  const details = li.querySelector("details");
  if (details) details.open = true;
  scrollTo(li);
  li.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
}

/** The question on the paper just changed: its words are focused (read out, and A–D answer it), and the card's top is
 *  brought back when a long question had scrolled it away. */
export function focusQuestion(after?: string) {
  whenGone(() => {
    const card = document.querySelector<HTMLElement>(".paper--one");
    if (!card) return;
    scrollTo(card, true);
    card.querySelector<HTMLElement>(".pq__q")?.focus({ preventScroll: true });
  }, after);
}

const STEP: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * Dragging over a question's words selects them (to ask about them): the click that ends the drag never chooses the
 * option or folds the question under it. A press without a selection, and the keyboard, act as ever.
 */
export function keepSelection(e: MouseEvent<HTMLElement>) {
  const target = (e.target as Element).closest(".quiz-opt, summary");
  const s = window.getSelection();
  if (target && e.detail > 0 && s && !s.isCollapsed && target.contains(s.anchorNode)) e.preventDefault();
}

/**
 * Keys on the question on the paper: A–D choose anywhere in it, Enter chooses the focused option. In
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

/** How a question stands in the question list. */
export type NavState = "right" | "wrong" | "answered" | null;

/**
 * The question list: every question's number, by part, as a compact grid that holds a hundred at a glance. A number
 * shows how its question stands by its fill, with a corner mark when it is wrong or flagged (in words for screen readers) and goes
 * to it. The current one is ringed and kept in view.
 */
export function QuestionNav({ parts, number, current, stateOf, isFlagged, onGo }: { parts: readonly NumberedPart[]; number: ReadonlyMap<string, number>; current?: string; stateOf: (id: string) => NavState; isFlagged?: (id: string) => boolean; onGo: (id: string) => void }) {
  const t = useMessages(workText).quiz;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = root.current;
    const cell = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!box || !cell) return;
    const a = cell.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (a.top < b.top + 8) box.scrollTop -= b.top - a.top + 24;
    else if (a.bottom > b.bottom - 8) box.scrollTop += a.bottom - b.bottom + 24;
  }, [current]);
  const words = { right: t.stateRight, wrong: t.stateWrong, answered: t.stateAnswered };
  return (
    <div className="qnav" ref={root}>
      {parts.map((p) => (
        <div key={p.n} className="qnav__part" role="group" aria-label={p.topic ?? t.part(p.n)}>
          {parts.length > 1 ? (
            <p className="qnav__name" title={p.topic} translate={p.topic ? "no" : undefined}>
              {p.topic ?? t.otherQuestions}
            </p>
          ) : null}
          <div className="qnav__grid">
            {p.questions.map((q) => {
              const state = stateOf(q.id);
              const flag = !!isFlagged?.(q.id);
              const Mark = flag ? FlagIcon : state === "wrong" ? XIcon : null;
              return (
                <button key={q.id} type="button" className={clsx("qnav__q num", state && `is-${state}`, flag && "is-flagged")} aria-current={q.id === current || undefined} onClick={() => onGo(q.id)}>
                  <span className="sr-only">{t.goTo} </span>
                  {number.get(q.id)}
                  <span className="sr-only">
                    {state ? words[state] : null}
                    {flag ? t.stateFlagged : null}
                  </span>
                  {Mark ? (
                    <span className="qnav__mark" aria-hidden>
                      <Mark />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** An option's letter; once it is checked, a tick on the right one and a cross on a wrong pick. */
export function OptionKey({ index, state }: { index: number; state?: "right" | "wrong" }) {
  return (
    <span className="quiz-opt__key" aria-hidden>
      {state === "right" ? <CheckIcon className="i" /> : state === "wrong" ? <XIcon className="i" /> : QUIZ_KEYS[index]}
    </span>
  );
}

/** What an option turned out to be, in words. Picked and right needs none to be seen: the fill and the tick say it. */
export function OptionMark({ right, picked }: { right: boolean; picked: boolean }) {
  const t = useMessages(workText).quiz;
  return (
    <span className={clsx("quiz-opt__mark", right && picked && "sr-only")} translate="yes">
      {right ? (picked ? t.yourAnswerRight : t.rightAnswer) : t.yourAnswer}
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
      <QuoteIcon className="i i-sm" aria-hidden />
      <span className="work-source__name" translate="no">
        {source.label}
      </span>
      <ArrowUpRightIcon className="i i-sm work-source__go" aria-hidden />
    </button>
  );
}

/**
 * Where a question comes from, where its source goes: the cited passage — only its name behind a shared link, where no
 * document opens — or, for a question written without a document (its answer-key line ends with no link), the tag saying it
 * is general knowledge. `onOpen`: the document stands beside the paper (a sample), so the name leads to its passage there.
 */
export function QuestionSource({ source, onOpen }: { source?: QuizSource; onOpen?: () => void }) {
  const t = useMessages(workText).quiz;
  if (source?.href) return <SourceButton source={source} />;
  if (source) {
    const name = (
      <>
        <QuoteIcon className="i i-xs" aria-hidden />
        <span className="truncate" translate="no">
          {source.label}
        </span>
      </>
    );
    return onOpen ? (
      <button type="button" className="quiz-src" aria-label={t.openSource(source.label)} onClick={onOpen}>
        {name}
      </button>
    ) : (
      <span className="quiz-src">{name}</span>
    );
  }
  return (
    <span className="quiz-general" title={t.generalKnowledgeTip} translate="yes">
      <GlobeIcon className="i i-sm" aria-hidden />
      <span>{t.generalKnowledge}</span>
    </span>
  );
}

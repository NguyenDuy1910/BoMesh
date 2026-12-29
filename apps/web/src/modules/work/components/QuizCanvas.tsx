"use client";

import { Button, Spinner } from "@heroui/react";
import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { confirm, IconButton, StatusChip, toast } from "@/components/ui";
import { AlertCircleIcon, CheckIcon, PencilIcon, RefreshIcon, StopIcon } from "@/components/ui/icons";
import { flowText } from "@/i18n/messages/flow";
import { workText } from "@/i18n/messages/work";
import { announce } from "@/lib/announce";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { flowSteps } from "@/modules/flow";

import { canvasNow, writtenCount, type CanvasNow, type CanvasQuestion } from "../canvas";
import type { Artifact } from "../model";
import { useArtifactText } from "../queries";
import { useInk } from "../useInk";
import { useQuizCanvas } from "../useQuizCanvas";
import { MathText } from "./MathText";
import { QuestionSource, scrollTo } from "./paper";
import { InkText, Pen, usePenRest } from "./Pen";
import { AnsweredQuestion, KeyToggle, QuestionEditor, ReplaceForm, useKeyShown, type EditState } from "./QuizView";

/** The code of a cancelled operation (google.rpc): the person's own Stop, not a failure. */
const CANCELLED = 1;
/** Keys that scroll a page; pressing one takes the page back from Follow. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** Why the page must keep the canvas although the quiz is finished: a question open in its form, or the pen still at it
 *  (writing, or waiting for the finished page to be read, so nothing blinks in between). */
export type CanvasHold = "edit" | "pen" | null;

/**
 * A quiz while it is written (preview `liveView`): a sheet of paper with the frame first — how many questions, how
 * hard, its parts — and a line per question. A pen writes each question the server stores, then its options appear;
 * the right answers, explanations and sources stay off the page until asked for. Its owner reads, edits, and asks for another question
 * meanwhile; stopping keeps what is written, Continue writing goes on from it. Stop is not here: it is the message box's
 * in the conversation that asked for the quiz, and the top row's on its own page. The page never scrolls by itself:
 * once the pen is out of sight Follow floats up, and keeps it in view until the person scrolls. `onHold`: why the page keeps this view even when
 * the quiz has been finished under it.
 */
export function QuizCanvas({ artifact: a, onHold }: { artifact: Artifact; onHold?: (held: CanvasHold) => void }) {
  const w = useMessages(workText);
  const t = w.live;
  const f = useMessages(flowText);
  const { state, run, generating, goOn, edit, again, hold } = useQuizCanvas(a);
  const [open, setOpen] = useState<EditState | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLElement>(null);
  const finished = !generating && !!a.revision;
  const now = canvasNow(state, run.steps, generating ? "generating" : finished ? "finished" : "stopped");
  const interrupted = now.kind === "stopped" && !!run.operation?.error && run.operation.error.code !== CANCELLED;
  const [shown, setShown] = useKeyShown(false);
  const pen = useRef<HTMLSpanElement>(null);
  const { ink, done: inked } = useInk(state.questions, generating || finished);
  /** The place under the pen, else the one the assistant is at (before its first question, the first): where the pen waits. */
  const inking = ink.queue[0];
  const next = inking ?? (now.kind === "writing" || now.kind === "rewriting" ? state.questions[now.n - 1] : now.kind === "preparing" ? state.questions.find((q) => !q.question) : undefined)?.key;
  const waiting = state.questions.reduce((sum, q) => (q.question && q.key !== inking && ink.queue.includes(q.key) ? sum + q.question.q.length : sum), 0);
  usePenRest(pen, !!inking);
  const follow = useFollow(root, next);
  const text = useArtifactText(finished ? a : undefined);
  const held = open ? "edit" : inking || generating || (finished && text.isPending) ? "pen" : null;
  useEffect(() => onHold?.(held), [onHold, held]);
  useSaid(now, writtenCount(state));

  // Before the first question: the step the run is at (a document it reads, the search), as everywhere else.
  const step = [...flowSteps(f, run.steps, () => undefined)].reverse().find((s) => s.live)?.label;
  /* While the pen writes, the line says what the pen writes: the assistant may be further already. */
  const at = state.questions.findIndex((q) => q.key === inking) + 1;
  const line = at ? (inking in ink.dry ? t.rewriting(at) : t.writing({ n: at, total: state.requested })) : finished && !open ? t.saving : lineOf(t, now, interrupted, step ?? w.run.making({ noun: w.kinds.QUIZ.noun }));
  const written = writtenCount(state) > 0;
  // How many is said by the line above it, and by the numbers on the page.
  const facts = [state.difficulty ? w.quiz.difficulties[state.difficulty] : "", t.scored].filter(Boolean);

  const attempt = async (work: () => Promise<unknown>, failure?: string) => {
    setBusy(true);
    try {
      await work();
      return true;
    } catch (error) {
      toast(failure ?? errorMessage(error), { tone: "danger", ...(failure ? { description: errorMessage(error) } : {}) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const openForm = (q: CanvasQuestion) => {
    const now = q.question;
    setAsking(null);
    setOpen({ id: q.key, isNew: false, q: now?.q ?? "", options: now?.options ?? ["", "", "", ""], answer: Math.max(0, now?.answer ?? 0), explain: now?.explain ?? "", err: "" });
    hold(q.key);
  };
  const closeForm = () => {
    setOpen(null);
    hold(null);
  };
  const save = async (q: CanvasQuestion, form: EditState) => {
    const line = (s: string) => s.trim().replace(/\s+/g, " ");
    const saved = await attempt(() => edit(q, { q: line(form.q), options: form.options.map(line), answer: form.answer, explain: line(form.explain) }));
    // Not saved: the form stays open with what was typed.
    if (!saved) return;
    closeForm();
    toast(w.quiz.saved);
  };
  const ask = async (q: CanvasQuestion) => {
    if (q.edited && !(await confirm({ title: t.replaceEditedTitle, description: t.replaceEditedText, confirmLabel: w.quiz.replaceGo, tone: "danger" }))) return;
    if (q.question) setAsking(asking === q.key ? null : q.key);
    else void attempt(() => again(q, ""));
  };

  return (
    <section className="quiz-live" aria-label={t.label} aria-busy={generating} ref={root}>
      <div className="paper quiz-page">
        <div className="quiz-page__head">
          <div className="quiz-page__lead">
            <p className="quiz-live__now">
              {generating || held === "pen" ? <Spinner size="sm" aria-hidden /> : finished ? <CheckIcon className="i i-sm" aria-hidden /> : interrupted ? <AlertCircleIcon className="i i-sm" aria-hidden /> : <StopIcon className="i i-sm" aria-hidden />}
              <span>{line}</span>
            </p>
            <p className="quiz-live__frame">
              {facts.map((fact) => (
                <span key={fact}>{fact}</span>
              ))}
              {state.parts.length ? <span translate="no">{state.parts.join(" · ")}</span> : null}
            </p>
          </div>
          <div className="quiz-page__tools">
            {written ? <KeyToggle shown={shown} onChange={setShown} /> : null}
            {generating || finished ? null : (
              <Button size="sm" variant="primary" isPending={busy} isDisabled={!!open} onPress={() => void attempt(goOn, t.goOnFailed)}>
                <PencilIcon className="i" aria-hidden />
                {t.goOn}
              </Button>
            )}
          </div>
        </div>
        <ol className="quiz-list" translate="no">
          {state.questions.map((q, i) => (
            <li key={q.key} data-place={q.key}>
              {open?.id === q.key ? (
                <QuestionEditor key={open.id} initial={open} index={i} onSave={(form) => void save(q, form)} onCancel={closeForm} />
              ) : !q.question || (ink.queue.includes(q.key) && q.key !== inking) ? (
                <EmptyPlace question={q} n={i + 1} generating={generating} next={q.key === next} locked={!!open} onAsk={() => void ask(q)} />
              ) : (
                <Place
                  question={q}
                  n={i + 1}
                  generating={generating}
                  shown={shown}
                  locked={!!open}
                  onEdit={() => openForm(q)}
                  onAsk={() => void ask(q)}
                  writing={q.key === inking ? <InkText key={q.question.q} text={q.question.q} waiting={waiting} finished={finished} pen={pen} onDone={(text) => inked(q.key, text)} /> : null}
                  form={
                    asking === q.key ? (
                      <ReplaceForm
                        onSubmit={(note) => {
                          setAsking(null);
                          void attempt(() => again(q, note)).then((asked) => asked && announce(t.askedAgain));
                        }}
                        onCancel={() => setAsking(null)}
                      />
                    ) : null
                  }
                />
              )}
            </li>
          ))}
        </ol>
        <Pen ref={pen} />
      </div>
      {follow ? (
        <div className="quiz-live__follow">
          <Button size="sm" variant="secondary" onPress={follow}>
            <PencilIcon className="i" aria-hidden />
            {t.follow}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

type LiveText = (typeof workText)["vi"]["live"];

function lineOf(t: LiveText, now: CanvasNow, interrupted: boolean, preparing: string): string {
  switch (now.kind) {
    case "writing":
      return t.writing(now);
    case "rewriting":
      return t.rewriting(now.n);
    case "checking":
      return t.checking;
    case "saving":
      return t.saving;
    case "finished":
      return t.finished;
    case "stopped":
      return interrupted ? t.interrupted(now) : t.stopped(now);
    case "preparing":
      return preparing;
  }
}

/** A place without a question on the page yet: its number and an empty line, where the pen waits when it is the `next`. */
function EmptyPlace({ question: q, n, generating, next, locked, onAsk }: { question: CanvasQuestion; n: number; generating: boolean; next: boolean; locked: boolean; onAsk: () => void }) {
  const { live: t } = useMessages(workText);
  const failed = !q.question && q.state === "failed";
  return (
    <div className="quiz-q quiz-q--wait" aria-busy={next || undefined}>
      <div className="quiz-q__head">
        <span className="quiz-q__n">{n}</span>
        {failed ? (
          <>
            <p className="quiz-q__wait" translate="yes">
              {t.failed}
            </p>
            <Button size="sm" variant="ghost" isDisabled={locked} onPress={onAsk}>
              <RefreshIcon className="i" aria-hidden />
              {t.retry}
            </Button>
          </>
        ) : (
          <>
            <span className="sr-only" translate="yes">
              {next ? t.writingThis : generating || q.question ? t.waiting : t.notWritten}
            </span>
            <span className="quiz-page__rule" data-next={next || undefined} aria-hidden />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A question on the page, with what can be done to it. `writing`: its words under the pen; its options and its buttons
 * keep their place, and appear once it is written. How it stands is said only when that is not as usual: the line above
 * the page says that the answers are being checked.
 */
function Place({ question: q, n, generating, shown, locked, writing, form, onEdit, onAsk }: { question: CanvasQuestion; n: number; generating: boolean; shown: boolean; locked: boolean; writing: ReactNode; form: ReactNode; onEdit: () => void; onAsk: () => void }) {
  const { live: t, quiz } = useMessages(workText);
  /* Written on this page just now: its options come in one after the other. What was there before is simply there. */
  const [fresh, setFresh] = useState(false);
  if (writing && !fresh) setFresh(true);
  if (!q.question) return null;
  const status = q.again
    ? { label: generating && q.state === "writing" ? t.writingAgain : t.again, tone: "accent" as const }
    : q.edited
      ? { label: t.edited, tone: "accent" as const }
      : q.kept
        ? { label: t.kept, tone: "warning" as const }
        : !generating && q.state === "checking"
          ? { label: t.unchecked, tone: "default" as const }
          : null;
  return (
    <div className={clsx("quiz-q", q.again && "is-replaced", writing ? "is-inking" : fresh && "is-inked")} aria-busy={!!writing || undefined}>
      <div className="quiz-q__head">
        <span className="quiz-q__n">{n}</span>
        <div className="quiz-q__text">{writing || <MathText text={q.question.q} />}</div>
        <div className="quiz-q__acts" role="group" aria-label={`${quiz.question} ${n}`} translate="yes">
          <IconButton icon={PencilIcon} tip={quiz.edit} size="sm" onPress={onEdit} isDisabled={locked} />
          <IconButton icon={RefreshIcon} tip={quiz.regenerate} size="sm" onPress={onAsk} isDisabled={locked || q.again} />
        </div>
      </div>
      <AnsweredQuestion question={q.question} shown={shown} />
      {shown || status ? (
        <div className="quiz-q__foot" translate="yes">
          {shown ? <QuestionSource source={q.question.source} /> : null}
          {status ? <StatusChip label={status.label} tone={status.tone} variant="tertiary" size="sm" dot /> : null}
        </div>
      ) : null}
      {form}
    </div>
  );
}

/**
 * Follow the assistant: a way to it, offered only while the place being written (`place`) is out of sight. Taking it
 * brings that place into view each time it changes, until the person scrolls: the page is theirs.
 */
function useFollow(root: React.RefObject<HTMLElement | null>, place: string | undefined): (() => void) | null {
  const [on, setOn] = useState(false);
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!on) return;
    const leave = () => setOn(false);
    const keys = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key) && !(e.target as Element).closest?.("input, textarea, button, [role='menu']")) leave();
    };
    window.addEventListener("wheel", leave, { passive: true });
    window.addEventListener("touchmove", leave, { passive: true });
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("wheel", leave);
      window.removeEventListener("touchmove", leave);
      window.removeEventListener("keydown", keys);
    };
  }, [on]);
  useEffect(() => {
    // The row stays while what it holds changes (an empty line, the pen's words, the question).
    const el = place ? root.current?.querySelector<HTMLElement>(`[data-place="${CSS.escape(place)}"]`) : null;
    if (!el) {
      setAway(false);
      return;
    }
    if (on) scrollTo(el);
    const seen = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting));
    seen.observe(el);
    return () => seen.disconnect();
  }, [on, place, root]);
  return away && !on ? () => setOn(true) : null;
}

/** Tells screen readers when the work changes — writing, checking, stopped — never each question's number. */
function useSaid(now: CanvasNow, written: number) {
  const { live: t } = useMessages(workText);
  const said = useRef<CanvasNow["kind"] | null>(null);
  useEffect(() => {
    if (said.current === now.kind) return;
    const first = said.current === null;
    said.current = now.kind;
    if (now.kind === "writing") announce(t.writingStarted);
    else if (now.kind === "checking") announce(t.checking);
    // A page opened on a stopped quiz shows it; only stopping it here is news.
    else if (now.kind === "stopped" && !first) announce(t.stopped({ done: written, total: now.total }));
  }, [now, written, t]);
}

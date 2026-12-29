"use client";

import { Button, Drawer, Modal } from "@heroui/react";
import clsx from "clsx";
import { useEffect, useState, type KeyboardEvent } from "react";

import { ArrowLeftIcon, ArrowRightIcon, CheckCircleIcon, ClockIcon, FlagIcon, GridIcon, SendIcon } from "@/components/ui/icons";
import { uiText } from "@/i18n/messages/ui";
import { workText } from "@/i18n/messages/work";
import { useMessages } from "@/lib/i18n";

import { flagged, isLocked, roundQuestions, timeLeft, unanswered, verdict, type Attempt } from "../attempt";
import { quizParts, type PaperQuestion } from "../quiz";
import { MathText } from "./MathText";
import { choiceKeys, focusQuestion, keepSelection, LAST_MS, OptionKey, OptionMark, QuestionNav, QuestionSource, type NavState } from "./paper";

interface PaperProps {
  attempt: Attempt;
  /** The whole quiz in paper order; the round asks `attempt.questions`. */
  quiz: readonly PaperQuestion[];
  onAnswer: (id: string, choice: number) => void;
  /** A Mock exam's questions can be flagged. */
  onFlag?: (id: string) => void;
  onSubmit: () => void;
  /** Asks the assistant about a question whose answer is known; absent behind a shared link. */
  onAsk?: (q: PaperQuestion) => void;
  /** The question on the card, and whether its answer is graded: what stands beside the paper follows it (a sample). */
  onShow?: (q: PaperQuestion, graded: boolean) => void;
  /** Opens a question's source beside the paper instead of only naming it. */
  onSource?: (q: PaperQuestion) => void;
}

/**
 * Taking a quiz (preview `paperView`): one question at a time, so a paper of a hundred reads like one of five. The card
 * holds the question, its options and the way to the next one; the question list beside it (a sheet from the bottom bar
 * on phones) shows how every question stands and goes to any of them. It opens on the first question not answered.
 * Practice locks an answer as it is chosen and, once it is graded, shows right or wrong with its explanation and source;
 * a Mock exam's answers change until submit, and its questions can be flagged.
 */
export function QuizPaper({ attempt, quiz, onAnswer, onFlag, onSubmit, onAsk, onShow, onSource }: PaperProps) {
  const t = useMessages(workText).quiz;
  const ui = useMessages(uiText);
  const [hideTime, setHideTime] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const qs = roundQuestions(attempt, quiz);
  const open = unanswered(attempt);
  const [at, setAt] = useState(open[0] ?? qs[0]?.id);
  const index = Math.max(0, qs.findIndex((q) => q.id === at));
  const q = qs[index];
  if (!q) return null;
  const exam = attempt.mode === "exam";
  const total = qs.length;
  const done = total - open.length;
  const parts = quizParts(qs).map((p, k) => ({ ...p, n: k + 1 }));
  const number = new Map(qs.map((x, i) => [x.id, i + 1]));
  const answered = q.id in attempt.answers;
  const last = index === total - 1;
  const primary = exam ? t.submit : t.seeResults;
  const title = attempt.round > 1 ? t.missedTitle : t.formats[attempt.mode];
  const isFlagged = (id: string) => exam && attempt.flags.includes(id);
  const go = (id: string | undefined, after?: string) => {
    if (!id) return;
    setAt(id);
    focusQuestion(after);
  };
  // Practice with every question answered goes straight to its results; otherwise what's left is listed first.
  const submit = () => {
    setSheet(false);
    if (!exam && !open.length) onSubmit();
    else setConfirming(true);
  };
  const next = () => (last ? submit() : go(qs[index + 1]?.id));
  /** Enter on an answered question goes on; the other keys answer it. */
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter" && answered && !e.defaultPrevented && !(e.target as Element).closest("button, a")) {
      e.preventDefault();
      next();
      return;
    }
    choiceKeys(e, !exam);
  };
  const stateOf = (id: string): NavState => {
    const v = verdict(attempt, { id });
    if (v === "unanswered") return null;
    return isLocked(attempt, id) && v !== "pending" ? v : "answered";
  };
  const clock = <QuizClock attempt={attempt} hidden={hideTime} onToggle={() => setHideTime((h) => !h)} />;
  const topic = parts.length > 1 ? q.topic?.trim() : undefined;

  return (
    <>
      <div className="quiz-paper">
        <article className="paper paper--one" aria-label={title} onKeyDown={keys}>
          <header className="paper__head">
            <p className="paper__at num">{t.questionOf({ n: index + 1, total })}</p>
            {topic ? (
              <span className="paper__meta truncate" title={topic} translate="no">
                {topic}
              </span>
            ) : null}
            {exam ? (
              // A toggle keeps one name; pressed is a filled pill, and the question list repeats the flag.
              <button type="button" className={clsx("pq__flag", isFlagged(q.id) && "is-on")} aria-pressed={isFlagged(q.id)} onClick={() => onFlag?.(q.id)}>
                <FlagIcon className="i i-sm" aria-hidden />
                <span>{t.flag}</span>
              </button>
            ) : null}
            <span className="paper__track" aria-hidden>
              <span style={{ width: `${(done / total) * 100}%` }} />
            </span>
          </header>
          <PaperItem key={q.id} q={q} attempt={attempt} onAnswer={onAnswer} onAsk={onAsk} onShow={onShow} onSource={onSource} />
          <footer className="paper__foot">
            <Button variant="ghost" isDisabled={index === 0} onPress={() => go(qs[index - 1]?.id)}>
              <ArrowLeftIcon className="i" aria-hidden />
              {t.previous}
            </Button>
            <Button variant={answered ? "primary" : "secondary"} onPress={next}>
              {last ? primary : t.next}
              {last ? null : <ArrowRightIcon className="i" aria-hidden />}
            </Button>
          </footer>
        </article>
        <aside className="quiz-sheet" aria-labelledby="quiz-sheet-h">
          <div className="quiz-sheet__head">
            <h2 className="quiz-sheet__title" id="quiz-sheet-h">
              {t.questions}
            </h2>
            <span className="sr-only">{t.answeredOf({ done, total })}</span>
          </div>
          {clock}
          <QuestionNav parts={parts} number={number} current={q.id} stateOf={stateOf} isFlagged={isFlagged} onGo={(id) => go(id)} />
          <Button variant={!open.length ? "primary" : exam ? "secondary" : "ghost"} className="quiz-sheet__submit" onPress={submit}>
            {primary}
          </Button>
        </aside>
      </div>

      <div className="quiz-mbar" role="group" aria-label={t.questions}>
        {clock}
        <Button variant="secondary" isIconOnly aria-label={t.previous} isDisabled={index === 0} onPress={() => go(qs[index - 1]?.id)}>
          <ArrowLeftIcon className="i" aria-hidden />
        </Button>
        <Button variant="secondary" className="quiz-mbar__sheet" aria-haspopup="dialog" onPress={() => setSheet(true)}>
          <GridIcon className="i" aria-hidden />
          <span className="num">{t.answeredOf({ done, total })}</span>
        </Button>
        <Button variant={answered ? "primary" : "secondary"} onPress={next}>
          {last ? primary : t.nextShort}
        </Button>
      </div>
      <Drawer.Backdrop isOpen={sheet} onOpenChange={setSheet}>
        <Drawer.Content placement="bottom" className="popover-sheet quiz-sheet-drawer">
          <Drawer.Dialog aria-label={t.questions}>
            <Drawer.Header>
              <Drawer.Heading>{t.questions}</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body className="quiz-sheet--pop">
              <QuestionNav
                parts={parts}
                number={number}
                current={q.id}
                stateOf={stateOf}
                isFlagged={isFlagged}
                onGo={(id) => {
                  setSheet(false);
                  go(id, ".quiz-sheet-drawer");
                }}
              />
            </Drawer.Body>
            <Drawer.Footer>
              <Button slot="close" variant="ghost">
                {ui.close}
              </Button>
              <Button variant={open.length ? "secondary" : "primary"} onPress={submit}>
                {primary}
              </Button>
            </Drawer.Footer>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      <SubmitDialog
        isOpen={confirming}
        attempt={attempt}
        qs={qs}
        onClose={() => setConfirming(false)}
        onGo={(id) => {
          setConfirming(false);
          go(id, ".quiz-submit");
        }}
        onSubmit={() => {
          setConfirming(false);
          onSubmit();
        }}
      />
    </>
  );
}

/* ═══════════════ The question ═══════════════ */

function PaperItem({ q, attempt, onAnswer, onAsk, onShow, onSource }: { q: PaperQuestion; attempt: Attempt } & Pick<PaperProps, "onAnswer" | "onAsk" | "onShow" | "onSource">) {
  const t = useMessages(workText).quiz;
  const ans = attempt.answers[q.id];
  const locked = isLocked(attempt, q.id);
  /** What grading said, once the locked answer is graded (until then it shows as picked). */
  const grade = locked ? attempt.grades[q.id] : undefined;
  const right = verdict(attempt, q) === "right";
  const graded = !!grade;
  useEffect(() => {
    onShow?.(q, graded);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- told when the question or its verdict changes
  }, [q.id, graded]);
  return (
    <div className={clsx("pq", grade && (right ? "is-right" : "is-wrong"))} id={`pq-${q.id}`} onClickCapture={keepSelection}>
      <p className="pq__q" id={`pq-${q.id}-q`} tabIndex={-1} translate="no">
        <MathText text={q.q} />
      </p>
      <div className="quiz-opts" role="radiogroup" aria-labelledby={`pq-${q.id}-q`} translate="no">
        {q.options.map((o, j) => {
          const picked = ans === j;
          const state = grade ? (j === grade.answer ? "is-correct" : picked ? "is-wrong" : "is-dim") : picked ? "is-picked" : "";
          return (
            <label key={j} className={clsx("quiz-opt", state)}>
              <input type="radio" name={`pq-${q.id}`} value={j} checked={picked} aria-disabled={locked || undefined} onChange={() => onAnswer(q.id, j)} />
              <OptionKey index={j} state={grade && (j === grade.answer ? "right" : picked ? "wrong" : undefined)} />
              <span className="quiz-opt__text">
                <MathText text={o} />
              </span>
              {grade && (j === grade.answer || picked) ? <OptionMark right={j === grade.answer} picked={picked} /> : null}
            </label>
          );
        })}
      </div>
      {grade ? (
        <div className={clsx("quiz-feedback", right ? "is-right" : "is-wrong")}>
          <p className="quiz-feedback__title">{right ? t.right : grade.explain ? t.notQuiteWhy : t.notQuitePlain}</p>
          {grade.explain ? (
            <p className="quiz-feedback__why" translate="no">
              <MathText text={grade.explain} />
            </p>
          ) : null}
          <div className="quiz-feedback__foot">
            <QuestionSource source={grade.source} onOpen={onSource && (() => onSource(q))} />
            {onAsk ? (
              <button type="button" className="link-button" onClick={() => onAsk(q)}>
                {t.askThis}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ═══════════════ Countdown ═══════════════ */

/** The time on the clock, redrawn every second while it runs (the attempt computes it from timestamps). */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/**
 * The countdown (preview `timerHtml`): it can be hidden until the last five minutes, then it stays, in the warning tone
 * with its words unchanged. Not a live region: only five minutes left and time up are announced (QuizTake).
 */
function QuizClock({ attempt, hidden, onToggle }: { attempt: Attempt; hidden: boolean; onToggle: () => void }) {
  const t = useMessages(workText).quiz;
  const now = useNow(attempt.limitMs !== null && attempt.runningSince !== null);
  const left = timeLeft(attempt, now);
  if (left === null) return null;
  const last = left <= LAST_MS;
  const off = hidden && !last;
  const s = Math.ceil(left / 1000);
  const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return (
    <div className={clsx("quiz-time", last && "is-last")}>
      <ClockIcon className="i i-sm" aria-hidden />
      {off ? (
        <span className="quiz-time__text">{t.timeHidden}</span>
      ) : (
        <span className="quiz-time__text" role="timer" translate="no">
          {t.left(clock)}
        </span>
      )}
      {last ? null : (
        <button type="button" className="link-button quiz-time__toggle" aria-label={off ? t.showTime : t.hideTime} onClick={onToggle}>
          {off ? t.show : t.hide}
        </button>
      )}
    </div>
  );
}

/* ═══════════════ Submit ═══════════════ */

/** Submit (preview `M['quiz-submit']`): the questions still open and, in a Mock exam, the flagged ones, each a link back; then confirm. */
function SubmitDialog({ isOpen, attempt, qs, onClose, onGo, onSubmit }: { isOpen: boolean; attempt: Attempt; qs: readonly PaperQuestion[]; onClose: () => void; onGo: (id: string) => void; onSubmit: () => void }) {
  const t = useMessages(workText).quiz;
  const ui = useMessages(uiText);
  const exam = attempt.mode === "exam";
  const byId = new Map(qs.map((q, i) => [q.id, { q, n: i + 1 }]));
  const open = unanswered(attempt).flatMap((id) => byId.get(id) ?? []);
  const marked = exam ? flagged(attempt).flatMap((id) => byId.get(id) ?? []) : [];
  const Icon = exam ? SendIcon : CheckCircleIcon;
  // Initial focus: the first question still open (the likely next step), else Keep working; never Submit itself.
  const group = (label: string, items: { q: PaperQuestion; n: number }[], focusFirst = false) =>
    items.length ? (
      <div className="quiz-left">
        <p className="quiz-left__label">
          {label}
          <span className="quiz-left__count num">{items.length}</span>
        </p>
        <ul className="quiz-left__list">
          {items.map(({ q, n }, i) => (
            <li key={q.id}>
              <button type="button" className="quiz-left__q" autoFocus={focusFirst && i === 0} onClick={() => onGo(q.id)}>
                <span className="quiz-left__n num">{n}</span>
                <span className="quiz-left__text" translate="no">
                  <MathText text={q.q} />
                </span>
                <ArrowRightIcon className="i i-sm" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(o) => !o && onClose()}>
      <Modal.Container placement="auto" scroll="inside">
        <Modal.Dialog className="modal__dialog--sm quiz-submit">
          <Modal.CloseTrigger aria-label={ui.close} />
          <Modal.Header>
            <Modal.Icon aria-hidden>
              <Icon className="i" />
            </Modal.Icon>
            <div className="grow min-w-0">
              <Modal.Heading>{exam ? t.submitTitle : t.finishTitle}</Modal.Heading>
              <p className="modal__description">{open.length ? t.leftOpen : marked.length ? t.leftFlagged : t.noChange}</p>
            </div>
          </Modal.Header>
          {open.length || marked.length ? (
            <Modal.Body>
              <div className="quiz-lefts">
                {group(t.notAnswered, open, true)}
                {group(t.flagged, marked)}
              </div>
            </Modal.Body>
          ) : null}
          <Modal.Footer>
            <Button slot="close" variant="ghost" autoFocus={!open.length}>
              {t.keepWorking}
            </Button>
            <Button variant="primary" onPress={onSubmit}>
              {exam ? t.submit : t.seeResults}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

"use client";

import { Button, Drawer, Modal } from "@heroui/react";
import clsx from "clsx";
import { ArrowRight, CircleCheck, CircleX, Clock, Flag, LayoutGrid, Send } from "lucide-react";
import { useEffect, useState } from "react";

import { uiText } from "@/i18n/messages/ui";
import { workText } from "@/i18n/messages/work";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import { flagged, isLocked, roundQuestions, timeLeft, unanswered, verdict, type Attempt } from "../attempt";
import { QUIZ_KEYS, quizParts, type PaperQuestion } from "../quiz";
import { MathText } from "./MathText";
import { choiceKeys, goToQuestion, LAST_MS, OptionMark, PaperParts, QuestionSource } from "./paper";

interface PaperProps {
  attempt: Attempt;
  /** The whole quiz in paper order; the round asks `attempt.questions`. */
  quiz: readonly PaperQuestion[];
  onAnswer: (id: string, choice: number) => void;
  onFlag: (id: string) => void;
  onSubmit: () => void;
}

/**
 * The paper (left, scrolls with the page) and its answer sheet (right, stays in view; phones open it from a bottom bar),
 * preview `paperView`. Both write the same answers. Practice locks an answer as it is chosen and, once it is graded,
 * shows right or wrong with its explanation and source; a Mock exam's answers change until submit, and its questions
 * can be flagged.
 */
export function QuizPaper({ attempt, quiz, onAnswer, onFlag, onSubmit }: PaperProps) {
  const t = useMessages(workText).quiz;
  const ui = useMessages(uiText);
  const [hideTime, setHideTime] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const qs = roundQuestions(attempt, quiz);
  const exam = attempt.mode === "exam";
  const done = qs.length - unanswered(attempt).length;
  const parts = quizParts(qs).map((p, k) => ({ ...p, n: k + 1 }));
  const number = new Map(qs.map((q, i) => [q.id, i + 1]));
  const title = attempt.round > 1 ? t.missedTitle : t.formats[attempt.mode];
  const primary = exam ? t.submit : t.seeResults;
  // Practice with every question answered goes straight to its results; otherwise what's left is listed first.
  const submit = () => {
    setSheet(false);
    if (!exam && !unanswered(attempt).length) onSubmit();
    else setConfirming(true);
  };
  const clock = <QuizClock attempt={attempt} hidden={hideTime} onToggle={() => setHideTime((h) => !h)} />;

  return (
    <>
      <div className="quiz-paper">
        <article className="paper" aria-labelledby="paper-h">
          <header className="paper__head">
            <h2 className="paper__title" id="paper-h">
              {title}
            </h2>
            <span className="paper__meta">{plural(qs.length, "question")}</span>
          </header>
          <PaperParts
            parts={parts}
            render={(q) => <PaperItem key={q.id} q={q} n={number.get(q.id) ?? 0} attempt={attempt} onAnswer={onAnswer} onFlag={onFlag} />}
          />
        </article>
        <aside className="quiz-sheet" aria-labelledby="quiz-sheet-h">
          <div className="quiz-sheet__head">
            <h2 className="quiz-sheet__title" id="quiz-sheet-h">
              {t.answerSheet}
            </h2>
            <span className="quiz-sheet__count num">{t.answeredOf({ done, total: qs.length })}</span>
          </div>
          {clock}
          <SheetRows where="ps" attempt={attempt} qs={qs} onAnswer={onAnswer} onJump={(id) => goToQuestion(id)} />
          <div className="quiz-sheet__foot">
            <Button variant="primary" className="quiz-sheet__submit" onPress={submit}>
              {primary}
            </Button>
          </div>
        </aside>
      </div>

      <div className="quiz-mbar" role="group" aria-label={t.answerSheet}>
        {clock}
        <Button variant="secondary" size="sm" className="quiz-mbar__sheet" aria-haspopup="dialog" onPress={() => setSheet(true)}>
          <LayoutGrid className="i" aria-hidden />
          <span>{t.answerSheet}</span>
          <span className="num">
            {done}/{qs.length}
          </span>
        </Button>
        <Button variant="primary" size="sm" onPress={submit}>
          {primary}
        </Button>
      </div>
      <Drawer.Backdrop isOpen={sheet} onOpenChange={setSheet}>
        <Drawer.Content placement="bottom" className="popover-sheet quiz-sheet-drawer">
          <Drawer.Dialog aria-label={t.answerSheet}>
            <Drawer.Header>
              <Drawer.Heading>{t.answerSheet}</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body className="quiz-sheet--pop">
              <SheetRows
                where="pm"
                attempt={attempt}
                qs={qs}
                onAnswer={onAnswer}
                onJump={(id) => {
                  setSheet(false);
                  goToQuestion(id, ".quiz-sheet-drawer");
                }}
              />
            </Drawer.Body>
            <Drawer.Footer>
              <Button slot="close" variant="primary" className="popover__done">
                {ui.done}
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
        onSubmit={() => {
          setConfirming(false);
          onSubmit();
        }}
      />
    </>
  );
}

/* ═══════════════ The paper's questions ═══════════════ */

function PaperItem({ q, n, attempt, onAnswer, onFlag }: { q: PaperQuestion; n: number; attempt: Attempt; onAnswer: (id: string, choice: number) => void; onFlag: (id: string) => void }) {
  const t = useMessages(workText).quiz;
  const exam = attempt.mode === "exam";
  const ans = attempt.answers[q.id];
  const locked = isLocked(attempt, q.id);
  /** What grading said, once the locked answer is graded (until then it shows as picked). */
  const grade = locked ? attempt.grades[q.id] : undefined;
  const right = verdict(attempt, q) === "right";
  const isFlagged = exam && attempt.flags.includes(q.id);
  return (
    <li className={clsx("pq", grade && (right ? "is-right" : "is-wrong"))} id={`pq-${q.id}`} onKeyDown={(e) => choiceKeys(e, !exam)}>
      <div className="pq__head">
        <span className="pq__n" id={`pq-${q.id}-n`}>
          <span className="sr-only">{t.question} </span>
          {n}
        </span>
        <p className="pq__q" id={`pq-${q.id}-q`} translate="no">
          <MathText text={q.q} />
        </p>
        {exam ? (
          // A toggle keeps one name; pressed is a filled pill, and the sheet repeats the flag.
          <button type="button" className={clsx("pq__flag", isFlagged && "is-on")} aria-pressed={isFlagged} onClick={() => onFlag(q.id)}>
            <Flag className="i i-sm" aria-hidden />
            <span>{t.flag}</span>
          </button>
        ) : null}
      </div>
      <div className="quiz-opts" role="radiogroup" aria-labelledby={`pq-${q.id}-n pq-${q.id}-q`} translate="no">
        {q.options.map((o, j) => {
          const picked = ans === j;
          const state = grade ? (j === grade.answer ? "is-correct" : picked ? "is-wrong" : "is-dim") : picked ? "is-picked" : "";
          return (
            <label key={j} className={clsx("quiz-opt", state)}>
              <input type="radio" name={`pq-${q.id}`} value={j} checked={picked} aria-disabled={locked || undefined} onChange={() => onAnswer(q.id, j)} />
              <span className="quiz-opt__key" aria-hidden>
                {QUIZ_KEYS[j]}
              </span>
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
          <p className="quiz-feedback__title">
            {right ? <CircleCheck className="i i-sm" aria-hidden /> : <CircleX className="i i-sm" aria-hidden />}
            <span>{right ? t.right : t.notQuite(QUIZ_KEYS[grade.answer])}</span>
          </p>
          {grade.explain ? (
            <p className="quiz-feedback__why" translate="no">
              <MathText text={grade.explain} />
            </p>
          ) : null}
          <QuestionSource source={grade.source} />
        </div>
      ) : null}
    </li>
  );
}

/* ═══════════════ Answer sheet ═══════════════ */

/**
 * One row per question: its number (goes to it), A–D, and its state as an icon with words for screen readers. `where`
 * keeps radio names apart (the sheet beside the paper, the phone's bottom sheet).
 */
function SheetRows({ where, attempt, qs, onAnswer, onJump }: { where: string; attempt: Attempt; qs: readonly PaperQuestion[]; onAnswer: (id: string, choice: number) => void; onJump: (id: string) => void }) {
  const t = useMessages(workText).quiz;
  const exam = attempt.mode === "exam";
  return (
    <ol className="qs">
      {qs.map((q, i) => {
        const ans = attempt.answers[q.id];
        const locked = isLocked(attempt, q.id);
        const grade = locked ? attempt.grades[q.id] : undefined;
        const ok = !!grade && verdict(attempt, q) === "right";
        const isFlagged = exam && attempt.flags.includes(q.id);
        const State = grade ? (ok ? CircleCheck : CircleX) : isFlagged ? Flag : null;
        const stateText = grade ? (ok ? t.stateRight : t.stateWrong) : isFlagged ? t.stateFlagged : "";
        return (
          <li
            key={q.id}
            className={clsx("qs__row", ans !== undefined && "is-done", ok && "is-right", grade && !ok && "is-wrong", isFlagged && "is-flagged")}
            onKeyDown={(e) => choiceKeys(e, !exam)}
          >
            <button type="button" className="qs__n" onClick={() => onJump(q.id)}>
              <span className="sr-only">{t.goTo} </span>
              {i + 1}
              {stateText ? <span className="sr-only">{stateText}</span> : null}
            </button>
            <span className="qs__opts" role="radiogroup" aria-label={t.answerTo(i + 1)}>
              {q.options.map((_, j) => {
                const picked = ans === j;
                const cls = grade ? (j === grade.answer ? (picked ? "is-correct" : "is-key") : picked ? "is-wrong" : "") : picked ? "is-picked" : "";
                return (
                  <label key={j} className={clsx("qs__b", cls)}>
                    <input
                      type="radio"
                      name={`${where}-${q.id}`}
                      value={j}
                      checked={picked}
                      aria-disabled={locked || undefined}
                      aria-label={QUIZ_KEYS[j]}
                      onChange={() => onAnswer(q.id, j)}
                    />
                    <span aria-hidden>{QUIZ_KEYS[j]}</span>
                  </label>
                );
              })}
            </span>
            <span className="qs__state" aria-hidden>
              {State ? <State className="i i-sm" /> : null}
            </span>
          </li>
        );
      })}
    </ol>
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
      <Clock className="i i-sm" aria-hidden />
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
function SubmitDialog({ isOpen, attempt, qs, onClose, onSubmit }: { isOpen: boolean; attempt: Attempt; qs: readonly PaperQuestion[]; onClose: () => void; onSubmit: () => void }) {
  const t = useMessages(workText).quiz;
  const ui = useMessages(uiText);
  const exam = attempt.mode === "exam";
  const byId = new Map(qs.map((q, i) => [q.id, { q, n: i + 1 }]));
  const open = unanswered(attempt).flatMap((id) => byId.get(id) ?? []);
  const marked = exam ? flagged(attempt).flatMap((id) => byId.get(id) ?? []) : [];
  const Icon = exam ? Send : CircleCheck;
  const back = (id: string) => {
    onClose();
    goToQuestion(id, ".quiz-submit");
  };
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
              <button type="button" className="quiz-left__q" autoFocus={focusFirst && i === 0} onClick={() => back(q.id)}>
                <span className="quiz-left__n num">{n}</span>
                <span className="quiz-left__text" translate="no">
                  <MathText text={q.q} />
                </span>
                <ArrowRight className="i i-sm" aria-hidden />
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

"use client";

import { Button, Input, Label, ProgressBar, Skeleton, TextArea, TextField } from "@heroui/react";
import { ArrowLeft, ArrowRight, BookOpen, Check, CircleCheck, CircleX, EyeOff, List, Pencil, Play, Plus, RefreshCw, RotateCcw, Send, Trash2, TriangleAlert, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Callout, confirm, EmptyState, ErrorState, IconButton, ItemIcon, Section, SkeletonRows, Tip, toast } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId } from "@/lib/api/client";
import { pct, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { isSpaceStaff, newWorkHref, workflowsFor } from "../kinds";
import { parseQuiz, QUIZ_KEYS, serializeQuiz, type QuizQuestion } from "../model";
import { useArtifactText } from "../queries";
import type { WorkViewProps } from "./WorkItemPage";
import { WorkMarkdown } from "./WorkMarkdown";

/** "Publish to <space>" for a staff quiz still private (preview `quizActions`). Publishing shares it with the space. */
export function QuizActions({ artifact: a, canEdit, space, actions }: WorkViewProps) {
  const t = useMessages(workText).quiz;
  if (!canEdit || !space || !isSpaceStaff(space) || a.audience === "SPACE") return null;
  const publish = async () => {
    const ok = await confirm({
      title: t.publishTitle({ space: space.displayName }),
      description: t.publishText({ space: space.displayName }),
      confirmLabel: t.publish,
      tone: "accent",
    });
    if (ok) await actions.setAudience("SPACE", t.published({ space: space.displayName }));
  };
  return (
    <Button variant="primary" onPress={() => void publish()} isDisabled={a.state !== "ACTIVE"}>
      <Send className="i" aria-hidden />
      {t.publishTo({ space: space.displayName })}
    </Button>
  );
}

/** Quiz: answer key for the teaching team, take flow for learners (preview `renderQuiz`). */
export function QuizView(props: WorkViewProps) {
  const { artifact: a, canEdit, space } = props;
  const text = useArtifactText(a);
  const w = useMessages(workText);
  if (text.isPending && a.revision) return <SkeletonRows rows={6} />;
  if (text.isError)
    return (a.hiddenSourceCount ?? 0) > 0 ? (
      <Callout tone="warning" icon={TriangleAlert} title={w.quiz.hiddenTitle} description={w.hiddenText} />
    ) : (
      <ErrorState error={text.error} onRetry={() => void text.refetch()} />
    );
  const qs = parseQuiz(text.data ?? "");
  if (!qs)
    return (
      <div className="stack gap-16">
        <Callout title={w.quiz.rawTitle} description={w.quiz.rawText} />
        <div className="card card--lg">
          <WorkMarkdown text={text.data ?? ""} className="guide-sec__body" />
        </div>
      </div>
    );
  if (canEdit && isSpaceStaff(space)) return <StaffView {...props} questions={qs} />;
  return <TakeFlow {...props} questions={qs} practice={canEdit} />;
}

/* ═══════════════ Teaching team: questions with the answer key ═══════════════ */

interface EditState {
  id: string;
  isNew: boolean;
  q: string;
  options: string[];
  answer: number;
  explain: string;
  err: string;
}

function StaffView({ artifact: a, space, actions, questions }: WorkViewProps & { questions: QuizQuestion[] }) {
  const t = useMessages(workText).quiz;
  const [edit, setEdit] = useState<EditState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const published = a.audience === "SPACE";
  const generating = a.state === "GENERATING";

  const save = async (next: QuizQuestion[], summary: string) => {
    try {
      await actions.commit(serializeQuiz(next), summary);
      return true;
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
      return false;
    }
  };

  const saveEdit = async () => {
    if (!edit) return;
    if (!edit.q.trim() || edit.options.some((o) => !o.trim())) {
      setEdit({ ...edit, err: t.fillAll });
      return;
    }
    const q: QuizQuestion = { id: edit.id, q: edit.q.trim(), options: edit.options.map((o) => o.trim()), answer: edit.answer, explain: edit.explain.trim() };
    const next = edit.isNew ? [...questions, q] : questions.map((x) => (x.id === edit.id ? q : x));
    const i = next.findIndex((x) => x.id === edit.id);
    if (await save(next, edit.isNew ? t.addedSummary : t.editedSummary(i + 1))) {
      setEdit(null);
      toast(edit.isNew ? t.added : t.saved);
    }
  };
  const remove = async (i: number) => {
    if (questions.length === 1) {
      toast(t.needOne, { tone: "danger" });
      return;
    }
    const next = questions.filter((_, j) => j !== i);
    if (await save(next, t.removed(i + 1)))
      toast(t.removed(i + 1), { undo: () => void save(questions, t.restoredSummary(i + 1)) });
  };
  const regen = async (q: QuizQuestion, i: number) => {
    setBusy(q.id);
    const ok = await actions.revise(
      { instructions: `Replace only question ${i + 1} (“${q.q}”) with a different question from the materials. Keep every other question and the answer key format exactly as they are.` },
      { failure: t.replaceFailed },
    );
    setBusy(null);
    if (ok) toast(t.replaced);
  };
  const open = (q: QuizQuestion | null) =>
    setEdit(
      q
        ? { id: q.id, isNew: false, q: q.q, options: [...q.options, "", "", "", ""].slice(0, 4), answer: Math.max(0, q.answer), explain: q.explain, err: "" }
        : { id: `q${Date.now()}`, isNew: true, q: "", options: ["", "", "", ""], answer: 0, explain: "", err: "" },
    );

  return (
    <>
      <div className="quiz-status">
        {published ? (
          <>
            <Users className="i i-sm" aria-hidden />
            <span>
              {t.publishedToLead} <span translate="no">{space?.displayName}</span>
            </span>
          </>
        ) : (
          <>
            <EyeOff className="i i-sm" aria-hidden />
            <span>{t.draftStatus}</span>
          </>
        )}
      </div>
      <div className="quiz-list" translate="no">
        {questions.map((q, i) =>
          edit && edit.id === q.id ? (
            <QuestionEditor key={q.id} state={edit} index={i} onChange={setEdit} onSave={() => void saveEdit()} onCancel={() => setEdit(null)} />
          ) : busy === q.id ? (
            <div key={q.id} className="card quiz-q" aria-busy="true">
              <Skeleton className="skeleton--line" style={{ width: "70%" }} />
              <Skeleton className="skeleton--line" style={{ width: "45%" }} />
              <Skeleton className="skeleton--line" style={{ width: "55%" }} />
            </div>
          ) : (
            <div key={q.id} className="card quiz-q">
              <div className="quiz-q__head">
                <span className="quiz-q__n">{i + 1}</span>
                <div className="quiz-q__text">{q.q}</div>
                <div className="quiz-q__acts" translate="yes">
                  <IconButton icon={Pencil} tip={t.edit} size="sm" onPress={() => open(q)} isDisabled={!!edit || generating} />
                  <IconButton icon={RefreshCw} tip={t.regenerate} size="sm" onPress={() => void regen(q, i)} isDisabled={!!edit || !!busy || generating} />
                  <IconButton icon={Trash2} tip={t.remove} size="sm" onPress={() => void remove(i)} isDisabled={!!edit || generating} />
                </div>
              </div>
              <ol className="quiz-key">
                {q.options.map((o, j) => (
                  <li key={j} className={`quiz-key__opt${j === q.answer ? " is-correct" : ""}`}>
                    <span className="quiz-opt__key">{QUIZ_KEYS[j]}</span>
                    <span className="grow">{o}</span>
                    {j === q.answer ? (
                      <span className="quiz-key__tag" translate="yes">
                        <Check className="i i-sm" aria-hidden />
                        {t.correct}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
              {q.explain ? <div className="quiz-q__explain">{q.explain}</div> : null}
              {q.answer < 0 ? (
                <div className="quiz-q__foot" translate="yes">
                  <span className="t-xs muted">{t.noAnswer}</span>
                </div>
              ) : null}
            </div>
          ),
        )}
        {edit?.isNew ? <QuestionEditor state={edit} index={questions.length} onChange={setEdit} onSave={() => void saveEdit()} onCancel={() => setEdit(null)} /> : null}
      </div>
      {edit ? null : (
        <div className="quiz-add">
          <Button variant="tertiary" onPress={() => open(null)} isDisabled={generating}>
            <Plus className="i" aria-hidden />
            {t.addQuestion}
          </Button>
        </div>
      )}
    </>
  );
}

function QuestionEditor({ state: e, index, onChange, onSave, onCancel }: { state: EditState; index: number; onChange: (s: EditState) => void; onSave: () => void; onCancel: () => void }) {
  const t = useMessages(workText).quiz;
  const missing = e.err ? e.options.map((o) => !o.trim()) : [];
  return (
    <div className="card quiz-q quiz-q--edit" translate="yes">
      <div className="t-subheading">{e.isNew ? t.newQuestion : t.editQuestion(index + 1)}</div>
      <TextField className="field" value={e.q} onChange={(q) => onChange({ ...e, q, err: "" })} isInvalid={!!e.err && !e.q.trim()} isRequired autoFocus>
        <Label>{t.question}</Label>
        <TextArea rows={2} translate="no" />
      </TextField>
      <div className="field">
        <span className="label">
          {t.answers}<span className="label__req" aria-hidden="true">*</span>
        </span>
        <div className="quiz-edit__opts">
          {e.options.map((o, j) => (
            <div key={j} className="quiz-edit__opt">
              <Tip content={t.markCorrect}>
                <button
                  type="button"
                  className={`quiz-edit__key${e.answer === j ? " is-on" : ""}`}
                  aria-pressed={e.answer === j}
                  aria-label={t.markAnswer(QUIZ_KEYS[j])}
                  onClick={() => onChange({ ...e, answer: j })}
                >
                  {e.answer === j ? <Check className="i i-sm" aria-hidden /> : QUIZ_KEYS[j]}
                </button>
              </Tip>
              <TextField
                aria-label={t.answer(QUIZ_KEYS[j])}
                value={o}
                onChange={(v) => onChange({ ...e, options: e.options.map((x, k) => (k === j ? v : x)), err: "" })}
                isInvalid={missing[j]}
                className="grow"
              >
                <Input placeholder={t.answer(QUIZ_KEYS[j])} translate="no" />
              </TextField>
            </div>
          ))}
        </div>
        <div className="description">{t.markHelp}</div>
      </div>
      <TextField className="field" value={e.explain} onChange={(explain) => onChange({ ...e, explain })}>
        <Label>
          {t.explanation} <span className="label__opt">{t.optional}</span>
        </Label>
        <TextArea rows={2} translate="no" />
        <span className="description">{t.explanationHelp}</span>
      </TextField>
      {e.err ? (
        <div className="field-error" role="alert">
          <X className="i" aria-hidden />
          <span>{e.err}</span>
        </div>
      ) : null}
      <div className="quiz-edit__foot">
        <span className="grow" />
        <Button variant="ghost" onPress={onCancel}>
          {t.cancel}
        </Button>
        <Button variant="primary" onPress={onSave}>
          {t.save}
        </Button>
      </div>
    </div>
  );
}

/* ═══════════════ Learners: take the quiz ═══════════════ */

interface Attempt {
  answers: (number | null)[];
  score: number;
}

function TakeFlow({ artifact: a, space, questions: qs, practice }: WorkViewProps & { questions: QuizQuestion[]; practice: boolean }) {
  const t = useMessages(workText);
  const router = useRouter();
  const { settings } = useWorkspace();
  const [mode, setMode] = useState<"start" | "taking" | "result">("start");
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [last, setLast] = useState<Attempt | null>(null);
  const keyed = qs.filter((q) => q.answer >= 0);
  if (!keyed.length) return <EmptyState icon={List} title={t.quiz.noQuestions} boxed />;

  const n = keyed.length;
  const scroll = () => document.getElementById("scroll")?.scrollTo({ top: 0 });
  const start = () => {
    setAnswers([]);
    setI(0);
    setMode("taking");
    scroll();
  };
  const finish = (picked: (number | null)[]) => {
    const score = keyed.filter((q, j) => picked[j] === q.answer).length;
    setLast({ answers: picked, score });
    setMode("result");
    scroll();
    toast(t.quiz.scored({ score, total: n }));
  };
  const submit = async () => {
    const picked = keyed.map((_, j) => answers[j] ?? null);
    const open = picked.filter((x) => x === null).length;
    if (practice && !open) return finish(picked);
    const ok = await confirm({
      title: open ? t.quiz.submitWithOpen(open) : t.quiz.submitTitle,
      description: open ? t.quiz.openCountWrong : t.quiz.submitText,
      confirmLabel: t.quiz.submit,
      tone: "accent",
    });
    if (ok) finish(picked);
  };

  if (mode === "taking") {
    const q = keyed[Math.min(i, n - 1)];
    const ans = answers[i] ?? null;
    const locked = practice && ans !== null;
    const right = ans === q.answer;
    const answered = answers.filter((x) => x !== null && x !== undefined).length;
    return (
      <div className="card card--lg quiz-take">
        <div className="quiz-take__top">
          <span className="t-sm medium">{t.quiz.progress({ at: i + 1, total: n })}</span>
          <span className="t-sm muted num">{t.quiz.answered(answered)}</span>
        </div>
        <ProgressBar aria-label={t.quiz.progress({ at: i + 1, total: n })} value={((i + 1) / n) * 100}>
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>
        <h2 className="quiz-take__q" id="qt-label" translate="no">
          {q.q}
        </h2>
        <div className="quiz-opts" role="radiogroup" aria-labelledby="qt-label" translate="no">
          {q.options.map((o, j) => {
            const st = locked ? (j === q.answer ? "is-correct" : j === ans ? "is-wrong" : "") : "";
            return (
              <label key={j} className={`quiz-opt ${ans === j ? "is-picked" : ""} ${st}`}>
                <input
                  type="radio"
                  name={`qt-${q.id}`}
                  value={j}
                  checked={ans === j}
                  disabled={locked}
                  onChange={() => setAnswers((prev) => Object.assign([...prev], { [i]: j }))}
                />
                <span className="quiz-opt__key">{QUIZ_KEYS[j]}</span>
                <span className="quiz-opt__text">{o}</span>
                {locked && j === q.answer ? <CircleCheck className="i quiz-opt__icon" aria-hidden /> : locked && j === ans ? <CircleX className="i quiz-opt__icon" aria-hidden /> : null}
              </label>
            );
          })}
        </div>
        {locked ? (
          <div className={`quiz-feedback ${right ? "is-right" : "is-wrong"}`} role="status">
            <div className="quiz-feedback__title">
              {right ? <CircleCheck className="i i-sm" aria-hidden /> : <CircleX className="i i-sm" aria-hidden />}
              {right ? t.quiz.correct : t.quiz.notQuite(QUIZ_KEYS[q.answer])}
            </div>
            {q.explain ? <p translate="no">{q.explain}</p> : null}
          </div>
        ) : null}
        <div className="quiz-take__nav">
          <Button variant="tertiary" onPress={() => setI(Math.max(0, i - 1))} isDisabled={i === 0}>
            <ArrowLeft className="i" aria-hidden />
            {t.quiz.back}
          </Button>
          <Button variant="ghost" onPress={() => setMode(last ? "result" : "start")}>
            {t.quiz.exit}
          </Button>
          <span className="grow" />
          {i === n - 1 ? (
            <Button variant="primary" onPress={() => void submit()}>
              <Check className="i" aria-hidden />
              {practice ? t.quiz.seeResults : t.quiz.submit}
            </Button>
          ) : (
            <Button variant={ans !== null ? "primary" : "tertiary"} onPress={() => setI(i + 1)}>
              {t.quiz.next}
              <ArrowRight className="i" aria-hidden />
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (mode === "result" && last) {
    const p = pct(last.score, n);
    const missed = keyed.filter((q, j) => last.answers[j] !== q.answer);
    const msg = p >= 80 ? t.quiz.strong : p >= 50 ? t.quiz.good : t.quiz.weak;
    const canGuide = (space ? workflowsFor(settings, space) : []).some((f) => f.id === "STUDY_GUIDE");
    const short = (a.displayName ?? "").split(" — ")[0];
    return (
      <>
        <div className="card card--lg quiz-score">
          <div className="quiz-score__row">
            <div>
              <div className="t-label">{t.quiz.yourScore}</div>
              <div className="quiz-score__num num">
                {last.score}
                <span>/{n}</span>
              </div>
            </div>
            <div className="grow">
              <div className="t-subheading">{msg}</div>
              <div className="t-sm muted">
                {t.quiz.scoreLine({ pct: p, missed: missed.length })}
              </div>
            </div>
          </div>
          <ProgressBar aria-label={t.quiz.score} value={p} color={p >= 80 ? "success" : p >= 50 ? "warning" : "danger"}>
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          <div className="quiz-next">
            <div className="t-label">{t.quiz.nextStep}</div>
            <div className="row gap-8 wrap">
              {canGuide ? (
                <Button
                  variant="primary"
                  onPress={() =>
                    router.push(
                      newWorkHref({
                        workflow: "STUDY_GUIDE",
                        space: a.space ? resourceId(a.space) : undefined,
                        docs: a.sourceItems,
                        title: missed.length ? t.titles.missed(short) : t.titles.studyGuide(short),
                      }),
                    )
                  }
                >
                  <BookOpen className="i" aria-hidden />
                  {missed.length ? t.quiz.guideMissed : t.quiz.guide}
                </Button>
              ) : null}
              <Button variant="tertiary" onPress={start}>
                <RotateCcw className="i" aria-hidden />
                {t.quiz.tryAgain}
              </Button>
            </div>
          </div>
        </div>
        <Section title={t.quiz.yourAnswers}>
          <div className="quiz-list" translate="no">
            {keyed.map((q, j) => {
              const ans = last.answers[j];
              const ok = ans === q.answer;
              return (
                <div key={q.id} className="card quiz-q quiz-q--review">
                  <div className="quiz-q__head">
                    <span className={`quiz-q__n ${ok ? "is-right" : "is-wrong"}`} aria-label={ok ? t.quiz.correct : t.quiz.incorrect}>
                      {ok ? <Check className="i i-sm" aria-hidden /> : <X className="i i-sm" aria-hidden />}
                    </span>
                    <div className="quiz-q__text">
                      {j + 1}. {q.q}
                    </div>
                  </div>
                  <ol className="quiz-key">
                    {q.options.map((o, k) => (
                      <li key={k} className={`quiz-key__opt ${k === q.answer ? "is-correct" : k === ans ? "is-wrong" : ""}`}>
                        <span className="quiz-opt__key">{QUIZ_KEYS[k]}</span>
                        <span className="grow">{o}</span>
                        {k === q.answer ? (
                          <span className="quiz-key__tag" translate="yes">
                            <Check className="i i-sm" aria-hidden />
                            {k === ans ? t.quiz.yourAnswer : t.quiz.correctAnswer}
                          </span>
                        ) : k === ans ? (
                          <span className="quiz-key__tag" translate="yes">
                            <X className="i i-sm" aria-hidden />
                            {t.quiz.yourAnswer}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                  {ans === null ? (
                    <div className="t-xs muted" translate="yes">
                      {t.quiz.notAnswered}
                    </div>
                  ) : null}
                  {q.explain ? <div className="quiz-q__explain">{q.explain}</div> : null}
                </div>
              );
            })}
          </div>
        </Section>
      </>
    );
  }

  return (
    <div className="card card--lg quiz-start">
      <ItemIcon icon={practice ? Play : CircleCheck} tone="accent" />
      <div>
        <h2 className="t-heading">{practice ? t.quiz.practiceTitle : t.quiz.readyTitle}</h2>
        <p className="t-sm muted mt-4">
          {practice ? t.quiz.practiceText : t.quiz.readyText}
        </p>
      </div>
      <div className="quiz-facts">
        <span className="quiz-fact">{plural(n, "question")}</span>
        <span className="quiz-fact">{t.quiz.noTimeLimit}</span>
        {practice ? <span className="quiz-fact">{t.quiz.instantFeedback}</span> : null}
      </div>
      <div className="row gap-8 wrap">
        <Button variant="primary" onPress={start}>
          <Play className="i" aria-hidden />
          {last ? t.quiz.tryAgain : t.quiz.start}
        </Button>
        {last ? (
          <Button variant="tertiary" onPress={() => setMode("result")}>
            {t.quiz.lastResult}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

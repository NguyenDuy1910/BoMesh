"use client";

import { Button, Input, Label, Skeleton, TextArea, TextField } from "@heroui/react";
import { Check, EyeOff, Pencil, Plus, RefreshCw, Send, Trash2, TriangleAlert, Users, X } from "lucide-react";
import { useState } from "react";

import { Callout, confirm, ErrorState, IconButton, SkeletonRows, Tip, toast } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";

import { isSpaceStaff } from "../kinds";
import { useArtifactText } from "../queries";
import { parseQuiz, QUIZ_KEYS, serializeQuiz, type QuizQuestion } from "../quiz";
import { QuizTake } from "./QuizTake";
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

/** Quiz: answer key for the teaching team, the cover, paper and graded paper for everyone taking it (preview `renderQuiz`). */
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
  // A new revision starts a new attempt.
  return <QuizTake key={a.revision} {...props} questions={qs} />;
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
    // An edit keeps the question's part and source; a new question joins the last part, where it is added.
    const kept = edit.isNew ? { topic: questions.at(-1)?.topic } : questions.find((x) => x.id === edit.id);
    const q: QuizQuestion = { ...kept, id: edit.id, q: edit.q.trim(), options: edit.options.map((o) => o.trim()), answer: edit.answer, explain: edit.explain.trim() };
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

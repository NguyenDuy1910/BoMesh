"use client";

import { Button, Dropdown, Input, Label, Skeleton, TextArea, TextField } from "@heroui/react";
import { useState, type FormEvent } from "react";

import { Callout, confirm, ErrorState, IconButton, SkeletonRows, Tip, toast } from "@/components/ui";
import {
  AlertIcon,
  ArrowLeftIcon,
  CheckIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  PencilIcon,
  PlusIcon,
  RefreshIcon,
  SendIcon,
  TrashIcon,
  UsersIcon,
  XIcon,
} from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { ApiError, errorMessage } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { DownloadFormat } from "../actions";
import { isSpaceStaff } from "../kinds";
import { WRITE_MISSING } from "../canvas";
import { useArtifactText, useQuizPaper } from "../queries";
import { parseQuiz, QUIZ_KEYS, quizParts, replaceInstructions, serializeQuiz, type QuizQuestion } from "../quiz";
import { MathText } from "./MathText";
import { QuestionSource, scrollToTop } from "./paper";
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
      <SendIcon className="i" aria-hidden />
      {t.publishTo({ space: space.displayName })}
    </Button>
  );
}

/**
 * Quiz: the cover, paper and graded paper for everyone taking it (preview `renderQuiz`), from its paper without the
 * key (ReadQuizPaper, graded by GradeQuiz); the questions with their answer key — the full text, which only the owner
 * reads — for whoever may change them: the teaching team of its space always, its owner from *View and edit* on the
 * cover or the graded paper, and back.
 */
export function QuizView({ fresh, ...props }: WorkViewProps & { fresh?: boolean }) {
  const { canEdit, space } = props;
  /* Kept above the attempt (which restarts with each revision), so an edit leaves its owner in the editing view. A quiz
     just watched being written (`fresh`) opens there: its owner goes on reading the questions where they were. */
  const [editing, setEditing] = useState(!!fresh);
  if (canEdit && isSpaceStaff(space)) return <QuizText {...props} />;
  const show = (next: boolean) => {
    setEditing(next);
    scrollToTop({ focus: next ? "#quiz-edit-back" : "#quiz-edit" });
  };
  if (canEdit && editing) return <QuizText {...props} fresh={fresh} onBack={() => show(false)} />;
  return <QuizTaker {...props} onEdit={canEdit ? () => show(true) : undefined} />;
}

/** Sources the reader cannot open now withhold the quiz (its text and its paper alike). */
function HiddenQuiz() {
  const w = useMessages(workText);
  return <Callout tone="warning" icon={AlertIcon} title={w.quiz.hiddenTitle} description={w.hiddenText} />;
}

/** Taking the quiz from its paper; a new revision of the paper starts a new attempt. */
function QuizTaker(props: WorkViewProps & { onEdit?: () => void }) {
  const { artifact: a, canEdit } = props;
  const paper = useQuizPaper(a);
  if (paper.isPending && a.revision) return <SkeletonRows rows={6} />;
  if (paper.isError) {
    if ((a.hiddenSourceCount ?? 0) > 0) return <HiddenQuiz />;
    // A text that is not in the quiz form can't be taken: its owner gets it as it is, to see or repair.
    if (canEdit && paper.error instanceof ApiError && paper.error.code === "FAILED_PRECONDITION") return <QuizText {...props} />;
    return <ErrorState error={paper.error} onRetry={() => void paper.refetch()} />;
  }
  const revision = paper.data?.revision ?? "";
  return <QuizTake key={revision} {...props} paper={paper.data?.questions ?? []} revision={revision} />;
}

/** The full text with its key, for whoever may change it: the questions to edit, or the text as it is when it isn't a quiz. */
export function QuizText(props: WorkViewProps & { onBack?: () => void; fresh?: boolean }) {
  const { artifact: a } = props;
  const text = useArtifactText(a);
  const w = useMessages(workText);
  if (text.isPending && a.revision) return <SkeletonRows rows={6} />;
  if (text.isError) return (a.hiddenSourceCount ?? 0) > 0 ? <HiddenQuiz /> : <ErrorState error={text.error} onRetry={() => void text.refetch()} />;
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
  return <StaffView {...props} questions={qs} />;
}

/* ═══════════════ Questions with the answer key: the teaching team, and a quiz's owner ═══════════════ */

export interface EditState {
  id: string;
  isNew: boolean;
  q: string;
  options: string[];
  answer: number;
  explain: string;
  err: string;
}

/**
 * Every question on one sheet, its answer, explanation and source (or *General knowledge*) shown on request, each to edit, replace by a new one
 * written in its place, or delete; and Add question. Each change is a new revision (CommitArtifact; a replacement is
 * ReviseArtifact `Replace: N`). `onBack`: the owner came from the cover and goes back to it; without it this is the
 * teaching team's page, with the quiz's publication state.
 */
function StaffView({ artifact: a, space, actions, questions, onBack, fresh }: WorkViewProps & { questions: QuizQuestion[]; onBack?: () => void; fresh?: boolean }) {
  const w = useMessages(workText);
  const t = w.quiz;
  /** The question open in the editor, with the values it opens with (what is typed lives in the editor, so a key
   *  press redraws the editor alone, never the whole list of questions). */
  const [edit, setEdit] = useState<EditState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The question a new one is being asked for (how it should differ is typed in its form). */
  const [replacing, setReplacing] = useState<string | null>(null);
  const published = a.audience === "SPACE";
  const generating = a.state === "GENERATING";
  /* The teaching team checks the answers; an owner may still want to take the quiz. */
  const [shown, setShown] = useKeyShown(isSpaceStaff(space));
  const parts = quizParts(questions).flatMap((part) => part.topic ?? []);
  /* The key is one line per question: a line break typed into a field becomes a space. */
  const oneLine = (s: string) => s.trim().replace(/\s+/g, " ");

  const save = async (next: QuizQuestion[], summary: string) => {
    try {
      await actions.commit(serializeQuiz(next), summary);
      return true;
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
      return false;
    }
  };

  const saveEdit = async (edit: EditState) => {
    // An edit keeps the question's part and source; a new question joins the last part, where it is added.
    const kept = edit.isNew ? { topic: questions.at(-1)?.topic } : questions.find((x) => x.id === edit.id);
    const q: QuizQuestion = { ...kept, id: edit.id, q: oneLine(edit.q), options: edit.options.map(oneLine), answer: edit.answer, explain: oneLine(edit.explain) };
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
  const regen = async (q: QuizQuestion, i: number, note: string) => {
    setReplacing(null);
    setBusy(q.id);
    const ok = await actions.revise({ instructions: replaceInstructions(i + 1, note) }, { failure: t.replaceFailed });
    setBusy(null);
    if (ok) toast(t.replaced);
  };
  /* Places no question passed the check for: the server keeps them, and writes them on request. */
  const missing = a.quizDraft?.questions?.length ?? 0;
  const [filling, setFilling] = useState(false);
  const fill = async () => {
    setFilling(true);
    await actions.revise({ instructions: WRITE_MISSING }, { failure: t.missingFailed });
    setFilling(false);
  };
  const open = (q: QuizQuestion | null) =>
    setEdit(
      q
        ? { id: q.id, isNew: false, q: q.q, options: [...q.options, "", "", "", ""].slice(0, 4), answer: Math.max(0, q.answer), explain: q.explain, err: "" }
        : { id: `q${Date.now()}`, isNew: true, q: "", options: ["", "", "", ""], answer: 0, explain: "", err: "" },
    );

  return (
    <>
      {onBack ? (
        <div className="quiz-edit-bar">
          <Button id="quiz-edit-back" size="sm" variant={fresh ? "primary" : "ghost"} className={fresh ? undefined : "button--muted"} onPress={onBack}>
            {fresh ? null : <ArrowLeftIcon className="i" aria-hidden />}
            {fresh ? t.take : t.backToQuiz}
          </Button>
        </div>
      ) : null}
      {isSpaceStaff(space) ? (
        <div className="quiz-status">
          {published ? (
            <>
              <UsersIcon className="i i-sm" aria-hidden />
              <span>
                {t.publishedToLead} <span translate="no">{space?.displayName}</span>
              </span>
            </>
          ) : (
            <>
              <EyeOffIcon className="i i-sm" aria-hidden />
              <span>{t.draftStatus}</span>
            </>
          )}
        </div>
      ) : null}
      {missing ? (
        <Callout
          className="mb-16"
          title={t.missing(missing)}
          description={t.missingText}
          actions={
            <Button size="sm" variant="secondary" isPending={filling} isDisabled={generating || !!edit} onPress={() => void fill()}>
              {t.writeMissing}
            </Button>
          }
        />
      ) : null}
      <div className="paper quiz-page">
        <div className="quiz-page__head">
          <div className="quiz-page__lead">
            <p className="quiz-live__now">{plural(questions.length, "question")}</p>
            {parts.length ? (
              <p className="quiz-live__frame" translate="no">
                {parts.join(" · ")}
              </p>
            ) : null}
          </div>
          <div className="quiz-page__tools">
            <KeyToggle shown={shown} onChange={setShown} />
            <Dropdown>
              <IconButton icon={DownloadIcon} tip={t.download} size="sm" />
              <Dropdown.Popover placement="bottom end">
                <Dropdown.Menu aria-label={t.download} onAction={(key) => void actions.download(String(key) as DownloadFormat)}>
                  <Dropdown.Item id="word" textValue={w.item.downloadWord}>
                    <FileTextIcon className="i" aria-hidden />
                    <Label>{w.item.downloadWord}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="pdf" textValue={w.item.downloadPdf}>
                    <DownloadIcon className="i" aria-hidden />
                    <Label>{w.item.downloadPdf}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        </div>
        <div className="quiz-list" translate="no">
          {questions.map((q, i) =>
            edit && edit.id === q.id ? (
              <QuestionEditor key={q.id} initial={edit} index={i} onSave={(e) => void saveEdit(e)} onCancel={() => setEdit(null)} />
            ) : busy === q.id ? (
              <div key={q.id} className="quiz-q" aria-busy="true">
                <Skeleton className="skeleton--line" style={{ width: "70%" }} />
                <Skeleton className="skeleton--line" style={{ width: "45%" }} />
                <Skeleton className="skeleton--line" style={{ width: "55%" }} />
              </div>
            ) : (
              <div key={q.id} className="quiz-q">
                <div className="quiz-q__head">
                  <span className="quiz-q__n">{i + 1}</span>
                  <div className="quiz-q__text">
                    <MathText text={q.q} />
                  </div>
                  <div className="quiz-q__acts" translate="yes">
                    <IconButton icon={PencilIcon} tip={t.edit} size="sm" onPress={() => open(q)} isDisabled={!!edit || generating} />
                    <IconButton
                      icon={RefreshIcon}
                      tip={t.regenerate}
                      size="sm"
                      onPress={() => setReplacing(replacing === q.id ? null : q.id)}
                      isDisabled={!!edit || !!busy || generating}
                    />
                    <IconButton icon={TrashIcon} tip={t.remove} size="sm" onPress={() => void remove(i)} isDisabled={!!edit || generating} />
                  </div>
                </div>
                <AnsweredQuestion question={q} shown={shown} />
                {shown || q.answer < 0 ? (
                  <div className="quiz-q__foot" translate="yes">
                    {q.answer < 0 ? <span className="t-xs muted">{t.noAnswer}</span> : null}
                    {shown ? <QuestionSource source={q.source} /> : null}
                  </div>
                ) : null}
                {replacing === q.id ? <ReplaceForm onSubmit={(note) => void regen(q, i, note)} onCancel={() => setReplacing(null)} /> : null}
              </div>
            ),
          )}
          {edit?.isNew ? <QuestionEditor key={edit.id} initial={edit} index={questions.length} onSave={(e) => void saveEdit(e)} onCancel={() => setEdit(null)} /> : null}
        </div>
      </div>
      {edit ? null : (
        <div className="quiz-add">
          <Button variant="tertiary" onPress={() => open(null)} isDisabled={generating}>
            <PlusIcon className="i" aria-hidden />
            {t.addQuestion}
          </Button>
        </div>
      )}
    </>
  );
}

/** Showing or hiding the answers holds while the app is open, from a quiz being written to its finished page. */
let keyShown: boolean | null = null;

/** Whether a page shows its questions' right answers, explanations and sources; `initial` until the person says. */
export function useKeyShown(initial: boolean): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(keyShown ?? initial);
  return [
    shown,
    (next) => {
      keyShown = next;
      setShown(next);
    },
  ];
}

/** Show or hide the answers of the whole page. */
export function KeyToggle({ shown, onChange }: { shown: boolean; onChange: (shown: boolean) => void }) {
  const t = useMessages(workText).quiz;
  return (
    <Button size="sm" variant="ghost" onPress={() => onChange(!shown)}>
      {shown ? <EyeOffIcon className="i" aria-hidden /> : <EyeIcon className="i" aria-hidden />}
      {shown ? t.hideKey : t.showKey}
    </Button>
  );
}

/** A question's options; with `shown`, the right one marked and its explanation. */
export function AnsweredQuestion({ question: q, shown }: { question: Pick<QuizQuestion, "options" | "answer" | "explain">; shown: boolean }) {
  const t = useMessages(workText).quiz;
  const answer = shown ? q.answer : -1;
  return (
    <>
      <ol className="quiz-key">
        {q.options.map((o, j) => (
          <li key={j} className={`quiz-key__opt${j === answer ? " is-correct" : ""}`}>
            <span className="quiz-opt__key">{QUIZ_KEYS[j]}</span>
            <span className="grow">
              <MathText text={o} />
            </span>
            {j === answer ? (
              <span className="quiz-key__tag" translate="yes">
                <CheckIcon className="i i-sm" aria-hidden />
                {t.correct}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {shown && q.explain ? (
        <div className="quiz-q__explain">
          <MathText text={q.explain} />
        </div>
      ) : null}
    </>
  );
}

/** How the new question should differ (optional), then the request for it. */
export function ReplaceForm({ onSubmit, onCancel }: { onSubmit: (note: string) => void; onCancel: () => void }) {
  const t = useMessages(workText).quiz;
  const [note, setNote] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(note);
  };
  return (
    <form className="quiz-replace" translate="yes" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <TextField className="field" value={note} onChange={setNote} autoFocus>
        <Label>
          {t.replaceNote} <span className="label__opt">{t.optional}</span>
        </Label>
        <Input placeholder={t.replaceNotePlaceholder} maxLength={200} />
      </TextField>
      <div className="quiz-edit__foot">
        <span className="grow" />
        <Button variant="ghost" onPress={onCancel}>
          {t.cancel}
        </Button>
        <Button variant="primary" type="submit">
          <RefreshIcon className="i" aria-hidden />
          {t.replaceGo}
        </Button>
      </div>
    </form>
  );
}

export function QuestionEditor({ initial, index, onSave, onCancel }: { initial: EditState; index: number; onSave: (s: EditState) => void; onCancel: () => void }) {
  const t = useMessages(workText).quiz;
  const [e, onChange] = useState(initial);
  const missing = e.err ? e.options.map((o) => !o.trim()) : [];
  const save = () => {
    if (!e.q.trim() || e.options.some((o) => !o.trim())) onChange({ ...e, err: t.fillAll });
    else onSave(e);
  };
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
                  {e.answer === j ? <CheckIcon className="i i-sm" aria-hidden /> : QUIZ_KEYS[j]}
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
        <TextArea rows={3} translate="no" />
        <span className="description">{t.explanationHelp}</span>
      </TextField>
      {e.err ? (
        <div className="field-error" role="alert">
          <XIcon className="i" aria-hidden />
          <span>{e.err}</span>
        </div>
      ) : null}
      <div className="quiz-edit__foot">
        <span className="grow" />
        <Button variant="ghost" onPress={onCancel}>
          {t.cancel}
        </Button>
        <Button variant="primary" onPress={save}>
          {t.save}
        </Button>
      </div>
    </div>
  );
}

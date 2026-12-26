"use client";

import { CircleCheck, Clock, Gauge, ListOrdered } from "lucide-react";

import { chatText } from "@/i18n/messages/chat";
import { useLang, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useArtifactTemplates, type ComposerAttachments } from "@/modules/artifacts";
import { useStartWork, type QuizFormat } from "@/modules/work";

import { DIFFICULTIES, EXAM_MINUTES, practiceRequest, practiceTemplateOf, QUESTION_COUNTS, templateExamples, type Difficulty, type PracticeOptions } from "../newChat";
import { PickChip } from "./ComposerChips";
import { ModeComposer } from "./ModeComposer";

interface Props {
  files: ComposerAttachments;
  options: PracticeOptions;
  onOptions: (next: Partial<PracticeOptions>) => void;
  /** Documents the address asked for that the person can no longer open. */
  leftOut: number;
  /** The quiz is being written (its page is open). */
  onCreated: () => void;
  autoFocus?: boolean;
}

/**
 * New chat in Practice (contract §H; preview `chat-modes.js`): a topic, documents, or both, in Ask's composer shape
 * (`ModeComposer`). The setup is the chips in the bar — Format (it changes what is made and the primary's name),
 * Minutes for a Mock exam, Questions, Difficulty — each its own tiny picker; a tile under the box (`PracticeStarts`)
 * sets them at once, and while the setup is a template's, its example sentences wait under the text. A topic alone
 * is enough: the quiz is then asked for with no source and titled by the topic (`practiceRequest`). Creating starts
 * the generation (`useStartWork`) and opens its page, like Work does.
 */
export function PracticeBox({ files, options: o, onOptions, leftOut, onCreated, autoFocus = true }: Props) {
  const t = useMessages(chatText).practice;
  const lang = useLang();
  const { id: ws } = useWorkspace();
  const startWork = useStartWork();
  const examples = templateExamples(practiceTemplateOf(useArtifactTemplates(ws, "QUIZ").data ?? [], o), lang);
  const minutes = String(o.minutes) as `${PracticeOptions["minutes"]}`;
  const count = String(o.count) as `${PracticeOptions["count"]}`;
  return (
    <ModeComposer
      files={files}
      documents={t.documents}
      placeholder={t.placeholder}
      needInput={t.needInput}
      chips={
        <>
          <PickChip<QuizFormat>
            label={t.format}
            icon={o.format === "exam" ? Clock : CircleCheck}
            value={o.format}
            options={[
              { value: "practice", label: t.practiceFormat, note: t.practiceNote },
              { value: "exam", label: t.exam, note: t.examNote },
            ]}
            onChange={(format) => onOptions({ format })}
          />
          {o.format === "exam" ? (
            <PickChip label={t.minutes} value={minutes} options={EXAM_MINUTES.map((n) => ({ value: `${n}` as const, label: t.minutesChip(n) }))} onChange={(v) => onOptions({ minutes: Number(v) as PracticeOptions["minutes"] })} />
          ) : null}
          <PickChip
            label={t.questions}
            icon={ListOrdered}
            value={count}
            options={[{ value: "auto" as const, label: t.summaryAuto, note: t.autoNote }, ...QUESTION_COUNTS.map((n) => ({ value: `${n}` as const, label: t.summaryCount(n) }))]}
            onChange={(v) => onOptions({ count: v === "auto" ? "auto" : (Number(v) as Exclude<PracticeOptions["count"], "auto">) })}
          />
          <PickChip<Difficulty> label={t.difficulty} icon={Gauge} value={o.mix} options={DIFFICULTIES.map((mix) => ({ value: mix, label: t[mix] }))} onChange={(mix) => onOptions({ mix })} />
        </>
      }
      examples={examples}
      primary={t.create(o.format)}
      leftOut={leftOut}
      autoFocus={autoFocus}
      onStart={async (text, chosen) => {
        await startWork(practiceRequest(text, o, chosen));
        onCreated();
      }}
    />
  );
}

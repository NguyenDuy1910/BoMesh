"use client";

import { Pressable } from "@heroui/react";
import clsx from "clsx";
import { memo, useEffect, useState, type ReactNode } from "react";

import { PopoverSheet, StatusChip } from "@/components/ui";
import { AlertCircleIcon, CheckIcon, CircleDashedIcon, type IconComponent, LoaderIcon, MinusIcon } from "@/components/ui/icons";
import { curationText } from "@/i18n/messages/curation";
import { fmtDuration, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { ProcessingChip } from "@/modules/knowledge/components/LifecycleChip";

import type { IngestionTask } from "../api";
import { processingLine, type DocRow } from "../model";
import { PROC_STEPS, procStepAt, procSteps, taskElapsed, type StepState, type StepStatus } from "../processingSteps";
import { useRunTask } from "../queries";

type StepsText = (typeof curationText)["vi"]["steps"];

/** The task's error, user-safe (`IngestionTask.error.message`). */
const errorOf = (task: IngestionTask) => (task.error as { message?: string } | undefined)?.message || "";
/** "under a second" rather than "0s": a file that can't be read fails at once. */
const took = (ms: number, t: StepsText) => (ms < 1000 ? t.underASecond : fmtDuration(ms));

/** current = the step in flight (spinning); issue = where it stopped (preview `TASK_STEP`). */
const STEP_LOOK: Readonly<Record<StepState, [cls: string, icon: IconComponent, tone: string]>> = {
  done: ["done", CheckIcon, "success"],
  running: ["current", LoaderIcon, "accent"],
  failed: ["issue", AlertCircleIcon, "danger"],
  skipped: ["skipped", MinusIcon, ""],
  todo: ["todo", CircleDashedIcon, ""],
};

/** Re-renders every second while `on`: a running task's times count up between polls (which change nothing). */
function useSecondTick(on: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [on]);
}

/** A task's five steps (preview `taskSteps`): what each does, its time, and the error where it stopped. */
export function TaskSteps({ task }: { task: IngestionTask }) {
  useSecondTick(task.state === "RUNNING");
  const t = useMessages(curationText).steps;
  const error = errorOf(task);
  const text = (s: StepStatus) => (s.state === "skipped" ? s.skipped || t.state.skipped : s.state === "failed" ? error || t.stoppedHere : s.ocr ? (s.ocrDesc ?? s.desc) : s.desc);
  return (
    <ol className="flow-steps flow-steps--compact">
      {procSteps(task).map((s) => {
        const [cls, Icon, tone] = STEP_LOOK[s.state];
        return (
          <li key={s.id} className={clsx("flow-steps__item", `is-${cls}`, s.state === "running" && "is-busy")}>
            <span className={clsx("flow-steps__dot", tone && `flow-steps__dot--${tone}`)} aria-hidden="true">
              <Icon className="i i-xs" />
            </span>
            <div className="grow">
              <div className="row gap-8 t-sm">
                <span className="medium grow">{s.label}</span>
                <span className="sr-only">{t.state[s.state]}</span>
                {s.ms >= 500 && s.state !== "todo" ? <span className="flow-steps__time num">{fmtDuration(s.ms)}</span> : null}
              </div>
              <div className={clsx("flow-steps__text", s.state === "failed" && "cur-ix--bad")}>{text(s)}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** When it started or how long it took, in one line above the steps (preview `taskWhen`). */
function taskWhen(task: IngestionTask, t: StepsText): string {
  const ms = taskElapsed(task) ?? 0;
  if (task.state === "QUEUED") return t.waitingSlot;
  if (task.state === "RUNNING") return t.started({ when: relInline(task.startTime ?? task.createTime ?? ""), elapsed: fmtDuration(ms) });
  if (task.state === "SUCCEEDED") return t.processed({ when: relInline(task.endTime ?? ""), took: took(ms, t) });
  if (task.state === "FAILED") return t.stoppedAfter({ when: relInline(task.endTime ?? ""), took: took(ms, t) });
  return t.stopped({ when: relInline(task.endTime ?? "") });
}

function TaskWhen({ task }: { task: IngestionTask }) {
  useSecondTick(task.state === "RUNNING");
  const t = useMessages(curationText).steps;
  return <p className="proc-pop__when">{taskWhen(task, t)}</p>;
}

/**
 * Five segments (one per step) and where it is — each part its own text, so each translates — as a button that opens
 * *Processing steps* (preview `stepTrack` + `PO['proc-steps']`); a failure's fix sits in the popover's footer.
 */
function StepTrack({ task, parts, bad = false, fix }: { task: IngestionTask; parts: readonly string[]; bad?: boolean; fix?: ReactNode }) {
  const steps = procSteps(task);
  const t = useMessages(curationText).steps;
  return (
    <PopoverSheet
      title={t.title}
      className="proc-pop"
      footer={fix}
      trigger={
        <Pressable>
          <button type="button" className={clsx("proc-track", bad && "is-bad")} title={t.seeEach}>
            <span className="proc-track__bar" aria-hidden="true">
              {steps.map((s) => (
                <span key={s.id} className={`proc-track__seg is-${s.state}`} />
              ))}
            </span>
            <span className="proc-track__label truncate">
              {parts.filter(Boolean).map((p, i) => (
                <span key={i}>
                  {i ? <span aria-hidden="true"> · </span> : null}
                  <span>{p}</span>
                </span>
              ))}
            </span>
          </button>
        </Pressable>
      }
    >
      <TaskWhen task={task} />
      <TaskSteps task={task} />
    </PopoverSheet>
  );
}

/** The step it's at ("Classify · step 2 of 5") or where it failed. */
function failedAt(task: IngestionTask, t: StepsText): string {
  const at = procStepAt(procSteps(task));
  const error = errorOf(task);
  return at ? t.failedAt({ step: at.label, error: error || t.stoppedPartwayInline }) : error || t.stoppedPartway;
}

/**
 * Documents → Processing's State cell (preview `procCell` / `taskCell`). While the document's run task is in flight
 * (`live`, from the runs in flight) it reads Waiting, Processing with its step track, Processing failed at a step, or
 * Processed until the run ends. A failure from an earlier run shows the steps of its last task. Otherwise: the
 * processing chip and its line.
 */
function StateCell({ row, live, fix }: { row: DocRow; live?: IngestionTask; fix?: ReactNode }) {
  const t = useMessages(curationText).steps;
  const failed = row.processing === "failed" && !live;
  const last = useRunTask(row.item?.document?.lastIngestionRun, row.id, { enabled: failed });
  const task = live ?? (failed ? last.data : undefined);
  const cell = (head: ReactNode, body: ReactNode) => (
    <div className="stack gap-2 proc-cell">
      {head}
      {body}
    </div>
  );

  if (task?.state === "QUEUED") {
    return cell(<StatusChip label={t.waiting} dot size="sm" tooltip={t.waitingTip} />, <span className="cell-sub truncate">{t.inLine}</span>);
  }
  if (task?.state === "RUNNING") {
    const at = procStepAt(procSteps(task));
    return cell(
      <StatusChip label={t.processing} tone="accent" dot live size="sm" />,
      <StepTrack task={task} parts={at ? [at.label, t.stepOf({ n: at.n, total: PROC_STEPS.length })] : [t.starting]} />,
    );
  }
  if (task?.state === "FAILED") {
    return cell(<ProcessingChip state="failed" size="sm" />, <StepTrack task={task} parts={[failedAt(task, t)]} bad fix={fix} />);
  }
  if (task?.state === "SUCCEEDED" && live) {
    return cell(
      <StatusChip label={t.processedChip} tone="success" variant="tertiary" dot size="sm" />,
      <StepTrack task={task} parts={[processingLine({ ...row, processing: "ready" }), fmtDuration(taskElapsed(task) ?? 0)]} />,
    );
  }
  const line = processingLine(row);
  return cell(
    <ProcessingChip state={row.processing} size="sm" />,
    <span className={clsx("cell-sub truncate", (row.processing === "failed" || row.processing === "outdated") && "cur-ix--bad")} title={line}>
      {line}
    </span>,
  );
}

/**
 * The State cell, memoized on the row and its task (polls keep unchanged tasks' objects), so a poll re-renders only
 * the rows whose task moved. `fix` is rebuilt for the same row on every render and acts on that row alone, so only
 * whether there is one counts.
 */
export const ProcessingState = memo(StateCell, (a, b) => a.row === b.row && a.live === b.live && !a.fix === !b.fix);

"use client";

import { Skeleton, Spinner } from "@heroui/react";
import clsx from "clsx";
import Link from "next/link";
import type { KeyboardEvent } from "react";

import { artifactsText } from "@/i18n/messages/artifacts";
import { flowText } from "@/i18n/messages/flow";
import { resourceId } from "@/lib/api/client";
import { fmtSize, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { FileIcon, ItemIcon } from "@/components/ui";
import { ArrowRightIcon } from "@/components/ui/icons";
import { flowSteps } from "@/modules/flow";
import { useOperationRun } from "@/modules/operations";
import { useMySpaces } from "@/modules/spaces";
import { WorkStatusChip } from "@/modules/work/components/parts";
import { isSpaceStaff, kindMeta } from "@/modules/work/kinds";
import { useRunOperation } from "@/modules/work/queries";

import type { Artifact } from "../api";
import { fileNameOf, formatLabel, revisionNumber } from "../model";
import { useArtifact, useVersions } from "../queries";
import { DownloadMenu } from "./ArtifactMenus";

export interface ArtifactCardProps {
  /** Artifact resource name (`Message.artifacts[]` entry). */
  artifact: string;
  /** The panel shows this file. */
  active?: boolean;
  /** The conversation changed this work after making it (a later answer links it again): while it is GENERATING the
   *  change is being applied, and once ready the card says when it landed. */
  revised?: boolean;
  onOpen: (artifact: string) => void;
}

/** A file inside an answer (preview `wk-card`): icon, title, version · format · size, download. Work the answer started — a quiz, a report — opens its Work page instead. */
export function ArtifactCard({ artifact: name, active, revised = false, onOpen }: ArtifactCardProps) {
  const query = useArtifact(name);
  const artifact = query.data;
  const work = artifact?.kind === "QUIZ" || artifact?.kind === "DRAFT";
  const versions = useVersions(work ? null : name, artifact?.revision);
  const t = useMessages(artifactsText);
  if (query.isError) return null;
  if (!artifact) {
    return (
      <div className="wk-card" aria-busy="true">
        <Skeleton className="h-10 w-10 rounded-lg" />
        <div className="grow stack gap-6">
          <Skeleton className="h-4 w-1/2 rounded" />
          <Skeleton className="h-3 w-1/3 rounded" />
        </div>
      </div>
    );
  }
  if (artifact.kind === "QUIZ" || artifact.kind === "DRAFT") return <WorkCard artifact={artifact} kind={artifact.kind} revised={revised} />;
  const n = revisionNumber(artifact.revision);
  const current = versions.versions.find((v) => v.n === n) ?? versions.versions.at(-1);
  const title = artifact.displayName || t.file.untitled;
  const generating = artifact.state === "GENERATING";
  const open = () => onOpen(artifact.name ?? name);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  };
  const meta = generating
    ? t.card.writing
    : artifact.state === "FAILED"
      ? t.card.writeFailed
      : t.card.meta({ n: n || 1, format: formatLabel(artifact.mimeType), size: current ? fmtSize(current.sizeBytes) : null });
  return (
    <div
      className={clsx("wk-card", active && "is-on")}
      role="button"
      tabIndex={0}
      data-artifact={artifact.name}
      aria-label={t.card.open({ title, n: n || 1 })}
      onClick={open}
      onKeyDown={onKeyDown}
    >
      <FileIcon size="lg" mime={artifact.mimeType} name={fileNameOf(artifact)} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="wk-card__title truncate" translate="no">
          {title}
        </div>
        <div className="t-xs muted truncate">{meta}</div>
      </div>
      {current ? (
        <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <DownloadMenu artifact={artifact} version={current} latest={n} />
        </span>
      ) : null}
    </div>
  );
}

/**
 * Work a turn made or changed (create_quiz, create_report, revise_artifact; preview `workCard`): a link to `/work/{id}`,
 * never the file panel — a quiz is taken there, a report is read, edited and downloaded there. Every card of the same
 * work in the thread shows the same state (one artifact query). While it is made: a spinner, the run's live step
 * (WatchOperation) and a 2 px progress line; while a change asked in the conversation is applied: Updating; then what
 * it is, its status chip and, after such a change, when it landed. Never a revision number: a report saves every
 * chapter as a revision, so a new report is already on its fifth or eighth.
 */
function WorkCard({ artifact, kind, revised }: { artifact: Artifact; kind: "QUIZ" | "DRAFT"; revised: boolean }) {
  const t = useMessages(artifactsText).card;
  const f = useMessages(flowText);
  const spaces = useMySpaces();
  const meta = kindMeta(kind);
  const quiz = kind === "QUIZ";
  const title = artifact.displayName || meta.label;
  const busy = artifact.state === "GENERATING";
  const making = busy && !revised;
  const operation = useRunOperation(making ? artifact : undefined, null);
  const run = useOperationRun(making ? operation : null);
  const space = artifact.space ? (spaces.data ?? []).find((s) => s.name === artifact.space) : undefined;
  const step = [...flowSteps(f, run.steps, () => undefined)].reverse().find((s) => s.live);
  /* A quiz's questions are counted on its page, as the pen writes them: a count here would run ahead of it. */
  const quizNow = step?.kind === "write" ? t.quizWriting : step?.kind === "check" ? f.step.checkingPlain : (step?.label ?? t.quizWriting);
  const now = making
    ? quiz
      ? quizNow
      : [step?.label ?? t.reportWriting, step?.count ? `${step.count.done}/${step.count.total}` : ""].filter(Boolean).join(" · ")
    : busy
      ? t.updating
      : [quiz ? t.quiz : t.report, artifact.state === "FAILED" ? t.quizFailed : "", revised && artifact.state === "ACTIVE" ? t.updated(relInline(artifact.updateTime)) : ""].filter(Boolean).join(" · ");
  return (
    <Link className={clsx("wk-card wk-card--work", busy && "is-busy")} href={`/work/${resourceId(artifact.name)}`} aria-label={t.openQuiz(title)} aria-busy={busy || undefined}>
      <ItemIcon icon={meta.icon} tone={meta.tone} />
      <div className="grow">
        <div className="wk-card__title truncate" translate="no">
          {title}
        </div>
        <div className="wk-card__meta t-xs muted">
          {busy ? <Spinner size="sm" /> : null}
          <span className="truncate">{now}</span>
        </div>
        {making ? (
          <span className="wk-card__bar" aria-hidden>
            <span style={{ width: `${Math.max(4, Math.round(run.progressPercent))}%` }} />
          </span>
        ) : null}
      </div>
      {busy ? null : <WorkStatusChip artifact={artifact} staffQuiz={isSpaceStaff(space)} />}
      <ArrowRightIcon className="i i-sm wk-card__go" aria-hidden />
    </Link>
  );
}

/** The files of one answer (preview `cards(m)`). `revised`: the work this conversation changed after making it. */
export function ArtifactCards({
  artifacts,
  activeArtifact,
  revised,
  onOpen,
}: {
  artifacts: readonly string[];
  activeArtifact?: string | null;
  revised?: ReadonlySet<string>;
  onOpen: (artifact: string) => void;
}) {
  const t = useMessages(artifactsText);
  if (!artifacts.length) return null;
  return (
    <div className="wk-cards" role="group" aria-label={t.card.cards}>
      {artifacts.map((name) => (
        <ArtifactCard key={name} artifact={name} active={activeArtifact === name} revised={revised?.has(name)} onOpen={onOpen} />
      ))}
    </div>
  );
}

"use client";

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { KeyboardEvent } from "react";

import { artifactsText } from "@/i18n/messages/artifacts";
import { resourceId } from "@/lib/api/client";
import { fmtSize } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { FileIcon, ItemIcon } from "@/components/ui";
import { kindMeta } from "@/modules/work/kinds";

import type { Artifact } from "../api";
import { fileNameOf, formatLabel, revisionNumber } from "../model";
import { useArtifact, useVersions } from "../queries";
import { DownloadMenu } from "./ArtifactMenus";

export interface ArtifactCardProps {
  /** Artifact resource name (`Message.artifacts[]` entry). */
  artifact: string;
  /** The panel shows this file. */
  active?: boolean;
  onOpen: (artifact: string) => void;
}

/** A file inside an answer (preview `wk-card`): icon, title, version · format · size, download. A quiz the answer started opens its Work page instead. */
export function ArtifactCard({ artifact: name, active, onOpen }: ArtifactCardProps) {
  const query = useArtifact(name);
  const artifact = query.data;
  const versions = useVersions(artifact?.kind === "QUIZ" ? null : name, artifact?.revision);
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
  if (artifact.kind === "QUIZ") return <QuizCard artifact={artifact} />;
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

/** A quiz the answer started (create_quiz, preview `quizCard`): a link to `/work/{id}`, never the file panel. */
function QuizCard({ artifact }: { artifact: Artifact }) {
  const t = useMessages(artifactsText).card;
  const meta = kindMeta("QUIZ");
  const title = artifact.displayName || meta.label;
  const state = artifact.state === "GENERATING" ? t.quizWriting : artifact.state === "FAILED" ? t.quizFailed : "";
  return (
    <Link className="wk-card wk-card--work" href={`/work/${resourceId(artifact.name)}`} aria-label={t.openQuiz(title)}>
      <ItemIcon icon={meta.icon} tone={meta.tone} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="wk-card__title truncate" translate="no">
          {title}
        </div>
        <div className="t-xs muted truncate">{[t.quiz, state].filter(Boolean).join(" · ")}</div>
      </div>
      <ArrowRight className="i i-sm wk-card__go" aria-hidden />
    </Link>
  );
}

/** The files of one answer (preview `cards(m)`). */
export function ArtifactCards({ artifacts, activeArtifact, onOpen }: { artifacts: readonly string[]; activeArtifact?: string | null; onOpen: (artifact: string) => void }) {
  const t = useMessages(artifactsText);
  if (!artifacts.length) return null;
  return (
    <div className="wk-cards" role="group" aria-label={t.card.cards}>
      {artifacts.map((name) => (
        <ArtifactCard key={name} artifact={name} active={activeArtifact === name} onOpen={onOpen} />
      ))}
    </div>
  );
}

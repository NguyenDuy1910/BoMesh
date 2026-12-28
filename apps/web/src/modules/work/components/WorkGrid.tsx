"use client";

import { Skeleton } from "@heroui/react";
import { useMemo } from "react";

import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useSpaces } from "@/modules/spaces";

import { isSpaceStaff } from "../kinds";
import type { Artifact } from "../model";
import { WorkCard } from "./WorkCard";

export interface WorkGridProps {
  artifacts: readonly Artifact[];
  /** Inside a space: cards crumb back to its Work tab. */
  from?: "space";
  /** The loading contract's fade-in (`useAppear`) when the cards land after the first paint. */
  className?: string;
}

/** Work cards in a grid — four across a 1440 px page, two on a tablet, one on a phone (preview `X.work.grid`). The sections of `/work` and a space's Work tab share it. */
export function WorkGrid({ artifacts, from, className }: WorkGridProps) {
  const { member } = useWorkspace();
  /* The spaces I run (the list the sidebar already read): a quiz there is mine to publish, not to take. */
  const spaces = useSpaces();
  const staffIn = useMemo(() => new Set((spaces.data ?? []).filter((s) => isSpaceStaff(s)).map((s) => s.name)), [spaces.data]);
  return (
    <ul className={className ? `work-grid ${className}` : "work-grid"}>
      {artifacts.map((a) => (
        <WorkCard key={a.name} artifact={a} from={from} mine={!!member?.name && a.owner === member.name} staffQuiz={a.kind === "QUIZ" && !!a.space && staffIn.has(a.space)} />
      ))}
    </ul>
  );
}

/** The list while it loads (preview `X.work.gridSkeleton`): the same cards — the icon square, two title lines, the meta line — so nothing moves when it lands. */
export function WorkGridSkeleton({ cards = 8 }: { cards?: number }) {
  const m = useMessages();
  return (
    <ul className="work-grid" aria-busy="true" aria-label={m.common.loading}>
      {Array.from({ length: cards }, (_, i) => (
        <li key={i} className="work-card work-card--skel">
          <div className="work-card__head">
            <Skeleton className="work-card__kind" />
          </div>
          <div className="work-card__title">
            <Skeleton className="work-skel__line" style={{ width: `${82 + ((i * 7) % 16)}%` }} />
            <Skeleton className="work-skel__line" style={{ width: `${38 + ((i * 13) % 30)}%` }} />
          </div>
          <div className="work-card__meta">
            <Skeleton className="work-skel__line" style={{ width: `${44 + ((i * 11) % 20)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

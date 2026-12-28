"use client";

import { Skeleton } from "@heroui/react";
import { useMemo } from "react";

import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useSpaces } from "@/modules/spaces";

import { isSpaceStaff } from "../kinds";
import type { Artifact } from "../model";
import { useStandings } from "../standings";
import { WorkCard } from "./WorkCard";

export interface WorkGridProps {
  artifacts: readonly Artifact[];
  /** Inside a space: cards crumb back to its Work tab. */
  from?: "space";
  /** The section's heading already says what the cards are. */
  headed?: boolean;
  /** By a quiz's name: my other quizzes with its title, in its card's menu. */
  more?: ReadonlyMap<string, readonly Artifact[]>;
  /** The loading contract's fade-in (`useAppear`) when the cards land after the first paint. */
  className?: string;
}

/** Work cards in a grid — four across a 1440 px page, two on a tablet, one on a phone (preview `X.work.grid`). The sections of `/work` and a space's Work tab share it. */
export function WorkGrid({ artifacts, from, headed, more, className }: WorkGridProps) {
  const { member } = useWorkspace();
  /* The spaces I run (the list the sidebar already read): a quiz there is mine to publish, not to take. */
  const spaces = useSpaces();
  const staffIn = useMemo(() => new Set((spaces.data ?? []).filter((s) => isSpaceStaff(s)).map((s) => s.name)), [spaces.data]);
  const standings = useStandings(artifacts);
  return (
    <ul className={className ? `work-grid ${className}` : "work-grid"}>
      {artifacts.map((a) => (
        <WorkCard
          key={a.name}
          artifact={a}
          from={from}
          mine={!!member?.name && a.owner === member.name}
          staffQuiz={a.kind === "QUIZ" && !!a.space && staffIn.has(a.space)}
          standing={standings.get(a.name ?? "")}
          headed={headed}
          more={more?.get(a.name ?? "")}
        />
      ))}
    </ul>
  );
}

/** The list while it loads (preview `X.work.gridSkeleton`): the same cards — the top line, the title, what is inside, the foot — so nothing moves when it lands. */
export function WorkGridSkeleton({ cards = 8 }: { cards?: number }) {
  const m = useMessages();
  return (
    <ul className="work-grid" aria-busy="true" aria-label={m.common.loading}>
      {Array.from({ length: cards }, (_, i) => (
        <li key={i} className="work-card work-card--skel">
          <span className="work-label">
            <Skeleton className="work-skel__line" style={{ width: 84 }} />
          </span>
          <div className="work-card__title">
            <Skeleton className="work-skel__line" style={{ width: `${70 + ((i * 7) % 24)}%` }} />
          </div>
          <div className="work-card__detail">
            <Skeleton className="work-skel__line" style={{ width: `${48 + ((i * 13) % 30)}%` }} />
          </div>
          <div className="work-card__foot">
            <Skeleton className="work-skel__line" style={{ width: `${34 + ((i * 11) % 16)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

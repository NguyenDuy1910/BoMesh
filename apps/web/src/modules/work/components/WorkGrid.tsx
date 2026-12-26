"use client";

import type { Schema } from "@/lib/api/client";
import { useWorkspace } from "@/lib/workspace";

import { isSpaceStaff } from "../kinds";
import type { Artifact } from "../model";
import { WorkCard } from "./WorkCard";

type Space = Schema<"Space">;

export interface WorkGridProps {
  artifacts: readonly Artifact[];
  /** Inside a space: cards crumb back to its Work tab and don't repeat the space's name. */
  from?: "space";
  /** The space an artifact belongs to (its name on the card, staff view of its quizzes). */
  spaceOf?: (artifact: Artifact) => Space | undefined;
  /** Work shared with me: the owner's name, once known. */
  ownerOf?: (artifact: Artifact) => string | undefined;
}

/** Work cards, three a row (two, then one, as the page narrows). The sections of `/work` and a space's Work tab share it. */
export function WorkGrid({ artifacts, from, spaceOf, ownerOf }: WorkGridProps) {
  const { member } = useWorkspace();
  return (
    <div className="grid cols-3 work-grid">
      {artifacts.map((a) => {
        const space = spaceOf?.(a);
        return (
          <WorkCard
            key={a.name}
            artifact={a}
            from={from}
            spaceName={from ? undefined : space?.displayName}
            ownerName={ownerOf?.(a)}
            staffQuiz={isSpaceStaff(space)}
            mine={!!member?.name && a.owner === member.name}
          />
        );
      })}
    </div>
  );
}

"use client";

import type { IconComponent } from "@/components/ui/icons";
import { useWorkspace } from "@/lib/workspace";
import { isDefaultMode, modeHref } from "@/modules/chat/newChat";
import { useModes } from "@/modules/chat/queries";
import { isSpaceStaff, kindMeta, workflowsFor, type WorkKind } from "@/modules/work";

import type { Space } from "../types";

/** A mode that makes work, started from a space: its label, its kind's icon, and New chat in it with documents. */
export interface SpaceMode {
  key: string;
  kind: WorkKind;
  label: string;
  icon: IconComponent;
  href: (docs: readonly string[]) => string;
}

/**
 * The modes a space starts (New chat in the mode, scoped to the space, with documents): every mode the server lists
 * whose templates make a kind of work, in its order. A mode that makes quizzes needs the quiz workflow to fit the space
 * with the caller a member (the quiz is made in it): its staff make the quiz for students, named as that workflow
 * ("Quiz for students"); everyone else sees the mode's own title.
 */
export function useSpaceModes(space: Space): SpaceMode[] {
  const { settings } = useWorkspace();
  const { modes } = useModes();
  const quiz = workflowsFor(settings, space).find((w) => w.id === "QUIZ");
  return modes.flatMap((m) => {
    const kind = m.templateKind;
    if (!m.key || !kind || (kind === "QUIZ" && !quiz)) return [];
    const key = isDefaultMode(modes, m.key) ? null : m.key;
    const staffQuiz = kind === "QUIZ" && isSpaceStaff(space);
    return [
      {
        key: m.key,
        kind,
        label: staffQuiz && quiz ? quiz.label : m.title || m.key,
        icon: staffQuiz && quiz ? quiz.icon : kindMeta(kind).icon,
        href: (docs: readonly string[]) => modeHref(key, { docs, space: space.name }),
      },
    ];
  });
}

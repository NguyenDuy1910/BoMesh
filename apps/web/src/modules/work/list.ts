import { cardFace, isReport } from "./card";
import type { Artifact } from "./model";

/** The Work page's sections (preview `P.work`): each shown only when it has cards. */
export interface WorkGroups {
  /** Quizzes I am in the middle of, at most {@link GOING_SHOWN}. */
  going: Artifact[];
  /** My work being generated: the card shows the live step and Stop. */
  active: Artifact[];
  /** One per name: a document practised again and again is one card, the rest in {@link more}. */
  quizzes: Artifact[];
  /** By the name of a quiz shown (in `going` or `quizzes`): my other quizzes with the same title, newest first. */
  more: Map<string, Artifact[]>;
  reports: Artifact[];
  /** My other finished work: drafts that aren't reports, study guides, evidence reviews. */
  other: Artifact[];
  /** Work other people shared with my spaces, whatever its state. */
  shared: Artifact[];
  /** Mine that couldn't be made: one folded line at the end. */
  failed: Artifact[];
}

/** Quizzes offered to go on with; more of them stay among the quizzes, their place on the card. */
export const GOING_SHOWN = 2;

const time = (value: string | undefined) => {
  const t = value ? Date.parse(value) : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** Groups one page of readable work for `me` (the caller's member name), newest first inside each group. `taking`: the
 *  quizzes (names) the caller started and hasn't submitted. My quizzes of one title are shown once: the one in the
 *  middle, else the newest. A space's quiz always stands alone: it has its own publishing. */
export function groupWork(artifacts: readonly Artifact[], me: string, taking: ReadonlySet<string> = new Set()): WorkGroups {
  const groups: WorkGroups = { going: [], active: [], quizzes: [], more: new Map(), reports: [], other: [], shared: [], failed: [] };
  const stacks = new Map<string, Artifact[]>();
  for (const a of [...artifacts].sort((x, y) => time(y.updateTime) - time(x.updateTime))) {
    if (a.owner !== me) groups.shared.push(a);
    else if (a.state === "GENERATING") groups.active.push(a);
    else if (a.state === "FAILED") groups.failed.push(a);
    else if (a.kind === "QUIZ") {
      const key = (!a.space && cardFace(a).title.trim().toLowerCase()) || (a.name ?? "");
      const stack = stacks.get(key);
      if (stack) stack.push(a);
      else stacks.set(key, [a]);
    } else (isReport(a) ? groups.reports : groups.other).push(a);
  }
  for (const stack of stacks.values()) {
    const middle = stack.find((a) => taking.has(a.name ?? ""));
    const shown = middle ?? stack[0];
    (middle && groups.going.length < GOING_SHOWN ? groups.going : groups.quizzes).push(shown);
    if (stack.length > 1) groups.more.set(shown.name ?? "", stack.filter((a) => a !== shown));
  }
  return groups;
}

import type { Artifact } from "./model";

/** The Work page's sections (preview `P.work`): each shown only when it has cards. */
export interface WorkGroups {
  /** My work being generated: the card shows the live step rail and Stop. */
  active: Artifact[];
  /** My finished work, failed ones included (their chip says so). */
  ready: Artifact[];
  /** Work other people shared with my spaces, whatever its state. */
  shared: Artifact[];
}

const time = (value: string | undefined) => {
  const t = value ? Date.parse(value) : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** Groups one page of readable work for `me` (the caller's member name), newest first inside each group. */
export function groupWork(artifacts: readonly Artifact[], me: string): WorkGroups {
  const groups: WorkGroups = { active: [], ready: [], shared: [] };
  for (const a of [...artifacts].sort((x, y) => time(y.updateTime) - time(x.updateTime))) {
    if (a.owner !== me) groups.shared.push(a);
    else if (a.state === "GENERATING") groups.active.push(a);
    else groups.ready.push(a);
  }
  return groups;
}

/**
 * The chat's one paint loop. Network data lands in buffers as it arrives; everything that shows it (the live turn's
 * store, the text reveal) asks for the next frame here, so a frame runs every pending task in one callback and React
 * commits them as one render. A hidden tab gets no animation frames: tasks then run on a timer, so a turn still settles
 * while nobody looks.
 */

type FrameTask = (now: number) => void;

const tasks = new Set<FrameTask>();
let scheduled = false;

function run(now: number) {
  scheduled = false;
  const due = [...tasks];
  tasks.clear();
  for (const task of due) task(now);
}

function hidden(): boolean {
  return typeof document === "undefined" || document.visibilityState === "hidden" || typeof requestAnimationFrame !== "function";
}

/** Run `task` once on the next frame; asking again before then is one run. */
export function onNextFrame(task: FrameTask): void {
  tasks.add(task);
  if (scheduled) return;
  scheduled = true;
  if (hidden()) setTimeout(() => run(performance.now()), 16);
  else requestAnimationFrame(run);
}

/** Forget a task that has not run yet. */
export function cancelFrame(task: FrameTask): void {
  tasks.delete(task);
}

// A frame asked for just before the tab was hidden never comes: run what waits on a timer instead.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (scheduled && document.visibilityState === "hidden") setTimeout(() => run(performance.now()), 0);
  });
}
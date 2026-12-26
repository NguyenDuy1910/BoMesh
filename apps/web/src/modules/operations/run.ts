/**
 * What a watched operation has shown so far (`useOperationRun`), folded from its stream's events. Pure: no React, no
 * I/O, so it runs under `node --test`.
 */

import { mergeStep } from "@/modules/flow/labels";

import type { Operation, OperationStep, WatchEvent } from "./watch";

export interface RunState {
  /** The operation watched; a different one starts over. */
  name: string | null;
  /** Each step once, in order of first appearance, at its latest state. */
  steps: OperationStep[];
  /** Only rises. */
  progressPercent: number;
  /** The final operation, once `operation.done` came. */
  operation: Operation | null;
  /** Streams that ended or failed before `operation.done`; two mean the stream is unavailable here. */
  failures: number;
}

/** Stream failures after which the run is followed by polling instead (steps stay empty). */
export const MAX_FAILURES = 2;

/** `reset`: a different operation; `from` is what this device already saw of it. */
export type RunEvent = WatchEvent | { type: "reset"; name: string | null; from?: RunState } | { type: "lost" } | { type: "refused" };

export function initialRun(name: string | null): RunState {
  return { name, steps: [], progressPercent: 0, operation: null, failures: 0 };
}

export function reduceRun(state: RunState, event: RunEvent): RunState {
  switch (event.type) {
    case "reset":
      return event.from ?? initialRun(event.name);
    case "step":
      return { ...state, steps: mergeStep(state.steps, event.step) };
    case "progress":
      return event.percent > state.progressPercent ? { ...state, progressPercent: Math.min(100, event.percent) } : state;
    case "done":
      return { ...state, operation: event.operation, progressPercent: event.operation.error ? state.progressPercent : 100 };
    case "lost":
      return { ...state, failures: state.failures + 1 };
    // The server will not stream this operation (403, 404, an expired session): no second try.
    case "refused":
      return { ...state, failures: MAX_FAILURES };
  }
}

"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer } from "react";

import { ApiError } from "@/lib/api/client";
import { useWorkspace } from "@/lib/workspace";
import { artifactKeys } from "@/modules/artifacts/queries";
import { useOperation, workKeys } from "@/modules/work/queries";

import { MAX_FAILURES, initialRun, reduceRun, type RunState } from "./run";
import { watchOperation, type Operation, type OperationStep } from "./watch";

/** Before the stream is opened again after it dropped. */
const RETRY_MS = 1000;

export interface OperationRun {
  /** The operation's steps so far, each once, in order of first appearance (empty while polling). */
  steps: OperationStep[];
  progressPercent: number;
  /** The operation as last known: from `operation.done`, else from the poll. */
  operation: Operation | null;
  done: boolean;
  /** Why it failed (the operation's error message), once it is done with an error. */
  error: string | null;
}

/** What this device saw of each run, by operation name: the page that watched it ends up showing the result in another
 *  component (GeneratingRun → FinishedRun), and a done operation streams no steps. The last few are kept. */
const seen = new Map<string, RunState>();
const SEEN_MAX = 20;

function startRun(name: string | null): RunState {
  return (name ? seen.get(name) : undefined) ?? initialRun(name);
}

/**
 * Follow an operation live. While `name` names one that is not known to be done, its WatchOperation stream is open:
 * steps replace by name, progress rises, `operation.done` ends it (the operation goes into the query cache and its
 * artifact is re-read, so the page turns to the result at once). A dropped connection is opened again once; when the
 * stream fails twice (or the server refuses it), the run is followed by polling the operation instead, with no steps.
 */
export function useOperationRun(name: string | null): OperationRun {
  const { id } = useWorkspace();
  const client = useQueryClient();
  const [state, dispatch] = useReducer(reduceRun, name, startRun);
  // A different operation starts over (a state change during render, as React allows for the same component).
  if (state.name !== name) dispatch({ type: "reset", name, from: startRun(name) });
  const fallback = state.failures >= MAX_FAILURES;
  const known = useOperation(name, { poll: fallback });
  const operation = state.operation ?? known.data ?? null;
  const done = operation?.done ?? false;

  useEffect(() => {
    if (!state.name || !state.steps.length) return;
    seen.delete(state.name);
    seen.set(state.name, state);
    for (const key of seen.keys()) {
      if (seen.size <= SEEN_MAX) break;
      seen.delete(key);
    }
  }, [state]);

  useEffect(() => {
    if (!name || done || fallback || state.name !== name) return;
    const controller = new AbortController();
    let live = true;
    let finished = false;
    const open = async () => {
      const ended = await watchOperation(name, {
        signal: controller.signal,
        onStep: (step) => dispatch({ type: "step", step }),
        onProgress: (percent) => dispatch({ type: "progress", percent }),
        onDone: (op) => {
          finished = true;
          dispatch({ type: "done", operation: op });
          client.setQueryData(workKeys.operation(id, name), op);
          const artifact = op.metadata && "artifact" in op.metadata ? op.metadata.artifact : undefined;
          if (typeof artifact === "string") void client.invalidateQueries({ queryKey: artifactKeys.one(id, artifact) });
          void client.invalidateQueries({ queryKey: workKeys.list(id) });
        },
        onError: (error) => {
          if (live && error instanceof ApiError) dispatch({ type: "refused" });
        },
      });
      if (live && !ended) dispatch({ type: "lost" });
    };
    // The first stream opens at once; one after a drop waits a moment.
    const timer = setTimeout(() => void open(), state.failures ? RETRY_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
      // A stream that delivered `operation.done` is closing by itself; cancelling it would only log a failed request.
      if (!finished) controller.abort();
    };
  }, [name, done, fallback, state.name, state.failures, id, client]);

  const polled = known.data?.metadata && "progressPercent" in known.data.metadata ? known.data.metadata.progressPercent : undefined;
  return {
    steps: state.steps,
    progressPercent: done && !operation?.error ? 100 : Math.max(state.progressPercent, typeof polled === "number" ? polled : 0),
    operation,
    done,
    error: operation?.error?.message ?? null,
  };
}

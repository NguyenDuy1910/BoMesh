/**
 * WatchOperation (`GET /api/v1/operations/{operation}:watch`, api_design.md "Operations"): the steps of a running
 * operation as Server-Sent Events, over `fetch` with the bearer header and the SSE decoder the chat uses (never
 * EventSource, which cannot send the header). Frames: `operation.step` (an `OperationStep`, re-sent by `name` as it
 * changes), `operation.progress` (`{progressPercent}`), `operation.done` (the final `Operation`; the stream closes).
 * `: ping` comments keep the connection alive.
 */

import { rawFetch, resourceId, type Schema } from "@/lib/api/client";
import { SseDecoder, type SseFrame } from "@/lib/api/sse";

export type Operation = Schema<"Operation">;
export type OperationStep = Schema<"OperationStep">;

export type WatchEvent = { type: "step"; step: OperationStep } | { type: "progress"; percent: number } | { type: "done"; operation: Operation };

/** A frame as a watch event; null for a frame that is none (an unknown event, a payload that does not parse). */
export function watchEvent(frame: SseFrame): WatchEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(frame.data);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  switch (frame.event) {
    case "operation.step":
      return { type: "step", step: data as OperationStep };
    case "operation.progress": {
      const percent = "progressPercent" in data ? data.progressPercent : undefined;
      return typeof percent === "number" ? { type: "progress", percent } : null;
    }
    case "operation.done":
      return { type: "done", operation: data as Operation };
    default:
      return null;
  }
}

export interface WatchOptions {
  signal?: AbortSignal;
  onStep?: (step: OperationStep) => void;
  onProgress?: (percent: number) => void;
  onDone?: (operation: Operation) => void;
  /** The stream failed before `operation.done`: the request was refused (`ApiError`) or the connection dropped. */
  onError?: (error: unknown) => void;
}

/** The server pings every 15 s: this long without a byte means the connection is gone even if it was never closed. */
const STALL_MS = 45_000;

/**
 * Follow one operation to its end. Resolves `true` once `operation.done` arrived, `false` when the stream ended
 * without it (the connection dropped: the caller may open it again). A refused request (403, 404, an expired session)
 * and a network failure go to `onError` and resolve `false`; aborting through `signal` resolves `false` quietly.
 */
export async function watchOperation(name: string, { signal, onStep, onProgress, onDone, onError }: WatchOptions = {}): Promise<boolean> {
  let response: Response;
  try {
    response = await rawFetch(`/api/v1/operations/${resourceId(name)}:watch`, { headers: { Accept: "text/event-stream" }, signal });
  } catch (error) {
    if (!signal?.aborted) onError?.(error);
    return false;
  }
  if (!response.body) {
    onError?.(new Error("empty stream"));
    return false;
  }
  const reader = response.body.getReader();
  const decoder = new SseDecoder();
  let done = false;
  const apply = (frames: SseFrame[]) => {
    for (const frame of frames) {
      // Nothing follows `operation.done` but the close.
      if (done) return;
      const event = watchEvent(frame);
      if (!event) continue;
      if (event.type === "step") onStep?.(event.step);
      else if (event.type === "progress") onProgress?.(event.percent);
      else {
        done = true;
        onDone?.(event.operation);
      }
    }
  };
  let lastByte = Date.now();
  const watchdog = setInterval(() => {
    if (Date.now() - lastByte > STALL_MS) void reader.cancel().catch(() => undefined);
  }, STALL_MS / 3);
  const abort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    // Read to the end: the server closes the stream right after `operation.done` (cancelling it here would log a
    // failed request in the console for nothing).
    for (;;) {
      const { done: ended, value } = await reader.read();
      lastByte = Date.now();
      if (ended) {
        apply(decoder.end());
        break;
      }
      apply(decoder.push(value));
    }
  } catch (error) {
    if (!signal?.aborted) onError?.(error);
  } finally {
    clearInterval(watchdog);
    signal?.removeEventListener("abort", abort);
  }
  return done;
}

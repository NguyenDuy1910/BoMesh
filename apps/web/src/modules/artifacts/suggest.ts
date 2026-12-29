/**
 * SuggestArtifactEdit (`…/artifacts/{artifact}:suggestEdit`, api_design.md "Suggesting an edit"): the assistant writes one
 * place of a document while the person watches; nothing is stored. Server-Sent Events over `fetch`, as WatchOperation:
 * `suggestion.step`, `suggestion.delta`, then `suggestion.done` or `suggestion.error`. Aborting stops the writing.
 */
import { rawFetch, resourceId, statusError, type Schema } from "@/lib/api/client";
import { SseDecoder, type SseFrame } from "@/lib/api/sse";

export type SuggestEditRequest = Schema<"SuggestArtifactEditRequest">;
export type SuggestedReference = { key: string; text: string; source?: string };

export interface SuggestedEdit {
  text: string;
  /** References the text cites that the document's header does not have yet. */
  references: readonly SuggestedReference[];
}

export interface SuggestHandlers {
  signal: AbortSignal;
  onStep: (kind: "READ" | "SEARCH" | "WRITE") => void;
  /** The text so far. */
  onText: (text: string) => void;
}

type SuggestionEvent = ({ event: "suggestion.step" } & Schema<"ArtifactEditStep">) | { event: "suggestion.delta"; text?: string } | ({ event: "suggestion.done" } & Schema<"ArtifactEditSuggestion">) | ({ event: "suggestion.error" } & Schema<"Status">);

function eventOf(frame: SseFrame): SuggestionEvent | null {
  try {
    const data: unknown = JSON.parse(frame.data);
    return data && typeof data === "object" ? ({ ...data, event: frame.event } as SuggestionEvent) : null;
  } catch {
    return null;
  }
}

export async function suggestEdit(workspace: string, artifact: string, body: SuggestEditRequest, { signal, onStep, onText }: SuggestHandlers): Promise<SuggestedEdit> {
  const response = await rawFetch(`/api/v1/workspaces/${workspace}/artifacts/${resourceId(artifact)}:suggestEdit`, {
    method: "POST",
    headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const reader = response.body!.getReader();
  const decoder = new SseDecoder();
  let written = "";
  let done: SuggestedEdit | null = null;
  const take = (frames: readonly SseFrame[]) => {
    for (const frame of frames) {
      const event = eventOf(frame);
      if (event?.event === "suggestion.step" && event.kind) onStep(event.kind);
      else if (event?.event === "suggestion.delta") onText((written += event.text ?? ""));
      else if (event?.event === "suggestion.done") done = { text: event.text ?? written, references: (event.references ?? []).flatMap(({ key, text, source }) => (key ? [{ key, text: text ?? "", source }] : [])) };
      else if (event?.event === "suggestion.error") throw statusError(event);
    }
  };
  for (;;) {
    const { done: ended, value } = await reader.read();
    if (ended) break;
    take(decoder.push(value));
  }
  take(decoder.end());
  if (!done) throw statusError({ code: 14, message: "The connection was lost before the text was finished." });
  return done;
}

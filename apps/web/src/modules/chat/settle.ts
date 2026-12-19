/**
 * The stored copy of a finished turn, built from its own stream (conversation_loop.md "The stream is the stored
 * turn"): the question under the client's `clientMessageId` and the answer under the name `response.created` gave it,
 * shaped like ListMessages returns them, so the thread swaps the live rows for stored ones without a read and without
 * changing what is on screen.
 *
 * Pure and dependency-free so it runs under `node --test`.
 */

import type { Message } from "./api.ts";
import type { Turn, WireAnnotation } from "./turn.ts";

type Citation = NonNullable<Message["citations"]>[number];

const STATE: Record<Exclude<Turn["status"], "streaming">, NonNullable<Message["state"]>> = { completed: "COMPLETED", interrupted: "INTERRUPTED", failed: "FAILED" };

/** The answer's citations as the server stores them (`_Reply.citations`): one per passage and quote, in first-use
 *  order, each with the code-point offsets of the markers of the stored (trimmed) text it is attached to. */
function citationsOf(annotations: readonly WireAnnotation[], leading: number): Citation[] {
  const byKey = new Map<string, Citation & { markers: number[] }>();
  for (const a of annotations) {
    const c = a.citation;
    if (a.type !== "bomesh:document_citation" || !c?.item) continue;
    const key = [c.item, c.revision, c.structure_version, (c.refs ?? []).join("\n"), JSON.stringify(c.highlights ?? []), c.quote ?? ""].join("\u0000");
    let citation = byKey.get(key);
    if (!citation) {
      citation = {
        item: c.item,
        revision: c.revision,
        structureVersion: c.structure_version,
        refs: [...(c.refs ?? [])],
        quote: c.quote ?? "",
        location: c.location ?? "",
        highlights: [...(c.highlights ?? [])],
        displayName: c.title,
        available: true,
        outdated: false,
        markers: [],
      };
      byKey.set(key, citation);
    }
    const at = typeof a.start_index === "number" ? a.start_index - leading : -1;
    if (at >= 0 && !citation.markers.includes(at)) citation.markers.push(at);
  }
  return [...byKey.values()].map((c) => ({ ...c, markers: [...c.markers].sort((x, y) => x - y) }));
}

export interface SettledTurn {
  /** The user message (`…/messages/{clientMessageId}`). */
  questionName: string;
  question: string;
  turn: Turn;
  now?: Date;
}

/**
 * The question and, once the server named it, the answer, as stored. Like the server, only a completed answer keeps
 * its citations, and an answer that was cut short keeps the text it had.
 */
export function settledMessages({ questionName, question, turn, now = new Date() }: SettledTurn): Message[] {
  const createTime = now.toISOString();
  const messages: Message[] = [{ name: questionName, role: "USER", text: question.trim(), state: "COMPLETED", createTime }];
  if (!turn.message || turn.status === "streaming") return messages;
  messages.push({
    name: turn.message,
    role: "ASSISTANT",
    text: turn.text.trim(),
    citations: turn.status === "completed" ? citationsOf(turn.annotations, turn.text.length - turn.text.trimStart().length) : [],
    artifacts: turn.artifacts,
    state: STATE[turn.status],
    createTime,
  });
  return messages;
}

/**
 * `stored` with `settled` in place: a retry or edit (`replaceFrom`) drops the question it replaces and everything
 * after it, as the server supersedes them; a message already there is replaced, never doubled.
 */
export function withSettled(stored: readonly Message[], settled: readonly Message[], replaceFrom?: string): Message[] {
  const cut = replaceFrom ? stored.findIndex((m) => m.name === replaceFrom) : -1;
  const kept = cut >= 0 ? stored.slice(0, cut) : stored;
  const names = new Set(settled.map((m) => m.name));
  return [...kept.filter((m) => !names.has(m.name)), ...settled];
}

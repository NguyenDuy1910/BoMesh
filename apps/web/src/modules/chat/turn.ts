/**
 * One assistant turn, folded from the `:converse` OpenResponses stream
 * (conversation_loop.md "One reply, one response").
 *
 * The server sends a single response per turn: `response.created` names the
 * assistant message in `metadata.message`; every agent step adds output items
 * (`output_index` keeps counting across steps); one terminal event settles it
 * (`response.completed` · `response.incomplete` · `response.failed`).
 * Everything the turn writes and runs is one flow in output order: assistant
 * text and tool steps, each entry updated in place under one id. The answer is
 * the assistant text written after the last tool call. Text a step wrote
 * before calling a tool (or marked `phase: commentary`) is the model saying
 * what it does next: the same entry becomes a note (the server stores only the
 * answer). Citations arrive as `bomesh:document_citation` annotations
 * bracketing the reader-facing `[n]` already in the text; files the turn saved
 * as `bomesh:artifact` annotations or `artifact` tool progress. A search step
 * names its query as its arguments stream and carries what it found
 * (`tool_completed.sources`). A `runtime_limit` the turn ran into is one quiet
 * entry where it happened (live only: the stored message doesn't keep it);
 * like a call, it turns the text before it into a note.
 *
 * Pure (its only dependency is the chat catalog) so it runs under `node --test`.
 */

import { chatText, type ChatText } from "@/i18n/messages/chat";
import { textOf } from "@/lib/i18n";

import { referenceOfWire, samePassage, type Reference, type WireReferenceFields } from "../knowledge/content/reference.ts";

/* ═══════════════ Wire events (the subset the client reads) ═══════════════ */

export interface WireAnnotation {
  type?: string;
  start_index?: number;
  end_index?: number;
  /** `bomesh:document_citation`: one cited reference and the document's reader-facing number. */
  citation?: WireReferenceFields & {
    id?: string;
    reference?: string;
    number?: number;
    title?: string;
    original_url?: string | null;
  };
  artifact?: { id?: string; title?: string; file_name?: string };
}

export interface WirePart {
  type?: string;
  text?: string;
  /** A `refusal` part's text: shown as the answer's text, revealed like any other. */
  refusal?: string;
  annotations?: WireAnnotation[];
}

export interface WireItem {
  type?: string;
  id?: string;
  role?: string;
  phase?: string | null;
  content?: WirePart[];
  call_id?: string;
  name?: string;
  arguments?: string;
  output?: string;
}

export interface WireResponse {
  id?: string;
  status?: string;
  metadata?: Record<string, unknown> | null;
  error?: { code?: string; message?: string } | null;
  incomplete_details?: { reason?: string } | null;
}

export interface WireStatus {
  code?: number;
  message?: string;
  details?: { reason?: string }[];
}

export type StreamEvent =
  | { type: "response.created" | "response.queued" | "response.in_progress"; response: WireResponse }
  | { type: "response.completed" | "response.incomplete"; response: WireResponse }
  | { type: "response.failed"; response: WireResponse; error?: WireStatus }
  | { type: "response.output_item.added" | "response.output_item.done"; output_index: number; item: WireItem }
  | { type: "response.content_part.added" | "response.content_part.done"; output_index: number; content_index: number; part: WirePart }
  | { type: "response.output_text.delta" | "response.refusal.delta"; output_index: number; content_index: number; delta: string }
  | { type: "response.output_text.done"; output_index: number; content_index: number; text: string }
  | { type: "response.refusal.done"; output_index: number; content_index: number; refusal: string }
  | { type: "response.output_text.annotation.added"; output_index: number; content_index: number; annotation_index: number; annotation: WireAnnotation }
  | { type: "response.function_call_arguments.delta"; output_index: number; delta: string }
  | { type: "response.function_call_arguments.done"; output_index: number; arguments: string }
  | { type: "tool_started"; call_id: string; tool_name: string }
  | { type: "tool_progress"; call_id: string; tool_name: string; data?: Record<string, unknown> }
  | { type: "tool_completed"; call_id: string; tool_name: string; status: "completed" | "failed" | "timeout" | "skipped"; sources?: FoundSource[] }
  /** The turn ran into a limit; `message` is model/ops facing, the client words it by `limit`. */
  | { type: "runtime_limit"; limit: string; message?: string }
  | { type: "error"; error: { message?: string; code?: string } };

/* ═══════════════ Client model ═══════════════ */

/** One cited document: its reader-facing number and the references cited from it. */
export interface AnswerSource {
  n: number;
  /** `workspaces/{w}/items/{item}`; empty when unavailable. */
  item: string;
  title: string;
  /** The cited blocks, each opening the Original of its revision with its passage marked; empty when the document can't be opened at them. */
  references: Reference[];
  /** False when the reader can no longer open the document. */
  available: boolean;
  /** Older answers numbered citations, not documents: their extra numbers for this document. */
  aliases?: number[];
  /** The document has a newer revision than the answer (stored answers only). */
  outdated?: boolean;
  /** When that newer revision was created. */
  updateTime?: string;
}

/**
 * One `[n]` marker of an answer: where it is in the answer text (`at`, the UTF-16 offset of its `[`), the number it
 * shows, and the references cited at it — what the marker opens, not its document's first passage. Built from the
 * stream's annotations (their `start_index`) or a stored answer's `Citation.markers`.
 */
export interface AnswerMarker {
  at: number;
  n: number;
  references: Reference[];
  /** False when the reader can no longer open what it cites: the marker shows nothing. */
  available: boolean;
}

export type StepKind = "search" | "find" | "read" | "view" | "skill" | "prepare" | "code" | "export" | "tool";

/** What a `runtime_limit` event names: the turn's steps, tool calls or time ran out, or one command timed out or ran out
 *  of resources. */
export type RuntimeLimit = "steps" | "tool_calls" | "deadline" | "command_timeout" | "resources";

/** A document a tool found (`tool_completed.sources`): readable by the caller. The card shows what it is, where it
 *  lives, how fresh, and its best match (quote and location); opening it shows the Original with that match marked. */
export interface FoundSource extends WireReferenceFields {
  item: string;
  title?: string;
  mime_type?: string | null;
  file_name?: string | null;
  collection?: string | null;
  update_time?: string | null;
}

export interface WorkStep {
  id: string;
  tool: string;
  kind: StepKind;
  /** The reader sees it (`SHOWN`): what was searched and found, what was read. The rest is work behind the answer. */
  shown: boolean;
  /** What it says (`stepLabel`), in the language it was folded in: the flow renders `stepLabel` in the active one. */
  label: string;
  /** What a search looks for (its first query, or the name of the file), as soon as its arguments parse. */
  query?: string;
  /** The ID of the item a read opens, as the call names it. */
  item?: string;
  /** What went wrong with it, as a catalog key (`steps.timedOut` / `steps.failed`). */
  detail?: "timedOut" | "failed";
  live: boolean;
  /** It failed (a tool error or timeout, a command that exited non-zero): file work that stops says so. */
  bad?: boolean;
  /** What the step found, as soon as it finished (a search's documents). */
  sources?: FoundSource[];
}

/**
 * One entry of the turn's flow, in output order (conversation_loop.md "Clients see what ran"): text the assistant
 * wrote, or an action it ran. An entry keeps its `id` for the whole turn, so the screen updates it in place.
 */
export type FlowEntry =
  /** Consecutive assistant text items. `note`: commentary (marked so, or an action follows it), never the answer.
   *  `commentary`: the model marked it so from its first word (`phase: commentary`). */
  | { kind: "text"; id: string; text: string; note: boolean; commentary: boolean; live: boolean }
  | { kind: "step"; id: string; step: WorkStep }
  /** A limit the turn ran into, after what was written and run before it (`label`: in the language it was folded in). */
  | { kind: "limit"; id: string; limit: RuntimeLimit; label: string };

export type TurnStatus = "streaming" | "completed" | "interrupted" | "failed";

export interface Turn {
  /** Assistant message name, once `response.created` named it. */
  message?: string;
  status: TurnStatus;
  error?: string;
  /** ErrorInfo reason of a failure (e.g. `MODEL_STREAM_ERROR`). */
  reason?: string;
  /** The answer, with `[n]` markers. */
  text: string;
  /** The answer's annotations (citations, artifacts), in arrival order, offsets into `text` (code points, as the server
   *  counts): what its stored copy is built from. */
  annotations: WireAnnotation[];
  sources: AnswerSource[];
  /** The answer's markers in text order, each with the references cited at it. */
  markers: AnswerMarker[];
  /** Artifact names (`workspaces/{w}/artifacts/{a}`) the turn saved. */
  artifacts: string[];
  /** Everything the turn wrote and ran, in output order (see {@link FlowEntry}). */
  flow: FlowEntry[];
  startedAt: number;
  finishedAt?: number;
  /** @internal folded output items by `output_index`. */
  items: Record<number, FoldedItem>;
  /** @internal runtime tool facts by call id. */
  tools: Record<string, ToolFact>;
  /** @internal limits the turn ran into, each after the output items seen before it (`after`: their last index). */
  limits: LimitFact[];
}

interface FoldedPart {
  text: string;
  annotations: WireAnnotation[];
}

interface FoldedItem {
  type: string;
  role?: string;
  phase?: string | null;
  callId?: string;
  name?: string;
  arguments?: string;
  output?: string;
  /** `response.output_item.done` arrived. */
  done?: boolean;
  parts: FoldedPart[];
}

interface ToolFact {
  tool: string;
  state: "active" | "completed" | "failed" | "timeout" | "skipped";
  sources?: FoundSource[];
}

interface LimitFact {
  limit: RuntimeLimit;
  after: number;
}

export function emptyTurn(startedAt = Date.now()): Turn {
  return { status: "streaming", text: "", annotations: [], sources: [], markers: [], artifacts: [], flow: [], startedAt, items: {}, tools: {}, limits: [] };
}

const TERMINAL = new Set(["response.completed", "response.incomplete", "response.failed", "error"]);

export function isTerminalEvent(event: StreamEvent): boolean {
  return TERMINAL.has(event.type);
}

/** Fold one event into the turn. Unknown events leave it unchanged. */
export function reduceTurn(turn: Turn, event: StreamEvent, now = Date.now()): Turn {
  switch (event.type) {
    case "response.created":
    case "response.queued":
    case "response.in_progress": {
      const e = event;
      const message = typeof e.response?.metadata?.message === "string" ? e.response.metadata.message : turn.message;
      return { ...turn, message };
    }
    case "response.output_item.added":
    case "response.output_item.done": {
      const e = event;
      return derive({ ...turn, items: { ...turn.items, [e.output_index]: foldItem(turn.items[e.output_index], e.item, e.type.endsWith("done")) } });
    }
    case "response.content_part.added":
    case "response.content_part.done": {
      const e = event;
      const text = partText(e.part);
      return derive(withPart(turn, e.output_index, e.content_index, (p) => ({
        text: text !== undefined && (e.type.endsWith("done") || !p.text) ? text : p.text,
        annotations: mergeAnnotations(p.annotations, e.part?.annotations ?? []),
      })));
    }
    case "response.output_text.delta":
    case "response.refusal.delta": {
      const e = event;
      return derive(withPart(turn, e.output_index, e.content_index, (p) => ({ ...p, text: p.text + (e.delta ?? "") })));
    }
    case "response.output_text.done":
    case "response.refusal.done": {
      const e = event;
      const text = e.type === "response.refusal.done" ? e.refusal : e.text;
      return derive(withPart(turn, e.output_index, e.content_index, (p) => ({ ...p, text: text ?? p.text })));
    }
    case "response.output_text.annotation.added": {
      const e = event;
      return derive(withPart(turn, e.output_index, e.content_index, (p) => ({ ...p, annotations: mergeAnnotations(p.annotations, [e.annotation]) })));
    }
    case "response.function_call_arguments.delta":
    case "response.function_call_arguments.done": {
      const e = event as { output_index: number; delta?: string; arguments?: string };
      const item = turn.items[e.output_index] ?? { type: "function_call", parts: [] };
      const args = e.arguments ?? (item.arguments ?? "") + (e.delta ?? "");
      return derive({ ...turn, items: { ...turn.items, [e.output_index]: { ...item, arguments: args } } });
    }
    case "tool_started":
    case "tool_progress": {
      const e = event as { call_id: string; tool_name: string; data?: Record<string, unknown> };
      const fact = turn.tools[e.call_id];
      let artifacts = turn.artifacts;
      const ref = e.data?.artifact as WireAnnotation["artifact"] | undefined;
      if (ref?.id) artifacts = addArtifact(artifacts, artifactName(turn.message, ref.id));
      return derive({ ...turn, artifacts, tools: { ...turn.tools, [e.call_id]: { ...fact, tool: e.tool_name, state: fact?.state ?? "active" } } });
    }
    case "tool_completed": {
      const e = event;
      return derive({ ...turn, tools: { ...turn.tools, [e.call_id]: { tool: e.tool_name, state: e.status, ...(e.sources?.length ? { sources: e.sources } : {}) } } });
    }
    case "runtime_limit": {
      const e = event;
      if (!isRuntimeLimit(e.limit)) return turn;
      const after = Math.max(-1, ...Object.keys(turn.items).map(Number));
      return derive({ ...turn, limits: [...turn.limits, { limit: e.limit, after }] });
    }
    case "response.completed":
      return settle(derive(turn), "completed", now);
    case "response.incomplete":
      return settle(derive(turn), "interrupted", now);
    case "response.failed": {
      const e = event;
      const reason = e.error?.details?.find((d) => d.reason)?.reason ?? e.response?.error?.code;
      return settle(derive(turn), "failed", now, e.error?.message || e.response?.error?.message || textOf(chatText).ended.failed, reason);
    }
    case "error": {
      const e = event;
      return settle(derive(turn), "failed", now, e.error?.message || textOf(chatText).ended.failed, e.error?.code);
    }
    default:
      return turn;
  }
}

/** The client gave up on the stream (Stop, or the connection dropped). */
export function endTurn(turn: Turn, status: Exclude<TurnStatus, "streaming" | "completed">, error?: string, now = Date.now()): Turn {
  if (turn.status !== "streaming") return turn;
  return settle(turn, status, now, error);
}

function settle(turn: Turn, status: TurnStatus, now: number, error?: string, reason?: string): Turn {
  const flow = turn.flow.map((e): FlowEntry => (e.kind === "step" ? (e.step.live ? { ...e, step: { ...e.step, live: false } } : e) : e.kind === "text" && e.live ? { ...e, live: false } : e));
  return { ...turn, status, error, reason, flow, finishedAt: now };
}

/** A content part's text: an output text's, or a refusal's (shown as the answer). */
function partText(part: WirePart | undefined): string | undefined {
  return typeof part?.text === "string" ? part.text : typeof part?.refusal === "string" ? part.refusal : undefined;
}

function foldItem(previous: FoldedItem | undefined, item: WireItem, done: boolean): FoldedItem {
  const parts = Array.isArray(item.content)
    ? item.content.map((part, i) => {
        const before = previous?.parts[i];
        const own = partText(part);
        const text = own !== undefined && (done || !before?.text) ? own : before?.text ?? "";
        return { text, annotations: mergeAnnotations(before?.annotations ?? [], part.annotations ?? []) };
      })
    : previous?.parts ?? [];
  return {
    type: item.type ?? previous?.type ?? "message",
    role: item.role ?? previous?.role,
    phase: item.phase !== undefined ? item.phase : previous?.phase,
    callId: item.call_id ?? previous?.callId,
    name: item.name ?? previous?.name,
    arguments: item.arguments ?? previous?.arguments,
    output: item.output ?? previous?.output,
    parts,
    done: done || previous?.done,
  };
}

function withPart(turn: Turn, outputIndex: number, contentIndex: number, update: (part: FoldedPart) => FoldedPart): Turn {
  const item = turn.items[outputIndex] ?? { type: "message", role: "assistant", parts: [] };
  const parts = [...item.parts];
  while (parts.length <= contentIndex) parts.push({ text: "", annotations: [] });
  parts[contentIndex] = update(parts[contentIndex]!);
  return { ...turn, items: { ...turn.items, [outputIndex]: { ...item, parts } } };
}

function mergeAnnotations(current: WireAnnotation[], next: WireAnnotation[]): WireAnnotation[] {
  if (!next.length) return current;
  const seen = new Set(current.map((a) => JSON.stringify(a)));
  const out = [...current];
  for (const a of next) {
    const key = JSON.stringify(a);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(a);
    }
  }
  return out;
}

/** Recompute the answer text, sources, markers, artifacts and flow from the folded items. */
function derive(turn: Turn): Turn {
  const indexes = Object.keys(turn.items).map(Number).sort((a, b) => a - b);
  const lastAction = lastActionIndex(turn, indexes);
  const answerItems = indexes.filter((i) => i > lastAction).map((i) => turn.items[i]!).filter((it) => isAssistantText(it) && it.phase !== "commentary");
  const parts = answerItems.flatMap((it) => it.parts);
  const text = parts.map((p) => p.text).join("");
  // A part's annotations count from its own start: move them into the answer's text (code points, like the server).
  const annotations: WireAnnotation[] = [];
  let base = 0;
  for (const p of parts) {
    for (const a of p.annotations) annotations.push(base && typeof a.start_index === "number" ? { ...a, start_index: a.start_index + base, end_index: (a.end_index ?? a.start_index) + base } : a);
    base += codePointLength(p.text);
  }
  const sources = sourcesFromAnnotations(annotations);
  const markers = markersFromAnnotations(text, annotations);
  let artifacts = turn.artifacts;
  for (const it of indexes.map((i) => turn.items[i]!)) {
    for (const p of it.parts) for (const a of p.annotations) if (a.type === "bomesh:artifact" && a.artifact?.id) artifacts = addArtifact(artifacts, artifactName(turn.message, a.artifact.id));
  }
  return { ...turn, text, annotations, sources, markers, artifacts, flow: flowOf(turn, indexes, lastAction) };
}

/** The last output index an action covers: a call, or the items before a limit the turn ran into. Text up to it is a
 *  note; the text after it is the answer. */
function lastActionIndex(turn: Turn, indexes: number[]): number {
  let last = turn.limits.at(-1)?.after ?? -1;
  for (const i of indexes) if (turn.items[i]!.type === "function_call" && i > last) last = i;
  return last;
}

const isAssistantText = (it: FoldedItem) => it.type === "message" && (it.role ?? "assistant") === "assistant";

function addArtifact(list: string[], name: string): string[] {
  return list.includes(name) ? list : [...list, name];
}

/** `workspaces/{w}/artifacts/{id}`, the workspace taken from the assistant message name. */
export function artifactName(message: string | undefined, id: string): string {
  if (id.includes("/")) return id;
  const ws = message?.match(/^(workspaces\/[^/]+)\//)?.[1];
  return ws ? `${ws}/artifacts/${id}` : id;
}

/** Group streamed citation annotations by their reader-facing number (one per document); a citation that can't be
 *  opened (no item, revision, version or block) is dropped, a repeated one kept once. */
export function sourcesFromAnnotations(annotations: readonly WireAnnotation[]): AnswerSource[] {
  const byNumber = new Map<number, AnswerSource>();
  for (const a of annotations) {
    const c = a.citation;
    if (a.type !== "bomesh:document_citation" || !c || typeof c.number !== "number") continue;
    const reference = referenceOfWire(c);
    if (!reference) continue;
    let source = byNumber.get(c.number);
    if (!source) {
      source = { n: c.number, item: reference.item, title: c.title ?? "", references: [], available: true };
      byNumber.set(c.number, source);
    }
    if (!source.references.some((r) => samePassage(r, reference))) source.references.push(reference);
  }
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}

/** The markers of a streamed answer, from its annotations (offsets into `text`, code points): each `[n]` with the
 *  references cited at it, in text order. An annotation that does not land on its marker is left out (the marker then
 *  stays text), never guessed. */
export function markersFromAnnotations(text: string, annotations: readonly WireAnnotation[]): AnswerMarker[] {
  const cited = annotations.filter((a) => a.type === "bomesh:document_citation" && typeof a.citation?.number === "number" && typeof a.start_index === "number");
  const offsets = utf16Offsets(text, cited.map((a) => a.start_index!));
  const byAt = new Map<number, AnswerMarker>();
  cited.forEach((a, i) => {
    const at = offsets[i]!;
    const n = a.citation!.number!;
    if (!text.startsWith(`[${n}]`, at)) return;
    let marker = byAt.get(at);
    if (!marker) byAt.set(at, (marker = { at, n, references: [], available: true }));
    const reference = referenceOfWire(a.citation);
    if (reference && !marker.references.some((r) => samePassage(r, reference))) marker.references.push(reference);
  });
  return [...byAt.values()].sort((a, b) => a.at - b.at);
}

/** How many code points `text` has (the server's offsets count code points; a JS string indexes UTF-16 units). */
export function codePointLength(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/** The UTF-16 offsets in `text` of code-point offsets, in one pass (the same numbers when `text` has no surrogate pair). */
export function utf16Offsets(text: string, codePoints: readonly number[]): number[] {
  if (!/[\uD800-\uDFFF]/.test(text)) return [...codePoints];
  const order = codePoints.map((cp, i) => [cp, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(codePoints.length);
  let units = 0;
  let cp = 0;
  let k = 0;
  for (const ch of text) {
    while (k < order.length && order[k]![0] <= cp) out[order[k++]![1]] = units;
    units += ch.length;
    cp++;
  }
  while (k < order.length) out[order[k++]![1]] = units;
  return out;
}

/* ═══════════════ Work steps ═══════════════ */

const TOOL_KIND: Record<string, StepKind> = {
  knowledge_search: "search",
  find_resources: "find",
  read_resource: "read",
  inspect_resource: "read",
  materialize_sandbox_resource: "prepare",
  run_shell: "code",
  export_sandbox_file: "export",
  // Starts a Work quiz or report; its card under the answer is the result.
  create_quiz: "export",
  create_report: "export",
};

/**
 * The kinds of step the reader sees. Only what the reader can use is shown — what was searched (with what it found)
 * and what was read; the work behind an answer or a file (a secure workspace, instructions, code, looking at a file,
 * saving it) is not: the answer and the file card are its result. While a step that isn't shown runs, the live row only
 * says the assistant is working.
 */
const SHOWN: Partial<Record<StepKind, true>> = { search: true, find: true, read: true };

/** What a step says in `t`'s language: what it does while it runs, then what it did. */
export function stepLabel(t: ChatText, step: Pick<WorkStep, "kind" | "live">): string {
  const kind = step.kind;
  if (kind !== "search" && kind !== "find" && kind !== "read") return t.steps.working;
  return step.live ? t.steps[kind].live : t.steps[kind].done;
}

const RUNTIME_LIMITS: Record<RuntimeLimit, true> = { steps: true, tool_calls: true, deadline: true, command_timeout: true, resources: true };
const isRuntimeLimit = (limit: unknown): limit is RuntimeLimit => typeof limit === "string" && Object.hasOwn(RUNTIME_LIMITS, limit);

/**
 * The flow in output order: assistant text (consecutive items as one entry, keyed by the first one's index), tool
 * steps, and the limits the turn ran into, each after the items seen before it. Text is a note when it is marked
 * commentary or a call or limit follows it; the text after the last of them is the answer being written. Entries only
 * ever append or change in place: an entry's id never changes.
 */
function flowOf(turn: Turn, indexes: number[], lastAction: number): FlowEntry[] {
  const streaming = turn.status === "streaming";
  const outputs = new Map<string, string>();
  for (const i of indexes) {
    const it = turn.items[i]!;
    if (it.type === "function_call_output" && it.callId) outputs.set(it.callId, it.output ?? "");
  }
  const flow: FlowEntry[] = [];
  const seen = new Set<string>();
  let open: Extract<FlowEntry, { kind: "text" }> | null = null;
  let limit = 0;
  const limitsBefore = (index: number) => {
    for (; limit < turn.limits.length && turn.limits[limit]!.after < index; limit++) {
      const fact = turn.limits[limit]!;
      flow.push({ kind: "limit", id: `limit-${limit}`, limit: fact.limit, label: textOf(chatText).steps.limits[fact.limit] });
      open = null;
    }
  };
  for (const i of indexes) {
    limitsBefore(i);
    const it = turn.items[i]!;
    if (isAssistantText(it)) {
      const words = it.parts.map((p) => p.text).join("");
      const note = i <= lastAction || it.phase === "commentary";
      const live = streaming && !it.done;
      // Consecutive items of one kind are one entry (a paragraph break between them); commentary and answer text
      // never share one, so a note keeps its own placement.
      if (open && open.commentary === (it.phase === "commentary")) {
        open.text += `\n\n${words}`;
        open.note ||= note;
        open.live ||= live;
      } else {
        open = { kind: "text", id: `text-${i}`, text: words, note, commentary: it.phase === "commentary", live };
        flow.push(open);
      }
      continue;
    }
    if (it.type !== "function_call") continue;
    open = null;
    const id = it.callId ?? `call-${i}`;
    seen.add(id);
    flow.push({ kind: "step", id: `step-${id}`, step: step(id, it.name ?? turn.tools[id]?.tool ?? "tool", turn.tools[id], outputs.get(id), it.arguments, streaming) });
  }
  limitsBefore(Infinity);
  // Runtime facts for calls whose item hasn't arrived yet.
  for (const [id, fact] of Object.entries(turn.tools)) {
    if (!seen.has(id)) flow.push({ kind: "step", id: `step-${id}`, step: step(id, fact.tool, fact, outputs.get(id), undefined, streaming) });
  }
  return flow.filter((e) => e.kind !== "text" || e.text.trim());
}

/** A row of the flow: an entry, or reads that follow one another as one (`reads`), under the first one's id. */
export type FlowRow = FlowEntry & { reads?: readonly WorkStep[] };

/** The entries the reader sees with reads that follow one another as one row, so ten documents read are one line and not
 *  ten alike. A failed read stands on its own. */
export function flowRows(shown: readonly FlowEntry[]): FlowRow[] {
  const rows: FlowRow[] = [];
  for (const e of shown) {
    const read = e.kind === "step" && e.step.kind === "read" && !e.step.bad;
    const last = rows.at(-1);
    if (read && last?.reads) rows[rows.length - 1] = { ...last, reads: [...last.reads, e.step] };
    else rows.push(read ? { ...e, reads: [e.step] } : e);
  }
  return rows;
}

/** Where a note the model marked as commentary goes: into the flow, nowhere yet (still being written), or nowhere. */
export type NotePlacement = "flow" | "wait" | "gone";

/**
 * What makes a note technical — about the work behind the answer rather than for the reader: code or markup, paths
 * and file types of code, the tools and libraries the work runs, the commands it runs again and the errors it fixes.
 * The tools' own names come from {@link TOOL_KIND}. Everything else the model says about what it does is for the reader.
 */
// i18n-exempt: Vietnamese and English words matched in the model's own commentary, not interface text.
const TECHNICAL_NOTE: readonly RegExp[] = [
  /`|[{}]|=>|==|\w\(\)/u,
  /(?:^|[\s("“'])(?:~|\.{1,2})?\/[\w.-]+\/[\w./-]*/u,
  /sandbox:|file:\/\/|\.(?:py|js|ts|sh|json|ipynb|log)\b/iu,
  /\b(?:python|pip|openpyxl|pandas|numpy|matplotlib|libreoffice|soffice|reportlab|bash|shell|terminal|sandbox|script|stderr|stdout|traceback|exit code)\b/iu,
  /(?:đường dẫn|thư mục|câu lệnh|dòng lệnh|chạy lệnh|chạy mã|chạy code|chạy lại|mã nguồn|thư viện|biến môi trường|cú pháp|bị lỗi|gặp lỗi|báo lỗi|sửa lỗi|không cho phép|không hợp lệ|không hỗ trợ|file path|command|run again|rerun|run the code|syntax error|library|not allowed|invalid|not supported)/iu,
];
const TOOL_NAMES = new RegExp(`\\b(?:${Object.keys(TOOL_KIND).join("|")})\\b`, "u");
export const technicalNote = (text: string): boolean => TOOL_NAMES.test(text) || TECHNICAL_NOTE.some((pattern) => pattern.test(text));

/**
 * Each commentary note's place. A note shows once it is written, whole, where it was written (a note is one short unit:
 * shown before it ends, a later word could still make it technical and take it back); a technical one never shows.
 * What it is about, not what follows it, decides: a note above work the reader never sees still tells them what is
 * being done. The answer (`answerId`) is never a note.
 */
export function notePlacement(entries: readonly FlowEntry[], answerId: string | undefined): Map<string, NotePlacement> {
  const placed = new Map<string, NotePlacement>();
  for (const e of entries) {
    if (e.kind !== "text" || !e.commentary || e.id === answerId) continue;
    placed.set(e.id, e.live ? "wait" : technicalNote(e.text) ? "gone" : "flow");
  }
  return placed;
}

function step(id: string, tool: string, fact: ToolFact | undefined, output: string | undefined, args: string | undefined, streaming: boolean): WorkStep {
  const resource = TOOL_KIND[tool] === "read" ? resourceId(args) : "";
  const kind = TOOL_KIND[tool] === "read" ? resourceKind(resource) : TOOL_KIND[tool] ?? "tool";
  const live = streaming && output === undefined && (!fact || fact.state === "active");
  const shown = !!SHOWN[kind];
  const bad = fact?.state === "failed" || fact?.state === "timeout" || (kind === "code" && shellFailed(output));
  const detail = fact?.state === "timeout" ? "timedOut" : fact?.state === "failed" ? "failed" : undefined;
  const sources = !live && fact?.sources?.length ? fact.sources : undefined;
  const query = kind === "search" ? searchQuery(args) : kind === "find" ? nameLookedFor(args) : undefined;
  const label = stepLabel(textOf(chatText), { kind, live });
  return { id, tool, kind, shown, label, live, ...(query ? { query } : {}), ...(kind === "read" ? { item: resource.slice(resource.lastIndexOf("/") + 1) } : {}), ...(detail ? { detail } : {}), ...(bad ? { bad } : {}), ...(sources ? { sources } : {}) };
}

/** The `resource_id` of a `read_resource` / `inspect_resource` call, once it is written out. */
const resourceId = (args: string | undefined): string => streamedString(args && /"resource_id"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(args)?.[1]) ?? "";

/** What such a call reads: a skill's
 *  instructions (`/skills/…`), a document (its id, or its `…/items/…` name), else — a sandbox path or file name, or an
 *  id not written out yet — a sandbox file: work behind the answer, never shown. */
function resourceKind(id: string): StepKind {
  if (id.startsWith("/skills/")) return "skill";
  return /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(id) || /(^|\/)items\/[^/]+$/.test(id) ? "read" : "view";
}

/** The first query of a `knowledge_search` call (`{queries: [...]}`), as far as its arguments have streamed: the live
 *  row names what is searched while the model is still writing the call. */
function searchQuery(args: string | undefined): string | undefined {
  return streamedString(args && /"quer(?:ies|y)"\s*:\s*\[?\s*"((?:[^"\\]|\\.)*)/.exec(args)?.[1])?.trim() || undefined;
}

/** The words of the name a `find_resources` call looks for (`null` when it goes by other facts only). */
const nameLookedFor = (args: string | undefined): string | undefined => streamedString(args && /"name"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(args)?.[1])?.trim() || undefined;

/** A JSON string's streamed contents, decoded; a cut escape (`\`, `\u00`) waits for the rest of it. */
function streamedString(written: string | undefined): string | undefined {
  if (!written) return undefined;
  try {
    return JSON.parse(`"${written.replace(/\\(u[0-9a-fA-F]{0,3})?$/, "")}"`) as string;
  } catch {
    return undefined;
  }
}

/** One entry of `run_shell`'s output JSON (only whether it failed matters here). */
interface ShellResult {
  exit_code?: number;
  timed_out?: boolean;
}

/** Whether a `run_shell` call failed: a command exited non-zero or timed out, or the output is not its results JSON
 *  (a tool error). */
function shellFailed(output: string | undefined): boolean {
  if (output === undefined) return false;
  try {
    const parsed = JSON.parse(output) as { results?: unknown };
    if (!Array.isArray(parsed.results)) return true;
    return (parsed.results as ShellResult[]).some((r) => r.timed_out || (r.exit_code ?? 0) !== 0);
  } catch {
    return true;
  }
}

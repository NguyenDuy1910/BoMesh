import assert from "node:assert/strict";
import test from "node:test";

import type { FlowEntry, StreamEvent, Turn, WireAnnotation } from "../src/modules/chat/turn.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { parseFrame, SseDecoder } = await import("../src/lib/api/sse.ts");
const { flowRows, emptyTurn, endTurn, notePlacement, reduceTurn, sourcesFromAnnotations, technicalNote } = await import("../src/modules/chat/turn.ts");

// --- SSE framing ----------------------------------------------------------

test("frames split across chunks, lines and CRLF come out whole; ids and heartbeats are read", () => {
  const decoder = new SseDecoder();
  const out = [
    ...decoder.push("id: 7\nevent: response.output_text.delta\r\nda"),
    ...decoder.push('ta: {"delta":"Hel'),
    ...decoder.push('lo"}\r'),
    ...decoder.push("\n\r\n: ping\n\nevent: response.completed\ndata: {}\n\n"),
  ];
  assert.deepEqual(out, [
    { event: "response.output_text.delta", data: '{"delta":"Hello"}', id: "7" },
    { event: "response.completed", data: "{}", id: "7" },
  ]);
});

test("a frame arriving in many small chunks is scanned once, not once per chunk", () => {
  // 64k of data in 1-byte pushes: the whole frame must not be re-scanned on every push.
  const payload = `data: ${JSON.stringify({ output: "x".repeat(64 * 1024) })}\n\n`;
  const decoder = new SseDecoder();
  const started = performance.now();
  let out: ReturnType<typeof decoder.push> = [];
  for (const ch of payload) out = out.concat(decoder.push(ch));
  const ms = performance.now() - started;
  assert.equal(out.length, 1);
  assert.equal(JSON.parse(out[0]!.data).output.length, 64 * 1024);
  assert.ok(ms < 500, `${ms.toFixed(0)}ms for 64k single-byte pushes`);
});

test("a multi-byte character split between reads is decoded once", () => {
  const decoder = new SseDecoder();
  const bytes = new TextEncoder().encode('data: {"delta":"Tết"}\n\n');
  const cut = bytes.indexOf(0xe1) + 1; // inside "ế"
  const out = [...decoder.push(bytes.slice(0, cut)), ...decoder.push(bytes.slice(cut))];
  assert.equal(out.length, 1);
  assert.equal(JSON.parse(out[0]!.data).delta, "Tết");
});

test("multiline data joins with newlines and the last frame flushes at end", () => {
  const decoder = new SseDecoder();
  assert.deepEqual(decoder.push("data: a\ndata: b"), []);
  assert.deepEqual(decoder.end(), [{ event: "message", data: "a\nb" }]);
});

test("the event name fills a payload without a type; bad JSON is skipped", () => {
  assert.deepEqual(parseFrame({ event: "tool_started", data: '{"call_id":"c1"}' }), { call_id: "c1", type: "tool_started" });
  assert.equal(parseFrame({ event: "x", data: "{nope" }), null);
});

// --- turn folding ---------------------------------------------------------

const msg = "workspaces/w1/conversations/c1/messages/m2";
const cite = (number: number, item: string, ref: string, start: number, extra: Partial<NonNullable<WireAnnotation["citation"]>> = {}): WireAnnotation => ({
  type: "bomesh:document_citation",
  start_index: start,
  end_index: start + 3,
  citation: {
    id: `c-${number}-${ref}`,
    reference: `turn-ref-${ref}`,
    number,
    item: `workspaces/w1/items/${item}`,
    title: `${item}.pdf`,
    revision: `workspaces/w1/items/${item}/revisions/3`,
    structure_version: "0123456789abcdef",
    refs: [ref],
    quote: "quote",
    location: "2. Eligibility",
    highlights: [{ pageNumber: 2, boxes: [{ left: 0.1, top: 0.2, right: 0.9, bottom: 0.3 }] }],
    original_url: null,
    ...extra,
  },
});

function run(events: StreamEvent[], start: Turn = emptyTurn(0)): Turn {
  return events.reduce((turn, event) => reduceTurn(turn, event, 1000), start);
}

test("created names the assistant message; deltas build the answer", () => {
  const turn = run([
    { type: "response.created", response: { id: "r", status: "in_progress", metadata: { message: msg } } },
    { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", content: [] } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Leave is " },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "20 weeks" },
  ]);
  assert.equal(turn.message, msg);
  assert.equal(turn.text, "Leave is 20 weeks");
  assert.equal(turn.status, "streaming");
});

/** The flow as `[id, kind, words or label, note/live]` rows (a limit: `[id, "limit", label]`); a step the reader never
 *  sees reads `hidden` in place of its label. */
const rows = (turn: Turn) => turn.flow.map((e) => (e.kind === "text" ? [e.id, "text", e.text, e.note] : e.kind === "limit" ? [e.id, "limit", e.label] : [e.id, e.step.kind, e.step.shown ? e.step.label : "hidden", e.step.live]));

test("text written before a tool call becomes a note in place; the answer is what follows the last call", () => {
  const turn = run([
    { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "I’ll look through the HR policies." }] } },
    { type: "response.output_item.done", output_index: 0, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "I’ll look through the HR policies." }] } },
  ]);
  // Nothing says yet whether an action follows: it is the answer being written.
  assert.equal(turn.text, "I’ll look through the HR policies.");
  assert.deepEqual(rows(turn), [["text-0", "text", "I’ll look through the HR policies.", false]]);

  const searching = run([
    { type: "response.output_item.added", output_index: 1, item: { type: "function_call", call_id: "c1", name: "knowledge_search", arguments: "" } },
    { type: "response.function_call_arguments.delta", output_index: 1, delta: '{"queries":["parental le' },
    { type: "tool_started", call_id: "c1", tool_name: "knowledge_search" },
  ], turn);
  assert.equal(searching.text, "");
  assert.deepEqual(rows(searching), [
    ["text-0", "text", "I’ll look through the HR policies.", true],
    ["step-c1", "search", "Đang tìm trong tài liệu", true],
  ]);
  assert.equal((searching.flow[1] as Extract<FlowEntry, { kind: "step" }>).step.query, "parental le", "the query shows as it is written");

  const done = run([
    { type: "response.function_call_arguments.done", output_index: 1, arguments: '{"queries":["parental leave"]}' },
    { type: "tool_completed", call_id: "c1", tool_name: "knowledge_search", status: "completed" },
    { type: "response.output_item.done", output_index: 2, item: { type: "function_call_output", call_id: "c1", output: "…" } },
    { type: "response.output_item.added", output_index: 3, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "The policy covers it; I’ll read it." }] } },
    { type: "response.output_item.added", output_index: 4, item: { type: "function_call", call_id: "c2", name: "read_resource", arguments: '{"resource_id":"9b2f6c1e-4a7d-4c1b-8e2a-3f5d6c7b8a90"}' } },
    { type: "response.output_item.done", output_index: 5, item: { type: "function_call_output", call_id: "c2", output: "…" } },
    { type: "response.output_text.delta", output_index: 6, content_index: 0, delta: "Answer" },
  ], searching);
  assert.equal(done.text, "Answer");
  // Notes and actions interleave in output order; no counts or timings on any step.
  assert.deepEqual(rows(done), [
    ["text-0", "text", "I’ll look through the HR policies.", true],
    ["step-c1", "search", "Đã tìm trong tài liệu", false],
    ["text-3", "text", "The policy covers it; I’ll read it.", true],
    ["step-c2", "read", "Đã đọc tài liệu", false],
    ["text-6", "text", "Answer", false],
  ]);
});

test("documents read one after another are one row under the first one's id; a note or a failed read between them starts another", () => {
  const read = (i: number, id: string, status = "completed"): StreamEvent[] => [
    { type: "response.output_item.added", output_index: i, item: { type: "function_call", call_id: id, name: "read_resource", arguments: `{"resource_id":"9b2f6c1e-4a7d-4c1b-8e2a-3f5d6c7b8a9${i % 10}"}` } },
    { type: "tool_completed", call_id: id, tool_name: "read_resource", status } as StreamEvent,
  ];
  const turn = run([
    ...read(0, "a"),
    ...read(1, "b"),
    { type: "response.output_item.added", output_index: 2, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "One more." }] } },
    ...read(3, "c"),
    ...read(4, "d", "failed"),
    ...read(5, "e"),
  ]);
  assert.deepEqual(flowRows(turn.flow).map((e) => [e.id, e.reads?.map((s) => s.item?.slice(-1)).join("") ?? ""]), [
    ["step-a", "01"],
    ["text-2", ""],
    ["step-c", "3"],
    ["step-d", ""],
    ["step-e", "5"],
  ]);
});

test("the flow only grows: no entry ever changes its id or moves", () => {
  const events: StreamEvent[] = [
    { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", content: [] } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Looking " },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "it up." },
    { type: "response.output_item.added", output_index: 1, item: { type: "function_call", call_id: "c1", name: "knowledge_search", arguments: "" } },
    { type: "tool_started", call_id: "c1", tool_name: "knowledge_search" },
    { type: "tool_completed", call_id: "c1", tool_name: "knowledge_search", status: "completed" },
    { type: "response.output_item.done", output_index: 2, item: { type: "function_call_output", call_id: "c1", output: "…" } },
    { type: "response.output_item.added", output_index: 3, item: { type: "message", role: "assistant", content: [] } },
    { type: "response.output_text.delta", output_index: 3, content_index: 0, delta: "Then " },
    { type: "tool_started", call_id: "c2", tool_name: "run_shell" },
    { type: "response.output_item.added", output_index: 4, item: { type: "function_call", call_id: "c2", name: "run_shell", arguments: "" } },
    { type: "response.output_item.added", output_index: 6, item: { type: "message", role: "assistant", content: [] } },
    { type: "response.output_text.delta", output_index: 6, content_index: 0, delta: "Done." },
    { type: "response.completed", response: {} },
  ];
  let turn = emptyTurn(0);
  for (const event of events) {
    const before = turn.flow.map((e) => e.id);
    turn = reduceTurn(turn, event, 1000);
    assert.deepEqual(turn.flow.map((e) => e.id).slice(0, before.length), before, `after ${event.type}`);
  }
  assert.deepEqual(turn.flow.map((e) => e.id), ["text-0", "step-c1", "text-3", "step-c2", "text-6"]);
});

test("a resource read is shown only when it reads a document (instructions and sandbox files are work behind the answer); a limit is one note where it happened", () => {
  const reading = run([
    { type: "response.output_item.added", output_index: 0, item: { type: "function_call", call_id: "c1", name: "read_resource", arguments: "" } },
    { type: "response.function_call_arguments.delta", output_index: 0, delta: '{"resource_id":"/skills/xlsx/SKI' },
    { type: "tool_started", call_id: "c1", tool_name: "read_resource" },
  ]);
  assert.deepEqual(rows(reading), [["step-c1", "view", "hidden", true]], "a resource_id still being written shows nothing until it names a document");

  const skillRead = run([{ type: "response.function_call_arguments.delta", output_index: 0, delta: 'LL.md","offset":null' }], reading);
  assert.deepEqual(rows(skillRead), [["step-c1", "skill", "hidden", true]]);
  const skill = (skillRead.flow[0] as Extract<FlowEntry, { kind: "step" }>).step;
  assert.equal(skill.query, undefined, "a skill read names no path or skill");
  assert.equal(skill.detail, undefined);

  const turn = run([
    { type: "response.function_call_arguments.done", output_index: 0, arguments: '{"resource_id":"/skills/xlsx/SKILL.md","offset":null,"limit":null,"pages":null}' },
    { type: "tool_completed", call_id: "c1", tool_name: "read_resource", status: "completed" },
    { type: "response.output_item.done", output_index: 1, item: { type: "function_call_output", call_id: "c1", output: "…" } },
    { type: "response.output_item.added", output_index: 2, item: { type: "function_call", call_id: "c2", name: "read_resource", arguments: '{"resource_id":"~/outputs/report.xlsx","offset":null,"limit":null,"pages":null}' } },
    { type: "response.output_item.done", output_index: 3, item: { type: "function_call_output", call_id: "c2", output: "…" } },
    { type: "response.output_item.added", output_index: 4, item: { type: "function_call", call_id: "c3", name: "inspect_resource", arguments: '{"resource_id":"chart-page-1.png"}' } },
    { type: "response.output_item.done", output_index: 5, item: { type: "function_call_output", call_id: "c3", output: "…" } },
    { type: "response.output_item.added", output_index: 6, item: { type: "function_call", call_id: "c4", name: "read_resource", arguments: '{"resource_id":"9b2f6c1e-4a7d-4c1b-8e2a-3f5d6c7b8a90","offset":null,"limit":null,"pages":null}' } },
    { type: "response.output_item.done", output_index: 7, item: { type: "function_call_output", call_id: "c4", output: "…" } },
    { type: "runtime_limit", limit: "tool_calls", message: "Tool call budget exhausted." },
    { type: "runtime_limit", limit: "quota", message: "Not a limit the client knows." },
    { type: "response.output_item.added", output_index: 8, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Here is what is done." }] } },
    { type: "response.completed", response: {} },
  ], skillRead);
  assert.deepEqual(rows(turn), [
    ["step-c1", "skill", "hidden", false],
    ["step-c2", "view", "hidden", false],
    ["step-c3", "view", "hidden", false],
    ["step-c4", "read", "Đã đọc tài liệu", false],
    ["limit-0", "limit", "Đã dừng vì đạt giới hạn số thao tác"],
    ["text-8", "text", "Here is what is done.", false],
  ]);
  assert.equal(turn.text, "Here is what is done.");
});

test("each limit kind has its wording; an unknown one shows nothing; text before a limit is a note", () => {
  const events: StreamEvent[] = [
    { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Working on it." }] } },
    { type: "runtime_limit", limit: "deadline", message: "Turn deadline reached." },
    { type: "runtime_limit", limit: "unknown_limit", message: "?" },
    { type: "runtime_limit", limit: "steps", message: "Step budget exhausted." },
    { type: "runtime_limit", limit: "command_timeout", message: "A command timed out." },
    { type: "runtime_limit", limit: "resources", message: "A command was killed (exit 137)." },
    { type: "response.output_item.added", output_index: 1, item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Done so far." }] } },
  ];
  let turn = emptyTurn(0);
  for (const event of events) {
    const before = turn.flow.map((e) => e.id);
    turn = reduceTurn(turn, event, 1000);
    assert.deepEqual(turn.flow.map((e) => e.id).slice(0, before.length), before, `after ${event.type}`);
  }
  assert.deepEqual(rows(turn), [
    ["text-0", "text", "Working on it.", true],
    ["limit-0", "limit", "Đã dừng vì hết thời gian cho phép"],
    ["limit-1", "limit", "Đã dừng vì đạt giới hạn số bước"],
    ["limit-2", "limit", "Một bước xử lý chạy quá lâu nên đã dừng"],
    ["limit-3", "limit", "Một bước xử lý bị dừng vì vượt quá mức cho phép"],
    ["text-1", "text", "Done so far.", false],
  ]);
  assert.equal(turn.text, "Done so far.");
  assert.equal(reduceTurn(emptyTurn(0), { type: "runtime_limit", limit: "unknown_limit" }).flow.length, 0);
});

test("text marked commentary is a note from its first word", () => {
  const turn = run([
    { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", phase: "commentary", content: [] } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Checking the handbook" },
  ]);
  assert.equal(turn.text, "", "commentary is never the answer");
  assert.deepEqual(turn.flow.map((e) => e.kind === "text" && [e.note, e.live]), [[true, true]]);
});

test("a finished search shows what it found before the answer starts", () => {
  const found = [{ item: "workspaces/w1/items/doc-a", title: "Leave policy", mime_type: "application/pdf", collection: "HR", update_time: "2026-11-01T00:00:00Z", revision: "workspaces/w1/items/doc-a/revisions/2", structure_version: "0123456789abcdef", refs: ["texts/4"], quote: "Employees get 20 days.", location: "Annual leave", highlights: [{ pageNumber: 4, boxes: [] }] }];
  const step = (turn: Turn) => (turn.flow[0] as Extract<FlowEntry, { kind: "step" }>).step;
  const turn = run([
    { type: "response.output_item.added", output_index: 0, item: { type: "function_call", call_id: "c1", name: "knowledge_search", arguments: "" } },
    { type: "tool_started", call_id: "c1", tool_name: "knowledge_search" },
    { type: "tool_completed", call_id: "c1", tool_name: "knowledge_search", status: "completed", sources: found },
  ]);
  assert.equal(turn.text, "");
  assert.deepEqual([step(turn).live, step(turn).sources], [false, found]);

  const live = run([{ type: "response.output_item.added", output_index: 0, item: { type: "function_call", call_id: "c1", name: "knowledge_search", arguments: "" } }]);
  assert.equal(step(live).sources, undefined, "nothing is listed while the search runs");
});

test("citation annotations group references under one number per document", () => {
  const turn = run([
    { type: "response.created", response: { metadata: { message: msg } } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "A [1]" },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 0, annotation_index: 0, annotation: cite(1, "doc-a", "texts/1", 2) },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: " B [2]" },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 0, annotation_index: 1, annotation: cite(2, "doc-b", "tables/0", 8) },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 0, annotation_index: 2, annotation: cite(1, "doc-a", "texts/3", 2) },
  ]);
  assert.deepEqual(turn.sources.map((s) => [s.n, s.item, s.references.map((r) => r.refs.join())]), [
    [1, "workspaces/w1/items/doc-a", ["texts/1", "texts/3"]],
    [2, "workspaces/w1/items/doc-b", ["tables/0"]],
  ]);
  // The same annotation arriving again (item done) is not counted twice.
  const again = run([{ type: "response.output_text.annotation.added", output_index: 0, content_index: 0, annotation_index: 0, annotation: cite(1, "doc-a", "texts/1", 2) }], turn);
  assert.equal(again.sources[0]!.references.length, 2);
});

test("a citation annotation becomes an openable reference", () => {
  const [source, ...rest] = sourcesFromAnnotations([cite(4, "doc-a", "texts/31", 0, { refs: ["texts/31", "texts/32"], highlights: null, location: "" })]);
  assert.equal(rest.length, 0);
  assert.deepEqual(source, {
    n: 4,
    item: "workspaces/w1/items/doc-a",
    title: "doc-a.pdf",
    available: true,
    references: [
      {
        item: "workspaces/w1/items/doc-a",
        revision: "workspaces/w1/items/doc-a/revisions/3",
        structureVersion: "0123456789abcdef",
        refs: ["texts/31", "texts/32"],
        quote: "quote",
        location: "",
        highlights: [],
      },
    ],
  });
  const [paged] = sourcesFromAnnotations([cite(1, "doc-a", "texts/1", 0)]);
  assert.deepEqual([paged!.references[0]!.location, paged!.references[0]!.highlights], ["2. Eligibility", [{ pageNumber: 2, boxes: [{ left: 0.1, top: 0.2, right: 0.9, bottom: 0.3 }] }]]);
});

test("citation annotations without blocks, revision or version are dropped; sources come out in number order", () => {
  const sources = sourcesFromAnnotations([
    cite(3, "doc-c", "texts/1", 0),
    cite(1, "doc-a", "texts/1", 0, { refs: [] }),
    cite(2, "doc-b", "texts/1", 0, { structure_version: undefined }),
    cite(5, "doc-e", "texts/1", 0, { revision: undefined }),
    cite(1, "doc-a", "texts/2", 0),
    { type: "bomesh:artifact", artifact: { id: "a1" } },
    { ...cite(6, "doc-f", "texts/1", 0), type: "other" },
  ]);
  assert.deepEqual(sources.map((s) => [s.n, s.item, s.references.map((r) => r.refs.join())]), [
    [1, "workspaces/w1/items/doc-a", ["texts/2"]],
    [3, "workspaces/w1/items/doc-c", ["texts/1"]],
  ]);
});

test("one passage cited twice under one number is one reference; another quote or version is another passage", () => {
  const [source] = sourcesFromAnnotations([cite(1, "doc-a", "texts/1", 0), cite(1, "doc-a", "texts/1", 10), cite(1, "doc-a", "texts/1", 20, { quote: "another row" }), cite(1, "doc-a", "texts/1", 30, { structure_version: "fedcba9876543210" })]);
  assert.deepEqual(source!.references.map((r) => [r.quote, r.structureVersion]), [["quote", "0123456789abcdef"], ["another row", "0123456789abcdef"], ["quote", "fedcba9876543210"]]);
});

test("each marker opens the passages cited at it, across parts and characters outside the BMP", () => {
  // Offsets count code points from their part's start: the second part follows an emoji (two UTF-16 units).
  const turn = run([
    { type: "response.created", response: { metadata: { message: msg } } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Rate 🙂 [1]. " },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 0, annotation_index: 0, annotation: cite(1, "doc-a", "texts/1", 7, { quote: "USD 75" }) },
    { type: "response.output_text.delta", output_index: 0, content_index: 1, delta: "First day 75% [1] [2]" },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 1, annotation_index: 0, annotation: cite(1, "doc-a", "texts/2", 14, { quote: "75% first day" }) },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 1, annotation_index: 1, annotation: cite(2, "doc-b", "texts/9", 18) },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 1, annotation_index: 2, annotation: cite(2, "doc-b", "texts/9", 99) },
  ]);
  assert.equal(turn.text, "Rate 🙂 [1]. First day 75% [1] [2]");
  assert.deepEqual(
    turn.markers.map((m) => [turn.text.slice(m.at, m.at + 3), m.references.map((r) => r.quote)]),
    [["[1]", ["USD 75"]], ["[1]", ["75% first day"]], ["[2]", ["quote"]]],
    "an annotation that does not land on its marker is left out",
  );
});

test("artifact annotations and progress become artifact names once each", () => {
  const turn = run([
    { type: "response.created", response: { metadata: { message: msg } } },
    { type: "tool_progress", call_id: "c9", tool_name: "export_sandbox_file", data: { artifact: { id: "a1" } } },
    { type: "response.content_part.done", output_index: 4, content_index: 0, part: { type: "output_text", text: "Made it.", annotations: [{ type: "bomesh:artifact", artifact: { id: "a1" } }] } },
  ]);
  assert.deepEqual(turn.artifacts, ["workspaces/w1/artifacts/a1"]);
});

test("a quiz started in chat becomes the answer's artifact, and its step is work behind the card", () => {
  const turn = run([
    { type: "response.created", response: { metadata: { message: msg } } },
    { type: "response.output_item.added", output_index: 0, item: { type: "function_call", call_id: "c3", name: "create_quiz", arguments: '{"document_ids":["d1"]}' } },
    { type: "tool_progress", call_id: "c3", tool_name: "create_quiz", data: { artifact: { id: "q1", kind: "QUIZ", title: "Practice — Sorting", operation: "operations/o1" } } },
  ]);
  assert.deepEqual(turn.artifacts, ["workspaces/w1/artifacts/q1"]);
  const step = turn.flow.flatMap((e) => (e.kind === "step" ? [e.step] : []))[0]!;
  assert.deepEqual([step.tool, step.kind, step.shown], ["create_quiz", "export", false]);
});

test("terminal events settle the turn", () => {
  const ok = run([{ type: "response.completed", response: {} }]);
  assert.equal(ok.status, "completed");
  assert.equal(ok.finishedAt, 1000);

  const failed = run([{ type: "response.failed", response: { error: { code: "MODEL_STREAM_ERROR", message: "x" } }, error: { code: 14, message: "The model is unavailable.", details: [{ reason: "MODEL_STREAM_ERROR" }] } }]);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "The model is unavailable.");
  assert.equal(failed.reason, "MODEL_STREAM_ERROR");

  assert.equal(run([{ type: "response.incomplete", response: {} }]).status, "interrupted");
});

test("stopping a live turn marks it interrupted and settles live steps", () => {
  const live = run([{ type: "tool_started", call_id: "c1", tool_name: "knowledge_search" }]);
  const stopped = endTurn(live, "interrupted", undefined, 5);
  assert.equal(stopped.status, "interrupted");
  assert.equal((stopped.flow[0] as Extract<FlowEntry, { kind: "step" }>).step.live, false);
  // A settled turn is never reopened.
  assert.equal(endTurn(stopped, "failed"), stopped);
});

test("code and sandbox work never shows, but a failed command still marks the turn's file work as failed", () => {
  const shell = (output: string): StreamEvent[] => [
    { type: "response.output_item.added", output_index: 0, item: { type: "function_call", call_id: "c1", name: "run_shell", arguments: '{"commands":["python a.py"]}' } },
    { type: "response.output_item.done", output_index: 1, item: { type: "function_call_output", call_id: "c1", output } },
  ];
  const step = (output: string) => run(shell(output)).flow.flatMap((e) => (e.kind === "step" ? [e.step] : []))[0]!;
  const ok = step(JSON.stringify({ results: [{ exit_code: 0, stdout: "done" }] }));
  assert.deepEqual([ok.kind, ok.shown, !!ok.bad], ["code", false, false]);
  assert.equal(step(JSON.stringify({ results: [{ exit_code: 0 }, { exit_code: 1, stderr: "Traceback" }] })).bad, true);
  assert.equal(step("sandbox unavailable").bad, true, "a tool error is a failure");
  assert.equal(step(JSON.stringify({ results: [{ timed_out: true }] })).bad, true, "a timeout is a failure");
});

test("a commentary note shows once written, wherever it was written, unless it is technical; nothing shown is taken back", () => {
  const note = (index: number, text: string): StreamEvent[] => [
    { type: "response.output_item.added", output_index: index, item: { type: "message", role: "assistant", phase: "commentary", content: [] } },
    { type: "response.output_text.delta", output_index: index, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: index, item: { type: "message", role: "assistant", phase: "commentary", content: [{ type: "output_text", text }] } },
  ];
  const call = (index: number, id: string, name: string): StreamEvent => ({ type: "response.output_item.added", output_index: index, item: { type: "function_call", call_id: id, name, arguments: "{}" } });
  const output = (index: number, id: string, exit: number): StreamEvent => ({ type: "response.output_item.done", output_index: index, item: { type: "function_call_output", call_id: id, output: JSON.stringify({ results: [{ exit_code: exit }] }) } });
  const placed = (turn: Turn) => Object.fromEntries(notePlacement(turn.flow, undefined));

  let turn = run(note(0, "Tôi sẽ tìm quy định học vụ.").slice(0, 2));
  assert.deepEqual(placed(turn), { "text-0": "wait" }, "while it is written it shows nowhere: a later word could make it technical");
  turn = run([note(0, "Tôi sẽ tìm quy định học vụ.")[2]!, call(1, "c1", "knowledge_search")], turn);
  assert.deepEqual(placed(turn), { "text-0": "flow" }, "once written it joins the flow");
  turn = run([...note(2, "Mình sẽ tạo bản tổng hợp dạng PDF, chỉ dùng các thông tin đã xác nhận trong tài liệu."), call(3, "c2", "run_shell")], turn);
  assert.equal(placed(turn)["text-2"], "flow", "a note above work the reader never sees still tells them what is being done");
  turn = run([output(4, "c2", 1), ...note(5, "Tên trang tính có dấu “/”; tôi sẽ sửa rồi chạy lại."), call(6, "c3", "run_shell")], turn);
  assert.equal(placed(turn)["text-5"], "gone", "a technical note (fixing and running again) never shows");
  turn = run([output(7, "c3", 0), ...note(8, "Bảng đã có đủ 4 subnet; mình sẽ kiểm tra lại số liệu trước khi gửi."), call(9, "c4", "run_shell")], turn);
  assert.equal(placed(turn)["text-8"], "flow", "a note in the middle of hidden work shows when it is for the reader");
  assert.equal(placed(turn)["text-2"], "flow", "and what joined the flow stays");
});

test("a note is technical when it is about the work behind the answer, not what it does for the reader", () => {
  for (const text of ["Đường dẫn đầu ra cần mở rộng dấu “~”.", "Lỗi cú pháp ở dòng 3, mình sửa lại.", "Chạy lại script với openpyxl.", "Ghi vào /home/sandbox/out/bang.xlsx.", "Mình sẽ gọi run_shell.", "Dùng `pandas` để đọc.", "Tên trang Excel không cho phép dấu “/”; tôi sẽ đổi tên trang và kiểm tra lại file."]) {
    assert.ok(technicalNote(text), text);
  }
  for (const text of ["Mình sẽ tạo bản tổng hợp dạng PDF, chỉ dùng các thông tin đã xác nhận trong tài liệu.", "Tôi sẽ tạo bảng Excel chia 10.0.0.0/26 thành các subnet /28.", "Mình sẽ so sánh PDF/Word để chọn định dạng phù hợp.", "Tôi sẽ tìm thêm quy định liên quan."]) {
    assert.ok(!technicalNote(text), text);
  }
});

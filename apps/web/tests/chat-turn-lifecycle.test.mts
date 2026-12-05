import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

Object.assign(globalThis, {
  window: {
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  },
});
process.env.NEXT_PUBLIC_BOMESH_API_URL = "http://api.test";

const { QueryClient } = await import("@tanstack/react-query");
const { chatKeys } = await import("../src/modules/chat/api.ts");
const { sendTurn, stopTurn, streamingConversation } = await import("../src/modules/chat/runtime.ts");
const { settledMessages } = await import("../src/modules/chat/settle.ts");
const { buildThread, storedAnswer } = await import("../src/modules/chat/thread.ts");
const { emptyTurn, reduceTurn } = await import("../src/modules/chat/turn.ts");
type Message = import("../src/modules/chat/api.ts").Message;
type StreamEvent = import("../src/modules/chat/turn.ts").StreamEvent;
type LiveShape = import("../src/modules/chat/runtime.ts").LiveShape;

const W = "w1";
const C = "c1";
const CONV = `workspaces/${W}/conversations/${C}`;
const ANSWER = `${CONV}/messages/a1`;
const frame = (event: Record<string, unknown>, seq: number) => `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number: seq })}\n\n`;

async function until(check: () => boolean, ms = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("a stop mid-stream keeps the partial answer through a reload until the server's copy holds it", async (context) => {
  let question = "";
  let reads = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith(":converse")) {
      question = `${CONV}/messages/${(await request.json()).clientMessageId}`;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          [
            { type: "response.created", response: { status: "in_progress", metadata: { message: ANSWER, question } } },
            { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", content: [] } },
            { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Partial " },
            { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "answer" },
          ].forEach((event, i) => controller.enqueue(encoder.encode(frame(event, i + 1))));
          // The model is still writing when the person presses Stop.
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    }
    // ListMessages: the first read races the server storing the stopped answer; the next one has it.
    reads += 1;
    const messages: Message[] = [{ name: question, role: "USER", text: "Tell me", state: "COMPLETED" }];
    if (reads > 1) messages.push({ name: ANSWER, role: "ASSISTANT", text: "Partial answer", state: "INTERRUPTED", citations: [] });
    return new Response(JSON.stringify({ messages: [...messages].reverse() }), { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  context.after(() => {
    globalThis.fetch = realFetch;
  });

  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  context.after(() => queryClient.clear());
  const key = chatKeys.messages(W, C);
  queryClient.setQueryData<Message[]>(key, []);
  assert.equal(sendTurn(queryClient, { workspace: W, conversation: C, message: "Tell me" }), true);
  await until(() => question !== "");
  await new Promise((resolve) => setTimeout(resolve, 50)); // the four frames are read
  stopTurn(C);
  assert.equal(streamingConversation(), null, "a stopped turn settles at once");

  const names = () => (queryClient.getQueryData<Message[]>(key) ?? []).map((m) => [m.name, m.state, m.text]);
  await until(() => reads === 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(names(), [
    [question, "COMPLETED", "Tell me"],
    [ANSWER, "INTERRUPTED", "Partial answer"],
  ], "the read that missed the answer does not drop it");
  await until(() => reads === 2);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(names(), [
    [question, "COMPLETED", "Tell me"],
    [ANSWER, "INTERRUPTED", "Partial answer"],
  ]);
});

test("the live turn and its stored copy are the same rows, with the same sources", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const questionName = `${CONV}/messages/${id}`;
  const annotation = (n: number, item: string) => ({
    type: "bomesh:document_citation",
    citation: { number: n, item: `workspaces/${W}/items/${item}`, title: `${item}.pdf`, revision: `workspaces/${W}/items/${item}/revisions/2`, structure_version: "0123456789abcdef", refs: ["texts/1"], quote: "q", location: "", highlights: [{ pageNumber: 2, boxes: [] }] },
  });
  const events: StreamEvent[] = [
    { type: "response.created", response: { metadata: { message: ANSWER, question: questionName } } },
    { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", content: [] } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Leave is 20 days [1], carried over [2]." },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 0, annotation_index: 0, annotation: annotation(1, "doc-a") },
    { type: "response.output_text.annotation.added", output_index: 0, content_index: 0, annotation_index: 1, annotation: annotation(2, "doc-b") },
    { type: "response.completed", response: {} },
  ];
  const turn = events.reduce((t, event) => reduceTurn(t, event), emptyTurn(0));
  const earlier: Message[] = [
    { name: `${CONV}/messages/q0`, role: "USER", text: "Hi", state: "COMPLETED" },
    { name: `${CONV}/messages/a0`, role: "ASSISTANT", text: "Hello", state: "COMPLETED", citations: [] },
  ];
  const shape: LiveShape = { id, questionName, conversation: C, question: "How much leave?", files: [], message: ANSWER, status: "completed" };
  const settled = settledMessages({ questionName, question: "How much leave?", turn });
  const keys = (turns: ReturnType<typeof buildThread>) => turns.map((t) => [t.key, ...t.rows.map((r) => (r.kind === "answer" ? r.answer.key : r.key))]);

  const live = buildThread(earlier, shape);
  // The frame where the stored copy is written before the live one is let go shows the turn once.
  const both = buildThread([...earlier, ...settled], shape);
  const stored = buildThread([...earlier, ...settled], undefined);

  assert.deepEqual(keys(live), keys(stored));
  assert.deepEqual(keys(both), keys(stored));
  const answer = stored.at(-1)!.rows.at(-1)!;
  assert.equal(answer.kind, "answer");
  assert.deepEqual(storedAnswer(settled[1]!, settled[0]).sources, turn.sources);
});

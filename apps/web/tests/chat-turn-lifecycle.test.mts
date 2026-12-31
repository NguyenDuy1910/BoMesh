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
const { rejoinTurn, sendTurn, stopTurn, streamingConversation } = await import("../src/modules/chat/runtime.ts");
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

const created = (question: string) => ({ type: "response.created", response: { status: "in_progress", metadata: { message: ANSWER, question } } });
const opened = { type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", content: [] } };
const delta = (text: string) => ({ type: "response.output_text.delta", output_index: 0, content_index: 0, delta: text });
const completed = { type: "response.completed", response: {} };

/** An SSE response of `events` numbered from `from`; it then stays open, breaks, or ends. */
function sse(events: Record<string, unknown>[], from: number, then: "open" | "break" | "end"): Response {
  const encoder = new TextEncoder();
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent < events.length) controller.enqueue(encoder.encode(frame(events[sent]!, from + sent++)));
      else if (then === "break") controller.error(new TypeError("network lost"));
      else if (then === "end") controller.close();
      else return new Promise(() => undefined);
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const notRunning = () => json({ error: { code: 400, status: "FAILED_PRECONDITION", message: "Not being answered.", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "TURN_NOT_RUNNING" }] } }, 400);

/** Serve the chat API from `on`, which gets each request's path (with its query) and its body. */
function serve(context: { after: (fn: () => void) => void }, on: (path: string, body: Record<string, string>) => Response) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    return on(url.pathname.split("/conversations/")[1]! + url.search, request.method === "POST" ? await request.json() : {});
  }) as typeof fetch;
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  context.after(() => {
    globalThis.fetch = realFetch;
    queryClient.clear();
  });
  const rows = (conversation: string) => (queryClient.getQueryData<Message[]>(chatKeys.messages(W, conversation)) ?? []).map((m) => [m.role, m.state, m.text]);
  return { queryClient, rows };
}
const settled = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

test("Stop interrupts the answer on the server, and the next question waits until it is stored", async (context) => {
  const calls: string[] = [];
  let stored: Message[] = [];
  let release = () => {};
  const storing = new Promise<void>((resolve) => (release = resolve));
  const { queryClient, rows } = serve(context, (path, body) => {
    calls.push(path.replace(/[0-9a-f-]{36}/, "Q"));
    if (path.endsWith(":converse")) {
      const question = `${CONV}/messages/${body.clientMessageId}`;
      if (calls.length > 1) return sse([{ ...created(question), response: { metadata: { message: `${CONV}/messages/a2`, question } } }, opened, delta("Next"), completed], 1, "end");
      stored = [{ name: question, role: "USER", text: "Tell me", state: "COMPLETED" }];
      return sse([created(question), opened, delta("Partial "), delta("answer")], 1, "open");
    }
    if (path.endsWith(":interrupt")) {
      stored = [...stored, { name: ANSWER, role: "ASSISTANT", text: "Partial answer", state: "INTERRUPTED", citations: [] }];
      return json({});
    }
    return json({ messages: [...stored].reverse() });
  });
  // The server answers `:interrupt` once the answer is stored.
  const fetchNow = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const response = await fetchNow(input, init);
    if (String(input).includes(":interrupt")) await storing;
    return response;
  }) as typeof fetch;

  assert.equal(sendTurn(queryClient, { workspace: W, conversation: C, message: "Tell me" }), true);
  await until(() => calls.length === 1);
  await settled(50);
  stopTurn(C);
  assert.equal(streamingConversation(), null, "a stopped turn settles at once");
  assert.equal(sendTurn(queryClient, { workspace: W, conversation: C, message: "And then?" }), true);
  await settled(50);
  assert.deepEqual(calls, ["c1:converse", "c1/messages/Q:interrupt"], "the next question is not sent yet");

  release();
  await until(() => streamingConversation() === null);
  await settled();
  assert.equal(calls[2], "c1:converse");
  assert.deepEqual(rows(C).slice(-1), [["ASSISTANT", "COMPLETED", "Next"]]);
});

test("a broken connection goes on from the last event read", async (context) => {
  const conversation = "c2";
  const watched: string[] = [];
  let question = "";
  const { queryClient, rows } = serve(context, (path, body) => {
    if (path.endsWith(":converse")) {
      question = `workspaces/${W}/conversations/${conversation}/messages/${body.clientMessageId}`;
      return sse([created(question), opened, delta("Half ")], 1, "break");
    }
    if (path.includes(":watch")) {
      watched.push(path.split("?")[1]!);
      // The server can't be reached at first (a deploy, a tunnel): tried again.
      return watched.length === 1 ? json({}, 502) : sse([delta("and half"), completed], 4, "end");
    }
    return json({ messages: [] });
  });

  sendTurn(queryClient, { workspace: W, conversation, message: "Tell me" });
  await until(() => rows(conversation).length === 2, 6000);

  assert.deepEqual(watched, ["afterSequence=3", "afterSequence=3"]);
  assert.deepEqual(rows(conversation), [["USER", "COMPLETED", "Tell me"], ["ASSISTANT", "COMPLETED", "Half and half"]]);
});

test("a reload shows the answer still being written, then its stored copy", async (context) => {
  const conversation = "c3";
  const name = `workspaces/${W}/conversations/${conversation}/messages/q3`;
  const asked: Message = { name, role: "USER", text: "Tell me", state: "COMPLETED", createTime: new Date(Date.now() - 60_000).toISOString() };
  const { queryClient, rows } = serve(context, (path) => {
    assert.equal(path, "c3/messages/q3:watch?afterSequence=0");
    return sse([created(name), opened, delta("All "), delta("of it"), completed], 1, "end");
  });
  queryClient.setQueryData<Message[]>(chatKeys.messages(W, conversation), [asked]);

  rejoinTurn(queryClient, { workspace: W, conversation, question: asked });
  assert.equal(streamingConversation(), conversation, "shown as being written at once");
  await until(() => streamingConversation() === null);
  await settled();

  assert.deepEqual(rows(conversation), [["USER", "COMPLETED", "Tell me"], ["ASSISTANT", "COMPLETED", "All of it"]]);
});

test("a question no longer being answered shows what was stored, and is looked for once", async (context) => {
  const conversation = "c4";
  const name = `workspaces/${W}/conversations/${conversation}/messages/q4`;
  const asked: Message = { name, role: "USER", text: "Tell me", state: "COMPLETED" };
  let watches = 0;
  const { queryClient, rows } = serve(context, (path) => {
    if (path.includes(":watch")) return (watches++, notRunning());
    return json({ messages: [asked] });
  });
  queryClient.setQueryData<Message[]>(chatKeys.messages(W, conversation), [asked]);

  rejoinTurn(queryClient, { workspace: W, conversation, question: asked });
  await until(() => streamingConversation() === null);
  await settled();
  rejoinTurn(queryClient, { workspace: W, conversation, question: asked });
  await settled();

  assert.equal(watches, 1);
  assert.equal(streamingConversation(), null);
  assert.deepEqual(rows(conversation), [["USER", "COMPLETED", "Tell me"]]);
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

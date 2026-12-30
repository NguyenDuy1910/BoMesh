/**
 * One request for the calls made together. What a page asks for when it opens starts in the same task, so gathering
 * until that task ends costs no visible wait. Calls are sent per `group`, at most `max` distinct queries at a time;
 * identical ones share an answer. `send` answers in order, an Error for a query that failed alone; when `send` itself
 * fails, every call of that request does.
 */
export function batched<Q, R>(send: (group: string, queries: Q[]) => Promise<(R | Error)[]>, max: number): (group: string, query: Q) => Promise<R> {
  type Answer = { resolve: (result: R) => void; reject: (error: unknown) => void };
  type Call = { query: Q; answers: Answer[] };
  let waiting = new Map<string, Map<string, Call>>();

  const flush = () => {
    const groups = waiting;
    waiting = new Map();
    for (const [group, calls] of groups) {
      const all = [...calls.values()];
      for (let i = 0; i < all.length; i += max) void run(group, all.slice(i, i + max));
    }
  };

  const run = async (group: string, calls: Call[]) => {
    let results: (R | Error)[];
    try {
      results = await send(
        group,
        calls.map((c) => c.query),
      );
    } catch (error) {
      for (const c of calls) for (const a of c.answers) a.reject(error);
      return;
    }
    calls.forEach((c, i) => {
      const result = results[i] ?? new Error("The batch answered fewer results than it was asked for.");
      for (const a of c.answers) result instanceof Error ? a.reject(result) : a.resolve(result);
    });
  };

  return (group, query) =>
    new Promise<R>((resolve, reject) => {
      if (!waiting.size) setTimeout(flush, 0);
      const calls = waiting.get(group) ?? new Map<string, Call>();
      waiting.set(group, calls);
      const key = JSON.stringify(query);
      const call = calls.get(key) ?? { query, answers: [] };
      calls.set(key, call);
      call.answers.push({ resolve, reject });
    });
}

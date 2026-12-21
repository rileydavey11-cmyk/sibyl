const api = "https://api.factory.ai/api/v0";
export const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,199}$/.test(value);
export class Failure extends Error {
  constructor(readonly code: string, readonly status = 502) { super(code); }
}

export async function factory(key: string, path: string, signal: AbortSignal, body?: object) {
  const result = await fetch(api + path, {
    method: body ? "POST" : "GET", redirect: "manual", signal,
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  if (result.status === 401) throw new Failure("factory_key");
  if (result.status === 403) throw new Failure(path.startsWith("/sessions/") && path.includes("/messages?") ? "messages_access" : "factory_access");
  if (result.status === 402 || result.status === 429) throw new Failure("factory_limit", 429);
  if (result.status === 404) throw new Failure("not_found");
  if (body && result.status === 400) throw new Failure("execute_rejected");
  if (result.status !== (body ? 202 : 200)) throw new Failure("factory_error");
  return result;
}

function wait(signal: AbortSignal, delay: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, delay);
    signal.addEventListener("abort", stop, { once: true });
  });
}

type Message = { role: string; id: string; content: { type: string; text?: string }[] };

function answer(messages: Message[], messageId: string) {
  const index = messages.findIndex(m => m.role === "user" && m.id === messageId);
  if (index < 0) return;
  let text: string | undefined;
  for (const message of messages.slice(index + 1)) {
    if (message.role === "user") break;
    if (message.role !== "assistant") continue;
    // Never expose tool inputs, thinking or other session metadata in chat.
    text = message.content.filter(p => p.type === "text" && typeof p.text === "string")
      .map(p => p.text).join("\n").trim();
  }
  return text;
}

export async function run(key: string, body: object, signal: AbortSignal, expectedComputer?: string, accepted?: () => void) {
  // A second POST could charge twice. Retry only reads, including initial 404s.
  const start = await factory(key, "/droid/execute", signal, body);
  const { sessionId, messageId, computerId } = await start.json() as Record<string, unknown>;
  if (!validId(sessionId) || !validId(messageId) || !validId(computerId)) throw new Failure("invalid_session");
  if (expectedComputer && computerId !== expectedComputer) throw new Failure("invalid_session");
  accepted?.();
  const session = "/sessions/" + encodeURIComponent(sessionId);
  const query = "?computerId=" + encodeURIComponent(computerId);
  // Bound both elapsed time and subrequests (1 + 22 * 2 < 50 on Workers Free).
  for (let i = 0; i < 22; i++) {
    // Longer app turns can run for five minutes without exhausting the
    // Worker subrequest budget. Keep quick replies and the relay responsive.
    const delay = accepted && i>=8 ? 23000 : expectedComputer && i<4 ? 1500 : 5000;
    await wait(signal, delay);
    try {
      const state = await factory(key, session + query, signal);
      const { status } = await state.json() as { status: string };
      if (status === "pending" || status === "running") continue;
      if (status !== "idle") throw new Failure("invalid_session");
      const transcript = await factory(key, session + "/messages" + query + "&limit=100", signal);
      const { messages } = await transcript.json() as { messages: Message[] };
      const reply = answer(messages, messageId);
      if (reply) return reply;
    } catch (error) {
      if (!(error instanceof Failure && error.code === "not_found")) throw error;
    }
  }
  throw new Failure("timeout", 504);
}

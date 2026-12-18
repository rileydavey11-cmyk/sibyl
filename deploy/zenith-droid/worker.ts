import { site, type SiteEnv } from "./site";
export { Workspace } from "./workspace";

// Keep the optional Factory relay separate from the private web session.
// Only use a dedicated, unprivileged Factory target. Execute grants agent access
// to its computer, even when the prompt asks for a plain text response.
interface Env extends SiteEnv {
  ZENITH_DROID_TOKEN?: string;
  FACTORY_API_KEY?: string;
  FACTORY_ENVIRONMENT_ID?: string;
  FACTORY_COMPUTER_ID?: string;
  DROID_MODELS?: string;
}

const api = "https://api.factory.ai/api/v0";
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,199}$/.test(value);
const json = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

class Failure extends Error {
  constructor(readonly code: string, readonly status = 502) { super(code); }
}

async function authorized(request: Request, token: string | undefined) {
  const header = request.headers.get("authorization");
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !header) return false;
  const digest = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [a, b] = await Promise.all([digest(header), digest("Bearer " + token)]);
  const expected = new Uint8Array(b);
  let diff = 0;
  new Uint8Array(a).forEach((byte, i) => { diff |= byte ^ expected[i]; });
  return diff === 0;
}

function settings(env: Env) {
  const environmentId = env.FACTORY_ENVIRONMENT_ID?.trim();
  const computerId = env.FACTORY_COMPUTER_ID?.trim();
  if (!!environmentId === !!computerId || !validId(environmentId || computerId))
    throw new Failure("target_config", 503);
  const target = environmentId ? { kind: "environment", environmentId } : { kind: "computer", computerId };
  const models = [...new Set(env.DROID_MODELS?.split(",").map(m => m.trim()))];
  if (!models.length || models.length > 64 ||
      models.some(m => !/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,191}$/.test(m) || m === "auto"))
    throw new Failure("model_config", 503);
  return { target, models };
}

async function factory(key: string, path: string, signal: AbortSignal, body?: object) {
  const result = await fetch(api + path, {
    method: body ? "POST" : "GET", redirect: "manual", signal,
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  if (result.status === 401) throw new Failure("factory_key");
  if (result.status === 403) throw new Failure("factory_access");
  if (result.status === 402 || result.status === 429) throw new Failure("factory_limit", 429);
  if (result.status === 404) throw new Failure("not_found");
  if (body && result.status === 400) throw new Failure("execute_rejected");
  if (result.status !== (body ? 202 : 200)) throw new Failure("factory_error");
  return result;
}

function wait(signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, 5000);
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

async function run(key: string, body: object, signal: AbortSignal) {
  // A second POST could charge twice. Retry only reads, including initial 404s.
  const start = await factory(key, "/droid/execute", signal, body);
  const { sessionId, messageId, computerId } = await start.json() as Record<string, unknown>;
  if (!validId(sessionId) || !validId(messageId) || !validId(computerId)) throw new Failure("invalid_session");
  const session = "/sessions/" + encodeURIComponent(sessionId);
  const query = "?computerId=" + encodeURIComponent(computerId);
  // Bound both elapsed time and subrequests (1 + 22 * 2 < 50 on Workers Free).
  for (let i = 0; i < 22; i++) {
    await wait(signal);
    try {
      const state = await factory(key, session + query, signal);
      const { status } = await state.json() as { status: string };
      if (status === "pending" || status === "running") continue;
      if (status !== "idle") throw new Failure("invalid_session");
      const transcript = await factory(key, session + "/messages" + query + "&limit=100", signal);
      const { messages } = await transcript.json() as { messages: Message[] };
      const reply = answer(messages, messageId);
      if (reply) return json({ reply });
    } catch (error) {
      if (!(error instanceof Failure && error.code === "not_found")) throw error;
    }
  }
  throw new Failure("timeout", 504);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/health" && request.method === "GET") return json({ service: "Zenith", version: 11 });
    if (!["/chat", "/check", "/models"].includes(path)) return site(request, env);
    if (!await authorized(request, env.ZENITH_DROID_TOKEN)) return json({ error: "unauthorized" }, 401);
    const key = env.FACTORY_API_KEY?.trim();
    if (!key) return json({ error: "missing_key" }, 503);
    const timeout = AbortSignal.timeout(path === "/chat" ? 120000 : 12000);
    const signal = AbortSignal.any([request.signal, timeout]);
    try {
      if (path === "/check" && request.method === "GET") {
        // A scope check only. Do not inspect the account's existing conversations.
        const list = await factory(key, "/sessions?limit=1", signal);
        await list.body?.cancel();
        const { target, models } = settings(env);
        const item = target.kind === "environment" ? "/environments/" + target.environmentId : "/computers/" + target.computerId;
        const detail = await factory(key, item, signal);
        await detail.body?.cancel();
        return json({ models, checked: "sessions-and-target" });
      }
      const { target, models } = settings(env);
      if (path === "/models" && request.method === "GET") return json({ models });
      if (path !== "/chat" || request.method !== "POST") return json({ error: "unknown_route" }, 404);
      if (!request.headers.get("content-type")?.startsWith("application/json")) throw new Failure("invalid_request", 400);
      if (Number(request.headers.get("content-length")) > 512000) throw new Failure("too_large", 413);
      const data = await request.json().catch(() => null) as { prompt?: unknown; model?: unknown } | null;
      if (!data || typeof data.prompt !== "string" || !data.prompt.trim()) throw new Failure("invalid_request", 400);
      if (data.prompt.length > 128000) throw new Failure("too_large", 413);
      if (typeof data.model !== "string" || !models.includes(data.model)) throw new Failure("model_denied", 400);
      return await run(key, { prompt: data.prompt, target, model: data.model }, signal);
    } catch (error) {
      if (signal.aborted) return json({ error: "timeout" }, 504);
      if (error instanceof Failure) return json({ error: error.code }, error.status);
      return json({ error: "factory_error" }, 502);
    }
  }
};

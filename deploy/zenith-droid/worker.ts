import { factory, Failure, run, validId } from "./factory";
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

const json = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/health" && request.method === "GET") return json({ service: "Zenith", version: 23 });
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
      return json({ reply: await run(key, { prompt: data.prompt, target, model: data.model }, signal) });
    } catch (error) {
      if (signal.aborted) return json({ error: "timeout" }, 504);
      if (error instanceof Failure) return json({ error: error.code }, error.status);
      return json({ error: "factory_error" }, 502);
    }
  }
};

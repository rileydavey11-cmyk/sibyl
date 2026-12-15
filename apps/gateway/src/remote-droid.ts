import type { LLMProvider } from "@open-gpt-live/adapters";
import type { ModelOption } from "@open-gpt-live/protocol";
import { promptFor } from "./droid.js";

// The gateway knows only the Worker secret. The Factory key lives in Cloudflare.
const errors = new Map(Object.entries({
  unauthorized: "The Worker token does not match. Check ZENITH_DROID_TOKEN.",
  missing_key: "Add FACTORY_API_KEY to the Worker secrets.",
  factory_key: "Factory rejected the API key. Check the Worker secret.",
  factory_access: "Factory denied access. Check the account's Sessions, Execute and target permissions.",
  factory_limit: "Factory reported a rate or billing limit. Check Factory usage.",
  target_config: "Configure exactly one Factory environment or computer ID in the Worker.",
  model_config: "Set DROID_MODELS to the explicit remote model IDs you approve.",
  model_denied: "This remote model is unavailable. Restart Zenith to refresh the list.",
  execute_rejected: "Factory rejected the requested model or target. Check your remote configuration.",
  too_large: "This conversation is too long for remote Droid. Start a new chat.",
  not_found: "Factory could not find the configured resource. Check your target ID and access.",
  timeout: "Droid timed out. Check the Factory session before retrying as it may still be running."
}));

export function remoteDroid(env: NodeJS.ProcessEnv) {
  const url = env.SIBYL_DROID_REMOTE_URL?.trim().replace(/\/$/, "");
  const token = env.ZENITH_DROID_TOKEN;
  if (!url || !/^https:\/\/zenith-droid\.[a-z0-9-]+\.workers\.dev$/.test(url) ||
      !token || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error("Check your zenith-droid Worker URL and token with Connect Remote Droid.command.");
  }
  async function call(path: string, payload?: object, cancel?: AbortSignal) {
    const deadline = AbortSignal.timeout(payload ? 130000 : 15000);
    const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
    let res: Response;
    let data: { error?: string; models?: unknown; reply?: unknown };
    try {
      signal.throwIfAborted();
      res = await fetch(url + path, {
        method: payload ? "POST" : "GET", redirect: "error", signal,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined
      });
      data = await res.json();
    } catch {
      cancel?.throwIfAborted();
      throw new Error(deadline.aborted ? errors.get("timeout") : "Cannot reach remote Droid. Check the Cloudflare deployment.");
    }
    if (!res.ok || !data || data.error)
      throw new Error(errors.get(data?.error ?? "") ?? "Remote Droid failed. Check Factory before retrying.");
    return data;
  }

  async function listModels(check = false): Promise<ModelOption[]> {
    const { models } = await call(check ? "/check" : "/models");
    if (!Array.isArray(models) || !models.length || models.length > 64 ||
        !models.every(m => typeof m === "string" && /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,191}$/.test(m) && m !== "auto"))
      throw new Error("Invalid Worker model list. Check DROID_MODELS.");
    // A saved Mac selection must never silently transfer the conversation to a cloud computer.
    return models.map(id => ({ id: "remote:" + id, label: id, description: "Factory remote", upstreamModelId: id }));
  }
  const provider: LLMProvider = {
    async *streamText(messages, { signal, model } = {}) {
      if (!model?.startsWith("remote:")) throw new Error("Choose a remote Droid model first.");
      const { reply } = await call("/chat", { model: model.slice(7), prompt: promptFor(messages) }, signal);
      if (typeof reply !== "string" || !reply.trim()) throw new Error("Remote Droid returned no text.");
      yield { delta: reply };
    }
  };
  return { listModels, provider };
}

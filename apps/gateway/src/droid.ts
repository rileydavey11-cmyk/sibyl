import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import type { ModelOption } from "@open-gpt-live/protocol";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LLMMessage, LLMProvider } from "@open-gpt-live/adapters";

/** A local provider route, never an OpenRouter model ID. */
export const DROID_ROUTE = "sibyl:droid";

/** Use Factory's platform selector, even when the gateway is run without pnpm on PATH.
 * Keep the system CLI as a fallback for installations that omit optional packages. */
export async function droidBinary(): Promise<string> {
  // Load from the gateway's dependencies at runtime. Keep the native binary outside the JS bundle.
  const packageName = "droid";
  try {
    const { default: platform } = await import(packageName);
    return platform.getBinaryPath() ?? "droid";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND") return "droid";
    throw error;
  }
}

type DroidConfig = { model?: string; binary?: string; apiKey?: string };

function droidEnv(apiKey?: string) {
  const { HOME, PATH, USER, TMPDIR, LANG } = process.env;
  return { HOME, PATH, USER, TMPDIR, LANG, ...(apiKey ? { FACTORY_API_KEY: apiKey } : {}) };
}

/** The CLI can list models even when signed out. Only trust the account check,
 * never a credential file, a cached catalog or the overall diagnostics status. */
export async function droidSignedIn(config: DroidConfig): Promise<boolean> {
  const binary = config.binary ?? await droidBinary();
  return new Promise((resolve) => {
    execFile(binary, ["--no-telemetry", "doctor", "--checks", "auth", "--timeout", "4000", "--json"],
      { env: droidEnv(config.apiKey), cwd: tmpdir(), timeout: 6000, maxBuffer: 256 * 1024 },
      (error, stdout) => {
        if (error?.killed) return resolve(false);
        try {
          const results = JSON.parse(stdout)?.results;
          resolve(Array.isArray(results) && results.some(r => r?.id === "auth.verify" && r.status === "pass"));
        } catch { resolve(false); }
      });
  });
}

async function isolatedSettings(cwd: string) {
  const settings = join(cwd, "settings.json");
  await writeFile(settings, JSON.stringify({ hooks: { hooksDisabled: true } }), { mode: 0o600 });
  return ["--disable-builtin-skills", "--require-folder-trust", "--no-cloud-sync", "--settings", settings];
}

// Review this fallback if Factory retires Sol or changes its rate. Older CLI catalogs
// may omit the reference model. https://docs.factory.com/models (14 Dec 2026).
const SOL_RATE_FALLBACK = 0.8;
function factoryRate(model: { tokenMultiplier?: unknown; isCustom?: boolean; credentialSource?: string; kind?: string; id?: string }) {
  // A linked subscription, custom key or automatic router has no fixed Factory rate.
  if (model.isCustom || model.credentialSource || model.kind === "router" || model.id === "auto") return undefined;
  const rate = model.tokenMultiplier;
  return typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : undefined;
}

/** Ask the installed CLI for its catalog without starting a chat or sending a prompt.
 * Only expose picker fields, never raw account metadata or custom provider configuration. */
export async function listDroidModels(config: DroidConfig): Promise<ModelOption[]> {
  const binary = config.binary ?? await droidBinary();
  const cwd = await mkdtemp(join(tmpdir(), "sibyl-models-"));
  try {
    const args = ["exec", "--input-format", "stream-jsonrpc", "--output-format", "stream-jsonrpc",
      ...await isolatedSettings(cwd)];
    const child = execFile(binary, args, { cwd, env: droidEnv(config.apiKey), timeout: 12000, maxBuffer: 4194304 });
    const lines = createInterface({ input: child.stdout! });
    // Spawn errors can close stdout without emitting the EOF readline expects.
    child.once("error", () => lines.close());
    child.stdin?.on("error", () => {}).end(JSON.stringify({
      jsonrpc: "2.0", type: "request", factoryApiVersion: "1.0.0", factoryProtocolVersion: "1.406.0",
      id: "models", method: "droid.list_models", params: { includeDisabled: false }
    }) + "\n");
    try {
      for await (const line of lines) {
        let reply;
        try { reply = JSON.parse(line); } catch { continue; }
        if (reply?.id !== "models" || !Array.isArray(reply.result?.models)) continue;
        const sol = reply.result.models.find((m: { id?: string }) => m?.id === "gpt-6.2-sol" && factoryRate(m));
        const baseline = (sol && factoryRate(sol)) || SOL_RATE_FALLBACK;
        const found = new Map<string, ModelOption>();
        for (const item of reply.result.models) {
          if (!item || item.disabled || item.deprecated || typeof item.id !== "string" ||
              !item.id.trim() || item.id.length > 200 || /^-|[\x00-\x1f]/.test(item.id) ||
              item.id === DROID_ROUTE || typeof item.displayName !== "string" || !item.displayName.trim()) continue;
          const description = item.credentialSource === "chatgpt-plan" ? "ChatGPT plan"
            : item.credentialSource === "openrouter-account" ? "OpenRouter account"
            : item.credentialSource === "github-copilot-plan" ? "GitHub Copilot"
            : item.credentialSource === "vercel-ai-gateway-account" ? "Vercel AI Gateway"
            : item.isCustom ? "Custom" : "Droid";
          const rate = factoryRate(item);
          const upstream = item.credentialSource === "chatgpt-plan" ? item.upstreamModelId : undefined;
          found.set(item.id, {
            id: item.id, label: item.displayName.trim(), description,
            ...(rate !== undefined ? { usageRatio: rate / baseline } : {}),
            ...(typeof upstream === "string" && /^gpt-[a-z0-9.-]+$/.test(upstream) ? { upstreamModelId: upstream } : {})
          });
        }
        return [...found.values()];
      }
      return [];
    } finally {
      lines.close();
      child.kill();
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function promptFor(messages: LLMMessage[]): string {
  const turns = messages.map(({ role, content }) => ({
    role,
    content: typeof content === "string" ? content : content.map((part) => {
      if (part.type !== "text") throw new Error("Droid only accepts text here. Switch to OpenRouter to send images or audio.");
      return part.text;
    }).join("\n")
  }));
  return "Answer the last user message in this Zenith chat. Follow the system message. " +
    "Return only the reply, without tool calls or a transcript.\n" + JSON.stringify(turns);
}

function failure(diagnostic: string): Error {
  if (/authenticat|log[ -]?in|sign[ -]?in|api[ _-]?key|unauthorized|401/i.test(diagnostic)) {
    return new Error("Droid needs sign-in. Open Connect Droid.command in your Zenith folder on the Mac, then retry.");
  }
  if (/quota|usage limit|rate limit|credits|429/i.test(diagnostic)) {
    return new Error("Droid reported a usage limit. Check your model and allowance in Droid.");
  }
  if (/unknown option|unknown tool|invalid.*flag/i.test(diagnostic)) {
    return new Error("Update Zenith and reopen Start Zenith.command to refresh Droid.");
  }
  return new Error("Droid could not answer. Check the model and account in Connect Droid.command on the Mac.");
}

/** Each turn is independent. Sibyl owns the history, and the CLI owns its login.
 * No shell, inherited gateway secrets, project hooks or filesystem tools. */
export function createDroidProvider(config: DroidConfig = {}): LLMProvider {
  return {
    async *streamText(messages, { signal, model } = {}) {
      signal?.throwIfAborted();
      const prompt = promptFor(messages);
      const binary = config.binary ?? await droidBinary();
      const cwd = await mkdtemp(join(tmpdir(), "sibyl-droid-"));
      try {
        const args = ["exec", "--output-format", "json", "--only-tools", "TodoWrite", ...await isolatedSettings(cwd)];
        const selected = model && model !== DROID_ROUTE ? model : config.model;
        if (selected) args.push("--model", selected);
        const reply = await new Promise<string>((resolve, reject) => {
          const child = execFile(binary, args, {
            cwd, signal, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
            env: droidEnv(config.apiKey)
          }, (error, stdout, stderr) => {
            if (signal?.aborted) return reject(signal.reason);
            if (error?.code === "ENOENT") return reject(new Error("Open Start Zenith.command on the Mac to install the included Droid package."));
            if (error?.killed) return reject(new Error("Droid timed out. Try a shorter message."));
            // Diagnostics can include account details. Never forward the raw CLI output.
            if (error) return reject(failure(stderr + stdout));
            try {
              const result = JSON.parse(stdout);
              if (result?.type === "result" && !result.is_error && result.subtype === "success" &&
                  typeof result.result === "string" && result.result.trim()) return resolve(result.result);
            } catch { /* Report a safe, actionable error below. */ }
            reject(failure(stderr + stdout));
          });
          // An early CLI exit (e.g. a missing login) can close stdin before the prompt is written.
          child.stdin?.on("error", () => {}).end(prompt);
        });
        yield { delta: reply };
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    }
  };
}

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

function promptFor(messages: LLMMessage[]): string {
  const turns = messages.map(({ role, content }) => ({
    role,
    content: typeof content === "string" ? content : content.map((part) => {
      if (part.type !== "text") throw new Error("Droid only accepts text here. Switch to OpenRouter to send images or audio.");
      return part.text;
    }).join("\n")
  }));
  return "Answer the last user message in this Sibyl chat. Follow the system message. " +
    "Return only the reply, without tool calls or a transcript.\n" + JSON.stringify(turns);
}

function failure(diagnostic: string): Error {
  if (/authenticat|log[ -]?in|sign[ -]?in|api[ _-]?key|unauthorized|401/i.test(diagnostic)) {
    return new Error("Droid needs sign-in. Open Connect Droid.command in your Sibyl folder on the Mac, then retry.");
  }
  if (/quota|usage limit|rate limit|credits|429/i.test(diagnostic)) {
    return new Error("Droid reported a usage limit. Check your model and allowance in Droid.");
  }
  if (/unknown option|unknown tool|invalid.*flag/i.test(diagnostic)) {
    return new Error("Update Sibyl and reopen Start Sibyl.command to refresh Droid.");
  }
  return new Error("Droid could not answer. Check the model and account in Connect Droid.command on the Mac.");
}

/** Each turn is independent. Sibyl owns the history, and the CLI owns its login.
 * No shell, inherited gateway secrets, project hooks or filesystem tools. */
export function createDroidProvider(config: { model?: string; binary?: string; apiKey?: string } = {}): LLMProvider {
  return {
    async *streamText(messages, { signal } = {}) {
      signal?.throwIfAborted();
      const prompt = promptFor(messages);
      const binary = config.binary ?? await droidBinary();
      const cwd = await mkdtemp(join(tmpdir(), "sibyl-droid-"));
      try {
        const settings = join(cwd, "settings.json");
        await writeFile(settings, JSON.stringify({ hooks: { hooksDisabled: true } }), { mode: 0o600 });
        const args = [
          "exec", "--output-format", "json", "--only-tools", "TodoWrite",
          "--disable-builtin-skills", "--require-folder-trust", "--no-cloud-sync", "--settings", settings
        ];
        if (config.model) args.push("--model", config.model);
        const { HOME, PATH, USER, TMPDIR, LANG } = process.env;
        const reply = await new Promise<string>((resolve, reject) => {
          const child = execFile(binary, args, {
            cwd, signal, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
            env: { HOME, PATH, USER, TMPDIR, LANG, ...(config.apiKey ? { FACTORY_API_KEY: config.apiKey } : {}) }
          }, (error, stdout, stderr) => {
            if (signal?.aborted) return reject(signal.reason);
            if (error?.code === "ENOENT") return reject(new Error("Open Start Sibyl.command on the Mac to install the included Droid package."));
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

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LLMMessage, LLMProvider } from "@open-gpt-live/adapters";

/** A local provider route, never an OpenRouter model ID. */
export const DROID_ROUTE = "sibyl:droid";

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
    return new Error("Droid needs sign-in on the Mac. Run droid, connect your account and check droid exec authentication.");
  }
  if (/quota|usage limit|rate limit|credits|429/i.test(diagnostic)) {
    return new Error("Droid reported a usage limit. Check your model and allowance in Droid.");
  }
  if (/unknown option|unknown tool|invalid.*flag/i.test(diagnostic)) {
    return new Error("Update the Factory Droid CLI on the Mac, then retry.");
  }
  return new Error("Droid could not answer. Check the active model and account with droid on the Mac.");
}

/** Each turn is independent. Sibyl owns the history, and the CLI owns its login.
 * No shell, inherited gateway secrets, project hooks or filesystem tools. */
export function createDroidProvider(config: { model?: string; binary?: string; apiKey?: string } = {}): LLMProvider {
  return {
    async *streamText(messages, { signal } = {}) {
      signal?.throwIfAborted();
      const prompt = promptFor(messages);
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
          const child = execFile(config.binary ?? "droid", args, {
            cwd, signal, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
            env: { HOME, PATH, USER, TMPDIR, LANG, ...(config.apiKey ? { FACTORY_API_KEY: config.apiKey } : {}) }
          }, (error, stdout, stderr) => {
            if (signal?.aborted) return reject(signal.reason);
            if (error?.code === "ENOENT") return reject(new Error("Install Factory Droid on the Mac and restart Sibyl."));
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

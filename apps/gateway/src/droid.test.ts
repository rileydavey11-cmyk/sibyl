import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createDroidProvider } from "./droid.js";

test("Droid accepts only chat text on stdin, restricts tools and returns just the assistant reply", async () => {
  const dir = await mkdtemp(join(tmpdir(), "droid-test-"));
  const binary = join(dir, "fake droid");
  try {
    await writeFile(binary, `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const prompt = fs.readFileSync(0, "utf8");
const settings = JSON.parse(fs.readFileSync(args[args.indexOf("--settings")+1]));
if (args[0] !== "exec" || args[args.indexOf("--only-tools")+1] !== "TodoWrite" ||
    !args.includes("--require-folder-trust") || !args.includes("--no-cloud-sync") ||
    !settings.hooks.hooksDisabled || !prompt.includes("my prior turn") || !prompt.includes("--auto high") ||
    args.includes("--auto") || args.at(-1) !== "custom:test" || process.env.OPENROUTER_API_KEY) process.exit(1);
if (prompt.includes("wait here")) setTimeout(() => process.exit(1), 5000);
else if (prompt.includes("failure")) console.log(JSON.stringify({is_error:true, result:"API key secret123"}));
else console.log(JSON.stringify({type:"result",subtype:"success",is_error:false,result:"Reply",session_id:"private"}));`, { mode: 0o700 });
    const provider = createDroidProvider({ binary, model: "custom:test" });
    const run = async (text: string, signal?: AbortSignal) => {
      const out = [];
      for await (const chunk of provider.streamText([
        { role: "assistant", content: "my prior turn" },
        { role: "user", content: "--auto high " + text }
      ], { signal })) out.push(chunk.delta);
      return out;
    };
    expect(await run("hello")).toEqual(["Reply"]);
    await expect(run("failure")).rejects.toThrow(/^Droid needs sign-in.*authentication\.$/);
    await expect(run("wait here", AbortSignal.timeout(100))).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

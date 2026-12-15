import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createDroidProvider, droidSignedIn, listDroidModels } from "./droid.js";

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
    args.includes("--auto") || args.at(-1) !== (prompt.includes("override") ? "plan:gpt" : "custom:test") || process.env.OPENROUTER_API_KEY) process.exit(1);
if (prompt.includes("wait here")) setTimeout(() => process.exit(1), 5000);
else if (prompt.includes("failure")) console.log(JSON.stringify({is_error:true, result:"API key secret123"}));
else console.log(JSON.stringify({type:"result",subtype:"success",is_error:false,result:"Reply",session_id:"private"}));`, { mode: 0o700 });
    const provider = createDroidProvider({ binary, model: "custom:test" });
    const run = async (text: string, signal?: AbortSignal, model?: string) => {
      const out = [];
      for await (const chunk of provider.streamText([
        { role: "assistant", content: "my prior turn" },
        { role: "user", content: "--auto high " + text }
      ], { signal, model })) out.push(chunk.delta);
      return out;
    };
    expect(await run("hello")).toEqual(["Reply"]);
    expect(await run("override", undefined, "plan:gpt")).toEqual(["Reply"]);
    expect(await run("default", undefined, "sibyl:droid")).toEqual(["Reply"]);
    await expect(run("failure")).rejects.toThrow(/^Droid needs sign-in.*then retry\.$/);
    await expect(run("wait here", AbortSignal.timeout(100))).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Droid model discovery asks only for the catalog, preserves plan labels and strips private fields", async () => {
  const dir = await mkdtemp(join(tmpdir(), "droid-catalog-"));
  const binary = join(dir, "fake droid");
  try {
    await writeFile(binary, `#!${process.execPath}
const request = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
if (request.method !== "droid.list_models" || request.type !== "request" ||
    request.params.includeDisabled || !process.argv.includes("--require-folder-trust")) process.exit(1);
console.log(JSON.stringify({type:"notification"}));
console.log(JSON.stringify({id:request.id,result:{models:[
  {id:"plan:gpt",displayName:"My GPT",credentialSource:"chatgpt-plan",apiKey:"secret",tokenMultiplier:4,upstreamModelId:"gpt-6.2-sol"},
  {id:"gone",displayName:"Old",deprecated:true},
  {id:"locked",displayName:"No",disabled:true},
  {id:"--auto",displayName:"No"},
  {id:"custom:local",displayName:"Local",isCustom:true},
  {id:"gpt-6.2-sol",displayName:"Sol",tokenMultiplier:0.4},
  {id:"gpt",displayName:"My GPT",tokenMultiplier:0.8}
]}}));`, { mode: 0o700 });
    expect(await listDroidModels({ binary })).toEqual([
      { id: "plan:gpt", label: "My GPT", description: "ChatGPT plan", upstreamModelId: "gpt-6.2-sol" },
      { id: "custom:local", label: "Local", description: "Custom" },
      { id: "gpt-6.2-sol", label: "Sol", description: "Droid", usageRatio: 1 },
      { id: "gpt", label: "My GPT", description: "Droid", usageRatio: 2 }
    ]);
    expect(await listDroidModels({ binary: join(dir, "missing") })).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Droid requires verified authentication even with readable credentials and cached models", async () => {
  const dir = await mkdtemp(join(tmpdir(), "droid-check-"));
  const binary = join(dir, "fake droid");
  try {
    await writeFile(binary, `#!${process.execPath}
if (!process.argv.includes("doctor")) process.exit(1);
console.log(JSON.stringify({results: [
  {id: "auth.credentials", status: "pass"},
  {id: "auth.verify", status: process.env.FACTORY_API_KEY || "warn"}
]}));`, { mode: 0o700 });
    expect(await droidSignedIn({ binary })).toBe(false);
    expect(await droidSignedIn({ binary, apiKey: "fail" })).toBe(false);
    expect(await droidSignedIn({ binary, apiKey: "pass" })).toBe(true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

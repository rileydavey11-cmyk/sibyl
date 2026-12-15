import { afterEach, expect, test, vi } from "vitest";
import { remoteDroid } from "./remote-droid.js";

const env = { SIBYL_DROID_REMOTE_URL: "https://zenith-droid.example.workers.dev", ZENITH_DROID_TOKEN: "a".repeat(64) };
const { provider, listModels } = remoteDroid(env);
async function run(model = "remote:sol", signal?: AbortSignal) {
  const text = [];
  for await (const chunk of provider.streamText([{ role: "user", content: "Test" }], { model, signal }))
    text.push(chunk.delta);
  return text;
}
afterEach(() => vi.unstubAllGlobals());

test("remote is opt-in with a private HTTPS endpoint and explicit remote selection", async () => {
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  expect(() => remoteDroid({ ...env, SIBYL_DROID_REMOTE_URL: "http://zenith-droid.example.workers.dev" })).toThrow();
  expect(() => remoteDroid({ ...env, SIBYL_DROID_REMOTE_URL: env.SIBYL_DROID_REMOTE_URL + "@other.example" })).toThrow();
  expect(() => remoteDroid({ ...env, ZENITH_DROID_TOKEN: "" })).toThrow();
  await expect(run("sibyl:droid")).rejects.toThrow("Choose a remote");
  await expect(run("sol")).rejects.toThrow("Choose a remote");
  await expect(run("remote:sol", AbortSignal.abort())).rejects.toThrow();
  expect(network).not.toHaveBeenCalled();
});

test("only model metadata and assistant text leave the relay client", async () => {
  const network = vi.fn()
    .mockResolvedValueOnce(Response.json({ models: ["sol"], other: "private" }))
    .mockResolvedValueOnce(Response.json({ reply: "Hi", debug: "private" }));
  vi.stubGlobal("fetch", network);
  expect(await listModels(true)).toEqual([{ id: "remote:sol", label: "sol", description: "Factory remote", upstreamModelId: "sol" }]);
  expect(network.mock.calls[0][0]).toBe(env.SIBYL_DROID_REMOTE_URL + "/check");
  expect(await run()).toEqual(["Hi"]);
  const [url, options] = network.mock.calls[1];
  expect(url).toBe(env.SIBYL_DROID_REMOTE_URL + "/chat");
  expect(options.redirect).toBe("error");
  expect(options.headers.Authorization).toBe("Bearer " + env.ZENITH_DROID_TOKEN);
  expect(JSON.parse(options.body)).toEqual({ model: "sol", prompt: expect.stringContaining("Test") });
});

test("credentials and unexpected errors never appear in UI failures or trigger retries", async () => {
  const network = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: "secret" }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ error: "factory_access" }, { status: 502 }));
  vi.stubGlobal("fetch", network);
  await expect(run()).rejects.toThrow(/^Remote Droid failed/);
  await expect(listModels()).rejects.toThrow(/^Factory denied access/);
  expect(network).toHaveBeenCalledTimes(2);
});

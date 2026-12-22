import { afterEach, expect, test, vi } from "vitest";
import worker from "./worker.js";

const env = {
  ZENITH_DROID_TOKEN: "b".repeat(64), FACTORY_API_KEY: "secret",
  FACTORY_ENVIRONMENT_ID: "isolated", DROID_MODELS: "model-a,model-b"
};
const turn = { sessionId: "s", messageId: "msg", computerId: "c" };
const chat = { model: "model-a", prompt: "Hello" };
const request = (path = "/chat", body: unknown = chat, signal?: AbortSignal) =>
  new Request("https://test.invalid" + path, {
    method: body ? "POST" : "GET", signal,
    headers: { authorization: "Bearer " + env.ZENITH_DROID_TOKEN, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
const mock = () => {
  const api = vi.fn();
  vi.stubGlobal("fetch", api);
  return api;
};
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("blocks missing credentials, ambiguous targets and unapproved models before execute", async () => {
  const api = mock();
  expect((await worker.fetch(new Request("https://test.invalid/chat"), env)).status).toBe(401);
  expect((await worker.fetch(request(), { ...env, ZENITH_DROID_TOKEN: undefined })).status).toBe(401);
  expect((await worker.fetch(request(), { ...env, FACTORY_COMPUTER_ID: "extra" })).status).toBe(503);
  expect((await worker.fetch(request("/chat", { ...chat, model: "other" }), env)).status).toBe(400);
  expect((await worker.fetch(request("/chat", { ...chat, prompt: "a".repeat(128001) }), env)).status).toBe(413);
  expect(api).not.toHaveBeenCalled();
});

test("connection check only reads permissions and target, no inference or returned account data", async () => {
  const api = mock().mockImplementation(async () => Response.json({ private: "sensitive" }));
  const res = await worker.fetch(request("/check", null), env);
  expect(await res.json()).toEqual({ checked: "sessions-and-target", models: ["model-a", "model-b"] });
  expect(api.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
    ["https://api.factory.ai/api/v0/sessions?limit=1", "GET"],
    ["https://api.factory.ai/api/v0/environments/isolated", "GET"]
  ]);
});

test("one execute, tolerates initial 404 and stale idle, returns only final text for this turn", async () => {
  vi.useFakeTimers();
  const msg = { role: "user", id: "msg" };
  const old = { role: "assistant", content: [{ type: "text", text: "previous" }] };
  const idle = () => Response.json({ status: "idle" });
  const api = mock().mockResolvedValueOnce(Response.json(turn, { status: 202 }))
    .mockResolvedValueOnce(new Response("", { status: 404 }))
    .mockResolvedValueOnce(Response.json({ status: "running" }))
    .mockResolvedValueOnce(idle()).mockResolvedValueOnce(Response.json({ messages: [old, msg] }))
    .mockResolvedValueOnce(idle()).mockResolvedValueOnce(Response.json({ messages: [old, msg,
      { role: "assistant", content: [{ type: "thinking", text: "hidden" }, { type: "text", text: "answer" }] },
      { role: "user", id: "someone" }, old
    ] }));
  const reply = worker.fetch(request("/chat", { ...chat, target: "override" }), env);
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(22000);
  expect(await (await reply).json()).toEqual({ reply: "answer" });
  expect(api.mock.calls[0][0]).toBe("https://api.factory.ai/api/v0/droid/execute");
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ ...chat, target: { kind: "environment", environmentId: "isolated" } });
  expect(api.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
  expect(api.mock.calls.at(-1)?.[0]).toBe("https://api.factory.ai/api/v0/sessions/s/messages?computerId=c&limit=100");
});

test("rejects unexpected session IDs and keeps Factory diagnostics private", async () => {
  const api = mock().mockResolvedValueOnce(Response.json({ ...turn, sessionId: "../other" }, { status: 202 }))
    .mockResolvedValueOnce(new Response("sensitive", { status: 403 }));
  expect(await (await worker.fetch(request(), env)).json()).toEqual({ error: "invalid_session" });
  expect(await (await worker.fetch(request(), env)).json()).toEqual({ error: "factory_access" });
  expect(api).toHaveBeenCalledTimes(2);
});

test("cancel stops polling without another execute", async () => {
  const api = mock().mockResolvedValueOnce(Response.json(turn, { status: 202 }));
  const controller = new AbortController();
  const pending = worker.fetch(request("/chat", chat, controller.signal), env);
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  controller.abort();
  expect((await pending).status).toBe(504);
  expect(api).toHaveBeenCalledTimes(1);
});

test("declines redirects and never forwards the Factory key to another host", async () => {
  const api = mock().mockResolvedValueOnce(Response.redirect("https://elsewhere.invalid/"));
  expect((await worker.fetch(request(), env)).status).toBe(502);
  expect(api.mock.calls[0][1].redirect).toBe("manual");
  expect(api).toHaveBeenCalledTimes(1);
});

test("polling stops below the free subrequest ceiling if no matching reply appears", async () => {
  vi.useFakeTimers();
  const api = mock().mockResolvedValueOnce(Response.json(turn, { status: 202 }))
    .mockImplementation(async (url: string) => Response.json(url.includes("/messages") ? { messages: [] } : { status: "idle" }));
  const pending = worker.fetch(request(), env);
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(115000);
  expect((await pending).status).toBe(504);
  expect(api).toHaveBeenCalledTimes(45);
});

test("incomplete live transcript falls back to paginated saved text, never a later turn or hidden content",async()=>{
  const { readTurn } = await import("./factory");
  const api=mock().mockResolvedValueOnce(Response.json({status:"idle"}))
    .mockResolvedValueOnce(Response.json({messages:[{role:"user",id:"msg"}]}))
    .mockResolvedValueOnce(Response.json({status:"idle",sessionId:"s",computerId:"c"}))
    .mockResolvedValueOnce(Response.json({messages:[
      {role:"assistant",createdAt:4,content:[{type:"text",text:"wrong turn"}]},
      {role:"user",createdAt:3,id:"other"}
    ],pagination:{hasMore:true,nextCursor:"a+b="}}))
    .mockResolvedValueOnce(Response.json({messages:[
      {role:"assistant",createdAt:2,content:[{type:"thinking",text:"hidden"},{type:"text",text:"found"}]},
      {role:"user",createdAt:1,id:"msg"}
    ]}));
  expect(await readTurn("fake",turn,new AbortController().signal,"fallback")).toEqual({status:"complete",reply:"found"});
  expect(api.mock.calls.at(-1)?.[0]).toMatch(/messages\?limit=100&cursor=a%2Bb%3D$/);
  expect(api.mock.calls.every(([,init])=>init.method==="GET")).toBe(true);
});

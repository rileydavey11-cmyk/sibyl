import { DatabaseSync } from "node:sqlite";
import { afterEach, test, expect, vi } from "vitest";
import worker, { Workspace } from "./worker";
import { callback, hash, seal, unseal } from "./connections";
import type { SiteEnv } from "./site";

const origin = "https://zenith.example";
const password = "fake-test-workspace-password";
const router = "sk-or-" + "a".repeat(32);
const oauth = "sk-or-" + "b".repeat(32);
const email = "example@gmail.com";
const api = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  api.mockReset();
});
function setup() {
  vi.stubGlobal("fetch", api);
  const spaces = new Map<string, { db: DatabaseSync; space: Workspace }>();
  const env: SiteEnv = {
    ZENITH_PASSWORD: password,
    OPENROUTER_API_KEY: router,
    GOOGLE_CLIENT_ID: "test-id",
    GOOGLE_CLIENT_SECRET: "test-secret",
    PERSONAL: {
      idFromName: (name) => name,
      get(id) {
        const name = String(id);
        if (!spaces.has(name)) {
          const db = new DatabaseSync(":memory:");
          const space = new Workspace(
            {
              acceptWebSocket: () => {},
              storage: {
                sql: {
                  exec(query, ...params) {
                    const rows = db.prepare(query).all(...params);
                    return { toArray: () => rows };
                  }
                }
              }
            },
            env
          );
          spaces.set(name, { db, space });
        }
        return spaces.get(name)!.space;
      }
    }
  };
  function call(path: string, cookie = "", form?: Record<string, string>, source = origin) {
    const body = form ? new URLSearchParams(form).toString() : undefined;
    return worker.fetch(
      new Request(origin + path, {
        method: form ? "POST" : "GET",
        body,
        headers: {
          cookie,
          Origin: source,
          "X-Zenith-Id": "owner",
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": String(body?.length ?? 0)
        }
      }),
      env
    );
  }
  async function personal(id: string, action: object) {
    const replies: any[] = [];
    const ws = {
      deserializeAttachment: () => ({ scope: id, browser: "mock", expires: Date.now() + 20000 }),
      send: (message: string) => replies.push(JSON.parse(message))
    };
    await spaces
      .get(id)!
      .space.webSocketMessage(
        ws as any,
        JSON.stringify({ type: "personal.request", workspaceId: "default", requestId: "r", action })
      );
    return replies.at(-1);
  }
  const owner = async () => cookie(await call("/unlock", "", { password }));
  async function login(subject = "123") {
    const form = await call(callback + "signin", "", {});
    const auth = new URL(location(form));
    expect(auth.searchParams.get("scope")).toBe("openid email");
    const state = auth.searchParams.get("state");
    api
      .mockResolvedValueOnce(Response.json({ access_token: "login", expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ email, email_verified: true, sub: subject }));
    return call(callback + "signin?state=" + state + "&code=ok", cookie(form));
  }
  return { env, spaces, call, owner, login, personal };
}
const cookie = (res: Response) => res.headers.get("Set-Cookie")?.split(";")[0] ?? "";
const location = (res: Response) => res.headers.get("Location")!;
const settings = "/gateway/api/connections";
test("only verified invitees enter, get a separate durable object and never inherit the owner's AI key", async () => {
  const { call, owner, login, personal, spaces } = setup();
  const admin = await owner();
  expect(location(await login())).toContain("invite");
  expect((await call(callback + "invite", admin, { email }, "https://outside.test")).status).toBe(403);
  await call(callback + "invite", admin, { email });
  const member = cookie(await login());
  expect(member).toMatch(/^__Host-zenith=/);
  expect(location(await login("reassigned"))).toContain("invite");
  const id = await hash("google:123");
  const profile = await (await call(settings, member)).json();
  expect(profile).toMatchObject({ owner: false, router: null, canRestore: false });
  expect(profile).not.toHaveProperty("invites");
  expect((await call(callback + "invite", member, { email })).status).toBe(401);
  expect((await call(callback + "openrouter/default", member, {})).status).toBe(401);
  expect(await (await call(settings, admin)).json()).toMatchObject({ owner: true, router: "server" });
  expect(spaces.size).toBe(2);
  await personal("owner", { kind: "task", title: "Private", note: "", due: null });
  expect((await personal(id, { kind: "tasks" })).data.tasks).toEqual([]);
  await call(callback + "remove", admin, { email });
  expect((await call(settings, member)).headers.get("location")).toBe("/");
  await call(callback + "invite", admin, { email });
  const fresh = cookie(await login());
  expect((await call(settings, fresh)).status).toBe(200);
  expect((await call(settings, member)).headers.get("location")).toBe("/");
  expect((await call(settings, member.replace(id, "owner"))).status).toBe(401);
});
test("OpenRouter uses S256, session-bound one-time consent and encrypted storage", async () => {
  const { call, owner, spaces, env } = setup();
  const session = await owner();
  const auth = new URL(location(await call(callback + "openrouter/start", session, {})));
  const path = new URL(auth.searchParams.get("callback_url")!).pathname + "?code=abc";
  expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
  expect(location(await call(path, await owner()))).toContain("expired");
  expect(api).not.toHaveBeenCalled();
  api
    .mockResolvedValueOnce(Response.json({ key: oauth }))
    .mockResolvedValueOnce(Response.json({ data: { label: "ok" } }));
  expect(location(await call(path, session))).toContain("connection=openrouter");
  const verifier = JSON.parse(api.mock.calls[0]![1].body).code_verifier;
  expect(await hash(verifier)).toBe(auth.searchParams.get("code_challenge"));
  expect(location(await call(path, session))).toContain("expired");
  expect(api).toHaveBeenCalledTimes(2);
  const saved = spaces.get("owner")!.db.prepare("SELECT value FROM items WHERE key='openrouter'").get()!;
  expect(String(saved.value)).not.toContain(oauth);
  expect(await unseal(env, "owner", "openrouter", JSON.parse(String(saved.value)))).toBe(oauth);
  await expect(unseal(env, "other", "openrouter", JSON.parse(String(saved.value)))).rejects.toThrow();
  expect(await (await call(settings, session)).text()).not.toContain(oauth);
  await call(callback + "openrouter/disconnect", session, {});
  expect(await (await call(settings, session)).json()).toMatchObject({ router: null });
  await call("/logout", session, {});
  expect((await call(settings, session)).status).toBe(401);
});
test("Google refresh stays server-side, mail reads, drafts, send and calendar work only while connected", async () => {
  const { owner, call, personal, spaces } = setup();
  const session = await owner();
  const auth = new URL(location(await call(callback + "google/start", session, {})));
  const scope = auth.searchParams.get("scope")!;
  expect(scope).not.toMatch(/drive|docs|sheets|gmail.modify/);
  expect(auth.searchParams.get("redirect_uri")).toBe(origin + callback + "google");
  const path = callback + "google?state=" + auth.searchParams.get("state") + "&code=ok";
  api
    .mockResolvedValueOnce(
      Response.json({ access_token: "first-access", refresh_token: "private-refresh", expires_in: 1, scope })
    )
    .mockResolvedValueOnce(Response.json({ emailAddress: email }));
  expect(location(await call(path, session))).toBe("/mail?connection=google");
  expect(await (await call(settings, session)).text()).not.toMatch(
    /private-refresh|first-access|test-secret/
  );
  expect(JSON.stringify(spaces.get("owner")!.db.prepare("SELECT * FROM items").all())).not.toContain(
    "private-refresh"
  );
  api
    .mockResolvedValueOnce(Response.json({ access_token: "new-access", expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({ messages: [{ id: "ab" }] }))
    .mockResolvedValueOnce(
      Response.json({ id: "ab", payload: { headers: [{ name: "Subject", value: "Test mail" }] } })
    );
  const m = await personal("owner", { kind: "mail", box: "inbox" });
  expect(m.data.mail[0].subject).toBe("Test mail");
  expect(api.mock.calls[3]![1].headers.Authorization).toBe("Bearer new-access");
  const compose = {
    kind: "compose",
    account: m.data.accounts[0].id,
    to: ["recipient@example.org"],
    cc: [],
    bcc: [],
    subject: "test",
    body: "hello"
  };
  for (const operation of ["draft", "send"]) {
    api.mockResolvedValueOnce(Response.json({ id: "receipt" }));
    expect((await personal("owner", { ...compose, operation })).data.notice).toMatch(/saved|sent/);
    expect(api.mock.calls.at(-1)![0]).toContain(operation === "draft" ? "/drafts" : "/messages/send");
  }
  api.mockResolvedValueOnce(
    Response.json({
      items: [
        { id: "meeting", summary: "Remote", start: { date: "2026-12-16" }, end: { date: "2026-12-17" } }
      ]
    })
  );
  const start = Date.parse("2026-12-16");
  const calendar = await personal("owner", { kind: "agenda", start, end: start + 86400000 });
  expect(calendar.data.events[0]).toMatchObject({ title: "Remote", source: "Google", allDay: true });
  await call(callback + "google/disconnect", session, {});
  expect((await personal("owner", { kind: "mail", box: "inbox" })).data.accounts).toEqual([]);
  expect((await personal("owner", { ...compose, operation: "send" })).error).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(8);
});
test("disconnect wins over slow authorization and cannot reactivate a disabled provider", async () => {
  const { call, owner } = setup();
  const session = await owner();
  const url = new URL(location(await call(callback + "openrouter/start", session, {})));
  const path = new URL(url.searchParams.get("callback_url")!).pathname + "?code=test";
  let finish!: (res: Response) => void;
  api
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }));
  const pending = call(path, session);
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  await call(callback + "openrouter/disconnect", session, {});
  finish(Response.json({ key: oauth }));
  expect(location(await pending)).toContain("expired");
  expect(await (await call(settings, session)).json()).toMatchObject({ router: null });
});

test("partial Google consent and callback replays cannot replace a mailbox", async () => {
  const { owner, call } = setup();
  const session = await owner();
  async function start() {
    const url = new URL(location(await call(callback + "google/start", session, {})));
    return {
      path: callback + "google?code=test&state=" + url.searchParams.get("state"),
      scope: url.searchParams.get("scope")
    };
  }
  const first = await start();
  const token = { access_token: "fake", refresh_token: "private", expires_in: 3600 };
  api
    .mockResolvedValueOnce(Response.json({ ...token, scope: first.scope }))
    .mockResolvedValueOnce(Response.json({ emailAddress: email }));
  expect(location(await call(first.path, session))).toContain("connection=google");
  const second = await start();
  api
    .mockResolvedValueOnce(
      Response.json({ ...token, scope: "https://www.googleapis.com/auth/gmail.readonly" })
    )
    .mockResolvedValueOnce(Response.json({ emailAddress: "other@gmail.com" }));
  expect(location(await call(second.path, session))).toContain("unchanged");
  expect(location(await call(second.path, session))).toContain("expired");
  expect(api).toHaveBeenCalledTimes(4);
  expect(await (await call(settings, session)).json()).toMatchObject({ google: email });
  for (const [, init] of api.mock.calls) expect(init.redirect).toBe("manual");
});

test("Google is optional and a cold install exposes no invited sign-in or client secrets", async () => {
  const { env, call, owner } = setup();
  delete env.GOOGLE_CLIENT_SECRET;
  expect(await (await call("/")).text()).not.toContain("Sign in with Google");
  expect(location(await call(callback + "signin", "", {}))).toContain("unavailable");
  const session = await owner();
  expect(location(await call(callback + "google/start", session, {}))).toContain("setup");
  expect(location(await call(callback + "openrouter/start", session, {}))).toMatch(
    /^https:\/\/openrouter\.ai\/auth/
  );
  expect(api).not.toHaveBeenCalled();
});

test("a read-only grant opens Gmail without sending or accessing Calendar", async () => {
  const { owner, call, personal } = setup();
  const session = await owner();
  const auth = new URL(location(await call(callback + "google/start", session, {})));
  const path = callback + "google?state=" + auth.searchParams.get("state") + "&code=ok";
  api
    .mockResolvedValueOnce(
      Response.json({
        access_token: "a",
        refresh_token: "r",
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/gmail.readonly"
      })
    )
    .mockResolvedValueOnce(Response.json({ emailAddress: email }))
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  expect(location(await call(path, session))).toBe("/settings?connection=partial");
  expect(await (await call(settings, session)).json()).toMatchObject({
    google: email,
    googleNotice: "partial",
    googlePermissions: { mail: true, compose: false, calendar: false }
  });
  const inbox = await personal("owner", { kind: "mail", box: "inbox" });
  expect(inbox.data.accounts[0]).toMatchObject({ canSend: false, canDraft: false });
  const compose = {
    kind: "compose",
    operation: "send",
    account: inbox.data.accounts[0].id,
    to: ["test@example.org"],
    cc: [],
    bcc: [],
    subject: "Hi",
    body: "Hello"
  };
  expect((await personal("owner", compose)).error).toBeTruthy();
  await personal("owner", { kind: "agenda", start: 1, end: 86400001 });
  expect(api).toHaveBeenCalledTimes(3);
});
test("a Calendar-only grant never reads a mailbox or profile", async () => {
  const { owner, call, personal } = setup();
  const session = await owner();
  const auth = new URL(location(await call(callback + "google/start", session, {})));
  api
    .mockResolvedValueOnce(
      Response.json({
        access_token: "a",
        refresh_token: "r",
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/calendar.events.readonly"
      })
    )
    .mockResolvedValueOnce(Response.json({ items: [] }));
  expect(
    location(await call(callback + "google?code=ok&state=" + auth.searchParams.get("state"), session))
  ).toContain("partial");
  expect((await personal("owner", { kind: "mail", box: "inbox" })).data.accounts).toEqual([]);
  await personal("owner", { kind: "agenda", start: 1, end: 86400001 });
  expect(api).toHaveBeenCalledTimes(2);
  expect(api.mock.calls[1]![0]).toContain("calendar/v3/");
});
test.each([
  ["invalid_client", "client"],
  ["invalid_grant", "exchange"],
  ["no-read", "permissions"],
  ["no-refresh", "offline"],
  ["no-mailbox", "profile"]
])("Google %s leaves a safe result visible to the original session only", async (error, notice) => {
  const { owner, call } = setup();
  const session = await owner(),
    other = await owner();
  const auth = new URL(location(await call(callback + "google/start", session, {})));
  const path = callback + "google?code=private_code&state=" + auth.searchParams.get("state");
  expect(location(await call(path, other))).toContain("expired");
  expect(api).not.toHaveBeenCalled();
  expect(await (await call(settings, session)).json()).toMatchObject({ googleNotice: "pending" });
  if (error.startsWith("invalid"))
    api.mockResolvedValueOnce(Response.json({ error, error_description: "sensitive" }, { status: 400 }));
  else
    api
      .mockResolvedValueOnce(
        Response.json({
          access_token: "sensitive",
          expires_in: 3600,
          scope: error === "no-read" ? "" : auth.searchParams.get("scope"),
          refresh_token: error === "no-refresh" ? undefined : "refresh"
        })
      )
      .mockResolvedValueOnce(Response.json({ error: "sensitive" }, { status: 403 }));
  expect(location(await call(path, session))).toBe("/settings?connection=" + notice);
  const data = await (await call(settings, session)).json();
  expect(data).toMatchObject({ googleNotice: notice, google: null });
  expect(JSON.stringify(data)).not.toMatch(/private_code|sensitive|test-secret/);
  expect(await (await call(settings, other)).json()).not.toHaveProperty("googleNotice");
  expect(location(await call(path, session))).toContain("expired");
  await call(callback + "google/disconnect", session, {});
  expect(await (await call(settings, session)).json()).not.toHaveProperty("googleNotice");
});

test("adding Gmail and Outlook preserves the original mailbox, scoped send and workspace boundaries", async () => {
  const { call, owner, login, spaces, personal, env } = setup();
  const session = await owner();
  const profile = async () =>
    (await call(settings, session)).json() as Promise<{
      mailAccounts: { slot: string; email: string }[];
      microsoftReady: boolean;
    }>;
  expect((await profile()).microsoftReady).toBe(false);
  expect(location(await call(callback + "microsoft/add", session, {}))).toContain("msSetup");
  env.MICROSOFT_CLIENT_ID = "test-work-id";
  env.MICROSOFT_CLIENT_SECRET = "test-work-secret";
  const db = spaces.get("owner")!.db;
  const legacy = await seal(env, "owner", "google", {
    email,
    access: "first",
    refresh: "private-first",
    expires: Date.now() + 3600000
  });
  db.prepare("INSERT INTO items VALUES (?,?)").run("google", JSON.stringify(legacy));
  const connect = async (provider: string, address: string, access: string, target?: string) => {
    const url = new URL(
      location(
        await call(
          callback + provider + (target ? "/start" : "/add"),
          session,
          target ? { account: target } : {}
        )
      )
    );
    expect(url.searchParams.get("redirect_uri")).toBe(origin + callback + provider);
    const scope = url.searchParams.get("scope");
    const path = callback + provider + "?code=ok&state=" + url.searchParams.get("state");
    if (provider === "microsoft") {
      expect(url.hostname).toBe("login.microsoftonline.com");
      expect(scope).toContain("Mail.Send");
      expect(scope).not.toMatch(/Shared|\.All|Files/);
      expect(location(await call(path, await owner()))).toContain("expired");
    }
    api
      .mockResolvedValueOnce(
        Response.json({
          access_token: access,
          refresh_token: "private-" + access,
          scope,
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        Response.json(provider === "google" ? { emailAddress: address } : { id: access, mail: address })
      );
    const result = location(await call(path, session));
    if (provider === "microsoft") {
      const verifier = api.mock.calls.at(-2)![1].body.get("code_verifier");
      expect(await hash(verifier)).toBe(url.searchParams.get("code_challenge"));
      expect(location(await call(path, session))).toContain("expired");
    }
    return result;
  };
  const second = "second@gmail.com",
    work = "work@example.org";
  expect(await connect("google", second, "second")).toBe("/mail?connection=google");
  expect(await connect("google", second, "second")).toBe("/mail?connection=google");
  expect(await connect("google", second, "second", "google")).toContain("unchanged");
  expect(await connect("microsoft", work, "work")).toBe("/mail?connection=microsoft");
  const { mailAccounts } = await profile();
  expect(mailAccounts.map((r) => r.email)).toEqual([email, second, work]);
  expect(JSON.stringify(db.prepare("SELECT * FROM items").all())).not.toContain("private-");
  expect(JSON.stringify(await profile())).not.toContain("private-");
  await call(callback + "invite", session, { email });
  const member = cookie(await login());
  expect(await (await call(settings, member)).json()).toMatchObject({
    mailAccounts: []
  });
  api.mockImplementation(async (url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get("Authorization")!;
    if (url.includes("mailFolders/inbox"))
      return Response.json({
        value: [{ id: "ab", subject: "Work", inferenceClassification: "focused" }],
        "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$skip=15"
      });
    if (url.includes("/messages?")) return Response.json({ messages: [{ id: "ab" }] });
    if (url.includes("/messages/ab"))
      return Response.json({
        id: "ab",
        payload: { headers: [{ name: "Subject", value: auth }] }
      });
    if (url.includes("/calendarView?"))
      return Response.json({
        value: [
          {
            id: "1",
            subject: "Work meeting",
            start: { dateTime: "2026-12-16T10:00:00.0000000" },
            end: { dateTime: "2026-12-16T11:00:00.0000000" }
          }
        ]
      });
    if (url.includes("/events?")) return Response.json({ items: [] });
    throw Error("Unexpected request");
  });
  const inbox = async () => (await personal("owner", { kind: "mail", box: "inbox" })).data;
  const data = await inbox();
  expect(data.mail).toHaveLength(3);
  expect(new Set(data.mail.map((m: { account: string }) => m.account)).size).toBe(3);
  const account = data.accounts.find((a: { label: string }) => a.label === work).id;
  expect(data.cursors[account]).toBe("?$skip=15");
  expect(data.mail).toContainEqual(expect.objectContaining({ account, subject: "Work", focused: true }));
  const start = Date.parse("2026-12-16");
  const agenda = await personal("owner", {
    kind: "agenda",
    start,
    end: start + 86400000
  });
  expect(agenda.data.events).toContainEqual(
    expect.objectContaining({
      title: "Work meeting",
      source: work,
      start: start + 36000000
    })
  );
  api.mockClear();
  const compose = {
    kind: "compose",
    account,
    to: ["recipient@example.com"],
    cc: [],
    bcc: [],
    subject: "Test",
    body: "Example"
  };
  for (const operation of ["draft", "send"]) {
    api.mockResolvedValueOnce(new Response(null, { status: operation === "draft" ? 201 : 202 }));
    expect((await personal("owner", { ...compose, operation })).data.notice).toMatch(/saved|sent|submitted/i);
    const [url, init] = api.mock.calls.at(-1)!;
    expect(url).toBe(
      "https://graph.microsoft.com/v1.0/me/" + (operation === "draft" ? "messages" : "sendMail")
    );
    expect(init.headers.Authorization).toBe("Bearer work");
  }
  expect(api).toHaveBeenCalledTimes(2);
  const otherWork = "second@example.org";
  expect(await connect("microsoft", otherWork, "office")).toBe("/mail?connection=microsoft");
  const four = (await profile()).mailAccounts;
  expect(four.map((r) => r.email)).toEqual([email, second, work, otherWork]);
  await call(callback + "microsoft/disconnect", session, { account: four[3]!.slot });
  api.mockClear();
  expect(location(await call(callback + "google/disconnect", session, {}))).toContain("expired");
  await call(callback + "microsoft/disconnect", session, {
    account: mailAccounts[2]!.slot
  });
  expect((await personal("owner", { ...compose, operation: "send" })).error).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
  expect((await inbox()).mail).toHaveLength(2);
  await call(callback + "google/disconnect", session, {
    account: mailAccounts[1]!.slot
  });
  expect((await profile()).mailAccounts.map((r) => r.email)).toEqual([email]);
  expect((await inbox()).mail[0].subject).toBe("Bearer first");
});

test("an expired Microsoft grant leaves the working Gmail inbox available", async () => {
  const { env, owner, call, personal, spaces } = setup();
  const session = await owner();
  env.MICROSOFT_CLIENT_ID = "client";
  env.MICROSOFT_CLIENT_SECRET = "secret";
  await call(settings, session);
  const db = spaces.get("owner")!.db;
  const accounts = await Promise.all(
    ["google", "microsoft"].map(async (provider) => ({
      provider,
      slot: provider,
      encrypted: await seal(env, "owner", provider, {
        email: provider === "google" ? email : "work@example.org",
        subject: "work",
        access: provider,
        refresh: "private",
        expires: provider === "google" ? Date.now() + 3600000 : 0
      })
    }))
  );
  db.prepare("INSERT INTO items VALUES (?,?)").run("mailAccounts", JSON.stringify(accounts));
  api.mockImplementation(async (url: string) =>
    url.endsWith("/token") ? new Response(null, { status: 401 }) : Response.json({ messages: [] })
  );
  const inbox = (await personal("owner", { kind: "mail", box: "inbox" })).data;
  expect(inbox.accounts).toHaveLength(1);
  expect(inbox.accounts[0].label).toBe(email);
  expect(inbox.notice).toContain("work@example.org");
  expect(await (await call(settings, session)).json()).toMatchObject({mailAccounts: [expect.anything(), expect.anything()]});
});

test("AI focus is opt-in per mailbox, batched, cached and superseded by manual decisions",async()=>{
  const {spaces,env,owner,call}=setup();
  await call(settings,await owner());
  const {space,db}=spaces.get("owner")!;
  const rows=await Promise.all(["a","b"].map(async slot=>({provider:"google",slot,encrypted:await seal(env,"owner",slot,{
    email:slot+"@gmail.com",access:slot,refresh:"offline",expires:Date.now()+3600000
  })})));
  db.prepare("INSERT INTO items VALUES (?,?)").run("mailAccounts",JSON.stringify(rows));
  let ai=0;
  const inputs:string[]=[];
  api.mockImplementation(async (url:string,init:RequestInit)=>{
    const mailbox=new Headers(init.headers).get("Authorization")?.slice(-1);
    if(url.includes("messages?"))return Response.json({messages:[{id:"abc"},{id:"def"}]});
    if(url.includes("/messages/"))return Response.json({
      id:url.split("/messages/")[1]!.split("?")[0],labelIds:["IMPORTANT"],snippet:"private snippet",
      payload:{headers:[{name:"From",value:"Pat <private@example.net>"},{name:"Subject",value:"Mailbox "+mailbox+" "+url.split("/messages/")[1]!.split("?")[0]}]}
    });
    if(url.endsWith("/chat/completions")){
      if(String(init.body).includes("Move the email"))
        return Response.json({choices:[{message:{content:JSON.stringify({kind:"priority",match:"Mailbox b def",focused:false})}}]});
      ai++;
      inputs.push(String(init.body));
      return Response.json({choices:[{message:{content:"[0,0]"}}]});
    }
    if(url.endsWith("/key"))return Response.json({data:{label:"active"}});
    throw Error("unexpected call");
  });
  const request=async(action:object)=>{
    const replies:any[]=[];
    const ws={deserializeAttachment:()=>({scope:"owner",browser:"mock",expires:Date.now()+20000,check:"ready"}),
      send:(s:string)=>replies.push(JSON.parse(s))};
    await space.webSocketMessage(ws as any,JSON.stringify({type:"personal.request",workspaceId:"default",requestId:"test",action}));
    return replies.filter(r=>r.type==="personal.result").map(r=>r.data);
  };
  const inbox={kind:"mail",box:"inbox"};
  const [initial]=await request(inbox);
  expect(ai).toBe(0);
  const account=initial.accounts[0].id;
  await request({kind:"focus",account,enabled:true});
  const preload=await request({...inbox,startup:true});
  expect(preload).toHaveLength(1);
  expect(preload[0].mail).toHaveLength(4);
  expect(ai).toBe(0);
  const [immediate,update]=await request(inbox);
  expect(immediate.mail).toHaveLength(4);
  expect(update.focusUpdate).toHaveLength(2);
  expect(update.focusUpdate.every((m:any)=>m.account===account && !m.focused)).toBe(true);
  expect(inputs[0]).toContain("Mailbox a");
  expect(inputs[0]).not.toMatch(/Mailbox b|private|@gmail/);
  expect(JSON.parse(inputs[0]!).provider).toEqual({data_collection:"deny",zdr:true});
  const message={account,id:"abc",box:"inbox"};
  await request({kind:"read",message});
  await request({kind:"priority",message,focused:true});
  const [next]=await request(inbox);
  expect(next.mail.find((m:any)=>m.account===account && m.id==="abc").focused).toBe(true);
  expect(ai).toBe(1);
  await request({kind:"focus",account,enabled:false,reset:true});
  expect((await request(inbox))[0].aiAccounts).toEqual([]);
  const replies:any[]=[];
  const ws={deserializeAttachment:()=>({id:"client",chat:"chat",scope:"owner",browser:"mock",expires:Date.now()+20000,check:"ready"}),
    serializeAttachment:()=>{},send:(s:string)=>replies.push(JSON.parse(s))};
  const send=(m:object)=>space.webSocketMessage(ws as any, JSON.stringify(m));
  await send({type:"user.text",requestId:"move",text:"Move the email about Mailbox b def to Other"});
  const review=replies.find(r=>r.type==="approval.request")?.approval;
  expect(review?.summary).toContain("Mailbox b def");
  const focused=async()=> (await request(inbox))[0].mail.find((m:any)=>m.subject==="Mailbox b def").focused;
  expect(await focused()).toBe(true);
  await send({type:"approval.decision",id:review.id,decision:"approve"});
  expect(await focused()).toBe(false);
  expect(ai).toBe(1);
});

async function mailFixture(withWork = false, secondGmail = false) {
  const {spaces,env,owner,call}=setup();
  await call(settings,await owner());
  const {space,db}=spaces.get("owner")!;
  const rows=await Promise.all((withWork?["google","microsoft"]:["google"]).map(async provider=>({
    provider,slot:provider,encrypted:await seal(env,"owner",provider,{
      email:provider+"@example.org",subject:provider,access:provider,refresh:"offline",expires:Date.now()+3600000
    })
  })));
  if(secondGmail)rows.push({provider:"google",slot:"second",encrypted:await seal(env,"owner","second",{
    email:"second@example.org",access:"second",refresh:"refresh-second",expires:Date.now()+3600000
  })});
  db.prepare("INSERT INTO items VALUES (?,?)").run("mailAccounts",JSON.stringify(rows));
  const replies:any[]=[];
  const ws={deserializeAttachment:()=>({id:"client",chat:"chat",scope:"owner",browser:"mock",expires:Date.now()+20000,check:"ready"}),
    serializeAttachment:()=>{},send:(s:string)=>replies.push(JSON.parse(s))};
  const send=(m:object)=>space.webSocketMessage(ws as any,JSON.stringify(m));
  const inbox=()=>send({type:"personal.request",workspaceId:"default",requestId:"fetch",action:{kind:"mail",box:"inbox",previews:true}});
  return {db,send,replies,inbox};
}
test("mail gives usable headers before the slowest Gmail fetch and refreshes warm views without leaking across disconnects",async()=>{
  const {db,replies,inbox}=await mailFixture();
  let release!:()=>void;
  const delayed=new Promise<void>(ok=>{release=ok});
  let version=1;
  api.mockImplementation(async(url:string)=>{
    if(url.includes("messages?"))return Response.json({messages:["a","b","c","d","e"].map(id=>({id}))});
    const id=url.split("/messages/")[1]!.split("?")[0]!;
    if(id==="e")await delayed;
    return Response.json({id,payload:{headers:[{name:"Subject",value:"version "+version}]}});
  });
  const first=inbox();
  await vi.waitFor(()=>expect(replies[0]?.data?.mail).toHaveLength(4));
  expect(replies[0].data.previewOnly).toBe(true);
  release();await first;
  expect(replies[1].data.mail).toHaveLength(5);
  replies.length=0;version=2;
  const next=inbox();
  expect(replies[0].data.mail[0].subject).toBe("version 1");
  await next;
  expect(replies[1].data.mail[0].subject).toBe("version 2");
  db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run("googleRevision",JSON.stringify("changed"));
  db.prepare("UPDATE items SET value='[]' WHERE key='mailAccounts'").run();
  replies.length=0;
  await inbox();
  expect(replies).toHaveLength(1);
  expect(replies[0].data.mail).toEqual([]);
});

test("the payslip command searches both providers, files the latest match once without AI and supports undo",async()=>{
  const {db,send,replies}=await mailFixture(true);
  const state={folders:[{id:"f",name:"Receipts",description:""}],filed:[]};
  db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run("mail",JSON.stringify(state));
  const mail=()=>JSON.parse(String(db.prepare("SELECT value FROM items WHERE key='mail'").get()!.value));
  let fail=false,tied=false;
  api.mockImplementation(async(url:string)=>{
    if(url.includes("graph.microsoft.com")){
      if(fail)throw Error("offline");
      return Response.json({value:[{id:"work",subject:"Your Pay Slip",receivedDateTime:"2026-12-15T02:00:00Z"}]});
    }
    if(url.includes("/messages?"))return Response.json({messages:[{id:"google"}]});
    if(url.includes("/messages/google?format=metadata"))return Response.json({
      id:"google",internalDate:String(Date.parse(tied?"2026-12-15T02:00:00Z":"2026-11-11T02:00:00Z")),
      payload:{headers:[{name:"Subject",value:"Payslip November"}]}
    });
    throw Error("Unexpected request");
  });
  const prompt="Can you move my most recent payslip into my receipts folder";
  const ask=(requestId:string,text=prompt)=>send({type:"user.text",requestId,text});
  await ask("one");
  expect(mail().filed).toMatchObject([{folder:"f",message:{id:"work"}}]);
  expect(replies.find(r=>r.type==="llm.delta").delta).toMatch(/Moved.*Receipts.*Undo/);
  expect(replies.some(r=>r.type==="approval.request")).toBe(false);
  expect(api.mock.calls.some(([url])=>new URL(url).searchParams.get("q")?.includes("payslip"))).toBe(true);
  expect(api.mock.calls.some(([url])=>new URL(url).searchParams.get("$search")?.includes("payslip"))).toBe(true);
  await ask("one");
  expect(api).toHaveBeenCalledTimes(3);
  await ask("two","Undo");
  expect(mail()).toEqual(state);
  tied=true;
  await ask("three");
  expect(mail()).toEqual(state);
  tied=false;fail=true;
  await ask("four");
  expect(mail()).toEqual(state);
  fail=false;
  await ask("five","Move my payslip into my Receipts folder");
  expect(mail()).toEqual(state);
  expect(api.mock.calls.every(([url,init])=>!url.includes("openrouter") && !init.method)).toBe(true);
});

test("Try again in an old Ask Me chat recovers a failed filing even after a second generic response", async () => {
  const {db,send,replies}=await mailFixture();
  const state={folders:[{id:"f",name:"Receipts",description:""},{id:"x",name:"Other folder",description:""}],filed:[]};
  db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run("mail",JSON.stringify(state));
  const mail=()=>JSON.parse(String(db.prepare("SELECT value FROM items WHERE key='mail'").get()!.value));
  const messages=[
    "Can you move my most recent payslip into my receipts folder",
    "What’s the exact filename?",
    "Try again",
    "I still don't have access to your files. Move my latest payslip to Other folder instead."
  ].map((content,i)=>({id:String(i),role:i%2?"assistant":"user",requestId:"previous"+Math.floor(i/2),content,createdAt:Date.now()-4*3600000}));
  db.prepare("INSERT INTO chats VALUES (?,?,?,?)").run("chat","Old conversation",Date.now(),JSON.stringify(messages));
  api.mockImplementation(async(url:string)=>{
    if(url.includes("/messages?"))return Response.json({messages:[{id:"pay"}]});
    if(url.includes("/messages/pay?format=metadata"))return Response.json({
      id:"pay",internalDate:"1797296400000",payload:{headers:[{name:"Subject",value:"My Pay Slip"}]}
    });
    throw Error("Unexpected request");
  });
  await send({type:"user.text",requestId:"retry",text:"Can you try again now?"});
  expect(mail().filed).toMatchObject([{folder:"f",message:{id:"pay"}}]);
  expect(replies.find(r=>r.type==="llm.delta").delta).toMatch(/Moved.*Receipts.*Undo/);
  await send({type:"user.text",requestId:"undo",text:"Undo"});
  expect(mail()).toEqual(state);
  expect(api.mock.calls.every(([url])=>!url.includes("openrouter"))).toBe(true);
});

const latestPayslip = "Move my latest payslip email to the receipts folder";
async function twoGmail() {
  const {db, send, replies} = await mailFixture(false, true);
  const state = { folders: [{ id: "f", name: "Receipts", description: "" }], filed: [] };
  db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run("mail", JSON.stringify(state));
  let count = 0;
  const ask = async (text = latestPayslip) => {
    replies.length = 0;
    await send({type:"user.text",requestId:"turn"+(++count),text});
    return replies.find(r=>r.type==="llm.delta")?.delta;
  };
  const filed = () => JSON.parse(String(db.prepare("SELECT value FROM items WHERE key='mail'").get()!.value)).filed;
  return {ask, filed};
}
function gmailResult(url: string, first: boolean) {
  const id = first ? "older" : "latest";
  if (url.includes("/messages?")) return Response.json({messages:[{id}]});
  if (url.includes("/messages/"+id+"?format=metadata")) return Response.json({
    id, internalDate:first?"1700000000000":"1800000000000",
    payload:{headers:[{name:"Subject",value:first?"Payslip":"Pay Slip"}]}
  });
  throw Error("Unexpected URL");
}

test("two Gmail inboxes recover a rejected query and a transient metadata failure without a model",async()=>{
  const {ask,filed} = await twoGmail();
  let rejected = false, busy = false;
  api.mockImplementation(async (url:string, init:RequestInit) => {
    const first = new Headers(init.headers).get("authorization")==="Bearer google";
    if (!first && url.includes("/messages?")) {
      const query = new URL(url).searchParams;
      if (!rejected) { rejected=true; return new Response(null,{status:400}); }
      if (!query.get("q")?.startsWith("in:inbox {subject:")) throw Error("Lost inbox restriction");
    }
    if (!first && url.includes("/messages/latest?") && !busy) {
      busy=true;
      return Response.json({error:{errors:[{reason:"userRateLimitExceeded"}]}},{status:403});
    }
    return gmailResult(url,first);
  });
  expect(await ask()).toMatch(/Moved.*Receipts/);
  expect(rejected && busy).toBe(true);
  expect(filed()).toMatchObject([{folder:"f",message:{id:"latest"}}]);
  expect(await ask("Undo")).toContain("Undone");
  expect(filed()).toEqual([]);
  expect(api.mock.calls.every(([url])=>url.startsWith("https://gmail.googleapis.com/"))).toBe(true);
});
test("only the Gmail account returning 401 is refreshed, and the new grant persists",async()=>{
  const {ask,filed}=await twoGmail();
  let renewals=0;
  api.mockImplementation(async(url:string,init:RequestInit)=>{
    if(url.endsWith("/token")){
      if(String(init.body).includes("refresh-second"))renewals++;
      return Response.json({access_token:"new-second",expires_in:3600});
    }
    const auth=new Headers(init.headers).get("authorization");
    if(auth==="Bearer second")return new Response(null,{status:401});
    return gmailResult(url,auth==="Bearer google");
  });
  expect(await ask()).toMatch(/Moved.*Receipts/);
  expect(filed()).toMatchObject([{message:{id:"latest"}}]);
  expect(await ask()).toMatch(/already in Receipts/);
  expect(renewals).toBe(1);
});
test("a blocked second Gmail does not file the older email or leak account data, and retry searches both", async()=>{
  const {ask,filed}=await twoGmail();
  let blocked=true;
  api.mockImplementation(async(url:string,init:RequestInit)=>{
    const first=new Headers(init.headers).get("authorization")==="Bearer google";
    if(!first && blocked)return Response.json({error:{message:"private"}},{status:403});
    return gmailResult(url,first);
  });
  const result=await ask();
  expect(result).toMatch(/Gmail account 2.*denied.*No email moved/);
  expect(result).not.toMatch(/private|@/);
  expect(filed()).toEqual([]);
  blocked=false;
  expect(await ask("Try again")).toMatch(/Moved.*Receipts/);
  expect(filed()).toMatchObject([{message:{id:"latest"}}]);
});
test("a missing Gmail header cannot silently select an older payslip", async()=>{
  const {ask,filed}=await twoGmail();
  let checks=0;
  api.mockImplementation(async(url:string,init:RequestInit)=>{
    const first=new Headers(init.headers).get("authorization")==="Bearer google";
    if(!first && url.includes("/messages/latest?"))return new Response(null,{status:404});
    if(!first && url.includes("/messages?"))checks++;
    return gmailResult(url,first);
  });
  expect(await ask()).toMatch(/Gmail account 2.*404.*No email moved/);
  expect(checks).toBe(2);
  expect(filed()).toEqual([]);
});

test("Sort all follows Gmail pagination, scopes equal IDs and rejects stale continuations",async()=>{
  const {db,send,replies}=await mailFixture(false,true);
  const state={folders:[{id:"r",name:"Receipts",description:"Paid invoices"}],filed:[]};
  db.prepare("INSERT INTO items VALUES (?,?)").run("mail",JSON.stringify(state));
  let batches=0;
  api.mockImplementation(async(url:string,init:RequestInit)=>{
    const second=new Headers(init.headers).get("authorization")==="Bearer second";
    if(url.endsWith("/chat/completions")){
      const body=JSON.parse(String(init.body));
      expect(body.provider).toEqual({data_collection:"deny",zdr:true});
      const {folders,messages}=JSON.parse(body.messages[1].content);
      expect(folders[0].description).toBe("Paid invoices");
      expect(Object.keys(messages[0])).toEqual(["index","from","subject","preview"]);
      batches++;
      const output=messages.map((m:any)=>m.subject==="Gig"?[m.index,0,"Music"]:[m.index,1]);
      return Response.json({choices:[{message:{content:JSON.stringify(output.reverse())}}]});
    }
    if(url.includes("messages?")){
      const params=new URL(url).searchParams;
      expect(params.get("labelIds")).toBe("INBOX");
      if(params.has("pageToken")){
        expect(params.get("pageToken")).toBe("older-second");
        return Response.json({messages:[{id:"older"}]});
      }
      return Response.json({messages:[{id:"same"}],...(second?{nextPageToken:"older-second"}:{})});
    }
    expect(url).toContain("format=metadata");
    const older=url.includes("/older?");
    return Response.json({id:older?"older":"same",labelIds:older?["CATEGORY_PROMOTIONS"]:["IMPORTANT"],
      payload:{headers:[{name:"Subject",value:second&&!older?"Gig":"Paid invoice"}]}});
  });
  const call=async(action:object)=>{
    await send({type:"personal.request",workspaceId:"default",requestId:"batch",action});
    return replies.at(-1);
  };
  const first=(await call({kind:"sortAll"})).data;
  expect(first.sort).toMatchObject({moved:1,suggested:1,failures:[]});
  expect(first.state.suggestions[0].account).not.toBe(first.state.filed[0].message.account);
  const continuation=first.sort.continuation;
  expect(continuation).toBeTruthy();
  expect((await call({kind:"sortAll",continuation:"forged"})).error).toContain("changed");
  const last=(await call({kind:"sortAll",continuation})).data;
  expect(last.sort.continuation).toBeUndefined();
  expect(last.state.filed.map((x:any)=>x.message.id)).toEqual(["same","older"]);
  expect(last.state.suggestions).toEqual([{account:first.accounts[1].id,id:"same",name:"Music"}]);
  expect((await call({kind:"sortAll",continuation})).error).toContain("changed");
  expect((await call({kind:"sortAll",account:first.accounts[0].id})).data.sort.moved).toBe(0);
  expect(batches).toBe(2);
  expect((await call({kind:"folder",name:"Music",description:"Concerts"})).data.state.suggestions).toBeUndefined();
});

test("startup uses twenty Gmail IDs per account, skips filed headers and preserves normal page sizes",async()=>{
  const {db,send,replies}=await mailFixture(false,true);
  const limits:number[]=[];
  let reads=0;
  api.mockImplementation(async(url:string)=>{
    if(url.includes("messages?")){
      limits.push(Number(new URL(url).searchParams.get("maxResults")));
      return Response.json({messages:[{id:"a"},{id:"b"}],nextPageToken:"next"});
    }
    reads++;
    const id=url.split("/messages/")[1]!.split("?")[0]!;
    return Response.json({id,payload:{headers:[{name:"Subject",value:"item "+id}]}});
  });
  const load=async(startup?:boolean)=>{
    await send({type:"personal.request",workspaceId:"default",requestId:"mail",action:{kind:"mail",box:"inbox",startup}});
    return replies.at(-1).data;
  };
  const initial=await load();
  expect(limits).toEqual([15,15]);
  const message=initial.mail[0];
  db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run("mail",JSON.stringify({
    folders:[{id:"travel",name:"Travel",description:""}],filed:[{folder:"travel",message}]
  }));
  reads=0;
  const startup=await load(true);
  expect(limits).toEqual([15,15,20,20]);
  expect(reads).toBe(3);
  expect(startup.mail).toHaveLength(3);
  expect(startup.mail.filter((m:any)=>m.id===message.id)).toHaveLength(1);
  expect(Object.keys(startup.cursors)).toHaveLength(2);
});

const droidRoute = callback + "droid/";
const droidForm = { key: "not-a-real-factory-key", computer: "cloud", test: "yes" };
const computers = () => Response.json({ computers: [
  { id: "laptop", name: "Home", providerType: "byom", status: "active" },
  { id: "cloud", name: "Zenith", providerType: "e2b", status: "active", extra: "private" }
] });
const accepted = () => Response.json({ computerId: "cloud", sessionId: "s1", messageId: "turn1" }, {status:202});
const transcript = (text: string) => Response.json({ messages: [
  { role: "user", id: "turn1" }, { role: "assistant", content: [{type:"text", text}] }
] });

// Receipts from pre-v23 installations. New setup never executes a turn.
async function seedTest(spaces:ReturnType<typeof setup>["spaces"]) {
  const attempt="prior-id";
  spaces.get("owner")!.db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run("droidTest",JSON.stringify({
    began:Date.now(),name:"Zenith",attempt,keyHash:await hash(droidForm.key),
    turn:{sessionId:"s1",computerId:"cloud",messageId:"turn1"}
  }));
  return attempt;
}
const linkForm={key:droidForm.key,computer:"cloud",save:"yes"};

test("Droid discovery is private and cannot provision a computer or target the laptop", async () => {
  const { call, owner } = setup();
  const session = await owner();
  expect((await call(droidRoute + "computers", "", droidForm)).ok).toBe(false);
  expect((await call(droidRoute + "connect", session, droidForm, "https://other.test")).status).toBe(403);
  expect((await call(droidRoute + "connect", session, { ...droidForm, test:"" })).ok).toBe(false);
  expect(api).not.toHaveBeenCalled();
  api.mockImplementation(async () => computers());
  expect(await (await call(droidRoute + "computers", session, droidForm)).json())
    .toEqual({ computers:[{id:"cloud",name:"Zenith"}] });
  expect((await call(droidRoute + "link", session, { ...linkForm, computer:"laptop" })).ok).toBe(false);
  expect(api.mock.calls.every(([url, init]) => url.endsWith("/computers") && init.method === "GET")).toBe(true);
});

test("Droid verifies a stored reply, encrypts only for the current workspace, switches model and locks on revocation", async () => {
  vi.useFakeTimers();
  try {
    const { call, owner, spaces, env, login } = setup();
    const session = await owner();
    await call(settings,session);
    await seedTest(spaces);
    api.mockResolvedValueOnce(computers()).mockResolvedValueOnce(synced()).mockResolvedValueOnce(transcript("ZENITH_OK"));
    expect((await call(droidRoute+"link",session,linkForm)).ok).toBe(true);
    expect(api.mock.calls.every(([,init])=>init.method==="GET")).toBe(true);
    const status = await (await call(settings, session)).json() as any;
    expect(status.droid).toEqual({name:"Zenith · cloud",mail:false});
    const { db, space } = spaces.get("owner")!;
    const row = db.prepare("SELECT value FROM items WHERE key='droid'").get()!;
    expect(String(row.value)).not.toContain(droidForm.key);
    const { encrypted } = JSON.parse(String(row.value));
    expect(await unseal(env,"owner","droid",encrypted)).toEqual({key:droidForm.key,computerId:"cloud"});
    await expect(unseal(env,"another","droid",encrypted)).rejects.toThrow();
    await call(callback+"invite", session, {email});
    const member = cookie(await login());
    expect(await (await call(settings, member)).json()).not.toHaveProperty("droid");
    const replies:any[] = [];
    let attachment:any = {scope:"owner", browser:"owner-browser", expires:Date.now()+100000, chat:"new", droid:true};
    const ws:any = {
      deserializeAttachment:()=>({...attachment}), serializeAttachment:(value:any)=>{attachment=value},
      send:(message:string)=>{expect(message).not.toContain(droidForm.key);replies.push(JSON.parse(message))}
    };
    const send = (type:string, body:object) => space.webSocketMessage(ws,JSON.stringify({type,...body}));
    await send("session.update",{settings:{chatProvider:"droid",droidModelId:"gpt-6.2-sol"}});
    expect(replies.at(-1).capabilities.chatProviders.droid).toBe(true);
    expect(replies.at(-1).settings.droidModelId).toBe("gpt-6.2-sol");
    api.mockClear();
    api.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(Response.json({status:"idle"}))
      .mockResolvedValueOnce(transcript("Hello back"));
    const chat = send("user.text",{text:"Hello",requestId:"chat"});
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    expect(JSON.parse(api.mock.calls[0]![1].body)).toMatchObject({model:"gpt-6.2-sol",target:{kind:"computer",computerId:"cloud"}});
    await vi.advanceTimersByTimeAsync(2000);
    await chat;
    expect(replies.some(m=>m.delta==="Hello back")).toBe(true);
    expect(api).toHaveBeenCalledTimes(3);
    await call(droidRoute+"mail",session,{allow:"yes"});
    await send("session.start",{});
    expect(replies.at(-1).capabilities.droidMail).toBe(true);
    api.mockResolvedValueOnce(new Response("bad key",{status:401}));
    await send("user.text",{text:"Fail",requestId:"chat2"});
    expect(replies.filter(m=>m.type==="session.config").at(-1).capabilities.chatProviders.droid).toBe(false);
    await send("user.text",{text:"No fallback",requestId:"chat3"});
    expect(api).toHaveBeenCalledTimes(4);
    await call(droidRoute+"disconnect",session,{});
    expect(await (await call(settings,session)).json()).not.toHaveProperty("droid");
    expect(db.prepare("SELECT value FROM items WHERE key='droid'").get()).toBeUndefined();
  } finally { vi.useRealTimers(); }
});

test("Factory Pro without permission to read messages never unlocks or saves a key", async () => {
  const {call,owner,spaces}=setup();
  const session=await owner();
  await call(settings,session);
  await seedTest(spaces);
  api.mockResolvedValueOnce(computers()).mockResolvedValueOnce(synced()).mockResolvedValueOnce(new Response("private",{status:403}));
  expect(await (await call(droidRoute+"link",session,linkForm)).json()).toEqual({error:expect.stringContaining("session messages")});
  expect(await (await call(settings,session)).json()).not.toHaveProperty("droid");
});

test("owner Settings carries a stable Cloud Run command without an extra request or a private token", async () => {
  const { env, call, owner, login, spaces } = setup();
  env.GOOGLE_CLIENT_ID = "123456789012-test.apps.googleusercontent.com";
  const session = await owner();
  const response = await call(settings, session);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const payload = await response.json() as { runCommand: string };
  expect(payload.runCommand).toContain("bash setup.sh 123456789012 ");
  expect(await (await call(settings, session)).json()).toMatchObject({ runCommand: payload.runCommand });
  expect(api).not.toHaveBeenCalled();
  const { db } = spaces.get("owner")!;
  const row = db.prepare("SELECT value FROM items WHERE key='runPair'").get()!;
  const pair = await unseal<{ token: string }>(env, "owner", "cloud-run", JSON.parse(String(row.value)));
  expect(payload.runCommand).toContain(await hash(pair.token));
  expect(JSON.stringify(payload)).not.toContain(pair.token);
  await call(callback + "invite", session, { email });
  const guest = await (await call(settings, cookie(await login()))).json();
  expect(guest).not.toHaveProperty("runProject");
  expect(guest).not.toHaveProperty("runCommand");

  db.prepare("UPDATE items SET value=? WHERE key='runPair'").run(JSON.stringify("unreadable"));
  const degraded = await (await call(settings, session)).json();
  expect(degraded).toMatchObject({ runProject: "123456789012", router: "server" });
  expect(degraded).not.toHaveProperty("runCommand");
  expect(db.prepare("SELECT value FROM items WHERE key='runPair'").get()?.value).toBe(JSON.stringify("unreadable"));
});

test("Cloud Run checks the owner's pinned service before any Factory key and never calls Factory computers", async()=>{
  const {env,owner,call,spaces,login}=setup();
  env.GOOGLE_CLIENT_ID="123456789012-test.apps.googleusercontent.com";
  const session=await owner();
  await call(callback+"invite",session,{email});
  const member=cookie(await login());
  expect((await call(droidRoute+"setup-run",member,{})).status).toBe(401);
  const command=async()=> (await (await call(droidRoute+"setup-run",session,{})).json() as any).command;
  const cmd=await command();
  expect(cmd).toBe(await command());
  expect(cmd).toContain("bash setup.sh 123456789012 ");
  api.mockClear();
  const endpoint="https://zenith-inference-123456789012.us-central1.run.app";
  const connect=()=>call(droidRoute+"connect-run",session,{...droidForm,url:"https://other.invalid"});
  api.mockResolvedValueOnce(Response.redirect("https://other.invalid"));
  expect((await connect()).ok).toBe(false);
  expect(api).toHaveBeenCalledTimes(1);
  const [url,init]=api.mock.calls[0]!;
  expect(url).toBe(endpoint+"/ready");
  expect(init.body).toBeUndefined();
  expect(init.redirect).toBe("manual");
  const token=init.headers.Authorization.slice(7);
  expect(cmd).toContain(await hash(token));
  expect(cmd).not.toContain(token);
  const ready=()=>Response.json({service:"zenith-inference",version:1});
  api.mockResolvedValueOnce(ready()).mockResolvedValueOnce(Response.json({reply:"ZENITH_OK"}));
  expect((await connect()).ok).toBe(true);
  const state=async()=>await (await call(settings,session)).json() as any;
  const linked=await state();
  expect(linked.droid).toMatchObject({cloudRun:true,mail:false});
  expect(JSON.stringify(linked)).not.toContain(token);
  const {db,space}=spaces.get("owner")!;
  const saved=JSON.stringify(db.prepare("SELECT value FROM items").all());
  expect(saved).not.toContain(token);
  expect(saved).not.toContain(droidForm.key);
  const replies:any[]=[];
  const ws:any={deserializeAttachment:()=>({scope:"owner",expires:Date.now()+50000,chat:"c",droid:true,model:"gpt-6.2-sol"}),
    send:(s:string)=>replies.push(JSON.parse(s))};
  api.mockResolvedValueOnce(Response.json({reply:"Cloud response"}));
  await space.webSocketMessage(ws,JSON.stringify({type:"user.text",requestId:"x",text:"Hello"}));
  expect(replies.some(r=>r.delta==="Cloud response")).toBe(true);
  expect(JSON.parse(api.mock.calls.at(-1)![1].body).model).toBe("gpt-6.2-sol");
  api.mockResolvedValueOnce(ready()).mockResolvedValueOnce(Response.json({error:"factory_key"},{status:502}));
  expect((await connect()).ok).toBe(false);
  expect((await state()).droid).toEqual(linked.droid);
  expect(api.mock.calls.every(([url])=>url===endpoint+"/ready" || url===endpoint+"/reply")).toBe(true);
  await call(droidRoute+"disconnect",session,{});
  expect((await state()).droid).toBeUndefined();
});

test("Factory model choices persist, respect consent, route edits independently and isolate usage",async()=>{
  vi.useFakeTimers();
  try {
    const {spaces,env,call,owner,login}=setup();
    const session=await owner();
    const post=(action:string,params:Record<string,string>)=>call(droidRoute+action,session,params);
    const choices={agents:"gpt-6.2-sol",chat:"free",bulk:"glm-5.3",focus:"free",sort:"auto",edits:"claude-haiku-5-5",projects:"auto",resetDay:"22",allow:"yes"};
    expect((await post("preferences",choices)).ok).toBe(false);
    const {db,space}=spaces.get("owner")!;
    const put=(key:string,data:unknown)=>db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run(key,JSON.stringify(data));
    const encrypted=await seal(env,"owner","droid",{key:droidForm.key,computerId:"cloud"});
    put("droid",{encrypted,mail:false,name:"Test"});
    put("factoryScope","owner");
    for (const changes of [{allow:"no"},{agents:"invalid"},{chat:"invalid"},{resetDay:"0"}])
      expect((await post("preferences",{...choices,...changes})).status).toBe(400);
    expect((await post("preferences",choices)).ok).toBe(true);
    const config=await (await call(settings,session)).json() as any;
    expect(config.activitySettings).toMatchObject({resetDay:22,choices:{agents:"gpt-6.2-sol",bulk:"glm-5.3",focus:"free",edits:"claude-haiku-5-5"}});
    let attachment:any={id:"ws",scope:"owner",browser:"test",expires:Date.now()+300000,check:"ready",chat:"x",droid:false};
    const replies:any[]=[];
    const ws:any={deserializeAttachment:()=>({...attachment}),serializeAttachment:(s:object)=>attachment=s,send:(message:string)=>replies.push(JSON.parse(message))};
    const send=(type:string,fields:object={})=>space.webSocketMessage(ws,JSON.stringify({type,...fields}));
    await send("session.start");
    expect(replies.at(-1).capabilities.activityModels).toEqual({focus:"openrouter",bulk:"glm-5.3",sort:"openrouter",agents:"gpt-6.2-sol"});
    await send("session.update",{settings:{chatProvider:"droid",droidModelId:"gpt-6.2-sol"}});
    expect(replies.at(-1).capabilities.activityModels).toMatchObject({focus:"openrouter",bulk:"glm-5.3",sort:"gpt-6-luna"});
    await send("session.update",{settings:{chatProvider:"openrouter"}});
    api.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(Response.json({status:"idle"})).mockResolvedValueOnce(transcript("What time?"));
    const edit=send("user.text",{text:"Create a calendar event tomorrow",requestId:"r"});
    await vi.waitFor(()=>expect(api).toHaveBeenCalledTimes(1));
    expect(JSON.parse(api.mock.calls[0][1].body).model).toBe("claude-haiku-5-5");
    await vi.advanceTimersByTimeAsync(2000);
    await edit;
    const usage=await (await post("usage",{})).json() as any;
    expect(usage.activities.edits).toBeGreaterThan(0);
    expect(JSON.stringify(usage)).not.toContain(droidForm.key);
    api.mockResolvedValueOnce(Response.json({computers:[{id:"cloud",name:"Test",status:"active",providerType:"e2b",providerStatus:"paused"}]}));
    await space.alarm();
    expect((await (await post("usage",{})).json() as any).state).toBe("paused");
    expect(api.mock.calls.at(-1)[0]).toMatch(/computers$/);
    const at=Date.now();
    put("factoryMeter",{since:at,checked:at,state:"paused",days:{[Math.floor(at/86400000)]:{idle:35*3600000,activities:{}}},waiting:{}});
    expect((await post("preferences",{...choices,fallback:"yes",chat:"gpt-6-luna"})).ok).toBe(true);
    await send("session.update",{settings:{chatProvider:"droid"}});
    api.mockResolvedValueOnce(Response.json({choices:[{message:{content:"Hello"}}]})).mockResolvedValueOnce(Response.json({data:{label:"Free"}}));
    await send("user.text",{requestId:"two",text:"Hello"});
    expect(api.mock.calls[4][0]).toContain("openrouter.ai/api/v1/chat/completions");
    expect(replies.some(r=>r.delta==="Hello")).toBe(true);
    await call(callback+"invite",session,{email});
    const guest=cookie(await login());
    expect((await call(droidRoute+"usage",guest,{})).ok).toBe(false);
    expect((await call(droidRoute+"preferences",guest,choices)).ok).toBe(false);
    expect((await post("disconnect",{})).ok).toBe(true);
    expect(db.prepare("SELECT * FROM items WHERE key in ('factoryScope','activitySettings','factoryMeter')").all()).toEqual([]);
  } finally {vi.useRealTimers();}
});

test("old test receipts resume only by matching ID without new executions", async () => {
  const {call, owner, spaces} = setup();
  const session = await owner();
  await call(settings,session);
  const attempt = await seedTest(spaces);
  const row = spaces.get("owner")!.db.prepare("SELECT value FROM items WHERE key='droidTest'").get()!;
  expect(String(row.value)).not.toContain(droidForm.key);
  const poll = (value = attempt) => call(droidRoute+"poll",session,{...droidForm,attempt:value});
  expect((await poll("stale")).status).toBe(409);
  api.mockResolvedValueOnce(new Response("",{status:404})).mockResolvedValueOnce(Response.json({status:"running"}))
    .mockResolvedValueOnce(Response.json({status:"idle"})).mockResolvedValueOnce(Response.json({messages:[]}));
  for (const pending of ["starting","running","empty"])
    expect(await (await poll()).json()).toEqual({pending,attempt});
  expect(await (await call(settings,session)).json()).not.toHaveProperty("droid");
  api.mockResolvedValueOnce(Response.json({status:"idle"})).mockResolvedValueOnce(transcript("ZENITH_OK"));
  expect(await (await poll()).json()).toEqual({ok:true});
  expect((await poll()).status).toBe(409);
  expect(api.mock.calls.filter(([,opts])=>opts.method==="POST")).toHaveLength(0);
  expect(await (await call(settings,session)).json()).toHaveProperty("droid.name","Zenith");
});

test("Check last test requires the exact test on the selected computer and never starts a turn", async () => {
  const {call,owner} = setup();
  const session = await owner();
  const recover = () => call(droidRoute+"recover",session,droidForm);
  const prepare = (computerId:string, prompt:string) => {
    api.mockResolvedValueOnce(computers()).mockResolvedValueOnce(Response.json({sessions:[{sessionId:"existing",computerId}]}));
    if(computerId==="cloud") api.mockResolvedValueOnce(Response.json({status:"idle"}))
      .mockResolvedValueOnce(Response.json({messages:[
        {role:"user",id:"prior",content:[{type:"text",text:prompt}]},
        {role:"assistant",content:[{type:"text",text:"ZENITH_OK"}]}
      ]}));
  };
  prepare("other","private");
  expect((await recover()).ok).toBe(false);
  prepare("cloud","private");
  const response = await recover();
  expect(response.ok).toBe(false);
  expect(await response.text()).not.toContain("private");
  expect(await (await call(settings,session)).json()).not.toHaveProperty("droid");
  prepare("cloud","Reply only with ZENITH_OK. Do not use tools.");
  expect(await (await recover()).json()).toEqual({ok:true});
  expect(api.mock.calls.every(([,opts])=>opts.method==="GET")).toBe(true);
  expect(await (await call(settings,session)).json()).toHaveProperty("droid.name","Zenith");
});

test("a disconnected workspace cannot finish a stale test", async () => {
  const {call, owner, spaces} = setup();
  const session = await owner();
  await call(settings,session);
  const attempt = await seedTest(spaces);
  await call(droidRoute+"disconnect",session,{});
  expect((await call(droidRoute+"poll",session,{...droidForm,attempt})).status).toBe(409);
  expect(api).toHaveBeenCalledTimes(0);
});

const pausedComputer = () => Response.json({computers:[
  { id:"cloud", name:"Zenith", providerType:"e2b", status:"active", providerStatus:"paused" }
]});
const synced = (computerId = "cloud") => Response.json({sessionId:"s1",computerId,status:"idle"});

test("a timed-out computer read uses the synced test and no second execution", async () => {
  const {call, owner, spaces} = setup();
  const session = await owner();
  await call(settings,session);
  const attempt = await seedTest(spaces);
  const info = await (await call(settings,session)).json();
  expect(info).toHaveProperty("droidPending","Zenith · cloud");
  expect(JSON.stringify(info)).not.toContain(attempt);
  api.mockRejectedValueOnce(new DOMException("unreachable","TimeoutError"))
    .mockResolvedValueOnce(synced()).mockResolvedValueOnce(Response.json({messages:[
      {role:"user",id:"turn1"}, {role:"assistant",content:[{type:"text",text:"ZENITH_OK"}]},
      {role:"assistant",content:[{type:"thinking",text:"private"}]}
    ]}));
  expect(await (await call(droidRoute+"poll",session,{...droidForm,attempt})).json()).toEqual({ok:true});
  expect(api.mock.calls.map(([url])=>url.split("/v0")[1])).toEqual([
    "/sessions/s1?computerId=cloud","/sessions/s1","/sessions/s1/messages?limit=100"
  ]);
  expect(await (await call(settings,session)).json()).not.toHaveProperty("droidPending");
});

test("a paused computer needs no wakeup, no live reads, and the exact accepted turn", async () => {
  const {call,owner,spaces} = setup();
  const session = await owner();
  const recover = () => call(droidRoute+"recover",session,{...droidForm,lookup:"yes"});
  await call(settings,session);
  await seedTest(spaces);
  api.mockResolvedValueOnce(pausedComputer()).mockResolvedValueOnce(synced())
    .mockResolvedValueOnce(Response.json({messages:[
      {role:"user",id:"different"},{role:"assistant",content:[{type:"text",text:"ZENITH_OK"}]}
    ]}));
  expect((await recover()).ok).toBe(false);
  api.mockResolvedValueOnce(pausedComputer()).mockResolvedValueOnce(synced()).mockResolvedValueOnce(transcript("ZENITH_OK"));
  expect((await recover()).ok).toBe(true);
  expect(api.mock.calls.filter(([,init])=>init.method!=="GET")).toHaveLength(0);
  expect(api.mock.calls.some(([url])=>url.includes("computerId="))).toBe(false);
});

test("lost execute receipt recovers by exact test search only on the requested computer", async () => {
  const {call,owner,spaces} = setup();
  const session = await owner();
  const recover = () => call(droidRoute+"recover",session,{...droidForm,lookup:"yes"});
  const hit = () => Response.json({sessions:[{sessionId:"s1"}]});
  api.mockResolvedValueOnce(pausedComputer()).mockResolvedValueOnce(hit()).mockResolvedValueOnce(synced("elsewhere"));
  expect((await recover()).ok).toBe(false);
  expect(api).toHaveBeenCalledTimes(3);
  api.mockResolvedValueOnce(computers()).mockResolvedValueOnce(new Response("",{status:504}))
    .mockResolvedValueOnce(hit()).mockResolvedValueOnce(synced()).mockResolvedValueOnce(Response.json({messages:[
      {role:"user",id:"u1",content:[{type:"text",text:"Reply only with ZENITH_OK. Do not use tools."}]},
      {role:"assistant",content:[{type:"text",text:"ZENITH_OK"}]}
    ]}));
  expect(await (await recover()).json()).toEqual({ok:true});
  expect(api.mock.calls.filter(([url])=>url.endsWith("/execute"))).toHaveLength(0);
  for (const [url,init] of api.mock.calls) {
    if (init.method==="GET") continue;
    expect(url).toMatch(/\/sessions\/search$/);
    expect(JSON.parse(init.body)).toEqual({query:"Reply only with ZENITH_OK. Do not use tools.",limit:1});
  }
});

test("session permission errors stop immediately, repeated message timeouts identify the stage", async () => {
  const {call,owner,spaces} = setup();
  const session = await owner();
  await call(settings,session);
  await seedTest(spaces);
  const recover = () => call(droidRoute+"recover",session,droidForm);
  api.mockResolvedValueOnce(computers()).mockResolvedValueOnce(new Response("",{status:403}));
  expect(await (await recover()).text()).toContain("denied access");
  expect(api).toHaveBeenCalledTimes(2);
  api.mockResolvedValueOnce(computers()).mockResolvedValueOnce(synced()).mockResolvedValueOnce(new Response("",{status:504}))
    .mockResolvedValueOnce(synced()).mockResolvedValueOnce(new Response("",{status:504}));
  expect(await (await recover()).text()).toContain("session messages");
  expect(await (await call(settings,session)).json()).not.toHaveProperty("droid");
  expect(api.mock.calls.filter(([,init])=>init.method!=="GET")).toHaveLength(0);
});

test("cached clients cannot launch paid setup or wake a computer",async()=>{
  const {call,owner}=setup();
  const session=await owner();
  for(const action of ["begin","connect"])
    expect((await call(droidRoute+action,session,{...droidForm,allowWake:"yes"})).status).toBe(409);
  expect((await call(droidRoute+"link",session,droidForm)).ok).toBe(false);
  expect(api).not.toHaveBeenCalled();
});

test("linking a paused computer with a missing reply stays on Free and rechecks only the exact saved turn",async()=>{
  const {call,owner,spaces}=setup();
  const session=await owner();
  await call(settings,session);
  await seedTest(spaces);
  api.mockResolvedValueOnce(pausedComputer()).mockResolvedValueOnce(synced())
    .mockResolvedValueOnce(Response.json({messages:[{role:"user",id:"turn1"}]}));
  expect((await call(droidRoute+"link",session,linkForm)).ok).toBe(true);
  const info=await (await call(settings,session)).json() as any;
  expect(info.droid).toMatchObject({name:"Zenith · cloud",unverified:expect.stringContaining("without a matching"),canCheck:true,mail:false});
  expect(JSON.stringify(info)).not.toContain("turn1");
  const choice=spaces.get("owner")!.db.prepare("SELECT value FROM items WHERE key='droidChoice'").get()!;
  expect(JSON.parse(String(choice.value))).toMatchObject({active:false});
  const saved=()=>call(droidRoute+"saved",session,{});
  api.mockResolvedValueOnce(synced("other"));
  expect((await saved()).ok).toBe(false);
  api.mockResolvedValueOnce(synced()).mockResolvedValueOnce(Response.json({messages:[
    {role:"assistant",seq:3,content:[{type:"text",text:"ZENITH_OK"}]},
    {role:"user",seq:2,id:"turn1"}
  ]}));
  expect(await (await saved()).json()).toEqual({ok:true});
  expect((await (await call(settings,session)).json() as any).droid.unverified).toBeUndefined();
  expect((await saved()).ok).toBe(false);
  expect(api.mock.calls.every(([url,init])=>init.method==="GET" && !url.includes("computerId="))).toBe(true);
});

test("fresh links reject denied session access and never use another machine's receipt",async()=>{
  const {call,owner,spaces}=setup();
  const session=await owner();
  await call(settings,session);
  await seedTest(spaces);
  const other=()=>Response.json({computers:[{id:"second",name:"Zenith",providerType:"e2b",providerStatus:"paused"}]});
  const link=()=>call(droidRoute+"link",session,{...linkForm,computer:"second"});
  api.mockResolvedValueOnce(other()).mockResolvedValueOnce(new Response(null,{status:403}));
  expect((await link()).ok).toBe(false);
  expect(await (await call(settings,session)).json()).not.toHaveProperty("droid");
  api.mockResolvedValueOnce(other()).mockResolvedValueOnce(Response.json({sessions:[]}));
  expect((await link()).ok).toBe(true);
  expect(await (await call(settings,session)).json()).toMatchObject({droid:{name:"Zenith · second",unverified:expect.stringContaining("No recent test")}});
  expect(api.mock.calls.every(([url,init])=>init.method==="GET" && (url.endsWith("/computers")||url.includes("/sessions?sessionIds=")))).toBe(true);
});

test("missing chat reply blocks repeat spending and can be read from Settings without another execution",async()=>{
  vi.useFakeTimers();
  try {
    const {call,owner,spaces}=setup();
    const session=await owner();
    api.mockResolvedValueOnce(pausedComputer()).mockResolvedValueOnce(Response.json({sessions:[]}));
    expect((await call(droidRoute+"link",session,linkForm)).ok).toBe(true);
    const {space}=spaces.get("owner")!;
    let attachment:any={scope:"owner",browser:"owner",expires:Date.now()+400000,chat:"new",droid:true};
    const replies:any[]=[];
    const ws:any={deserializeAttachment:()=>({...attachment}),serializeAttachment:(s:any)=>attachment=s,
      send:(message:string)=>replies.push(JSON.parse(message))};
    const chat=(requestId:string)=>space.webSocketMessage(ws,JSON.stringify({type:"user.text",requestId,text:"Hello"}));
    api.mockClear();
    api.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(synced())
      .mockResolvedValueOnce(new Response("",{status:504})).mockResolvedValueOnce(new Response("",{status:504}));
    const sent=chat("one");
    await vi.waitFor(()=>expect(api).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(2000);
    await sent;
    await chat("two");
    expect(JSON.stringify(replies)).toContain("Check saved reply");
    expect(api).toHaveBeenCalledTimes(4);
    api.mockResolvedValueOnce(synced()).mockResolvedValueOnce(transcript("This is the delayed reply"));
    expect(await (await call(droidRoute+"saved",session,{})).json()).toEqual({ok:true,reply:"This is the delayed reply"});
    expect(api.mock.calls.filter(([url])=>url.endsWith("/execute"))).toHaveLength(1);
  } finally {vi.useRealTimers();}
});

test("an unavailable historical transcript does not turn linking into another test",async()=>{
  const {call,owner,spaces}=setup();
  const session=await owner();
  await call(settings,session);
  await seedTest(spaces);
  api.mockResolvedValueOnce(pausedComputer()).mockResolvedValueOnce(new Response(null,{status:504}))
    .mockResolvedValueOnce(Response.json({sessions:[]}));
  expect((await call(droidRoute+"link",session,linkForm)).ok).toBe(true);
  expect(await (await call(settings,session)).json()).toMatchObject({
    droid:{canCheck:true,unverified:expect.stringContaining("timed out")}
  });
  expect(api.mock.calls.every(([url,init])=>init.method==="GET" && !url.includes("computerId="))).toBe(true);
});

const aiChoices={chat:"factory-auto",agents:"auto",projects:"auto",edits:"auto",focus:"free",sort:"free",
  bulk:"free",resetDay:"1",backup_chat:"gpt-6-luna"};
async function aiFixture(changes:Record<string,string>={}) {
  const {call,owner,spaces,env,personal}=setup();
  const session=await owner();
  const post=(action:string,body:Record<string,string>={})=>call(droidRoute+action,session,body);
  await call(settings,session);
  await seedTest(spaces);
  api.mockResolvedValueOnce(pausedComputer()).mockResolvedValueOnce(synced()).mockResolvedValueOnce(transcript("ZENITH_OK"));
  expect((await post("link",linkForm)).ok).toBe(true);
  const prefs={...aiChoices,...changes};
  expect((await post("preferences",prefs)).ok).toBe(true);
  const {space,db}=spaces.get("owner")!;
  let attachment:any={scope:"owner",browser:"owner",expires:Date.now()+400000,chat:"new",droid:prefs.chat!=="free",model:prefs.chat,check:"ready"};
  const replies:any[]=[];
  const ws:any={deserializeAttachment:()=>({...attachment}),serializeAttachment:(s:object)=>attachment=s,
    send:(message:string)=>replies.push(JSON.parse(message))};
  const chat=()=>space.webSocketMessage(ws,JSON.stringify({type:"user.text",requestId:"one",text:"Hello"}));
  const start=()=>space.webSocketMessage(ws,JSON.stringify({type:"session.start"}));
  api.mockClear();
  return {post,chat,replies,start,db,call,env,personal};
}

test("Factory Router sends auto and no effort, then uses a single configured backup on explicit refusal",async()=>{
  vi.useFakeTimers();
  try {
    const {chat,post,replies,db}=await aiFixture();
    api.mockResolvedValueOnce(Response.json({code:"model_unavailable"},{status:400}))
      .mockResolvedValueOnce(accepted()).mockResolvedValueOnce(synced()).mockResolvedValueOnce(transcript("From backup"));
    const result=chat();
    await vi.waitFor(()=>expect(api).toHaveBeenCalledTimes(2));
    expect(JSON.parse(api.mock.calls[0][1].body)).toMatchObject({model:"auto",target:{computerId:"cloud"}});
    expect(JSON.parse(api.mock.calls[0][1].body)).not.toHaveProperty("reasoningEffort");
    expect(JSON.parse(api.mock.calls[1][1].body).model).toBe("gpt-6-luna");
    await vi.advanceTimersByTimeAsync(2000);
    await result;
    expect(replies.some(r=>r.delta==="From backup")).toBe(true);
    expect(JSON.parse(String(db.prepare("SELECT messages FROM chats").get()!.messages)).at(-1).model).toBe("gpt-6-luna");
    api.mockResolvedValueOnce(new Response(null,{status:403}));
    expect(await (await post("ai-usage",{period:"30"})).json()).toMatchObject({
      requests:[{activity:"chat",model:"gpt-6-luna",count:1,backup:1}]});
    expect(api.mock.calls.filter(([,options])=>options.method==="POST")).toHaveLength(2);
  } finally {vi.useRealTimers();}
});

test("mail backups require consent, reject invalid choices and respect the computer budget",async()=>{
  const {post,start,replies,db}=await aiFixture();
  for (const change of [{backup_focus:"factory-auto"},{backup_sort:"unknown",allow:"yes"},
        {backup_chat:"factory-auto"},{backup_bulk:"auto",allow:"yes"}])
    expect((await post("preferences",{...aiChoices,...change})).status).toBe(400);
  expect((await post("preferences",{...aiChoices,backup_sort:"factory-auto",allow:"yes",fallback:"yes"})).ok).toBe(true);
  await start();
  expect(replies.at(-1).capabilities.activityFallbacks.sort).toBe("factory-auto");
  const at=Date.now();
  db.prepare("INSERT OR REPLACE INTO items VALUES (?,?)").run("factoryMeter",JSON.stringify({
    since:at,checked:at,state:"paused",days:{[Math.floor(at/86400000)]:{idle:35*3600000,activities:{}}},waiting:{}}));
  await start();
  expect(replies.at(-1).capabilities.activityFallbacks.sort).toBe("");
  expect(api).not.toHaveBeenCalled();
});

test("a pre-acceptance Factory rate limit can fall back to OpenRouter, never chain",async()=>{
  const {post,chat,replies}=await aiFixture({backup_chat:"free"});
  api.mockResolvedValueOnce(new Response(null,{status:429})).mockResolvedValueOnce(Response.json({
    choices:[{message:{content:"Free reply"}}]})).mockResolvedValueOnce(Response.json({data:{label:"Free"}}));
  await chat();
  expect(replies.some(r=>r.delta==="Free reply")).toBe(true);
  expect(api.mock.calls[1][0]).toContain("openrouter.ai/api/v1/chat/completions");
  expect(api.mock.calls.filter(([,options])=>options.method==="POST")).toHaveLength(2);
  api.mockResolvedValueOnce(new Response(null,{status:403}));
  expect(await (await post("ai-usage")).json()).toMatchObject({requests:[{activity:"chat",model:"openrouter",count:1,backup:1}]});
});

test("when OpenRouter and its configured backup both decline, make only two attempts",async()=>{
  const {chat}=await aiFixture({chat:"free",backup_chat:"factory-auto"});
  api.mockResolvedValueOnce(new Response(null,{status:429})).mockResolvedValueOnce(new Response(null,{status:429}));
  await chat();
  expect(api).toHaveBeenCalledTimes(2);
  expect(JSON.parse(api.mock.calls[1][1].body).model).toBe("auto");
});

test.each([401,403,408,500,504])("no backup after ambiguous errors or credentials rejection (%i)",async status=>{
  const {chat}=await aiFixture();
  api.mockResolvedValueOnce(new Response(null,{status}));
  await chat();
  expect(api).toHaveBeenCalledTimes(1);
});

test("after acceptance a failed read still counts once and cannot start the backup",async()=>{
  vi.useFakeTimers();
  try{
    const {chat,post}=await aiFixture();
    api.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(new Response(null,{status:429}));
    const run=chat();
    await vi.waitFor(()=>expect(api).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(2000);
    await run;
    expect(api.mock.calls.filter(([,options])=>options.method==="POST")).toHaveLength(1);
    api.mockResolvedValueOnce(new Response(null,{status:403}));
    expect(await (await post("ai-usage")).json()).toMatchObject({requests:[{activity:"chat",model:"factory-auto",count:1,backup:0}]});
  }finally{vi.useRealTimers();}
});

test("monthly credits use only synced metadata, deduplicate pages and flag hidden totals",async()=>{
  const {post,call}=await aiFixture();
  expect((await call(droidRoute+"ai-usage","",{})).ok).toBe(false);
  const createdAt=Date.now();
  const first={sessionId:"secret-session",createdAt,factoryCredits:1.25,title:"personal"};
  api.mockResolvedValueOnce(Response.json({sessions:[first,{...first,sessionId:"sub",parent_session_id:"secret-session"}],
    pagination:{hasMore:true,nextCursor:"next"}}))
    .mockResolvedValueOnce(Response.json({sessions:[],pagination:{hasMore:true,nextCursor:"end"}}))
    .mockResolvedValueOnce(Response.json({sessions:[first,{...first,sessionId:"old",createdAt:1},
      {...first,sessionId:"other",factoryCredits:0.25},{sessionId:"pending",createdAt}],pagination:{hasMore:false}}));
  const response=await post("ai-usage");
  expect(response.headers.get("cache-control")).toContain("no-store");
  const report=await response.json();
  expect(report).toMatchObject({requests:[],factory:{credits:1.5,reported:2,sessions:3,older:1,partial:true}});
  expect(JSON.stringify(report)).not.toMatch(/personal|secret-session|not-a-real-factory-key/);
  expect(api).toHaveBeenCalledTimes(3);
  for (const [url,init] of api.mock.calls) {
    expect(init.method).toBe("GET");
    expect(new URL(url).pathname).toBe("/api/v0/sessions");
    expect(url).not.toContain("computerId");
  }
  api.mockResolvedValueOnce(Response.json({sessions:[{sessionId:"hidden",createdAt}],pagination:{hasMore:false}}));
  expect(await (await post("ai-usage")).json()).toMatchObject({factory:{credits:null,partial:true}});
});

test("read live plan limits separately without waking the computer or returning billing details",async()=>{
  const {post,call}=await aiFixture();
  expect((await call(droidRoute+"limits","",{})).ok).toBe(false);
  const end=Date.now()+3600000;
  const used={usedPercent:73,windowEnd:new Date(end).toISOString(),secondsRemaining:3600};
  const zero={usedPercent:0,windowEnd:null,secondsRemaining:null};
  api.mockResolvedValueOnce(Response.json({hasActiveSubscription:true,usesTokenRateLimitsBilling:true,
    overagePreference:"private",limits:{
      standard:{fiveHour:used,weekly:zero,monthly:{...used,usedPercent:100}},
      core:{fiveHour:{...zero,unlimited:true},weekly:{...used,usedPercent:101},monthly:{...used,windowEnd:"bad"}}
    }}));
  const response=await post("limits");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({checked:expect.any(Number),
    standard:{fiveHour:{usedPercent:73,reset:end,unlimited:false},weekly:{usedPercent:0,reset:null,unlimited:false},
      monthly:{usedPercent:100,reset:end,unlimited:false}},
    core:{fiveHour:{usedPercent:0,reset:null,unlimited:true},weekly:null,monthly:null}});
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith("https://api.factory.ai/api/billing/limits",expect.objectContaining({
    method:"GET",redirect:"manual",headers:{Authorization:"Bearer "+droidForm.key}
  }));
  api.mockResolvedValueOnce(Response.json({usesTokenRateLimitsBilling:false}))
    .mockResolvedValueOnce(new Response("private",{status:403}));
  for(let i=0;i<2;i++)expect(await (await post("limits")).json()).toEqual({unavailable:true});
  expect((await post("preferences",aiChoices)).ok).toBe(true);
});

test.each(["primary","fallback"])("inbox cannot wake a Droid %s, even with AI focus enabled",async role=>{
  const {db,env,personal,post}=await aiFixture(role==="primary" ? {focus:"gpt-6-luna",allow:"yes"} :
    {backup_focus:"gpt-6-luna",allow:"yes"});
  db.prepare("INSERT INTO items VALUES (?,?)").run("mailAccounts",JSON.stringify([{
    provider:"google",slot:"a",encrypted:await seal(env,"owner","a",{
      email,access:"a",refresh:"offline",expires:Date.now()+3600000
    })}]));
  api.mockImplementation(async (url:string)=>{
    if(url.includes("/sessions/s1/messages?"))return transcript("[0]");
    if(url.includes("/sessions/s1?"))return synced();
    if(url.includes("messages?"))return Response.json({messages:[{id:"abc"}]});
    if(url.includes("/messages/abc"))return Response.json({id:"abc",labelIds:["IMPORTANT"],
      payload:{headers:[{name:"From",value:"Pat <private@example.net>"},{name:"Subject",value:"A new message"}]}});
    if(url.endsWith("/execute"))return accepted();
    throw Error("unexpected request");
  });
  const inbox={kind:"mail",box:"inbox"};
  const account=(await personal("owner",inbox)).data.accounts[0].id;
  await personal("owner",{kind:"focus",account,enabled:true});
  for(const args of [{startup:true},{},{previews:true}])
    expect((await personal("owner",{...inbox,...args})).data.mail).toHaveLength(1);
  expect(api.mock.calls.every(([url])=>url.includes("googleapis.com"))).toBe(true);
  expect(db.prepare("SELECT value FROM items WHERE key='focusQuota'").get()).toBeUndefined();
  if(role==="fallback")await post("preferences",{...aiChoices,focus:"gpt-6-luna",allow:"yes"});
  const review=await personal("owner",{...inbox,focusNow:true});
  expect(review.data.focusUpdate).toMatchObject([{id:"abc",focused:false}]);
  expect((await personal("owner",{...inbox,focusNow:true})).data.notice).toContain("No new");
  expect(api.mock.calls.filter(([url])=>url.endsWith("/execute"))).toHaveLength(1);
});

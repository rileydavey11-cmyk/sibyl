import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test, vi } from "vitest";
import { parseServerMessage } from "../../packages/protocol/src/index";
import worker, { Workspace } from "./worker";
const url = "https://zenith.example";
const password = "test-private-workspace-not-real";
const key = "sk-or-"+"a".repeat(24);
const mock = vi.fn();
afterEach(()=>{ vi.unstubAllGlobals(); mock.mockReset(); });

async function login(pass = password, origin = url) {
  const body = new URLSearchParams({password:pass}).toString();
  return worker.fetch(new Request(url+"/unlock",{method:"POST",headers:{
    Origin:origin,"Content-Type":"application/x-www-form-urlencoded","Content-Length":String(body.length)
  }, body}),{ZENITH_PASSWORD:password});
}
test("sign-in preserves same-origin form submissions and rejects opaque origins",async()=>{
  const form = await worker.fetch(new Request(url),{ZENITH_PASSWORD:password});
  expect(form.headers.get("Referrer-Policy")).toBe("same-origin");
  expect(await form.text()).toContain('action="/unlock"');
  expect((await login(password,"null")).status).toBe(403);
  expect((await login()).status).toBe(303);
});
test("the public site cannot claim the account, access data, or use either backend",async()=>{
  vi.stubGlobal("fetch",mock);
  const entry=await worker.fetch(new Request(url),{OPENROUTER_API_KEY:key});
  expect(await entry.text()).toContain("private");
  expect((await login("bad")).status).toBe(401);
  expect((await login(password,"https://other.test")).status).toBe(403);
  expect((await worker.fetch(new Request(url+"/gateway/api/auth/me"),{ZENITH_PASSWORD:password})).status).toBe(401);
  const res=await login();
  const cookie=res.headers.get("set-cookie")!;
  expect(cookie).toMatch(/Secure; HttpOnly; SameSite=Lax/);
  expect(cookie).not.toContain(password);
  const headers={cookie:cookie.split(";")[0]!};
  const request=new Request(url+"/gateway/api/auth/me",{headers});
  expect((await worker.fetch(request,{ZENITH_PASSWORD:password+"x"})).status).toBe(401);
  expect((await worker.fetch(request,{ZENITH_PASSWORD:password})).status).toBe(200);
  const env={ZENITH_PASSWORD:password,ASSETS:{fetch:async(r:Request)=>new Response(new URL(r.url).pathname)}};
  expect(await (await worker.fetch(new Request(url,{headers}),env)).text()).toBe("/index.html");
  expect(await (await worker.fetch(new Request(url+"/c/123",{headers}),env)).text()).toBe("/index.html");
  const rsc=await worker.fetch(new Request(url+"/daily",{headers:{...headers,RSC:"1"}}),env);
  expect(await rsc.text()).toBe("/daily.rsc");
  expect(rsc.headers.get("Content-Type")).toBe("text/x-component");
  expect((await worker.fetch(new Request(url+"/gateway/",{headers:{...headers,Upgrade:"websocket",Origin:"https://other.test"}}),env)).status).toBe(403);
  expect((await worker.fetch(new Request(url+"/models",{headers}),env)).status).toBe(401);
  expect(mock).not.toHaveBeenCalled();
});

function client(apiKey?:string) {
  const db=new DatabaseSync(":memory:");
  const ctx={storage:{sql:{exec:(sql:string,...params:(string|number)[])=> {
    const rows=db.prepare(sql).all(...params);
    return {toArray:()=>rows};
  }}},acceptWebSocket:()=>{}};
  const open=()=>new Workspace(ctx,{OPENROUTER_API_KEY:apiKey});
  let workspace=open();
  let session={id:"session",chat:"initial",expires:Date.now()+300000,available:false,droid:false};
  const replies:any[]=[];
  const ws={send:(raw:string)=>{
    const value=JSON.parse(raw);
    expect(raw).not.toContain(key);
    expect(parseServerMessage(value).success,raw.slice(0,150)).toBe(true);
    replies.push(value);
  },serializeAttachment:(s:typeof session)=>{session=structuredClone(s)},deserializeAttachment:()=>structuredClone(session)};
  return {
    replies,
    restart(){workspace=open()},
    async send(type:string, data:object={}) {
      replies.length=0;
      await workspace.webSocketMessage(ws as unknown as Parameters<Workspace["webSocketMessage"]>[0],JSON.stringify({type,workspaceId:"default",requestId:"req",...data}));
      return replies.at(-1);
    }
  };
}
test("the signed-in workspace restores events, deadlines and projects without any AI connection",async()=>{
  vi.stubGlobal("fetch",mock);
  const c=client();
  const personal=async(action:object)=>(await c.send("personal.request",{action})).data;
  await personal({kind:"event",title:"Meeting",note:"",start:12000,end:24000});
  const task=await personal({kind:"task",title:"Report",note:"",due:30000});
  await personal({kind:"completeTask",id:task.tasks[0].id,done:true});
  await c.send("projects.request",{action:{kind:"save",name:"Research",description:""}});
  c.restart();
  expect((await personal({kind:"agenda",start:10000,end:20000})).events[0].title).toBe("Meeting");
  expect((await personal({kind:"tasks"})).tasks[0].done).toBe(true);
  expect((await c.send("projects.request",{action:{kind:"list"}})).state.projects[0].name).toBe("Research");
  expect((await c.send("user.text",{text:"secret"})).reason).toBe("error");
  expect(mock).not.toHaveBeenCalled();
});
test("only verified OpenRouter Free sends messages, and saved chats survive a restart",async()=>{
  vi.stubGlobal("fetch",mock);
  const c=client(key);
  mock.mockResolvedValueOnce(new Response(null,{status:401}));
  await c.send("usage.request");
  expect((await c.send("user.text",{text:"private"})).reason).toBe("error");
  const usage=()=>Response.json({data:{limit:0,free_model_daily_requests:{remaining:4,limit:50}}});
  mock.mockResolvedValueOnce(usage());
  expect((await c.send("usage.request")).usage.freeRequests.remaining).toBe(4);
  expect(c.replies[0].capabilities.chatProviders).toEqual({openrouter:true,droid:false});
  await c.send("session.update",{settings:{chatProvider:"droid"}});
  expect((await c.send("user.text",{text:"hidden"})).reason).toBe("error");
  expect(mock).toHaveBeenCalledTimes(2);
  await c.send("session.update",{settings:{chatProvider:"openrouter",llmModel:"paid/model"}});
  mock.mockResolvedValueOnce(Response.json({choices:[{message:{content:"Hello back!"}}]})).mockResolvedValueOnce(usage());
  await c.send("user.text",{text:"Hello"});
  expect(c.replies[0].delta).toBe("Hello back!");
  expect(JSON.parse(mock.mock.calls[2]![1].body)).toEqual({model:"openrouter/free",messages:[{role:"user",content:"Hello"}],max_tokens:4096});
  c.restart();
  const id=(await c.send("conversations.request")).items[0].id;
  expect((await c.send("conversation.open",{conversationId:id})).messages).toHaveLength(2);
  await c.send("conversation.delete",{conversationId:id});
  expect((await c.send("conversations.request")).items).toEqual([]);
});

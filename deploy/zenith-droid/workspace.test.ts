import { visibleNavGroups } from "../../apps/web/lib/nav";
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
  for (const [link, page] of [["settings/models","settings"],["admin/users","settings"],["routines","daily"],["media","library"]]) {
    const legacy = await worker.fetch(new Request(url+"/"+link,{headers}),env);
    expect(await legacy.text()).toBe("/"+page+".html");
  }
  const setup = await worker.fetch(new Request(url+"/setup",{headers}),env);
  expect(setup.headers.get("location")).toBe("/");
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
  let session={id:"session",chat:"initial",expires:Date.now()+300000,check:"checking",droid:false};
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

test("OpenRouter diagnostics distinguish bad keys, throttling and network errors without leaking secrets",async()=>{
  vi.stubGlobal("fetch",mock);
  for (const [secret,expected] of [[undefined,"missing"],["short","format"]] as const) {
    const c=client(secret);
    await c.send("usage.request");
    expect(c.replies[0].capabilities.openRouterCheck).toBe(expected);
  }
  expect(mock).not.toHaveBeenCalled();
  const c=client(key);
  for (const [status,expected] of [[401,"rejected"],[429,"busy"],[302,"unreachable"],[200,"ready"]] as const) {
    mock.mockResolvedValueOnce(Response.json({data:{label:key}}, {status}));
    await c.send("usage.request");
    const parsed=parseServerMessage(c.replies[0]);
    expect(parsed.success && parsed.data.type==="session.config" && parsed.data.capabilities.openRouterCheck).toBe(expected);
    expect(c.replies[0].capabilities.chatProviders.openrouter).toBe(status===200);
  }
  mock.mockResolvedValueOnce(new Response(null,{status:307}));
  expect((await c.send("user.text",{text:"test"})).reason).toBe("error");
  expect(mock).toHaveBeenCalledTimes(5);
  for (const [,opts] of mock.mock.calls) expect(opts.redirect).toBe("manual");
  mock.mockRejectedValueOnce(new Error(key));
  await c.send("usage.request");
  expect(c.replies[0].capabilities.openRouterCheck).toBe("unreachable");
});

test("the signed-in owner's More menu includes Agents even without an API key",async()=>{
  const cookie=(await login()).headers.get("set-cookie")!.split(";")[0]!;
  const response=await worker.fetch(new Request(url+"/gateway/api/auth/me",{headers:{cookie}}),{ZENITH_PASSWORD:password});
  const {permissions}=await response.json();
  const entries=visibleNavGroups(permission=>permissions.default.includes(permission));
  expect(entries.map(item=>item.place)).toEqual(["chat","mail","calendar","daily","meetings","agents","library","settings"]);
});

test("private agent profiles and notes persist and only guide selected free chat turns",async()=>{
  vi.stubGlobal("fetch",mock);
  const c=client(key);
  const agent={
    name:"Editor",description:"Edit a report",instructions:"Use NZ English",
    avatar:{kind:"bot",seed:"a",palette:"sage",eyes:"dot",mouth:"smile",accessory:"none"},
    autonomy:"ask_first",learning:"ask_first",visibility:"private",access:{mode:"inherit"}
  };
  const list=await c.send("agent.save",{agent});
  expect(c.replies[0].type).toBe("agent.saved");
  const agentId=list.items[0].id;
  await c.send("agent.save",{agent:{...agent,id:agentId,name:"Proofreader"}});
  const note=await c.send("agent.memory.save",{agentId,text:"Prefer short sentences"});
  const itemId=note.items[0].id;
  await c.send("agent.memory.save",{agentId,itemId,text:"Use short paragraphs"});
  c.restart();
  expect((await c.send("agents.request")).items[0].name).toBe("Proofreader");
  expect((await c.send("agent.get",{agentId})).memory[0].text).toBe("Use short paragraphs");
  expect((await c.send("agent.select",{agentId})).selectedAgentId).toBe(agentId);
  expect(mock).not.toHaveBeenCalled();
  mock.mockImplementation(async (endpoint:string)=>endpoint.endsWith("/key") ? Response.json({data:{limit:null}}) :
    Response.json({choices:[{message:{content:"Edited"}}]}));
  await c.send("usage.request");
  await c.send("user.text",{text:"Help me"});
  expect(c.replies[0]).toMatchObject({type:"agent.turn",agentId});
  const payload=JSON.parse(mock.mock.calls[1]![1].body);
  expect(payload.model).toBe("openrouter/free");
  expect(payload.messages[0].role).toBe("system");
  expect(payload.messages[0].content).toContain("Use NZ English");
  expect(payload.messages[0].content).toContain("Use short paragraphs");
  await c.send("agent.select",{agentId:null});
  await c.send("user.text",{requestId:"second",text:"Normal chat"});
  expect(mock.mock.calls[3]![1].body).not.toContain("Use NZ English");
  expect((await c.send("agent.memory.delete",{agentId,itemId})).items).toEqual([]);
  await c.send("agent.select",{agentId});
  const after=await c.send("agent.delete",{agentId});
  expect(after.items).toEqual([]);
  expect(after.selectedAgentId).toBeUndefined();
  expect((await c.send("agent.get",{agentId})).type).toBe("error");
  expect((await c.send("conversations.request")).items.length).toBe(1);
});

test("a slow quota refresh neither locks the next turn nor overwrites newer usage", async () => {
  vi.stubGlobal("fetch", mock);
  const c = client(key);
  const quota = (remaining: number) => Response.json({data:{free_model_daily_requests:{remaining,limit:50}}});
  const reply = (content: string) => Response.json({choices:[{message:{content}}]});
  let finish!: (res: Response) => void;
  const slow = new Promise<Response>((resolve) => { finish = resolve; });
  mock.mockResolvedValueOnce(quota(50)).mockResolvedValueOnce(reply("First")).mockReturnValueOnce(slow)
    .mockResolvedValueOnce(reply("Second")).mockResolvedValueOnce(quota(48));
  await c.send("usage.request");
  const first = c.send("user.text",{requestId:"one",text:"Hi"});
  await vi.waitFor(() => expect(mock).toHaveBeenCalledTimes(3));
  await c.send("user.text",{requestId:"two",text:"Follow up"});
  finish(quota(49));
  await first;
  expect(c.replies[0].delta).toBe("Second");
  expect(c.replies.at(-1).usage.freeRequests.remaining).toBe(48);
  expect((await c.send("conversation.open",{conversationId:"initial"})).messages).toHaveLength(4);
});

test("Ask Me uses the device zone and applies only the reviewed single change, once",async()=>{
  vi.stubGlobal("fetch",mock);
  const c=client(key);
  const ready=()=>Response.json({data:{limit:0}});
  mock.mockResolvedValueOnce(ready());
  await c.send("usage.request");
  let sequence=0;
  async function ask(text:string,plan:object){
    mock.mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify(plan)}}]})).mockResolvedValueOnce(ready());
    await c.send("user.text",{text,timezone:"Pacific/Auckland",requestId:"edit"+(++sequence)});
    return c.replies.find(m=>m.type==="approval.request")?.approval;
  }
  const event={kind:"event",title:"Dentist",start:"2027-01-11T16:50",end:"2027-01-11T17:20"};
  const proposal=await ask("Add dentist to my calendar on Jan 11 at 4:50pm",event);
  expect(proposal.summary).toContain("16:50");
  const agenda=async()=> (await c.send("personal.request",{action:{kind:"agenda",start:Date.parse("2027-01-10"),end:Date.parse("2027-01-13")}})).data.events;
  expect(await agenda()).toEqual([]);
  c.restart();
  const decide=(id:string,decision="approve")=>c.send("approval.decision",{id,decision});
  expect((await decide(proposal.id)).status).toBe("approved");
  expect((await decide(proposal.id)).status).toBe("expired");
  expect(await agenda()).toMatchObject([{title:"Dentist",start:Date.parse("2027-01-11T03:50Z")}]);
  const move=await ask("Move my dentist appointment to 5pm",{kind:"event",match:"dentist",start:"2027-01-11T17:00"});
  expect(move.summary).toContain("17:30");
  await c.send("personal.request",{action:{kind:"event",...(await agenda())[0],title:"Changed"}});
  await decide(move.id);
  expect((await agenda())[0].title).toBe("Changed");
  const folder=await ask("Create a mail folder for bills",{kind:"folder",name:"Bills"});
  await decide(folder.id,"decline");
  const mail=async()=> (await c.send("personal.request",{action:{kind:"mail",box:"inbox"}})).data.state;
  expect((await mail()).folders).toEqual([]);
  const retry=await ask("Add a mail folder called Bills",{kind:"folder",name:"Bills"});
  await decide(retry.id);
  expect((await mail()).folders[0].name).toBe("Bills");
  expect(await ask("Change mail",{kind:"compose",operation:"send"})).toBeUndefined();
});

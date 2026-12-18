// Cloudflare runtime for one private workspace. Use the same protocol, client
// and project organiser as the Node gateway. No browser-provided owner IDs.
import { isAgentsClientMessage, type AgentsClientMessage, type AgentView, type AgentMemoryView,
  parseClientMessage, type ConversationMessageView, type ConversationSummary, type PersonalAction,
  type DailyTask, type AgendaEvent, type ProjectAction, type OpenRouterCheck, type ServerMessage } from "../../packages/protocol/src/index";
import { updateProjects, ProjectError } from "../../apps/gateway/src/projects";
import { PersonalError, runMailbox } from "../../apps/gateway/src/personal/mailbox";
import { Accounts } from "./accounts";
import type { SiteEnv } from "./site";

interface Socket extends WebSocket {
  serializeAttachment(value: Session): void;
  deserializeAttachment(): Session;
}
declare const WebSocketPair: new () => { 0: WebSocket; 1: Socket };
interface State {
  storage: {sql: {exec(sql: string, ...args: (string | number)[]): {toArray(): Record<string,unknown>[]}}};
  acceptWebSocket(ws: Socket): void;
  getWebSockets?(): Socket[];
}
type Session = { scope?:string; browser?:string; id: string; chat: string; expires: number; droid: boolean; agentId?: string; check?: OpenRouterCheck };
type Chat = ConversationSummary & { messages: ConversationMessageView[] };
const FREE = "openrouter/free";
const api = "https://openrouter.ai/api/v1";
const uuid = () => crypto.randomUUID();
const send = (ws: Socket, msg: ServerMessage) => ws.send(JSON.stringify(msg));
class Notice extends Error {}
const errorText = (e: unknown) => e instanceof PersonalError || e instanceof Notice || e instanceof ProjectError ? e.message : "Zenith couldn't complete that request. Please try again.";

export class Workspace {
  private sql: State["storage"]["sql"];
  private accounts:Accounts;
  private latestCheck = new WeakMap<Socket, symbol>();
  private runs = new Map<Socket, AbortController>();
  constructor(private ctx: State, private env: SiteEnv) {
    this.sql = ctx.storage.sql;
    this.accounts=new Accounts(env,{
      get:<T>(key:string)=>this.get<T>(key),put:(key,value)=>this.put(key,value),
      drop:key=>this.sql.exec("DELETE FROM items WHERE key=?",key),
      close:session=>{
        for(const ws of this.ctx.getWebSockets?.()??[]){
          if(session && ws.deserializeAttachment().browser!==session)continue;
          this.stop(ws);
          ws.close(4001,"Workspace changed");
        }
      }
    });
    this.sql.exec("CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, updatedAt INTEGER NOT NULL, messages TEXT NOT NULL)");
  }

  private get<T>(key: string): T | undefined {
    const row = this.sql.exec("SELECT value FROM items WHERE key=?", key).toArray()[0];
    return row ? JSON.parse(String(row.value)) : undefined;
  }
  private put(key: string, value: unknown) {
    this.sql.exec("INSERT OR REPLACE INTO items VALUES (?,?)",key,JSON.stringify(value));
  }
  private list(): ConversationSummary[] {
    return this.sql.exec("SELECT id,title,updatedAt FROM chats ORDER BY updatedAt DESC").toArray() as unknown as ConversationSummary[];
  }
  private read(id: string): Chat | undefined {
    const row = this.sql.exec("SELECT * FROM chats WHERE id=?",id).toArray()[0];
    return row ? { id, title:String(row.title), updatedAt:Number(row.updatedAt), messages:JSON.parse(String(row.messages)) } : undefined;
  }

  async fetch(request: Request) {
    const url=new URL(request.url);
    if(url.origin==="https://internal" && request.method==="POST")return this.accounts.internal(request);
    const expires=Number(request.headers.get("X-Zenith-Expires"));
    const scope=request.headers.get("X-Zenith-Id"), browser=request.headers.get("X-Zenith-Session");
    if (!scope|| !browser || !this.accounts.valid(browser)|| !Number.isSafeInteger(expires) || expires <= Date.now()) return new Response(null,{status:401});
    if(url.pathname!=="/gateway/")return this.accounts.handle(request,scope,browser);
    const {0:client,1:ws} = new WebSocketPair();
    const s: Session = {scope,browser,id:uuid(),chat:uuid(),expires,droid:false,check:"checking"};
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment(s);
    send(ws,{type:"session.start",sessionId:s.id,status:"ready"});
    this.config(ws,s);
    return new Response(null,{status:101,webSocket:client} as ResponseInit);
  }

  private config(ws: Socket, s: Session) {
    send(ws,{type:"session.config", settings:{chatProvider:s.droid ? "droid" : "openrouter", llmModel:FREE,sttModel:"none",speak:false,genUi:false},
      catalog:{llm:[{id:FREE,label:"Free",usageRatio:0}],tts:[],stt:[],presets:[{id:"free",label:"Free",settings:{llmModel:FREE},costPer100Messages:0}]},
      capabilities:{provider:"openrouter",openRouterCheck:s.check ?? "checking",chatProviders:{openrouter:s.check==="ready",droid:false},genUi:false,tts:false,realtimeStt:false}});
  }

  private async usage(ws: Socket) {
    // A newer reply or key rejection supersedes any slow quota response.
    const checkId = Symbol();
    this.latestCheck.set(ws,checkId);
    const key = await this.accounts.key(ws.deserializeAttachment().scope??"owner");
    let check: OpenRouterCheck = key ? "format" : "missing";
    let freeRequests = null;
    if (key && /^sk-or-[!-~]{15,290}$/.test(key)) {
      try {
        // This Worker predates fetch_redirect_error. Never follow redirects with a credential.
        const res = await fetch(api + "/key",{
          headers:{Authorization:"Bearer " + key, Accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(10000)
        });
        const body = res.ok ? await res.json() as {data?: {free_model_daily_requests?: {limit:number;remaining?:number;used?:number}}} : null;
        const data = body?.data;
        if (res.status === 401 || res.status === 403) check = "rejected";
        else if (res.status === 429) check = "busy";
        else if (data && typeof data === "object" && !Array.isArray(data) && Object.keys(data).length > 0) check = "ready";
        else check = "unreachable";
        const daily = data?.free_model_daily_requests;
        if (daily && Number.isSafeInteger(daily.limit) && daily.limit > 0) {
          const remaining = daily.remaining ?? daily.limit - (daily.used ?? NaN);
          if (Number.isSafeInteger(remaining) && remaining >= 0 && remaining <= daily.limit) {
            freeRequests = {limit:daily.limit,remaining,resetsAt:(Math.floor(Date.now()/86400000)+1)*86400000};
          }
        }
      } catch { check = "unreachable"; }
    }
    if (this.latestCheck.get(ws) !== checkId) return;
    const s = ws.deserializeAttachment();
    if (s.check !== check) {
      s.check = check;
      ws.serializeAttachment(s);
      this.config(ws,s);
    }
    send(ws,{type:"usage.update",usage:{freeRequests,sessionUsd:0,todayUsd:0,monthUsd:0,byFeature:{},economyMode:false}});
  }

  private async answer(ws: Socket, messages: {role:string;content:string}[], signal: AbortSignal, mail=false) {
    const s = ws.deserializeAttachment();
    const key = await this.accounts.key(ws.deserializeAttachment().scope??"owner");
    if (!key || s.check !== "ready" || s.droid) throw new Notice("Choose a connected provider first.");
    if (messages.reduce((n,m)=>n+m.content.length,0) > 60000) throw new Notice("Please shorten the message.");
    const res = await fetch(api + "/chat/completions",{
      method:"POST",redirect:"manual", signal:AbortSignal.any([signal,AbortSignal.timeout(90000)]),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+key,"X-Title":"Zenith"},
      body:JSON.stringify({model:FREE,messages,max_tokens:4096,...(mail?{provider:{data_collection:"deny",zdr:true}}:{})})
    });
    if (res.status === 401 || res.status === 403) {
      const next = ws.deserializeAttachment();
      this.latestCheck.delete(ws);
      next.check = "rejected";
      ws.serializeAttachment(next);
      this.config(ws,next);
      throw new Notice("OpenRouter refused access. Check the connected key.");
    }
    if (res.status === 429) throw new Notice("OpenRouter’s free limit was reached. Try again later.");
    if (!res.ok) throw new Notice("OpenRouter Free is unavailable. No paid model was used.");
    const body = await res.json() as {choices?: {message?:{content?:string}}[]};
    const text = body.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Notice("No reply from OpenRouter Free.");
    return text;
  }

  private agent(id: string) {
    const agent = this.get<AgentView>("agent:" + id);
    if (!agent) throw new Notice("This agent no longer exists. Choose another agent.");
    return agent;
  }

  private memory(id: string) {
    return this.get<AgentMemoryView[]>("memory:" + id) ?? [];
  }

  private agents(ws: Socket, s: Session, m: AgentsClientMessage) {
    const list = () => {
      const items = this.sql.exec("SELECT value FROM items WHERE key LIKE 'agent:%'").toArray()
        .map(row => JSON.parse(String(row.value)) as AgentView)
        .sort((a,b) => a.name.localeCompare(b.name));
      if (s.agentId && !items.some(a => a.id === s.agentId)) {
        delete s.agentId;
        ws.serializeAttachment(s);
      }
      send(ws,{type:"agents.list",items,templates:[],selectedAgentId:s.agentId,canCreate:true,canShare:false});
    };
    switch (m.type) {
      case "agents.request": return list();
      case "agent.select":
        s.agentId = m.agentId ? this.agent(m.agentId).id : undefined;
        ws.serializeAttachment(s);
        return list();
      case "agent.save": {
        const a = m.agent;
        const old = a.id ? this.agent(a.id) : undefined;
        const now = Date.now();
        const agent: AgentView = {
          id:old?.id ?? uuid(),name:a.name,description:a.description,instructions:a.instructions,avatar:a.avatar,
          access:{mode:"controlled",tools:[],connectors:[],knowledgeBaseIds:[],skillIds:[],secrets:[]},
          autonomy:"ask_first",learning:"off",visibility:"private",workspaceId:"default",createdBy:"owner",
          mine:true,canEdit:true,pendingProposals:0,createdAt:old?.createdAt ?? now,updatedAt:now
        };
        this.put("agent:" + agent.id, agent);
        send(ws,{type:"agent.saved",agent});
        return list();
      }
      case "agent.delete":
        this.sql.exec("DELETE FROM items WHERE key IN (?,?)","agent:"+m.agentId,"memory:"+m.agentId);
        return list();
      case "agent.get":
        return send(ws,{type:"agent.detail",agent:this.agent(m.agentId),memory:this.memory(m.agentId),proposals:[]});
      case "agent.memory.request":
      case "agent.memory.save":
      case "agent.memory.delete": {
        const agentId = this.agent(m.agentId).id;
        const items = this.memory(agentId);
        if (m.type !== "agent.memory.request") {
          const index = items.findIndex(item => item.id === m.itemId);
          if (m.itemId && index < 0) throw new Notice("Agent memory was already removed.");
          if (m.type === "agent.memory.delete") items.splice(index,1);
          else if (index >= 0) Object.assign(items[index]!,{text:m.text,updatedAt:Date.now()});
          else {
            if (items.length >= 20) throw new Notice("Agent memory is full. Remove a note first.");
            items.push({id:uuid(),agentId,text:m.text,source:"user",kind:"fact",createdAt:Date.now(),updatedAt:Date.now()});
          }
          this.put("memory:"+agentId,items);
        }
        return send(ws,{type:"agent.memory",agentId,items});
      }
      default: throw new Notice("This agent feature is unavailable for text chat.");
    }
  }

  private async chat(ws: Socket, s: Session, text: string, requestId: string, agentId = s.agentId) {
    if (!text || text.length > 16000 || this.runs.has(ws)) throw new Notice("Send one message at a time, up to 16,000 characters.");
    const run = new AbortController();
    this.runs.set(ws,run);
    try {
      const chat = this.read(s.chat) ?? {id:s.chat,title:text.replace(/\s+/g," ").slice(0,72),updatedAt:0,messages:[]};
      if (chat.messages.some(m=>m.requestId===requestId)) throw new Notice("This message has already been saved.");
      const user = {role:"user" as const,content:text,requestId,id:uuid(),createdAt:Date.now()};
      const agent = agentId ? this.agent(agentId) : undefined;
      const instructions = agent ? [
        "You are a private text chat agent in Zenith. You cannot browse, take external actions or run in the background.",
        agent.name,agent.description,agent.instructions,...this.memory(agent.id).map(item=>item.text)
      ].filter(Boolean).join("\n") : "";
      const context = [{role:"user",content:text}];
      let size = text.length + instructions.length;
      for (const m of chat.messages.slice(-30).reverse()) {
        if ((size += m.content.length)>50000) break;
        context.unshift({role:m.role,content:m.content});
      }
      if (agent) {
        context.unshift({role:"system",content:instructions});
        send(ws,{type:"agent.turn",requestId,agentId:agent.id,name:agent.name,avatar:agent.avatar});
      }
      const reply = await this.answer(ws,context,run.signal);
      if (run.signal.aborted) return;
      // Never revive a deleted chat or overwrite an edit from another device.
      const current = this.sql.exec("SELECT updatedAt FROM chats WHERE id=?",chat.id).toArray()[0];
      if ((current?.updatedAt ?? 0) !== chat.updatedAt) throw new Notice("This chat changed. Reopen it and try again.");
      chat.messages.push(user,{role:"assistant",content:reply,id:uuid(),requestId,model:FREE,createdAt:Date.now()});
      const saved = JSON.stringify(chat.messages);
      if (new TextEncoder().encode(saved).length>1500000) throw new Notice("This chat is full. Start a new conversation.");
      this.sql.exec("INSERT OR REPLACE INTO chats VALUES (?,?,?,?)",chat.id,chat.title,Date.now(),saved);
      send(ws,{type:"llm.delta",requestId,delta:reply});
      send(ws,{type:"llm.done",requestId,reason:"stop"});
      send(ws,{type:"conversations.list",items:this.list()});
    } catch (e) {
      if (run.signal.aborted) return;
      throw e;
    } finally {
      if (this.runs.get(ws)===run) this.runs.delete(ws);
    }
    // The reply is saved. A quota lookup must never block the next turn.
    await this.usage(ws);
  }

  private async personal(ws:Socket,s:Session,a: PersonalAction) {
    const revision=this.get("googleRevision");
    const current=()=>this.get("googleRevision")===revision && s.expires>Date.now() && this.accounts.valid(s.browser);
    const sources=async(calendar:boolean,only?:string)=>{
      const data=await this.accounts.mail.sources(s.scope??"owner",current,calendar,only);
      if(!current())throw new Notice("Account changed. Reopen Mail.");
      return data;
    };
    if (a.kind==="agenda" || a.kind==="event" || a.kind==="removeEvent") {
      const items = this.get<AgendaEvent[]>("agenda") ?? [];
      if(a.kind==="agenda"){
        const events=items.filter(e=>e.start<a.end && e.end>a.start);
        const {sources:calendars,failed}=await sources(true);
        const notices:string[]=[];
        await Promise.all(calendars.map(async calendar=>{
          try{
            const remote=await calendar.events(a.start,a.end);
            for(const event of remote.events){
              if(calendars.length>1 && calendar.label)event.source=calendar.label;
              events.push(event);
            }
            if(remote.notice)notices.push(remote.notice);
          }catch{failed.push(calendar.label || "Google Calendar");}
        }));
        if(!current())throw new Notice("Accounts changed. Reopen Calendar.");
        if(failed.length)notices.push("Calendar unavailable for "+failed.join(", ")+". Check Settings.");
        const notice=notices.join(" ");
        return {events:events.sort((x,y)=>x.start-y.start),...(notice?{notice}:{})};
      }
      const kept = items.filter(e=>e.id!==a.id);
      if (a.id && kept.length===items.length) throw new Notice("This event no longer exists.");
      if (a.kind==="event") kept.push({id:a.id ?? uuid(),title:a.title.trim(),note:a.note.trim(),start:a.start,end:a.end});
      this.put("agenda",kept);
      return {};
    }
    if (a.kind==="tasks" || a.kind==="task" || a.kind==="completeTask" || a.kind==="removeTask") {
      const tasks = this.get<DailyTask[]>("tasks") ?? [];
      if (a.kind==="tasks") return {tasks};
      const index=tasks.findIndex(t=>t.id===a.id);
      if (a.id && index<0) throw new Notice("This task no longer exists.");
      if (a.kind==="removeTask") tasks.splice(index,1);
      else if (a.kind==="completeTask") tasks[index]!.done=a.done;
      else {
        const fields={title:a.title.trim(),note:a.note.trim(),due:a.due};
        if (index>=0) Object.assign(tasks[index]!,fields);
        else tasks.push({...fields,id:uuid(),done:false});
      }
      this.put("tasks",tasks);
      return {tasks};
    }
    if(a.kind==="schedule")throw new Notice("Scheduling is unavailable.");
    const only=a.kind==="compose"?a.account:a.kind==="read"?a.message.account:undefined;
    const {sources:mail,failed}=await sources(false,only);
    if(only && !mail.length)throw new Notice("Reconnect that account in Settings.");
    const data=await runMailbox({
      current,
      load:async()=>this.get("mail"),
      save:async(prior,next)=>{
        if(!current()||JSON.stringify(this.get("mail"))!==JSON.stringify(prior))return false;
        this.put("mail",next);
        return true;
      },
      classify:(system,input)=>this.answer(ws,[{role:"system",content:system},{role:"user",content:input}],new AbortController().signal,true)
    },a,mail,true);
    if(a.kind==="compose" && a.operation==="send" && mail[0]?.provider==="microsoft")
      data.notice="Submitted to Outlook. Check Sent for confirmation.";
    if(failed.length && a.kind==="mail") data.notice=[data.notice,"Check the connection for "+failed.join(", ")+" in Settings."].filter(Boolean).join(" ");
    if(!current())throw new Notice("Account changed. Reopen Mail.");
    return data;
  }

  private async projects(ws: Socket, action: ProjectAction) {
    const run = new AbortController();
    if (action.kind==="organise") {
      if (this.runs.has(ws)) throw new Notice("Wait for the current AI request.");
      this.runs.set(ws,run);
    }
    const store = {
      kv:{
        get:async () => this.get("projects"),
        compareAndSet:async (_owner:string,_key:string,prior:unknown,next:unknown) => {
          if (JSON.stringify(this.get("projects"))!==JSON.stringify(prior)) return false;
          this.put("projects",next);
          return true;
        }
      },
      conversations:{
        get:async (_owner:string,id:string)=>this.read(id),
        preview:async (_owner:string,id:string)=>String(this.sql.exec(
          "SELECT substr(json_extract(messages,'$[0].content'),1,280) AS preview FROM chats WHERE id=?",id
        ).toArray()[0]?.preview ?? "")
      }
    };
    try {
      return await updateProjects({ownerId:"owner",scope:{workspaceId:"default",viewAll:false},
        store:store as unknown as Parameters<typeof updateProjects>[0]["store"],list:async()=>this.list(),
        classify:(system,input)=>this.answer(ws,[{role:"system",content:system},{role:"user",content:input}],run.signal),
        current:()=>!run.signal.aborted},action);
    } finally { if (this.runs.get(ws)===run) this.runs.delete(ws); }
  }

  private stop(ws:Socket) {
    this.runs.get(ws)?.abort();
    this.runs.delete(ws);
  }
  webSocketClose(ws: Socket) { this.latestCheck.delete(ws); this.stop(ws); ws.close(); }
  webSocketError(ws: Socket) { this.latestCheck.delete(ws); this.stop(ws); }

  async webSocketMessage(ws: Socket, raw: string | ArrayBuffer) {
    const s = ws.deserializeAttachment();
    if (s.expires <= Date.now() || !this.accounts.valid(s.browser)) { this.stop(ws); ws.close(4001,"Sign in again"); return; }
    if (typeof raw !== "string" || raw.length>128000) return;
    let input: unknown;
    try { input = JSON.parse(raw); } catch { return; }
    const parsed = parseClientMessage(input);
    if (!parsed.success) {
      if (input && typeof input==="object" && "type" in input && input.type==="agent.save")
        send(ws,{type:"error",message:"Invalid agent. Check the name and instructions."});
      return;
    }
    const m = parsed.data;
    try {
      if (isAgentsClientMessage(m)) return this.agents(ws,s,m);
      switch(m.type) {
        case "usage.request": return await this.usage(ws);
        case "session.update":
          if (m.settings.chatProvider) {
            this.stop(ws);
            s.droid = m.settings.chatProvider==="droid";
            ws.serializeAttachment(s);
          }
          return this.config(ws,s);
        case "session.start": return this.config(ws,s);
        case "conversations.request": return send(ws,{type:"conversations.list",items:this.list()});
        case "conversation.delete":
          this.sql.exec("DELETE FROM chats WHERE id=?",m.conversationId);
          send(ws,{type:"conversations.list",items:this.list()});
          if (s.chat!==m.conversationId) return;
          // The deleted chat was open. Start an empty one.
        case "conversation.open": {
          this.stop(ws);
          const chat=m.type==="conversation.open" && m.conversationId ? this.read(m.conversationId) : undefined;
          s.chat=chat?.id ?? uuid();
          ws.serializeAttachment(s);
          return send(ws,{type:"conversation.state",conversationId:s.chat,title:chat?.title ?? "New conversation",messages:chat?.messages ?? []});
        }
        case "interrupt": return this.stop(ws);
        case "user.text":
          if (m.media || m.attachments?.length) throw new Notice("Cloud chat currently supports text only.");
          return await this.chat(ws,s,m.text.trim(),m.requestId ?? uuid(),m.agentId);
        case "personal.request": return send(ws,{type:"personal.result",workspaceId:m.workspaceId,requestId:m.requestId,data:await this.personal(ws,s,m.action)});
        case "projects.request": return send(ws,{type:"projects.result",workspaceId:m.workspaceId,kind:m.action.kind,...await this.projects(ws,m.action)});
      }
    } catch(e) {
      const error = errorText(e);
      if (isAgentsClientMessage(m)) return send(ws,{type:"error",message:"Agent request failed. " + error});
      if (m.type==="personal.request") return send(ws,{type:"personal.result",workspaceId:m.workspaceId,requestId:m.requestId,error});
      if (m.type==="projects.request") return send(ws,{type:"projects.result",workspaceId:m.workspaceId,kind:m.action.kind,error});
      if (m.type==="user.text" && m.requestId) {
        send(ws,{type:"error",requestId:m.requestId,message:error});
        send(ws,{type:"llm.done",requestId:m.requestId,reason:"error"});
      }
    }
  }
}

import type { Activity, AIUsageReport, FactoryLimits, PlanPool, PlanWindow } from "../../packages/protocol/src/droid-usage";
import { factory } from "./factory";

const day = 86400000;
type Row = AIUsageReport["requests"][number];
type Ledger = { since: number; days: Record<number,Row[]> };
interface Store {
  get<T>(key:string): T | undefined;
  put(key:string, value:unknown): void;
}

function add(rows:Row[], input:Row) {
  const row = rows.find(item=>item.activity===input.activity && item.model===input.model);
  if (!row) rows.push({...input});
  else {
    row.count += input.count;
    row.backup += input.backup;
  }
}

// Workspace-local aggregates only. Never retain session IDs, prompts or titles.
export class AIUsage {
  constructor(private store: Store) {}
  private load(now:number): Ledger {
    return this.store.get<Ledger>("aiRequests") ?? {since:now,days:{}};
  }
  record(activity:Activity, model:string, backup:boolean) {
    const now = Date.now();
    const ledger = this.load(now);
    const today = Math.floor(now/day);
    for (const key of Object.keys(ledger.days)) if (+key < today-30) delete ledger.days[+key];
    add(ledger.days[today] ??= [],{activity,model,count:1,backup:Number(backup)});
    this.store.put("aiRequests",ledger);
  }
  report(last30:boolean): AIUsageReport {
    const checked = Date.now();
    const date = new Date(checked);
    const start = last30 ? (Math.floor(checked/day)-29)*day : Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1);
    const ledger = this.load(checked);
    const requests:Row[] = [];
    for (const [key,rows] of Object.entries(ledger.days))
      if (+key*day >= start) for (const row of rows) add(requests,row);
    return {start,checked,trackingSince:ledger.since,requests};
  }
}

type Page = {
  sessions:{ sessionId:string; createdAt:number; parent_session_id?:string; factoryCredits?:number }[];
  pagination:{ hasMore:boolean; nextCursor?:string|null };
};

// Read only the user's synced session list. No computerId, message reads or execution.
// factoryCredits includes subagents, so do not count their sessions separately.
export async function reportedCredits(key:string, report:AIUsageReport, signal:AbortSignal) {
  const seen = new Set<string>();
  const cursors = new Set<string>();
  const query = new URLSearchParams({limit:"100",excludeSubagents:"true",
    updatedAfter:String(report.start),updatedBefore:String(report.checked+1)});
  let sum=0, sessions=0, reported=0, older=0, partial=false;
  for (let page=0;page<15;page++) {
    let data:Page;
    try {
      data = await (await factory(key,"/sessions?"+query,signal)).json() as Page;
      if (!Array.isArray(data.sessions) || typeof data.pagination?.hasMore!=="boolean") throw Error();
    } catch {
      if (!page) return undefined;
      partial=true;
      break;
    }
    for (const item of data.sessions) {
      if (!item?.sessionId || !Number.isSafeInteger(item.createdAt) || item.createdAt>report.checked) {
        partial=true;
        continue;
      }
      if (item.parent_session_id || seen.has(item.sessionId)) continue;
      seen.add(item.sessionId);
      if (item.createdAt<report.start) { older++; continue; }
      sessions++;
      const credits=item.factoryCredits;
      if (typeof credits==="number" && Number.isFinite(credits) && credits>=0) {
        sum+=credits;
        reported++;
      }
    }
    if (!data.pagination.hasMore) break;
    const cursor = data.pagination.nextCursor;
    if (!cursor || cursors.has(cursor) || page===14) { partial=true; break; }
    cursors.add(cursor);
    query.set("cursor",cursor);
  }
  return {credits:reported ? sum : null, reported, sessions, older, partial:partial || reported<sessions};
}

// Billing is outside the v0 API. Keep organisation preferences, balances and
// any new response fields on Factory's side of the workspace boundary.
export async function readLimits(key:string, signal:AbortSignal):Promise<FactoryLimits | undefined> {
  const res=await fetch("https://api.factory.ai/api/billing/limits", {
    method:"GET", redirect:"manual", signal, cache:"no-store",
    headers:{Authorization:"Bearer "+key}
  });
  if(res.status!==200)return;
  type RawWindow={usedPercent:number;windowEnd:string|null;unlimited?:boolean};
  type RawPool=Partial<Record<keyof PlanPool,RawWindow>>;
  const data=await res.json() as {usesTokenRateLimitsBilling?:boolean;limits?:{standard?:RawPool;core?:RawPool}};
  if(data?.usesTokenRateLimitsBilling!==true || !data.limits)return;
  const window=(value?:RawWindow):PlanWindow|null=>{
    if(!value)return null;
    const {usedPercent,windowEnd,unlimited}=value;
    const reset=typeof windowEnd==="string" ? Date.parse(windowEnd) : null;
    if(!Number.isInteger(usedPercent) || usedPercent<0 || usedPercent>100 ||
       (windowEnd!==null && !Number.isFinite(reset)) ||
       (unlimited===true && (usedPercent!==0 || reset!==null)))return null;
    return {usedPercent,reset,unlimited:unlimited===true};
  };
  const pool=(p?:RawPool):PlanPool=>({
    fiveHour:window(p?.fiveHour),weekly:window(p?.weekly),monthly:window(p?.monthly)
  });
  return {standard:pool(data.limits.standard),core:pool(data.limits.core),checked:Date.now()};
}

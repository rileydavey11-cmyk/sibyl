"use client";

import { useEffect, useState } from "react";
import { activityNames, type ComputerUsage, type FactoryLimits, type PlanPool, type AIUsageReport, type ActivitySettings } from "@open-gpt-live/protocol";
import { useGateway } from "../lib/gateway";
import { Button, Card, Checkbox, Field, Muted, Select, Stack } from "./ui";

const names = {chat:"Ask Me", ...activityNames, test:"Connection test"};
const activities = Object.keys(activityNames) as (keyof typeof activityNames)[];
const endpoint = "/gateway/api/connect/droid/";
function duration(ms: number) {
  const min = Math.floor(ms / 60000);
  if (ms > 0 && !min) return Math.max(1,Math.floor(ms/1000)) + "s";
  return min >= 60 ? Math.floor(min / 60) + "h " + min % 60 + "m" : min + "m";
}

export function DroidUsage({compact=false, busy=false}:{compact?:boolean;busy?:boolean}) {
  const [data, setData] = useState<ComputerUsage>();
  const [error, setError] = useState(false);
  const [refresh, retry] = useState(0);
  useEffect(()=>{
    let controller: AbortController | undefined;
    let timer: number;
    async function load(force=false) {
      window.clearTimeout(timer);
      controller?.abort();
      if (document.hidden) return;
      controller = new AbortController();
      const {signal}=controller;
      try {
        const res = await fetch(endpoint+"usage", { method:"POST", cache:"no-store", redirect:"error",
          body:new URLSearchParams({refresh:force?"yes":"no"}), signal:AbortSignal.any([signal,AbortSignal.timeout(16000)]) });
        if (!res.ok) throw Error();
        const next:ComputerUsage = await res.json();
        if (!signal.aborted) {
          setData(next);
          setError(false);
        }
      } catch {
        if (!signal.aborted) setError(true);
      } finally {
        if (!signal.aborted) timer = window.setTimeout(()=>void load(),busy?10000:30000);
      }
    }
    const resume=()=>void load();
    void load(!compact && refresh>0);
    document.addEventListener("visibilitychange",resume);
    return ()=>{ window.clearTimeout(timer); controller?.abort(); document.removeEventListener("visibilitychange",resume); };
  },[compact,refresh,busy]);
  if (error) return <Button variant="ghost" size="sm" onClick={()=>retry(n=>n+1)}>Computer time unavailable · Retry</Button>;
  if (!data) return <Muted>Checking computer time…</Muted>;
  const left = Math.max(0,data.limit-data.spent);
  const until = Math.max(0,data.reset-Date.now());
  const bar = <div className="freeUsage" data-level={data.warning>=95?"empty":data.warning?"low":"normal"}>
    <div className="freeUsageInfo">
      <strong>{data.fallback ? "Using OpenRouter Free" : "Est. "+duration(left)+" left"}</strong>
      <span>Factory · {data.state}</span>
    </div>
    <div className="freeUsageTrack" role="meter" aria-label="Estimated cloud time remaining"
      aria-valuemin={0} aria-valuemax={data.limit} aria-valuenow={left} aria-valuetext={duration(left)}>
      <div style={{width:100*left/data.limit+"%"}} />
    </div>
    {data.warning>0 && <div role="status">{data.warning}% of the 35h estimate reached</div>}
  </div>;
  if (compact) return <a href="/settings#droid" style={{textDecoration:"none"}}>{bar}</a>;
  const row=(label:string,value:string)=><div key={label} className="freeUsageInfo" style={{fontSize:14}}>
    <span>{label}</span><strong>{value}</strong>
  </div>;
  return <Stack gap={10}>
    {bar}
    {data.state==="running" && !data.waiting &&
      <strong role="status">Zenith idle · Computer still running</strong>}
    <Muted>Factory controls auto-pause. Zenith stops requesting replies when your task ends. Time until Factory pauses can count towards your hours.</Muted>
    {row("Today (UTC)",duration(data.today))}
    {row("This cycle",duration(data.spent)+" / 35h")}
    {row("Running between requests",duration(data.idle))}
    {row("Projected this cycle",data.projected===null?"After 24 hours":duration(data.projected))}
    {row("Estimate resets in",Math.floor(until/86400000)+"d "+duration(until%86400000))}
    <details>
      <summary>Computer time by activity</summary>
      <Stack gap={8}>
        {row("Waiting for replies",duration(data.spent-data.idle))}
        {Object.entries(names).map(([key,label])=>row(label,duration(data.activities[key as keyof typeof names] ?? 0)))}
        <Muted>Tracking since {new Date(data.since).toLocaleDateString()}. Overlapping requests split the time. Last update {new Date(data.checked).toLocaleTimeString()}.</Muted>
        <Button size="sm" onClick={()=>retry(n=>n+1)}>Refresh computer status</Button>
      </Stack>
    </details>
    <Muted>Zenith estimates awake time from replies and status checks. Other apps, missed checks and Factory’s idle policy can change your actual balance.</Muted>
  </Stack>;
}

export function ActivityModels({settings, cloudRun}:{settings:ActivitySettings;cloudRun?:boolean}) {
  const gateway=useGateway();
  const models=gateway.capabilities?.droidModels;
  const free=gateway.capabilities?.chatProviders?.openrouter;
  const chat=gateway.settings?.chatProvider==="droid" ? gateway.settings.droidModelId : "free";
  const [choices,setChoices]=useState(settings.choices);
  const [backups,setBackups]=useState(settings.backups ?? {});
  const [selected,setSelected]=useState<string>();
  const [fallback,setFallback]=useState(settings.fallback);
  const [day,setDay]=useState(settings.resetDay);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  if (!models?.length || !chat) return null;
  const primary = {chat:selected??chat,...choices};
  const mail = (["focus","sort","bulk"] as const).some(key=>
    choices[key]!=="free" || !!backups[key] && backups[key]!=="free");
  async function save() {
    if (mail && !confirm("Allow Factory to process the selected mail activities? Only use a dedicated computer without files, secrets or tools. Factory may retain excerpts and charge for usage.")) return;
    setSaving(true);
    setError("");
    try {
      const body = new URLSearchParams({...choices,chat:selected??chat!,resetDay:String(day),
        fallback:fallback?"yes":"no",allow:mail?"yes":"no"});
      for (const [name,value] of Object.entries(backups)) if (value) body.set("backup_"+name,value);
      const res=await fetch(endpoint+"preferences",{method:"POST",body,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
      const result=await res.json();
      if (!res.ok || !result.ok) { setError(result.error || "Check your choices and retry."); return; }
      location.replace("/settings?connection=modelsSaved");
    } catch { setError("Couldn’t confirm changes. Reload Settings to check."); }
    finally { setSaving(false); }
  }
  const label=(model:string)=>model==="free" ? "OpenRouter Free" : models.find(m=>m.id===model)?.label ?? model;
  const options=(omit?:string)=><>
    {omit!=="free" && <option disabled={!free} value="free">OpenRouter Free{free?"":" · locked"}</option>}
    <optgroup label="Factory Droid">{models.filter(m=>m.id!==omit).map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</optgroup>
  </>;
  return <Card id="activity-models"><Stack gap={12}>
    <strong>Models by activity</strong>
    <Muted>Tap an activity to change its models.{!cloudRun && " Auto lets Factory choose a model for each prompt based on quality, speed and cost."}</Muted>
    {(["chat",...activities] as const).map(key=>{
      const isMail=["focus","sort","bulk"].includes(key);
      const follow=isMail?"Luna with Droid, otherwise Free":"Follow Ask Me";
      const first=primary[key];
      const backup=backups[key];
      return <details key={key} style={{borderTop:"1px solid #8883",paddingTop:12}}>
        <summary style={{cursor:"pointer",minHeight:44}}>
          <strong>{names[key]}</strong>
          <div style={{fontSize:14,opacity:.78,marginTop:4,overflowWrap:"anywhere"}}>
            {first==="auto"?follow:label(first)}{backup?" → "+label(backup):" · No fallback"}
          </div>
        </summary>
        <div style={{paddingTop:12}}><Stack gap={10}>
          <Field label="Primary model">
            <Select aria-label={names[key]+" primary"} disabled={saving} value={first} onChange={e=>{
              const value=e.target.value;
              if (key==="chat") setSelected(value);
              else setChoices({...choices,[key]:value});
              if (value===backup) setBackups({...backups,[key]:""});
            }}>
              {key!=="chat" && <option value="auto">{follow}</option>}
              {options()}
            </Select>
          </Field>
          <Field label="Fallback model">
            <Select aria-label={names[key]+" fallback"} disabled={saving} value={backup??""}
              onChange={e=>setBackups({...backups,[key]:e.target.value})}>
              <option value="">Off</option>
              {options(first)}
            </Select>
          </Field>
        </Stack></div>
      </details>;
    })}
    <Muted>A fallback receives the same context and may use paid credits. It runs once only if a different primary model declines the request before starting. Timeouts never trigger it. Local actions use no AI.</Muted>
    {mail && <Muted>Mail can include senders, subjects, excerpts, trends and folder rules. When a cloud computer is selected for AI focus or its fallback, run it manually under Mail → AI focus.</Muted>}
    {!cloudRun && <>
      <Field label="Monthly reset day (UTC)" hint="Match your Factory billing cycle. Shorter months use their last day.">
        <Select disabled={saving} value={day} onChange={e=>setDay(Number(e.target.value))}>
          {Array.from({length:31},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}
        </Select>
      </Field>
      <Checkbox checked={fallback} disabled={saving || (!free && !fallback)} onChange={e=>setFallback(e.target.checked)}
        label="Use OpenRouter Free after 35 estimated hours" />
      <Muted>When enabled, new Droid requests, including their context and any selected mail data, go to OpenRouter at the estimate. This cannot guarantee a spending cap.</Muted>
    </>}
    {error && <span role="alert">{error}</span>}
    <Button variant="primary" disabled={saving} onClick={()=>void save()}>{saving?"Saving…":"Save model choices"}</Button>
  </Stack></Card>;
}

const windows = [["fiveHour","5 hours"],["weekly","Weekly · 7 days"],["monthly","Monthly · 30 days"]] as const;

function PoolUsage({name,pool}:{name:string;pool:PlanPool}) {
  return <Stack gap={14}>
    {windows.map(([key,label])=>{
      const item=pool[key];
      const used=item?.usedPercent??0;
      const end=item?.reset;
      return <div key={key} className="freeUsage" style={{fontSize:14}} data-level={used>=95?"empty":used>=75?"low":"normal"}>
        <div className="freeUsageInfo">
          <strong>{label}</strong>
          <strong>{!item?"Unavailable":item.unlimited?"Unlimited":used+"% used"}</strong>
        </div>
        {item && !item.unlimited && <>
          <div className="freeUsageTrack" role="meter" aria-label={name+" "+label+" used"}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={used} style={{height:6,marginBlock:6}}>
            <div style={{width:used+"%"}}/>
          </div>
          <span style={{fontSize:13}}>{end ? "Resets "+new Date(end).toLocaleString(undefined,
            {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}) : used ? "Reset time unavailable" : "Window hasn’t started"}</span>
        </>}
      </div>;
    })}
  </Stack>;
}

export function PlanLimits() {
  const [data,setData]=useState<FactoryLimits>();
  const [error,setError]=useState(false);
  const [refresh,retry]=useState(0);
  useEffect(()=>{
    let timer:number;
    let controller:AbortController|undefined;
    async function load() {
      window.clearTimeout(timer);
      controller?.abort();
      if(document.hidden)return;
      controller=new AbortController();
      const {signal}=controller;
      try {
        const res=await fetch(endpoint+"limits",{method:"POST",cache:"no-store",redirect:"error",
          body:new URLSearchParams(),signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
        if(!res.ok)throw Error();
        const next:FactoryLimits=await res.json();
        if(signal.aborted)return;
        const resets=[...Object.values(next.standard),...Object.values(next.core)]
          .map(item=>item?.reset??0).filter(t=>t>next.checked);
        setData(next);
        setError(false);
        timer=window.setTimeout(()=>void load(),Math.min(60000, ...resets.map(t=>Math.max(5000,t-next.checked+1000))));
      }catch{
        if(!signal.aborted)setError(true);
      }
    }
    const resume=()=>void load();
    resume();
    document.addEventListener("visibilitychange",resume);
    return ()=>{controller?.abort();window.clearTimeout(timer);document.removeEventListener("visibilitychange",resume);};
  },[refresh]);
  return <Card id="factory-limits"><Stack gap={14}>
    <div className="freeUsageInfo" style={{alignItems:"center"}}>
      <strong>Factory limits</strong>
      <Button size="sm" onClick={()=>retry(n=>n+1)}>Refresh</Button>
    </div>
    {error && <Muted>{data?"Refresh failed. Showing the last reading.":"Factory limits unavailable for this connection."}</Muted>}
    {data ? <>
      <Muted>Standard models · Updated {new Date(data.checked).toLocaleTimeString()}</Muted>
      <PoolUsage name="Standard" pool={data.standard}/>
      <details style={{borderTop:"1px solid var(--border)",paddingTop:12}}>
        <summary style={{cursor:"pointer",minHeight:36}}><strong>Droid Core limits</strong></summary>
        <PoolUsage name="Droid Core" pool={data.core}/>
      </details>
      <Muted>Factory reports model usage separately from cloud computer hours. Reset times are local.</Muted>
    </> : !error && <Muted>Checking plan limits…</Muted>}
    <a href="https://app.factory.ai/settings/usage" target="_blank" rel="noreferrer">View usage in Factory ↗</a>
  </Stack></Card>;
}

export function MonthlyUsage({factory}:{factory:boolean}) {
  const [report,setReport]=useState<AIUsageReport>();
  const [period,setPeriod]=useState("month");
  const [refresh,retry]=useState(0);
  const [error,setError]=useState(false);
  const models=useGateway().capabilities?.droidModels;
  useEffect(()=>{
    const controller=new AbortController();
    setError(false);
    setReport(undefined);
    void (async()=>{
      try {
        const res=await fetch(endpoint+"ai-usage",{method:"POST",cache:"no-store",redirect:"error",
          body:new URLSearchParams({period}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(16000)])});
        if (!res.ok) throw Error();
        const data:AIUsageReport=await res.json();
        if (!controller.signal.aborted) setReport(data);
      } catch { if (!controller.signal.aborted) setError(true); }
    })();
    return ()=>controller.abort();
  },[period,refresh,factory]);
  const usage=report?.factory;
  const rows=report?.requests??[];
  const total=rows.reduce((n,r)=>n+r.count,0);
  const backups=rows.reduce((n,r)=>n+r.backup,0);
  const date=(time:number)=>new Date(time).toLocaleDateString(undefined,{timeZone:"UTC",day:"numeric",month:"short"});
  return <Card id="ai-usage"><Stack gap={12}>
    <strong>AI usage</strong>
    <Select aria-label="AI usage period" value={period} onChange={e=>setPeriod(e.target.value)}>
      <option value="month">This month</option>
      <option value="30">Last 30 calendar days</option>
    </Select>
    {error ? <span role="alert">Couldn’t load usage.</span> : !report ? <Muted>Checking usage…</Muted> : <>
      <Muted>{date(report.start)} – {date(report.checked)} UTC · Updated {new Date(report.checked).toLocaleTimeString()}</Muted>
      {factory && <>
        <strong>{usage?.credits!=null
          ? usage.credits.toLocaleString(undefined,{maximumFractionDigits:8})+" Factory credits"+(usage.partial?" · partial":"")
          : usage?.sessions===0 && !usage.partial ? "No new synced sessions" : "Factory credits unavailable"}</strong>
        <Muted>{usage ? "Factory reported credits for "+usage.reported+" of "+usage.sessions+" synced sessions found across your account that started in this period."+ (usage.older?" Excludes "+usage.older+" older sessions active during this period.":"")
          : "Factory didn’t return session totals. Your Zenith counts are below."}</Muted>
      </>}
      <details>
        <summary style={{cursor:"pointer",minHeight:36}}><strong>{total} Zenith request{total===1?"":"s"}</strong>{backups>0?" · "+backups+" via fallback":""}</summary>
        <Stack gap={10}>
          {rows.map(r=><div key={r.activity+"/"+r.model} style={{display:"flex",gap:10,justifyContent:"space-between"}}>
            <div>{names[r.activity]}<br/><Muted>{r.model==="openrouter" ? "OpenRouter Free" : models?.find(m=>m.id===r.model)?.label ?? r.model}{r.backup?" · "+r.backup+" via fallback":""}</Muted></div>
            <strong>{r.count}</strong>
          </div>)}
          {!rows.length && <Muted>No requests recorded for this period.</Muted>}
        </Stack>
      </details>
      <Muted>Zenith counts accepted Droid requests and successful OpenRouter or Cloud Run requests in this workspace{total?" since "+date(Math.max(report.start,report.trackingSince)):""}. Earlier versions didn’t track these counts.</Muted>
    </>}
    <Button size="sm" disabled={!report && !error} onClick={()=>retry(n=>n+1)}>Refresh AI usage</Button>
  </Stack></Card>;
}

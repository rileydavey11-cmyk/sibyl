"use client";

import { useEffect, useState } from "react";
import { activityNames, type ComputerUsage, type ActivitySettings } from "@open-gpt-live/protocol";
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
    {row("Today (UTC)",duration(data.today))}
    {row("This cycle",duration(data.spent)+" / 35h")}
    {row("Projected this cycle",data.projected===null?"After 24 hours":duration(data.projected))}
    {row("Estimate resets in",Math.floor(until/86400000)+"d "+duration(until%86400000))}
    <details>
      <summary>Computer time by activity</summary>
      <Stack gap={8}>
        {row("Waiting for replies",duration(data.spent-data.idle))}
        {Object.entries(names).map(([key,label])=>row(label,duration(data.activities[key as keyof typeof names] ?? 0)))}
        {row("Running between requests",duration(data.idle))}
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
  const [selected,setSelected]=useState<string>();
  const [fallback,setFallback]=useState(settings.fallback);
  const [day,setDay]=useState(settings.resetDay);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  if (!models?.length || !chat) return null;
  const mail = [choices.focus,choices.sort,choices.bulk].some(choice=>choice!=="free");
  async function save() {
    if (mail && !confirm("Allow Factory to process the selected mail activities? Only use a dedicated computer without files, secrets or tools. Factory may retain excerpts and charge for usage.")) return;
    setSaving(true);
    setError("");
    try {
      const body = new URLSearchParams({...choices,chat:selected??chat!,resetDay:String(day),
        fallback:fallback?"yes":"no",allow:mail?"yes":"no"});
      const res=await fetch(endpoint+"preferences",{method:"POST",body,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
      const result=await res.json();
      if (!res.ok || !result.ok) { setError(result.error || "Check your choices and retry."); return; }
      location.replace("/settings?connection=modelsSaved");
    } catch { setError("Couldn’t confirm changes. Reload Settings to check."); }
    finally { setSaving(false); }
  }
  const options=<>
    <option disabled={!free} value="free">OpenRouter Free{free?"":" · locked"}</option>
    <optgroup label="Factory Droid">{models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</optgroup>
  </>;
  return <Card><Stack gap={12}>
    <strong>Models by activity</strong>
    <Field label="Ask Me"><Select disabled={saving} value={selected??chat} onChange={e=>setSelected(e.target.value)}>{options}</Select></Field>
    {activities.map(key=>{
      const isMail=["focus","sort","bulk"].includes(key);
      return <Field key={key} label={activityNames[key]}>
        <Select disabled={saving} value={choices[key]} onChange={e=>setChoices({...choices,[key]:e.target.value})}>
          <option value="auto">{isMail?"Luna with Droid, otherwise Free":"Follow Ask Me"}</option>
          {options}
        </Select>
      </Field>;
    })}
    <Muted>Fixed models stay selected when you switch Ask Me. Local actions use no AI. Factory receives the context for activities assigned to Droid.</Muted>
    {mail && <Muted>Mail can include senders, subjects, excerpts, trends and folder rules. AI focus runs on enabled inboxes only.</Muted>}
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

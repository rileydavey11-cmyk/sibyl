import { expect, test, vi } from "vitest";
import { Meter } from "./meter";

const prefs={choices:{agents:"auto",projects:"auto",focus:"free",bulk:"free",sort:"free",edits:"auto"},fallback:false,resetDay:1};
const now = Date.UTC(2026,11,20);
function setup(){
  const values = new Map<string,unknown>();
  const schedule = vi.fn();
  const meter = new Meter({
    get:<T>(key:string)=>structuredClone(values.get(key)) as T,
    put:(key,value)=>values.set(key,structuredClone(value)),
    schedule
  });
  return {meter,schedule};
}

test("overlap splits computer time, reads are observational, pause stops the alarm",()=>{
  const {meter,schedule}=setup();
  const chat=meter.start("chat",now);
  const mail=meter.start("bulk",now+10000);
  meter.finish(chat,now+30000);
  expect(meter.report(prefs,now+30000).waiting).toBe(true);
  expect(schedule).toHaveBeenLastCalledWith(now+90000);
  meter.finish(mail,now+40000);
  expect(meter.report(prefs,now+40000)).toMatchObject({waiting:false,state:"running"});
  expect(meter.report(prefs,now+50000)).toMatchObject({spent:50000,idle:10000,activities:{chat:20000,bulk:20000}});
  expect(schedule).toHaveBeenLastCalledWith(now+43000);
  schedule.mockClear();
  meter.observe("paused",now+60000);
  expect(schedule).not.toHaveBeenCalled();
  expect(meter.report(prefs,now+80000)).toMatchObject({state:"paused",spent:60000,idle:20000});
  expect(meter.report(prefs,now+7200000)).toMatchObject({state:"unknown",spent:60000});
  meter.observe("running",now+7300000);
  expect(meter.report(prefs,now+7310000).spent).toBe(70000);
});

test("split a turn crossing the reset, clamp renewal day to month end",()=>{
  const {meter}=setup();
  const reset=Date.UTC(2027,1,28);
  const id=meter.start("agents",reset-10000);
  const config={...prefs,resetDay:31};
  expect(meter.report(config,reset-5000).reset).toBe(reset);
  meter.finish(id,reset+20000);
  expect(meter.report(config,reset+20000)).toMatchObject({reset:Date.UTC(2027,2,31),today:20000,spent:20000,activities:{agents:20000}});
});

test("thresholds use awake time, fallback requires opt in and clears on renewal",()=>{
  const {meter}=setup();
  const end=35*60;
  meter.observe("running",now);
  expect(meter.report(prefs,now).projected).toBeNull();
  for(let i=1;i<=end;i++){
    const at=now+i*60000;
    meter.observe("running",at);
    if([75,90,95,100].includes(i*100/end)) expect(meter.report(prefs,at).warning).toBe(i*100/end);
  }
  const at=now+end*60000;
  expect(meter.report(prefs,at).fallback).toBe(false);
  expect(meter.report({...prefs,fallback:true},at).fallback).toBe(true);
  expect(meter.report({...prefs,fallback:true},Date.UTC(2027,0,1))).toMatchObject({spent:0,warning:0,fallback:false});
});

test("five minutes waiting and five minutes reading count separately while awake",()=>{
  const {meter}=setup();
  const id=meter.start("chat",now);
  const minute=60000;
  for (let i=1;i<10;i++) {
    meter.observe("running",now+i*minute);
    if(i===5) meter.finish(id,now+i*minute);
  }
  meter.observe("paused",now+10*minute);
  expect(meter.report(prefs,now+11*minute)).toMatchObject({
    spent:10*minute,activities:{chat:5*minute},idle:5*minute,state:"paused"
  });
});

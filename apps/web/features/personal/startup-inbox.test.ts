import { expect, test } from "vitest";
import type { MailItem, PersonalAction, PersonalData } from "@open-gpt-live/protocol";
import { mergePage } from "./mail-cache";
import { loadStartupInbox } from "./startup-inbox";

function fixture(sizes: number[], skew = false, filed = 0) {
  const accounts = sizes.map((_,i) => ({id: String(i), label: String(i), canSend:true, canDraft:true}));
  const rows = sizes.map((size,i) => Array.from({length:size}, (_,j):MailItem => ({
    id:String(j), account:String(i), time:100000 - j * 10 - i * (skew ? 10000 : 1), box:"inbox",
    sender:"", subject:"", preview:"", recipient:"", unread:true, focused:j%2===0
  })));
  const state = {folders:[], filed:rows[0].slice(0,filed).map(message => ({folder:"receipts", message}))};
  const request = async (a: PersonalAction) => {
    if(a.kind !== "mail" || a.box !== "inbox" || !a.startup) throw Error("Expected inbox preload");
    const cursors: Record<string,string> = {};
    const mail = rows.flatMap((list, i) => {
      if (a.cursors && !a.cursors[i]) return [];
      const start = Number(a.cursors?.[i] ?? 0);
      if (start + 15 < list.length) cursors[i] = String(start + 15);
      return list.slice(start, start + 15);
    });
    return {mail, accounts, cursors, state};
  };
  return { request, accounts };
}

test.each([
  {sizes:[250], totals:[100]},
  {sizes:[115,115], totals:[50,50]},
  {sizes:[110,110], skew:true, totals:[80,20]},
  {sizes:[7,120], totals:[7,93]},
  {sizes:[0,5,11], totals:[0,5,11]},
  {sizes:[200,200,200], skew:true, totals:[60,20,20]},
  {sizes:[99,99,99,99,99,99], totals:[20,20,20,20,20,20]},
  {sizes:[70,100], filed:60, totals:[10,90]},
])("loads startup window $totals from $sizes", async ({sizes, totals, skew, filed}) => {
  const {request, accounts} = fixture(sizes, skew, filed);
  const updates: PersonalData[] = [];
  await loadStartupInbox(request, data => updates.push(data), () => true);
  const final = updates.at(-1)!;
  expect(final.previewOnly).toBeFalsy();
  expect(accounts.map(a => final.mail!.filter(m=>m.account===a.id).length)).toEqual(totals);
  expect(final.mail!.some(m => m.account==="0" && Number(m.id)<(filed??0))).toBe(false);
  expect(final.mail!.map(m=>m.time)).toEqual(final.mail!.map(m=>m.time).sort((a,b)=>b-a));
  // Verify Load older continues without gaps or duplicates at a partially used page.
  let pages = mergePage({}, "inbox", final, "refresh");
  if (sizes[0] === 250) {
    const head = await request({kind:"mail",box:"inbox",startup:true});
    pages = mergePage(pages, "inbox", head, "refresh");
    expect(pages.inbox!.cursors).toEqual({"0":"90"});
  }
  while (Object.keys(pages.inbox!.cursors).length) {
    const more = await request({kind:"mail",box:"inbox",startup:true,cursors:pages.inbox!.cursors});
    pages = mergePage(pages, "inbox", more, "append");
  }
  for (const {id} of accounts) {
    const ids = pages.inbox!.items.filter(m=>m.account===id).map(m=>+m.id).sort((a,b)=>a-b);
    const start = id==="0" ? filed??0 : 0;
    expect(ids).toEqual(Array.from({length:sizes[+id]-start},(_,i)=>i+start));
  }
});

test("a repeated cursor stops only the affected account", async()=>{
  const {request}=fixture([120,120]);
  const results: PersonalData[]=[];
  await loadStartupInbox(async a=>{
    const data=await request(a);
    if (data.cursors["0"]) data.cursors["0"]="15";
    return data;
  }, data=>results.push(data),()=>true);
  expect(results.at(-1)?.notice).toContain("repeated");
  expect(results.at(-1)?.mail).toHaveLength(100);
});

test("ignores late pages after a change of session",async()=>{
  let active=true;
  const {request}=fixture([100]);
  await loadStartupInbox(async a=>{active=false;return request(a)},()=>{throw Error("Unexpected preview")},()=>active);
});

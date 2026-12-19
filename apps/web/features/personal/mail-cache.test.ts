import { expect, test } from "vitest";
import { cachedMail, mergePage, saveMail, type Pages } from "./mail-cache";
import type { MailItem } from "@open-gpt-live/protocol";
const mail = (id: string, account: string, time: number): MailItem => ({
  box:"inbox",account,id,time,sender:"Sender",subject:id,recipient:"",preview:"",unread:false,focused:true
});
const accounts = ["a","b"].map(id=>({id,label:id,canSend:false,canDraft:false}));
const saved: Pages = {
  inbox:{items:[mail("old","a",1),mail("delete","a",4),mail("same","b",2)],cursors:{a:"page2"}},
  drafts:{items:[{...mail("draft","a",2),box:"drafts"}],cursors:{}}
};
test("old pages survive partial refresh and are deduplicated per account",()=>{
  const fresh=[mail("same","a",5),mail("other","a",3)];
  const partial=mergePage(saved,"inbox",{mail:fresh,previewOnly:true,accounts},"refresh");
  expect(partial.inbox?.items).toHaveLength(5);
  expect(partial.inbox?.cursors).toEqual({a:"page2"});
  const result=mergePage(partial,"inbox",{mail:[...fresh,mail("same","b",2)],accounts,cursors:{a:"next"}},"refresh");
  expect(result.inbox?.items.map(m=>m.id)).toEqual(["same","other","same","old"]);
  expect(result.drafts).toEqual(saved.drafts);
  expect(mergePage(result,"inbox",{mail:[],notice:"unavailable",accounts:[]},"refresh").inbox).toEqual(result.inbox);
  expect(mergePage(result,"inbox",{mail:[],accounts:[]},"refresh").inbox?.items).toEqual([]);
});
test("sorting an entire mailbox clears only its own older-page cursor",()=>{
  const pages=mergePage(saved,"inbox",{accounts,mail:[],sort:{moved:2,suggested:1,failures:[]}},"sort");
  expect(pages.inbox?.cursors).toEqual({});
  expect(mergePage(pages,"inbox",{accounts,mail:[mail("delete","a",4)],cursors:{a:"page2"}},"refresh").inbox?.cursors).toEqual({});
});
test("tab switches can read the previous snapshot synchronously only in the same session",()=>{
  const snapshot={pages:saved,sources:accounts,state:{folders:[],filed:[]},aiAccounts:[]};
  saveMail("one",snapshot);
  expect(cachedMail("one")).toBe(snapshot);
  expect(cachedMail("two")).toBeUndefined();
  expect(cachedMail("")).toBeUndefined();
});

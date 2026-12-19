import { expect, test } from "vitest";
import { sortPage } from "./sort-mail";
import type { MailItem, MailState } from "../../packages/protocol/src/personal";
const item:MailItem={account:"a",box:"inbox",id:"1",sender:"a",subject:"Gig",recipient:"",time:1,
  preview:"",unread:true,focused:false,body:"NEVER SHARE"};
const source={id:"a",label:"Music",list:async()=>({items:[item,{...item,id:"2"}]}),read:async()=>item};
test.each(["bad","[[1,1]]",'[[1,1],[1,0,"Gig"]]','[[1,1],[2,4]]','[[1,1],[2,0,"Sent"]]'])(
  "rejects unsafe sort batches without partial writes %s",async output=>{
    const state={folders:[{id:"r",name:"Receipts",description:""}],filed:[]};
    await expect(sortPage(state,[source],[{account:"a"}],async()=>output)).rejects.toThrow("batch");
    expect(state.filed).toEqual([]);
  }
);
test("no folders, unavailable account and repeated suggestions",async()=>{
  const state:MailState={folders:[],filed:[]};
  const unavailable={...source,id:"b",label:"Work",list:async()=>{throw Error("Unavailable");}};
  const result=await sortPage(state,[source,unavailable],[{account:"b"},{account:"a"}],async(_,input)=>{
    expect(input).not.toContain("NEVER SHARE");
    return '[[1,0,"Music"],[2,0,"Music"]]';
  });
  expect(result.failures).toEqual(["Work"]);
  expect(result.mail[0]).not.toHaveProperty("body");
  expect(state.folders).toHaveLength(0);
  expect(state.suggestions).toHaveLength(2);
  expect(state.filed).toHaveLength(0);
  const repeat=await sortPage(state,[source],[{account:"a"}],async()=>{throw Error("Unexpected AI");});
  expect(repeat.suggested).toBe(0);
});

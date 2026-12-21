import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash, randomBytes} from "node:crypto";
import {access, mkdtemp, rm, writeFile} from "node:fs/promises";
import {once} from "node:events";
import {execute,service} from "./server.mjs";

const payload={key:"test-only-droid-key",model:"gpt-6-luna",prompt:"hello"};
test("reject unpaired, oversized or unsupported turns before execution", async t=>{
  const token=randomBytes(32).toString("base64url");
  let count=0;
  const s=service(createHash("sha256").update(token).digest("base64url"), async data=>{
    count++;
    assert.deepEqual(data,payload);
    return {reply:"OK"};
  });
  s.listen(0,"127.0.0.1");
  await once(s,"listening");
  t.after(()=>s.close());
  const url="http://127.0.0.1:"+s.address().port;
  const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
  assert.equal((await fetch(url+"/ready")).status,401);
  assert.equal((await fetch(url+"/ready",{headers})).status,200);
  const call=(data,h=headers)=>fetch(url+"/reply",{method:"POST",headers:h,body:JSON.stringify(data)});
  assert.equal((await call(payload,{})).status,401);
  assert.equal((await call({...payload,model:"auto"})).status,400);
  assert.equal((await call({...payload,prompt:"x".repeat(520000)})).status,413);
  assert.equal(count,0);
  assert.deepEqual(await (await call(payload)).json(),{reply:"OK"});
  assert.equal(count,1);
});
test("CLI uses stdin in a fresh directory, has no server environment, and suppresses diagnostics",async t=>{
  const dir=await mkdtemp("/tmp/test-zenith-");
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const binary=dir+"/fake";
  await writeFile(binary,`#!${process.execPath}
const txt=require("node:fs").readFileSync(0,"utf8");
const args=process.argv.slice(2);
if(process.env.HOME!==process.cwd() || process.env.FACTORY_API_KEY!=="test-only-droid-key" ||
  !args.includes("--no-cloud-sync") || args[args.indexOf("--only-tools")+1]!=="TodoWrite" ||
  args.includes("hello") || process.env.ZENITH_TEST)process.exit(1);
if(txt==="fail"){console.error("authentication failed "+process.env.FACTORY_API_KEY);process.exit(1)}
console.log(JSON.stringify({type:"result",subtype:"success",result:process.cwd()}));`,{mode:0o700});
  process.env.ZENITH_TEST="private";
  t.after(()=>delete process.env.ZENITH_TEST);
  const call=prompt=>execute({...payload,prompt},AbortSignal.timeout(3000),binary);
  const a=await call("hello"), b=await call("hello");
  assert.match(a.reply,/^\/tmp\/zenith-/);
  assert.notEqual(a.reply,b.reply);
  await assert.rejects(access(a.reply));
  assert.deepEqual(await call("fail"),{error:"factory_key"});
});

test("Zenith pins the exact installer it offers in Settings",async()=>{
  const {readFile}=await import("node:fs/promises");
  const digest=createHash("sha256");
  for (const file of ["setup.sh","Dockerfile","server.mjs"])
    digest.update(await readFile(new URL(file,import.meta.url)));
  const source=await readFile(new URL("../zenith-droid/cloud-run.ts",import.meta.url),"utf8");
  assert.ok(source.includes(digest.digest("hex")));
});

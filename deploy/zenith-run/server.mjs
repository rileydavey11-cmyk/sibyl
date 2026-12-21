// Single-purpose Cloud Run process. No Factory credentials in deployment config.
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const models = new Set(["gpt-6-luna","claude-haiku-5-5","glm-5.3","kimi-k3.1-pro",
  "gpt-6.2-sol","claude-sonnet-5-5","claude-opus-5-5","gpt-6.3-astra"]);
function failure(reason) {
  if (/usage limit|quota|rate.limit|credits|429/i.test(reason)) return "factory_limit";
  if (/auth_error|authentication failed|invalid api key|unauthorized|401/i.test(reason)) return "factory_key";
  if (/permission denied|forbidden|403/i.test(reason)) return "factory_access";
  if (/model.*(unavailable|not found|unsupported)|invalid model/i.test(reason)) return "model_unavailable";
  return "cli_failed";
}

export async function execute({key, model, prompt}, signal, binary = "/usr/local/bin/droid") {
  const cwd = await mkdtemp("/tmp/zenith-");
  try {
    const settings = cwd + "/settings.json";
    await writeFile(settings, JSON.stringify({hooks:{hooksDisabled:true}}), { mode:0o600 });
    const args = ["exec", "--output-format", "json", "--model", model, "--only-tools", "TodoWrite",
      "--disable-builtin-skills", "--require-folder-trust", "--no-cloud-sync", "--no-telemetry", "--settings", settings];
    if (model === "gpt-6-luna") args.push("--reasoning-effort", "none");
    return await new Promise((resolve) => {
      const child = execFile(binary, args, {
        cwd, signal, timeout:75000, killSignal:"SIGKILL", maxBuffer:1024*1024,
        env:{ HOME:cwd, TMPDIR:cwd, PATH:"/usr/local/bin:/usr/bin:/bin", LANG:"C.UTF-8", FACTORY_API_KEY:key }
      }, (err, stdout, stderr) => {
        if (err?.killed || signal.aborted) return resolve({error:"timeout"});
        try {
          const out = JSON.parse(stdout);
          if (!err && out.type==="result" && out.subtype==="success" && !out.is_error &&
              typeof out.result==="string" && out.result.trim() && out.result.length<=64000 &&
              !out.result.includes(key)) return resolve({reply:out.result.trim()});
          return resolve({error:failure(String(out.error_code)+" "+String(out.result))});
        } catch {
          return resolve({error:failure(stderr)});
        }
      });
      child.stdin.on("error",()=>{}).end(prompt);
    });
  } finally {
    await rm(cwd, {recursive:true,force:true});
  }
}

export function service(hash, run=execute) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(hash ?? "")) throw Error("Missing Zenith pairing hash");
  let busy=false;
  return createServer({requestTimeout:15000,headersTimeout:10000}, async (req,res) => {
    const send=(status,data)=>{
      if (res.destroyed) return;
      res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});
      res.end(JSON.stringify(data));
    };
    const auth = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? "");
    if (!auth || !timingSafeEqual(createHash("sha256").update(auth[1]).digest(),Buffer.from(hash,"base64url")))
      return send(401,{error:"unpaired"});
    if (req.method==="GET" && req.url==="/ready") return send(200,{service:"zenith-inference",version:1});
    if (req.method!=="POST" || req.url!=="/reply" || req.headers["content-type"]!=="application/json")
      return send(400,{error:"invalid_request"});
    if (busy) return send(429,{error:"busy"});
    busy=true;
    const ac = new AbortController();
    res.on("close",()=>ac.abort());
    try {
      let size=0;
      const chunks=[];
      for await (const c of req) {
        size+=c.length;
        if (size>512000) return send(413,{error:"invalid_request"});
        chunks.push(c);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (!models.has(body?.model) || typeof body.key!=="string" || !/^[!-~]{12,1024}$/.test(body.key) ||
          typeof body.prompt!=="string" || !body.prompt.trim() || body.prompt.length>160000)
        return send(400,{error:"invalid_request"});
      const result=await run(body,ac.signal);
      send(result.error ? 502 : 200,result);
    } catch {
      send(400,{error:"invalid_request"});
    } finally { busy=false; }
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  service(process.env.ZENITH_TOKEN_HASH).listen(Number(process.env.PORT || 8080),"0.0.0.0");

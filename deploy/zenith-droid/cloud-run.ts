import { Failure } from "./factory";
import type { SiteEnv } from "./site";

export type RunTarget = { project: string; token: string };

// Only the configured Google OAuth project's deterministic Cloud Run URL.
// Never accept a host, callback or token from the browser.
export function runProject(env: SiteEnv) {
  return /^([0-9]{6,16})-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.exec(env.GOOGLE_CLIENT_ID?.trim() ?? "")?.[1];
}

export function setupCommand(project: string, verifier: string) {
  const digest = "b9339797268dff2edcda9b40323f7e258e38700b26a4a47dd0bcd258cba7c535";
  const source = "https://raw.githubusercontent.com/rileydavey11-cmyk/sibyl/feature/personal-projects/deploy/zenith-run";
  return '(set -e; cd "$(mktemp -d)"; for f in setup.sh Dockerfile server.mjs; do curl -fsS "' + source +
    '/$f" -o "$f"; done; cat setup.sh Dockerfile server.mjs | sha256sum | grep -q ^' + digest +
    ' || { echo "Installer changed. Refresh Zenith Settings."; exit 1; }; bash setup.sh ' + project + " " + verifier + ")";
}

export async function cloudRun(target: RunTarget, signal: AbortSignal, input?: {key:string;prompt:string;model:string}) {
  if (!/^\d{6,16}$/.test(target.project) || !/^[\w-]{43}$/.test(target.token)) throw new Failure("run_setup");
  const url = "https://zenith-inference-" + target.project + ".us-central1.run.app";
  const res = await fetch(url + (input ? "/reply" : "/ready"), {
    method:input ? "POST" : "GET", signal:AbortSignal.any([signal,AbortSignal.timeout(input ? 90000 : 22000)]),
    redirect:"manual", headers:{Authorization:"Bearer " + target.token, "Content-Type":"application/json"},
    body:input ? JSON.stringify(input) : undefined
  });
  if (res.status===429) throw new Failure("run_busy");
  if (res.status!==200 && res.status!==502) throw new Failure("run_setup");
  const data=await res.json().catch(()=>null) as {error?:string;reply?:string;service?:string;version?:number}|null;
  if (!input && res.ok && data?.service==="zenith-inference" && data.version===1) return "ready";
  if (input && res.ok && typeof data?.reply==="string" && data.reply.trim() && data.reply.length<=64000 &&
      !data.reply.includes(input.key) && !data.reply.includes(target.token)) return data.reply;
  if (input && data?.error && ["factory_key","factory_access","factory_limit","model_unavailable","timeout"].includes(data.error))
    throw new Failure(data.error);
  throw new Failure(input ? "cli_failed" : "run_setup");
}

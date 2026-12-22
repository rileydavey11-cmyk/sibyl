import { cloudRun, type RunTarget } from "./cloud-run";
import { bounded, factory, Failure, run, validId, type Turn } from "./factory";

// Factory's Execute API starts an agent with computer access. Only ever target
// an explicitly selected cloud computer. No default machine, repo or automatic tool permissions.
export type DroidGrant = { key: string; computerId: string } | { key: string; run: RunTarget };
export type DroidLink = { encrypted: string; name: string; mail: boolean; cloudRun?: boolean; blocked?: string;
  unverified?: string; receipt?: {turn:Turn; began:number; kind:"test"|"chat"|"activity"} };
export const models = [
  { id: "gpt-6-luna", label: "GPT-6 Luna", usageRatio: 0.05 },
  { id: "factory-auto", label: "Auto · Factory Router", upstreamModelId: "auto" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", usageRatio: 0.05 },
  { id: "glm-5.3", label: "GLM-5.3", usageRatio: 0.7 },
  { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro", usageRatio: 1 },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", usageRatio: 1 },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", usageRatio: 1 },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", usageRatio: 2 },
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", usageRatio: 4 }
].map(model => ({ ...model, description: "Factory remote" }));
export const availableModels = (cloudRun?:boolean) => cloudRun ? models.filter(m=>m.id!=="factory-auto") : models;
export const defaultModel = models[0]!.id;

export function droidError(e: unknown) {
  const messages: Record<string,string> = {
    run_setup: "Cloud Run isn’t paired. Run the setup command for this project, then check again.",
    run_busy: "Cloud Run is busy. Wait for the current request to finish.",
    cli_failed: "Droid couldn’t complete the request on Cloud Run. Check Factory usage and model access.",
    model_unavailable: "That model is unavailable. Try another Droid model.",
    factory_key: "Factory rejected this API key. Reconnect Droid in Settings.",
    factory_access: "Factory denied remote access. Check the key’s permissions and your organisation’s API access.",
    sessions_access: "Factory denied access to Droid sessions. Check Sessions API access with Factory before using Droid.",
    messages_access: "Factory blocked access to session messages. Ask Factory to enable the Sessions API for your organisation.",
    factory_limit: "Factory usage or rate limit reached. Check Usage in Factory before retrying.",
    no_test: "No matching Zenith test was found for this computer. No new prompt was sent.",
    computers_timeout: "Factory didn’t return the computer list. No prompt was sent.",
    execute_timeout: "Factory didn’t confirm the start. It may still run. Use Check last test before sending another prompt.",
    list_timeout: "Factory didn’t return this computer’s sessions. No prompt was sent.",
    search_timeout: "Factory didn’t return a saved test. No prompt was sent.",
    state_timeout: "Factory didn’t return the session status. Check the saved reply in Settings.",
    messages_timeout: "Factory didn’t return the session messages. Check the saved reply in Settings.",
    not_found: "Factory couldn’t find the cloud computer. Check it in Factory.",
    execute_rejected: "Factory declined this model or computer. Check the computer and try another model.",
    invalid_session: "Factory returned an unexpected session. No reply was saved.",
    timeout: "Droid timed out. The turn may still finish in Factory. Check there before retrying."
  };
  if (e instanceof Failure && messages[e.code]) return messages[e.code]!;
  if (e instanceof Error && ["TimeoutError","AbortError"].includes(e.name)) return messages.timeout!;
  return "Couldn’t reach Droid. Check Factory before retrying.";
}

type Computer = { id: string; name: string; providerType: string; status?: string; providerStatus?: string };
export async function cloudComputers(key: string, signal = new AbortController().signal) {
  const { computers } = await bounded(signal, 12000, "computers_timeout", async s =>
    await (await factory(key, "/computers", s)).json() as { computers: Computer[] });
  return computers.filter(c => validId(c.id) && typeof c.name === "string" && c.providerType &&
    c.providerType !== "byom" && (!c.status || c.status === "active") &&
    !["failed","terminated","terminating"].includes(c.providerStatus ?? ""))
    .map(c => ({ id: c.id, name: c.name.slice(0,100), state: c.providerStatus }));
}

export async function droidTurn(grant: DroidGrant, model: string, prompt: string, signal: AbortSignal, accepted?: (turn:Turn) => void) {
  if (!availableModels("run" in grant).some(m => m.id === model)) throw new Failure("model_unavailable");
  if ("run" in grant) return cloudRun(grant.run,signal,{key:grant.key,model,prompt});
  if (!validId(grant.computerId)) throw new Failure("execute_rejected");
  signal.throwIfAborted();
  const reply = await run(grant.key, {
    target: { kind: "computer", computerId: grant.computerId }, model: model==="factory-auto" ? "auto" : model,
    ...(model === defaultModel ? { reasoningEffort: "none" } : {}),
    prompt
  }, AbortSignal.any([signal, AbortSignal.timeout(accepted ? 360000 : 90000)]), grant.computerId, accepted);
  if (reply.length > 64000) throw new Failure("invalid_session");
  return reply;
}

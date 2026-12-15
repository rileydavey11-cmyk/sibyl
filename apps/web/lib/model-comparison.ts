import type { ModelOption } from "@open-gpt-live/protocol";

// Maintenance: update this snapshot and date together when Factory publishes new
// comparable trials. Use the best effort for each model on the SAME suite. Flag
// Droid Core membership from https://docs.factory.com/models, never from price.
// Sources: https://factory.com/enterprise-intelligence-index (11 Dec 2026)
//          https://docs.factory.com/pricing/individuals
// Only direct results belong here. Keep all proxy estimates separate below.
export const benchmarkDate = "11 Dec 2026";
const trials = [
  { droid: "gpt-6.3-astra", router: "openai/gpt-6.3-astra", pass: 54.1 },
  { droid: "gpt-6.2-astra", router: "openai/gpt-6.2-astra", pass: 52.5 },
  { droid: "gemini-4-neon", router: "google/gemini-4-neon", pass: 50.3 },
  { droid: "claude-opus-5-5", router: "anthropic/claude-opus-5.5", pass: 49.7 },
  { droid: "kimi-k3.1-pro", router: "moonshotai/kimi-k3.1-pro", pass: 45.9, core: "Kimi K3.1 Pro" },
  { droid: "claude-fable-5.2", router: "anthropic/claude-fable-5.2", pass: 45.4 },
  { droid: "gpt-6.2-sol", router: "openai/gpt-6.2-sol", pass: 41.5 },
  { droid: "gpt-6.1-sol", router: "openai/gpt-6.1-sol", pass: 39.3 },
  { droid: "gpt-6.1-terra", router: "openai/gpt-6.1-terra", pass: 38.3 },
  { droid: "claude-sonnet-5-5", router: "anthropic/claude-sonnet-5.5", pass: 38.3 },
  { droid: "glm-5.3", router: "z-ai/glm-5.3", pass: 32.2, core: "GLM-5.3" }
];

const reference = trials.filter((trial) => trial.core).sort((a, b) => b.pass - a.pass)[0]!;
export const powerReference = reference.core;

export function powerIndex(model: ModelOption): number | undefined {
  return measuredPower(model.upstreamModelId ?? model.id);
}

function measuredPower(id: string): number | undefined {
  const trial = trials.find((item) => item.droid === id || item.router === id.replace(/:free$/, ""));
  return trial ? Math.round(100 * trial.pass / reference.pass) : undefined;
}

export function formatUsage(ratio?: number): string {
  if (ratio === undefined || !Number.isFinite(ratio) || ratio < 0) return "";
  if (ratio > 0 && ratio < 0.001) return Number(ratio.toPrecision(1)) + "×";
  return Number(ratio.toFixed(3)) + "×";
}

// Last-resort ratios only for linked plans where Droid omits the managed twin.
// Review when https://docs.factory.com/models changes. Values are relative to
// GPT-6.2 Sol on 14 Dec 2026, never ChatGPT quota measurements or billing inputs.
const publishedRatios = new Map<string, number>([
  ["gpt-6.3-astra", 4], ["gpt-6.3-astra-fast", 8],
  ["gpt-6.2-astra", 4], ["gpt-6.2-astra-fast", 8], ["gpt-6.2-astra-ultrafast", 12],
  ["gpt-6-astra", 5], ["gpt-6.2-sol", 1], ["gpt-6.2-sol-fast", 2], ["gpt-6.2-sol-ultrafast", 3],
  ["gpt-6.1-sol", 1], ["gpt-6.1-sol-ultrafast", 6], ["gpt-6-sol", 1], ["gpt-6-sol-fast", 2],
  ["gpt-5.6-sol", 2.5], ["gpt-5.6-sol-fast", 5], ["gpt-6-luna", 0.05], ["gpt-6-luna-fast", 0.1],
  ["gpt-5.6-luna", 0.1], ["gpt-6.1-terra", 0.5], ["gpt-5.6-terra", 1],
  ["gpt-5.5", 2.5], ["gpt-5.5-fast", 6.25], ["gpt-5.5-pro", 15],
  ["gpt-5.4", 1.25], ["gpt-5.4-fast", 2.5], ["gpt-5.4-mini", 0.375], ["gpt-5.4-mini-fast", 0.75],
  ["gpt-5.3-codex", 0.875], ["gpt-5.3-codex-fast", 1.75], ["gpt-5.2", 0.875]
]);

// Explicit near-neighbours only. Retire a pair when trials cover the missing
// revision. Do not transfer scores between model tiers (e.g. Astra and Sol).
const powerProxies = new Map([
  ["gpt-6-astra", "gpt-6.2-astra"], ["gpt-6-sol", "gpt-6.1-sol"],
  ["claude-fable-5.1", "claude-fable-5.2"], ["claude-fable-5", "claude-fable-5.2"],
  ["claude-opus-5", "claude-opus-5-5"], ["claude-sonnet-5", "claude-sonnet-5-5"],
  ["glm-5.2", "glm-5.3"], ["claude-opus-4.7", "claude-opus-4.8"],
  ["gpt-5.6-sol", "gpt-6.1-sol"], ["gpt-5.5-pro", "gpt-5.5"], ["gpt-5.4-mini", "gpt-5-mini"],
  ["gpt-6.2-sol-pro", "gpt-6.2-sol"], ["gpt-6.2-astra-pro", "gpt-6.2-astra"],
  ["qwen3.8-max", "qwen3.8-max-0902"], ["qwen3.8-omni-flash", "qwen3.8-flash"],
  ["deepseek-v4.1-flash", "deepseek-v4.1-flash-1017"], ["nemotron-3-ultra", "nemotron-3-ultra-550b-a55b"],
  ["nemotron-3.5-super", "nemotron-3.5-super-vl"]
]);

function linkedId(model: ModelOption): string | undefined {
  // Some CLI versions expose only a plan-prefixed ID or a display name.
  const label = model.label.toLowerCase().replace(/\s*\(chatgpt(?: plan)?\)$/, "")
    .replace(/^.*?\bgpt[ -]?(?=\d)/, "gpt-").replace(/\s+mode$/, "")
    .replace(/ultra fast/g, "ultrafast").replace(/\s+/g, "-");
  const taggedId = model.id.match(/(?:^|[:/])(gpt-\d[a-z0-9.-]*)$/i)?.[1]?.toLowerCase();
  const upstream = model.upstreamModelId ?? taggedId;
  if (!upstream) return /^gpt-\d/.test(label) ? label : undefined;
  // A Fast entry can share its upstream model ID with the standard version.
  return [taggedId, label].find((id) => id === upstream + "-fast" || id === upstream + "-ultrafast") ?? upstream;
}

// Offline fallbacks from estimateModelPower on the 14 Dec 2026 OpenRouter
// catalogue. Refresh after recalibrating the fits in apps/gateway/src/scout.ts.
// Live benchmark estimates take precedence over this snapshot.
const offlinePower = new Map<string, number>([
  ["gpt-6-luna", 63], ["gpt-5.6-luna", 58], ["gpt-5.6-terra", 68],
  ["gpt-5.5", 69], ["gpt-5.4", 60], ["gpt-5.3-codex", 45], ["gpt-5.2", 53],
  ["gpt-5.1-codex-mini", 33], ["gpt-5-mini", 41],
  ["claude-haiku-5.5", 75], ["claude-haiku-4.5", 39], ["claude-opus-4.8", 68],
  ["claude-opus-4.6", 74], ["claude-opus-4.5", 64], ["claude-sonnet-4.6", 70],
  ["claude-sonnet-4.5", 53], ["gemini-3.1-pro-preview", 69], ["gemini-3.5-flash-lite", 44],
  ["gemini-3.5-flash", 71], ["gemini-3.7-flash", 79], ["gemini-3.8-flash", 72],
  ["gemini-4-hydrogen", 93], ["gemini-4-carbon", 101], ["gemini-4-argon", 90],
  ["glm-5.3-flash", 69], ["kimi-k3", 70], ["qwen3.8-flash", 63], ["qwen3.8-max-0902", 70],
  ["nemotron-3-ultra-550b-a55b", 44], ["nemotron-3.5-super-vl", 46],
  ["deepseek-v4.1-flash-1017", 72], ["minimax-m3", 57], ["minimax-m3.1-flash", 64],
  ["muse-spark-1.3", 82], ["muse-ember", 80], ["grok-4.7", 73], ["grok-4.6", 71],
  ["grok-4.5", 71], ["openrouter/free", 36]
]);

const vendors = new Map([
  ["gpt", "openai"], ["claude", "anthropic"], ["gemini", "google"], ["glm", "z-ai"],
  ["kimi", "moonshotai"], ["grok", "x-ai"], ["muse", "meta"], ["nemotron", "nvidia"],
  ["minimax", "minimax"], ["deepseek", "deepseek"], ["qwen", "qwen"]
]);

function estimatedPower(id: string, live: Record<string, number>): number | undefined {
  const base = id.replace(/:free$/, "").replace(/-(?:ultra)?fast$/, "");
  const exact = measuredPower(id) ?? measuredPower(base);
  if (exact !== undefined) return exact;
  const name = base.slice(base.lastIndexOf("/") + 1)
    .replace(/^(claude-\w+-\d+)-(\d)(?:-\d{8})?$/, "$1.$2");
  const vendor = vendors.get(name.match(/^[a-z]+/)?.[0] ?? "");
  const canonical = vendor ? vendor + "/" + name : base;
  const lookup = (key: string) => typeof live[key] === "number" ? live[key] : undefined;
  const proxy = powerProxies.get(name);
  return measuredPower(canonical) ?? lookup(id) ?? lookup(base) ?? lookup(canonical) ??
    offlinePower.get(base) ?? offlinePower.get(name) ??
    (proxy ? measuredPower(proxy) ?? offlinePower.get(proxy) : undefined);
}

export function modelFigures(model: ModelOption | undefined, droidModels: ModelOption[], live: Record<string, number> = {}) {
  if (!model) return { usage: "", power: "" };
  const linked = model.description === "ChatGPT plan";
  const remote = model.description === "Factory remote";
  const id = (remote ? model.upstreamModelId : linked ? linkedId(model) : model.id) ?? model.id;
  const peer = linked ? droidModels.find((m) => m.description === "Droid" && m.id === id) : undefined;
  const ratio = model.usageRatio ?? (linked || remote ? peer?.usageRatio ?? publishedRatios.get(id) : undefined);
  let score = estimatedPower(id, live);
  if (id === "auto" && score === undefined) {
    const scores = droidModels.filter((m) => m.description === "Droid" && m.id !== "auto")
      .map((m) => estimatedPower(m.id, live)).filter((n): n is number => n !== undefined)
      .sort((a, b) => a - b);
    const i = Math.floor(scores.length / 2);
    if (scores.length) score = Math.round((scores[i]! + scores[scores.length - 1 - i]!) / 2);
  }
  return { usage: formatUsage(ratio), power: score === undefined ? "" : String(score) };
}

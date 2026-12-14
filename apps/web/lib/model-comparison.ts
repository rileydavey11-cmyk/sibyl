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
  if (ratio === undefined || !Number.isFinite(ratio) || ratio < 0) return "—";
  if (ratio > 0 && ratio < 0.001) return "<0.001×";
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
  ["glm-5.2", "glm-5.3"]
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

export function modelFigures(model: ModelOption | undefined, droidModels: ModelOption[]) {
  if (!model) return { usage: "—", power: "—" };
  const linked = model.description === "ChatGPT plan";
  const id = linked ? linkedId(model) : model.id;
  const peer = linked && id ? droidModels.find((m) => m.description === "Droid" && m.id === id) : undefined;
  const proxyRatio = linked && id ? peer?.usageRatio ?? publishedRatios.get(id) : undefined;
  const usage = model.usageRatio === undefined && proxyRatio !== undefined
    ? "≈" + formatUsage(proxyRatio) : formatUsage(model.usageRatio);

  const base = (id ?? model.id).replace(/:free$/, "");
  const exact = linked ? measuredPower(base) : powerIndex(model);
  if (exact !== undefined) return { usage, power: String(exact) };
  const standard = base.replace(/-(?:ultra)?fast$/, "");
  const family = standard.replace(/^(?:openai|anthropic|z-ai)\//, "");
  const referenceId = powerProxies.get(family) ?? standard;
  const estimate = measuredPower(referenceId);
  return { usage, power: estimate === undefined ? "—" : "≈" + estimate };
}

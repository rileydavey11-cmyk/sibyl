import type { ModelOption } from "@open-gpt-live/protocol";

// Maintenance: update this snapshot and date together when Factory publishes new
// comparable trials. Use the best effort for each model on the SAME suite. Flag
// Droid Core membership from https://docs.factory.com/models, never from price.
// Sources: https://factory.com/enterprise-intelligence-index (11 Dec 2026)
//          https://docs.factory.com/pricing/individuals
// Never infer performance from cost, a similar name, or a different benchmark.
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
  const id = model.upstreamModelId ?? model.id;
  const trial = trials.find((item) => item.droid === id || item.router === id.replace(/:free$/, ""));
  return trial ? Math.round(100 * trial.pass / reference.pass) : undefined;
}

export function formatUsage(ratio?: number): string {
  if (ratio === undefined || !Number.isFinite(ratio) || ratio < 0) return "—";
  if (ratio > 0 && ratio < 0.001) return "<0.001×";
  return Number(ratio.toFixed(3)) + "×";
}

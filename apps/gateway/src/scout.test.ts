import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { estimateModelPower, applyTypicalPricing, rankCandidates, scoreAll, scoutModels, textUsageRatios, typicalPriceRatio, type OpenRouterModel, type ScoutCandidate } from "./scout.js";

const now = Date.parse("2026-11-09T00:00:00Z");
const created = Math.floor(now / 1000) - 30 * 86_400;
const ui = (elo: number) => ({ design_arena: [{ arena: "models", category: "uicomponent", elo }, { arena: "models", category: "dataviz", elo }] });
const chat = (id: string, prompt: number, completion: number, extra: Partial<OpenRouterModel> = {}): OpenRouterModel => ({
  id, name: `Vendor: ${id.split("/")[1]}`, created, context_length: 200_000,
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  pricing: { prompt: String(prompt), completion: String(completion) }, supported_parameters: ["max_tokens"], ...extra
});
const catalog: OpenRouterModel[] = [
  chat("cheap/listener", 1e-7, 4e-7, { architecture: { input_modalities: ["text", "audio"], output_modalities: ["text"] } }),
  chat("pricey/listener", 3e-6, 1.5e-5, { architecture: { input_modalities: ["text", "audio"], output_modalities: ["text"] }, supported_parameters: ["reasoning"] }),
  chat("smart/brain", 3e-6, 1.5e-5, { benchmarks: ui(1400) }),
  chat("value/brain", 3e-7, 1.2e-6, { benchmarks: ui(1250) }),
  chat("weak/brain", 2e-7, 8e-7, { benchmarks: ui(1000) }),
  chat("nobench/brain", 1e-8, 1e-8),
  chat("free/brain:free", 0, 0, { benchmarks: ui(1300) }),
  chat("old/brain", 1e-7, 1e-7, { benchmarks: ui(1500), created: created - 900 * 86_400 }),
  chat("~alias/brain", 1e-7, 1e-7, { benchmarks: ui(1500) }),
  { id: "openai/gpt-4o-mini-transcribe", name: "OpenAI: Mini", created, pricing: { prompt: "0.00000125", completion: "0.000005" }, architecture: { input_modalities: ["audio"], output_modalities: ["transcription"] } },
  { id: "openai/whisper-1", name: "OpenAI: Whisper", created, pricing: { prompt: "0.0001", completion: "0" }, architecture: { input_modalities: ["audio"], output_modalities: ["transcription"] } },
  { id: "randomco/stt", name: "x", created, pricing: { prompt: "0.000001", completion: "0" }, architecture: { input_modalities: ["audio"], output_modalities: ["transcription"] } },
  { id: "eleven/eleven-v3", name: "ElevenLabs: v3", created, description: "supports inline audio tags", pricing: { prompt: "0.00008", completion: "0" }, architecture: { output_modalities: ["speech"] }, supported_voices: ["george", "sarah"], benchmarks: { design_arena: [{ arena: "models", category: "text-to-speech", elo: 1450 }] } },
  { id: "tiny/tts", name: "Tiny: TTS", created, pricing: { prompt: "0.0000006", completion: "0" }, architecture: { output_modalities: ["speech"] }, supported_voices: ["af_heart"] },
  { id: "novoice/tts", name: "x", created, pricing: { prompt: "0.000001", completion: "0" }, architecture: { output_modalities: ["speech"] }, supported_voices: [] }
];

test("candidates are filtered per role with costs and quality", () => {
  const ranked = rankCandidates(catalog, { allowFree: false, now });
  const ids = (role: string) => ranked.filter((c) => c.role === role).map((c) => c.id).sort();
  assert.deepEqual(ids("voice"), ["cheap/listener", "pricey/listener"]);
  // Brains need UI benchmarks; free, stale and alias models are excluded.
  assert.deepEqual(ids("llm"), ["smart/brain", "value/brain", "weak/brain"]);
  assert.deepEqual(ids("stt"), ["openai/gpt-4o-mini-transcribe", "openai/whisper-1"]);
  assert.deepEqual(ids("tts"), ["eleven/eleven-v3", "tiny/tts"]);
  const v3 = ranked.find((c) => c.id === "eleven/eleven-v3")!;
  assert.equal(v3.emotionTags, true);
  assert.equal(v3.defaultVoice, "sarah");
  assert.equal(v3.label, "v3");
  // whisper: $0.0001/s × 6 s
  assert.equal(ranked.find((c) => c.id === "openai/whisper-1")!.costPerTurn.toFixed(6), "0.000600");
  // reasoning-capable voice models get low effort + latency routing
  // reasoning-capable voice models try reasoning off first, routed for latency
  assert.deepEqual(ranked.find((c) => c.id === "pricey/listener")!.params, { reasoning: { enabled: false }, provider: { sort: "latency" } });
});

test("strategies trade cost against benchmark quality", () => {
  const scored = scoreAll(rankCandidates(catalog, { allowFree: false, now }));
  const top = (strategy: "cheapest" | "balanced" | "fastest" | "best") =>
    scored.filter((c) => c.role === "llm").sort((a, b) => b.scores[strategy] - a.scores[strategy])[0]!.id;
  assert.equal(top("best"), "smart/brain");
  assert.equal(top("cheapest"), "weak/brain");
  assert.equal(top("balanced"), "value/brain");
});

test("scout builds presets, defaults and a cache without probing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  const cacheFile = join(dir, "scout.json");
  let fetches = 0;
  const fetchImpl = (async () => {
    fetches += 1;
    return new Response(JSON.stringify({ data: catalog }));
  }) as typeof fetch;
  const options = { baseUrl: "https://x/api/v1", apiKey: "k", probe: false, cacheFile, fetchImpl, now: () => now };
  const result = await scoutModels({ ...options, strategy: "balanced" });
  assert.equal(result.defaults.llmModel, "value/brain");
  assert.equal(result.catalog.presets?.length, 4);
  const best = result.catalog.presets!.find((p) => p.id === "best")!;
  assert.equal(best.settings.llmModel, "smart/brain");
  assert.equal(best.settings.ttsModel, "eleven/eleven-v3");
  assert.ok(result.catalog.llm[0]!.description!.includes("/100 turns"));
  assert.equal(result.llmParams["pricey/listener"]?.provider !== undefined, true);
  assert.ok(existsSync(cacheFile));
  // Second run is served from the cache.
  const again = await scoutModels({ ...options, strategy: "cheapest" });
  assert.equal(fetches, 3); // text + speech + transcription listings, then cached
  assert.equal(again.defaults.llmModel, "weak/brain");
  assert.deepEqual(again.catalog.powerEstimates, result.catalog.powerEstimates);
});

test("usage ratios use equal token counts and live Sol prices, even outside the ranked shortlist", () => {
  const sol = chat("openai/gpt-6.2-sol", 1e-6, 5e-6);
  const twice = chat("twice", 2e-6, 1e-5);
  const missing = { id: "missing", pricing: { completion: "0" } };
  assert.deepEqual(textUsageRatios([twice]), {});
  assert.deepEqual(textUsageRatios([sol, twice, chat("free", 0, 0), missing]), {
    "openai/gpt-6.2-sol": 1, twice: 2, free: 0
  });
});

test("typicalPriceRatio is median over cheapest provider, capped and ignoring single providers", () => {
  const ep = (prompt: number, completion = prompt * 4) => ({ pricing: { prompt: String(prompt), completion: String(completion) } });
  assert.equal(typicalPriceRatio([ep(1e-7)]), undefined);
  assert.equal(typicalPriceRatio([ep(1e-7), ep(2e-7), ep(4e-7)])!.toFixed(2), "2.00");
  assert.equal(typicalPriceRatio([ep(1e-8), ep(1e-6), ep(1e-6)]), 10);
  assert.equal(typicalPriceRatio([ep(0), ep(1e-7)]), undefined);
});

test("applyTypicalPricing reprices every chat and voice candidate, not only the first few", async () => {
  const scores = { cheapest: 0, balanced: 0, fastest: 0, best: 0 };
  const candidates: ScoutCandidate[] = [
    ...Array.from({ length: 20 }, (_, i) => ({ role: "llm" as const, id: `v/llm-${i}`, label: `llm ${i}`, costPerTurn: 0.001, scores })),
    { role: "voice", id: "v/voice", label: "voice", costPerTurn: 0.002, scores },
    { role: "tts", id: "v/tts", label: "tts", costPerTurn: 0.003, scores }
  ];
  const requested: string[] = [];
  const fetchImpl = (async (url: string) => {
    requested.push(url);
    const endpoints = [1e-7, 3e-7, 3e-7].map((p) => ({ pricing: { prompt: String(p), completion: String(p) } }));
    return new Response(JSON.stringify({ data: { endpoints } }), { status: 200 });
  }) as unknown as typeof fetch;
  const out = await applyTypicalPricing(candidates, { apiKey: "k", baseUrl: "https://or.test/api/v1", fetchImpl }, () => undefined);
  assert.equal(requested.length, 21);
  assert.equal(out.find((c) => c.id === "v/llm-19")!.costPerTurn.toFixed(4), "0.0030");
  assert.equal(out.find((c) => c.id === "v/voice")!.costPerTurn.toFixed(4), "0.0060");
  assert.equal(out.find((c) => c.id === "v/tts")!.costPerTurn, 0.003);
});

test("Power estimates combine usable benchmark signals and score the Free pool by its median", () => {
  const arena = Array.from({ length: 5 }, (_, i) => ({ arena: "models", category: String(i), elo: 1250 }));
  const intelligence = { intelligence_index: 30 };
  const scores = estimateModelPower([
    { id: "a", benchmarks: { artificial_analysis: intelligence } },
    { id: "a:free" },
    { id: "b:free", benchmarks: { design_arena: arena } },
    { id: "c", benchmarks: { artificial_analysis: intelligence, design_arena: arena } },
    { id: "sparse", benchmarks: { design_arena: arena.slice(0, 3), artificial_analysis: { intelligence_index: null } } }
  ]);
  assert.deepEqual(scores, { a: 66, "b:free": 70, c: 68, "openrouter/free": 68 });
});

import { expect, test } from "vitest";
import { formatUsage, modelFigures, powerIndex } from "./model-comparison";

test("power uses comparable results and the best tested Core model, with exact aliases", () => {
  const score = (id: string) => powerIndex({ id, label: "" });
  expect(score("kimi-k3.1-pro")).toBe(100);
  expect(score("openai/gpt-6.2-sol")).toBe(90);
  expect(score("gpt-6.3-astra")).toBe(118);
  expect(score("z-ai/glm-5.3:free")).toBe(70);
  expect(powerIndex({ id: "plan:123", upstreamModelId: "gpt-6.2-sol", label: "Sol" })).toBe(90);
  expect(score("gpt-6.2-sol-fast")).toBeUndefined();
  expect(score("openrouter/free")).toBeUndefined();
});

test("distinguish zero, unknown and low usage without rounding paid models to free", () => {
  expect(formatUsage(0)).toBe("0×");
  expect(formatUsage()).toBe("");
  expect(formatUsage(0.0001)).toBe("0.0001×");
  expect(formatUsage(0.56 / 0.8)).toBe("0.7×");
});

const astra = { id: "gpt-6.3-astra", description: "Droid", label: "GPT-6.3 Astra", usageRatio: 4 };
const linked = { id: "plan:123", description: "ChatGPT plan", label: "GPT-6.3 Astra", upstreamModelId: astra.id };

test("linked plans prefer the live Droid twin, then the dated reference, without overriding direct rates", () => {
  expect(modelFigures(astra, [astra])).toEqual({ usage: "4×", power: "118" });
  expect(modelFigures(linked, [astra])).toEqual({ usage: "4×", power: "118" });
  expect(modelFigures(linked, [{ ...astra, usageRatio: 3.5 }]).usage).toBe("3.5×");
  expect(modelFigures(linked, []).usage).toBe("4×");
  expect(modelFigures({ ...linked, usageRatio: 0 }, [astra]).usage).toBe("0×");
  expect(modelFigures({ ...linked, description: "Custom", upstreamModelId: undefined }, [astra]).usage).toBe("");
});

test("recognise linked display names and speeds without treating standard and Fast as the same rate", () => {
  const fast = { ...linked, label: "GPT-6.3 Astra Fast Mode (ChatGPT)" };
  expect(modelFigures(fast, [astra])).toEqual({ usage: "8×", power: "118" });
  expect(modelFigures(fast, [{ ...astra, id: astra.id + "-fast", usageRatio: 7 }]).usage).toBe("7×");
  expect(modelFigures({ ...linked, upstreamModelId: undefined, label: "GPT-6.2 Sol Ultra Fast" }, []).usage).toBe("3×");
  expect(modelFigures({ ...linked, id: "chatgpt-plan:gpt-6.3-astra-fast" }, [astra]).usage).toBe("8×");
  expect(modelFigures({ ...linked, upstreamModelId: undefined, label: "Unknown" }, [astra])).toEqual({ usage: "", power: "" });
});

test("nearby versions get power estimates, without borrowing a different provider's price", () => {
  expect(modelFigures({ id: "gpt-6-astra", label: "GPT-6 Astra" }, [])).toEqual({ usage: "", power: "114" });
  expect(modelFigures({ id: "openai/gpt-6.3-astra", label: "Astra" }, [astra])).toEqual({ usage: "", power: "118" });
  expect(modelFigures({ id: "glm-5.3-flash", label: "Flash" }, []).power).toBe("69");
});

test("live estimates fill gaps across providers without replacing Factory results or adding prefixes", () => {
  const scores = { "openai/gpt-6-luna": 65, "openai/gpt-6.3-astra": 101, "google/new": 59 };
  expect(modelFigures({ ...linked, upstreamModelId: "gpt-6-luna" }, [], scores)).toEqual({ usage: "0.05×", power: "65" });
  expect(modelFigures(linked, [astra], scores)).toEqual({ usage: "4×", power: "118" });
  expect(modelFigures({ id: "google/new", label: "New" }, [], scores).power).toBe("59");
  expect(modelFigures({ id: "claude-opus-4-5-20251101", label: "Opus" }, []).power).toBe("64");
  expect(modelFigures({ id: "gpt-5.4-mini-fast", label: "Mini" }, []).power).toBe("41");
});

test("automatic routing uses the median of known managed models and skips unscored choices", () => {
  const auto = { id: "auto", label: "Auto", description: "Droid" };
  const sol = { id: "gpt-6.2-sol", label: "Sol", description: "Droid" };
  expect(modelFigures(auto, [auto, linked, astra, sol]).power).toBe("104");
  expect(modelFigures(auto, [auto]).power).toBe("");
});

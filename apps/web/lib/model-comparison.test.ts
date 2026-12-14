import { expect, test } from "vitest";
import { formatUsage, powerIndex } from "./model-comparison";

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
  expect(formatUsage()).toBe("—");
  expect(formatUsage(0.0001)).toBe("<0.001×");
  expect(formatUsage(0.56 / 0.8)).toBe("0.7×");
});

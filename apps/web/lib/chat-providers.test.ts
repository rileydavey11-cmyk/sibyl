import { expect, test } from "vitest";
import { chatProviders, providerLocked } from "./chat-providers";

const caps = { provider: "openrouter", genUi: false, tts: false, realtimeStt: false };

test("each chat provider needs its own connection, even with a saved Droid model", () => {
  for (const openrouter of [true, false]) {
    for (const droid of [true, false]) {
      const current = { ...caps, droidModel: "Saved", chatProviders: { openrouter, droid } };
      expect(chatProviders.map(id => providerLocked(current, id))).toEqual([!openrouter, !droid]);
      expect(providerLocked(current)).toBe(!openrouter);
    }
  }
});

test("older gateways and keyless compatible servers keep their existing selections", () => {
  expect(providerLocked(caps)).toBe(false);
  expect(providerLocked(caps, "droid")).toBe(true);
  expect(providerLocked({ ...caps, droidModel: "Droid default" }, "droid")).toBe(false);
  expect(providerLocked({ ...caps, provider: "openai-compatible" })).toBe(false);
});

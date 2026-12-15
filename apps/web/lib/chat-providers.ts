import type { SessionCapabilities, SessionSettings } from "@open-gpt-live/protocol";

export const chatProviders = ["openrouter", "droid"] as const;

export function providerLocked(
  capabilities: SessionCapabilities | null,
  provider: SessionSettings["chatProvider"] = "openrouter"
): boolean {
  // Compatible servers have their own configuration, including keyless local models.
  if (capabilities?.provider !== "openrouter") return false;
  if (capabilities.chatProviders) return capabilities.chatProviders[provider] !== true;
  // A previous gateway only advertised a Droid model when the bridge was enabled.
  return provider === "droid" && !capabilities.droidModel;
}

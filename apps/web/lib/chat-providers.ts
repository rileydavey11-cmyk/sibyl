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

export function openRouterStatus(caps: SessionCapabilities | null | undefined): string {
  switch (caps?.openRouterCheck) {
    case "ready": return "Connected to OpenRouter Free.";
    case "missing": return "The Cloudflare Worker has no OPENROUTER_API_KEY secret.";
    case "format": return "Check OPENROUTER_API_KEY in Cloudflare. Paste only the full key starting with sk-or-.";
    case "rejected": return "OpenRouter refused this key. Check its access or replace it in Cloudflare.";
    case "busy": return "OpenRouter is rate limiting checks. Try again in a minute.";
    case "unreachable": return "Couldn’t verify OpenRouter. Retry in Settings.";
    default: return "Checking OpenRouter…";
  }
}

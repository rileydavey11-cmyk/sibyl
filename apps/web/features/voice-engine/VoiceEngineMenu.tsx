"use client";

/**
 * The voice engine rows of the composer's model menu: Sibyl voice and GPT
 * Realtime with their price per minute, so "premium" is clear where models
 * are picked. Reads the session from the gateway context.
 */
import { useAppSession } from "../../lib/app-session";
import { useGateway } from "../../lib/gateway";
import { activeEngine, perMinute, realtimeModelOf, unavailableText } from "./engines";

export function useVoiceEngineMenuItems() {
  const { settings, capabilities } = useGateway();
  const { can } = useAppSession();
  const capability = capabilities?.voiceEngines;
  if (!capability || !can("models.choose")) return null;
  const engine = activeEngine(settings, capability);
  const model = realtimeModelOf(settings, capability);
  const blocked = unavailableText(capability);
  const rows = [
    { id: "sibyl" as const, label: "Zenith voice", price: perMinute(capability.sibylUsdPerMinute), disabled: false },
    { id: "gpt-realtime" as const, label: "GPT Realtime · Premium", price: model ? perMinute(model.usdPerMinute) : undefined, disabled: !capability.realtime.available }
  ];
  return { rows, active: engine, blocked };
}

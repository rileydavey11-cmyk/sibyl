"use client";

import { EmptyState } from "../components/ui";
import { useGateway } from "../lib/gateway";

/** Shown when the gateway isn't reachable yet. */
export function OfflineHint() {
  const { connected, status } = useGateway();
  if (connected) return null;
  return (
    <p className="screenOffline" role="status">
      {status === "connecting" || status === "reconnecting" ? "Connecting to Zenith…" : "Zenith is offline. Changes are paused until it reconnects."}
    </p>
  );
}

export function NoAccess({ what }: { what: string }) {
  return (
    <EmptyState title={`You don't have access to ${what}`}>
      <p>Ask a workspace owner or admin if you need it.</p>
    </EmptyState>
  );
}

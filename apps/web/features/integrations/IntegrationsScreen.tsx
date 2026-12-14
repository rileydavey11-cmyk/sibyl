"use client";

import { useEffect, useState } from "react";
import type { IntegrationsState } from "@open-gpt-live/protocol";
import { Button, Muted, Notice, Stack } from "../../components/ui";
import { disconnect, fetchIntegrations, startConnect } from "./api";
import { ConnectorGlyph } from "./glyphs";

const groups = ["gmail_read", "gmail_draft", "gmail_send", "calendar_read"];

export function ConnectGoogle({ reconnect = false }: { reconnect?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function connect() {
    if (busy) return;
    if (location.protocol !== "https:" && location.hostname !== "localhost") {
      setError("Connect Google once on the Mac at http://localhost:3000 or use your Zenith server’s HTTPS address.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await startConnect("google", { scope: "personal", groups });
      if (!result.authorizeUrl) throw new Error("Google sign-in unavailable.");
      // Stay in the same browser session on iPhone. The server returns to Mail after consent.
      window.location.assign(result.authorizeUrl);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <div>
      <Button variant="primary" disabled={busy} onClick={() => void connect()}>
        <ConnectorGlyph id="google" size={18} />
        {busy ? "Connecting…" : reconnect ? "Reconnect Google" : "Connect Google"}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function IntegrationsScreen() {
  const [state, setState] = useState<IntegrationsState>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const reload = () =>
      fetchIntegrations()
        .then((data) => {
          if (live) {
            setState(data);
            setError("");
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    void reload();
    window.addEventListener("focus", reload);
    return () => {
      live = false;
      window.removeEventListener("focus", reload);
    };
  }, []);
  const linked = state?.connections.filter((c) => c.mine && c.scope === "personal") ?? [];
  const google = linked.find((c) => c.connectorId === "google");
  const ready =
    google?.status === "connected" &&
    !google.needsConsent.length &&
    groups.every((g) => google.groups.includes(g)) &&
    google.groups.length === groups.length;
  return (
    <Stack gap={16}>
      {error && <Notice tone="danger">{error}</Notice>}
      {!state && !error && <Muted>Loading…</Muted>}
      {state && !ready && <ConnectGoogle reconnect={!!google} />}
      {linked.map((c) => (
        <Stack key={c.id} gap={8}>
          <strong>{c.account || c.connectorId}</strong>
          <Muted>
            {c.connectorId === "google" ? "Gmail and Calendar" : c.connectorId} · {c.status}
          </Muted>
          {c.canManage && (
            <div>
              <Button
                disabled={busy}
                onClick={async () => {
                  if (!confirm("Disconnect " + (c.account || c.connectorId) + " from Zenith?")) return;
                  setBusy(true);
                  try {
                    await disconnect(c.id);
                    setState(await fetchIntegrations());
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Disconnect
              </Button>
            </div>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

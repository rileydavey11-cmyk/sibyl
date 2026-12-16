"use client";

import { useEffect, useState } from "react";
import { MailPage } from "../features/personal/Mail";
import { AgendaPage } from "../features/personal/Agenda";
import { AgentsScreen } from "../screens/AgentsScreen";
import { useGateway } from "../lib/gateway";
import type { Place } from "../lib/routes";
import { useShell } from "./AppFrame";
import { ScreenFrame } from "./ScreenFrame";
import { Button, ButtonLink, Card, Input, Muted, Stack } from "./ui";
import { FreeUsageBar } from "./FreeUsageBar";
import { providerLocked, openRouterStatus } from "../lib/chat-providers";

const services = {
  meetings: ["Meetings", "Meeting rooms and recordings need the media server."],
  library: ["Library", "File generation and storage are not connected."],
  inbox: ["Notifications", "Background notifications are not connected."]
} as const;

/** Keep unavailable services explicit on the Workers deployment. */
export function CloudWorkspace({ place }: { place: Exclude<Place, "chat"> }) {
  if (place === "mail") return <MailPage />;
  if (place === "agents") return <AgentsScreen />;
  if (place === "calendar" || place === "daily") return <AgendaPage key={place} daily={place === "daily"} />;
  if (place !== "settings") {
    const [title, message] = services[place];
    return (
      <ScreenFrame title={title}>
        <Card>
          <Muted>{message}</Muted>
        </Card>
      </ScreenFrame>
    );
  }
  return <CloudSettings />;
}

type Connections = {
  owner: boolean;
  canRestore: boolean;
  googleReady: boolean;
  google: string | null;
  googleError: boolean;
  router: "personal" | "server" | null;
  invites?: { email: string; active: boolean }[];
};
const notices: Record<string, string> = {
  invited: "Address approved. Share your Zenith link with them privately.",
  removed: "Workspace access removed.",
  invalid: "Check the address. It may already have access.",
  restored: "Using the original OpenRouter connection.",
  google: "Google connected. Open Mail or Calendar to see your updates.",
  openrouter: "OpenRouter connected.",
  cancelled: "Connection cancelled. Your accounts are unchanged.",
  failed: "Couldn’t finish connecting. Approve all requested permissions and try again.",
  expired: "Connection expired. Try again in the same browser.",
  disconnected: "Disconnected from Zenith. You can also revoke access with the provider.",
  setup: "Google sign-in needs one-time setup by the app owner."
};
const endpoint = "/gateway/api/connect/";
function Connect({ action, label, confirmText }: { action: string; label: string; confirmText?: string }) {
  return (
    <form
      method="post"
      action={endpoint + action}
      onSubmit={(e) => {
        if (confirmText && !confirm(confirmText)) e.preventDefault();
      }}
    >
      <Button type="submit" variant={confirmText ? "secondary" : "primary"}>
        {label}
      </Button>
    </form>
  );
}
function CloudSettings() {
  const gateway = useGateway();
  const shell = useShell();
  const [accounts, setAccounts] = useState<Connections>();
  const [notice, setNotice] = useState("");
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    const status = new URLSearchParams(location.search).get("connection");
    if (status && Object.hasOwn(notices, status)) {
      setNotice(notices[status]!);
      history.replaceState(null, "", location.pathname);
    }
    setOrigin(location.origin);
    void fetch("/gateway/api/connections", { signal: abort.signal, cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401 || response.redirected) {
          location.replace("/");
          return;
        }
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!abort.signal.aborted) setAccounts(data);
      })
      .catch(() => {
        if (!abort.signal.aborted) setNotice("Couldn’t load accounts. Refresh or sign in again.");
      });
    return () => abort.abort();
  }, []);
  const ready = gateway.connected && gateway.capabilities && !providerLocked(gateway.capabilities);
  return (
    <ScreenFrame title="Settings">
      <Stack gap={16}>
        {notice && <div role="status">{notice}</div>}
        <Card>
          <Stack gap={12}>
            <strong>OpenRouter · Free</strong>
            <Muted>
              {gateway.connected
                ? openRouterStatus(gateway.capabilities)
                : "Waiting for the workspace connection…"}
            </Muted>
            {ready && (
              <FreeUsageBar
                quota={gateway.usage?.freeRequests}
                connected={!!ready}
                refresh={gateway.requestUsage}
              />
            )}
            {accounts && (
              <>
                <Connect
                  action="openrouter/start"
                  label={accounts.router ? "Change OpenRouter account" : "Connect OpenRouter"}
                />
                {accounts.router && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <Button disabled={!gateway.connected} onClick={gateway.requestUsage}>
                      Check connection
                    </Button>
                    <Connect
                      action="openrouter/disconnect"
                      label="Disconnect"
                      confirmText="Disconnect OpenRouter from this workspace? Chat will be locked until reconnected."
                    />
                  </div>
                )}
                {accounts.canRestore && accounts.router !== "server" && (
                  <Connect
                    action="openrouter/default"
                    label="Use original server key"
                    confirmText="Switch back to the owner's original OpenRouter connection?"
                  />
                )}
              </>
            )}
            <Muted>Droid is locked until remote access is available.</Muted>
          </Stack>
        </Card>
        <Card>
          <Stack gap={12}>
            <strong>Gmail &amp; Google Calendar</strong>
            {accounts && (
              <>
                <Muted>
                  {accounts.google || "Read mail, send messages, save drafts and view calendar events."}
                </Muted>
                {accounts.googleReady ? (
                  <Connect
                    action="google/start"
                    label={accounts.google || accounts.googleError ? "Reconnect Google" : "Connect Google"}
                  />
                ) : (
                  <Muted>Google sign-in needs one-time setup by the app owner.</Muted>
                )}
                {accounts.google && <ButtonLink href="/mail">Open Mail</ButtonLink>}
                {(accounts.google || accounts.googleError) && (
                  <Connect
                    action="google/disconnect"
                    label="Disconnect Google"
                    confirmText="Remove this Google connection and Zenith mail folders? Your Gmail messages and Google events will stay in Google."
                  />
                )}
                {accounts.owner && !accounts.googleReady && (
                  <details style={{ overflowWrap: "anywhere" }}>
                    <summary>Set up Google for Zenith</summary>
                    <p>
                      Enable Gmail and Calendar in{" "}
                      <a href="https://console.cloud.google.com/apis/dashboard" target="_blank" rel="noreferrer">
                        Google Cloud
                      </a>
                      . Create a web OAuth client with these redirect addresses.
                    </p>
                    <p>
                      {origin}
                      {endpoint}signin
                    </p>
                    <p>
                      {origin}
                      {endpoint}google
                    </p>
                    <p>
                      Save GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as Worker secrets in Cloudflare. Add your
                      email as a test user while testing.
                    </p>
                  </details>
                )}
              </>
            )}
          </Stack>
        </Card>
        {accounts?.owner && (
          <Card>
            <Stack gap={12}>
              <strong>Who can sign in</strong>
              <Muted>
                Approve a Gmail or Google Workspace address, then share the app link. Each person gets their own
                private workspace. No email is sent.
              </Muted>
              {!accounts.googleReady && <Muted>Invited people can sign in once Google is set up.</Muted>}
              <form action={endpoint + "invite"} method="post">
                <Stack gap={8}>
                  <Input
                    name="email"
                    type="email"
                    aria-label="Google email"
                    placeholder="Google email"
                    required
                    maxLength={254}
                  />
                  <Button type="submit">Allow access</Button>
                </Stack>
              </form>
              {accounts.invites?.map(({ email, active }) => (
                <form
                  key={email}
                  action={endpoint + "remove"}
                  method="post"
                  onSubmit={(e) => {
                    if (!confirm("Remove access for " + email + "?")) e.preventDefault();
                  }}
                >
                  <input type="hidden" name="email" value={email} />
                  <div style={{ overflowWrap: "anywhere" }}>
                    {email} · {active ? "Active" : "Invited"}
                  </div>
                  <Button type="submit" size="sm">
                    Remove access
                  </Button>
                </form>
              ))}
            </Stack>
          </Card>
        )}
        <Card>
          <Stack gap={12}>
            <strong>Personal workspace</strong>
            <Button onClick={shell.toggleTheme}>Use {shell.themeMode === "dark" ? "light" : "dark"} theme</Button>
            <form action="/logout" method="post">
              <Button type="submit">Sign out</Button>
            </form>
          </Stack>
        </Card>
      </Stack>
    </ScreenFrame>
  );
}

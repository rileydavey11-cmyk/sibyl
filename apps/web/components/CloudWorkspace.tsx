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
import type { ActivitySettings } from "@open-gpt-live/protocol";
import { ActivityModels, MonthlyUsage, PlanLimits } from "./DroidUsage";
import { DroidConnection, type DroidStatus } from "./DroidConnection";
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
  microsoftReady: boolean;
  mailAccounts: {
    slot: string;
    provider: "google" | "microsoft";
    email: string | null;
    permissions?: { mail: boolean; compose: boolean; calendar: boolean };
  }[];
  googleNotice?: string;
  droid?: DroidStatus;
  droidPending?: string;
  activitySettings?: ActivitySettings;
  runProject?: string;
  runCommand?: string;
  router: "personal" | "server" | null;
  invites?: { email: string; active: boolean }[];
};
const notices: Record<string, string> = {
  invited: "Address approved. Share your Zenith link with them privately.",
  removed: "Workspace access removed.",
  invalid: "Check the address. It may already have access.",
  linked: "Factory computer linked. No prompt was sent. OpenRouter remains selected.",
  droid: "Droid connected. Select a model in Ask Me.",
  modelsSaved: "Model choices saved.",
  mailSaved: "Mail provider updated.",
  restored: "Using the original OpenRouter connection.",
  google: "Google connected.",
  partial: "Google connected with limited access. You can reconnect to add permissions.",
  unchanged:
    "Your connection is unchanged. Reconnect with the same address and permissions, or add another account.",
  limit: "You can connect up to ten accounts. Disconnect one to add another.",
  msSetup: "The Zenith owner needs to enable Microsoft 365 first.",
  msPending: "Waiting for Microsoft to finish connecting.",
  msDenied: "Microsoft access was declined or cancelled. Your organisation may require admin approval.",
  msFailed:
    "Couldn’t connect Outlook. Check that you chose a work account and approved access. Your organisation may require admin approval.",
  permissions: "Google didn’t grant access to read Gmail or view Calendar. Choose at least one to connect.",
  offline: "Google didn’t allow ongoing access. Reconnect and approve access to keep your account connected.",
  exchange: "Google couldn’t complete the exchange. Start again and use the latest Google window.",
  client: "Google rejected Zenith’s credentials. The app owner needs to check the Google connection.",
  profile:
    "Zenith couldn’t open this Gmail mailbox. Check that the account has Gmail and the app has Gmail access.",
  pending: "Waiting for Google to finish. If you’ve closed Google, tap Connect Google to start again.",
  openrouter: "OpenRouter connected.",
  cancelled: "Connection cancelled. Your accounts are unchanged.",
  failed: "Zenith couldn’t finish connecting. Please try again.",
  expired: "Connection expired. Try again in the same browser.",
  disconnected: "Disconnected from Zenith. You can also revoke access with the provider.",
  setup: "Google sign-in needs one-time setup by the app owner."
};
const endpoint = "/gateway/api/connect/";
function Connect({
  action,
  label,
  confirmText,
  account
}: {
  action: string;
  label: string;
  confirmText?: string;
  account?: string;
}) {
  return (
    <form
      method="post"
      action={endpoint + action}
      onSubmit={(e) => {
        if (confirmText && !confirm(confirmText)) e.preventDefault();
      }}
    >
      {account && <input type="hidden" name="account" value={account} />}
      <Button
        type="submit"
        size={account ? "sm" : "md"}
        variant={account || confirmText ? "secondary" : "primary"}
      >
        {label}
      </Button>
    </form>
  );
}
function CloudSettings() {
  const gateway = useGateway();
  const shell = useShell();
  const [accounts, setAccounts] = useState<Connections>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    const status = new URLSearchParams(location.search).get("connection");
    const message = status && Object.hasOwn(notices, status) ? notices[status] : "";
    if (message) history.replaceState(null, "", location.pathname);
    setOrigin(location.origin);
    let abort: AbortController | undefined;
    async function load(initial = false) {
      if (document.hidden) return;
      abort?.abort();
      abort = new AbortController();
      const controller = abort;
      const { signal } = controller;
      setLoadFailed(false);
      const timeout = window.setTimeout(() => {
        if (signal.aborted) return;
        controller.abort();
        setLoadFailed(true);
      }, 15000);
      try {
        const response = await fetch("/gateway/api/connections", { signal, cache: "no-store" });
        if (response.status === 401 || response.redirected) {
          location.replace("/");
          return;
        }
        if (!response.ok) throw Error();
        const data: Connections = await response.json();
        if (signal.aborted) return;
        setAccounts(data);
        const saved = data.googleNotice;
        setNotice((initial && message) || (saved && Object.hasOwn(notices, saved) && notices[saved]) || "");
      } catch {
        if (!signal.aborted) setLoadFailed(true);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load(true);
    const resume = () => void load();
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) resume();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", restore);
    return () => {
      abort?.abort();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  const linked = accounts?.mailAccounts ?? [];
  const google = linked.some((row) => row.provider === "google");
  const ready = gateway.connected && gateway.capabilities && !providerLocked(gateway.capabilities);
  return (
    <ScreenFrame title="Settings">
      <Stack gap={16}>
        {notice && <div role="status">{notice}</div>}
        {loadFailed && <>
          <div role="alert">Couldn’t refresh account settings. Check your connection and try again.</div>
          <Button onClick={() => location.reload()}>Reload Settings</Button>
        </>}
        <Card>
          <Stack gap={12}>
            <strong>Mail &amp; calendars</strong>
            {accounts && (
              <>
                {linked.map(({ provider, slot, email, permissions }) => {
                  const name = provider === "google" ? "Google" : "Microsoft 365";
                  const missing = permissions
                    ? [
                        !permissions.mail && "reading mail",
                        !permissions.compose && "sending and drafts",
                        !permissions.calendar && "calendar events"
                      ].filter(Boolean)
                    : [];
                  return (
                    <div key={slot} style={{ overflowWrap: "anywhere" }}>
                      <Stack gap={8}>
                        <div>{email || (email === null ? "Connection unavailable" : "Google Calendar")}</div>
                        <Muted>
                          {name}
                          {missing.length ? " · No access to " + missing.join(", ") : ""}
                        </Muted>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {email !== null &&
                            (provider === "google" ? accounts.googleReady : accounts.microsoftReady) && (
                              <Connect action={provider + "/start"} account={slot} label="Reconnect" />
                            )}
                          <Connect
                            action={provider + "/disconnect"}
                            account={slot}
                            label="Disconnect"
                            confirmText={
                              "Disconnect " +
                              (email || name) +
                              " from Zenith? Its filed previews will be removed. Your messages, calendars and other accounts will stay intact."
                            }
                          />
                        </div>
                      </Stack>
                    </div>
                  );
                })}
                {accounts.googleReady ? (
                  <Connect
                    action="google/add"
                    label={google ? "Add another Gmail account" : "Connect Google"}
                  />
                ) : (
                  <Muted>Google requires setup by the Zenith owner.</Muted>
                )}
                {accounts.microsoftReady ? (
                  <Connect
                    action="microsoft/add"
                    label={
                      linked.some((row) => row.provider === "microsoft")
                        ? "Add another Outlook account"
                        : "Connect Microsoft 365"
                    }
                  />
                ) : accounts.owner ? (
                  <details style={{ overflowWrap: "anywhere" }}>
                    <summary>Set up Microsoft 365 / Outlook</summary>
                    <p>
                      Register Zenith once in{" "}
                      <a
                        href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Microsoft Entra
                      </a>
                      . Choose accounts in any organisational directory. Use this Web redirect URI.
                    </p>
                    <p style={{ userSelect: "all" }}>
                      {origin}
                      {endpoint}microsoft
                    </p>
                    <p>
                      Use delegated Microsoft Graph permissions User.Read, Mail.ReadWrite, Mail.Send and
                      Calendars.ReadBasic. Request offline_access for reconnecting.
                    </p>
                    <p>
                      Save the application ID as MICROSOFT_CLIENT_ID and the client secret value as
                      MICROSOFT_CLIENT_SECRET in Cloudflare’s production Worker secrets. Your employer may
                      require approval.
                    </p>
                  </details>
                ) : (
                  <Muted>Microsoft 365 requires setup by the Zenith owner.</Muted>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {linked.some((row) => row.email && row.permissions?.mail !== false) && (
                    <ButtonLink href="/mail">Open Mail</ButtonLink>
                  )}
                  {linked.some((row) => row.email !== null && row.permissions?.calendar !== false) && (
                    <ButtonLink href="/calendar">Open Calendar</ButtonLink>
                  )}
                </div>
                {accounts.owner && !accounts.googleReady && (
                  <details style={{ overflowWrap: "anywhere" }}>
                    <summary>Set up Google for Zenith</summary>
                    <p>
                      Enable Gmail and Calendar in{" "}
                      <a
                        href="https://console.cloud.google.com/apis/dashboard"
                        target="_blank"
                        rel="noreferrer"
                      >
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
                      confirmText="Disconnect OpenRouter from this workspace?"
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
          </Stack>
        </Card>
        {accounts && <DroidConnection acceptedName={accounts.droidPending} project={accounts.runProject} setupCommand={accounts.runCommand} link={accounts.droid} active={gateway.settings?.chatProvider === "droid"} />}
        {accounts?.droid && !accounts.droid.blocked && <PlanLimits />}
        {accounts && <MonthlyUsage factory={!!accounts.droid && !accounts.droid.blocked && !accounts.droid.cloudRun} />}
        {accounts?.droid && !accounts.droid.blocked && accounts.activitySettings &&
          <ActivityModels settings={accounts.activitySettings} cloudRun={accounts.droid.cloudRun} />}
        {accounts?.owner && (
          <Card>
            <Stack gap={12}>
              <strong>Who can sign in</strong>
              <Muted>
                Approve a Gmail or Google Workspace address, then share the app link. Each person gets their
                own private workspace. No email is sent.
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
            <Button onClick={shell.toggleTheme}>
              Use {shell.themeMode === "dark" ? "light" : "dark"} theme
            </Button>
            <form action="/logout" method="post">
              <Button type="submit">Sign out</Button>
            </form>
          </Stack>
        </Card>
      </Stack>
    </ScreenFrame>
  );
}

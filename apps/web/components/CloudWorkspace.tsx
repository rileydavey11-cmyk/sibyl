"use client";

import { AgendaPage } from "../features/personal/Agenda";
import { AgentsScreen } from "../screens/AgentsScreen";
import { useGateway } from "../lib/gateway";
import type { Place } from "../lib/routes";
import { useShell } from "./AppFrame";
import { ScreenFrame } from "./ScreenFrame";
import { Button, Card, Muted, Stack } from "./ui";
import { FreeUsageBar } from "./FreeUsageBar";
import { providerLocked, openRouterStatus } from "../lib/chat-providers";

const services = {
  mail: ["Mail", "Google and Outlook are not connected to this workspace."],
  meetings: ["Meetings", "Meeting rooms and recordings need the media server."],
  library: ["Library", "File generation and storage are not connected."],
  inbox: ["Notifications", "Background notifications are not connected."],
} as const;

/** Keep unavailable services explicit on the Workers deployment. */
export function CloudWorkspace({ place }: { place: Exclude<Place, "chat"> }) {
  const gateway = useGateway();
  const shell = useShell();
  if (place === "agents") return <AgentsScreen />;
  if (place === "calendar" || place === "daily") return <AgendaPage key={place} daily={place === "daily"} />;
  if (place !== "settings") {
    const [title, message] = services[place];
    return <ScreenFrame title={title}><Card><Muted>{message}</Muted></Card></ScreenFrame>;
  }
  const ready = gateway.connected && gateway.capabilities && !providerLocked(gateway.capabilities);
  return <ScreenFrame title="Settings">
    <Stack gap={16}>
      <Card>
        <Stack gap={12}>
          <strong>Personal workspace</strong>
          <Muted>Chats, projects, events and tasks are saved on Cloudflare.</Muted>
          <Button onClick={shell.toggleTheme}>Use {shell.themeMode === "dark" ? "light" : "dark"} theme</Button>
          <form action="/logout" method="post"><Button type="submit">Sign out</Button></form>
        </Stack>
      </Card>
      <Card>
        <Stack gap={12}>
          <strong>OpenRouter · Free</strong>
          <Muted>{gateway.connected ? openRouterStatus(gateway.capabilities) : "Waiting for the workspace connection…"}</Muted>
          {ready && <FreeUsageBar quota={gateway.usage?.freeRequests} connected={!!ready} refresh={gateway.requestUsage} />}
          <Button disabled={!gateway.connected} onClick={gateway.requestUsage}>Check connection</Button>
          <strong>Droid · Locked</strong>
          <Muted>Remote Droid is not connected.</Muted>
        </Stack>
      </Card>
    </Stack>
  </ScreenFrame>;
}

"use client";

import type { ReactNode } from "react";
import { useGateway } from "../lib/gateway";
import type { Place } from "../lib/routes";
import { useShell } from "./AppFrame";
import { ScreenFrame } from "./ScreenFrame";
import { Button, Card, Muted, Stack } from "./ui";
import { FreeUsageBar } from "./FreeUsageBar";
import { providerLocked } from "../lib/chat-providers";

const services = {
  mail: ["Mail", "Google and Outlook are not connected to this workspace."],
  meetings: ["Meetings", "Meeting rooms and recordings need the media server."],
  library: ["Library", "File generation and storage are not connected."],
  inbox: ["Notifications", "Background notifications are not connected."],
  agents: ["Agents", "Agent execution is not connected."]
} as const;

/** Keep unavailable services explicit on the Workers deployment. */
export function CloudWorkspace({place,children}:{place:Place;children:ReactNode}) {
  const gateway = useGateway();
  const shell = useShell();
  if (place === "calendar" || place === "daily" || place === "chat") return <>{children}</>;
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
          <Muted>{ready ? "Connected. Only free models can answer here." : "Locked. Check the OPENROUTER_API_KEY secret in Cloudflare."}</Muted>
          {ready && <FreeUsageBar quota={gateway.usage?.freeRequests} connected={!!ready} refresh={gateway.requestUsage} />}
          <Button disabled={!gateway.connected} onClick={gateway.requestUsage}>Check connection</Button>
          <strong>Droid · Locked</strong>
          <Muted>Remote Droid is not connected.</Muted>
        </Stack>
      </Card>
    </Stack>
  </ScreenFrame>;
}

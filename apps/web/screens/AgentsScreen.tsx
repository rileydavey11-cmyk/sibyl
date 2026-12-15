"use client";

import { useRouter } from "next/navigation";
import { ScreenFrame } from "../components/ScreenFrame";
import { openWorkspace } from "../components/WorkspaceLink";
import { AgentsScreen as AgentsFeature } from "../features/agents";
import { useAppSession } from "../lib/app-session";
import { useGateway } from "../lib/gateway";
import { paths } from "../lib/routes";
import { NoAccess, OfflineHint } from "./ScreenStatus";

export function AgentsScreen() {
  const router = useRouter();
  const { agents, catalog } = useGateway();
  const session = useAppSession();
  const allowed = session.can("agents.use") || session.can("agents.create");
  return (
    <ScreenFrame
      title="Agents"
      subtitle={process.env.NEXT_PUBLIC_ZENITH_WORKER === "1"
        ? "Private chat agents use your instructions and saved notes when you message them in Ask Me."
        : "Teammates you build: their own look, voice, access and way of working. They learn as they go, and you stay in control of what they can do."}
    >
      <OfflineHint />
      {allowed ? (
        <AgentsFeature
          agents={agents}
          catalog={catalog}
          onChat={(agentId) => {
            agents.select(agentId);
            if (!openWorkspace(paths.newChat)) router.push(paths.newChat);
          }}
        />
      ) : (
        <NoAccess what="agents" />
      )}
    </ScreenFrame>
  );
}

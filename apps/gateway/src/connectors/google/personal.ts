import { googleConnector } from "./index.js";
import type { ConnectorDefinition } from "../types.js";

// This is the Google definition installed by Zenith. Keep the upstream Workspace
// definition separate so new Workspace groups never expand personal consent.
const scopes: Record<string, string> = {
  gmail_read: "gmail.readonly",
  gmail_draft: "gmail.compose",
  gmail_send: "gmail.compose", // Google includes sending in the compose grant.
  calendar_read: "calendar.readonly"
};
if (googleConnector.auth.kind !== "oauth2") throw new Error("Google requires OAuth");
export const personalGoogle: ConnectorDefinition = {
  id: "google",
  name: "Google",
  vendor: "Google",
  description: "Gmail and Google Calendar",
  edition: "oss",
  auth: {
    ...googleConnector.auth,
    baseScopes: [],
    authorizeParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "false" }
  },
  apiBases: { gmail: "https://gmail.googleapis.com", calendar: "https://www.googleapis.com" },
  apiHosts: ["gmail.googleapis.com", "www.googleapis.com"],
  groups: googleConnector.groups
    .filter((g) => Object.hasOwn(scopes, g.id))
    .map((g) => ({
      ...g,
      defaultEnabled: true,
      scopes: ["https://www.googleapis.com/auth/" + scopes[g.id]]
    })),
  actions: googleConnector.actions.filter((a) => Object.hasOwn(scopes, a.group)),
  setup: { ...googleConnector.setup, steps: [] },
  async identify(ctx) {
    const profile = await ctx.http.get<{ emailAddress: string }>(ctx.base("gmail") + "/gmail/v1/users/me/profile");
    return { account: profile.emailAddress };
  }
};

// A server behind the standard Zenith proxy needs only its canonical app URL.
// Never infer a public OAuth destination from an incoming Host header.
export function googleGateway(env: NodeJS.ProcessEnv): string | undefined {
  const explicit = env.SIBYL_PUBLIC_GATEWAY_URL?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  const app = env.SIBYL_APP_URL?.trim().replace(/\/+$/, "");
  if (!app?.startsWith("https://")) return undefined;
  return app + "/gateway";
}

export function personalCallbackAllowed(uri: string, configured?: string) {
  const path = "/api/connectors/oauth/callback";
  const base = configured?.trim().replace(/\/+$/, "");
  if (!base || base === "http://localhost:8787") return uri === "http://localhost:8787" + path;
  try {
    const url = new URL(base);
    return (
      uri === base + path &&
      url.protocol === "https:" &&
      url.hostname.includes(".") &&
      !/^[\d.]+$/.test(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      base === url.origin + url.pathname.replace(/\/+$/, "")
    );
  } catch {
    return false;
  }
}

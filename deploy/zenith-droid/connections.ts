import type { SiteEnv } from "./site";

export type MailProvider = "google" | "microsoft";
export type Provider = MailProvider | "openrouter";
// Older grants were saved only when all three permissions were present.
export type MailGrant = {
  subject?: string;
  email: string;
  refresh: string;
  access: string;
  expires: number;
  permissions?: { mail: boolean; compose: boolean; calendar: boolean };
};
export class GoogleIssue extends Error {
  constructor(readonly reason: "client" | "exchange" | "permissions" | "offline" | "profile") {
    super(reason);
  }
}
export type Flow = { state: string; verifier: string; expires: number; browser: string; target?: string };
export const callback = "/gateway/api/connect/";
export const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
export const redirect = (location: string, cookie?: string) =>
  new Response(null, {
    status: 303,
    headers: { ...noStore, Location: location, ...(cookie ? { "Set-Cookie": cookie } : {}) }
  });
export const googleReady = (env: SiteEnv) =>
  !!(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
export const microsoftReady = (env: SiteEnv) =>
  !!(env.MICROSOFT_CLIENT_ID?.trim() && env.MICROSOFT_CLIENT_SECRET?.trim());
const microsoftOAuth = "https://login.microsoftonline.com/organizations/oauth2/v2.0/";
const microsoftScopes = "offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadBasic";
const utf8 = new TextEncoder();
export const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
export async function hash(text: string) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", utf8.encode(text))).toString("base64url");
}

// Bind each encrypted value to its workspace and purpose. A new random IV
// is required on every write, including token refreshes.
async function vault(env: SiteEnv, workspace: string, purpose: string) {
  const seed = env.ZENITH_CONNECTIONS_KEY || env.ZENITH_PASSWORD;
  if (!seed || seed.length < 20) throw Error("Connection storage unavailable");
  const root = await crypto.subtle.importKey("raw", utf8.encode(seed), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: utf8.encode("zenith:connections:v1"),
      info: utf8.encode(JSON.stringify([workspace, purpose]))
    },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}
export async function seal(env: SiteEnv, workspace: string, purpose: string, data: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await vault(env, workspace, purpose),
    utf8.encode(JSON.stringify(data))
  );
  return Buffer.concat([iv, new Uint8Array(ciphertext)]).toString("base64url");
}
export async function unseal<T>(env: SiteEnv, workspace: string, purpose: string, value: string): Promise<T> {
  const bytes = Buffer.from(value, "base64url");
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12) },
    await vault(env, workspace, purpose),
    bytes.subarray(12)
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

const googleScopes = ["gmail.readonly", "gmail.compose", "calendar.events.readonly"].map(
  (s) => "https://www.googleapis.com/auth/" + s
);
export async function consent(env: SiteEnv, origin: string, provider: Provider | "signin", flow: Flow) {
  const pkce = { code_challenge: await hash(flow.verifier), code_challenge_method: "S256" };
  if (provider === "openrouter") {
    // OpenRouter returns code to the supplied callback URL. Put state in the path.
    return (
      "https://openrouter.ai/auth?" +
      new URLSearchParams({
        ...pkce,
        key_label: "Zenith",
        callback_url: origin + callback + "openrouter/" + flow.state
      })
    );
  }
  if (provider === "microsoft") {
    if (!microsoftReady(env)) throw Error("Microsoft unavailable");
    return (
      microsoftOAuth +
      "authorize?" +
      new URLSearchParams({
        ...pkce,
        client_id: env.MICROSOFT_CLIENT_ID!.trim(),
        redirect_uri: origin + callback + provider,
        response_type: "code",
        response_mode: "query",
        prompt: "select_account",
        state: flow.state,
        scope: microsoftScopes
      })
    );
  }
  if (!googleReady(env)) throw Error("Google unavailable");
  const login = provider === "signin";
  return (
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      ...pkce,
      client_id: env.GOOGLE_CLIENT_ID!.trim(),
      redirect_uri: origin + callback + provider,
      response_type: "code",
      state: flow.state,
      include_granted_scopes: "false",
      scope: login ? "openid email" : googleScopes.join(" "),
      access_type: login ? "online" : "offline",
      prompt: login ? "select_account" : "select_account consent"
    })
  );
}

// Keep response bodies, URLs and credentials out of chat and diagnostics.
export class ProviderError extends Error {
  constructor(readonly status: number, readonly limited = status === 429) {
    super("Provider unavailable");
  }
}
export async function remote<T>(url: string, init: RequestInit = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000), ...init, redirect: "manual" });
  if (!r.ok && url === "https://oauth2.googleapis.com/token") {
    const failure = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new GoogleIssue(failure?.error === "invalid_client" ? "client" : "exchange");
  }
  if (!r.ok) {
    if (r.status === 403) {
      const info = await r.json().catch(() => null) as { error?: { errors?: { reason?: string }[] } } | null;
      const reason = info?.error?.errors?.[0]?.reason ?? "";
      throw new ProviderError(403, /^(userRateLimitExceeded|rateLimitExceeded|quotaExceeded)$/.test(reason));
    }
    await r.body?.cancel().catch(() => {});
    throw new ProviderError(r.status);
  }
  return (await r.json()) as T;
}
export async function routerKey(code: string, verifier: string) {
  const { key } = await remote<{ key: string }>("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" })
  });
  if (typeof key !== "string" || !/^sk-or-[!-~]{15,290}$/.test(key)) throw Error("Invalid key");
  const info = await remote<{ data?: object }>("https://openrouter.ai/api/v1/key", {
    headers: { Authorization: "Bearer " + key }
  });
  if (!info.data || !Object.keys(info.data).length) throw Error("Key unavailable");
  return key;
}
async function grant(env: SiteEnv, params: Record<string, string>) {
  if (!googleReady(env)) throw Error("Google unavailable");
  const token = await remote<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  }>("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      ...params,
      client_id: env.GOOGLE_CLIENT_ID!.trim(),
      client_secret: env.GOOGLE_CLIENT_SECRET!.trim()
    })
  });
  if (!token.access_token || !(token.expires_in > 0)) throw new GoogleIssue("exchange");
  return token;
}
export async function googleLogin(env: SiteEnv, origin: string, code: string, verifier: string) {
  const token = await grant(env, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: origin + callback + "signin"
  });
  // Fetch identity directly from Google with the server-exchanged access token.
  const user = await remote<{ email: string; email_verified: boolean; sub: string; hd?: string }>(
    "https://openidconnect.googleapis.com/v1/userinfo",
    { headers: { Authorization: "Bearer " + token.access_token } }
  );
  if (
    !user.sub ||
    user.email_verified !== true ||
    !user.email ||
    (!user.hd && !user.email.endsWith("@gmail.com"))
  )
    throw Error("Google-managed address required");
  return { email: user.email.toLowerCase(), subject: await hash("google:" + user.sub) };
}
export async function googleConnect(
  env: SiteEnv,
  origin: string,
  code: string,
  verifier: string
): Promise<MailGrant> {
  const token = await grant(env, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: origin + callback + "google"
  });
  const granted = new Set(token.scope?.split(/\s+/));
  const [mail, compose, calendar] = googleScopes.map((scope) => granted.has(scope));
  if (!mail && !calendar) throw new GoogleIssue("permissions");
  if (!token.refresh_token) throw new GoogleIssue("offline");
  let email = "";
  if (mail) {
    const profile = await remote<{ emailAddress?: string }>(
      "https://gmail.googleapis.com/gmail/v1/users/me/profile",
      { headers: { Authorization: "Bearer " + token.access_token } }
    ).catch(() => null);
    if (!profile?.emailAddress) throw new GoogleIssue("profile");
    email = profile.emailAddress;
  }
  return {
    email,
    permissions: { mail: !!mail, compose: !!mail && !!compose, calendar: !!calendar },
    access: token.access_token,
    refresh: token.refresh_token,
    expires: Date.now() + 1000 * token.expires_in
  };
}
export async function refreshGoogle(env: SiteEnv, google: MailGrant): Promise<MailGrant> {
  const token = await grant(env, { grant_type: "refresh_token", refresh_token: google.refresh });
  return {
    ...google,
    access: token.access_token,
    refresh: token.refresh_token || google.refresh,
    expires: Date.now() + 1000 * token.expires_in
  };
}

async function microsoftGrant(env: SiteEnv, params: Record<string, string>) {
  if (!microsoftReady(env)) throw Error("Microsoft unavailable");
  const grant = await remote<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  }>(microsoftOAuth + "token", {
    method: "POST",
    body: new URLSearchParams({
      ...params,
      client_id: env.MICROSOFT_CLIENT_ID!.trim(),
      client_secret: env.MICROSOFT_CLIENT_SECRET!.trim(),
      scope: microsoftScopes
    })
  });
  if (!grant.access_token || !(grant.expires_in > 0)) throw Error("Microsoft authorization failed");
  const scopes = new Set(
    grant.scope
      ?.toLowerCase()
      .split(/\s+/)
      .map((s) => s.replace(/^https:\/\/graph\.microsoft\.com\//, ""))
  );
  if (!["user.read", "mail.readwrite", "mail.send", "calendars.readbasic"].every((s) => scopes.has(s)))
    throw Error("Missing Microsoft permissions");
  return {
    access: grant.access_token,
    refresh: grant.refresh_token,
    expires: Date.now() + grant.expires_in * 1000
  };
}

export async function microsoftConnect(
  env: SiteEnv,
  origin: string,
  code: string,
  verifier: string
): Promise<MailGrant> {
  const token = await microsoftGrant(env, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: origin + callback + "microsoft"
  });
  if (!token.refresh) throw Error("Missing offline access");
  const profile = await remote<{ id: string; mail?: string; userPrincipalName?: string }>(
    "https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName",
    { headers: { Authorization: "Bearer " + token.access } }
  );
  const email = profile.mail || profile.userPrincipalName;
  if (!profile.id || !email) throw Error("Missing Microsoft identity");
  return { ...token, refresh: token.refresh, email, subject: profile.id };
}

export async function refreshMicrosoft(env: SiteEnv, previous: MailGrant): Promise<MailGrant> {
  const next = await microsoftGrant(env, { grant_type: "refresh_token", refresh_token: previous.refresh });
  return { ...previous, ...next, refresh: next.refresh || previous.refresh };
}

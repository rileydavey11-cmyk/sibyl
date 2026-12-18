import {
  callback,
  consent,
  googleLogin,
  googleReady,
  hash,
  random,
  redirect,
  seal,
  unseal,
  type Flow
} from "./connections";
/** Only the static client and sign-in page are public. The Worker does not
 * create a first visitor account or put the server key in a WebSocket URL. */
export interface SiteEnv {
  ZENITH_PASSWORD?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
  ZENITH_CONNECTIONS_KEY?: string;
  OPENROUTER_API_KEY?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  PERSONAL?: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(request: Request): Promise<Response> };
  };
}

const cookieName = "__Host-zenith";
const lifetime = 30 * 86400;
const utf8 = new TextEncoder();
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  // Same-site form posts must retain their Origin for the checks below.
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin"
};
const json = (body: object, status = 200) => Response.json(body, { status, headers });
const configured = (password?: string): password is string =>
  !!password && password.length >= 20 && password.length <= 256;

async function sign(password: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, utf8.encode(value));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function authenticated(password: string | undefined, token: string) {
  if (!configured(password) || !/^\d{13}\.[0-9a-f]{64}$/.test(token)) return false;
  const [expires, mac] = token.split(".");
  return Number(expires) > Date.now() && same(mac!, await sign(password, "zenith-v1:" + expires));
}

function entrance(ready: boolean, failed = false, google = false, issue?: string | null) {
  const notice =
    issue === "invite"
      ? "This Google account hasn't been invited."
      : issue
        ? "Sign-in did not finish. Try again in the same browser."
        : "";
  const login =
    ready && google
      ? `<form action="/gateway/api/connect/signin" method="post"><button>Sign in with Google</button></form><p>For invited accounts</p>`
      : "";
  const form = ready
    ? `<form action="/unlock" method="post">
    <input type="text" name="username" value="Zenith" autocomplete="username" hidden>
    <input type="password" name="password" autocomplete="current-password" placeholder="Workspace password" aria-label="Workspace password" required maxlength="256">
    ${failed ? '<p role="alert">Check your workspace password.</p>' : ""}
    <button>Sign in as owner</button></form>`
    : "<p>This workspace is private and hasn't been activated yet.</p>";
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Zenith</title>
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Zenith">
  <link rel="apple-touch-icon" href="/apple-icon.png"><link rel="manifest" href="/manifest.webmanifest">
  <style>body{margin:0;display:grid;place-items:center;min-height:100dvh;text-align:center;background:linear-gradient(#fff,#efeffc 42%,#fff 77%);color:#141524;font:17px system-ui}main{width:min(84vw,340px)}img{border-radius:24%}h1{letter-spacing:-.055em}input,button{display:block;width:100%;box-sizing:border-box;border:1px solid #dadde8;padding:15px;border-radius:16px;font:inherit}button{background:#5149bc;color:white;margin-top:12px;font-weight:600;cursor:pointer}p{color:#62667a;line-height:1.5}</style>
  <main><img src="/apple-icon.png" width="74" height="74" alt=""><h1>Zenith</h1>${login}${form}<p role="status">${notice}</p></main></html>`,
    {
      status: failed ? 401 : 200,
      headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self'; manifest-src 'self'; style-src 'unsafe-inline'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'; base-uri 'none'"
      }
    }
  );
}

async function session(password: string | undefined, token: string) {
  if (!configured(password)) return;
  // Keep the owner's existing v1 session until normal expiry.
  if (await authenticated(password, token)) return "owner";
  if (!/^\d{13}\.(owner|[\w-]{43})\.[\w-]{43}\.[\w-]{43}\.[a-f0-9]{64}$/.test(token)) return;
  const [expires, id, epoch, nonce, mac] = token.split(".");
  if (
    Number(expires) > Date.now() &&
    same(mac!, await sign(password, "zenith-v2:" + [expires, id, epoch, nonce].join(".")))
  )
    return id;
}
function cookie(name: string, value: string, seconds: number) {
  return name + "=" + value + "; Max-Age=" + seconds + "; Path=/; Secure; HttpOnly; SameSite=Lax";
}
async function signedIn(password: string, id: string, epoch = random()) {
  const body = [Date.now() + lifetime * 1000, id, epoch, random()].join(".");
  return redirect("/", cookie(cookieName, body + "." + (await sign(password, "zenith-v2:" + body)), lifetime));
}
function object(env: SiteEnv, id: string) {
  return env.PERSONAL!.get(env.PERSONAL!.idFromName(id));
}
function internal(env: SiteEnv, id: string, action: string, body: object) {
  return object(env, id).fetch(
    new Request("https://internal/" + action, { method: "POST", body: JSON.stringify(body) })
  );
}
const loginCookie = "__Host-zenith-login";
async function googleSignIn(request: Request, env: SiteEnv, password: string) {
  const url = new URL(request.url);
  if (!env.PERSONAL || !googleReady(env)) return redirect("/?signin=unavailable");
  if (request.method === "POST") {
    const flow = { verifier: random(), state: random(), expires: Date.now() + 600000, browser: url.origin };
    const value = await seal(env, "auth", "signin", flow);
    return redirect(await consent(env, url.origin, "signin", flow), cookie(loginCookie, value, 600));
  }
  const clear = cookie(loginCookie, "", 0);
  try {
    const value = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-zenith-login=([^;]+)/)?.[1];
    const code = url.searchParams.get("code");
    if (!value || !code || code.length > 4096) throw Error();
    const flow = await unseal<Flow>(env, "auth", "signin", value);
    if (flow.browser !== url.origin || flow.expires <= Date.now() || flow.state !== url.searchParams.get("state"))
      throw Error();
    const identity = await googleLogin(env, url.origin, code, flow.verifier);
    const allowed = await internal(env, "owner", "authorize", identity);
    if (!allowed.ok) return redirect("/?signin=invite", clear);
    const { epoch } = (await allowed.json()) as { epoch: string };
    const res = await signedIn(password, identity.subject, epoch);
    res.headers.append("Set-Cookie", clear);
    return res;
  } catch {
    return redirect("/?signin=failed", clear);
  }
}

export async function smallForm(request: Request) {
  const reader = request.body?.getReader();
  const bytes = new Uint8Array(4096);
  let end = 0;
  while (reader) {
    const part = await reader.read();
    if (part.done) break;
    if (end + part.value.length > bytes.length) {
      void reader.cancel();
      return null;
    }
    bytes.set(part.value, end);
    end += part.value.length;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes.subarray(0, end)));
}

export async function site(request: Request, env: SiteEnv) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.protocol !== "https:") return new Response("HTTPS required", { status: 403 });
  const password = env.ZENITH_PASSWORD;
  const sameOrigin = request.headers.get("Origin") === url.origin;
  const post = request.method === "POST";
  if (post && !sameOrigin) return json({ error: "Origin refused" }, 403);
  if (!post && request.method !== "GET" && request.method !== "HEAD")
    return json({ error: "Unsupported method" }, 405);
  if (
    env.ASSETS &&
    !post &&
    (path.startsWith("/_next/static/") ||
      ["/apple-icon.png", "/manifest.webmanifest", "/icon.png", "/brand/zenith.png"].includes(path))
  ) {
    return env.ASSETS.fetch(request);
  }
  const token = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-zenith=([^;]+)/)?.[1] ?? "";
  const id = await session(password, token);
  const google = googleReady(env);
  if (post && path === "/logout") {
    if (id && env.PERSONAL)
      await internal(env, id, "logout", { session: await hash(token), expires: Number(token.split(".")[0]) });
    return redirect("/", cookie(cookieName, "", 0));
  }
  if (post && path === "/unlock") {
    if (id) return redirect("/");
    if (
      !configured(password) ||
      !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
      Number(request.headers.get("content-length") ?? 0) > 4096
    )
      return json({ error: "Unavailable" }, 403);
    const attempt = (await smallForm(request))?.get("password") ?? "";
    const digest = (v: string) => sign(password, "login:" + v);
    if (!same(await digest(password), await digest(attempt))) return entrance(true, true, google);
    return signedIn(password, "owner");
  }
  if (configured(password) && path === callback + "signin" && request.method !== "HEAD") {
    if (id) return redirect("/");
    return googleSignIn(request, env, password);
  }
  if (!id) {
    if (post) return json({ error: "Unavailable" }, 403);
    if (path.startsWith(callback)) return redirect("/?signin=failed");
    if (path.startsWith("/gateway/")) return json({ error: "Please sign in" }, 401);
    return entrance(configured(password), false, google, url.searchParams.get("signin"));
  }
  const owner = id === "owner";
  if (
    !owner &&
    (!env.PERSONAL || !(await internal(env, "owner", "authorize", { subject: id, epoch: token.split(".")[2] })).ok)
  )
    return redirect("/", cookie(cookieName, "", 0));
  const ws = path === "/gateway/" && request.headers.get("upgrade")?.toLowerCase() === "websocket";
  const connect = path.startsWith(callback);
  const settings = path === "/gateway/api/connections" || path === "/gateway/api/model-access";
  if (ws || connect || settings) {
    if (!env.PERSONAL || (ws && (!sameOrigin || request.method !== "GET")))
      return json({ error: "Unavailable" }, 403);
    if (!ws && request.method === "HEAD") return json({ error: "Unsupported method" }, 405);
    if (
      post &&
      (!connect ||
        !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
        Number(request.headers.get("content-length") ?? 0) > 4096)
    )
      return json({ error: "Invalid form" }, 400);
    // Always overwrite these internal fields. No user-provided workspace IDs.
    const forwarded = new Request(request);
    forwarded.headers.set("X-Zenith-Id", id);
    forwarded.headers.set("X-Zenith-Session", await hash(token));
    forwarded.headers.set("X-Zenith-Expires", token.split(".")[0]!);
    forwarded.headers.delete("Cookie");
    return object(env, id).fetch(forwarded);
  }
  if (post) return json({ error: "Unavailable" }, 403);
  if (path === "/gateway/api/auth/me")
    return json({
      authenticated: true,
      principal: "local",
      user: null,
      orgRole: "owner",
      setupAvailable: false,
      workspaces: [{ id: "default", name: "Personal", role: "owner" }],
      permissions: { default: ["chat.use", "integrations.use", "agents.use", "agents.create"] },
      features: []
    });
  if (path.startsWith("/gateway/")) return json({ error: "This service is not connected on Cloudflare." }, 501);
  if (!env.ASSETS) return json({ error: "Missing client build" }, 503);
  // Older bookmarks still open their corresponding personal screen. The
  // Worker owns sign-in, and serves no separate setup or administration UI.
  if (/^\/(login|signup|welcome|setup)(\/|$)/.test(path)) {
    return new Response(null, { status: 302, headers: { ...headers, Location: "/" } });
  }
  const rsc = request.headers.get("RSC") === "1" || url.searchParams.has("_rsc");
  let route = path.replace(/\/$/, "");
  if (!route || /^\/c\/[\w-]+$/.test(route)) route = "/index";
  else if (/^\/(settings|admin|knowledge|skills)(\/|$)/.test(route)) route = "/settings";
  else if (route === "/routines" || route === "/monitors") route = "/daily";
  else if (route === "/media" || route === "/library/slides") route = "/library";
  else if (route === "/meetings/recordings") route = "/meetings";
  url.pathname = route + (rsc ? ".rsc" : ".html");
  url.search = "";
  const asset = await env.ASSETS.fetch(new Request(url, { method: request.method }));
  if (!asset.ok) return new Response("Page unavailable", { status: 404, headers });
  return new Response(asset.body, {
    headers: { ...headers, Vary: "RSC", "Content-Type": rsc ? "text/x-component" : "text/html; charset=utf-8" }
  });
}

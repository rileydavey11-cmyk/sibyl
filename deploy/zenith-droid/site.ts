/** Only the static client and sign-in page are public. The Worker does not
 * create a first visitor account or put the server key in a WebSocket URL. */
export interface SiteEnv {
  ZENITH_PASSWORD?: string;
  OPENROUTER_API_KEY?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  PERSONAL?: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
}

const cookieName = "__Host-zenith";
const lifetime = 30 * 86400;
const utf8 = new TextEncoder();
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  // Same-site form posts must retain their Origin for the checks below.
  "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" };
const json = (body: object, status = 200) => Response.json(body, { status, headers });
const configured = (password?: string): password is string => !!password && password.length >= 20 && password.length <= 256;

async function sign(password: string, value: string) {
  const key = await crypto.subtle.importKey("raw", utf8.encode(password), {name:"HMAC", hash:"SHA-256"}, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, utf8.encode(value));
  return Array.from(new Uint8Array(mac), b => b.toString(16).padStart(2, "0")).join("");
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i=0; i<a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function authenticated(password: string | undefined, token: string) {
  if (!configured(password) || !/^\d{13}\.[0-9a-f]{64}$/.test(token)) return false;
  const [expires, mac] = token.split(".");
  return Number(expires) > Date.now() && same(mac!, await sign(password, "zenith-v1:" + expires));
}

function entrance(ready: boolean, failed = false) {
  const form = ready ? `<form action="/unlock" method="post">
    <input type="text" name="username" value="Zenith" autocomplete="username" hidden>
    <input type="password" name="password" autocomplete="current-password" placeholder="Workspace password" aria-label="Workspace password" required maxlength="256">
    ${failed ? '<p role="alert">Check your workspace password.</p>' : ""}
    <button>Sign in</button></form>` : "<p>This workspace is private and hasn't been activated yet.</p>";
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Zenith</title>
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Zenith">
  <link rel="apple-touch-icon" href="/apple-icon.png"><link rel="manifest" href="/manifest.webmanifest">
  <style>body{margin:0;display:grid;place-items:center;min-height:100dvh;text-align:center;background:linear-gradient(#fff,#efeffc 42%,#fff 77%);color:#141524;font:17px system-ui}main{width:min(84vw,340px)}img{border-radius:24%}h1{letter-spacing:-.055em}input,button{display:block;width:100%;box-sizing:border-box;border:1px solid #dadde8;padding:15px;border-radius:16px;font:inherit}button{background:#5149bc;color:white;margin-top:12px;font-weight:600;cursor:pointer}p{color:#62667a;line-height:1.5}</style>
  <main><img src="/apple-icon.png" width="74" height="74" alt=""><h1>Zenith</h1>${form}</main></html>`, {
    status: failed ? 401 : 200, headers: { ...headers, "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; manifest-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" }
  });
}

export async function site(request: Request, env: SiteEnv) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.protocol !== "https:") return new Response("HTTPS required", { status: 403 });
  const password = env.ZENITH_PASSWORD;
  const sameOrigin = request.headers.get("Origin") === url.origin;
  const expired = cookieName + "=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax";
  if (request.method === "POST") {
    if (!sameOrigin) return json({error:"Origin refused"}, 403);
    if (path === "/logout") return new Response(null, {status:303, headers:{...headers,Location:"/","Set-Cookie":expired}});
    if (path !== "/unlock" || !configured(password) ||
        !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
        Number(request.headers.get("content-length") ?? Infinity) > 4096) return json({error:"Unavailable"}, 403);
    const attempt = new URLSearchParams(await request.text()).get("password") ?? "";
    const digest = (v: string) => sign(password, "login:" + v);
    if (!same(await digest(password), await digest(attempt))) return entrance(true, true);
    const expires = Date.now() + lifetime * 1000;
    const value = expires + "." + await sign(password, "zenith-v1:" + expires);
    return new Response(null, {status:303, headers:{...headers, Location:"/",
      "Set-Cookie":cookieName + "=" + value + "; Max-Age=" + lifetime + "; Path=/; Secure; HttpOnly; SameSite=Lax"}});
  }
  if (request.method !== "GET" && request.method !== "HEAD") return json({error:"Unsupported method"},405);
  if (env.ASSETS && (path.startsWith("/_next/static/") ||
      ["/apple-icon.png", "/manifest.webmanifest", "/icon.png", "/brand/zenith.png"].includes(path))) {
    return env.ASSETS.fetch(request);
  }
  const token = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-zenith=([^;]+)/)?.[1] ?? "";
  if (!await authenticated(password, token)) {
    if (path.startsWith("/gateway/")) return json({error:"Please sign in"},401);
    return entrance(configured(password));
  }
  if (path === "/gateway/" && request.headers.get("upgrade")?.toLowerCase() === "websocket") {
    if (!sameOrigin || !env.PERSONAL) return json({error:"Unavailable"},403);
    return env.PERSONAL.get(env.PERSONAL.idFromName("owner")).fetch(request);
  }
  if (path === "/gateway/api/auth/me") return json({
    authenticated:true, principal:"local", user:null, orgRole:"owner", setupAvailable:false,
    workspaces:[{id:"default", name:"Personal", role:"owner"}], permissions:{default:["chat.use","integrations.use","agents.use","agents.create"]}, features:[]
  });
  if (path === "/gateway/api/model-access") return json({mode:"server",hosted:false,serverKey:!!env.OPENROUTER_API_KEY});
  if (path.startsWith("/gateway/")) return json({error:"This service is not connected on Cloudflare."}, 501);
  if (!env.ASSETS) return json({error:"Missing client build"},503);
  // Older bookmarks still open their corresponding personal screen. The
  // Worker owns sign-in, and serves no separate setup or administration UI.
  if (/^\/(login|signup|welcome|setup)(\/|$)/.test(path)) {
    return new Response(null, {status:302, headers:{...headers, Location:"/"}});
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
  const asset = await env.ASSETS.fetch(new Request(url, {method:request.method}));
  if (!asset.ok) return new Response("Page unavailable", {status:404,headers});
  return new Response(asset.body, {headers:{...headers,Vary:"RSC", "Content-Type":rsc ? "text/x-component" : "text/html; charset=utf-8"}});
}

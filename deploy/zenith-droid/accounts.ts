import {
  callback,
  consent,
  googleConnect,
  GoogleIssue,
  googleReady,
  noStore,
  random,
  redirect,
  refreshGoogle,
  routerKey,
  seal,
  unseal,
  type Flow,
  type Google
} from "./connections";
import { smallForm, type SiteEnv } from "./site";

type Invite = { email: string; subject?: string; epoch: string };
interface Store {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  drop(key: string): void;
  close(session?: string): void;
}
const result = (body: object, status = 200) => Response.json(body, { status, headers: noStore });
const denied = () => result({ error: "Sign in again." }, 401);
const back = (notice: string) => redirect("/settings?connection=" + notice);

export class Accounts {
  constructor(
    private env: SiteEnv,
    private store: Store
  ) {}
  private invitations() {
    return this.store.get<Invite[]>("invites") ?? [];
  }
  private revoked() {
    return (this.store.get<{ session: string; expires: number }[]>("revoked") ?? []).filter(
      (item) => item.expires > Date.now()
    );
  }
  valid(session?: string) {
    return !session || !this.revoked().some((item) => item.session === session);
  }

  // Only server-created requests can reach these paths via the DO binding.
  async internal(request: Request) {
    const path = new URL(request.url).pathname;
    if (path === "/logout") {
      const item = (await request.json()) as { session: string; expires: number };
      if (this.valid(item.session)) this.store.put("revoked", [...this.revoked(), item]);
      this.store.close(item.session);
      return result({});
    }
    if (path === "/kick") {
      this.store.close();
      return result({});
    }
    if (path !== "/authorize") return denied();
    const { email, subject, epoch } = (await request.json()) as {
      email?: string;
      subject: string;
      epoch?: string;
    };
    if (!/^[\w-]{43}$/.test(subject)) return denied();
    const invites = this.invitations();
    const existing = invites.find((i) => i.subject === subject);
    if (existing) return email || epoch === existing.epoch ? result({ epoch: existing.epoch }) : denied();
    // A verified address can claim an invitation only once. Subsequent
    // sessions are identified by Google's subject, even after an email change.
    const entry = invites.find((i) => i.email === email && !i.subject);
    if (!entry) return denied();
    entry.subject = subject;
    this.store.put("invites", invites);
    return result({ epoch: entry.epoch });
  }

  private async invite(request: Request, remove: boolean) {
    const email = (await smallForm(request))?.get("email")?.trim().toLowerCase() ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return back("invalid");
    const invites = this.invitations();
    const found = invites.find((i) => i.email === email);
    if (remove) {
      this.store.put(
        "invites",
        invites.filter((i) => i !== found)
      );
      if (found?.subject) {
        const objects = this.env.PERSONAL!;
        await objects
          .get(objects.idFromName(found.subject))
          .fetch(new Request("https://internal/kick", { method: "POST" }));
      }
      return back("removed");
    }
    if (found || invites.length >= 100) return back("invalid");
    this.store.put("invites", [...invites, { email, epoch: random() }]);
    return back("invited");
  }

  async key(id: string) {
    const encrypted = this.store.get<string>("openrouter");
    if (encrypted) return unseal<string>(this.env, id, "openrouter", encrypted).catch(() => undefined);
    if (id === "owner" && !this.store.get("routerOff")) return this.env.OPENROUTER_API_KEY?.trim();
  }
  private refresh?: { saved: string; pending: Promise<Google> };
  async google(id: string) {
    const saved = this.store.get<string>("google");
    if (!saved) return;
    const token = await unseal<Google>(this.env, id, "google", saved);
    if (token.expires > Date.now() + 90000) return token;
    if (this.refresh?.saved === saved) return this.refresh.pending;
    const pending = (async () => {
      const next = await refreshGoogle(this.env, token);
      const value = await seal(this.env, id, "google", next);
      if (saved !== this.store.get("google")) throw Error("Connection changed");
      this.store.put("google", value);
      return next;
    })();
    this.refresh = { saved, pending };
    try {
      return await pending;
    } finally {
      if (this.refresh?.pending === pending) this.refresh = undefined;
    }
  }

  async handle(request: Request, id: string, browser: string) {
    const url = new URL(request.url),
      owner = id === "owner";
    const path = url.pathname;
    if (path === "/gateway/api/model-access")
      return result({ mode: "server", hosted: false, serverKey: !!(await this.key(id)) });
    if (path === "/gateway/api/connections") {
      const saved = this.store.get<string>("google");
      const google = saved ? await unseal<Google>(this.env, id, "google", saved).catch(() => null) : null;
      const attempt = this.store.get<{ browser: string; notice: string; until: number }>("googleAttempt");
      return result({
        owner,
        canRestore: owner && !!this.env.OPENROUTER_API_KEY,
        googleReady: googleReady(this.env),
        google: google ? google.email || "Google Calendar" : null,
        googlePermissions: google?.permissions,
        googleNotice: attempt?.browser === browser && attempt.until > Date.now() ? attempt.notice : undefined,
        googleError: !!saved && !google,
        router: this.store.get("openrouter") ? "personal" : (await this.key(id)) ? "server" : null,
        ...(owner
          ? { invites: this.invitations().map((i) => ({ email: i.email, active: !!i.subject })) }
          : {})
      });
    }
    const [provider, action, extra] = path.slice(callback.length).split("/");
    const post = request.method === "POST";
    if (owner && post && (provider === "invite" || provider === "remove"))
      return this.invite(request, provider === "remove");
    if ((provider !== "google" && provider !== "openrouter") || extra !== undefined) return denied();
    const pending = "flow:" + provider;
    if (post && action === "disconnect") {
      this.store.drop(pending);
      this.store.drop(provider);
      if (provider === "openrouter") this.store.put("routerOff", true);
      else {
        this.store.drop("googleAttempt");
        this.store.drop("mail");
        this.store.put("googleRevision", random());
      }
      this.store.close();
      return back("disconnected");
    }
    if (owner && post && provider === "openrouter" && action === "default" && this.env.OPENROUTER_API_KEY) {
      this.store.drop(pending);
      this.store.drop(provider);
      this.store.drop("routerOff");
      this.store.close();
      return back("restored");
    }
    if (provider === "google" && !googleReady(this.env)) return back("setup");
    // Safari may restore the page which initiated consent without its return URL.
    // Remember only a short-lived, non-sensitive outcome for that session.
    const remember = (notice: string) => {
      if (provider === "google")
        this.store.put("googleAttempt", { browser, notice, until: Date.now() + 600000 });
    };
    let ticket: string | undefined;
    const finish = (notice: string) => {
      if (ticket && this.store.get(pending) === ticket) {
        this.store.drop(pending);
        remember(notice);
      }
      return back(notice);
    };
    try {
      if (post && action === "start") {
        const flow = { state: random(), verifier: random(), expires: Date.now() + 600000, browser };
        const encrypted = await seal(this.env, id, pending, flow);
        this.store.put(pending, encrypted);
        remember("pending");
        return redirect(await consent(this.env, url.origin, provider, flow));
      }
      if (post) return denied();
      const stored = this.store.get<string>(pending);
      if (!stored) return back("expired");
      const flow = await unseal<Flow>(this.env, id, pending, stored);
      const state = provider === "google" ? url.searchParams.get("state") : action;
      if (
        flow.browser !== browser ||
        flow.state !== state ||
        flow.expires <= Date.now() ||
        this.store.get(pending) !== stored
      )
        return back("expired");
      // Consume once before any network call. Concurrent disconnect or a
      // new consent attempt always wins over a slow exchange.
      ticket = random();
      this.store.put(pending, ticket);
      const code = url.searchParams.get("code");
      if (!code || code.length > 4096 || url.searchParams.has("error")) return finish("cancelled");
      let value: Google | string;
      if (provider === "google") {
        value = await googleConnect(this.env, url.origin, code, flow.verifier);
        // A partial consent must never silently reduce a working connection.
        const saved = this.store.get<string>("google");
        if (saved && value.permissions) {
          const prior = await unseal<Google>(this.env, id, "google", saved).catch(() => null);
          const next = value.permissions;
          if (
            prior &&
            (["mail", "compose", "calendar"] as const).some(
              (key) => prior.permissions?.[key] !== false && !next[key]
            )
          )
            return finish("unchanged");
        }
      } else value = await routerKey(code, flow.verifier);
      const encrypted = await seal(this.env, id, provider, value);
      if (!this.valid(browser) || this.store.get(pending) !== ticket) return back("expired");
      this.store.put(provider, encrypted);
      this.store.drop(pending);
      let destination = back(provider);
      if (typeof value !== "string") {
        this.store.put("googleRevision", random());
        this.store.drop("googleAttempt");
        const permissions = value.permissions;
        if (permissions && (!permissions.mail || !permissions.calendar || !permissions.compose)) {
          remember("partial");
          destination = back("partial");
        } else destination = redirect("/mail?connection=google");
      }
      this.store.close();
      return destination;
    } catch (error) {
      return finish(error instanceof GoogleIssue ? error.reason : "failed");
    }
  }
}

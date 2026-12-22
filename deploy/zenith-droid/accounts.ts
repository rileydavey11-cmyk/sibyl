import { activityNames, type ActivitySettings } from "../../packages/protocol/src/droid-usage";
import { bounded, execute, lastTest, readTurn, testPrompt, type Turn } from "./factory";
import { Meter } from "./meter";
import { cloudRun, runProject, setupCommand, type RunTarget } from "./cloud-run";
import { cloudComputers, models, defaultModel, droidError, droidTurn, type DroidGrant, type DroidLink } from "./droid";
import {
  callback,
  hash,
  consent,
  googleConnect,
  GoogleIssue,
  googleReady,
  noStore,
  random,
  redirect,
  microsoftReady,
  microsoftConnect,
  routerKey,
  seal,
  unseal,
  type Flow
} from "./connections";
import { LinkedAccounts } from "./linked";
import { smallForm, type SiteEnv } from "./site";

type Test = { turn: Turn; began: number; name: string; keyHash: string; attempt: string };
type Invite = { email: string; subject?: string; epoch: string };
interface Store {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  drop(key: string): void;
  close(session?: string): void;
  schedule?(at:number): void;
}
const result = (body: object, status = 200) => Response.json(body, { status, headers: noStore });
const denied = () => result({ error: "Sign in again." }, 401);
const back = (notice: string) => redirect("/settings?connection=" + notice);

export class Accounts {
  constructor(
    private env: SiteEnv,
    private store: Store
  ) {
    this.meter = new Meter(store);
    this.mail = new LinkedAccounts(env, store);
  }
  readonly mail: LinkedAccounts;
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
  droid() {
    return this.store.get<DroidLink>("droid");
  }

  private pairing?: Promise<RunTarget>;
  private async runTarget(project: string) {
    const stored = this.store.get<string>("runPair");
    if (stored) {
      const pair = await unseal<RunTarget>(this.env,"owner","cloud-run",stored);
      if (pair.project === project) return pair;
    }
    if (!this.pairing) {
      const pair = {project, token:random()};
      this.pairing = seal(this.env,"owner","cloud-run",pair).then(value => {
        this.store.put("runPair",value);
        return pair;
      }).finally(()=>{this.pairing=undefined;});
    }
    return this.pairing;
  }

  // Include the public installer in the owner's private Settings response.
  // No Google or Factory request is needed to open the setup panel.
  private async runCommand(project: string) {
    const pair = await this.runTarget(project);
    return setupCommand(project, await hash(pair.token));
  }

  readonly meter: Meter;
  preferences(): ActivitySettings {
    const mail = this.droid()?.mail ? "auto" : "free";
    return this.store.get<ActivitySettings>("activitySettings") ?? {
      choices: { agents:"auto", projects:"auto", edits:"auto", focus:mail, sort:mail, bulk:mail },
      resetDay:1, fallback:false
    };
  }

  // Read the inventory without submitting work or resuming the machine.
  private sampling?: Promise<void>;
  async sample() {
    if (this.sampling) return this.sampling;
    this.sampling = this.observeComputer().finally(() => { this.sampling = undefined; });
    return this.sampling;
  }
  private async observeComputer() {
    const link = this.droid();
    const scope = this.store.get<string>("factoryScope");
    if (!link || link.cloudRun || link.blocked || !scope) return;
    const revision = this.store.get("droidRevision");
    const before = this.store.get<{checked:number}>("factoryMeter")?.checked;
    try {
      const grant = await unseal<DroidGrant>(this.env,scope,"droid",link.encrypted);
      if (!("computerId" in grant) || revision !== this.store.get("droidRevision")) return;
      const target = (await cloudComputers(grant.key)).find(item=>item.id===grant.computerId);
      if (revision !== this.store.get("droidRevision")) return;
      if (this.store.get<{checked:number}>("factoryMeter")?.checked!==before) return;
      const state = target?.state;
      this.meter.observe(state && ["running","paused","booting","snapshotting"].includes(state) ? state : "unknown");
    } catch {
      if (revision === this.store.get("droidRevision")) this.meter.observe("unknown");
    }
  }

  private savePreferences(form:URLSearchParams, previous:DroidLink) {
    const choices = this.preferences().choices;
    const resetDay = Number(form.get("resetDay"));
    const fallback = form.get("fallback")==="yes";
    if (!Number.isInteger(resetDay) || resetDay<1 || resetDay>31 || (fallback && previous.cloudRun))
      return result({error:"Check the reset day and fallback."},400);
    for (const name of Object.keys(activityNames) as (keyof typeof activityNames)[]) {
      const choice = form.get(name);
      if (!choice || !(choice==="free" || choice==="auto" || models.some(m=>m.id===choice)))
        return result({error:"Choose an available model for each activity."},400);
      choices[name] = choice;
    }
    const mail = [choices.focus,choices.sort,choices.bulk].some(m=>m!=="free");
    if (mail && form.get("allow")!=="yes") return result({error:"Confirm Droid mail access."},400);
    const model = form.get("chat");
    if (!model || !(model==="free" || models.some(m=>m.id===model)))
      return result({error:"Choose a chat model."},400);
    this.store.drop("droidTest");
    this.store.put("activitySettings",{choices,resetDay,fallback});
    this.store.put("droidChoice",{active:model!=="free",model:model==="free"?defaultModel:model});
    this.store.put("droid",{...previous,mail});
    this.store.put("droidRevision", random());
    this.store.close();
    return result({ok:true});
  }

  private testing = false;
  private async connectDroid(action: string, request: Request, id: string, browser: string) {
    const form = await smallForm(request);
    if (!form || !this.valid(browser)) return denied();
    const previous = this.droid();
    if (previous && !previous.blocked && action==="preferences")
      return this.savePreferences(form,previous);
    if (previous && !previous.cloudRun && action==="usage") {
      if (!this.store.get("factoryScope")) this.store.put("factoryScope",id);
      const report = this.meter.report(this.preferences());
      if (!previous.blocked && (!this.store.get("factoryMeter") || Date.now()-report.checked>55000 || form.get("refresh")==="yes"))
        await this.sample();
      if (!this.valid(browser) || previous.encrypted!==this.droid()?.encrypted) return denied();
      return result(this.meter.report(this.preferences()));
    }
    if (action === "disconnect") {
      this.store.drop("factoryScope");
      this.store.drop("activitySettings");
      this.store.drop("factoryMeter");
      this.store.drop("droidTest");
      this.store.drop("droid");
      this.store.drop("droidChoice");
      this.store.put("droidRevision", random());
      this.store.close();
      return result({ ok: true });
    }
    if (action === "mail" && previous && !previous.blocked) {
      const prefs = this.preferences();
      prefs.choices.sort = prefs.choices.bulk = prefs.choices.focus = form.get("allow")==="yes" ? "auto" : "free";
      this.store.drop("droidTest");
      this.store.put("activitySettings",prefs);
      this.store.put("droid", { ...previous, mail: form.get("allow") === "yes" });
      this.store.put("droidRevision", random());
      this.store.close();
      return result({ ok: true });
    }
    const revision = this.store.get("droidRevision");
    const current = () => this.valid(browser) && revision === this.store.get("droidRevision") &&
      !request.signal.aborted && Number(request.headers.get("X-Zenith-Expires")) > Date.now();
    const project = id==="owner" ? runProject(this.env) : undefined;
    const useRun = action==="connect-run";
    if (useRun || action==="setup-run" || action==="check-run") {
      if (!project) return denied();
      try {
        // Keep older open tabs working until they reload.
        if (action === "setup-run") return result({ command: await this.runCommand(project) });
        const pair = await this.runTarget(project);
        // Probe before sending credentials, including when the UI check is skipped.
        await cloudRun(pair,request.signal);
        if (!current()) return denied();
        if (action==="check-run") return result({ready:true});
      } catch (error) {
        return result({error:droidError(error)},502);
      }
    }
    const key = form.get("key")?.trim();
    if (!key || !/^[!-~]{12,1024}$/.test(key)) return result({ error: "Enter a Factory API key." }, 400);
    try {
      if (action === "computers") {
        const computers = await cloudComputers(key, request.signal);
        return current() ? result({ computers }) : denied();
      }
      if ((!useRun && !["connect","begin","poll","recover"].includes(action)) || form.get("test") !== "yes") return denied();
      if (this.testing) return result({ error: "A connection test is already running." }, 409);
      this.testing = true;
      try {
        let grant: DroidGrant;
        let name = "Google Cloud Run";
        let observed = "unknown";
        let began = Date.now();
        let answer: string;
        const computerId = form.get("computer") ?? "";
        const saved = this.store.get<Test>("droidTest");
        const prior = saved && saved.turn.computerId === computerId && saved.began > Date.now()-86400000 &&
          saved.keyHash === await hash(key) ? saved : undefined;
        if (!current()) return denied();
        const signal = request.signal;
        if (useRun && project) {
          grant = {key,run:await this.runTarget(project)};
          answer = await droidTurn(grant, defaultModel, testPrompt, request.signal);
        } else if (action === "poll") {
          if (!prior || prior.attempt !== form.get("attempt"))
            return result({error:"Test changed or expired. Refresh Settings."},409);
          grant = {key,computerId};
          name = prior.name;
          began = prior.began;
          const checked = await readTurn(key,prior.turn,signal, Date.now()-began >= 5000 ? "fallback" : "early");
          if (!current()) return denied();
          if (!checked.reply) return result({pending:checked.status,attempt:prior.attempt},202);
          answer = checked.reply;
        } else {
          const target = (await cloudComputers(key, request.signal)).find(c => c.id === computerId);
          if (!target) return result({ error: "Select an active Factory cloud computer." }, 400);
          grant = {key,computerId};
          name = target.name;
          if (target.state && ["running","paused","booting","snapshotting"].includes(target.state)) observed = target.state;
          if (!current()) return denied();
          began = Date.now();
          const asleep = ["paused", "booting", "snapshotting"].includes(observed);
          if (action === "recover") {
            if (previous && !previous.blocked && !prior)
              return result({error:"Droid is already connected. Refresh Settings to see it."},409);
            const checked = prior
              ? await readTurn(key, prior.turn, signal, asleep ? "stored" : "fallback")
              : await lastTest(key, computerId, signal, form.get("lookup") === "yes", asleep);
            if (!current()) return denied();
            if (!checked.reply) return result({ error: checked.status === "running" || checked.status === "pending"
              ? "Factory is still working. Check again in a moment."
              : checked.status === "starting" ? "Factory hasn’t made this test session available. No new prompt was sent."
              : "Factory returned the session without a matching Droid reply. No new prompt was sent." },409);
            answer = checked.reply;
            if (prior) began = prior.began;
          } else if (prior && began - prior.began < 125000) {
            if (action === "connect") return result({error:"A test was already sent. Refresh Settings and check the last test."},409);
            return result({pending:"resuming",attempt:prior.attempt},202);
          } else if (asleep && !(observed === "paused" && action === "begin" && form.get("allowWake") === "yes")) {
            return result({error:"The computer isn’t running. Check the last test or refresh the computer list. No prompt was sent."},409);
          } else if (action === "begin") {
            // Save only the reference. The key stays in the form until the test passes.
            const keyHash = await hash(key);
            if (!current()) return denied();
            const turn = await bounded(signal, 50000, "execute_timeout", s => execute(key, {
              target:{kind:"computer",computerId}, model:defaultModel, reasoningEffort:"none", prompt:testPrompt
            },s,computerId));
            if (!current()) return denied();
            const attempt = random();
            this.store.put("droidTest",{turn,began,name,keyHash,attempt} satisfies Test);
            return result({pending:"accepted",attempt},202);
          } else {
            // Support tabs opened before the resumable test was introduced.
            answer = await droidTurn(grant, defaultModel, testPrompt, request.signal);
          }
        }
        if (answer.trim() !== "ZENITH_OK") return result({ error: "Unexpected Droid test reply. Connection unchanged." }, 502);
        const encrypted = await seal(this.env, id, "droid", grant);
        if (!current()) return denied();
        this.store.drop("droidTest");
        this.store.drop("activitySettings");
        if (!useRun) {
          this.store.put("factoryScope", id);
          // A later recovery check gives no reliable measure of the original turn's duration.
          if (action !== "recover" && Date.now() - began <= 90000) {
            const test = this.meter.start("test", began);
            this.meter.finish(test);
          } else this.meter.observe(observed);
        } else this.store.drop("factoryScope");
        this.store.put("droid", { name, encrypted, mail: false, ...(useRun && {cloudRun:true}) });
        this.store.put("droidChoice", { active: true, model: defaultModel });
        this.store.put("droidRevision", random());
        this.store.close();
        return result({ ok: true });
      } finally {
        this.testing = false;
      }
    } catch (error) {
      return result({ error: droidError(error) }, 502);
    }
  }

  async handle(request: Request, id: string, browser: string) {
    const url = new URL(request.url),
      owner = id === "owner";
    const path = url.pathname;
    if (path === "/gateway/api/model-access")
      return result({ mode: "server", hosted: false, serverKey: !!(await this.key(id)) });
    if (path === "/gateway/api/connections") {
      const rows = await this.mail.list(id);
      const droid = this.droid();
      const pending = this.store.get<Test>("droidTest");
      const google = rows.find((r) => r.provider === "google")?.token;
      const attempt = this.store.get<{ browser: string; notice: string; until: number }>("googleAttempt");
      const project = owner ? runProject(this.env) : undefined;
      // An unavailable pairing must not take down unrelated account settings.
      const runCommand = project ? await this.runCommand(project).catch(() => undefined) : undefined;
      return result({
        owner,
        runProject: project,
        runCommand,
        droidPending: pending && pending.began > Date.now()-86400000 ? pending.name : undefined,
        activitySettings: droid && this.preferences(),
        droid: droid && { cloudRun:droid.cloudRun, name: droid.name, mail: droid.mail, blocked: droid.blocked },
        canRestore: owner && !!this.env.OPENROUTER_API_KEY,
        googleReady: googleReady(this.env),
        google: google ? google.email || "Google Calendar" : null,
        googlePermissions: google?.permissions,
        googleNotice: attempt?.browser === browser && attempt.until > Date.now() ? attempt.notice : undefined,
        googleError: rows.some((r) => r.provider === "google" && !r.token),
        microsoftReady: microsoftReady(this.env),
        mailAccounts: rows.map(({ slot, provider, token }) => ({
          slot,
          provider,
          email: token?.email ?? null,
          permissions: token?.permissions
        })),
        router: this.store.get("openrouter") ? "personal" : (await this.key(id)) ? "server" : null,
        ...(owner
          ? { invites: this.invitations().map((i) => ({ email: i.email, active: !!i.subject })) }
          : {})
      });
    }
    const [provider, action, extra] = path.slice(callback.length).split("/");
    const post = request.method === "POST";
    if (post && provider === "droid" && action && !extra)
      return this.connectDroid(action, request, id, browser);
    if (owner && post && (provider === "invite" || provider === "remove"))
      return this.invite(request, provider === "remove");
    if (
      (provider !== "google" && provider !== "microsoft" && provider !== "openrouter") ||
      extra !== undefined
    )
      return denied();
    const pending = "flow:" + provider;
    if (post && action === "disconnect") {
      this.store.drop(pending);
      if (provider === "openrouter") {
        this.store.drop(provider);
        this.store.put("routerOff", true);
      } else {
        const form = await smallForm(request);
        if (!form || !this.valid(browser) || !(await this.mail.disconnect(id, provider, form.get("account"))))
          return back("expired");
        this.store.drop("googleAttempt");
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
    if (provider === "microsoft" && !microsoftReady(this.env)) return back("msSetup");
    // Safari may restore the page which initiated consent without its return URL.
    // Remember only a short-lived, non-sensitive outcome for that session.
    const remember = (notice: string) => {
      if (provider !== "openrouter")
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
      if (post && (action === "start" || (action === "add" && provider !== "openrouter"))) {
        const form = await smallForm(request);
        if (!form) return denied();
        let target = form.get("account");
        if (action === "start" && provider !== "openrouter" && !target) {
          // A cached, single-account UI sends no ID on reconnect.
          const rows = (await this.mail.list(id)).filter((r) => r.provider === provider);
          if (rows.length === 1) target = rows[0]!.slot;
          if (rows.length > 1) return back("unchanged");
        }
        const flow = {
          state: random(),
          verifier: random(),
          expires: Date.now() + 600000,
          browser,
          ...(target ? { target } : {})
        };
        const encrypted = await seal(this.env, id, pending, flow);
        this.store.put(pending, encrypted);
        remember(provider === "microsoft" ? "msPending" : "pending");
        return redirect(await consent(this.env, url.origin, provider, flow));
      }
      if (post) return denied();
      const stored = this.store.get<string>(pending);
      if (!stored) return back("expired");
      const flow = await unseal<Flow>(this.env, id, pending, stored);
      const state = provider === "openrouter" ? action : url.searchParams.get("state");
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
      if (!code || code.length > 4096 || url.searchParams.has("error"))
        return finish(provider === "microsoft" ? "msDenied" : "cancelled");
      const valid = () => this.valid(browser) && this.store.get(pending) === ticket;
      let destination = back(provider);
      if (provider === "openrouter") {
        const value = await routerKey(code, flow.verifier);
        const encrypted = await seal(this.env, id, provider, value);
        if (!valid()) return back("expired");
        this.store.put(provider, encrypted);
      } else {
        const connect = provider === "google" ? googleConnect : microsoftConnect;
        const value = await connect(this.env, url.origin, code, flow.verifier);
        const result = await this.mail.link(id, provider, value, flow.target, valid);
        if (result !== "ok") return finish(result);
        this.store.drop("googleAttempt");
        const permissions = value.permissions;
        if (permissions && (!permissions.mail || !permissions.calendar || !permissions.compose)) {
          remember("partial");
          destination = back("partial");
        } else destination = redirect("/mail?connection=" + provider);
      }
      this.store.drop(pending);
      this.store.close();
      return destination;
    } catch (error) {
      return finish(
        error instanceof GoogleIssue ? error.reason : provider === "microsoft" ? "msFailed" : "failed"
      );
    }
  }
}

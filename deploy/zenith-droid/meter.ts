import type { Activity, ActivitySettings, ComputerUsage } from "../../packages/protocol/src/droid-usage";

const day = 86400000;
const limit = 35 * 3600000;
const maxGap = 90_000;
type Bucket = { idle: number; activities: Partial<Record<Activity, number>> };
type Ledger = {
  since: number;
  days: Record<string, Bucket>;
  checked: number;
  state: string;
  waiting: Record<string, { activity: Activity; until: number }>;
};

function initial(now: number): Ledger {
  return { since: now, days: {}, checked: now, state: "unknown", waiting: {} };
}

// Count a wall-clock interval once even if Mail and chat overlap. Never
// extrapolate a stale observation through an outage or a sleeping Worker.
function advance(log: Ledger, now: number) {
  let cursor = log.checked;
  const pending = Object.values(log.waiting);
  while (cursor < now && now - cursor <= maxGap) {
    const date = Math.floor(cursor / day);
    const active = pending.filter(p => p.until > cursor);
    const end = Math.min(now, (date + 1) * day, ...active.map(p => p.until));
    const bucket = log.days[date] ??= { idle: 0, activities: {} };
    if (active.length) {
      for (const { activity } of active)
        bucket.activities[activity] = (bucket.activities[activity] ?? 0) + (end - cursor) / active.length;
    } else if (log.state === "running") bucket.idle += end - cursor;
    cursor = end;
  }
  for (const [id, p] of Object.entries(log.waiting)) if (p.until <= now) delete log.waiting[id];
  for (const d of Object.keys(log.days)) if (+d < Math.floor(now / day) - 32) delete log.days[d];
  log.checked = now;
}

function cycle(now: number, resetDay: number) {
  const date = new Date(now), year = date.getUTCFullYear(), month = date.getUTCMonth();
  const at = (m: number) => Math.min(Date.UTC(year,m,resetDay), Date.UTC(year,m+1,0));
  return now < at(month) ? [at(month-1),at(month)] : [at(month),at(month+1)];
}

export class Meter {
  constructor(private store: {
    get<T>(key:string): T | undefined;
    put(key:string, value:unknown): void;
    schedule?(at:number): void;
  }) {}

  private read(now: number) {
    return this.store.get<Ledger>("factoryMeter") ?? initial(now);
  }

  private save(log: Ledger, delay = 60_000) {
    this.store.put("factoryMeter",log);
    if (log.state === "running" || log.state === "booting" || log.state === "snapshotting" || Object.keys(log.waiting).length)
      this.store.schedule?.(log.checked + delay);
  }

  start(activity: Activity, began = Date.now()) {
    const log = this.read(began);
    const now = Math.max(began,log.checked);
    advance(log,now);
    const id = crypto.randomUUID();
    log.waiting[id] = {activity, until: now + 370_000};
    log.state = "running";
    this.save(log);
    return id;
  }

  finish(id: string, now = Date.now()) {
    const log = this.read(now);
    if (!log.waiting[id]) return;
    advance(log,now);
    delete log.waiting[id];
    // Check inventory soon after the final turn. A finished reply is not
    // evidence of a paused computer. Never signal activity to the host.
    this.save(log,Object.keys(log.waiting).length ? 60_000 : 3000);
  }

  observe(state: string, now = Date.now()) {
    const log = this.read(now);
    advance(log, now);
    log.state = state;
    this.save(log);
  }

  report(settings: ActivitySettings, now = Date.now()): ComputerUsage {
    const log = this.read(now);
    const {checked, since} = log;
    if (now - checked > maxGap) log.state = "unknown";
    advance(log,now); // projected copy only, never persist a UI read
    const [start, reset] = cycle(now, settings.resetDay);
    const activities: Bucket["activities"] = {};
    let today = 0, idle = 0, spent = 0;
    for (const [date,b] of Object.entries(log.days)) {
      if (+date * day < start || +date * day >= reset) continue;
      let sum = b.idle;
      idle += b.idle;
      for (const [key, ms] of Object.entries(b.activities)) {
        const k = key as Activity;
        activities[k] = (activities[k] ?? 0) + ms;
        sum += ms;
      }
      spent += sum;
      if (+date === Math.floor(now/day)) today = sum;
    }
    const elapsed = now - Math.max(start,since);
    return {
      since, checked, waiting: Object.keys(log.waiting).length>0, state: log.state, today, idle, spent, activities, limit, reset,
      projected: elapsed >= day ? spent + spent * (reset-now)/elapsed : null,
      warning: [100,95,90,75].find(p => spent >= limit * p/100) ?? 0,
      fallback: settings.fallback && spent >= limit
    };
  }
}

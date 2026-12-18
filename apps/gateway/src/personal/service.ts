import { randomUUID } from "node:crypto";
import { authorize, PERMISSIONS, type Store } from "@open-gpt-live/core";
import type {
  AgendaEvent,
  DailyTask,
  TaskAction,
  MailState,
  PersonalAction,
  PersonalData
} from "@open-gpt-live/protocol";
import type { RoutineService } from "../routines/service.js";
import { ownerKeyOf } from "../connectors/service.js";
import { accounts, calendars, type Account, type Services } from "./accounts.js";

import { PersonalError, runMailbox, type MailAction } from "./mailbox.js";
export { PersonalError };
interface Context extends Services {
  store: Store;
  ownerId: string;
  routines?: RoutineService | undefined;
  current(): boolean;
  classify(system: string, input: string): Promise<string>;
}

export async function personal(ctx: Context, a: PersonalAction): Promise<PersonalData> {
  const { principal, workspaceId, store, ownerId } = ctx;
  const scope = JSON.stringify([workspaceId, ownerKeyOf(principal)]);
  const canMail = authorize(principal, PERMISSIONS.INTEGRATIONS_USE, { workspaceId });
  if (!ctx.current()) throw new PersonalError("Workspace changed.");
  if (a.kind === "tasks" || a.kind === "task" || a.kind === "completeTask" || a.kind === "removeTask") {
    if (!authorize(principal, PERMISSIONS.CHAT_USE, { workspaceId }))
      throw new PersonalError("Task access unavailable.");
    return updateTasks(ctx, a, "daily-tasks:" + scope);
  }
  if (a.kind === "schedule") {
    if (!ctx.routines) throw new PersonalError("Scheduling is unavailable.");
    const caller = { principal, workspaceId };
    if (a.id) {
      const { name, instruction, cron, timezone } = a;
      const saved = await ctx.routines.update(caller, a.id, { name, instruction, cron, timezone });
      if (typeof saved === "string") throw new PersonalError(saved);
      return { notice: "Hobby updated." };
    }
    await ctx.routines.createDaily(caller, a);
    return { notice: "Hobby scheduled." };
  }
  if (a.kind === "agenda" || a.kind === "event" || a.kind === "removeEvent") {
    if (!authorize(principal, PERMISSIONS.CHAT_USE, { workspaceId }))
      throw new PersonalError("Calendar access unavailable.");
    const key = "agenda:" + scope;
    const saved = await store.kv.get<AgendaEvent[]>(ownerId, key);
    const list = structuredClone(saved ?? []);
    if (a.kind === "agenda") {
      const remote = canMail ? await calendars(ctx, a.start, a.end) : { events: [], failed: [] };
      return {
        events: [...list.filter((e) => e.start < a.end && e.end > a.start), ...remote.events].sort(
          (x, y) => x.start - y.start
        ),
        notice: remote.failed.join(". ")
      };
    }
    if (a.id) {
      const index = list.findIndex((e) => e.id === a.id);
      if (index < 0) throw new PersonalError("This event no longer exists.");
      list.splice(index, 1);
    }
    if (a.kind === "event")
      list.push({ id: a.id ?? randomUUID(), start: a.start, end: a.end, title: a.title.trim(), note: a.note.trim() });
    if (!ctx.current() || !(await store.kv.compareAndSet(ownerId, key, saved, list)))
      throw new PersonalError("Schedule changed. Refresh and retry.");
    return {};
  }
  if (a.kind === "focus" || a.kind === "priority") throw new PersonalError("Smart inbox is available in Zenith on Cloudflare.");
  if (!canMail) throw new PersonalError("Mail access unavailable.");
  return mailbox(ctx, a, accounts(ctx), "mail:" + scope);
}

// Personal deadlines don't occupy time on the calendar or trigger AI runs.
async function updateTasks(ctx: Context, a: TaskAction, key: string): Promise<PersonalData> {
  const { store, ownerId } = ctx;
  const saved = await store.kv.get<DailyTask[]>(ownerId, key);
  const tasks = structuredClone(saved ?? []);
  if (a.kind === "tasks") return { tasks };
  const index = tasks.findIndex((t) => t.id === a.id);
  if (a.id && index < 0) throw new PersonalError("This task no longer exists.");
  if (a.kind === "removeTask") tasks.splice(index, 1);
  else if (a.kind === "completeTask") tasks[index]!.done = a.done;
  else {
    const fields = { title: a.title.trim(), note: a.note.trim(), due: a.due };
    if (index >= 0) Object.assign(tasks[index]!, fields);
    else tasks.push({ ...fields, id: randomUUID(), done: false });
  }
  if (!ctx.current() || !(await store.kv.compareAndSet(ownerId, key, saved, tasks)))
    throw new PersonalError("Tasks changed. Refresh and retry.");
  return { tasks };
}

export async function mailbox(ctx: Context, a: MailAction, sources: Account[], key: string): Promise<PersonalData> {
  const { store, ownerId } = ctx;
  const mayWrite = authorize(ctx.principal, PERMISSIONS.TOOLS_WRITE, { workspaceId: ctx.workspaceId });
  return runMailbox({
    current: () => ctx.current(),
    classify: (system, input) => ctx.classify(system, input),
    load: () => store.kv.get<MailState>(ownerId, key),
    save: (prior, next) => store.kv.compareAndSet(ownerId, key, prior, next)
  }, a, sources, mayWrite);
}

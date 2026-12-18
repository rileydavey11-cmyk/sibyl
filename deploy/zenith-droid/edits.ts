import {
  personalAction,
  type AgendaEvent,
  type DailyTask,
  type MailState,
  type MailItem,
  type PersonalAction
} from "../../packages/protocol/src/personal";
import { PersonalError } from "../../apps/gateway/src/personal/mailbox";

export type Edit = Extract<
  PersonalAction,
  { kind: "event" | "task" | "folder" | "file" | "priority" | "completeTask" }
>;
export type Snapshot = { events: AgendaEvent[]; tasks: DailyTask[]; mail: MailState };
export type Proposal = { action: Edit; summary: string };
export const editIntent = (text: string) =>
  /\b(add|create|set|book|block|schedule|reschedule|move|change|shift|push|delay|reserve|update|rename|file|sort|organise|organize|put|mark|complete|plan|edit|remind|make|finish|archive|transfer|save)\b/i.test(
    text
  ) &&
  /\b(calendar|agenda|events?|appointments?|meeting|schedule|tasks?|remind|reminders?|due|deadline|tomorrow|today|tonight|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday|folders?|mail|inbox|focused|other|emails?|messages?|gmail|outlook|zenith)\b|\d\s*(am|pm)\b/i.test(
    text
  );

function dates(zone: string) {
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  });
  const local = (time: number) => fmt.format(time).replace(" ", "T");
  function parse(value: unknown) {
    if (typeof value !== "string" || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value))
      throw new PersonalError("Please include the date and time.");
    const wall = Date.parse(value + "Z");
    if (!Number.isFinite(wall)) throw new PersonalError("Please check the date and time.");
    // Resolve the UTC offsets on both sides of a possible daylight-saving change.
    const candidates = new Set<number>();
    for (const probe of [wall - 86400000, wall + 86400000]) {
      const utc = wall + (probe - Date.parse(local(probe) + "Z"));
      if (local(utc) === value) candidates.add(utc);
    }
    if (candidates.size !== 1)
      throw new PersonalError("That local time is missing or ambiguous. Choose a different time.");
    return [...candidates][0]!;
  }
  return { parse, show: (time: number) => local(time).replace("T", " ") + " (" + zone + ")" };
}
export function editPrompt(zone: string) {
  const now = new Intl.DateTimeFormat("en-NZ", {
    timeZone: zone,
    dateStyle: "full",
    timeStyle: "short"
  }).format(new Date());
  return `You are Zenith. Local time is ${now} in ${zone}. Answer ordinary questions normally. Only when explicitly asked to change the workspace, propose ONE change with only a JSON object in one of these formats. Never claim changes were made. The user must review each proposal. Ask a short clarification for missing information. You cannot send, delete, or change external accounts.
{"kind":"event","title":"title","start":"YYYY-MM-DDTHH:mm","end":"YYYY-MM-DDTHH:mm","note":"optional"}
{"kind":"task","title":"title","due":"YYYY-MM-DDTHH:mm or null"}
{"kind":"completeTask","match":"existing task title"}
{"kind":"folder","name":"mail folder name","description":"what belongs here"}
{"kind":"file","match":"unique email subject or sender","folder":"existing folder name or Inbox"}
{"kind":"priority","match":"unique inbox subject or sender","focused":true}
Use priority with true for Focused or false for Other. Use local 24-hour times without offset. Resolve relative dates. Events are fixed times (default one hour if only a start is supplied). Tasks are deadlines. To EDIT an existing Zenith event, task or mail folder include "match" with its previous title or name, and just changed fields. Preserve duration when moving an event unless specified. Never invent IDs or mailbox contents. For a follow-up, use the conversation to identify the requested item.`;
}
const norm = (s: string) => s.trim().toLowerCase();
function unique<T>(rows: T[], term: string, names: (row: T) => string[], kind: string) {
  const q = norm(term);
  if (!q) throw new PersonalError("Which " + kind + " do you mean?");
  const exact = rows.filter((r) => names(r).some((n) => norm(n) === q));
  const matches = exact.length ? exact : rows.filter((r) => names(r).some((n) => norm(n).includes(q)));
  if (matches.length !== 1)
    throw new PersonalError(
      matches.length
        ? "More than one " + kind + " matches. Please be more specific."
        : "I couldn’t find that " + kind + ". Check the name and try again."
    );
  return matches[0]!;
}
export function before(state: Snapshot, action: Edit) {
  switch (action.kind) {
    case "folder":
      return JSON.stringify(state.mail.folders);
    case "priority":
    case "file":
      return JSON.stringify([
        state.mail.folders,
        state.mail.filed.map((f) => [f.folder, f.message.account, f.message.id])
      ]);
    case "event":
      return JSON.stringify(
        state.events.filter((e) => e.id === action.id || norm(e.title) === norm(action.title))
      );
    default:
      return JSON.stringify(
        state.tasks.filter(
          (t) => t.id === action.id || (action.kind === "task" && norm(t.title) === norm(action.title))
        )
      );
  }
}
export async function propose(
  text: string,
  zone: string,
  state: Snapshot,
  inbox: () => Promise<MailItem[]>
): Promise<Proposal | string> {
  const raw = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  if (!raw.startsWith("{"))
    return /^(done|i(?:’ve|'ve| have)? (?:moved|added|scheduled|created|updated|filed|changed))\b/i.test(raw)
      ? "No change was applied. Please ask for one change at a time."
      : text;
  const invalid = "I couldn’t prepare that change. Please specify one event, task, folder or email.";
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw);
  } catch {
    return invalid;
  }
  const field = (name: string, fallback = "") => {
    const v = obj[name] ?? fallback;
    if (typeof v !== "string") throw new PersonalError(invalid);
    return v.trim();
  };
  const time = dates(zone);
  const match = field("match");
  let action: Edit;
  let summary: string;
  if (obj.kind === "event") {
    const old = match ? unique(state.events, match, (e) => [e.title], "Zenith event") : undefined;
    const start = old && obj.start === undefined ? old.start : time.parse(obj.start);
    const end = obj.end !== undefined ? time.parse(obj.end) : start + (old ? old.end - old.start : 3600000);
    action = {
      kind: "event",
      id: old?.id,
      title: field("title", old?.title),
      note: field("note", old?.note),
      start,
      end
    };
    if (end <= start) throw new PersonalError("Please give an end time after the start.");
    summary =
      (old
        ? "Update “" + old.title + "” from " + time.show(old.start) + " to "
        : "Add to Zenith Calendar · ") +
      action.title +
      " · " +
      time.show(start) +
      " – " +
      time.show(end) +
      (action.note ? " · " + action.note : "");
  } else if (obj.kind === "task" || obj.kind === "completeTask") {
    const old = match ? unique(state.tasks, match, (t) => [t.title], "task") : undefined;
    if (obj.kind === "completeTask") {
      if (!old || old.done) throw new PersonalError("Please name an unfinished task.");
      action = { kind: "completeTask", id: old.id, done: true };
      summary = "Complete task · " + old.title;
    } else {
      action = {
        kind: "task",
        id: old?.id,
        title: field("title", old?.title),
        note: field("note", old?.note),
        due: obj.due === null ? null : obj.due === undefined ? (old?.due ?? null) : time.parse(obj.due)
      };
      summary =
        (old ? "Update task “" + old.title + "” to " : "Add task · ") +
        action.title +
        (action.due ? " · Due " + time.show(action.due) : " · No deadline") +
        (action.note ? " · " + action.note : "");
    }
  } else if (obj.kind === "folder") {
    const old = match ? unique(state.mail.folders, match, (f) => [f.name], "mail folder") : undefined;
    action = {
      kind: "folder",
      id: old?.id,
      name: field("name", old?.name),
      description: field("description", old?.description)
    };
    const name = norm(action.name);
    if (
      ["inbox", "sent", "drafts"].includes(name) ||
      state.mail.folders.some((f) => f.id !== old?.id && norm(f.name) === name)
    )
      throw new PersonalError("Choose a unique folder name.");
    summary =
      (old ? "Update mail folder “" + old.name + "” to " : "Create mail folder · ") +
      action.name +
      (action.description ? " · " + action.description : "");
  } else if (obj.kind === "priority") {
    if (typeof obj.focused !== "boolean") return invalid;
    const visible = (await inbox()).filter(
      (m) => !state.mail.filed.some((f) => f.message.account === m.account && f.message.id === m.id)
    );
    const m = unique(visible, match, (m) => [m.subject, m.sender], "recent inbox email");
    action = {
      kind: "priority",
      focused: obj.focused,
      message: { account: m.account, id: m.id, box: "inbox" }
    };
    summary =
      "Move “" +
      m.subject.slice(0, 180) +
      "” from " +
      m.sender.slice(0, 120) +
      " to " +
      (obj.focused ? "Focused" : "Other") +
      " in Zenith";
  } else if (obj.kind === "file") {
    const folder =
      norm(field("folder")) === "inbox"
        ? null
        : unique(state.mail.folders, field("folder"), (f) => [f.name], "mail folder");
    const filed = state.mail.filed.map((f) => f.message);
    const recent = folder ? await inbox() : [];
    const rows = [...new Map([...recent, ...filed].map((m) => [m.account + ":" + m.id, m])).values()];
    const m = unique(rows, match, (m) => [m.subject, m.sender], "recent or filed email");
    action = {
      kind: "file",
      folder: folder?.id ?? "inbox",
      message: { account: m.account, id: m.id, box: "inbox" }
    };
    summary =
      "Move “" +
      m.subject.slice(0, 180) +
      "” from " +
      m.sender.slice(0, 120) +
      " to " +
      (folder?.name ?? "Inbox") +
      " in Zenith";
  } else return invalid;
  if (!personalAction(action)) throw new PersonalError(invalid);
  return { action, summary };
}

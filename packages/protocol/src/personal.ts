export interface AgendaEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  note: string;
  source?: string;
  link?: string;
  allDay?: boolean;
}

export type Mailbox = "inbox" | "sent" | "drafts";
export interface MailRef {
  account: string;
  id: string;
  box: Mailbox;
}
export interface MailItem extends MailRef {
  sender: string;
  subject: string;
  preview: string;
  time: number;
  focused: boolean;
  unread: boolean;
  recipient: string;
  body?: string;
  threadId?: string;
}
export interface MailFolder {
  id: string;
  name: string;
  description: string;
}
export interface FiledMail {
  folder: string;
  message: MailItem;
}
export interface MailState {
  folders: MailFolder[];
  filed: FiledMail[];
  suggestions?: { account: string; id: string; name: string }[];
}
export interface ComposeMail {
  kind: "compose";
  account: string;
  operation: "send" | "draft";
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  threadId?: string;
}
export interface DailyTask {
  id: string;
  title: string;
  note: string;
  due: number | null;
  done: boolean;
}
export type TaskAction =
  | { kind: "tasks" }
  | { kind: "task"; id?: string; title: string; note: string; due: number | null }
  | { kind: "completeTask"; id: string; done: boolean }
  | { kind: "removeTask"; id: string };
export type FocusAction =
  | { kind: "focus"; account: string; enabled: boolean; reset?: boolean }
  | { kind: "priority"; message: MailRef; focused: boolean };
export type PersonalAction =
  | FocusAction
  | TaskAction
  | ComposeMail
  | { kind: "agenda"; start: number; end: number }
  | { kind: "event"; id?: string; title: string; note: string; start: number; end: number }
  | { kind: "removeEvent"; id: string }
  | { kind: "schedule"; id?: string; name: string; instruction: string; cron: string; timezone: string }
  | { kind: "sortAll"; account?: string; continuation?: string }
  | { kind: "mail"; box: Mailbox; focusNow?: true; startup?: boolean; previews?: boolean; cursors?: Record<string, string> }
  | { kind: "read"; message: MailRef }
  | { kind: "folder"; name: string; description: string; id?: string }
  | { kind: "removeFolder"; id: string }
  | { kind: "file"; message: MailRef; folder: string };
export interface PersonalData {
  previewOnly?: boolean;
  sort?: { moved: number; suggested: number; continuation?: string; failures: string[] };
  aiAccounts?: string[];
  focusUpdate?: { account: string; id: string; focused: boolean }[];
  tasks?: DailyTask[];
  events?: AgendaEvent[];
  accounts?: { id: string; label: string; canSend: boolean; canDraft: boolean }[];
  mail?: MailItem[];
  cursors?: Record<string, string>;
  message?: MailItem;
  state?: MailState;
  notice?: string;
}
export interface PersonalRequest {
  type: "personal.request";
  workspaceId: string;
  requestId: string;
  action: PersonalAction;
}
export interface PersonalResult {
  type: "personal.result";
  workspaceId: string;
  requestId: string;
  data?: PersonalData;
  error?: string;
}

const text = (s: unknown, max = 512) => typeof s === "string" && !!s.trim() && s.length <= max;
const box = (s: unknown) => s === "inbox" || s === "sent" || s === "drafts";
const ref = (m: MailRef | undefined) => m && text(m.account) && text(m.id) && box(m.box);
const dates = (a: { start: number; end: number }) =>
  Number.isSafeInteger(a.start) &&
  Number.isSafeInteger(a.end) &&
  a.start > 0 &&
  a.end < 8640000000000000 &&
  a.start < a.end;
export function personalAction(value: unknown): value is PersonalAction {
  if (!value || typeof value !== "object") return false;
  const a = value as PersonalAction;
  switch (a.kind) {
    case "focus":
      return text(a.account) && typeof a.enabled === "boolean" && (a.reset === undefined || typeof a.reset === "boolean");
    case "priority":
      return !!ref(a.message) && a.message.box === "inbox" && typeof a.focused === "boolean";
    case "tasks":
      return true;
    case "task":
      return (
        (a.id === undefined || text(a.id)) &&
        text(a.title, 160) &&
        typeof a.note === "string" &&
        a.note.length <= 4000 &&
        (a.due === null || (Number.isSafeInteger(a.due) && a.due > 0 && a.due < 8640000000000000))
      );
    case "completeTask":
      return text(a.id) && typeof a.done === "boolean";
    case "removeTask":
      return text(a.id);
    case "agenda":
      return dates(a) && a.end - a.start <= 50 * 86400000;
    case "event":
      return (
        dates(a) &&
        (a.id === undefined || text(a.id)) &&
        text(a.title, 160) &&
        typeof a.note === "string" &&
        a.note.length <= 4000
      );
    case "removeEvent":
    case "removeFolder":
      return text(a.id);
    case "schedule":
      return (
        (a.id === undefined || text(a.id)) &&
        text(a.name, 120) &&
        text(a.instruction, 4000) &&
        text(a.cron, 120) &&
        text(a.timezone, 64)
      );
    case "compose": {
      const addresses = (items: string[]) =>
        Array.isArray(items) &&
        items.length <= 100 &&
        items.every(
          (v) =>
            text(v, 254) && /^[^\s@<>(),;:"\x00-\x1f]+@[^\s@<>(),;:"\x00-\x1f]+\.[^\s@<>(),;:"\x00-\x1f]+$/.test(v)
        );
      return (
        text(a.account) &&
        (a.operation === "send" || a.operation === "draft") &&
        addresses(a.to) &&
        a.to.length > 0 &&
        addresses(a.cc) &&
        addresses(a.bcc) &&
        text(a.subject, 500) &&
        !/[\r\n]/.test(a.subject) &&
        text(a.body, 50000) &&
        (a.threadId === undefined || (text(a.threadId, 200) && /^[a-zA-Z0-9_-]+$/.test(a.threadId)))
      );
    }
    case "sortAll":
      return (a.account === undefined || text(a.account)) && (a.continuation === undefined || text(a.continuation, 64));
    case "mail":
      return (
        box(a.box) &&
        (a.focusNow === undefined || (a.focusNow === true && a.box === "inbox" && !a.cursors && !a.startup && !a.previews)) &&
        (a.startup === undefined || (a.startup === true && a.box === "inbox")) &&
        (a.previews === undefined || typeof a.previews === "boolean") &&
        (a.cursors === undefined ||
          (!!a.cursors &&
            typeof a.cursors === "object" &&
            !Array.isArray(a.cursors) &&
            Object.values(a.cursors).every((s) => text(s, 2048))))
      );
    case "read":
      return !!ref(a.message);
    case "folder":
      return (
        (a.id === undefined || text(a.id)) &&
        text(a.name, 60) &&
        typeof a.description === "string" &&
        a.description.length <= 300
      );
    case "file":
      return !!ref(a.message) && a.message.box === "inbox" && text(a.folder);
    default:
      return false;
  }
}

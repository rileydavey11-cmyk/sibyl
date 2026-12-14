import { accountKey, focus } from "./messages.js";
import type { Principal } from "@open-gpt-live/core";
import type { AgendaEvent, MailItem, Mailbox, ComposeMail } from "@open-gpt-live/protocol";
import type { ConnectorService } from "../connectors/service.js";
import { imapAccounts } from "./imap.js";

export interface Account {
  id: string;
  label: string;
  send?(mail: ComposeMail): Promise<void>;
  draft?(mail: ComposeMail): Promise<void>;
  list(box: Mailbox, cursor?: string): Promise<{ items: MailItem[]; next?: string }>;
  read(box: Mailbox, id: string): Promise<MailItem>;
}
export interface Services {
  principal: Principal;
  workspaceId: string;
  connectors?: ConnectorService | undefined;
  env: NodeJS.ProcessEnv;
}

function connected(s: Services, provider: string, group: string) {
  const def = s.connectors?.definition(provider);
  const record = def && s.connectors?.usableConnection(def, group, s.principal, s.workspaceId);
  // A shared chat integration must never become someone's personal mailbox.
  return record?.scope === "personal" ? record : undefined;
}

interface RawMessage {
  id: string;
  from?: string;
  to?: string | string[];
  subject?: string;
  threadId?: string;
  labels?: string[];
  snippet?: string;
  preview?: string;
  date?: string;
  received?: string;
  body?: string;
  unread?: boolean;
  importance?: string;
  inferenceClassification?: string;
}

export function accounts(s: Services): Account[] {
  const result: Account[] = [];
  for (const provider of ["google", "microsoft"]) {
    const google = provider === "google";
    const record = connected(s, provider, google ? "gmail_read" : "mail_read");
    if (!record) continue;
    const id = accountKey(record.id, record.account ?? String(record.createdAt));
    const run = async (name: string, input: Record<string, unknown>) =>
      (await s.connectors!.runActionAs(record.id, name, input, AbortSignal.timeout(30000))).data;
    const normalise = (box: Mailbox, v: RawMessage): MailItem => ({
      account: id,
      box,
      id: v.id,
      sender: v.from ?? "",
      subject: v.subject || "(No subject)",
      recipient: Array.isArray(v.to) ? v.to.join(", ") : (v.to ?? ""),
      time: Date.parse(v.date || v.received || "") || 0,
      unread: !!v.unread,
      focused: focus(v.from ?? "", v.subject ?? "", v.labels ?? [], v.importance, v.inferenceClassification),
      preview: (v.snippet || v.preview || v.body || "").slice(0, 280),
      ...(google && v.threadId ? { threadId: v.threadId } : {}),
      ...(v.body !== undefined ? { body: v.body.slice(0, 100000) } : {})
    });
    // Bind writes to the same personal account used for reading. Never fall back to a shared sender.
    const writable = (group: string) => google && !!record.account && connected(s, "google", group)?.id === record.id;
    const write =
      (name: string) =>
      async ({ to, cc, bcc, subject, body, threadId }: ComposeMail) => {
        const data = (await run(name, { to, cc, bcc, subject, body, threadId })) as {
          messageId?: string;
          draftId?: string;
        };
        if (!(name === "gmail_send" ? data.messageId : data.draftId)) throw new Error("No confirmation from Gmail");
      };
    result.push({
      ...(writable("gmail_send") ? { send: write("gmail_send") } : {}),
      ...(writable("gmail_draft") ? { draft: write("gmail_create_draft") } : {}),
      id,
      label: record.account || (google ? "Gmail" : "Outlook"),
      async list(box, cursor) {
        const page = (
          google
            ? await run("gmail_search", {
                query: "in:" + (box === "drafts" ? "draft" : box),
                maxResults: 25,
                pageToken: cursor
              })
            : await run("outlook_search", {
                folder: box === "sent" ? "sentitems" : box,
                maxResults: 25,
                pageOffset: cursor
              })
        ) as { messages: RawMessage[]; nextPageToken?: string };
        return {
          items: page.messages.map((v) => normalise(box, v)),
          ...(page.nextPageToken ? { next: page.nextPageToken } : {})
        };
      },
      async read(box, messageId) {
        if (messageId === "." || messageId === "..") throw new Error("Invalid message");
        return normalise(
          box,
          (await run(google ? "gmail_read_message" : "outlook_read_message", { messageId })) as RawMessage
        );
      }
    });
  }
  return [...result, ...imapAccounts(s)];
}

interface RemoteEvent {
  id: string;
  summary?: string;
  subject?: string;
  start: string;
  end: string;
  location?: string;
  allDay?: boolean;
  link?: string;
  status?: string;
}
export async function calendars(s: Services, start: number, end: number) {
  const events: AgendaEvent[] = [];
  const failed: string[] = [];
  const from = new Date(start).toISOString(),
    to = new Date(end).toISOString();
  await Promise.all(
    ["google", "microsoft"].map(async (provider) => {
      const record = connected(s, provider, "calendar_read");
      if (!record) return;
      const google = provider === "google";
      const source = google ? "Google" : "Outlook";
      try {
        const { data } = await s.connectors!.runActionAs(
          record.id,
          google ? "calendar_list_events" : "outlook_list_events",
          google ? { timeMin: from, timeMax: to, maxResults: 100 } : { start: from, end: to, maxResults: 100 },
          AbortSignal.timeout(25000)
        );
        const items = (data as { events: RemoteEvent[] }).events;
        if (items.length === 100) failed.push(source + " shows the first 100 events");
        for (const e of items) {
          if (e.status === "cancelled") continue;
          const stamp = (v: string) => Date.parse(e.allDay ? v.slice(0, 10) : v.replace(/ \(UTC\)$/, "Z"));
          const a = stamp(e.start),
            b = stamp(e.end);
          if (!(a < b)) continue;
          events.push({
            id: accountKey(record.id, e.id),
            title: e.summary || e.subject || "Busy",
            source,
            start: a,
            end: b,
            allDay: !!e.allDay,
            note: e.location ?? "",
            ...(e.link?.startsWith("https://") ? { link: e.link } : {})
          });
        }
      } catch {
        failed.push(source + " calendar unavailable");
      }
    })
  );
  return { events, failed };
}

import type { AgendaEvent, ComposeMail, Mailbox, MailItem } from "../../packages/protocol/src/index";
import { accountKey, focus } from "../../apps/gateway/src/personal/messages";
import { rawEmail } from "../../apps/gateway/src/connectors/common";
import { summary, full, type GmailMessage } from "../../apps/gateway/src/connectors/google/gmail";
import { ProviderError, remote, type MailGrant } from "./connections";

const gmail = "https://gmail.googleapis.com/gmail/v1/users/me/";
const calendar = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const segment = (id: string) => {
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(id)) throw Error("Invalid id");
  return id;
};

export function googleAccount(token: MailGrant, current: () => boolean, pageSize = 15,
  renew?: () => Promise<MailGrant>) {
  const id = accountKey("google", token.email);
  const api = <T>(url: string, body?: unknown) => {
    if (!current()) throw Error("Connection changed");
    return remote<T>(url, {
      headers: { Authorization: "Bearer " + token.access, "Content-Type": "application/json" },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {})
    });
  };
  const read = async (box: Mailbox, message: string, detail = true, get: <T>(url:string)=>Promise<T> = api): Promise<MailItem> => {
    const data = await get<GmailMessage>(
      gmail +
        "messages/" +
        segment(message) +
        (detail
          ? "?format=full"
          : "?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date")
    );
    const m = summary(data);
    return {
      id: m.id,
      account: id,
      box,
      sender: m.from ?? "",
      recipient: m.to ?? "",
      subject: m.subject || "(No subject)",
      time: Number(data.internalDate) || Date.parse(m.date ?? "") || 0,
      preview: (m.snippet || "").slice(0, 280),
      focused: focus(m.from ?? "", m.subject ?? "", m.labels ?? []),
      unread: !!m.unread,
      ...(m.threadId ? { threadId: m.threadId } : {}),
      ...(detail ? { body: full(data).body.slice(0, 100000) } : {})
    };
  };
  async function write(a: ComposeMail) {
    let replyId: string | undefined;
    if (a.threadId) {
      const t = await api<{ messages?: GmailMessage[] }>(
        gmail + "threads/" + segment(a.threadId) + "?format=metadata&metadataHeaders=Message-ID"
      );
      replyId = t.messages?.at(-1)?.payload?.headers?.find((h) => h.name.toLowerCase() === "message-id")?.value;
    }
    const raw = rawEmail({
      to: a.to,
      cc: a.cc,
      bcc: a.bcc,
      subject: a.subject,
      body: a.body,
      ...(replyId ? { inReplyTo: replyId, references: replyId } : {})
    });
    const message = { raw, ...(a.threadId ? { threadId: a.threadId } : {}) };
    const draft = a.operation === "draft";
    const saved = await api<{ id: string }>(
      gmail + (draft ? "drafts" : "messages/send"),
      draft ? { message } : message
    );
    if (!saved.id) throw Error("Missing confirmation");
  }
  return {
    id,
    label: token.email,
    provider: "google" as const,
    hasMail: token.permissions?.mail !== false,
    hasCalendar: token.permissions?.calendar !== false,
    ...(token.permissions?.compose === false ? {} : { send: write, draft: write }),
    read,
    async search(terms: string[], sender: boolean) {
      // This instance belongs to one account and one request. Limit retries
      // and share a single refresh if two header reads report an expired token.
      let refresh: Promise<MailGrant> | undefined;
      let retries = Math.min(3, Math.max(0, pageSize - 2));
      async function get<T>(url: string, alternate?: string): Promise<T> {
        const original = token;
        try {
          return await api<T>(url);
        } catch (error) {
          if (!current() || retries <= 0) throw error;
          const failure = error instanceof ProviderError ? error : undefined;
          if (failure?.status === 401 && renew) {
            if (original !== initial) throw error;
            retries--;
            token = await (refresh ??= renew());
          } else if (alternate && (failure?.status === 400 || error instanceof SyntaxError)) {
            retries--;
            url = alternate;
          } else if (failure?.limited || (failure && failure.status >= 500) ||
                     error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
            retries--;
            await new Promise(resolve => setTimeout(resolve, 1000));
          } else throw error;
          return api<T>(url);
        }
      }
      const initial = token;
      const clauses = terms.map(term => (sender ? "from:" : "subject:") + '"' + term + '"');
      // Use the ordinary Gmail list response, including the empty mailbox
      // result. An alternate query keeps the same scope and match conditions.
      const maxResults = String(Math.min(6, Math.max(1, pageSize - retries)));
      const url = (params: Record<string,string>) => gmail + "messages?" + new URLSearchParams({...params,maxResults});
      const listMatches = () => get<{messages?: {id:string}[]}>(
        url({labelIds:"INBOX", q:clauses.join(" OR ")}),
        url({q:"in:inbox {" + clauses.join(" ") + "}"})
      );
      const ids = (await listMatches()).messages ?? [];
      const items: MailItem[] = [];
      const missing = new Set<string>();
      for (let i=0; i<ids.length; i+=2) {
        const pair = await Promise.all(ids.slice(i,i+2).map(async m => {
          try {
            return await read("inbox",m.id,false,get);
          } catch (error) {
            if (!(error instanceof ProviderError && error.status === 404)) throw error;
            missing.add(m.id);
          }
        }));
        for (const item of pair) if (item) items.push(item);
      }
      // Only ignore a vanished message if a fresh search confirms the
      // remaining results. Never substitute an older email on a read error.
      if (missing.size) {
        if (retries-- <= 0) throw new ProviderError(404);
        const fresh = (await listMatches()).messages ?? [];
        if (fresh.length !== items.length || fresh.some(m => !items.some(item => item.id === m.id)))
          throw new ProviderError(404);
      }
      return items;
    },
    async list(box: Mailbox, cursor?: string, preview?: (items: MailItem[]) => void, filed?: Set<string>) {
      const query = new URLSearchParams({
        labelIds: box === "drafts" ? "DRAFT" : box.toUpperCase(),
        maxResults: String(pageSize),
        fields: "messages(id),nextPageToken"
      });
      if (cursor) query.set("pageToken", cursor);
      const list = await api<{ messages?: { id: string }[]; nextPageToken?: string }>(gmail + "messages?" + query);
      const ready: MailItem[] = [];
      // Already filed IDs need no metadata fetch during startup.
      const rows = (list.messages ?? []).filter(m => !filed?.has(id + ":" + m.id));
      const items = await Promise.all(rows.map(async m => {
        const item = await read(box, m.id, false);
        if (preview && rows.length > 4 && ready.push(item) === 4) preview(ready.slice());
        return item;
      }));
      return { items, ...(list.nextPageToken ? { next: list.nextPageToken } : {}) };
    },
    async events(start: number, end: number) {
      type Stamp = { dateTime?: string; date?: string };
      type Event = {
        id: string;
        start?: Stamp;
        end?: Stamp;
        summary?: string;
        location?: string;
        htmlLink?: string;
        status?: string;
      };
      const query = new URLSearchParams({
        timeMin: new Date(start).toISOString(),
        timeMax: new Date(end).toISOString(),
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "250",
        fields: "nextPageToken,items(id,start,end,status,summary,location,htmlLink)"
      });
      const page = await api<{ items?: Event[]; nextPageToken?: string }>(calendar + "?" + query);
      const stamp = (v?: Stamp) => Date.parse(v?.dateTime || v?.date || "");
      const events: AgendaEvent[] = [];
      for (const e of page.items ?? []) {
        const a = stamp(e.start),
          b = stamp(e.end);
        if (e.status === "cancelled" || !(a < b)) continue;
        events.push({
          id: accountKey(id, e.id),
          source: "Google",
          title: e.summary || "Busy",
          start: a,
          end: b,
          note: e.location || "",
          allDay: !!e.start?.date,
          ...(e.htmlLink?.startsWith("https://") ? { link: e.htmlLink } : {})
        });
      }
      return { events, notice: page.nextPageToken ? "Showing the first 250 Google events." : "" };
    }
  };
}

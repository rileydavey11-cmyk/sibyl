import type { AgendaEvent, ComposeMail, Mailbox, MailItem } from "../../packages/protocol/src/index";
import { accountKey, focus } from "../../apps/gateway/src/personal/messages";
import { htmlToText } from "../../apps/gateway/src/connectors/trim";
import { remote, type MailGrant } from "./connections";

const me = "https://graph.microsoft.com/v1.0/me";
const folder = { inbox: "inbox", sent: "sentitems", drafts: "drafts" };
const fields =
  "id,subject,from,toRecipients,receivedDateTime,sentDateTime,lastModifiedDateTime,bodyPreview,isRead,inferenceClassification,importance";
type Address = { emailAddress?: { name?: string; address?: string } };
type Message = {
  id: string;
  subject?: string;
  from?: Address;
  toRecipients?: Address[];
  receivedDateTime?: string;
  sentDateTime?: string;
  lastModifiedDateTime?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  isRead?: boolean;
  importance?: string;
  inferenceClassification?: string;
};
type Event = {
  id: string;
  subject?: string;
  start?: { dateTime: string };
  end?: { dateTime: string };
  isAllDay?: boolean;
  location?: { displayName?: string };
  isCancelled?: boolean;
  webLink?: string;
};
type Page<T> = { value: T[]; "@odata.nextLink"?: string };
const address = (r?: Address) => {
  const a = r?.emailAddress;
  return a?.name && a.address ? a.name + " <" + a.address + ">" : a?.address || "";
};
const recipients = (list: string[]) => list.map((address) => ({ emailAddress: { address } }));

export function outlookAccount(token: MailGrant, current: () => boolean) {
  const id = accountKey("microsoft", token.subject!);
  const headers = {
    Authorization: "Bearer " + token.access,
    Prefer: 'outlook.body-content-type="text", outlook.timezone="UTC"'
  };
  const get = <T>(url: string) => {
    if (!current()) throw Error("Connection changed");
    return remote<T>(url, { headers });
  };
  function normalise(m: Message, box: Mailbox): MailItem {
    const sender = address(m.from),
      subject = m.subject || "(No subject)";
    const time =
      (box === "drafts" ? m.lastModifiedDateTime : box === "sent" ? m.sentDateTime : m.receivedDateTime) ||
      m.receivedDateTime;
    const body = m.body?.content || "";
    return {
      id: m.id,
      account: id,
      box,
      subject,
      sender,
      recipient: (m.toRecipients ?? []).map(address).join(", "),
      focused: focus(sender, subject, [], m.importance, m.inferenceClassification),
      unread: m.isRead === false,
      time: Date.parse(time || "") || 0,
      preview: (m.bodyPreview || "").slice(0, 280),
      ...(m.body
        ? { body: (m.body.contentType?.toLowerCase() === "html" ? htmlToText(body) : body).slice(0, 100000) }
        : {})
    };
  }
  async function write(a: ComposeMail) {
    if (!current()) throw Error("Connection changed");
    const message = {
      subject: a.subject,
      body: { contentType: "Text", content: a.body },
      toRecipients: recipients(a.to),
      ccRecipients: recipients(a.cc),
      bccRecipients: recipients(a.bcc)
    };
    const draft = a.operation === "draft";
    const r = await fetch(me + (draft ? "/messages" : "/sendMail"), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(draft ? message : { message })
    });
    if (r.status !== (draft ? 201 : 202)) throw Error("Missing confirmation");
    await r.body?.cancel();
  }
  return {
    id,
    label: token.email,
    provider: "microsoft" as const,
    hasMail: true,
    hasCalendar: true,
    send: write,
    draft: write,
    async search(terms: string[], sender: boolean) {
      const key = sender ? "from:" : "subject:";
      const clauses = terms.map(term => term.includes(" ")
        ? "(" + term.split(" ").map(word => key + word).join(" AND ") + ")"
        : key + term);
      const params = new URLSearchParams({$select: fields, $top:"25", $search:'"'+clauses.join(" OR ")+'"'});
      const page = await get<Page<Message>>(me+"/mailFolders/inbox/messages?"+params);
      return page.value.map(m=>normalise(m,"inbox"));
    },
    async list(box: Mailbox, cursor?: string) {
      // Never follow a browser-supplied URL with a bearer token. Carry only the
      // Graph query from the next page, with a fixed account and folder.
      const path = me + "/mailFolders/" + folder[box] + "/messages";
      if (cursor && !cursor.startsWith("?")) throw Error("Invalid page");
      const order =
        box === "drafts" ? "lastModifiedDateTime" : box === "sent" ? "sentDateTime" : "receivedDateTime";
      const page = await get<Page<Message>>(
        path +
          (cursor ||
            "?" +
              new URLSearchParams({
                $select: fields,
                $top: "15",
                $orderby: order + " desc"
              }))
      );
      const next = page["@odata.nextLink"] ? new URL(page["@odata.nextLink"]).search : "";
      return { items: page.value.map((m) => normalise(m, box)), ...(next ? { next } : {}) };
    },
    async read(box: Mailbox, key: string) {
      if (!/^[a-zA-Z0-9_+=/-]{1,512}$/.test(key)) throw Error("Invalid message");
      return normalise(
        await get<Message>(me + "/messages/" + encodeURIComponent(key) + "?$select=" + fields + ",body"),
        box
      );
    },
    async events(start: number, end: number) {
      const query = new URLSearchParams({
        startDateTime: new Date(start).toISOString(),
        endDateTime: new Date(end).toISOString(),
        $top: "250",
        $select: "id,subject,start,end,location,isAllDay,isCancelled,webLink"
      });
      const page = await get<Page<Event>>(me + "/calendarView?" + query);
      const events: AgendaEvent[] = [];
      for (const e of page.value) {
        const stamp = (v?: string) => (v ? Date.parse(v + (/Z|[+-]\d\d:\d\d$/.test(v) ? "" : "Z")) : NaN);
        const a = stamp(e.start?.dateTime),
          b = stamp(e.end?.dateTime);
        if (e.isCancelled || !(a < b)) continue;
        events.push({
          id: accountKey(id, e.id),
          source: "Outlook",
          title: e.subject || "Busy",
          start: a,
          end: b,
          allDay: !!e.isAllDay,
          note: e.location?.displayName || "",
          ...(e.webLink?.startsWith("https://") ? { link: e.webLink } : {})
        });
      }
      return { events, notice: page["@odata.nextLink"] ? "Showing the first 250 Outlook events." : "" };
    }
  };
}

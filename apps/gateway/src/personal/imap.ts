import { ImapFlow } from "imapflow";
import PostalMime from "postal-mime";
import type { MailItem, Mailbox } from "@open-gpt-live/protocol";
import { htmlToText } from "../connectors/trim.js";
import type { Account, Services } from "./accounts.js";
import { accountKey, focus } from "./messages.js";

interface Config {
  owner: string;
  host: string;
  port?: number;
  user: string;
  password: string;
  sent?: string;
  drafts?: string;
}

// Server-configured only. Never accept a hostname, password or mailbox path over the socket.
export function imapAccounts({ principal, env }: Services): Account[] {
  if (!env.ZENITH_IMAP_ACCOUNTS || env.SIBYL_MODE === "hosted" || principal.orgRole !== "owner" || !principal.email)
    return [];
  // Keep OAuth mail available even if the optional IMAP setting is malformed.
  let configs: unknown;
  try {
    configs = JSON.parse(env.ZENITH_IMAP_ACCOUNTS);
  } catch {
    return [];
  }
  if (!Array.isArray(configs)) return [];
  const email = principal.email.toLowerCase();
  return configs
    .filter(
      (c): c is Config =>
        c &&
        typeof c.owner === "string" &&
        c.owner.toLowerCase() === email &&
        [c.host, c.user, c.password].every((v) => typeof v === "string" && v.length > 0) &&
        (c.port === undefined || (Number.isInteger(c.port) && c.port > 0 && c.port <= 65535))
    )
    .map((c) => {
      const account = accountKey("imap", c.host, String(c.port ?? 993), c.user);
      async function fetchMail(box: Mailbox, cursor?: string, id?: string) {
        const client = new ImapFlow({
          host: c.host,
          port: c.port ?? 993,
          secure: true,
          auth: { user: c.user, pass: c.password },
          logger: false,
          connectionTimeout: 12000,
          socketTimeout: 20000,
          disableAutoIdle: true
        });
        client.on("error", () => client.close());
        try {
          await client.connect();
          let path = "INBOX";
          if (box !== "inbox") {
            const special = box === "sent" ? "\\Sent" : "\\Drafts";
            path = c[box] || (await client.list()).find((f) => f.specialUse === special)?.path || special.slice(1);
          }
          const folder = await client.mailboxOpen(path, { readOnly: true });
          const [validity, uid] = (id ?? "").split(":");
          if (id && (validity !== String(folder.uidValidity) || !/^\d+$/.test(uid ?? "")))
            throw new Error("Message no longer available");
          const end = Math.min(folder.exists, cursor && /^\d+$/.test(cursor) ? Number(cursor) : folder.exists);
          const first = Math.max(1, end - 24);
          const batch = end
            ? await client.fetchAll(
                id ? uid! : first + ":" + end,
                {
                  envelope: true,
                  flags: true,
                  uid: true,
                  internalDate: true,
                  ...(id ? { source: { maxLength: 2000000 } } : {})
                },
                { uid: !!id }
              )
            : [];
          const items: MailItem[] = [];
          for (const m of batch) {
            const e = m.envelope;
            const from = e?.from?.[0];
            const sender =
              from?.name && from.address ? `${from.name} <${from.address}>` : from?.address || from?.name || "";
            const subject = e?.subject || "(No subject)";
            const parsed = id && m.source ? await PostalMime.parse(m.source) : undefined;
            items.push({
              account,
              box,
              id: folder.uidValidity + ":" + m.uid,
              sender,
              subject,
              recipient: e?.to?.map((r) => r.address).join(", ") ?? "",
              preview: "",
              focused: !!m.flags?.has("\\Flagged") || focus(sender, subject, []),
              unread: !m.flags?.has("\\Seen"),
              time: new Date(e?.date || m.internalDate || 0).getTime() || 0,
              ...(parsed ? { body: (parsed.text || htmlToText(parsed.html || "")).slice(0, 100000) } : {})
            });
          }
          return { items, ...(first > 1 ? { next: String(first - 1) } : {}) };
        } finally {
          client.close();
        }
      }
      return {
        id: account,
        label: c.user,
        list: fetchMail,
        async read(box, id) {
          const item = (await fetchMail(box, undefined, id)).items[0];
          if (!item || item.id !== id) throw new Error("Message not found");
          return item;
        }
      };
    });
}

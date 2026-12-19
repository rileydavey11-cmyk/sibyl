import type { MailItem, PersonalAction, PersonalData } from "@open-gpt-live/protocol";
import { messageKey } from "./mail-cache";

const target = 100;
const minimum = 20;
type RequestPage = (action: PersonalAction, preview?: (data: PersonalData) => void) => Promise<PersonalData>;
type Entry = { item: MailItem; cursor?: string };
const newest = (a: Entry, b: Entry) => b.item.time - a.item.time;

// A provider page is deliberately small enough to fit one Worker request.
// Reserve up to 20 visible messages per account, then merge the newest extras.
// If more than five full mailboxes are connected, the minimum takes priority.
export async function loadStartupInbox(request: RequestPage, show: (data: PersonalData) => void, live: () => boolean) {
  const entries = new Map<string, Entry>();
  const next = new Map<string, string>();
  const visited = new Map<string, Set<string>>();
  const notices = new Set<string>();
  let cursors: Record<string, string> | undefined;
  while (live()) {
    const data = await request({ kind: "mail", box: "inbox", startup: true, previews: !cursors, cursors },
      cursors ? undefined : preview => { if (live()) show(preview); });
    if (!live()) return;
    if (data.notice) notices.add(data.notice);
    for (const id of Object.keys(cursors ?? {})) next.delete(id);
    for (const [id, token] of Object.entries(data.cursors ?? {})) {
      const seen = visited.get(id) ?? new Set<string>();
      if (seen.has(token)) {
        notices.add("A mailbox repeated a page. Refresh Mail to try again.");
        continue;
      }
      seen.add(token);
      visited.set(id, seen);
      next.set(id, token);
    }
    for (const item of data.mail ?? []) {
      const key = messageKey(item);
      if (!entries.has(key)) entries.set(key, { item, cursor: cursors?.[item.account] });
    }
    const filed = new Set(data.state?.filed.map(f => messageKey(f.message)));
    const counts = new Map<string, number>();
    const tail = new Map<string, number>();
    const reserved: Entry[] = [], extras: Entry[] = [];
    for (const entry of [...entries.values()].sort(newest)) {
      const { item } = entry;
      if (filed.has(messageKey(item))) continue;
      const count = counts.get(item.account) ?? 0;
      (count < minimum ? reserved : extras).push(entry);
      counts.set(item.account, count + 1);
      tail.set(item.account, item.time);
    }
    const slots = Math.max(0, target - reserved.length);
    const selected = reserved.concat(extras.slice(0, slots)).sort(newest);
    // A page can still contribute if it hasn't met its minimum or its
    // oldest message is newer than the last selected extra.
    const cutoff = extras[slots - 1]?.item.time ?? -Infinity;
    const pending = [...next].filter(([id]) => (counts.get(id) ?? 0) < minimum);
    // Once the minimum is met, only advance the most recent frontier.
    // This avoids repeatedly fetching old pages from quieter mailboxes.
    const frontier = [...next].sort(([a], [b]) => (tail.get(b) ?? 0) - (tail.get(a) ?? 0))[0];
    const boundary = frontier ? tail.get(frontier[0]) ?? 0 : -Infinity;
    const fillingMinimum = pending.length > 0;
    if (!fillingMinimum && slots > 0 && frontier && boundary > cutoff) pending.push(frontier);
    if (!pending.length) {
      // Revisit the page containing the first unused item on Load older.
      // mergePage deduplicates its already displayed prefix by account and ID.
      const remaining = Object.fromEntries(next);
      for (const { item, cursor } of extras.slice(slots).reverse()) {
        if (cursor) remaining[item.account] = cursor;
      }
      show({ ...data, mail: selected.map(e => e.item), cursors: remaining, notice: [...notices].join(" ") });
      return;
    }
    // Show only stable rows. Later pages can still displace older extras.
    const stable = fillingMinimum ? reserved : reserved.concat(extras.slice(0, slots).filter(e => e.item.time > boundary));
    show({ ...data, mail: stable.map(e => e.item), previewOnly: true });
    cursors = Object.fromEntries(pending);
  }
}

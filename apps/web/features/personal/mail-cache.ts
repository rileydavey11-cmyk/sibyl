import type { MailItem, Mailbox, MailState, PersonalData } from "@open-gpt-live/protocol";

export const messageKey = (m: Pick<MailItem, "account" | "id">) => m.account + ":" + m.id;
export type Pages = Partial<Record<Mailbox, { items: MailItem[]; cursors: Record<string, string>; complete?: string[] }>>;
export interface MailSnapshot {
  pages: Pages;
  sources: NonNullable<PersonalData["accounts"]>;
  state: MailState;
  aiAccounts: string[];
}

// Partial responses can contain just four headers from one mailbox. Only a
// complete first page supersedes its time window. Keep loaded older pages.
export function mergePage(pages: Pages, box: Mailbox, data: PersonalData, mode: "refresh" | "append" | "sort"): Pages {
  const prior = pages[box];
  const fresh = data.mail ?? [];
  const refresh = mode === "refresh" && !data.previewOnly;
  const complete = refresh && !data.notice && data.accounts;
  const oldest = new Map<string, number>();
  for (const m of fresh) oldest.set(m.account, Math.min(oldest.get(m.account) ?? Infinity, m.time));
  const updates = new Map(fresh.map(m => [messageKey(m), m]));
  const overlap = new Set<string>();
  const kept = (prior?.items ?? []).filter(m => {
    if (updates.has(messageKey(m))) {
      overlap.add(m.account);
      return false;
    }
    if (!complete) return true;
    if (!complete.some(a => a.id === m.account) || !data.cursors?.[m.account]) return false;
    return m.time <= (oldest.get(m.account) ?? Infinity);
  });
  const cursors = { ...prior?.cursors };
  const exhausted = new Set(prior?.complete);
  if (refresh || mode === "append") {
    for (const id of Object.keys(cursors)) {
      if (!data.notice || oldest.has(id)) delete cursors[id];
    }
    Object.assign(cursors, data.cursors);
    for (const id of Object.keys(cursors)) {
      if (refresh && exhausted.has(id) && overlap.has(id)) delete cursors[id];
      else {
        exhausted.delete(id);
        // A foreground first-page refresh must not rewind the deeper startup
        // cursor if its last row is already in the contiguous loaded window.
        const boundary = fresh.find(m => m.account === id && m.time === oldest.get(id));
        if (refresh && prior?.cursors[id] && boundary &&
            prior.items.some(m => messageKey(m) === messageKey(boundary)) &&
            kept.some(m => m.account === id && m.time <= boundary.time)) {
          cursors[id] = prior.cursors[id];
        }
      }
    }
  }
  if (mode === "sort" && data.sort && !data.sort.continuation && !data.sort.failures.length) {
    for (const {id} of data.accounts ?? []) {
      delete cursors[id];
      exhausted.add(id);
    }
  }
  const next: Pages = { ...pages, [box]: { items: [...updates.values(), ...kept], cursors, complete: [...exhausted] } };
  if (complete) {
    for (const name of Object.keys(next) as Mailbox[]) {
      const page = next[name];
      if (!page || name === box) continue;
      const items = page.items.filter(m => complete.some(a => a.id === m.account));
      if (items.length !== page.items.length) next[name] = { ...page, items };
    }
  }
  return next;
}

// The Worker provides a separate non-login key per authenticated session
// and set of linked accounts. Never persist the key, cursors or opened bodies.
let memory: { key: string; snapshot: MailSnapshot } | undefined;
let pending: { key: string; promise: Promise<MailSnapshot | undefined> } | undefined;
export const cachedMail = (key: string) => memory?.key === key ? memory.snapshot : undefined;
async function encryptionKey(key: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}
type Encrypted = { iv: Uint8Array<ArrayBuffer>; bytes: ArrayBuffer };
function storage(value?: Encrypted, current?: () => boolean) {
  return new Promise<Encrypted | undefined>((resolve, reject) => {
    const db = indexedDB.open("zenith-mail-v1", 1);
    db.onupgradeneeded = () => db.result.createObjectStore("previews");
    db.onerror = db.onblocked = () => reject();
    db.onsuccess = () => {
      const connection = db.result;
      try {
        if (current && !current()) return resolve(undefined);
        const tx = connection.transaction("previews", value ? "readwrite" : "readonly");
        const store = tx.objectStore("previews");
        const request = value ? store.put(value, "last") : store.get("last");
        tx.oncomplete = () => resolve(value ? undefined : request.result);
        tx.onabort = tx.onerror = () => reject();
      } catch (e) { reject(e); }
      finally { connection.close(); }
    };
  });
}
export function restoreMail(key: string): Promise<MailSnapshot | undefined> {
  if (!key || cachedMail(key)) return Promise.resolve(cachedMail(key));
  if (pending?.key === key) return pending.promise;
  const previous = memory;
  const promise = (async () => {
    const saved = await storage();
    if (!saved) return;
    const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: saved.iv }, await encryptionKey(key), saved.bytes);
    const snapshot: MailSnapshot = JSON.parse(new TextDecoder().decode(clear));
    if (memory === previous && pending?.key === key) memory = { key, snapshot };
    return cachedMail(key);
  })().catch(() => undefined).finally(() => {
    if (pending?.key === key) pending = undefined;
  });
  pending = { key, promise };
  return promise;
}
export function saveMail(key: string, snapshot: MailSnapshot) {
  if (!key) return;
  const entry = memory = { key, snapshot };
  // Coalesce successive preview, refresh and priority updates.
  setTimeout(async () => {
    if (entry !== memory) return;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const text = JSON.stringify(snapshot, (k, v) => k === "body" ? undefined : k === "cursors" ? {} : v);
      const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(key), new TextEncoder().encode(text));
      await storage({ iv, bytes }, () => entry === memory);
    } catch { /* Storage unavailable. Keep the in-memory copy. */ }
  }, 100);
}

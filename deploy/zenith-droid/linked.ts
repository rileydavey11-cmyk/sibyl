import type { MailState } from "../../packages/protocol/src/index";
import { accountKey } from "../../apps/gateway/src/personal/messages";
import type { SiteEnv } from "./site";
import {
  seal,
  unseal,
  refreshGoogle,
  refreshMicrosoft,
  type MailGrant,
  type MailProvider
} from "./connections";
import { googleAccount } from "./google";
import { outlookAccount } from "./outlook";

type Entry = { provider: MailProvider; slot: string; encrypted: string };
interface Store {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  drop(key: string): void;
}
function identifier(provider: MailProvider, token: MailGrant) {
  return accountKey(provider, provider === "microsoft" ? token.subject! : token.email);
}
export class LinkedAccounts {
  constructor(
    private env: SiteEnv,
    private store: Store
  ) {}
  private entries(): Entry[] {
    const entries = this.store.get<Entry[]>("mailAccounts");
    if (entries) return entries;
    // Read the original encrypted grant in place. Keep its encryption context
    // and message IDs on the first write, including an automatic refresh.
    const first = this.store.get<string>("google");
    return first ? [{ provider: "google", slot: "google", encrypted: first }] : [];
  }
  private save(entries: Entry[]) {
    this.store.put("mailAccounts", entries);
    this.store.drop("google");
  }
  async list(workspace: string) {
    return Promise.all(
      this.entries().map(async (entry) => ({
        ...entry,
        token: await unseal<MailGrant>(this.env, workspace, entry.slot, entry.encrypted).catch(() => null)
      }))
    );
  }
  async link(
    workspace: string,
    provider: MailProvider,
    token: MailGrant,
    target: string | undefined,
    valid: () => boolean
  ) {
    const rows = await this.list(workspace);
    const key = identifier(provider, token);
    let existing = rows.find(
      (r) => r.provider === provider && r.token && identifier(provider, r.token) === key
    );
    // A calendar-only Google consent has no mailbox address to match.
    // Never replace it implicitly on Add. An explicit reconnect can upgrade it.
    if (provider === "google" && !token.email && existing && !target) return "unchanged";
    if (target && !existing && provider === "google") {
      existing = rows.find((r) => r.slot === target && r.provider === provider && r.token?.email === "");
    }
    if (target && target !== existing?.slot) return "unchanged";
    const prior = existing?.token;
    const next = token.permissions;
    if (
      prior &&
      next &&
      (["mail", "compose", "calendar"] as const).some((k) => prior.permissions?.[k] !== false && !next[k])
    )
      return "unchanged";
    const slot = existing?.slot ?? provider + ":" + key;
    const encrypted = await seal(this.env, workspace, slot, token);
    // Read fresh after encryption so concurrent refreshes to other accounts survive.
    if (!valid()) return "expired";
    const entries = this.entries();
    const index = entries.findIndex((r) => r.slot === slot);
    if (index < 0) {
      if (entries.length >= 10) return "limit";
      entries.push({ slot, provider, encrypted });
    } else entries[index] = { slot, provider, encrypted };
    this.save(entries);
    this.store.put("googleRevision", crypto.randomUUID());
    return "ok";
  }
  async disconnect(workspace: string, provider: MailProvider, slot: string | null) {
    const rows = (await this.list(workspace)).filter((r) => r.provider === provider);
    // Older clients can safely remove a sole grant, never a collection.
    const selected = slot ? rows.find((r) => r.slot === slot) : rows.length === 1 ? rows[0] : undefined;
    if (!selected) return !slot && !rows.length;
    const entries = this.entries();
    if (!entries.some((r) => r.slot === selected.slot && r.encrypted === selected.encrypted)) return false;
    this.save(entries.filter((r) => r.slot !== selected.slot));
    const state = this.store.get<MailState>("mail");
    if (selected.token) this.store.drop("focus:" + identifier(provider, selected.token));
    if (state && selected.token) {
      const account = identifier(provider, selected.token);
      if (state.suggestions) state.suggestions = state.suggestions.filter(m => m.account !== account);
      state.filed = state.filed.filter((f) => f.message.account !== account);
      this.store.put("mail", state);
    }
    this.store.put("googleRevision", crypto.randomUUID());
    return true;
  }

  private refreshes = new Map<string, Promise<MailGrant>>();
  private async fresh(workspace: string, entry: Entry, token: MailGrant) {
    if (token.expires > Date.now() + 90000) return token;
    const active = this.refreshes.get(entry.encrypted);
    if (active) return active;
    const pending = (async () => {
      const renew = entry.provider === "google" ? refreshGoogle : refreshMicrosoft;
      const next = await renew(this.env, token);
      const encrypted = await seal(this.env, workspace, entry.slot, next);
      const entries = this.entries();
      const record = entries.find((r) => r.slot === entry.slot && r.encrypted === entry.encrypted);
      if (!record) throw Error("Account changed");
      record.encrypted = encrypted;
      this.save(entries);
      return next;
    })();
    this.refreshes.set(entry.encrypted, pending);
    try {
      return await pending;
    } finally {
      this.refreshes.delete(entry.encrypted);
    }
  }

  async sources(workspace: string, current: () => boolean, calendar: boolean, only?: string, startup = false) {
    const rows = await this.list(workspace);
    const failed: string[] = [];
    const failedAccounts: string[] = [];
    // Gmail fetches one metadata record per message. Budget all refreshes,
    // folder listings and detail calls together on Workers Free.
    const gmailCount = rows.filter((r) => r.provider === "google").length;
    const pageSize = Math.min(startup ? 20 : 15, Math.floor((48 - 2 * rows.length) / Math.max(1, gmailCount)));
    const sources = await Promise.all(
      rows.map(async (row, index) => {
        const { token, provider } = row;
        const position = rows.slice(0, index + 1).filter(r => r.provider === provider).length;
        const accountName = (provider === "google" ? "Gmail" : "Outlook") + " account " + position;
        if (!token) {
          failedAccounts.push(accountName);
          failed.push(provider === "google" ? "Google" : "Outlook");
          return;
        }
        if (only && identifier(provider, token) !== only) return;
        if (token.permissions?.[calendar ? "calendar" : "mail"] === false) return;
        try {
          const grant = await this.fresh(workspace, row, token);
          const renew = async () => {
            if (!current() || grant !== token) throw new Error("Reconnect this account");
            return this.fresh(workspace, row, { ...grant, expires: 0 });
          };
          const source = provider === "google"
            ? googleAccount(grant, current, pageSize, renew)
            : outlookAccount(grant, current);
          return { ...source, accountName };
        } catch {
          failedAccounts.push(accountName);
          failed.push(token.email || "Google Calendar");
        }
      })
    );
    return { sources: sources.filter((s) => s !== undefined), failed, failedAccounts };
  }
}

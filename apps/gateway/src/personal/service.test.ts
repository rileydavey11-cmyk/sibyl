import { expect, test } from "vitest";
import { createMemoryStore, ownerPrincipal } from "@open-gpt-live/core";
import { personalAction } from "@open-gpt-live/protocol";
import { personal } from "./service.js";
import { imapAccounts } from "./imap.js";

test("personal schedule supports overlap, edits, deletion and workspace isolation", async () => {
  const ctx = {
    store: createMemoryStore(),
    ownerId: "owner",
    principal: ownerPrincipal("owner", "local"),
    workspaceId: "default",
    env: {},
    current: () => true,
    classify: async () => "0"
  };
  const fetch = { kind: "agenda", start: 1, end: 2000 } as const;
  const event = { kind: "event", start: 100, end: 500, note: "", title: "A" } as const;
  await personal(ctx, event);
  await personal(ctx, { ...event, start: 200, title: "B" });
  const { events } = await personal(ctx, fetch);
  expect(events).toHaveLength(2);
  expect((await personal({ ...ctx, workspaceId: "work" }, fetch)).events).toEqual([]);
  await personal(ctx, { ...event, id: events![0]!.id, title: "Edited" });
  await personal(ctx, { kind: "removeEvent", id: events![1]!.id });
  expect((await personal(ctx, fetch)).events?.map((e) => e.title)).toEqual(["Edited"]);
  expect(personalAction({ ...event, end: 99 })).toBe(false);
  expect(personalAction({ kind: "file", message: { box: "sent", account: "a", id: "b" }, folder: "auto" })).toBe(
    false
  );
});

test("server IMAP credentials are limited to the specified self-hosted owner", () => {
  const env = {
    ZENITH_IMAP_ACCOUNTS: JSON.stringify([
      { host: "example.invalid", user: "personal", password: "secret", owner: "a@example.invalid" }
    ])
  };
  const principal = { ...ownerPrincipal("owner", "local"), email: "a@example.invalid" };
  const ctx = { env, principal, workspaceId: "default" };
  expect(imapAccounts(ctx)).toHaveLength(1);
  expect(imapAccounts({ ...ctx, env: { ZENITH_IMAP_ACCOUNTS: "bad" } })).toEqual([]);
  expect(JSON.stringify(imapAccounts(ctx))).not.toContain("secret");
  expect(imapAccounts({ ...ctx, principal: { ...principal, email: "b@example.invalid" } })).toHaveLength(0);
  expect(imapAccounts({ ...ctx, env: { ...env, SIBYL_MODE: "hosted" } })).toHaveLength(0);
});

test("deadlines persist independently of events and scheduled agents", async () => {
  const ctx = {
    store: createMemoryStore(),
    ownerId: "owner",
    principal: ownerPrincipal("owner", "local"),
    workspaceId: "default",
    env: {},
    current: () => true,
    classify: async () => {
      throw new Error("Unexpected AI call");
    }
  };
  const task = { kind: "task", title: "Report", note: "", due: 12345 } as const;
  expect(personalAction(task)).toBe(true);
  expect(personalAction({ ...task, due: NaN })).toBe(false);
  expect(personalAction({ ...task, title: "  " })).toBe(false);
  expect(personalAction({ kind: "completeTask", id: "123", done: "yes" })).toBe(false);
  const first = (await personal(ctx, task)).tasks![0]!;
  expect(first.done).toBe(false);
  expect((await personal({ ...ctx, workspaceId: "other" }, { kind: "tasks" })).tasks).toEqual([]);
  expect((await personal(ctx, { kind: "agenda", start: 1, end: 99999 })).events).toEqual([]);
  const id = first.id;
  await personal(ctx, { kind: "completeTask", id, done: true });
  await personal(ctx, { ...task, id, title: "Final report", due: null });
  expect((await personal({ ...ctx }, { kind: "tasks" })).tasks).toEqual([
    { ...first, done: true, title: "Final report", due: null }
  ]);
  expect((await personal(ctx, { kind: "completeTask", id, done: false })).tasks![0]!.done).toBe(false);
  expect((await personal(ctx, { kind: "removeTask", id })).tasks).toEqual([]);
  await expect(personal(ctx, { ...task, id })).rejects.toThrow(/no longer exists/);
});

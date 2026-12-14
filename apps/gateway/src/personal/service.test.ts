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

import { expect, test } from "vitest";
import { assess, decisions, focusInput, initial, remember } from "./focus";
import { propose } from "./edits";

const email = {
  account: "a",
  id: "message",
  sender: "Alex <alex@example.org>",
  recipient: "me@example.org",
  subject: "Review this today",
  preview: "private text",
  body: "private full message",
  time: Date.now(),
  box: "inbox" as const,
  focused: false,
  unread: true
};
test("local behaviour is scoped, persistent and manual correction wins over a late model", () => {
  const h = initial("a");
  expect(assess(h, email)).toMatchObject({ focused: false, needsAI: false });
  remember(h, "one", email.sender, { contacted: true });
  expect(assess(h, email).focused).toBe(true);
  h.enabled = true;
  expect(assess(h, email).needsAI).toBe(true);
  remember(h, email.id, email.sender, { manual: false });
  remember(h, email.id, email.sender, { ai: true });
  expect(assess(structuredClone(h), email)).toMatchObject({ focused: false, needsAI: false });
  expect(assess(h, { ...email, id: "another", focused: true }).focused).toBe(false);
  expect(assess(h, { ...email, id: "two", sender: "other@example.org", focused: true }).focused).toBe(true);
  expect(JSON.stringify(h)).not.toMatch(/alex|private|Review|example.org/);
  const shared = { folders: [], filed: [{ folder: "y", message: email }] };
  const next = { ...email, id: "fresh", focused: true };
  expect(assess(initial("a", shared), next).focused).toBe(false);
  expect(assess(initial("b", shared), next).focused).toBe(true);
});
test("AI gets minimal input and cannot supply commands, extra or misaligned labels", () => {
  const input = focusInput(email, assess(initial("a"), email).trend);
  expect(input.domain).toBe("example.org");
  expect(JSON.stringify(input)).not.toMatch(/alex|private|me@|Alex/);
  expect(decisions("[1,0,-1]", 3)).toEqual([1, 0, -1]);
  for (const invalid of ["[true]", "[2]", "[]", "[0,1]", "[{}]", "send"])
    expect(() => decisions(invalid, 1)).toThrow();
});
test("proposals allow one unambiguous mail move, reject unsafe actions and invalid DST times", async () => {
  const state = {
    events: [],
    tasks: [],
    mail: { folders: [{ id: "f", name: "Work", description: "" }], filed: [] }
  };
  const move = JSON.stringify({ kind: "file", match: "Review", folder: "work" });
  const ask = (s: string, rows = [email]) => propose(s, "Pacific/Auckland", state, async () => rows);
  const result = await ask(move);
  expect(result).toMatchObject({
    action: { kind: "file", message: { account: "a", id: "message", box: "inbox" }, folder: "f" }
  });
  expect(JSON.stringify(result)).not.toContain("private");
  await expect(ask(move, [email, { ...email, account: "b" }])).rejects.toThrow(/More than one/);
  for (const kind of ["compose", "removeTask", "removeFolder", "removeEvent"])
    expect(await ask(JSON.stringify({ kind }))).toMatch(/couldn’t/);
  for (const start of ["2026-04-05T02:30", "2026-09-27T02:30", "2026-02-30T08:00"])
    await expect(ask(JSON.stringify({ kind: "event", title: "Invalid", start }))).rejects.toThrow();
});
test("Ask Me corrects priority only for a unique, visible email", async () => {
  const state = { events: [], tasks: [], mail: { folders: [], filed: [] } };
  const request = JSON.stringify({ kind: "priority", match: "Review", focused: false });
  const result = await propose(request, "Pacific/Auckland", state, async () => [email]);
  expect(result).toMatchObject({
    action: { kind: "priority", focused: false, message: { account: "a", id: "message", box: "inbox" } },
    summary: expect.stringContaining("Other")
  });
  expect(JSON.stringify(result)).not.toContain("private full message");
  const filed = { ...state, mail: { folders: [], filed: [{ folder: "Bills", message: email }] } };
  await expect(propose(request, "Pacific/Auckland", filed, async () => [email])).rejects.toThrow(
    /couldn’t find/
  );
  expect(await propose("Done!", "Pacific/Auckland", state, async () => [])).toContain("No change");
});

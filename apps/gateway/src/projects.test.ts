import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSqliteStore } from "@open-gpt-live/store";
import { parseClientMessage, WS_EVENTS } from "@open-gpt-live/protocol";
import { test, vi } from "vitest";
import { ConversationRecorder } from "./conversations.js";
import { updateProjects } from "./projects.js";

test("persistent projects, selective excerpts, manual overrides, workspace isolation and safe failures", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sibyl-projects-"));
  const file = join(dir, "store.db");
  const ownerId = "owner";
  let store = createSqliteStore({ file });
  const scope = { workspaceId: "default", userId: "alice", viewAll: false };
  const classify = vi.fn(async (_system: string, _input: string) => "[1,-1,0]");
  function context() {
    const recorder = new ConversationRecorder({
      store, ownerId, scope: () => scope, createId: () => "live", log() {}, onListChanged() {}
    });
    return { store, ownerId, scope, classify, current: () => true, list: () => recorder.list() };
  }
  const run = (action: Parameters<typeof updateProjects>[1]) => updateProjects(context(), action);
  const create = (name: string) => run({ kind: "save", name, description: "Metal production" });
  const assign = (conversationId: string, projectId: string | null) => run({ kind: "assign", conversationId, projectId });
  async function seed(id: string, updatedAt: number, createdBy = "alice", workspaceId = "default") {
    await store.conversations.upsert({
      id, ownerId, workspaceId, createdBy, title: id, createdAt: 1, updatedAt,
      messages: [{ role: "user", id, requestId: id, content: "Kick and snare " + "x".repeat(500), createdAt: 1 }]
    });
  }
  try {
    await seed("manual", 4);
    await seed("drums", 3);
    await seed("tone", 2);
    await seed("unrelated", 1);
    await seed("private", 5, "bob");
    await seed("elsewhere", 6, "alice", "music");
    const first = (await create("Drums")).state.projects[0]!.id;
    const second = (await create("Guitars")).state.projects[1]!.id;
    await assert.rejects(create("drums"));
    await assert.rejects(assign("private", first));
    await assert.rejects(assign("elsewhere", first));
    await assign("manual", second);
    await run({ kind: "save", id: first, name: "SD3", description: "Drum mixing" });
    const before = await store.conversations.get(ownerId, "tone");
    const get = vi.spyOn(store.conversations, "get");
    classify.mockResolvedValueOnce("[1,-1,0]").mockResolvedValueOnce("[2]");
    const result = await run({ kind: "organise" });
    assert.deepEqual(result.state.assignments, { manual: second, drums: first, tone: second });
    assert.equal(result.summary, "Moved 1 to SD3, 1 to Guitars. 1 left unassigned.");
    assert.deepEqual(get.mock.calls, [[ownerId, "tone"]]);
    assert.doesNotMatch(classify.mock.calls[0]![1], /manual|private|elsewhere|x{101}/);
    assert.match(classify.mock.calls[1]![1], /x{150}/);
    await store.close();
    store = createSqliteStore({ file });
    assert.deepEqual((await run({ kind: "list" })).state, result.state);
    assert.deepEqual(await store.conversations.get(ownerId, "tone"), before);
    scope.userId = "bob";
    assert.deepEqual((await run({ kind: "list" })).state.projects, []);
    scope.userId = "alice";
    await assign("tone", first);
    assert.deepEqual((await run({ kind: "undo" })).state.assignments, { manual: second, tone: first });
    await run({ kind: "delete", id: first });
    assert.deepEqual(await store.conversations.get(ownerId, "tone"), before);
    await assign("manual", null);
    classify.mockResolvedValueOnce("[99,1,1,1]");
    await assert.rejects(run({ kind: "organise" }));
    assert.deepEqual((await run({ kind: "list" })).state.assignments, {});
    classify.mockImplementationOnce(async () => {
      await assign("tone", second);
      return "[1,1,1,1]";
    });
    await assert.rejects(run({ kind: "organise" }), /Projects changed/);
    assert.deepEqual((await run({ kind: "list" })).state.assignments, { tone: second });
    for (let i = 0; i < 101; i++) await seed("new" + i, 10 + i);
    classify.mockImplementation(async (_, input) => JSON.stringify(JSON.parse(input).chats.map(
      (chat: { title: string }) => chat.title === "unrelated" ? 1 : 0
    )));
    assert.equal((await run({ kind: "organise" })).state.assignments.unrelated, second);
  } finally {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("project requests reject invalid fields and cannot supply their own assignments", () => {
  const parse = (action: unknown) => parseClientMessage({ type: WS_EVENTS.PROJECTS_REQUEST, workspaceId: "default", action });
  assert.equal(parse({ kind: "save", name: "  ", description: "" }).success, false);
  assert.equal(parse({ kind: "save", name: "a", description: "b".repeat(601) }).success, false);
  assert.equal(parse({ kind: "assign", conversationId: "", projectId: null }).success, false);
  const result = parse({ kind: "organise", assignments: { a: "fabricated" } });
  assert.ok(result.success && result.data.type === WS_EVENTS.PROJECTS_REQUEST);
  assert.deepEqual(result.data.action, { kind: "organise" });
});

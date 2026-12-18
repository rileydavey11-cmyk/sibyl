import { expect, test } from "vitest";
import { moveRequest, resolveMove, findMove, undoMove } from "./mail-moves";

test("direct filing requires an explicit single email instruction", () => {
  for (const text of [
    "Don't move my most recent payslip into my receipts folder",
    "How do I move the latest payslip to receipts?",
    "Move my meeting to tomorrow",
    "Move all emails to Receipts",
    "Move the email from Sam to Work and delete it",
    "Move the email from Sam to Other",
    "Move my payslip to Receipts if the boss asks",
    "Move my last payslip to Inbox",
    "Translate: move my most recent payslip into my receipts folder"
  ])
    expect(moveRequest(text)).toBeUndefined();
  expect(moveRequest("Please file the latest email from Alice in the Travel folder.")).toMatchObject({
    folder: "Travel",
    sender: true,
    latest: true,
    terms: ["alice"]
  });
});
test("local matching filters unrelated mail and moves an already filed email back to its original folder on undo", () => {
  const request = moveRequest("Move my latest payslip to receipts")!;
  const m = {
    id: "a",
    account: "me",
    box: "inbox" as const,
    sender: "HR",
    subject: "October Pay-slip",
    recipient: "me",
    focused: true,
    unread: true,
    preview: "",
    time: 1
  };
  const mail = {
    folders: [
      { id: "a", name: "Work", description: "" },
      { id: "b", name: "Receipts", description: "" }
    ],
    filed: [{ folder: "a", message: m }]
  };
  const result = findMove(request, mail, [m, { ...m, id: "b", time: 2, subject: "Travel" }]);
  expect(mail.filed.map((f) => f.folder)).toEqual(["b"]);
  expect(findMove(request, mail, [m]).change).toBeUndefined();
  undoMove(mail, result.change!.back!);
  expect(mail.filed.map((f) => f.folder)).toEqual(["a"]);
  expect(undoMove(mail, result.change!.back!).change).toBeUndefined();
});

const instruction = "Move my latest payslip to Receipts";
function turn(prompt: string, reply: string, createdAt = Date.now()) {
  return [
    { id: "u", requestId: "one", role: "user" as const, content: prompt, createdAt },
    { id: "a", requestId: "one", role: "assistant" as const, content: reply, createdAt }
  ];
}
test("explicit retries re-run only a consecutive user instruction in this chat", () => {
  const history = turn(instruction, "I couldn’t search every inbox.");
  for (const text of ["Try again", "Please retry", "Can you try that again please?", "Try again now."])
    expect(resolveMove(text, history)).toEqual(moveRequest(instruction));
  for (const text of ["yes", "don't try again", "try again and delete it", "explain try again", "Undo"])
    expect(resolveMove(text, history)).toBeUndefined();
  expect(resolveMove("Retry", [])).toBeUndefined();
  expect(resolveMove("Retry", [...history, ...turn("What's the weather?", instruction)])).toBeUndefined();
  expect(resolveMove("Try again", turn("Do you have access to my files?", instruction))).toBeUndefined();
  expect(resolveMove("Try again", [...history, ...turn("Undo", "Undone.")])).toBeUndefined();
});

test("retry cannot repeat completed or reviewed moves or silently revive old instructions", () => {
  for (const answer of ["Moved the email to Receipts", "That email is already in Receipts.", "Proposed change · Organise one email", "Declined. Organise one email", "Applied in Zenith. Organise one email"]) {
    const history = turn(instruction, answer);
    expect(resolveMove("Try again", history)).toHaveProperty("reply");
    expect(resolveMove("Try again", [...history, ...turn("try again", "No.")])).toHaveProperty("reply");
  }
  expect(resolveMove("Retry", turn(instruction, "Offline", Date.now() - 86401000))).toHaveProperty("reply");
});

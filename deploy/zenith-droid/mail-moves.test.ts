import { expect, test } from "vitest";
import { moveRequest, findMove, undoMove } from "./mail-moves";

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

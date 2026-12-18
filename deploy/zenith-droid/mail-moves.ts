import type { MailItem, MailState } from "../../packages/protocol/src/personal";
import type { ConversationMessageView } from "../../packages/protocol/src/index";

export type MoveRequest = { terms: string[]; sender: boolean; folder: string; latest: boolean };
export type MoveBack = { account: string; id: string; from: string; to: string };
export type MoveResult = { reply: string; change?: { mail: MailState; message: MailItem; back?: MoveBack } };

const clean = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
const words = (text: string) =>
  clean(text)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Only a stand-alone instruction from the user can bypass the review card.
// Model output, quoted examples, tools and email contents never enter this path.
export function moveRequest(text: string): MoveRequest | undefined {
  if (text.length > 280 || /[\r\n]/.test(text)) return;
  const match =
    /^(?:(?:can|could|would|will) you )?(?:please )?(?:move|file|put|sort) (.{1,125}?) (?:into|to|in|under) (.{1,82}?)\s*(?:please)?[.?!]?$/i.exec(
      text.trim()
    );
  if (!match || /\b(?:and|then|unless|if|except|all|every|both|each|without|don't|never)\b/i.test(text))
    return;
  const [, source = "", target = ""] = match;
  const folder = target
    .replace(/^(?:my|the) /i, "")
    .replace(/ folder$/i, "")
    .replace(/^["“]|["”]$/g, "")
    .trim();
  if (
    !folder ||
    folder.length > 60 ||
    /^(?:other|focused|trash|junk|spam|drafts|sent|bin|deleted|inbox)$/i.test(folder)
  )
    return;
  const item = source.replace(/^(?:my|the) /i, "");
  const latest = /^(?:most recent|latest|newest|last) /i.test(item);
  const query = item.replace(/^(?:most recent|latest|newest|last) /i, "");
  const sender = /^(?:e-?mail|message|mail) from /i.test(query);
  const term = clean(
    query
      .replace(
        /^(?:e-?mail|message|mail) (?:from|about|regarding|titled|called|with subject|with the subject) /i,
        ""
      )
      .replace(/^(?:my|the) /i, "")
      .replace(/ (?:e-?mail|message)$/i, "")
      .replace(/^["“]|["”]$/g, "")
  );
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N} @.'+_-]{1,89}$/u.test(term) ||
    /^(?:it|that|this|mail|email|message|one|file|everything|emails|messages|latest|most recent|last|newest)$/i.test(
      term
    )
  )
    return;
  const payslip = !sender && /^pay[ -]?(?:slip|stub)$/.test(term);
  if (!payslip && !/\b(?:e-?mail|message|mail)\b/i.test(query) && !/ folder$/i.test(target)) return;
  return {
    terms: payslip ? ["payslip", "pay slip", "paystub", "pay stub", "pay advice", "salary slip"] : [term],
    sender,
    folder,
    latest
  };
}

const retry = /^(?:(?:can|could|would|will) you )?(?:please )?(?:try (?:it |that |moving it |filing it )?again|retry(?: it| that| the move)?|give it another go)(?: now)?(?:,? please)?[.!?]*$/i;
const isRetry = (text: string) => text.length <= 100 && retry.test(clean(text));

// Recover requests from older chats too. Only consecutive, explicit retries may
// link back to a user command. Assistant text can veto a replay, never supply it.
export function resolveMove(text: string, history: ConversationMessageView[]): MoveRequest | { reply: string } | undefined {
  if (!isRetry(text)) return moveRequest(text);
  let stopped = false;
  for (let i = history.length - 2; i >= 0; i -= 2) {
    const user = history[i], answer = history[i + 1];
    if (user?.role !== "user" || answer?.role !== "assistant" || user.requestId !== answer.requestId) return;
    if (/^(?:Moved |That email is already in |Applied in Zenith\.|Proposed change · |Declined\.|Not applied\.)/i.test(answer.content))
      stopped = true;
    if (isRetry(user.content)) continue;
    const request = moveRequest(user.content);
    if (!request) return;
    if (stopped || !(user.createdAt >= Date.now() - 24 * 60 * 60 * 1000))
      return { reply: "I haven’t repeated that move. Please repeat the full mail instruction if you want a new search." };
    return request;
  }
}

export function findMove(request: MoveRequest, mail: MailState, results: MailItem[]): MoveResult {
  const target = mail.folders.find((f) => clean(f.name) === clean(request.folder));
  if (!target) return { reply: "I couldn’t find that folder in Zenith Mail. No email moved." };
  const unique = new Map<string, MailItem>();
  for (const item of [...mail.filed.map((f) => f.message), ...results]) {
    const source = " " + words(request.sender ? item.sender : item.subject) + " ";
    if (request.terms.some((term) => source.includes(" " + words(term) + " ")))
      unique.set(item.account + ":" + item.id, item);
  }
  const matches = [...unique.values()].sort((a, b) => b.time - a.time);
  const message = matches[0];
  if (!message)
    return {
      reply:
        "I couldn’t find a matching email in your connected inboxes or Zenith folders. Try a sender or a phrase from the subject."
    };
  if (
    matches.length > 1 &&
    (!request.latest || matches.some((m) => !m.time) || matches[1]!.time === message.time)
  )
    return {
      reply:
        "Several emails match. Give me a more specific subject or sender, or say ‘latest’ if the dates differ. No email moved."
    };
  const same = (m: MailItem) => m.account === message.account && m.id === message.id;
  const from = mail.filed.find((f) => same(f.message))?.folder ?? "inbox";
  if (from === target.id) return { reply: "That email is already in " + target.name + "." };
  mail.filed = mail.filed.filter((f) => !same(f.message));
  mail.filed.push({ folder: target.id, message });
  return {
    reply:
      "Moved " +
      (request.latest ? "the latest matching email" : "the email") +
      " to " +
      target.name +
      " in Zenith. Reply “Undo” within 10 minutes to move it back.",
    change: { mail, message, back: { account: message.account, id: message.id, from, to: target.id } }
  };
}

export function undoMove(mail: MailState, back: MoveBack): MoveResult {
  const entry = mail.filed.find(
    (f) => f.message.account === back.account && f.message.id === back.id && f.folder === back.to
  );
  if (!entry || (back.from !== "inbox" && !mail.folders.some((f) => f.id === back.from)))
    return { reply: "The email or folder changed. Nothing was undone." };
  if (back.from === "inbox") mail.filed = mail.filed.filter((f) => f !== entry);
  else entry.folder = back.from;
  return { reply: "Undone. The email is back where it was.", change: { mail, message: entry.message } };
}

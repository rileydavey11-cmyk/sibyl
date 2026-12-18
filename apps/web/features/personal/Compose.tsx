"use client";

import { useRef, useState } from "react";
import { personalAction, type ComposeMail, type MailItem, type PersonalData } from "@open-gpt-live/protocol";
import { Button, Dialog, Field, Input, Select, Textarea } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { usePersonal } from "./client";
import s from "./personal.module.css";

type Sender = NonNullable<PersonalData["accounts"]>[number];
const addresses = (value: string) =>
  value
    .split(/[,;]/)
    .map((a) => a.trim())
    .filter(Boolean);

export function Compose({
  sender: initialSender,
  senders,
  original,
  close,
  done
}: {
  sender: Sender;
  senders: Sender[];
  original?: MailItem | undefined;
  close: () => void;
  done: (message: string) => void;
}) {
  const { connected, request } = usePersonal();
  const [sender, setSender] = useState(initialSender);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copies, setCopies] = useState(false);
  const copy = original?.box === "drafts";
  const reply = original && !copy;
  const [fields, update] = useState({
    to: copy ? original.recipient : original ? /<([^<>]+)>\s*$/.exec(original.sender)?.[1] || original.sender : "",
    cc: "",
    bcc: "",
    subject: original ? (reply && !/^re:/i.test(original.subject) ? "Re: " : "") + original.subject : "",
    body: copy ? original.body || "" : ""
  });
  function change(key: keyof typeof fields, value: string) {
    update((previous) => ({ ...previous, [key]: value }));
    setError("");
  }
  function cancel() {
    if (!pending.current && (!Object.values(fields).some(Boolean) || confirm("Discard this message?"))) close();
  }
  async function submit(operation: ComposeMail["operation"]) {
    if (pending.current || !connected) return;
    const action: ComposeMail = {
      kind: "compose",
      account: sender.id,
      operation,
      to: addresses(fields.to),
      cc: addresses(fields.cc),
      bcc: addresses(fields.bcc),
      subject: fields.subject.trim(),
      body: fields.body,
      ...(reply && original.threadId ? { threadId: original.threadId } : {})
    };
    if (!personalAction(action)) {
      setError("Enter valid email addresses, a subject and a message. Separate addresses with commas.");
      return;
    }
    const recipients = [...action.to, ...action.cc, ...action.bcc];
    if (operation === "send" && !confirm("Send from " + sender.label + " to " + recipients.join(", ") + "?")) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request(action);
      done(result.notice || "Saved.");
    } catch {
      setError(
        operation === "send"
          ? "Send unconfirmed. Check Sent before trying again."
          : "Save unconfirmed. Check Drafts before trying again."
      );
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }
  const address = (name: "to" | "cc" | "bcc", label: string) => (
    <Field label={label}>
      <Input
        name={name}
        autoCapitalize="none"
        autoCorrect="off"
        inputMode="email"
        value={fields[name]}
        onChange={(e) => change(name, e.target.value)}
        disabled={busy}
      />
    </Field>
  );
  return (
    <Dialog
      wide
      title={reply ? "Reply" : "New message"}
      onClose={cancel}
      actions={
        <>
          <Button disabled={busy} onClick={cancel}>
            Cancel
          </Button>
          {sender.canDraft && (
            <Button disabled={busy || !connected} onClick={() => void submit("draft")}>
              Save draft
            </Button>
          )}
          <Button variant="primary" disabled={busy || !connected} onClick={() => void submit("send")}>
            <Icon name="send" size={16} />
            Send
          </Button>
        </>
      }
    >
      <div className={s.message}>
        <div className={s.line}>
          {!original && senders.length > 1 ? (
            <Field label="From">
              <Select disabled={busy} value={sender.id} onChange={(e) => {
                const next = senders.find(s => s.id === e.target.value);
                if (next) setSender(next);
              }}>
                {senders.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </Select>
            </Field>
          ) : <small style={{overflowWrap:"anywhere"}}>From {sender.label}</small>}
          {!copies && (
            <Button size="sm" variant="ghost" onClick={() => setCopies(true)}>
              Cc / Bcc
            </Button>
          )}
        </div>
        {address("to", "To")}
        {copies && (
          <>
            {address("cc", "Cc")}
            {address("bcc", "Bcc")}
          </>
        )}
        <Field label="Subject">
          <Input
            disabled={busy}
            value={fields.subject}
            maxLength={500}
            onChange={(e) => change("subject", e.target.value)}
          />
        </Field>
        <Field label="Message">
          <Textarea
            disabled={busy}
            value={fields.body}
            rows={7}
            maxLength={50000}
            onChange={(e) => change("body", e.target.value)}
          />
        </Field>
        {copy && (
          <small>
            Text copy only. Attachments and copied recipients are excluded. The original draft stays in its mailbox.
          </small>
        )}
        {busy && <small role="status">Waiting for confirmation…</small>}
        {error && <small role="alert">{error}</small>}
      </div>
    </Dialog>
  );
}

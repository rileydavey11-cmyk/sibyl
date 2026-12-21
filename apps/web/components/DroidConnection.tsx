"use client";

import { useRef, useState } from "react";
import { Button, Card, Checkbox, Field, Input, Muted, Select, Stack } from "./ui";

export type DroidStatus = { name: string; mail: boolean; blocked?: string };
type Computer = { id: string; name: string };

export function DroidConnection({ link, active }: { link?: DroidStatus; active: boolean }) {
  const key = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [computers, setComputers] = useState<Computer[]>([]);
  const [target, setTarget] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");

  function reset() {
    setTarget("");
    setComputers([]);
    setError("");
  }
  async function submit(action: "computers" | "connect" | "mail" | "disconnect") {
    if (pending) return;
    const body = new URLSearchParams();
    if (action === "computers" || action === "connect") {
      body.set("key", key.current?.value.trim() || "");
      if (action === "connect") {
        body.set("computer", target);
        body.set("test", "yes");
      }
    } else if (action === "mail") {
      body.set("allow", link?.mail ? "no" : "yes");
    } else if (!confirm("Remove this workspace’s Factory key? Any remote turn already started may finish in Factory.")) return;
    setPending(action);
    setError("");
    try {
      const res = await fetch("/gateway/api/connect/droid/" + action, {
        method: "POST", body, cache: "no-store", redirect: "error"
      });
      const data = await res.json() as { error?: string; ok?: boolean; computers?: Computer[] };
      if (!res.ok) {
        setError(data.error || "Sign in again and retry.");
        return;
      }
      if (action === "computers") {
        setComputers(data.computers ?? []);
        if (!data.computers?.length)
          setError("No active cloud computers found. Start a dedicated cloud computer in Factory, then try again.");
      } else if (data.ok) {
        if (key.current) key.current.value = "";
        location.replace("/settings?connection=" + (action === "connect" ? "droid" : action === "mail" ? "mailSaved" : "disconnected"));
      }
    } catch {
      setError("Couldn’t confirm the change. Refresh Settings before trying again.");
    } finally {
      setPending("");
    }
  }

  const busy = !!pending;
  return (
    <Card>
      <Stack gap={12}>
        <strong>Factory Droid</strong>
        {error && <span role="alert">{error}</span>}
        {editing ? (
          <>
            <Muted>Use a dedicated Factory cloud computer with no repositories, secrets or connected tools. Droid can act on that computer.</Muted>
            <a href="https://app.factory.ai/settings/api-keys" target="_blank" rel="noreferrer">Get a Factory API key ↗</a>
            <Field label="Factory API key" hint="Zenith encrypts your key on the server after a successful test.">
              <Input ref={key} type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
                disabled={busy} onChange={reset} maxLength={1024} />
            </Field>
            {computers.length ? (
              <>
                <Field label="Dedicated cloud computer">
                  <Select disabled={busy} value={target} onChange={e => setTarget(e.target.value)}>
                    <option value="">Choose a computer</option>
                    {computers.map(c => <option key={c.id} value={c.id}>{c.name} · {c.id.slice(-6)}</option>)}
                  </Select>
                </Field>
                <Muted>Tests one short GPT-6 Luna reply, then uses Droid for Ask Me, agents and project sorting. Factory receives chat context and may charge for model and computer use. Mail stays on OpenRouter.</Muted>
                <Button variant="primary" disabled={busy || !target} onClick={() => void submit("connect")}>
                  {busy ? "Testing Droid…" : "Test & use Droid"}
                </Button>
              </>
            ) : (
              <Button variant="primary" disabled={busy} onClick={() => void submit("computers")}>
                {busy ? "Looking for computers…" : "Find cloud computers"}
              </Button>
            )}
            <Button variant="ghost" disabled={busy} onClick={() => { reset(); setEditing(false); }}>Cancel</Button>
          </>
        ) : (
          <>
            <Muted>{link ? link.blocked || ("Connected to " + link.name + (active ? " · In use" : " · Select Droid in Ask Me"))
              : "Use a Factory cloud computer with your Mac off. Requires remote session access."}</Muted>
            {link && !link.blocked && (
              <>
                <Checkbox checked={link.mail} disabled={busy} onChange={() => {
                  if (link.mail || confirm("Allow Droid to process mail on your dedicated computer? Email can contain malicious instructions. Only use an isolated computer with no access to private data or other services. Factory may retain previews and charge for usage."))
                    void submit("mail");
                }} label="Use GPT-6 Luna for Mail when Droid is selected" />
                <Muted>Applies to AI Focus and sorting. Factory receives sender details, subjects, trends and short previews. Otherwise Mail uses OpenRouter Free.</Muted>
              </>
            )}
            <Button disabled={busy} variant={link ? "secondary" : "primary"} onClick={() => setEditing(true)}>
              {link ? "Reconnect Droid" : "Connect Droid"}
            </Button>
            {link && <Button disabled={busy} variant="ghost" onClick={() => void submit("disconnect")}>Disconnect Droid</Button>}
          </>
        )}
      </Stack>
    </Card>
  );
}

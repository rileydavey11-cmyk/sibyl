"use client";

import { useRef, useState } from "react";
import { Button, Card, Checkbox, Field, Input, Muted, Select, Stack } from "./ui";

export type DroidStatus = { name: string; mail: boolean; cloudRun?: boolean; blocked?: string };
type Computer = { id: string; name: string };

export function DroidConnection({ project, link, active }: { project?: string; link?: DroidStatus; active: boolean }) {
  const key = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"factory" | "run">("factory");
  const [command, setCommand] = useState("");
  const [copied, setCopied] = useState(false);
  const [ready, setReady] = useState(false);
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
  async function submit(action: "setup-run" | "check-run" | "connect-run" | "computers" | "connect" | "mail" | "disconnect") {
    if (pending) return;
    const body = new URLSearchParams();
    if (action === "computers" || action === "connect" || action === "connect-run") {
      body.set("key", key.current?.value.trim() || "");
      if (action === "connect" || action === "connect-run") {
        body.set("computer", target);
        body.set("test", "yes");
      }
    } else if (action === "mail") {
      body.set("allow", link?.mail ? "no" : "yes");
    } else if (action === "disconnect") {
      if (!confirm("Remove this workspace’s Factory key? A request already started may still finish.")) return;
    } else {
      body.set("service", "cloud-run");
    }
    setPending(action);
    setError("");
    try {
      const res = await fetch("/gateway/api/connect/droid/" + action, {
        method: "POST", body, cache: "no-store", redirect: "error"
      });
      const data = await res.json() as { error?: string; ok?: boolean; computers?: Computer[]; command?: string; ready?: boolean };
      if (!res.ok) {
        setError(data.error || "Sign in again and retry.");
        return;
      }
      if (action === "setup-run") {
        setCommand(data.command || "");
      } else if (action === "check-run") {
        setReady(!!data.ready);
      } else if (action === "computers") {
        setComputers(data.computers ?? []);
        if (!data.computers?.length)
          setError("No active cloud computers found. Start a dedicated cloud computer in Factory, then try again.");
      } else if (data.ok) {
        if (key.current) key.current.value = "";
        location.replace("/settings?connection=" + (action.startsWith("connect") ? "droid" : action === "mail" ? "mailSaved" : "disconnected"));
      }
    } catch {
      setError("Couldn’t confirm the change. Refresh Settings before trying again.");
    } finally {
      setPending("");
    }
  }

  function start(route: "factory" | "run") {
    reset();
    setMode(route);
    setCommand("");
    setReady(false);
    setCopied(false);
    setEditing(true);
    if (route === "run") void submit("setup-run");
  }
  const busy = !!pending;
  return (
    <Card>
      <Stack gap={12}>
        <strong>Factory Droid</strong>
        {error && <span role="alert">{error}</span>}
        {editing ? (
          <>
            {mode === "run" && !ready ? (
              <>
                <strong>Google Cloud Run</strong>
                <Muted>One-time setup for Google project {project}. This uses Droid Pro without starting a Factory computer. Google requires billing and may charge for requests, storage and traffic.</Muted>
                {command && <>
                  <Muted>Copy the command, open Google Cloud Shell and paste it at the prompt. Check the project name before entering Y. You won’t need your Factory key in the terminal.</Muted>
                  <Button disabled={busy} onClick={async () => {
                    try { await navigator.clipboard.writeText(command); setCopied(true); }
                    catch { setError("Select and copy the command below."); }
                  }}>{copied ? "Copied" : "Copy setup command"}</Button>
                  <details><summary>View command</summary>
                    <pre style={{whiteSpace:"pre-wrap", overflowWrap:"anywhere",fontSize:12,userSelect:"all"}}>{command}</pre>
                  </details>
                  <a href={"https://shell.cloud.google.com/?project=" + project} target="_blank" rel="noreferrer">Open Google Cloud Shell ↗</a>
                  <Button disabled={busy} variant="primary" onClick={() => void submit("check-run")}>
                    {busy ? "Checking…" : "Check Cloud Run"}
                  </Button>
                </>}
                {pending==="setup-run" && <Muted>Preparing setup…</Muted>}
              </>
            ) : <>
            {mode==="run" ? <Muted>Cloud Run is paired. Each request runs Droid in an isolated working directory on your Google service. Your key and prompt are sent there for processing.</Muted> :
            <Muted>Use a dedicated Factory cloud computer with no repositories, secrets or connected tools. Droid can act on that computer.</Muted>}
            <a href="https://app.factory.ai/settings/api-keys" target="_blank" rel="noreferrer">Get a Factory API key ↗</a>
            <Field label="Factory API key" hint="Zenith encrypts your key on the server after a successful test.">
              <Input ref={key} type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
                disabled={busy} onChange={reset} maxLength={1024} />
            </Field>
            {mode==="run" ? <>
              <Muted>One short GPT-6 Luna test uses your Factory allowance. Success switches Ask Me, agents and project sorting to Droid. Mail stays on OpenRouter until enabled separately.</Muted>
              <Button variant="primary" disabled={busy} onClick={() => void submit("connect-run")}>
                {busy ? "Testing…" : "Test & use Droid"}
              </Button>
            </> : computers.length ? (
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
            </>}
            <Button variant="ghost" disabled={busy} onClick={() => { reset(); setEditing(false); }}>Cancel</Button>
          </>
        ) : (
          <>
            <Muted>{link ? link.blocked || ("Connected to " + link.name + (active ? " · In use" : " · Select Droid in Ask Me"))
              : project ? "Use Google Cloud Run to save Factory computer hours, or choose a Factory computer." : "Use a Factory cloud computer with your Mac off. Requires remote session access."}</Muted>
            {link && !link.blocked && (
              <>
                <Checkbox checked={link.mail} disabled={busy} onChange={() => {
                  if (link.mail || confirm(link.cloudRun ? "Share mail excerpts and sorting criteria with Google Cloud Run and Factory? This uses your Droid allowance and may incur Google costs." : "Allow Droid to process mail on your dedicated computer? Email can contain malicious instructions. Only use an isolated computer with no access to private data or other services. Factory may retain previews and charge for usage."))
                    void submit("mail");
                }} label="Use GPT-6 Luna for Mail when Droid is selected" />
                <Muted>Applies to AI Focus and sorting. Factory receives sender details, subjects, trends and short previews. Otherwise Mail uses OpenRouter Free.</Muted>
              </>
            )}
            {project && <Button disabled={busy} variant="primary" onClick={() => start("run")}>
              {link?.cloudRun ? "Reconnect Cloud Run" : "Set up Cloud Run"}
            </Button>}
            <Button disabled={busy} variant={link || project ? "secondary" : "primary"} onClick={() => start("factory")}>
              {project ? "Use a Factory computer" : link ? "Reconnect Droid" : "Connect Droid"}
            </Button>
            {link && <Button disabled={busy} variant="ghost" onClick={() => void submit("disconnect")}>Disconnect Droid</Button>}
          </>
        )}
      </Stack>
    </Card>
  );
}

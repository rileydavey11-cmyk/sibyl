"use client";

import { useEffect, useRef, useState } from "react";
import { DroidUsage } from "./DroidUsage";
import { Button, Card, Field, Input, Muted, Select, Stack } from "./ui";

export type DroidStatus = { name: string; mail: boolean; cloudRun?: boolean; blocked?: string; unverified?: string; canCheck?: boolean };
type Computer = { id: string; name: string; state?: string };

type Props = { acceptedName?: string; project?: string; setupCommand?: string; link?: DroidStatus; active: boolean };

export function DroidConnection({ acceptedName, project, setupCommand, link, active }: Props) {
  useEffect(()=>{
    if (location.hash==="#droid") document.getElementById("droid")?.scrollIntoView({block:"start"});
  },[]);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => {
    current.current?.abort();
    current.current = null;
  }, []);
  const key = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"factory" | "run">("factory");
  const [copied, setCopied] = useState(false);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [computers, setComputers] = useState<Computer[]>([]);
  const [target, setTarget] = useState("");
  const [pending, setPending] = useState("");
  const [recovered, setRecovered] = useState("");
  const [error, setError] = useState("");

  function reset() {
    setTarget("");
    setComputers([]);
    setError("");
  }
  async function submit(action: "check-run" | "connect-run" | "computers" | "link" | "saved" | "disconnect") {
    if (current.current) return;
    const body = new URLSearchParams();
    if (action === "computers" || action === "link" || action === "connect-run") {
      body.set("key", key.current?.value.trim() || "");
      if (action === "link") {
        body.set("computer", target);
        body.set("save", "yes");
      }
      if (action === "connect-run") body.set("test", "yes");
    } else if (action === "disconnect") {
      if (!confirm("Remove this workspace’s Factory key, model choices and computer time estimate? A request already started may still finish.")) return;
    } else if (action === "check-run") {
      body.set("service", "cloud-run");
    }
    const controller = new AbortController();
    current.current = controller;
    const deadline = Date.now() + (action === "connect-run" ? 125000 : action === "computers" ? 20000 : 35000);
    const expire = () => {
      if (current.current !== controller) return;
      current.current = null;
      controller.abort();
      setPending("");
      setError(action === "check-run" ? "Cloud Run didn’t respond. Check that deployment finished."
        : action === "connect-run" ? "Droid’s test may still finish. Refresh Settings before retrying."
        : "The check timed out. No prompt was sent. Refresh Settings to see the current status.");
    };
    const tick = () => {
      if (current.current !== controller) return;
      if (Date.now() >= deadline) expire();
    };
    const timer = window.setInterval(tick,1000);
    document.addEventListener("visibilitychange",tick);
    const cleanup = () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",tick);
    };
    controller.signal.addEventListener("abort",cleanup,{once:true});
    setPending(action);
    setError("");
    try {
      type Result = { error?: string; ok?: boolean; computers?: Computer[]; ready?: boolean; reply?: string };
      const res = await fetch("/gateway/api/connect/droid/" + action, {
        method: "POST", body, signal: controller.signal, cache: "no-store", redirect: "error"
      });
      const data = await res.json() as Result;
      if (current.current !== controller) return;
      if (!res.ok) {
        setError(data.error || "Sign in again and retry.");
        return;
      }
      if (action === "saved" && data.reply) {
        setRecovered(data.reply);
        return;
      }
      if (action === "check-run") {
        if (data.ready) setReady(true);
        else setError("Couldn’t verify Cloud Run. Check the deployment and try again.");
      } else if (action === "computers") {
        setComputers(data.computers ?? []);
        if (!data.computers?.some(c => c.id === target)) setTarget("");
        if (!data.computers?.length)
          setError("No active cloud computers found. Start a dedicated cloud computer in Factory, then try again.");
      } else if (data.ok) {
        if (key.current) key.current.value = "";
        location.replace("/settings?connection=" + (action === "disconnect" ? "disconnected"
          : action === "link" ? "linked#droid" : "droid#droid"));
      }
    } catch {
      if (current.current === controller)
        setError("Couldn’t confirm the change. Refresh Settings to see the current status.");
    } finally {
      cleanup();
      if (current.current === controller) {
        current.current = null;
        setPending("");
      }
    }
  }

  function start(route: "factory" | "run") {
    reset();
    setMode(route);
    setReady(false);
    setCopied(false);
    setEditing(true);
  }

  function cancel() {
    current.current?.abort();
    current.current = null;
    setPending("");
    if (pending === "link" || pending === "connect-run") {
      setError("Stopped waiting. Refresh Settings to check whether the change was saved.");
      return;
    }
    reset();
    setEditing(false);
  }
  const busy = !!pending;
  return (
    <Card id="droid" style={{scrollMarginTop:12}}>
      <Stack gap={12}>
        <strong>Factory Droid</strong>
        {acceptedName && (!editing || mode === "factory") &&
          <Muted>Previous test for {acceptedName}. Link this computer with the same key to check its saved reply. No new test is needed.</Muted>}
        {!editing && error && <span role="alert">{error}</span>}
        {editing ? (
          <>
            {mode === "run" && !ready ? (
              <>
                <strong>Google Cloud Run</strong>
                <Muted>One-time setup for Google project {project}. This uses Droid Pro without starting a Factory computer. Google requires billing and may charge for requests, storage and traffic.</Muted>
                {setupCommand ? <>
                  <Muted>Copy the command, open Google Cloud Shell and paste it at the prompt. Check the project name before entering Y. You won’t need your Factory key in the terminal.</Muted>
                  <Button disabled={busy} onClick={async () => {
                    try { await navigator.clipboard.writeText(setupCommand); setCopied(true); }
                    catch { setError("Select and copy the command below."); }
                  }}>{copied ? "Copied" : "Copy setup command"}</Button>
                  <details><summary>View command</summary>
                    <pre style={{whiteSpace:"pre-wrap", overflowWrap:"anywhere",fontSize:12,userSelect:"all"}}>{setupCommand}</pre>
                  </details>
                  <a href={"https://shell.cloud.google.com/?project=" + project} target="_blank" rel="noreferrer">Open Google Cloud Shell ↗</a>
                  <Button disabled={busy} variant="primary" onClick={() => void submit("check-run")}>
                    {busy ? "Checking…" : "Check Cloud Run"}
                  </Button>
                </> : <>
                  <span role="alert">Setup command unavailable. Reload Settings to try again.</span>
                  <Button onClick={() => location.reload()}>Reload Settings</Button>
                </>}
              </>
            ) : <>
            {mode==="run" ? <Muted>Cloud Run is paired. Each request runs Droid in an isolated working directory on your Google service. Your key and prompt are sent there for processing.</Muted> :
            <><Muted>Use your existing dedicated Factory computer with no repositories, secrets or connected tools. Droid can act on that computer.</Muted>
            <a href="https://app.factory.ai" target="_blank" rel="noreferrer">Open Factory ↗</a></>}
            <a href="https://app.factory.ai/settings/api-keys" target="_blank" rel="noreferrer">Get a Factory API key ↗</a>
            <Field label="Factory API key" hint={mode==="run" ? "Zenith encrypts your key after a successful test." : "Link computer saves your key encrypted in this workspace. Setup sends no prompt and leaves paused computers asleep."}>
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
                  <Select disabled={busy} value={target} onChange={e => {setTarget(e.target.value);setError("");}}>
                    <option value="">Choose a computer</option>
                    {computers.map(c => <option key={c.id} value={c.id}>{c.name} · {c.id.slice(-6)}{c.state ? " · " + c.state : ""}</option>)}
                  </Select>
                </Field>
                <Muted>OpenRouter stays selected. Using Droid later sends context to Factory and can use model and computer time.</Muted>
                <Button variant="primary" disabled={busy || !target} onClick={() => void submit("link")}>
                  {busy ? "Checking access…" : "Link computer"}
                </Button>
              </>
            ) : (
              <Button variant="primary" disabled={busy} onClick={() => void submit("computers")}>
                {busy ? "Looking for computers…" : "Find cloud computers"}
              </Button>
            )}
            </>}
            {error && <span role="alert">{error}</span>}
            <Button variant="ghost" onClick={cancel}>
              {pending === "link" || pending === "connect-run" ? "Stop waiting" : "Cancel"}
            </Button>
          </>
        ) : (
          <>
            <Muted>{link ? link.blocked || ("Linked to " + link.name + (active ? " · In use" : " · Select Droid in Ask Me"))
              : "Use a Factory cloud computer with your Mac off. Linking sends no prompt and leaves paused computers asleep."}</Muted>
            {link && !link.blocked && !link.cloudRun && (recovered ?
              <><strong>Droid reply recovered</strong><div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{recovered}</div>
                <Button onClick={()=>location.reload()}>Refresh Settings</Button></> :
              <><Muted>{link.unverified || "Droid reply verified."}</Muted>
              {link.canCheck && <>
                <Button disabled={busy} onClick={()=>void submit("saved")}>{busy ? "Checking…" : "Check saved reply"}</Button>
                <Muted>Reads the synced session without sending a prompt or waking the computer.</Muted>
              </>}</>)}
            {link && !link.cloudRun && !link.blocked && <DroidUsage />}
            <Button disabled={busy} variant={link ? "secondary" : "primary"} onClick={() => start("factory")}>
              {link && !link.cloudRun ? "Reconnect Droid" : "Use a Factory computer"}
            </Button>
            {project && <details><summary>Alternative · Google Cloud Run</summary>
              <Button disabled={busy} onClick={() => start("run")}>
                {link?.cloudRun ? "Reconnect Cloud Run" : "Set up Cloud Run"}
              </Button>
            </details>}
            {link && <Button disabled={busy} variant="ghost" onClick={() => void submit("disconnect")}>Disconnect Droid</Button>}
          </>
        )}
      </Stack>
    </Card>
  );
}

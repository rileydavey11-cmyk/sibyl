"use client";

import { useEffect, useRef, useState } from "react";
import { DroidUsage } from "./DroidUsage";
import { Button, Card, Field, Input, Muted, Select, Stack } from "./ui";

export type DroidStatus = { name: string; mail: boolean; cloudRun?: boolean; blocked?: string };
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
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const [progress, setProgress] = useState("");
  const [elapsed, setElapsed] = useState(0);

  function reset() {
    setTarget("");
    setComputers([]);
    setError("");
  }
  async function submit(action: "check-run" | "connect-run" | "computers" | "begin" | "recover" | "disconnect") {
    if (current.current) return;
    const factoryTest = action === "begin" || action === "recover";
    if (action === "begin" && (sent || acceptedName || state === "paused") &&
      !confirm(state === "paused"
        ? "A new test can wake this computer and use your Factory allowance. Start a test?"
        : "A previous test may have finished. Starting another can use more of your Factory allowance. Continue?")) return;
    const body = new URLSearchParams();
    if (action === "begin" && state === "paused") body.set("allowWake","yes");
    if (action === "recover") body.set("lookup","yes");
    if (action === "computers" || factoryTest || action === "connect-run") {
      body.set("key", key.current?.value.trim() || "");
      if (factoryTest || action === "connect-run") {
        body.set("computer", target);
        body.set("test", "yes");
      }
    } else if (action === "disconnect") {
      if (!confirm("Remove this workspace’s Factory key, model choices and computer time estimate? A request already started may still finish.")) return;
    } else {
      body.set("service", "cloud-run");
    }
    const controller = new AbortController();
    current.current = controller;
    const testing = action === "connect-run" || factoryTest;
    const start = Date.now();
    const deadline = start + (action === "begin" ? 90000 : action === "connect-run" ? 125000 : action === "computers" ? 20000 : action === "recover" ? 50000 : 35000);
    let stage = action === "begin" ? "Waiting for Factory to accept the test." : "";
    const expire = () => {
      if (current.current !== controller) return;
      current.current = null;
      controller.abort();
      setPending("");
      setError(action === "recover" ? "Zenith couldn’t finish reading the previous test. No new prompt was sent."
        : action === "begin" ? "Stopped waiting. " + stage + " Use Check last test before sending another prompt."
        : action === "check-run" ? "Cloud Run didn’t respond. Check that deployment finished, then try again."
        : testing ? "Droid’s test may still finish. Refresh Settings before retrying."
        : "No response. Refresh Settings and check the connection.");
    };
    const tick = () => {
      if (current.current !== controller) return;
      if (Date.now() >= deadline) expire();
      else if (testing) setElapsed(Math.floor((Date.now()-start)/1000));
    };
    const timer = window.setInterval(tick,1000);
    document.addEventListener("visibilitychange",tick);
    const cleanup = () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",tick);
    };
    controller.signal.addEventListener("abort",cleanup,{once:true});
    if (action === "begin") setSent(true);
    setPending(action);
    setElapsed(0);
    setProgress(action === "begin" ? "Contacting Factory…" : action === "recover" ? "Checking the last test…" : "Testing Droid…");
    setError("");
    try {
      let path: string = action;
      type Result = { error?: string; ok?: boolean; computers?: Computer[]; ready?: boolean; pending?: string; attempt?: string };
      let data: Result;
      for (;;) {
        const res = await fetch("/gateway/api/connect/droid/" + path, {
          method: "POST", body, signal: controller.signal, cache: "no-store", redirect: "error"
        });
        data = await res.json() as Result;
        if (current.current !== controller) return;
        if (!res.ok) {
          setError(data.error || "Sign in again and retry.");
          return;
        }
        if (action !== "begin" || res.status !== 202 || !data.attempt) break;
        const stages: Record<string,string> = {
          accepted:"Factory accepted the test.", resuming:"Resuming your existing test.",
          starting:"Waiting for the Factory session…", pending:"Queued in Factory…",
          running:"Droid is working…", waiting:"Waiting for the test reply…"
        };
        stage = stages[data.pending || ""] || "Checking the test…";
        setProgress(stage);
        path = "poll";
        body.set("attempt",data.attempt);
        await new Promise(resolve => window.setTimeout(resolve,Date.now()-start < 10000 ? 1800 : 4000));
        tick();
        if (current.current !== controller) return;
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
        location.replace("/settings?connection=" + (testing ? "droid" : "disconnected"));
      }
    } catch {
      if (current.current === controller)
        setError(action === "recover" ? "Lost contact with Zenith while checking. No new prompt was sent."
          : factoryTest ? "Lost contact with Zenith. Refresh Settings, then use Check last test if Droid isn’t connected."
          : "Couldn’t confirm the change. Refresh Settings before trying again.");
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
    if (pending === "begin" || pending === "recover" || pending === "connect-run") {
      setError(pending === "connect-run" ? "Stopped waiting. Refresh Settings before retrying."
        : "Stopped waiting. Factory may still finish. Use Check last test to see the result.");
      return;
    }
    reset();
    setEditing(false);
  }
  const busy = !!pending;
  const state = computers.find(c => c.id === target)?.state;
  const changing = state === "booting" || state === "snapshotting";
  return (
    <Card id="droid" style={{scrollMarginTop:12}}>
      <Stack gap={12}>
        <strong>Factory Droid</strong>
        {acceptedName && (!editing || mode === "factory") &&
          <Muted>Factory accepted a test for {acceptedName}. Use the same key and Check last test to finish connecting.</Muted>}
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
                  <Select disabled={busy} value={target} onChange={e => {setTarget(e.target.value);setError("");}}>
                    <option value="">Choose a computer</option>
                    {computers.map(c => <option key={c.id} value={c.id}>{c.name} · {c.id.slice(-6)}{c.state ? " · " + c.state : ""}</option>)}
                  </Select>
                </Field>
                <Muted>Connects Ask Me, agents and project sorting to Droid. Factory receives chat context. Mail stays on OpenRouter.</Muted>
                {state === "paused" && <Muted>Computer paused. Check last test looks for a synced reply without waking it. A new test can wake it and use computer time.</Muted>}
                {changing && <Muted>Computer {state}. Check the saved test first or refresh the list when it’s running.</Muted>}
                {!busy && <>
                  <Button disabled={!target} onClick={() => void submit("recover")}>Check last test</Button>
                  <Muted>Checks the saved reply. If needed, searches Factory for the exact Zenith test and verifies it on this computer. Sends no new prompt.</Muted>
                  {changing ? <Button onClick={() => void submit("computers")}>Refresh computers</Button> :
                    <Button variant="primary" disabled={!target} onClick={() => void submit("begin")}>Test &amp; use Droid</Button>}
                  <Muted>A new GPT-6 Luna test uses your Factory allowance.</Muted>
                </>}
              </>
            ) : (
              <Button variant="primary" disabled={busy} onClick={() => void submit("computers")}>
                {busy ? "Looking for computers…" : "Find cloud computers"}
              </Button>
            )}
            </>}
            {error && <span role="alert">{error}</span>}
            {busy && mode === "factory" && computers.length > 0 && <>
              <strong role="status">{progress}</strong>
              <Muted>{elapsed}s elapsed · Stops waiting after {pending === "recover" ? 50 : 90}s. Factory may continue running.</Muted>
            </>}
            <Button variant="ghost" onClick={cancel}>
              {pending === "begin" || pending === "recover" || pending === "connect-run" ? "Stop waiting" : "Cancel"}
            </Button>
          </>
        ) : (
          <>
            <Muted>{link ? link.blocked || ("Connected to " + link.name + (active ? " · In use" : " · Select Droid in Ask Me"))
              : "Use a Factory cloud computer with your Mac off. You need access to remote sessions and messages."}</Muted>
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
